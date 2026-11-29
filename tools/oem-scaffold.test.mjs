import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'oem-scaffold.mjs');

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-scaffold-'));
  write(root, 'etc/client-env.materialization.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.client-env-materialization',
    surfaces: [
      { id: 'gamma-pc', root: 'apps/gamma-pc', format: 'vite', runtimeTarget: 'browser' },
      { id: 'gamma-h5', root: 'apps/gamma-h5', format: 'vite', runtimeTarget: 'browser' },
      { id: 'gamma-mini-program', root: 'apps/gamma-mini-program', format: 'mini-program', runtimeTarget: 'mini-program' },
      { id: 'gamma-flutter-mobile', root: 'apps/gamma-flutter', format: 'flutter', runtimeTarget: 'flutter-android' },
    ],
  }, null, 2));
  return root;
}

function run(root, args) {
  return spawnSync(process.execPath, [TOOL, '--root', root, ...args], { encoding: 'utf8', windowsHide: true });
}

test('scaffolds a staged binding with i18n brand names and IAM identity', () => {
  const root = createRoot();
  try {
    const result = run(root, [
      '--key', 'gamma',
      '--label', 'Gamma',
      '--primary-domain', 'gamma.test',
      '--brand-en', 'Gamma',
      '--brand-zh', '伽马',
      '--vendor', 'Gamma',
      '--tenant', '300001',
      '--org', '0',
      '--no-check',
    ]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const binding = JSON.parse(readFileSync(path.join(root, 'etc/oem/gamma/oem.json'), 'utf8'));
    assert.equal(binding.release.enabled, false, 'staged binding');
    assert.equal(binding.brand.displayName, 'Gamma');
    assert.deepEqual(binding.brand.displayNames, { 'en-US': 'Gamma', 'zh-CN': '伽马' });
    assert.equal(binding.environments.production.apiBaseUrl, 'https://api.gamma.test');
    assert.equal(binding.environments.development.apiBaseUrl, 'https://api-dev.gamma.test');
    assert.equal(binding.environments.production.tenantId, '300001');
    assert.equal(binding.tokens.ownershipScope, 'TENANT');
    assert.deepEqual(binding.tokens.permissionScope, ['iam:self']);
    assert.equal(binding.surfaces['gamma-pc'].primaryDomain, 'admin{envSuffix}.{suffix}');
    assert.equal(binding.surfaces['gamma-h5'].primaryDomain, 'h5{envSuffix}.{suffix}');
    assert.equal(binding.surfaces['gamma-mini-program'].primaryDomain, 'mp{envSuffix}.{suffix}');
    assert.equal(binding.surfaces['gamma-flutter-mobile'].primaryDomain, 'app{envSuffix}.{suffix}');

    const catalog = JSON.parse(readFileSync(path.join(root, 'etc/oem/oem.catalog.json'), 'utf8'));
    assert.equal(catalog.default, 'gamma');
    assert.deepEqual(catalog.oems.gamma, { label: 'Gamma', binding: 'gamma/oem.json' });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('refuses a duplicate key and an invalid base domain', () => {
  const root = createRoot();
  try {
    const base = ['--key', 'gamma', '--label', 'Gamma', '--primary-domain', 'gamma.test', '--no-check'];
    assert.equal(run(root, base).status, 0);
    const duplicate = run(root, base);
    assert.notEqual(duplicate.status, 0, 'duplicate key must fail');
    assert.match(duplicate.stderr, /already registered/u);

    const badDomain = run(root, ['--key', 'delta', '--label', 'Delta', '--primary-domain', 'admin.delta.test', '--no-check']);
    assert.notEqual(badDomain.status, 0, 'non two-label domain must fail');
    assert.match(badDomain.stderr, /two-label/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('print mode writes nothing', () => {
  const root = createRoot();
  try {
    const result = run(root, ['--key', 'epsilon', '--label', 'Epsilon', '--primary-domain', 'epsilon.test', '--print', '--no-check']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /# etc\/oem\/epsilon\/oem\.json/u);
    assert.match(result.stdout, /"enabled": false/u);
    assert.throws(() => readFileSync(path.join(root, 'etc/oem/epsilon/oem.json'), 'utf8'));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
