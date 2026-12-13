import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const ALIGN = path.join(import.meta.dirname, 'align-module-docs.mjs');

function makeModule(root, name, { table = 'sdkwork.com', directory = 'sdkwork.com' } = {}) {
  const moduleRoot = path.join(root, name);
  fs.mkdirSync(path.join(moduleRoot, 'deployments', 'webserver'), { recursive: true });
  fs.mkdirSync(path.join(moduleRoot, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(moduleRoot, 'AGENTS.md'), [
    '# Repository Guidelines',
    '',
    '## Required Specs By Task Type',
    '',
    '- Runtime/deployment/release changes: `../sdkwork-specs/DEPLOYMENT_SPEC.md`.',
    '',
    'Language-specific specs are on-demand.',
    '',
  ].join('\n'));
  fs.writeFileSync(
    path.join(moduleRoot, 'deployments', 'webserver', 'server.common.toml'),
    `[http.certificates."${table}"]
certFile = "/etc/sdkwork/certs/letsencrypt/${directory}/fullchain.pem"
certKeyFile = "/etc/sdkwork/certs/letsencrypt/${directory}/privkey.pem"
`,
  );
  fs.writeFileSync(
    path.join(moduleRoot, 'deployments', 'webserver', 'README.md'),
    '# Web Server Configuration\n\nLayout v3.\n',
  );
  fs.writeFileSync(
    path.join(moduleRoot, 'specs', 'component.spec.json'),
    `${JSON.stringify({ schemaVersion: 1, component: name, canonicalSpecs: [] }, null, 2)}\n`,
  );
}

test('aligns paths, README, AGENTS routing, and component specs idempotently', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-cert-align-'));
  makeModule(root, 'sdkwork-a');
  makeModule(root, 'sdkwork-b', { table: 'birdcoder.com', directory: 'birdcoder.com' });

  const check = spawnSync(process.execPath, [ALIGN, '--workspace', root], { encoding: 'utf8' });
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stdout, /NEEDS\s+sdkwork-a/u);

  const apply = spawnSync(process.execPath, [ALIGN, '--workspace', root, '--apply'], { encoding: 'utf8' });
  assert.equal(apply.status, 0, apply.stderr);
  assert.match(apply.stdout, /2 module\(s\)/u);

  const toml = fs.readFileSync(path.join(root, 'sdkwork-a', 'deployments', 'webserver', 'server.common.toml'), 'utf8');
  assert.match(toml, /\/etc\/sdkwork\/certs\/sdkwork\.com\/fullchain\.pem/u);
  assert.doesNotMatch(toml, /letsencrypt/u);

  const readme = fs.readFileSync(path.join(root, 'sdkwork-a', 'deployments', 'webserver', 'README.md'), 'utf8');
  assert.match(readme, /SDKWORK-CERTIFICATE-DEPLOYMENT/u);
  assert.match(readme, /cert-generate\.sh --domain '\*\.sdkwork\.com'/u);

  const agents = fs.readFileSync(path.join(root, 'sdkwork-a', 'AGENTS.md'), 'utf8');
  assert.match(agents, /CERTIFICATE_SPEC\.md/u);
  assert.match(agents, /cert-generate\.sh/u);

  const component = JSON.parse(fs.readFileSync(path.join(root, 'sdkwork-a', 'specs', 'component.spec.json'), 'utf8'));
  assert.ok(component.canonicalSpecs.some((entry) => entry.file === 'CERTIFICATE_SPEC.md'));

  const again = spawnSync(process.execPath, [ALIGN, '--workspace', root], { encoding: 'utf8' });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /0 module\(s\) need alignment|0 module\(s\)/u);
  const applyAgain = spawnSync(process.execPath, [ALIGN, '--workspace', root, '--apply'], { encoding: 'utf8' });
  assert.equal(applyAgain.status, 0, applyAgain.stderr);
  const readmeAgain = fs.readFileSync(path.join(root, 'sdkwork-a', 'deployments', 'webserver', 'README.md'), 'utf8');
  assert.equal((readmeAgain.match(/sdkwork-specs\/bin\/cert-generate\.sh/gu) ?? []).length, 1);
  assert.doesNotMatch(readmeAgain, /\.\.\/\.\.\/\.\.\/\.\.\/sdkwork-specs/u);

  fs.rmSync(root, { recursive: true, force: true });
});

test('reports a certificate table name that disagrees with its directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-cert-align-mismatch-'));
  makeModule(root, 'sdkwork-mismatch', { table: 'im', directory: 'im.sdkwork.com' });
  const result = spawnSync(process.execPath, [ALIGN, '--workspace', root, '--apply'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /certificate table name\/path mismatch: im -> im\.sdkwork\.com/u);
  fs.rmSync(root, { recursive: true, force: true });
});
