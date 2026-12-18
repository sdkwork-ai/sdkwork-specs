import assert from 'node:assert/strict';
import test from 'node:test';

import { planDeploy } from './plan.mjs';
import { renderNginxSite } from './nginx-render.mjs';

const repo = new URL('../../../sdkwork-cloudrouter', import.meta.url).pathname;

function singleDeck(surface) {
  const plan = planDeploy(repo, 'standalone.production');
  assert.equal(plan.ok, true);
  const original = plan.expose.find(item => item.domain === 'cloudrouter.sdkwork.com');
  assert(original, 'router site should be present in the generated plan');
  const expose = structuredClone(original);
  expose.tls = 'off';
  expose.web.mode = `collapse-${surface}`;
  expose.webRoots = [expose.webRoots.find(root => root.surface === surface)];
  return { plan: { ...plan, expose: [expose] }, expose };
}

for (const surface of ['pc', 'h5']) {
  test(`${surface} static handler reaches both a proof and its own SPA fallback`, () => {
    const { plan, expose } = singleDeck(surface);
    const rendered = renderNginxSite(plan, expose.domain, {
      snippetDir: '../sdkwork-space/_tmp/domain-verify-pg/round21-stage',
      verificationRenderer: 'deploy',
    });
    const config = rendered.mainConfig;
    const root = expose.webRoots[0].path.replace(/\/$/u, '');
    assert.match(config, new RegExp(`location @sdkwork_verification_${surface} \\{\\s*root ${root}/;`));
    assert.match(config, /try_files \/__sdkwork_domain_verification_local__ @sdkwork_web_root;/);
    assert.match(config, /location @sdkwork_domain_verification_web_root \{/);
    assert.equal((config.match(/location @sdkwork_verification_pc \{/gu) ?? []).length, surface === 'pc' ? 1 : 0);
    assert.equal((config.match(/location @sdkwork_verification_h5 \{/gu) ?? []).length, surface === 'h5' ? 1 : 0);
    assert.match(config, /proxy_pass http:\/\/127\.0\.0\.1:3900;|proxy_pass http:\/\/127\.0\.0\.1:3900\$sdkwork_domain_verification_proxy_path;/);
    assert.match(config, /map "decided-by-upstream-selector" \$sdkwork_domain_verification_upstream \{ default 127\.0\.0\.1:3900; \}/);
    assert.match(config, /include .*domain-verification\.ngx\.conf;/);
    assert.equal(rendered.snippets.filter(snippet => snippet.snippetName === 'domain-verification.ngx.conf').length, 1);
  });
}

test('a selected single surface must not expose a sibling static root', () => {
  const { plan, expose } = singleDeck('h5');
  const config = renderNginxSite(plan, expose.domain, {
    snippetDir: '../sdkwork-space/_tmp/domain-verify-pg/round21-stage',
    verificationRenderer: 'deploy',
  }).mainConfig;
  assert.doesNotMatch(config, /location @(?:pc|h5)\b/);
  assert.match(config, /try_files \$uri @sdkwork_domain_verification_web_root;/);
});
