import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  loadOemRegistrationContext,
  writeOemBindingAnchors,
} from './module-registration.mjs';

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-registration-'));
  write(root, 'etc/client-env.materialization.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.client-env-materialization',
    surfaces: [
      {
        id: 'app-pc',
        root: 'apps/app-pc',
        format: 'vite',
        runtimeTarget: 'browser',
        accessToken: { appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID' },
      },
    ],
  }, null, 2));
  write(root, 'etc/oem/oem.catalog.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'acme',
    oems: { acme: { label: 'Acme', binding: 'acme/oem.json' } },
  }, null, 2));
  write(root, 'etc/oem/acme/oem.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: 'acme',
    release: { enabled: true },
    brand: {
      displayName: 'Acme',
      vendorName: 'Acme',
      primaryDomain: 'acme.example.com',
      domainSuffix: 'acme.example.com',
      domainPattern: '{slug}.{env}.{suffix}',
    },
    cluster: {
      id: 'acme-production',
      databaseProfileRef: 'SDKWORK_OEM_ACME_DATABASE_PROFILE',
      tokenIssuer: {
        kind: 'sdkwork-iam',
        service: 'sdkwork-iam',
        appAccessTokenPath: '/app/v3/api/iam/app_access_tokens',
      },
    },
    environments: Object.fromEntries(
      ['development', 'test', 'staging', 'demo', 'production'].map((environment) => [
        environment,
        {
          apiBaseUrl: `https://${{
            development: 'api-dev',
            test: 'api-test',
            staging: 'api-staging',
            demo: 'api-demo',
            production: 'api',
          }[environment]}.acme.example.com`,
          deployBaseUrl: 'https://deploy.acme.example.com',
          iamBaseUrl: 'https://iam.acme.example.com',
          tenantId: '200001',
          organizationId: '0',
        },
      ]),
    ),
    repository: { deployApplicationId: '9001' },
    surfaces: { 'app-pc': { deployApplicationId: '9001' } },
  }, null, 2));
  return root;
}

test('registration context selects the OEM servers, tenant, and binding path', () => {
  const root = createRoot();
  try {
    const context = loadOemRegistrationContext({ moduleRoot: root, environment: 'production', oemDomain: 'acme.example.com' });
    assert.equal(context.key, 'acme');
    assert.equal(context.envBinding.deployBaseUrl, 'https://deploy.acme.example.com');
    assert.equal(context.envBinding.iamBaseUrl, 'https://iam.acme.example.com');
    assert.equal(context.envBinding.tenantId, '200001');
    assert.match(context.bindingPath, /etc[\\/]oem[\\/]acme[\\/]oem\.json$/u);
    assert.match(context.digest, /^[0-9a-f]{64}$/u);
    assert.throws(
      () => loadOemRegistrationContext({ moduleRoot: root, environment: 'production', oemDomain: 'unknown.example.com' }),
      /not declared/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a surface without its own manifest follows the repository-root anchor', () => {
  const root = createRoot();
  try {
    const context = loadOemRegistrationContext({ moduleRoot: root, environment: 'production', oemDomain: 'acme.example.com' });
    const result = writeOemBindingAnchors({
      moduleRoot: root,
      oemContext: context,
      materializationSurfaces: [{ id: 'app-pc', root: 'apps/app-pc' }],
      report: {
        counts: { failed: 0 },
        entries: [
          { id: 'app', appDir: '.', status: 'reused', deployApplicationId: '9201', deployApplicationUuid: '00000000-0000-7000-8000-000000009201' },
        ],
      },
    });
    assert.deepEqual(result.changed, ['repository=9201', 'app-pc=9201']);
    const binding = JSON.parse(readFileSync(context.bindingPath, 'utf8'));
    assert.equal(binding.repository.deployApplicationId, '9201');
    assert.equal(binding.surfaces['app-pc'].deployApplicationId, '9201');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('returned anchors are written into the selected OEM binding only', () => {
  const root = createRoot();
  try {
    const context = loadOemRegistrationContext({ moduleRoot: root, environment: 'production', oemDomain: 'acme.example.com' });
    const result = writeOemBindingAnchors({
      moduleRoot: root,
      oemContext: context,
      materializationSurfaces: [{ id: 'app-pc', root: 'apps/app-pc' }],
      report: {
        counts: { failed: 0 },
        entries: [
          { id: 'app', appDir: '.', status: 'created', deployApplicationId: '9101', deployApplicationUuid: '00000000-0000-7000-8000-000000009101' },
          { id: 'app/apps/app-pc', appDir: 'apps/app-pc', status: 'created', deployApplicationId: '9102', deployApplicationUuid: '00000000-0000-7000-8000-000000009102' },
        ],
      },
    });
    assert.deepEqual(result.changed, ['repository=9101', 'app-pc=9102']);
    const binding = JSON.parse(readFileSync(context.bindingPath, 'utf8'));
    assert.equal(binding.repository.deployApplicationId, '9101');
    assert.equal(binding.surfaces['app-pc'].deployApplicationId, '9102');
    assert.equal(binding.environments.production.tenantId, '200001');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
