import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  OEM_BINDING_KIND,
  OEM_CATALOG_KIND,
  expandOemDomainPattern,
  loadOemBinding,
  loadOemCatalog,
  oemBindingDigest,
  oemBindingEnvironmentValues,
  oemEnvironmentSuffix,
  oemSurfaceDomainEnvName,
  readMaterialization,
  resolveSelectedOem,
  validateOemBinding,
  validateOemCatalogSet,
} from './oem-binding.mjs';
import { materializeTopologyEnv } from './materialize-topology-env.mjs';

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function binding(key, overrides = {}) {
  const isA = key === 'alpha';
  const base = isA ? 'alpha.example.com' : 'beta.example.com';
  const apiSuffix = {
    development: 'api-dev',
    test: 'api-test',
    staging: 'api-staging',
    demo: 'api-demo',
    production: 'api',
  };
  const tenant = isA ? '100001' : '200001';
  const anchors = isA
    ? { repository: '1001', pc: '1001', h5: '1002' }
    : { repository: '2001', pc: '2001', h5: '2002' };
  return {
    schemaVersion: 1,
    kind: OEM_BINDING_KIND,
    key,
    release: { enabled: true },
    brand: {
      displayName: `${key} workspace`,
      vendorName: key,
      primaryDomain: base,
      domainSuffix: base,
      domainPattern: '{slug}.{env}.{suffix}',
    },
    cluster: {
      id: `${key}-production`,
      databaseProfileRef: `SDKWORK_OEM_${key.toUpperCase()}_DATABASE_PROFILE`,
      tokenIssuer: {
        kind: 'sdkwork-iam',
        service: 'sdkwork-iam',
        appAccessTokenPath: '/app/v3/api/iam/app_access_tokens',
      },
      ...overrides.cluster,
    },
    environments: Object.fromEntries(
      ['development', 'test', 'staging', 'demo', 'production'].map((environment) => [
        environment,
        {
          apiBaseUrl: `https://${apiSuffix[environment]}.${base}`,
          deployBaseUrl: `https://deploy.${base}`,
          iamBaseUrl: `https://iam.${base}`,
          tenantId: tenant,
          organizationId: '0',
          ...overrides.environments?.[environment],
        },
      ]),
    ),
    repository: {
      deployApplicationId: anchors.repository,
      deployApplicationUuid: isA
        ? '00000000-0000-7000-8000-000000001001'
        : '00000000-0000-7000-8000-000000002001',
    },
    surfaces: {
      'app-pc': {
        deployApplicationId: anchors.pc,
        deployApplicationUuid: isA
          ? '00000000-0000-7000-8000-000000001001'
          : '00000000-0000-7000-8000-000000002001',
      },
      'app-h5': {
        deployApplicationId: anchors.h5,
        deployApplicationUuid: isA
          ? '00000000-0000-7000-8000-000000001002'
          : '00000000-0000-7000-8000-000000002002',
      },
    },
    tokens: { permissionScope: ['iam:self'], ownershipScope: 'TENANT' },
  };
}

function rewriteDomain(root, key, domain) {
  const bindingPath = path.join(root, 'etc', 'oem', key, 'oem.json');
  const value = JSON.parse(readFileSync(bindingPath, 'utf8'));
  const apiSuffix = {
    development: 'api-dev',
    test: 'api-test',
    staging: 'api-staging',
    demo: 'api-demo',
    production: 'api',
  };
  value.brand.primaryDomain = domain;
  value.brand.domainSuffix = domain;
  for (const [environment, entry] of Object.entries(value.environments)) {
    entry.apiBaseUrl = `https://${apiSuffix[environment]}.${domain}`;
    entry.deployBaseUrl = `https://deploy.${domain}`;
    entry.iamBaseUrl = `https://iam.${domain}`;
  }
  writeFileSync(bindingPath, JSON.stringify(value, null, 2));
}

function createRoot({ withOem = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-binding-'));
  write(root, 'etc/sdkwork.deployment.config.json', JSON.stringify({
    profiles: {
      'standalone.development': { config: 'topology/standalone.development.env' },
      'cloud.production': { config: 'topology/cloud.production.env' },
    },
  }, null, 2));
  write(root, 'specs/topology.spec.json', JSON.stringify({
    envKeys: {
      deploymentProfile: 'SDKWORK_DEMO_DEPLOYMENT_PROFILE',
      environment: 'SDKWORK_DEMO_ENVIRONMENT',
      profileId: 'SDKWORK_DEMO_PROFILE_ID',
      apiGatewayBaseUrl: 'SDKWORK_DEMO_API',
      clientApiGatewayBaseUrl: 'VITE_SDKWORK_DEMO_API',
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
        includeKeys: ['VITE_SDKWORK_DEMO_OEM', 'VITE_SDKWORK_DEMO_BRAND'],
        bindings: {
          VITE_SDKWORK_DEMO_API: {
            sources: ['SDKWORK_DEMO_API', 'VITE_SDKWORK_DEMO_API'],
            required: true,
          },
        },
      },
      {
        id: 'app-h5',
        root: 'apps/app-h5',
        format: 'vite',
        runtimeTarget: 'browser',
        accessToken: { appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID', tenantId: '100001', organizationId: '0' },
      },
    ],
  }, null, 2));
  write(root, 'etc/topology/base.env', 'SHARED=base\n');
  write(root, 'etc/topology/overrides/standalone.development.env', [
    'SDKWORK_DEMO_DEPLOYMENT_PROFILE=standalone',
    'SDKWORK_DEMO_ENVIRONMENT=development',
    'SDKWORK_DEMO_PROFILE_ID=standalone.development',
    '',
  ].join('\n'));
  write(root, 'etc/topology/overrides/cloud.production.env', [
    'SDKWORK_DEMO_DEPLOYMENT_PROFILE=cloud',
    'SDKWORK_DEMO_ENVIRONMENT=production',
    'SDKWORK_DEMO_PROFILE_ID=cloud.production',
    '',
  ].join('\n'));
  if (withOem) {
    write(root, 'etc/oem/oem.catalog.json', JSON.stringify({
      schemaVersion: 1,
      kind: OEM_CATALOG_KIND,
      default: 'alpha',
      oems: {
        alpha: { label: 'Alpha', binding: 'alpha/oem.json' },
        beta: { label: 'Beta', binding: 'beta/oem.json' },
      },
    }, null, 2));
    write(root, 'etc/oem/alpha/oem.json', JSON.stringify(binding('alpha'), null, 2));
    write(root, 'etc/oem/beta/oem.json', JSON.stringify(binding('beta'), null, 2));
  }
  return root;
}

test('a repository without etc/oem keeps the legacy materialization', () => {
  const root = createRoot({ withOem: false });
  try {
    assert.equal(loadOemCatalog(root), null);
    assert.equal(resolveSelectedOem({ rootDir: root }), null);
    materializeTopologyEnv({ root });
    const resolved = readFileSync(path.join(root, 'etc', 'topology', 'cloud.production.env'), 'utf8');
    assert.match(resolved, /^SHARED=base$/mu);
    assert.doesNotMatch(resolved, /^SDKWORK_OEM=/mu);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('the OEM layer wins over repository overrides and records the binding', () => {
  const root = createRoot();
  try {
    materializeTopologyEnv({ root, oemDomain: 'alpha.example.com' });
    const resolved = readFileSync(path.join(root, 'etc', 'topology', 'cloud.production.env'), 'utf8');
    assert.match(resolved, /^SDKWORK_OEM=alpha$/mu);
    assert.match(resolved, /^SDKWORK_OEM_BRAND_NAME=.*alpha workspace.*$/mu);
    assert.match(resolved, /^SDKWORK_OEM_PRIMARY_DOMAIN=alpha\.example\.com$/mu);
    assert.match(resolved, /^SDKWORK_DEMO_API=https:\/\/api\.alpha\.example\.com$/mu);
    assert.match(resolved, /^VITE_SDKWORK_DEMO_API=https:\/\/api\.alpha\.example\.com$/mu);
    assert.match(resolved, /^SDKWORK_DEPLOY_APPLICATION_ID=1001$/mu);
    assert.match(resolved, /^SDKWORK_DEPLOY_APPLICATION_ID_APP_H5=1002$/mu);
    assert.match(resolved, /^SDKWORK_OEM_BINDING_SHA256=[0-9a-f]{64}$/mu);
    assert.match(resolved, /# --- oem\/alpha\/oem\.json ---/u);
    assert.doesNotMatch(resolved, /1002\nSDKWORK_DEPLOY_APPLICATION_ID_APP_PC=1002/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('switching the selected OEM rewrites the same canonical profile paths', () => {
  const root = createRoot();
  try {
    materializeTopologyEnv({ root, oemDomain: 'alpha.example.com' });
    const alpha = readFileSync(path.join(root, 'etc', 'topology', 'cloud.production.env'), 'utf8');
    materializeTopologyEnv({ root, oemDomain: 'beta.example.com' });
    const beta = readFileSync(path.join(root, 'etc', 'topology', 'cloud.production.env'), 'utf8');
    assert.match(alpha, /^SDKWORK_OEM=alpha$/mu);
    assert.match(beta, /^SDKWORK_OEM=beta$/mu);
    assert.match(beta, /^SDKWORK_DEPLOY_APPLICATION_ID=2001$/mu);
    assert.match(beta, /^SDKWORK_DEMO_API=https:\/\/api\.beta\.example\.com$/mu);
    assert.notEqual(alpha, beta);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('check mode trusts the OEM recorded in the resolved profile and detects a foreign selection', () => {
  const root = createRoot();
  try {
    materializeTopologyEnv({ root, oemDomain: 'alpha.example.com' });
    materializeTopologyEnv({ root, check: true });
    assert.throws(
      () => materializeTopologyEnv({ root, check: true, oemDomain: 'beta.example.com' }),
      /missing or stale/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a shared topology layer may not carry OEM-owned keys', () => {
  const root = createRoot();
  try {
    write(root, 'etc/topology/overrides/cloud.production.env', [
      'SDKWORK_DEMO_DEPLOYMENT_PROFILE=cloud',
      'SDKWORK_DEMO_ENVIRONMENT=production',
      'SDKWORK_DEMO_PROFILE_ID=cloud.production',
      'SDKWORK_DEPLOY_APPLICATION_ID=9999',
      '',
    ].join('\n'));
    assert.throws(
      () => materializeTopologyEnv({ root, oemDomain: 'alpha.example.com' }),
      /carries OEM-owned key\(s\) SDKWORK_DEPLOY_APPLICATION_ID/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('the catalog set rejects duplicate anchors, API origins, and database profiles', () => {
  const root = createRoot();
  try {
    const betaPath = path.join(root, 'etc', 'oem', 'beta', 'oem.json');
    const beta = JSON.parse(readFileSync(betaPath, 'utf8'));
    beta.repository.deployApplicationId = '1001';
    beta.surfaces['app-pc'].deployApplicationId = '1001';
    writeFileSync(betaPath, JSON.stringify(beta, null, 2));
    assert.throws(() => validateOemCatalogSet(root), /declared by both/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
  const root2 = createRoot();
  try {
    const betaPath = path.join(root2, 'etc', 'oem', 'beta', 'oem.json');
    const beta = JSON.parse(readFileSync(betaPath, 'utf8'));
    beta.environments.production.apiBaseUrl = 'https://api.alpha.example.com';
    writeFileSync(betaPath, JSON.stringify(beta, null, 2));
    assert.throws(() => validateOemCatalogSet(root2), /API origin/u);
  } finally {
    rmSync(root2, { force: true, recursive: true });
  }
  const root3 = createRoot();
  try {
    const betaPath = path.join(root3, 'etc', 'oem', 'beta', 'oem.json');
    const beta = JSON.parse(readFileSync(betaPath, 'utf8'));
    beta.cluster.databaseProfileRef = 'SDKWORK_OEM_ALPHA_DATABASE_PROFILE';
    writeFileSync(betaPath, JSON.stringify(beta, null, 2));
    assert.throws(() => validateOemCatalogSet(root3), /database profile/u);
  } finally {
    rmSync(root3, { force: true, recursive: true });
  }
});

test('a binding derives its native application id and emits it into profile values', () => {
  const root = createRoot();
  try {
    const raw = loadOemBinding(root, 'alpha');
    const validated = validateOemBinding(raw, { key: 'alpha', rootDir: root });
    assert.equal(validated.nativeAppId, 'com.example.alpha');
    const values = oemBindingEnvironmentValues(raw, 'standalone.production');
    assert.equal(values.SDKWORK_OEM_NATIVE_APP_ID, 'com.example.alpha');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('the catalog set refuses OEMs whose domains derive the same or overlapping native ids', () => {
  const root = createRoot();
  try {
    rewriteDomain(root, 'alpha', 'my-brand.com');
    rewriteDomain(root, 'beta', 'mybrand.com');
    assert.throws(
      () => validateOemCatalogSet(root),
      /native application id com\.mybrand is derived by both alpha/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
  const root2 = createRoot();
  try {
    rewriteDomain(root2, 'alpha', 'birdcoder.com');
    rewriteDomain(root2, 'beta', 'test.birdcoder.com');
    assert.throws(() => validateOemCatalogSet(root2), /overlap/u);
  } finally {
    rmSync(root2, { force: true, recursive: true });
  }
});

test('a binding rejects secret-shaped keys and a missing surface anchor', () => {
  const root = createRoot();
  try {
    const alphaPath = path.join(root, 'etc', 'oem', 'alpha', 'oem.json');
    const alpha = JSON.parse(readFileSync(alphaPath, 'utf8'));
    alpha.cluster.databasePassword = 'nope';
    writeFileSync(alphaPath, JSON.stringify(alpha, null, 2));
    assert.throws(() => loadOemBinding(root, 'alpha'), /secret-shaped key/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
  const root2 = createRoot();
  try {
    const alphaPath = path.join(root2, 'etc', 'oem', 'alpha', 'oem.json');
    const alpha = JSON.parse(readFileSync(alphaPath, 'utf8'));
    delete alpha.surfaces['app-h5'];
    writeFileSync(alphaPath, JSON.stringify(alpha, null, 2));
    assert.throws(() => loadOemBinding(root2, 'alpha'), /no anchor for token-bearing surface app-h5/u);
  } finally {
    rmSync(root2, { force: true, recursive: true });
  }
});

test('unknown OEM domains fail instead of falling back', () => {
  const root = createRoot();
  try {
    assert.throws(
      () => resolveSelectedOem({ rootDir: root, domain: 'gamma.example.com' }),
      /not declared/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('the binding digest is stable across key order and changes with a value', () => {
  const root = createRoot();
  try {
    const alpha = loadOemBinding(root, 'alpha');
    const reordered = JSON.parse(JSON.stringify(alpha));
    assert.equal(oemBindingDigest(alpha), oemBindingDigest(reordered));
    reordered.brand.displayName = 'Renamed';
    assert.notEqual(oemBindingDigest(alpha), oemBindingDigest(reordered));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a staged binding may be authored before its deploy applications exist', () => {
  const root = createRoot();
  try {
    const betaPath = path.join(root, 'etc', 'oem', 'beta', 'oem.json');
    const beta = JSON.parse(readFileSync(betaPath, 'utf8'));
    beta.release = { enabled: false };
    delete beta.surfaces;
    delete beta.repository;
    writeFileSync(betaPath, JSON.stringify(beta, null, 2));

    const loaded = loadOemBinding(root, 'beta');
    const validated = validateOemBinding(loaded, { key: 'beta', rootDir: root });
    assert.equal(validated.releaseEnabled, false);
    assert.equal(loaded.surfaces, undefined);

    const catalogSet = validateOemCatalogSet(root);
    assert.equal(catalogSet.bindings.get('beta').release.enabled, false);

    const values = oemBindingEnvironmentValues(catalogSet.bindings.get('alpha'), 'cloud.production', {
      materialization: readMaterialization(root),
    });
    assert.equal(values.SDKWORK_OEM, 'alpha');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('an enabled binding without a surface anchor is still rejected', () => {
  const root = createRoot();
  try {
    const alphaPath = path.join(root, 'etc', 'oem', 'alpha', 'oem.json');
    const alpha = JSON.parse(readFileSync(alphaPath, 'utf8'));
    delete alpha.surfaces;
    writeFileSync(alphaPath, JSON.stringify(alpha, null, 2));
    assert.throws(() => loadOemBinding(root, 'alpha'), /must declare at least one surface anchor/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a staged binding still refuses a synthesized surface anchor', () => {
  const root = createRoot();
  try {
    const betaPath = path.join(root, 'etc', 'oem', 'beta', 'oem.json');
    const beta = JSON.parse(readFileSync(betaPath, 'utf8'));
    beta.release = { enabled: false };
    beta.surfaces['app-pc'].deployApplicationId = 'not-a-number';
    writeFileSync(betaPath, JSON.stringify(beta, null, 2));
    assert.throws(
      () => loadOemBinding(root, 'beta'),
      /surfaces\.app-pc\.deployApplicationId must be a positive decimal/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('the {envSuffix} placeholder carries the lifecycle suffix', () => {
  assert.equal(oemEnvironmentSuffix('production'), '');
  assert.equal(oemEnvironmentSuffix('development'), '-dev');
  assert.equal(oemEnvironmentSuffix('test'), '-test');

  const pattern = 'admin{envSuffix}.{suffix}';
  assert.equal(
    expandOemDomainPattern(pattern, { env: 'production', suffix: 'alpha.example.com' }),
    'admin.alpha.example.com',
  );
  assert.equal(
    expandOemDomainPattern(pattern, { env: 'staging', suffix: 'alpha.example.com' }),
    'admin-staging.alpha.example.com',
  );
  assert.equal(
    expandOemDomainPattern(pattern, { env: 'production', envSuffix: '', suffix: 'alpha.example.com' }),
    'admin.alpha.example.com',
  );
  assert.throws(() => oemEnvironmentSuffix('preview'), /unsupported OEM lifecycle/u);
});

test('a per-surface domain formula reaches the profile values', () => {
  const root = createRoot();
  try {
    const alphaPath = path.join(root, 'etc', 'oem', 'alpha', 'oem.json');
    const alpha = JSON.parse(readFileSync(alphaPath, 'utf8'));
    alpha.surfaces['app-pc'].primaryDomain = 'admin{envSuffix}.{suffix}';
    alpha.surfaces['app-h5'].primaryDomain = 'h5{envSuffix}.{suffix}';
    writeFileSync(alphaPath, JSON.stringify(alpha, null, 2));

    const binding = loadOemBinding(root, 'alpha');
    const production = oemBindingEnvironmentValues(binding, 'cloud.production');
    assert.equal(production[oemSurfaceDomainEnvName('app-pc')], 'admin.alpha.example.com');
    assert.equal(production[oemSurfaceDomainEnvName('app-h5')], 'h5.alpha.example.com');

    const development = oemBindingEnvironmentValues(binding, 'standalone.development');
    assert.equal(development[oemSurfaceDomainEnvName('app-pc')], 'admin-dev.alpha.example.com');
    assert.equal(development[oemSurfaceDomainEnvName('app-h5')], 'h5-dev.alpha.example.com');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a lifecycle host that does not match its environment is rejected', () => {
  const root = createRoot();
  try {
    const alphaPath = path.join(root, 'etc', 'oem', 'alpha', 'oem.json');
    const alpha = JSON.parse(readFileSync(alphaPath, 'utf8'));
    alpha.environments.production.apiBaseUrl = 'https://api-dev.alpha.example.com';
    writeFileSync(alphaPath, JSON.stringify(alpha, null, 2));
    assert.throws(
      () => loadOemBinding(root, 'alpha'),
      /must carry lifecycle suffix <none> for production/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('localized brand names validate and emit per-locale i18n values', () => {
  const root = createRoot();
  try {
    const alpha = binding('alpha');
    alpha.brand.displayNames = { 'en-US': 'Alpha Workspace', 'zh-CN': '阿尔法工作台' };
    alpha.brand.vendorNames = { 'en-US': 'Alpha', 'zh-CN': '阿尔法' };
    const validated = validateOemBinding(alpha, { key: 'alpha', rootDir: root });
    assert.deepEqual(validated.displayNames, { 'en-US': 'Alpha Workspace', 'zh-CN': '阿尔法工作台' });
    const values = oemBindingEnvironmentValues(alpha, 'cloud.production');
    assert.equal(values.SDKWORK_OEM_BRAND_NAME, 'alpha workspace');
    assert.equal(values.SDKWORK_OEM_BRAND_NAME_EN_US, 'Alpha Workspace');
    assert.equal(values.SDKWORK_OEM_BRAND_NAME_ZH_CN, '阿尔法工作台');
    assert.equal(values.SDKWORK_OEM_VENDOR_NAME_EN_US, 'Alpha');
    assert.equal(values.SDKWORK_OEM_LOCALES, 'en-US;zh-CN');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('an invalid localized brand name is rejected', () => {
  const root = createRoot();
  try {
    const badLocale = binding('alpha');
    badLocale.brand.displayNames = { english: 'Alpha' };
    assert.throws(
      () => validateOemBinding(badLocale, { key: 'alpha', rootDir: root }),
      /not a locale tag/u,
    );
    const emptyName = binding('alpha');
    emptyName.brand.vendorNames = { 'zh-CN': '   ' };
    assert.throws(
      () => validateOemBinding(emptyName, { key: 'alpha', rootDir: root }),
      /must be a non-empty name/u,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('an omitted brand.domainPattern expands to the canonical default instead of failing', () => {
  const root = createRoot();
  try {
    const alphaPath = path.join(root, 'etc', 'oem', 'alpha', 'oem.json');
    const alpha = JSON.parse(readFileSync(alphaPath, 'utf8'));
    delete alpha.brand.domainPattern;
    writeFileSync(alphaPath, JSON.stringify(alpha, null, 2), 'utf8');

    // Set validation must not refuse a binding that relies on the documented
    // `{slug}.{env}.{suffix}` default (`OEM_DEPLOYMENT_SPEC.md` §3).
    const set = validateOemCatalogSet(root);
    assert.ok(set.bindings.get('alpha'));

    // The composition layer receives the manifest (it reads `environments` and
    // `surfaces`), so the default pattern must also hold there.
    const values = oemBindingEnvironmentValues(alpha, 'cloud.production', {
      materialization: readMaterialization(root),
    });
    assert.equal(values[oemSurfaceDomainEnvName('app-pc')], 'app-pc.production.alpha.example.com');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
