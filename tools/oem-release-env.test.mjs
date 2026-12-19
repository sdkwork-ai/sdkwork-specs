import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { renderOemReleaseEnvironment } from './oem-release-env.mjs';

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-release-env-'));
  const environments = Object.fromEntries(
    ['development', 'test', 'staging', 'demo', 'production'].map((environment) => [
      environment,
      {
        apiBaseUrl: `https://${environment === 'production' ? 'api' : `api-${environment}`}.acme.com`,
        deployBaseUrl: `https://${environment === 'production' ? 'api' : `api-${environment}`}.acme.com`,
        iamBaseUrl: `https://${environment === 'production' ? 'api' : `api-${environment}`}.acme.com`,
        tenantId: '100001',
        organizationId: '0',
        publicHosts: [`${environment === 'production' ? 'api' : `api-${environment}`}.acme.com`],
      },
    ]),
  );
  write(root, 'etc/oem/oem.catalog.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'acme',
    oems: { acme: { label: 'Acme', binding: 'acme/oem.json' } },
  }));
  write(root, 'etc/oem/acme/oem.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: 'acme',
    release: { enabled: true },
    brand: {
      displayName: 'Acme',
      vendorName: 'Acme',
      primaryDomain: 'acme.com',
      domainSuffix: 'acme.com',
    },
    cluster: {
      id: 'acme-prod',
      databaseProfileRef: 'acme_prod',
      tokenIssuer: {
        kind: 'sdkwork-iam',
        service: 'sdkwork-iam',
        appAccessTokenPath: '/app/v3/api/iam/app_access_tokens',
      },
    },
    environments,
    repository: { deployApplicationId: '9101' },
    surfaces: { server: { deployApplicationId: '9101' } },
  }));
  return root;
}

test('release runtime env is derived from the binding without a topology carrier', () => {
  const root = createRoot();
  try {
    const rendered = renderOemReleaseEnvironment({ rootDir: root, domain: 'acme.com' });
    assert.equal(rendered.oem.key, 'acme');
    assert.equal(rendered.profiles['standalone.production'].SDKWORK_OEM, 'acme');
    assert.equal(rendered.profiles['standalone.production'].SDKWORK_OEM_DOMAIN, 'acme.com');
    assert.equal(rendered.profiles['standalone.production'].SDKWORK_OEM_API_BASE_URL, '/');
    assert.equal(rendered.profiles['cloud.production'].SDKWORK_OEM_API_BASE_URL, 'https://api.acme.com');
    assert.match(rendered.oem.bindingSha256, /^[a-f0-9]{64}$/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release runtime env refuses the catalog default without an explicit domain', () => {
  const root = createRoot();
  try {
    assert.throws(
      () => renderOemReleaseEnvironment({ rootDir: root, env: {} }),
      /requires an explicit OEM domain/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
