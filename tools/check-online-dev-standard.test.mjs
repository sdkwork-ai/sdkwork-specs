import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { auditOnlineDevStandard } from './check-online-dev-standard.mjs';

function createRepo(overrides = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-online-dev-'));
  const write = (relativePath, contents) => {
    const file = path.join(root, relativePath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, contents, 'utf8');
  };
  write('package.json', JSON.stringify({
    name: 'fixture-app',
    scripts: {
      prod: 'node scripts/launcher.mjs --deployment-profile cloud --environment production',
    },
  }, null, 2));
  write('scripts/launcher.mjs', [
    "const SURFACES = { pc: { kind: 'vite' }, 'mini-program': { kind: 'mini-program' } };",
    "const PROFILE_ID = 'cloud.production';",
    'export { SURFACES, PROFILE_ID };',
    '',
  ].join('\n'));
  write(
    'apps/fixture-app-pc/vite.config.ts',
    "import { createDevApiProxy } from '../../tools/dev-server-config.mjs';\nexport default { server: { proxy: createDevApiProxy() } };\n",
  );
  write(
    'apps/fixture-app-mini-program/package.json',
    JSON.stringify({ name: 'fixture-app-mini-program' }, null, 2),
  );
  write('tools/dev-server-config.mjs', [
    'export function createDevApiProxy(env = process.env) {',
    '  return { "/app/v3/api": { target: env.SDKWORK_DEV_API_PROXY_TARGET } };',
    '}',
    '',
  ].join('\n'));
  write('etc/topology/overrides/cloud.production.env', [
    'SDKWORK_FIXTURE_WEB_DEV_API_PROXY_TARGET=https://api.birdcoder.com',
    'SDKWORK_FIXTURE_WEB_DEV_API_PROXY_TARGETS=https://api.birdcoder.com,https://api.sdkwork.com',
    '',
  ].join('\n'));
  write('docs/online-dev-contract.md', [
    '# Online Dev Contract',
    '',
    '`pnpm prod` runs the clients against the declared edge. The edge carrier is',
    '`SDKWORK_FIXTURE_WEB_DEV_API_PROXY_TARGET`. Covered runtime targets:',
    'pc, mini-program.',
    '',
  ].join('\n'));
  for (const [relativePath, contents] of Object.entries(overrides)) {
    write(relativePath, contents);
  }
  return root;
}

function audit(root) {
  return auditOnlineDevStandard({ root });
}

function codes(result) {
  return result.findings.map((finding) => finding.code);
}

test('a compliant repository passes', () => {
  const root = createRepo();
  try {
    const result = audit(root);
    assert.equal(result.status, 'pass', JSON.stringify(result.findings));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a repository without a prod entry point is skipped', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-online-dev-skip-'));
  try {
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: {} }), 'utf8');
    const result = audit(root);
    assert.equal(result.status, 'skip');
    assert.deepEqual(codes(result), ['NO_PROD_ENTRY']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('runnable PC and H5 application roots make prod mandatory', () => {
  const root = createRepo({
    'package.json': JSON.stringify({ name: 'fixture-app', scripts: {} }, null, 2),
    'apps/fixture-app-pc/package.json': JSON.stringify({ name: 'fixture-app-pc' }, null, 2),
    'apps/fixture-app-h5/package.json': JSON.stringify({ name: 'fixture-app-h5' }, null, 2),
    'apps/fixture-app-h5/vite.config.ts': 'export default {};\n',
  });
  try {
    const result = audit(root);
    assert.equal(result.status, 'fail');
    assert.ok(codes(result).includes('PROD_REQUIRED_PC_H5'), JSON.stringify(codes(result)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('unpinned prod and a missing declared edge fail closed', () => {
  const root = createRepo({
    'package.json': JSON.stringify({
      name: 'fixture-app',
      scripts: { prod: 'node scripts/launcher.mjs' },
    }, null, 2),
    'etc/topology/overrides/cloud.production.env': [
      'SDKWORK_FIXTURE_WEB_DEV_API_PROXY_TARGET=http://127.0.0.1:3900',
      '',
    ].join('\n'),
  });
  try {
    const result = audit(root);
    assert.equal(result.status, 'fail');
    const found = codes(result);
    assert.ok(found.includes('PROD_NOT_PINNED'), JSON.stringify(found));
    assert.ok(found.includes('EDGE_PRIMARY_INVALID'), JSON.stringify(found));
    assert.ok(found.includes('EDGE_ALLOWLIST_MISSING'), JSON.stringify(found));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a shipped runtime target must be declared in the launcher and the contract', () => {
  const root = createRepo({
    'apps/fixture-app-flutter-mobile/pubspec.yaml': 'name: fixture_app_flutter_mobile\n',
  });
  try {
    const result = audit(root);
    assert.equal(result.status, 'fail');
    const found = codes(result);
    assert.ok(found.includes('SURFACE_NOT_COVERED'), JSON.stringify(found));
    assert.ok(found.includes('CONTRACT_DOC_SURFACE'), JSON.stringify(found));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('browser clients require dev-server fan-out wiring', () => {
  const root = createRepo({
    'tools/dev-server-config.mjs': 'export function createDevApiProxy() { return {}; }\n',
    'apps/fixture-app-pc/vite.config.ts': 'export default { server: {} };\n',
  });
  try {
    const result = audit(root);
    assert.equal(result.status, 'fail');
    assert.ok(codes(result).includes('BROWSER_PROXY_MISSING'), JSON.stringify(codes(result)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the contract document must exist', () => {
  const root = createRepo();
  try {
    rmSync(path.join(root, 'docs', 'online-dev-contract.md'));
    const result = audit(root);
    assert.equal(result.status, 'fail');
    assert.ok(codes(result).includes('CONTRACT_DOC_MISSING'), JSON.stringify(codes(result)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an OEM-hosting prod launcher must implement the domain-selected binding lane', () => {
  const root = createRepo({
    'etc/oem/oem.catalog.json': JSON.stringify({ default: 'fixture', oems: {} }, null, 2),
  });
  try {
    const result = audit(root);
    assert.equal(result.status, 'fail');
    const found = codes(result);
    for (const code of [
      'OEM_DOMAIN_SELECTION_MISSING',
      'OEM_DOMAIN_ENV_MISSING',
      'OEM_BINDING_RESOLVER_MISSING',
      'OEM_SURFACE_CONFIG_NOT_VERIFIED',
      'OEM_ACCESS_TOKEN_NOT_VERIFIED',
    ]) {
      assert.ok(found.includes(code), `${code}: ${JSON.stringify(found)}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an OEM adaptive browser launcher passes when it pins domain resolution, surface verification, and token checks', () => {
  const root = createRepo({
    'etc/oem/oem.catalog.json': JSON.stringify({ default: 'fixture', oems: {} }, null, 2),
    'scripts/launcher.mjs': [
      "import { resolveSelectedOem } from '../sdkwork-specs/tools/oem-binding.mjs';",
      "import { assertOemSurfaceConfigFile } from '../sdkwork-specs/tools/oem-surface-config.mjs';",
      "import { assertApplicationAccessToken } from '../sdkwork-specs/tools/app-access-token.mjs';",
      "import { startAdaptiveWebDelivery } from '@sdkwork/app-topology';",
      "const selector = ['--oem-domain', 'SDKWORK_OEM_DOMAIN'];",
      "export const production = { resolveSelectedOem, assertOemSurfaceConfigFile, assertApplicationAccessToken, startAdaptiveWebDelivery, selector };",
      '',
    ].join('\n'),
    'specs/topology.spec.json': JSON.stringify({
      orchestration: {
        profiles: {
          'cloud.production': {
            browserDeliveries: [{ renderers: { 'pc-web': {}, h5: {} } }],
          },
        },
      },
    }, null, 2),
    'docs/online-dev-contract.md': [
      '# Online Dev Contract',
      '',
      '`pnpm prod -- --oem-domain <domain>` selects the OEM binding.',
      '`SDKWORK_OEM_DOMAIN` is equivalent. Covered runtime targets:',
      'pc, mini-program.',
      '',
    ].join('\n'),
  });
  try {
    const result = audit(root);
    assert.equal(result.status, 'pass', JSON.stringify(result.findings));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
