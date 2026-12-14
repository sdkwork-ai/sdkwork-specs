import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { materializeClientEnv } from './materialize-client-env.mjs';
import { materializeTopologyEnv } from './materialize-topology-env.mjs';
import {
  assertOemSurfaceConfigFile,
  materializeOemSurfaceConfigs,
  oemSurfaceConfigFileName,
} from './oem-surface-config.mjs';
import {
  normalizeOemDomain,
  resolveReleaseOem,
  resolveSelectedOem,
} from './oem-binding.mjs';

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-surface-config-'));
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
        },
        requiredOutputKeys: [
          'VITE_SDKWORK_API_BASE_URL',
          'VITE_SDKWORK_ENVIRONMENT',
          'VITE_SDKWORK_DEPLOYMENT_PROFILE',
          'VITE_SDKWORK_PROFILE_ID',
          'VITE_SDKWORK_RUNTIME_TARGET',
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
    '',
  ].join('\n'));
  write(root, 'etc/oem/oem.catalog.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'acme',
    oems: {
      acme: { label: 'Acme', binding: 'acme/oem.json' },
      staged: { label: 'Staged', binding: 'staged/oem.json' },
    },
  }, null, 2));
  const environments = Object.fromEntries(
    ['development', 'test', 'staging', 'demo', 'production'].map((environment) => [
      environment,
      {
        apiBaseUrl: `https://api${{
          development: '-dev',
          test: '-test',
          staging: '-staging',
          demo: '-demo',
          production: '',
        }[environment]}.acme.example.com`,
        deployBaseUrl: 'https://deploy.acme.example.com',
        iamBaseUrl: 'https://iam.acme.example.com',
        tenantId: '200001',
        organizationId: '0',
      },
    ]),
  );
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
    environments,
    repository: { deployApplicationId: '9001' },
    surfaces: {
      'app-pc': { deployApplicationId: '9001' },
    },
    tokens: { permissionScope: ['iam:self'], ownershipScope: 'TENANT' },
  }, null, 2));
  write(root, 'etc/oem/staged/oem.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: 'staged',
    release: { enabled: false },
    brand: {
      displayName: 'Staged',
      vendorName: 'Staged',
      primaryDomain: 'staged.example.com',
      domainSuffix: 'staged.example.com',
    },
    cluster: {
      id: 'staged-production',
      databaseProfileRef: 'SDKWORK_OEM_STAGED_DATABASE_PROFILE',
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
          apiBaseUrl: `https://api${{
            development: '-dev',
            test: '-test',
            staging: '-staging',
            demo: '-demo',
            production: '',
          }[environment]}.staged.example.com`,
          deployBaseUrl: 'https://deploy.staged.example.com',
          iamBaseUrl: 'https://iam.staged.example.com',
          tenantId: '300001',
          organizationId: '0',
        },
      ]),
    ),
  }, null, 2));
  return root;
}

test('the OEM domain is the explicit release selection and names the config files', () => {
  const root = createRoot();
  try {
    assert.equal(normalizeOemDomain('ACME.example.com'), 'acme.example.com');
    assert.equal(resolveSelectedOem({ rootDir: root, domain: 'acme.example.com' }).key, 'acme');
    assert.equal(resolveReleaseOem({ rootDir: root, domain: 'acme.example.com' }).key, 'acme');
    assert.throws(
      () => resolveReleaseOem({ rootDir: root }),
      /requires an explicit OEM domain/u,
    );
    assert.throws(
      () => resolveReleaseOem({ rootDir: root, domain: 'staged.example.com' }),
      /staged/u,
    );
    assert.throws(
      () => resolveSelectedOem({ rootDir: root, oem: 'acme', domain: 'staged.example.com' }),
      /select different bindings/u,
    );
    const name = oemSurfaceConfigFileName({
      domain: 'acme.example.com',
      surfaceId: 'app-pc',
      profileId: 'cloud.production',
      format: 'vite',
    });
    assert.match(name, /^acme\.example\.com\.app-pc\.cloud\.production\.env$/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('surface configs are named by domain, match the carrier, and fail when tampered', () => {
  const root = createRoot();
  try {
    materializeTopologyEnv({ root, oem: 'acme' });
    materializeClientEnv({ rootDir: root, oem: 'acme', oemDomain: 'acme.example.com' });
    const result = materializeOemSurfaceConfigs({
      rootDir: root,
      oemDomain: 'acme.example.com',
    });
    assert.equal(result.fileCount, 1);
    const configPath = path.join(
      root,
      'etc', 'oem', 'acme', 'config', 'acme.example.com',
      'acme.example.com.app-pc.cloud.production.env',
    );
    assert.match(readFileSync(configPath, 'utf8'), /SDKWORK_ACCESS_TOKEN=eyJ/u);
    const carrier = readFileSync(
      path.join(root, 'apps', 'app-pc', '.env.cloud.production'),
      'utf8',
    );
    assert.equal(readFileSync(configPath, 'utf8'), carrier);
    assert.equal(
      assertOemSurfaceConfigFile({
        rootDir: root,
        domain: 'acme.example.com',
        surfaceId: 'app-pc',
        profileId: 'cloud.production',
        format: 'vite',
        content: carrier,
      }).entry.file,
      'acme.example.com.app-pc.cloud.production.env',
    );
    materializeOemSurfaceConfigs({
      rootDir: root,
      oemDomain: 'acme.example.com',
      check: true,
    });
    writeFileSync(configPath, `${carrier}\n# tampered\n`, 'utf8');
    assert.throws(
      () => materializeOemSurfaceConfigs({
        rootDir: root,
        oemDomain: 'acme.example.com',
        check: true,
      }),
      /is stale/u,
    );
    writeFileSync(configPath, carrier, 'utf8');
    assert.throws(
      () => assertOemSurfaceConfigFile({
        rootDir: root,
        domain: 'acme.example.com',
        surfaceId: 'app-pc',
        profileId: 'cloud.production',
        format: 'vite',
        content: `${carrier}\n# another carrier\n`,
      }),
      /does not match the runtime carrier/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
