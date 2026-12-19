#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildBrowserClient,
  canonicalRootBuildCommand,
  discoverBrowserAppRoots,
  materializeBrowserRuntimeEnv,
  normalizeEnvironmentAlias,
} from './build-browser-client.mjs';
import { checkBrowserBuildScripts } from './check-browser-build-scripts.mjs';

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-browser-build-'));
  const pcRoot = path.join(root, 'apps', 'sdkwork-demo-pc');
  fs.mkdirSync(pcRoot, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', scripts: {} }, null, 2));
  fs.writeFileSync(path.join(pcRoot, 'package.json'), JSON.stringify({ name: '@sdkwork/demo-pc', scripts: {} }, null, 2));
  fs.writeFileSync(path.join(pcRoot, 'vite.config.ts'), "export default { build: { outDir: 'dist/prod' } };\n");
  return root;
}

test('normalizeEnvironmentAlias maps dev and prod', () => {
  assert.equal(normalizeEnvironmentAlias('dev'), 'development');
  assert.equal(normalizeEnvironmentAlias('prod'), 'production');
});

test('discoverBrowserAppRoots finds pc and h5 vite apps', () => {
  const root = fixtureRoot();
  const h5Root = path.join(root, 'apps', 'sdkwork-demo-h5');
  fs.mkdirSync(h5Root, { recursive: true });
  fs.writeFileSync(path.join(h5Root, 'package.json'), JSON.stringify({ name: '@sdkwork/demo-h5' }, null, 2));
  fs.writeFileSync(path.join(h5Root, 'vite.config.ts'), "export default {};\n");
  const apps = discoverBrowserAppRoots(root);
  assert.equal(apps.length, 2);
});

test('canonicalRootBuildCommand references build-browser-client.mjs', () => {
  const root = fixtureRoot();
  const siblingSpecs = path.join(root, '..', 'sdkwork-specs', 'tools', 'build-browser-client.mjs');
  if (!fs.existsSync(siblingSpecs)) {
    return;
  }
  const command = canonicalRootBuildCommand(root, 'pc', 'dev');
  assert.match(command, /build-browser-client\.mjs/u);
  assert.match(command, /--architecture pc/u);
  assert.match(command, /--environment dev/u);
});

test('buildBrowserClient dry-run resolves dist alias', async () => {
  const root = fixtureRoot();
  const plan = await buildBrowserClient({
    architecture: 'pc',
    dryRun: true,
    environment: 'dev',
    repositoryRoot: root,
  });
  assert.equal(plan.outDir, 'dist/standalone/dev');
  assert.equal(plan.deploymentProfile, 'standalone');
  assert.equal(plan.viteMode, 'standalone.development');
});

test('buildBrowserClient cloud dry-run resolves profile dist alias', async () => {
  const root = fixtureRoot();
  const plan = await buildBrowserClient({
    architecture: 'pc',
    deploymentProfile: 'cloud',
    dryRun: true,
    environment: 'prod',
    repositoryRoot: root,
  });
  assert.equal(plan.outDir, 'dist/cloud/prod');
  assert.equal(plan.deploymentProfile, 'cloud');
  assert.equal(plan.viteMode, 'cloud.production');
});

test('checkBrowserBuildScripts reports missing root scripts', () => {
  const root = fixtureRoot();
  const issues = checkBrowserBuildScripts(root);
  assert.ok(issues.some((issue) => issue.includes('build:pc:dev')));
});

test('findViteConfig discovers vite.config.web.mjs', async () => {
  const { findViteConfig } = await import('./build-browser-client.mjs');
  const root = fixtureRoot();
  const pcRoot = path.join(root, 'apps', 'sdkwork-demo-pc');
  fs.writeFileSync(path.join(pcRoot, 'vite.config.web.mjs'), "export default {};\n");
  fs.rmSync(path.join(pcRoot, 'vite.config.ts'));
  const configPath = findViteConfig(pcRoot);
  assert.equal(path.basename(configPath), 'vite.config.web.mjs');
});

test('resolveBrowserTypecheckTsconfig prefers build then app then root', async () => {
  const { resolveBrowserTypecheckTsconfig } = await import('./build-browser-client.mjs');
  const root = fixtureRoot();
  const pcRoot = path.join(root, 'apps', 'sdkwork-demo-pc');
  fs.writeFileSync(path.join(pcRoot, 'tsconfig.json'), '{}\n');
  assert.equal(path.basename(resolveBrowserTypecheckTsconfig(pcRoot)), 'tsconfig.json');
  fs.writeFileSync(path.join(pcRoot, 'tsconfig.app.json'), '{}\n');
  assert.equal(path.basename(resolveBrowserTypecheckTsconfig(pcRoot)), 'tsconfig.app.json');
  fs.writeFileSync(path.join(pcRoot, 'tsconfig.build.json'), '{}\n');
  assert.equal(path.basename(resolveBrowserTypecheckTsconfig(pcRoot)), 'tsconfig.build.json');
});

function oemBrowserFixture() {
  const root = fixtureRoot();
  const apiSuffix = {
    development: 'api-dev',
    test: 'api-test',
    staging: 'api-staging',
    demo: 'api-demo',
    production: 'api',
  };
  const writeJson = (relativePath, value) => {
    const filePath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
  };
  writeJson('etc/oem/oem.catalog.json', {
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'acme',
    oems: { acme: { label: 'Acme', binding: 'acme/oem.json' } },
  });
  writeJson('etc/oem/acme/oem.json', {
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: 'acme',
    release: { enabled: true },
    brand: {
      displayName: 'Acme',
      vendorName: 'Acme',
      primaryDomain: 'acme.test',
      domainSuffix: 'acme.test',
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
          apiBaseUrl: `https://${apiSuffix[environment]}.acme.test`,
          deployBaseUrl: 'https://deploy.acme.test',
          iamBaseUrl: 'https://iam.acme.test',
          tenantId: '100001',
          organizationId: '0',
        },
      ]),
    ),
    surfaces: { 'app-pc': { deployApplicationId: '9001' } },
  });
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-pc');
  writeJson('apps/sdkwork-demo-pc/etc/sdkwork.deployment.config.json', {
    profiles: {
      'cloud.production': { source: '../config/browser/runtime-env.cloud.production.json' },
    },
    materialization: { output: '../public/runtime-env.json' },
  });
  writeJson('apps/sdkwork-demo-pc/config/browser/runtime-env.cloud.production.json', {
    deploymentProfile: 'cloud',
    environment: 'production',
    profileId: 'cloud.production',
    runtimeTarget: 'browser',
    browserOriginMode: 'cross-origin',
    appApiBaseUrl: 'https://api.sdkwork.com',
    VITE_SDKWORK_API_BASE_URL: 'https://api.sdkwork.com',
  });
  return { root, appRoot };
}

test('materializeBrowserRuntimeEnv applies the selected OEM identity and origin', () => {
  const { root, appRoot } = oemBrowserFixture();
  const value = materializeBrowserRuntimeEnv({
    appRoot,
    deploymentProfile: 'cloud',
    environment: 'production',
    repositoryRoot: root,
    oemDomain: 'acme.test',
  });
  assert.equal(value.SDKWORK_OEM, 'acme');
  assert.match(value.SDKWORK_OEM_BINDING_SHA256, /^[0-9a-f]{64}$/u);
  assert.equal(value.SDKWORK_BRAND_NAME, 'Acme');
  assert.equal(value.appApiBaseUrl, 'https://api.acme.test');
  assert.equal(value.VITE_SDKWORK_API_BASE_URL, 'https://api.acme.test');

  const written = JSON.parse(
    fs.readFileSync(path.join(appRoot, 'public', 'runtime-env.json'), 'utf8'),
  );
  assert.equal(written.SDKWORK_OEM, 'acme');
  assert.equal(written.appApiBaseUrl, 'https://api.acme.test');
});

test('materializeBrowserRuntimeEnv refuses a source recorded for another OEM', () => {
  const { root, appRoot } = oemBrowserFixture();
  const sourcePath = path.join(
    appRoot,
    'config',
    'browser',
    'runtime-env.cloud.production.json',
  );
  const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  source.SDKWORK_OEM = 'sdkwork';
  fs.writeFileSync(sourcePath, JSON.stringify(source, null, 2));
  assert.throws(
    () => materializeBrowserRuntimeEnv({
      appRoot,
      deploymentProfile: 'cloud',
      environment: 'production',
      repositoryRoot: root,
      oemDomain: 'acme.test',
    }),
    /records SDKWORK_OEM=sdkwork, but the build selected acme/u,
  );
});

test('a staged binding cannot be built', async () => {
  const { root } = oemBrowserFixture();
  const bindingPath = path.join(root, 'etc', 'oem', 'acme', 'oem.json');
  const binding = JSON.parse(fs.readFileSync(bindingPath, 'utf8'));
  binding.release = { enabled: false };
  fs.writeFileSync(bindingPath, JSON.stringify(binding, null, 2));

  await assert.rejects(
    () => buildBrowserClient({
      architecture: 'pc',
      deploymentProfile: 'cloud',
      dryRun: true,
      environment: 'prod',
      repositoryRoot: root,
      oemDomain: 'acme.test',
    }),
    /OEM binding acme is staged \(release\.enabled=false\) and cannot build/u,
  );
});
