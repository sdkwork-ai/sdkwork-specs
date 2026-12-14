import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  cloudApiOriginsForEnvironment,
  customerManagedBaseDomains,
  orderedBasesForEnvironment,
  validateBrandDomains,
} from './brand-domains.mjs';
import { alignBrandDomains } from './align-brand-domains.mjs';
import { checkBrandDomains } from './check-brand-domains.mjs';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const CHECK = path.join(TOOLS, 'check-brand-domains.mjs');
const ALIGN = path.join(TOOLS, 'align-brand-domains.mjs');

const BASES = ['birdcoder.com', 'sdkwork.com', 'dtupay.com'];

function write(root, relativePath, value) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return filePath;
}

function createRoot({ bases = BASES, primary = 'sdkwork.com', deploymentOrder = null } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-brand-domains-'));
  write(root, 'etc/brand-domains.json', { schemaVersion: 1, kind: 'sdkwork.brand-domains', primary, bases });
  const apiFamily = (suffix) => (deploymentOrder ?? bases).map((base) => `https://api${suffix}.${base}`).join(';');
  write(root, 'etc/sdkwork.deployment.config.json', {
    schemaVersion: 1,
    kind: 'sdkwork.deployment-index',
    application: 'gamma',
    environments: {
      development: { cloudApiBaseUrl: apiFamily('-dev') },
      production: { cloudApiBaseUrl: apiFamily('') },
    },
    profiles: {},
    topology: '../specs/topology.spec.json',
  });
  const productionHosts = (deploymentOrder ?? bases).map((base) => `app.${base}`);
  write(root, 'specs/topology.spec.json', {
    schemaVersion: 5,
    kind: 'sdkwork.app.topology',
    cloudPublicHosts: {
      'application.public-ingress': { httpHosts: productionHosts },
    },
  });
  return root;
}

test('orders the declared primary first and keeps the rest in declaration order', () => {
  const registry = validateBrandDomains({
    schemaVersion: 1,
    kind: 'sdkwork.brand-domains',
    primary: 'birdcoder.com',
    bases: BASES,
  });
  assert.deepEqual(orderedBasesForEnvironment(registry, 'production'), ['birdcoder.com', 'sdkwork.com', 'dtupay.com']);
  assert.deepEqual(orderedBasesForEnvironment(registry, 'development'), ['birdcoder.com', 'sdkwork.com', 'dtupay.com']);
});

test('a lifecycle primary override moves that lifecycle first without dropping the family', () => {
  const registry = validateBrandDomains({
    schemaVersion: 1,
    kind: 'sdkwork.brand-domains',
    primary: 'birdcoder.com',
    bases: BASES,
    environments: { development: { primary: 'sdkwork.com' } },
  });
  assert.deepEqual(orderedBasesForEnvironment(registry, 'development'), ['sdkwork.com', 'birdcoder.com', 'dtupay.com']);
  assert.deepEqual(orderedBasesForEnvironment(registry, 'production'), ['birdcoder.com', 'sdkwork.com', 'dtupay.com']);
  assert.deepEqual(cloudApiOriginsForEnvironment(registry, 'development'), [
    'https://api-dev.sdkwork.com',
    'https://api-dev.birdcoder.com',
    'https://api-dev.dtupay.com',
  ]);
});

test('refuses an unregistered base domain, a primary outside bases, and duplicates', () => {
  assert.throws(
    () => validateBrandDomains({
      schemaVersion: 1, kind: 'sdkwork.brand-domains', primary: 'birdcoder.com', bases: ['birdcoder.com', 'acme.dev'],
    }),
    /not a registered framework base domain/u,
  );
  assert.throws(
    () => validateBrandDomains({
      schemaVersion: 1, kind: 'sdkwork.brand-domains', primary: 'acme.com', bases: ['birdcoder.com'],
    }),
    /not a registered framework base domain/u,
  );
  assert.throws(
    () => validateBrandDomains({
      schemaVersion: 1, kind: 'sdkwork.brand-domains', primary: 'birdcoder.com', bases: ['birdcoder.com', 'birdcoder.com'],
    }),
    /repeats a base domain/u,
  );
  assert.throws(
    () => validateBrandDomains({ schemaVersion: 1, kind: 'sdkwork.brand-domains', primary: 'sdkwork.com', bases: ['birdcoder.com'] }),
    /primary sdkwork.com is not listed in bases/u,
  );
});

test('aligns the deployment index and the topology families to the primary brand', () => {
  const root = createRoot();
  try {
    const pending = alignBrandDomains({ root });
    assert.equal(pending.status, 'pending');
    assert.ok(pending.changed.some((change) => change.key === 'environments.production.cloudApiBaseUrl'));

    const written = alignBrandDomains({ root, write: true });
    assert.equal(written.status, 'written');
    const deployment = JSON.parse(readFileSync(path.join(root, 'etc', 'sdkwork.deployment.config.json'), 'utf8'));
    assert.equal(
      deployment.environments.production.cloudApiBaseUrl.split(';')[0],
      'https://api.sdkwork.com',
      'a primary that is not first in bases must reorder the family to the declared order',
    );
    const topology = JSON.parse(readFileSync(path.join(root, 'specs', 'topology.spec.json'), 'utf8'));
    assert.equal(topology.cloudPublicHosts['application.public-ingress'].httpHosts[0], 'app.sdkwork.com');

    const aligned = alignBrandDomains({ root, write: true });
    assert.equal(aligned.status, 'aligned', 'a second run is idempotent');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check reports drift and passes after alignment', () => {
  const root = createRoot({ deploymentOrder: ['dtupay.com', 'sdkwork.com', 'birdcoder.com'] });
  try {
    const before = checkBrandDomains({ root });
    assert.ok(before.failures.length > 0);
    assert.ok(before.failures.some((failure) => failure.scope === 'alignment'));

    alignBrandDomains({ root, write: true });
    const after = checkBrandDomains({ root });
    assert.deepEqual(after.failures, []);
    assert.equal(after.primary, 'sdkwork.com');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a repository without the registry is skipped instead of failing', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-brand-domains-empty-'));
  try {
    const result = checkBrandDomains({ root });
    assert.equal(result.skipped, true);
    assert.deepEqual(result.failures, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the CLI exits non-zero on drift and zero once aligned', () => {
  const root = createRoot({ deploymentOrder: ['dtupay.com', 'sdkwork.com', 'birdcoder.com'] });
  try {
    const drifted = spawnSync(process.execPath, [CHECK, '--root', root, '--json'], { encoding: 'utf8' });
    assert.equal(drifted.status, 1);
    assert.match(drifted.stdout, /"scope": "alignment"/u);

    const aligned = spawnSync(process.execPath, [ALIGN, '--root', root, '--write'], { encoding: 'utf8' });
    assert.equal(aligned.status, 0);

    const clean = spawnSync(process.execPath, [CHECK, '--root', root], { encoding: 'utf8' });
    assert.equal(clean.status, 0);
    assert.match(clean.stdout, /sdkwork\.com first across 3 base domain/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an OEM binding outside the declared family fails the check', () => {
  const root = createRoot();
  try {
    write(root, 'etc/oem/oem.catalog.json', {
      schemaVersion: 1, kind: 'sdkwork.oem.catalog', default: 'gamma', oems: { gamma: { binding: 'gamma/oem.json' } },
    });
    write(root, 'etc/oem/gamma/oem.json', {
      schemaVersion: 1,
      kind: 'sdkwork.oem.binding',
      key: 'gamma',
      release: { enabled: false },
      brand: { displayName: 'Gamma', vendorName: 'Gamma', primaryDomain: 'acme.dev' },
      environments: { production: { apiBaseUrl: 'https://api.acme.dev' } },
    });
    const result = checkBrandDomains({ root });
    assert.ok(result.failures.some((failure) => failure.scope === 'oem'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a repository may declare customer-managed OEM bases locally', () => {
  const registry = {
    schemaVersion: 1,
    kind: 'sdkwork.brand-domains',
    primary: 'birdcoder.com',
    bases: ['birdcoder.com', 'sdkwork.com'],
    customerManaged: ['acme.dev'],
  };
  const normalized = validateBrandDomains(registry);
  assert.deepEqual(normalized.customerManaged, ['acme.dev']);
  // The registered family is untouched: a customer domain never joins bases.
  assert.deepEqual(normalized.bases, ['birdcoder.com', 'sdkwork.com']);

  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-brand-customer-'));
  try {
    write(root, 'etc/brand-domains.json', registry);
    assert.deepEqual(customerManagedBaseDomains(root), ['acme.dev']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  for (const [customerManaged, pattern] of [
    [['sdkwork.com'], /framework-registered base/u],
    [['acme'], /two DNS labels/u],
    [['ACME.dev'], /lowercase/u],
    [['acme.dev', 'acme.dev'], /repeats the customer-managed base domain/u],
    ['acme.dev', /must be an array/u],
  ]) {
    assert.throws(
      () => validateBrandDomains({ ...registry, customerManaged }),
      pattern,
    );
  }
});

test('customer-managed topology hosts are allowed only when declared', () => {
  const root = createRoot();
  try {
    write(root, 'etc/brand-domains.json', {
      schemaVersion: 1,
      kind: 'sdkwork.brand-domains',
      primary: 'sdkwork.com',
      bases: BASES,
      customerManaged: ['acme.dev'],
    });
    write(root, 'specs/topology.spec.json', {
      schemaVersion: 5,
      kind: 'sdkwork.app.topology',
      cloudPublicHosts: {
        'application.public-ingress': { httpHosts: [...BASES.map((base) => `app.${base}`), 'api.acme.dev'] },
      },
    });
    const declared = checkBrandDomains({ root });
    assert.equal(
      declared.failures.filter((failure) => failure.scope === 'topology').length,
      0,
      JSON.stringify(declared.failures),
    );

    write(root, 'specs/topology.spec.json', {
      schemaVersion: 5,
      kind: 'sdkwork.app.topology',
      cloudPublicHosts: {
        'application.public-ingress': { httpHosts: [...BASES.map((base) => `app.${base}`), 'api.other.dev'] },
      },
    });
    const undeclared = checkBrandDomains({ root });
    assert.ok(undeclared.failures.some((failure) => failure.scope === 'topology'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
