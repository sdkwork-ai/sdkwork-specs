import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  auditWorkspaceOemTokenCoverage,
  buildWorkspaceDiscoveryReport,
  discoverWorkspaceApps,
  generateWorkspaceOemAccessTokens,
  parseWorkspaceOemTokenArgs,
  planWorkspaceOemTokenTasks,
} from './oem-workspace-access-tokens.mjs';

const PROFILE_IDS = ['standalone', 'cloud'].flatMap(
  (deploymentProfile) => ['development', 'test', 'staging', 'demo', 'production']
    .map((environment) => `${deploymentProfile}.${environment}`),
);

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeManifest(root, appKey, extra = {}) {
  writeJson(path.join(root, 'agent.app.config.json'), {
    schemaVersion: 3,
    kind: 'agent.app',
    app: { key: appKey, name: appKey, appType: 'APP_REACT', ...(extra.app ?? {}) },
    backend: {
      appId: appKey,
      tenantId: '100001',
      organizationId: '0',
      ...(extra.backend ?? {}),
    },
    runtime: { family: 'web', framework: 'react', ...(extra.runtime ?? {}) },
    publish: { platforms: ['WEB'] },
  });
}

function minimalBinding(key, domain, { releaseEnabled = true, anchor = '1001', surfaceId = `${key}-pc` } = {}) {
  const origin = (prefix) => `https://${prefix}.${domain}`;
  return {
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key,
    release: { enabled: releaseEnabled },
    brand: {
      displayName: key,
      vendorName: key,
      primaryDomain: domain,
      domainSuffix: domain,
    },
    cluster: {
      id: `${key}-cluster`,
      databaseProfileRef: `${key.replace(/-/gu, '_')}_prod`,
      tokenIssuer: {
        kind: 'sdkwork-iam',
        service: 'sdkwork-iam',
        appAccessTokenPath: '/app/v3/api/iam/app_access_tokens',
      },
    },
    environments: {
      development: {
        apiBaseUrl: origin('api-dev'),
        deployBaseUrl: origin('api-dev'),
        iamBaseUrl: origin('api-dev'),
        tenantId: '100001',
        organizationId: '0',
      },
      test: {
        apiBaseUrl: origin('api-test'),
        deployBaseUrl: origin('api-test'),
        iamBaseUrl: origin('api-test'),
        tenantId: '100001',
        organizationId: '0',
      },
      staging: {
        apiBaseUrl: origin('api-staging'),
        deployBaseUrl: origin('api-staging'),
        iamBaseUrl: origin('api-staging'),
        tenantId: '100001',
        organizationId: '0',
      },
      demo: {
        apiBaseUrl: origin('api-demo'),
        deployBaseUrl: origin('api-demo'),
        iamBaseUrl: origin('api-demo'),
        tenantId: '100001',
        organizationId: '0',
      },
      production: {
        apiBaseUrl: origin('api'),
        deployBaseUrl: origin('api'),
        iamBaseUrl: origin('api'),
        tenantId: '100001',
        organizationId: '0',
      },
    },
    surfaces: {
      [surfaceId]: { deployApplicationId: anchor },
    },
  };
}

function writeModuleOems(moduleRoot, bindingsByKey, defaultKey) {
  const oems = {};
  for (const [key, binding] of Object.entries(bindingsByKey)) {
    writeJson(path.join(moduleRoot, 'etc', 'oem', key, 'oem.json'), binding);
    oems[key] = { label: key, binding: `${key}/oem.json` };
  }
  writeJson(path.join(moduleRoot, 'etc', 'oem', 'oem.catalog.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: defaultKey,
    oems,
  });
}

function writeMaterialization(moduleRoot, application, surfaces) {
  writeJson(path.join(moduleRoot, 'etc', 'client-env.materialization.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.client-env-materialization',
    application,
    command: 'pnpm workflow:materialize-client-env',
    profiles: PROFILE_IDS,
    surfaces: surfaces.map((surface) => ({
      id: surface.id,
      root: surface.root,
      format: surface.format ?? 'vite',
      runtimeTarget: surface.runtimeTarget ?? 'browser',
      accessToken: {
        appIdEnv: `SDKWORK_DEPLOY_APPLICATION_ID_${surface.id.toUpperCase().replace(/[^A-Z0-9]+/gu, '_')}`,
        tenantId: '100001',
        organizationId: '0',
        permissionScope: ['iam:self'],
      },
    })),
  });
}

function writeFakeViteTokens(appRoot) {
  for (const profileId of PROFILE_IDS) {
    writeFileSync(
      path.join(appRoot, `.env.${profileId}`),
      `SDKWORK_ACCESS_TOKEN=dummy.${profileId}\n`,
      'utf8',
    );
  }
}

function createFixture() {
  const workspaceRoot = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-workspace-tokens-'));
  const alpha = path.join(workspaceRoot, 'sdkwork-alpha');
  writeManifest(alpha, 'sdkwork-alpha');
  const alphaPc = path.join(alpha, 'apps', 'sdkwork-alpha-pc');
  writeManifest(alphaPc, 'sdkwork-alpha-pc');
  writeFakeViteTokens(alphaPc);
  // Nested app directories below apps/* are not application roots.
  writeJson(path.join(alpha, 'apps', 'sdkwork-alpha-pc', 'nested', 'agent.app.config.json'), {});
  writeMaterialization(alpha, 'sdkwork-alpha', [
    { id: 'sdkwork-alpha-pc', root: 'apps/sdkwork-alpha-pc' },
  ]);
  writeModuleOems(alpha, {
    aida: minimalBinding('aida', 'aidaxuesheng.com', { anchor: '1001', surfaceId: 'sdkwork-alpha-pc' }),
    bird: minimalBinding('bird', 'birdcoder.com', { anchor: '1002', surfaceId: 'sdkwork-alpha-pc' }),
    staged: minimalBinding('staged', 'staged.example.com', {
      releaseEnabled: false,
      anchor: '1003',
      surfaceId: 'sdkwork-alpha-pc',
    }),
  }, 'aida');

  const beta = path.join(workspaceRoot, 'sdkwork-beta');
  const betaH5 = path.join(beta, 'apps', 'sdkwork-beta-h5');
  writeManifest(betaH5, 'sdkwork-beta-h5');
  writeFakeViteTokens(betaH5);
  writeMaterialization(beta, 'sdkwork-beta', [
    { id: 'sdkwork-beta-h5', root: 'apps/sdkwork-beta-h5' },
  ]);
  writeModuleOems(beta, {
    aida: minimalBinding('aida', 'aidaxuesheng.com', { anchor: '2001', surfaceId: 'sdkwork-beta-h5' }),
    bird: minimalBinding('bird', 'birdcoder.com', { anchor: '2002', surfaceId: 'sdkwork-beta-h5' }),
  }, 'bird');

  const gamma = path.join(workspaceRoot, 'sdkwork-gamma');
  writeManifest(gamma, 'sdkwork-gamma');
  // No catalog: a single-identity module the OEM token tool reports as skipped.
  return { workspaceRoot, alpha, beta, gamma };
}

test('workspace OEM discovery reads only declared manifests and OEM catalogs', () => {
  const fixture = createFixture();
  try {
    const inventory = discoverWorkspaceApps({ workspaceRoot: fixture.workspaceRoot });
    assert.equal(inventory.moduleCount, 3);
    assert.equal(inventory.moduleCountWithCatalog, 2);
    assert.equal(inventory.appCount, 4);
    assert.deepEqual(inventory.modules.map((module) => module.name), [
      'sdkwork-alpha',
      'sdkwork-beta',
      'sdkwork-gamma',
    ]);
    const alpha = inventory.modules.find((module) => module.name === 'sdkwork-alpha');
    assert.deepEqual(alpha.apps.map((app) => app.relativeRoot), ['.', 'apps/sdkwork-alpha-pc']);
    assert.equal(alpha.apps[1].appKey, 'sdkwork-alpha-pc');
    assert.deepEqual(alpha.oemKeys, ['aida', 'bird', 'staged']);
    const gamma = inventory.modules.find((module) => module.name === 'sdkwork-gamma');
    assert.deepEqual(gamma.oemKeys, []);
    assert.equal(gamma.oemCatalogPath, '');
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM planning selects explicit domains and enumerates all bindings without defaults', () => {
  const fixture = createFixture();
  try {
    const explicit = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['public'],
    });
    assert.deepEqual(explicit.domains, ['aidaxuesheng.com']);
    assert.deepEqual(
      explicit.tasks.map((task) => [task.moduleName, task.domain, task.oemKey]),
      [
        ['sdkwork-alpha', 'aidaxuesheng.com', 'aida'],
        ['sdkwork-beta', 'aidaxuesheng.com', 'aida'],
      ],
    );
    assert.ok(explicit.skipped.some((entry) => entry.module === 'sdkwork-gamma'
      && entry.reason === 'no-oem-catalog'));

    const all = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      allOems: true,
      stages: ['public'],
    });
    assert.deepEqual(
      all.tasks.map((task) => [task.moduleName, task.domain]),
      [
        ['sdkwork-alpha', 'aidaxuesheng.com'],
        ['sdkwork-alpha', 'birdcoder.com'],
        ['sdkwork-beta', 'aidaxuesheng.com'],
        ['sdkwork-beta', 'birdcoder.com'],
      ],
    );
    assert.ok(all.skipped.some((entry) => entry.module === 'sdkwork-alpha'
      && entry.domain === 'staged.example.com'
      && entry.reason === 'binding-staged'));

    const staged = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['staged.example.com'],
      stages: ['public'],
    });
    assert.equal(staged.tasks.length, 1);
    assert.match(staged.tasks[0].preflightError, /staged \(release\.enabled=false\)/u);

    assert.throws(
      () => planWorkspaceOemTokenTasks({
        workspaceRoot: fixture.workspaceRoot,
        oemDomains: ['missing.example.com'],
      }),
      /not declared by any discovered workspace module/u,
    );
    assert.throws(
      () => planWorkspaceOemTokenTasks({
        workspaceRoot: fixture.workspaceRoot,
        env: {},
      }),
      /explicit OEM domain is required/u,
    );
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM token execution reuses one developer session per domain and never reports secrets', async () => {
  const fixture = createFixture();
  try {
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['public', 'runtime'],
    });
    const calls = {
      build: [],
      refresh: [],
      session: 0,
    };
    const reportPath = path.join(fixture.workspaceRoot, 'report.json');
    const report = await generateWorkspaceOemAccessTokens({
      plan,
      workspace: fixture.workspaceRoot,
      stages: ['public', 'runtime'],
      concurrency: 2,
      report: reportPath,
    }, {
      env: {},
      prepareBuildContext: ({ rootDir, oemDomain, check }) => {
        calls.build.push({ rootDir, oemDomain, check });
        return {
          key: 'aida',
          domain: oemDomain,
          digest: 'digest-aida',
          topologyFiles: 4,
          carrierFiles: 3,
          surfaceConfig: { fileCount: 2, directory: 'etc/oem/aida/config/aidaxuesheng.com' },
        };
      },
      refreshRuntimeTokens: async (input) => {
        calls.refresh.push(input);
        return {
          ok: true,
          plan: {
            dryRun: input.dryRun,
            outputDir: '/private/tokens/aidaxuesheng.com/aida/production',
            tokenPath: '/app/v3/api/iam/app_access_tokens',
            surfaces: [{ surfaceId: 'surface-a' }],
          },
          written: input.dryRun ? [] : ['/private/tokens/aidaxuesheng.com/aida/production/surface-a.json'],
        };
      },
      mintManagementSession: async () => {
        calls.session += 1;
        return { accessToken: 'runtime-session-access-secret', authToken: 'runtime-session-auth-secret' };
      },
      loadDeveloper: ({ domain }) => ({
        domain,
        username: 'developer',
        password: 'developer-password-secret',
        authToken: '',
        path: `~/.sdkwork/iam-bootstrap/${domain}/production.json`,
      }),
    });
    assert.equal(report.ok, true);
    assert.equal(report.counts.tasks, 2);
    assert.equal(report.counts.completed, 2);
    assert.equal(calls.build.length, 2);
    assert.deepEqual(calls.build.map((call) => call.oemDomain), ['aidaxuesheng.com', 'aidaxuesheng.com']);
    assert.equal(calls.refresh.length, 2);
    assert.equal(calls.session, 1, 'one domain-local developer session is reused across modules');
    assert.equal(calls.refresh[0].managementSession.accessToken, 'runtime-session-access-secret');
    assert.equal(calls.refresh[1].managementSession.accessToken, 'runtime-session-access-secret');
    const serialized = readFileSync(reportPath, 'utf8');
    assert.doesNotMatch(serialized, /developer-password-secret|runtime-session-access-secret|runtime-session-auth-secret/u);
    assert.doesNotMatch(JSON.stringify(report), /developer-password-secret|runtime-session-access-secret/u);
    const parsed = JSON.parse(serialized);
    assert.equal(parsed.tasks[0].stages.runtime.writtenFiles, 1);
    assert.equal(parsed.tasks[0].developerProfilePath, '~/.sdkwork/iam-bootstrap/aidaxuesheng.com/production.json');
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM dry-run plans public output and requires the domain developer for runtime', async () => {
  const fixture = createFixture();
  try {
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['public', 'runtime'],
    });
    let buildCalls = 0;
    let refreshCalls = 0;
    const report = await generateWorkspaceOemAccessTokens({
      plan,
      workspace: fixture.workspaceRoot,
      stages: ['public', 'runtime'],
      dryRun: true,
      concurrency: 1,
    }, {
      env: {},
      prepareBuildContext: () => { buildCalls += 1; throw new Error('public dry-run must not materialize'); },
      refreshRuntimeTokens: async (input) => {
        refreshCalls += 1;
        assert.equal(input.dryRun, true);
        assert.equal(input.managementSession, null);
        return {
          ok: true,
          plan: {
            dryRun: true,
            outputDir: '/private/tokens',
            tokenPath: '/app/v3/api/iam/app_access_tokens',
            surfaces: [{ surfaceId: 'surface-a' }],
          },
          written: [],
        };
      },
      loadDeveloper: ({ domain }) => ({
        domain,
        username: 'developer',
        password: 'developer-password-secret',
        authToken: '',
        path: `/private/${domain}/production.json`,
      }),
    });
    assert.equal(report.ok, true);
    assert.equal(buildCalls, 0);
    assert.equal(refreshCalls, 2);
    assert.equal(report.tasks[0].stages.public.planned, true);

    const missingDeveloper = await generateWorkspaceOemAccessTokens({
      plan: { ...plan, tasks: [plan.tasks[0]] },
      workspace: fixture.workspaceRoot,
      stages: ['runtime'],
      dryRun: true,
    }, {
      env: {},
      loadDeveloper: ({ domain }) => {
        throw new Error(`missing local developer for OEM domain ${domain}`);
      },
      refreshRuntimeTokens: async () => { throw new Error('must not reach HTTP without developer'); },
    });
    assert.equal(missingDeveloper.ok, false);
    assert.match(missingDeveloper.tasks[0].error, /missing local developer/u);
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM token execution recovers a missing profile and a rejected developer login once', async () => {
  const fixture = createFixture();
  try {
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['runtime'],
    });
    const oneTask = { ...plan, tasks: [plan.tasks[0]] };
    const recoveredCredentials = {
      domain: 'aidaxuesheng.com',
      username: 'developer',
      password: 'recovered-password-secret',
      authToken: '',
      path: '/private/aidaxuesheng.com/production.json',
    };
    const refresh = async (input) => {
      assert.equal(input.username, 'developer');
      assert.equal(input.managementSession.accessToken, 'session-access-secret');
      return {
        ok: true,
        plan: {
          dryRun: false,
          outputDir: '/private/tokens',
          tokenPath: '/app/v3/api/iam/app_access_tokens',
          surfaces: [{ surfaceId: 'surface-a' }],
        },
        written: ['/private/tokens/surface-a.json'],
      };
    };
    const session = async () => ({
      accessToken: 'session-access-secret',
      authToken: 'session-auth-secret',
      deployAccessToken: 'deploy-access-secret',
      deployAuthToken: 'deploy-auth-secret',
    });

    // Missing local profile: the recovery path runs once, then the reloaded
    // domain profile drives the run.
    let missingLoads = 0;
    let missingRecoveries = 0;
    const missingReport = await generateWorkspaceOemAccessTokens({
      plan: oneTask,
      workspace: fixture.workspaceRoot,
      stages: ['runtime'],
      concurrency: 1,
    }, {
      env: {},
      loadDeveloper: () => {
        missingLoads += 1;
        if (missingLoads === 1) throw new Error('missing local developer profile');
        return recoveredCredentials;
      },
      recoverDeveloper: async ({ oemDomain }) => {
        missingRecoveries += 1;
        assert.equal(oemDomain, 'aidaxuesheng.com');
      },
      mintManagementSession: session,
      refreshRuntimeTokens: refresh,
    });
    assert.equal(missingReport.ok, true, JSON.stringify(missingReport.tasks[0]));
    assert.equal(missingRecoveries, 1);
    assert.equal(missingReport.tasks[0].developerProfilePath, recoveredCredentials.path);

    // Rejected password: the management-session login fails, recovery replaces
    // the credential, and the session is minted again with the recovered one.
    let rejectedLoads = 0;
    let rejectedMints = 0;
    let rejectedRecoveries = 0;
    const rejectedReport = await generateWorkspaceOemAccessTokens({
      plan: oneTask,
      workspace: fixture.workspaceRoot,
      stages: ['runtime'],
      concurrency: 1,
    }, {
      env: {},
      loadDeveloper: () => {
        rejectedLoads += 1;
        return {
          ...recoveredCredentials,
          password: rejectedLoads === 1 ? 'stale-password-secret' : recoveredCredentials.password,
        };
      },
      recoverDeveloper: async () => { rejectedRecoveries += 1; },
      mintManagementSession: async (input) => {
        rejectedMints += 1;
        if (rejectedMints === 1) throw new Error('developer login rejected: invalid credentials');
        assert.equal(input.password, recoveredCredentials.password);
        return session();
      },
      refreshRuntimeTokens: refresh,
    });
    assert.equal(rejectedReport.ok, true, JSON.stringify(rejectedReport.tasks[0]));
    assert.equal(rejectedRecoveries, 1);
    assert.equal(rejectedMints, 2);
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM coverage audit passes for declared apps and flags undeclared new apps', () => {
  const fixture = createFixture();
  try {
    const initial = auditWorkspaceOemTokenCoverage({
      workspaceRoot: fixture.workspaceRoot,
      verifySurfaceConfigs: false,
    });
    assert.equal(initial.ok, true, JSON.stringify(initial.errors));
    assert.equal(initial.counts.modules, 3);
    assert.equal(initial.counts.clientApps, 2);
    assert.equal(initial.counts.oemModules, 2);
    assert.equal(initial.counts.releaseBindings, 4);
    assert.equal(initial.counts.tokenSurfaces, 2);

    const newApp = path.join(fixture.alpha, 'apps', 'sdkwork-alpha-web');
    writeManifest(newApp, 'sdkwork-alpha-web');
    writeFakeViteTokens(newApp);
    const gap = auditWorkspaceOemTokenCoverage({
      workspaceRoot: fixture.workspaceRoot,
      verifySurfaceConfigs: false,
    });
    assert.equal(gap.ok, false);
    assert.ok(gap.errors.some((error) => error.module === 'sdkwork-alpha'
      && error.app === 'apps/sdkwork-alpha-web'
      && error.code === 'undeclared-app-surface'));

    // Declare the new surface and both release-enabled OEM anchors; coverage
    // now includes the new app without any code or registry edit.
    const materializationPath = path.join(
      fixture.alpha,
      'etc',
      'client-env.materialization.json',
    );
    const materialization = JSON.parse(readFileSync(materializationPath, 'utf8'));
    materialization.surfaces.push({
      id: 'sdkwork-alpha-web',
      root: 'apps/sdkwork-alpha-web',
      format: 'vite',
      runtimeTarget: 'browser',
      accessToken: {
        appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID_SDKWORK_ALPHA_WEB',
        tenantId: '100001',
        organizationId: '0',
        permissionScope: ['iam:self'],
      },
    });
    writeJson(materializationPath, materialization);
    for (const [key, anchor] of [['aida', '1004'], ['bird', '1005']]) {
      const bindingPath = path.join(fixture.alpha, 'etc', 'oem', key, 'oem.json');
      const binding = JSON.parse(readFileSync(bindingPath, 'utf8'));
      binding.surfaces['sdkwork-alpha-web'] = { deployApplicationId: anchor };
      writeJson(bindingPath, binding);
    }
    const covered = auditWorkspaceOemTokenCoverage({
      workspaceRoot: fixture.workspaceRoot,
      verifySurfaceConfigs: false,
    });
    assert.equal(covered.ok, true, JSON.stringify(covered.errors));
    assert.equal(covered.counts.tokenSurfaces, 3);
    const alphaModule = discoverWorkspaceApps({ workspaceRoot: fixture.workspaceRoot })
      .modules.find((module) => module.name === 'sdkwork-alpha');
    assert.deepEqual(alphaModule.undeclaredAppRoots, []);
    assert.deepEqual(alphaModule.tokenSurfaceIds.sort(), [
      'sdkwork-alpha-pc',
      'sdkwork-alpha-web',
    ]);
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM discovery and planning pick up a newly added independent module and its apps', () => {
  const fixture = createFixture();
  try {
    const delta = path.join(fixture.workspaceRoot, 'sdkwork-delta');
    const deltaH5 = path.join(delta, 'apps', 'sdkwork-delta-h5');
    writeManifest(delta, 'sdkwork-delta');
    writeManifest(deltaH5, 'sdkwork-delta-h5');
    writeFakeViteTokens(deltaH5);
    writeMaterialization(delta, 'sdkwork-delta', [
      { id: 'sdkwork-delta-h5', root: 'apps/sdkwork-delta-h5' },
    ]);
    writeModuleOems(delta, {
      aida: minimalBinding('aida', 'aidaxuesheng.com', { anchor: '3001', surfaceId: 'sdkwork-delta-h5' }),
      bird: minimalBinding('bird', 'birdcoder.com', { anchor: '3002', surfaceId: 'sdkwork-delta-h5' }),
    }, 'aida');
    const coverage = auditWorkspaceOemTokenCoverage({
      workspaceRoot: fixture.workspaceRoot,
      verifySurfaceConfigs: false,
    });
    assert.equal(coverage.ok, true, JSON.stringify(coverage.errors));
    const inventory = discoverWorkspaceApps({ workspaceRoot: fixture.workspaceRoot });
    assert.ok(inventory.modules.some((module) => module.name === 'sdkwork-delta'
      && module.clientAppCount === 1
      && module.tokenSurfaceIds.includes('sdkwork-delta-h5')));
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['public'],
      inventory,
    });
    assert.ok(plan.tasks.some((task) => task.moduleName === 'sdkwork-delta'
      && task.domain === 'aidaxuesheng.com'
      && task.oemKey === 'aida'));
    const all = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      allOems: true,
      stages: ['public'],
      inventory,
    });
    assert.deepEqual(
      all.tasks.filter((task) => task.moduleName === 'sdkwork-delta').map((task) => task.domain),
      ['aidaxuesheng.com', 'birdcoder.com'],
    );
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('newly declared app surface can reach the register stage before its OEM anchors exist', () => {
  const fixture = createFixture();
  try {
    const newApp = path.join(fixture.alpha, 'apps', 'sdkwork-alpha-new');
    writeManifest(newApp, 'sdkwork-alpha-new');
    writeFakeViteTokens(newApp);
    const materializationPath = path.join(
      fixture.alpha,
      'etc',
      'client-env.materialization.json',
    );
    const materialization = JSON.parse(readFileSync(materializationPath, 'utf8'));
    materialization.surfaces.push({
      id: 'sdkwork-alpha-new',
      root: 'apps/sdkwork-alpha-new',
      format: 'vite',
      runtimeTarget: 'browser',
      accessToken: {
        appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID_SDKWORK_ALPHA_NEW',
        tenantId: '100001',
        organizationId: '0',
        permissionScope: ['iam:self'],
      },
    });
    writeJson(materializationPath, materialization);

    const gap = auditWorkspaceOemTokenCoverage({
      workspaceRoot: fixture.workspaceRoot,
      verifySurfaceConfigs: false,
    });
    assert.ok(gap.errors.some((error) => error.module === 'sdkwork-alpha'
      && error.code === 'oem-binding-invalid'
      && /sdkwork-alpha-new/u.test(error.message)));

    const strictPlan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['public'],
    });
    assert.ok(strictPlan.moduleErrors.some((error) => error.module === 'sdkwork-alpha'));
    assert.equal(strictPlan.tasks.some((task) => task.moduleName === 'sdkwork-alpha'), false);

    const registerPlan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['register'],
    });
    assert.deepEqual(registerPlan.moduleErrors, []);
    const alphaTask = registerPlan.tasks.find((task) => task.moduleName === 'sdkwork-alpha');
    assert.equal(alphaTask.oemKey, 'aida');
    assert.equal(alphaTask.preflightError, '');

    for (const [key, anchor] of [['aida', '1006'], ['bird', '1007']]) {
      const bindingPath = path.join(fixture.alpha, 'etc', 'oem', key, 'oem.json');
      const binding = JSON.parse(readFileSync(bindingPath, 'utf8'));
      binding.surfaces['sdkwork-alpha-new'] = { deployApplicationId: anchor };
      writeJson(bindingPath, binding);
    }
    const covered = auditWorkspaceOemTokenCoverage({
      workspaceRoot: fixture.workspaceRoot,
      verifySurfaceConfigs: false,
    });
    assert.equal(covered.ok, true, JSON.stringify(covered.errors));
    const strictAfter = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['public'],
    });
    assert.deepEqual(strictAfter.moduleErrors, []);
    assert.ok(strictAfter.tasks.some((task) => task.moduleName === 'sdkwork-alpha'));
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM planning covers token-bearing single-identity modules explicitly or with --all-oems', async () => {
  const fixture = createFixture();
  try {
    const single = path.join(fixture.workspaceRoot, 'sdkwork-single');
    writeManifest(single, 'sdkwork-single');
    writeMaterialization(single, 'sdkwork-single', [
      { id: 'sdkwork-single', root: '.', format: 'vite' },
    ]);
    writeFakeViteTokens(single);
    const inventory = discoverWorkspaceApps({ workspaceRoot: fixture.workspaceRoot });
    const singleModule = inventory.modules.find((module) => module.name === 'sdkwork-single');
    assert.equal(singleModule.oemCatalogPath, '');
    assert.deepEqual(singleModule.tokenSurfaceIds, ['sdkwork-single']);
    const explicit = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['public'],
      inventory,
    });
    assert.equal(explicit.tasks.some((task) => task.moduleName === 'sdkwork-single'), false);
    const all = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      allOems: true,
      stages: ['public', 'runtime'],
      inventory,
    });
    const singleTask = all.tasks.find((task) => task.moduleName === 'sdkwork-single');
    assert.equal(singleTask.kind, 'single-identity');
    assert.equal(singleTask.domain, '');
    const report = await generateWorkspaceOemAccessTokens({
      plan: { ...all, tasks: [singleTask] },
      workspace: fixture.workspaceRoot,
      stages: ['public', 'runtime'],
      dryRun: true,
      concurrency: 1,
    }, { env: {} });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.equal(report.tasks[0].stages.public.planned, true);
    assert.equal(report.tasks[0].stages.runtime.skipped, true);
    assert.equal(report.tasks[0].stages.runtime.reason, 'single-identity-no-oem-binding');
    const coverage = auditWorkspaceOemTokenCoverage({
      workspaceRoot: fixture.workspaceRoot,
      inventory,
      verifySurfaceConfigs: false,
    });
    assert.equal(coverage.ok, true, JSON.stringify(coverage.errors));
    const singleReport = coverage.modules.find((module) => module.name === 'sdkwork-single');
    assert.equal(singleReport.kind, 'single-identity');
    assert.equal(singleReport.tokenSurfaceCount, 1);
    assert.throws(
      () => planWorkspaceOemTokenTasks({
        workspaceRoot: fixture.workspaceRoot,
        allOems: true,
        oemDomains: ['aidaxuesheng.com'],
      }),
      /cannot be combined/u,
    );
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM planning derives the per-domain developer anchor from sdkwork-api-cloud-gateway', () => {
  const fixture = createFixture();
  try {
    const gateway = path.join(fixture.workspaceRoot, 'sdkwork-api-cloud-gateway');
    writeManifest(gateway, 'sdkwork-api-cloud-gateway');
    writeMaterialization(gateway, 'sdkwork-api-cloud-gateway', [
      { id: 'sdkwork-api-cloud-gateway', root: '.', format: 'dotenv-root' },
    ]);
    writeFakeViteTokens(gateway);
    const aida = minimalBinding('aida', 'aidaxuesheng.com', {
      anchor: '9001',
      surfaceId: 'sdkwork-api-cloud-gateway',
    });
    aida.repository = { deployApplicationId: '9001' };
    const bird = minimalBinding('bird', 'birdcoder.com', {
      anchor: '9002',
      surfaceId: 'sdkwork-api-cloud-gateway',
    });
    bird.repository = { deployApplicationId: '9002' };
    writeModuleOems(gateway, { aida, bird }, 'aida');
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      allOems: true,
      stages: ['public'],
    });
    assert.equal(plan.developerAnchors['aidaxuesheng.com'], '9001');
    assert.equal(plan.developerAnchors['birdcoder.com'], '9002');
    const narrowed = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      modules: ['sdkwork-alpha'],
      stages: ['public'],
    });
    assert.equal(narrowed.developerAnchors['aidaxuesheng.com'], '9001');
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM CLI args reject implicit domains and non-domain selectors', () => {
  assert.throws(
    () => parseWorkspaceOemTokenArgs(['--workspace', '.', '--oem-domain', 'all']),
    /use --all-oems/u,
  );
  assert.throws(
    () => parseWorkspaceOemTokenArgs(['--workspace', '.', '--stage', 'unknown']),
    /unsupported stage/u,
  );
  const options = parseWorkspaceOemTokenArgs([
    '--workspace', '.',
    '--oem-domain', 'aidaxuesheng.com,birdcoder.com',
    '--stage', 'sync',
    '--concurrency', '4',
  ]);
  assert.deepEqual(options.oemDomains, ['aidaxuesheng.com', 'birdcoder.com']);
  assert.deepEqual(options.stages, ['register', 'public', 'runtime']);
  assert.equal(options.environment, 'production');
  assert.equal(options.deploymentProfile, 'cloud');
  assert.equal(options.concurrency, 4);
  const standalone = parseWorkspaceOemTokenArgs([
    '--workspace', '.',
    '--oem-domain', 'birdcoder.com',
    '--deployment-profile', 'standalone',
  ]);
  assert.equal(standalone.deploymentProfile, 'standalone');
  assert.equal(typeof buildWorkspaceDiscoveryReport, 'function');
});

test('workspace OEM register stage syncs apps with one developer credential pair and keeps reports secret-free', async () => {
  const fixture = createFixture();
  try {
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      stages: ['register', 'public'],
    });
    const registrations = [];
    let sessionMints = 0;
    const report = await generateWorkspaceOemAccessTokens({
      plan,
      workspace: fixture.workspaceRoot,
      stages: ['register', 'public'],
      concurrency: 2,
      env: {
        SDKWORK_DEPLOY_BACKEND_ACCESS_TOKEN: 'ambient-token-must-not-leak',
      },
    }, {
      loadDeveloper: ({ domain }) => ({
        domain,
        username: 'developer',
        password: 'developer-password-secret',
        authToken: '',
        path: `~/.sdkwork/iam-bootstrap/${domain}/production.json`,
      }),
      mintManagementSession: async () => {
        sessionMints += 1;
        return {
          accessToken: 'iam-management-access-secret',
          authToken: 'iam-management-auth-secret',
          deployAccessToken: 'deploy-access-secret',
          deployAuthToken: 'deploy-auth-secret',
        };
      },
      registerModule: async (registerOptions, registerDeps) => {
        registrations.push({ registerOptions, env: registerDeps.env });
        return {
          report: {
            counts: { planned: 2, created: 1, reused: 1, failed: 0, invalid: 0 },
            entries: [
              { id: `${registerOptions.moduleRoot.split(/[\\/]/u).pop()}`, status: 'created', deployApplicationId: '1001' },
              { id: `${registerOptions.moduleRoot.split(/[\\/]/u).pop()}/apps/pc`, status: 'reused', deployApplicationId: '1002' },
            ],
          },
        };
      },
      prepareBuildContext: ({ oemDomain }) => ({
        key: 'aida',
        domain: oemDomain,
        digest: 'digest-aida',
        topologyFiles: 4,
        carrierFiles: 3,
        surfaceConfig: { fileCount: 2, directory: 'etc/oem/aida/config/aidaxuesheng.com' },
      }),
    });
    assert.equal(report.ok, true);
    assert.equal(registrations.length, 2);
    assert.equal(sessionMints, 1, 'one Deploy+IAM developer credential pair is reused across modules');
    for (const registration of registrations) {
      assert.equal(registration.registerOptions.auth, 'developer');
      assert.equal(registration.registerOptions.oemDomain, 'aidaxuesheng.com');
      assert.equal(registration.registerOptions.includeServersOnly, true);
      assert.deepEqual(registration.registerOptions.defaultPermissionScope, ['iam:self']);
      assert.equal(registration.registerOptions.fixAppTypes, true);
      assert.equal(registration.registerOptions.repairAppKind, true);
      assert.equal(registration.env.SDKWORK_DEPLOY_BACKEND_ACCESS_TOKEN, 'deploy-access-secret');
      assert.equal(registration.env.SDKWORK_IAM_MANAGEMENT_ACCESS_TOKEN, 'iam-management-access-secret');
      assert.notEqual(registration.env.SDKWORK_DEPLOY_BACKEND_ACCESS_TOKEN, 'ambient-token-must-not-leak');
    }
    const serialized = JSON.stringify(report);
    assert.doesNotMatch(
      serialized,
      /developer-password-secret|iam-management-access-secret|iam-management-auth-secret|deploy-access-secret|deploy-auth-secret|ambient-token-must-not-leak/u,
    );
    assert.equal(report.tasks[0].stages.register.counts.created, 1);
    assert.equal(report.tasks[0].stages.register.entries[0].deployApplicationId, '1001');
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM register dry-run plans without developer credentials or network', async () => {
  const fixture = createFixture();
  try {
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      modules: ['sdkwork-alpha'],
      stages: ['register'],
    });
    let registrations = 0;
    const report = await generateWorkspaceOemAccessTokens({
      plan,
      workspace: fixture.workspaceRoot,
      stages: ['register'],
      dryRun: true,
      concurrency: 1,
    }, {
      env: {},
      loadDeveloper: () => { throw new Error('dry-run register must not require a developer profile'); },
      mintManagementSession: async () => { throw new Error('dry-run register must not mint credentials'); },
      registerModule: async (registerOptions) => {
        registrations += 1;
        assert.equal(registerOptions.dryRun, true);
        assert.equal(registerOptions.username, undefined);
        return {
          report: {
            counts: { planned: 2, created: 0, reused: 0, failed: 0, invalid: 0 },
            entries: [{ id: 'sdkwork-alpha', status: 'planned' }],
          },
        };
      },
    });
    assert.equal(report.ok, true);
    assert.equal(registrations, 1);
    assert.equal(report.tasks[0].stages.register.dryRun, true);
    assert.equal(report.tasks[0].stages.register.counts.planned, 2);
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});

test('workspace OEM token generation rejects open-platform and legacy operator profiles', async () => {
  const fixture = createFixture();
  try {
    const plan = planWorkspaceOemTokenTasks({
      workspaceRoot: fixture.workspaceRoot,
      oemDomains: ['aidaxuesheng.com'],
      modules: ['sdkwork-alpha'],
      stages: ['runtime'],
    });
    const runWithProfile = (profile) => generateWorkspaceOemAccessTokens({
      plan,
      workspace: fixture.workspaceRoot,
      stages: ['runtime'],
      dryRun: true,
      concurrency: 1,
    }, {
      env: {},
      loadDeveloper: () => ({
        username: profile.username,
        accountKind: profile.accountKind,
        developerType: profile.developerType,
        password: 'secret',
        authToken: '',
        path: '~/.sdkwork/iam-bootstrap/aidaxuesheng.com/production.json',
      }),
      refreshRuntimeTokens: async () => {
        throw new Error('runtime refresh must not run for a non-system-developer profile');
      },
    });

    const openDeveloper = await runWithProfile({ username: 'open_developer' });
    assert.equal(openDeveloper.ok, false);
    assert.match(openDeveloper.tasks[0].error, /system developer account is required/u);

    const legacyOperator = await runWithProfile({ username: 'operator' });
    assert.equal(legacyOperator.ok, false);
    assert.match(legacyOperator.tasks[0].error, /retired operator account/u);
  } finally {
    rmSync(fixture.workspaceRoot, { recursive: true, force: true });
  }
});
