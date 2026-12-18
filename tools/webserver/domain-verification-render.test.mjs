import assert from 'node:assert/strict';
import test from 'node:test';

import { domainVerificationLocalFirstSnippets } from './domain-verification.mjs';
import { renderNginxConf } from './validate.mjs';

function render(webMode, upstream, surface = 'plain') {
  const verification = domainVerificationLocalFirstSnippets({ renderer: 'deploy', webMode, upstream });
  const body = webMode === 'adaptive' ? 'proxy_pass http://router; proxy_pass http://gateway;'
    : webMode === 'static-fallback' ? 'root /srv/static; try_files $uri $uri/ /index.html;'
      : 'root /srv/web; index index.html;';
  return renderNginxConf({
    http: { raw: verification.maps, server: [{
      listen: ['127.0.0.1:7001'], serverName: ['public.example'], raw: [
        ...verification.server,
        `location / { ${body} location ~ "/MP_verify_[A-Za-z0-9_-]+\\.txt$" { return 418; } }`,
      ],
    }]},
  }, { profile: 'standalone', environment: surface === 'plain' ? 'production' : 'test' });
}

for (const mode of ['adaptive', 'static-fallback', 'pc', 'h5']) {
  test(`${mode} declares local fallback and a single exact-host backend without rewriting the SPA`, () => {
    const config = render(mode, 'http://gateway');
    assert.match(config, /proxy_pass http:\/\/gateway\$sdkwork_domain_verification_proxy_path;/);
    assert.match(config, /proxy_set_header Host \$sdkwork_domain_verification_host;/);
    assert.match(config, /try_files \/__sdkwork_domain_verification_local__ \/index\.html =404;/);
    assert.match(config, /location = \/__sdkwork_domain_verification_remote__ \{ internal;/);
    assert.match(config, /location = \/__sdkwork_domain_verification_upstream_failure__ \{ internal; return 502; \}/);
    assert.equal((config.match(/location @sdkwork_domain_verification \{/g) ?? []).length, 1);
    assert.equal((config.match(/include \/srv/g) ?? []).length, 0);
    assert.match(config, /proxy_set_header Authorization "";/);
    assert.match(config, /proxy_set_header Cookie "";/);
    assert.match(config, /location \/ \{/);
  });
}

test('prefix-bound legacy root files are unchanged for exact and nested routes', () => {
  const config = render('adaptive', 'http://gateway');
  assert.match(config, /location \/ \{ proxy_pass http:\/\/router;/);
  assert.match(config, /location ~ "\^\/\(/);
    assert.doesNotMatch(config, /location @sdkwork_domain_verification_pc/);
});

test('GATEWAY-TARGET upstream scheme is supplied explicitly and local files never consume its API', () => {
  const config = render('static-fallback', 'http://gateway');
  assert.equal((config.match(/map \$uri \$sdkwork_domain_verification_proxy_path/g) ?? []).length, 1);
  assert.equal((config.match(/map \$upstream_http_content_type \$sdkwork_domain_verification_plain/g) ?? []).length, 1);
  assert.equal((config.match(/add_header X-Content-Type-Options nosniff always;/g) ?? []).length, 1);
});

test('no backend URL is guessed if caller omits the gateway upstream', () => {
  assert.match(render('pc', undefined), /proxy_pass http:\/\/\$sdkwork_domain_verification_upstream\$sdkwork_domain_verification_proxy_path;/);
});
