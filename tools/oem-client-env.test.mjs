import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { decodeApplicationAccessToken } from './app-access-token.mjs';
import { materializeClientEnv, parseClientEnvDotenv } from './materialize-client-env.mjs';
import { materializeTopologyEnv } from './materialize-topology-env.mjs';

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-client-env-'));
  write(root, 'etc/sdkwork.deployment.config.json', JSON.stringify({
    profiles: {
      'cloud.production': { config: 'topology/cloud.production.env' },
    },
    environments: {
      production: { cloudApiBaseUrl: 'https://api.default.example.com' },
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
    surfaces: {
      'application.public-ingress': {
        connectivityPlane: 'application',
        httpUrlEnv: 'APP_PUBLIC_HTTP_URL',
        clientHttpEnv: 'VITE_APP_PUBLIC_HTTP_URL',
      },
    },
  }, null, 2));
  write(root, 'etc/client-env.materialization.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.client-env-materialization',
    application: 'app',
    deploymentConfig: 'sdkwork.deployment.config.json',
    profiles: ['cloud.production'],
    sourceIdentity: {
      deploymentProfileKeys: ['APP_DEPLOYMENT_PROFILE'],
      environmentKeys: ['APP_ENVIRONMENT'],
      profileIdKeys: ['APP_PROFILE_ID'],
    },
    surfaces: [
      {
        id: 'app-pc',
        root: 'apps/app-pc',
        format: 'vite',
        runtimeTarget: 'browser',
        accessToken: {
          appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID',
          tenantId: '100001',
          organizationId: '0',
        },
        bindings: {
          VITE_SDKWORK_API_BASE_URL: {
            sources: ['SDKWORK_APP_API', 'VITE_SDKWORK_APP_API'],
            required: true,
          },
          VITE_APP_PUBLIC_HTTP_URL: {
            sources: ['VITE_APP_PUBLIC_HTTP_URL', 'APP_PUBLIC_HTTP_URL'],
            required: true,
          },
        },
        requiredOutputKeys: [
          'VITE_SDKWORK_API_BASE_URL',
          'VITE_APP_PUBLIC_HTTP_URL',
          'VITE_SDKWORK_ENVIRONMENT',
          'VITE_SDKWORK_DEPLOYMENT_PROFILE',
          'VITE_SDKWORK_PROFILE_ID',
          'VITE_SDKWORK_RUNTIME_TARGET',
        ],
      },
      {
        id: 'app-mp',
        root: 'apps/app-mp',
        format: 'mini-program',
        runtimeTarget: 'mini-program',
        accessToken: {
          appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID',
          tenantId: '100001',
          organizationId: '0',
        },
        bindings: {
          SDKWORK_API_BASE_URL: {
            sources: ['SDKWORK_APP_API'],
            required: true,
          },
        },
        requiredOutputKeys: [
          'SDKWORK_API_BASE_URL',
          'SDKWORK_ENVIRONMENT',
          'SDKWORK_DEPLOYMENT_PROFILE',
          'SDKWORK_PROFILE_ID',
          'SDKWORK_RUNTIME_TARGET',
        ],
      },
    ],
  }, null, 2));
  write(root, 'etc/topology/overrides/cloud.production.env', [
    'APP_DEPLOYMENT_PROFILE=cloud',
    'APP_ENVIRONMENT=production',
    'APP_PROFILE_ID=cloud.production',
    'SDKWORK_APP_API=https://api.default.example.com',
    'VITE_SDKWORK_APP_API=https://api.default.example.com',
    'APP_PUBLIC_HTTP_URL=https://router.default.example.com',
    'VITE_APP_PUBLIC_HTTP_URL=https://router.default.example.com',
    '',
  ].join('\n'));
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
          applicationBaseUrl: `https://${{
            development: 'app-dev',
            test: 'app-test',
            staging: 'app-staging',
            demo: 'app-demo',
            production: 'app',
          }[environment]}.acme.example.com`,
          deployBaseUrl: 'https://deploy.acme.example.com',
          iamBaseUrl: 'https://iam.acme.example.com',
          tenantId: '200001',
          organizationId: '0',
        },
      ]),
    ),
    repository: { deployApplicationId: '9001' },
    surfaces: {
      'app-pc': { deployApplicationId: '9001' },
      'app-mp': { deployApplicationId: '9002' },
    },
    tokens: { permissionScope: ['iam:self'], ownershipScope: 'TENANT' },
  }, null, 2));
  return root;
}

test('client materialization writes the OEM brand, API origin, and token anchor', () => {
  const root = createRoot();
  try {
    materializeTopologyEnv({ root, oemDomain: 'acme.example.com' });
    assert.throws(
      () => materializeClientEnv({ rootDir: root }),
      /requires an explicit OEM domain/u,
    );
    materializeClientEnv({ rootDir: root, oemDomain: 'acme.example.com' });
    const profilePath = path.join(root, 'apps', 'app-pc', '.env.cloud.production');
    const values = parseClientEnvDotenv(readFileSync(profilePath, 'utf8'));
    assert.equal(values.VITE_SDKWORK_OEM, 'acme');
    assert.equal(values.VITE_SDKWORK_BRAND_NAME, 'Acme');
    assert.equal(values.VITE_SDKWORK_API_BASE_URL, 'https://api.acme.example.com');
    assert.equal(values.VITE_APP_PUBLIC_HTTP_URL, 'https://app.acme.example.com');
    assert.equal(values.VITE_APP_PUBLIC_HTTP_URL.includes('default.example.com'), false);
    const token = decodeApplicationAccessToken(values.SDKWORK_ACCESS_TOKEN);
    assert.equal(token.payload.app_id, '9001');
    assert.equal(token.payload.aud, '9001');
    assert.equal(token.payload.tenant_id, '200001');
    assert.equal(token.payload.environment, 'production');
    assert.equal(token.payload.deployment_profile, 'cloud');

    const miniProgram = JSON.parse(readFileSync(
      path.join(root, 'apps', 'app-mp', 'config', 'mini-program', 'runtime-env.cloud.production.json'),
      'utf8',
    ));
    assert.equal(miniProgram.SDKWORK_OEM, 'acme');
    assert.equal(miniProgram.SDKWORK_BRAND_NAME, 'Acme');
    assert.equal(miniProgram.SDKWORK_API_BASE_URL, 'https://api.acme.example.com');
    assert.equal(decodeApplicationAccessToken(miniProgram.SDKWORK_ACCESS_TOKEN).payload.app_id, '9002');

    materializeClientEnv({ rootDir: root, check: true });
    assert.throws(
      () => materializeClientEnv({ rootDir: root, check: true, oemDomain: 'unknown.example.com' }),
      /not declared/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
