import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkOemBindingStandard } from './check-oem-binding-standard.mjs';
import { materializeTopologyEnv } from './materialize-topology-env.mjs';

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function binding(key, anchors) {
  const domain = `${key}.example.com`;
  return {
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key,
    release: { enabled: true },
    brand: {
      displayName: `${key} brand`,
      vendorName: key,
      primaryDomain: domain,
      domainSuffix: domain,
      domainPattern: '{slug}.{env}.{suffix}',
    },
    cluster: {
      id: `${key}-cluster`,
      databaseProfileRef: `SDKWORK_OEM_${key.toUpperCase()}_DATABASE_PROFILE`,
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
          }[environment]}.${domain}`,
          deployBaseUrl: `https://deploy.${domain}`,
          iamBaseUrl: `https://iam.${domain}`,
          tenantId: anchors.tenant,
          organizationId: '0',
        },
      ]),
    ),
    repository: { deployApplicationId: anchors.repository },
    surfaces: { 'app-pc': { deployApplicationId: anchors.surface } },
  };
}

function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-gate-'));
  write(root, 'etc/sdkwork.deployment.config.json', JSON.stringify({
    profiles: {
      'standalone.development': { config: 'topology/standalone.development.env' },
      'cloud.production': { config: 'topology/cloud.production.env' },
    },
  }, null, 2));
  write(root, 'specs/topology.spec.json', JSON.stringify({
    envKeys: {
      deploymentProfile: 'APP_DEPLOYMENT_PROFILE',
      environment: 'APP_ENVIRONMENT',
      profileId: 'APP_PROFILE_ID',
      apiGatewayBaseUrl: 'SDKWORK_APP_API',
      clientApiGatewayBaseUrl: 'VITE_SDKWORK_APP_API',
    },
  }, null, 2));
  write(root, 'etc/client-env.materialization.json', JSON.stringify({
    surfaces: [
      {
        id: 'app-pc',
        root: 'apps/app-pc',
        format: 'vite',
        runtimeTarget: 'browser',
        accessToken: { appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID', tenantId: '100001', organizationId: '0' },
      },
    ],
  }, null, 2));
  write(root, 'etc/topology/overrides/standalone.development.env', [
    'APP_DEPLOYMENT_PROFILE=standalone',
    'APP_ENVIRONMENT=development',
    'APP_PROFILE_ID=standalone.development',
    '',
  ].join('\n'));
  write(root, 'etc/topology/overrides/cloud.production.env', [
    'APP_DEPLOYMENT_PROFILE=cloud',
    'APP_ENVIRONMENT=production',
    'APP_PROFILE_ID=cloud.production',
    '',
  ].join('\n'));
  write(root, 'etc/oem/oem.catalog.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'alpha',
    oems: {
      alpha: { label: 'Alpha', binding: 'alpha/oem.json' },
      beta: { label: 'Beta', binding: 'beta/oem.json' },
    },
  }, null, 2));
  write(root, 'etc/oem/alpha/oem.json', JSON.stringify(binding('alpha', {
    repository: '9101', surface: '9102', tenant: '100001',
  }), null, 2));
  write(root, 'etc/oem/beta/oem.json', JSON.stringify(binding('beta', {
    repository: '9201', surface: '9202', tenant: '200001',
  }), null, 2));
  materializeTopologyEnv({ root, oemDomain: 'alpha.example.com' });
  return root;
}

test('the gate passes the selected binding and fails a foreign selection', () => {
  const root = createRoot();
  try {
    const ok = checkOemBindingStandard({ rootDir: root, domain: 'alpha.example.com' });
    assert.equal(ok.failures.length, 0, JSON.stringify(ok.failures));
    assert.equal(ok.selectedOem, 'alpha');
    assert.equal(ok.profiles.length, 2);

    const foreign = checkOemBindingStandard({ rootDir: root, domain: 'beta.example.com' });
    assert.ok(foreign.failures.length > 0);
    assert.match(JSON.stringify(foreign.failures), /SDKWORK_OEM=alpha/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a read-only gate without an explicit domain follows the OEM recorded in the resolved profiles', () => {
  const root = createRoot();
  try {
    materializeTopologyEnv({ root, oemDomain: 'beta.example.com' });
    const result = checkOemBindingStandard({
      rootDir: root,
      env: {},
      all: true,
    });
    assert.equal(result.selectedOem, 'beta', JSON.stringify(result.failures));
    assert.equal(
      result.failures.filter((entry) => entry.scope === 'profile').length,
      0,
      JSON.stringify(result.failures),
    );
    const foreign = checkOemBindingStandard({ rootDir: root, domain: 'alpha.example.com' });
    assert.ok(foreign.failures.length > 0);
    assert.match(JSON.stringify(foreign.failures), /SDKWORK_OEM=beta/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('the gate fails a binding change that the resolved profile does not carry', () => {
  const root = createRoot();
  try {
    const bindingPath = path.join(root, 'etc', 'oem', 'alpha', 'oem.json');
    const alpha = JSON.parse(readFileSync(bindingPath, 'utf8'));
    alpha.brand.displayName = 'Renamed Alpha';
    writeFileSync(bindingPath, JSON.stringify(alpha, null, 2));
    const result = checkOemBindingStandard({ rootDir: root, domain: 'alpha.example.com' });
    assert.ok(result.failures.length > 0);
    assert.match(JSON.stringify(result.failures), /binding digest|BRAND_NAME/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('release-context verification does not require the tracked carrier to be re-materialized for another OEM', () => {
  const root = createRoot();
  try {
    const result = checkOemBindingStandard({
      rootDir: root,
      domain: 'beta.example.com',
      all: true,
      releaseContext: true,
    });
    assert.equal(result.selectedOem, 'beta');
    assert.equal(result.profiles.length, 0);
    assert.ok(
      !result.failures.some((entry) => (
        entry.scope === 'profile' && /records SDKWORK_OEM=alpha/u.test(entry.reason)
      )),
      JSON.stringify(result.failures),
    );
    assert.ok(
      !result.failures.some((entry) => (
        entry.scope === 'release' && /an OEM domain is required/u.test(entry.reason)
      )),
      JSON.stringify(result.failures),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
