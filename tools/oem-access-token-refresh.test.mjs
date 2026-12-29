import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { refreshOemAccessTokens } from './oem-access-token-refresh.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLOUDROUTER_ROOT = path.resolve(SPECS_ROOT, '..', 'sdkwork-cloudrouter');

function response(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

test('OEM access-token refresh requires the OEM domain and a local developer', async () => {
  if (!existsSync(path.join(CLOUDROUTER_ROOT, 'etc', 'oem', 'oem.catalog.json'))) return;
  const emptyDeveloperDir = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-empty-developer-'));
  try {
    await assert.rejects(
      () => refreshOemAccessTokens({
        rootDir: CLOUDROUTER_ROOT,
        oemDomain: '',
        env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: emptyDeveloperDir },
      }),
      /an OEM domain is required/u,
    );
    await assert.rejects(
      () => refreshOemAccessTokens({
        rootDir: CLOUDROUTER_ROOT,
        oemDomain: 'sdkwork.com',
        env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: emptyDeveloperDir },
      }),
      /missing local developer for OEM domain sdkwork\.com/u,
    );
  } finally {
    rmSync(emptyDeveloperDir, { force: true, recursive: true });
  }
});

test('OEM access-token refresh calls the selected domain IAM API and writes a private record', async () => {
  if (!existsSync(path.join(CLOUDROUTER_ROOT, 'etc', 'oem', 'oem.catalog.json'))) return;
  const outputDir = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-token-refresh-'));
  const calls = [];
  let expectedAnchor = '';
  const fakeFetch = async (url, init) => {
    const pathname = new URL(url).pathname;
    calls.push({ pathname, method: init.method, headers: init.headers });
    if (pathname === '/backend/v3/api/iam/access_credentials') {
      return response({ code: 0, data: { accessToken: 'bootstrap-access-token', authToken: 'bootstrap-auth-token' } });
    }
    if (pathname === '/app/v3/api/auth/sessions') {
      return response({ code: 0, data: { accessToken: 'session-access-token', authToken: 'session-auth-token' } });
    }
    if (pathname === '/app/v3/api/iam/app_access_tokens') {
      const body = JSON.parse(String(init.body));
      const anchor = String(body.installationId ?? '').split('_').pop();
      expectedAnchor = anchor;
      return response({
        code: 0,
        data: {
          item: {
            accessToken: 'signed-runtime-access-token',
            authToken: 'signed-runtime-auth-token',
            appId: anchor,
            installationId: body.installationId,
            environment: body.environment,
            ownershipScope: 'TENANT',
            expiresAt: '2026-12-14T21:00:00.000Z',
          },
        },
      });
    }
    throw new Error(`unexpected fake IAM URL ${url}`);
  };
  try {
    const result = await refreshOemAccessTokens({
      rootDir: CLOUDROUTER_ROOT,
      oemDomain: 'sdkwork.com',
      environment: 'production',
      surfaceIds: ['sdkwork-cloudrouter-h5'],
      outputDir,
      env: {
        SDKWORK_IAM_BOOTSTRAP_DEVELOPER_USERNAME: 'developer',
        SDKWORK_IAM_BOOTSTRAP_DEVELOPER_PASSWORD: 'developer-password',
      },
      fetchImpl: fakeFetch,
    });
    assert.equal(result.written.length, 1);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls.map((call) => call.pathname), [
      '/backend/v3/api/iam/access_credentials',
      '/app/v3/api/auth/sessions',
      '/app/v3/api/iam/app_access_tokens',
    ]);
    assert.equal(calls[2].headers['access-token'], 'session-access-token');
    assert.equal(calls[2].headers.authorization, 'Bearer session-auth-token');
    assert.equal(expectedAnchor, '379646827550478336');
    const record = JSON.parse(readFileSync(result.written[0], 'utf8'));
    assert.equal(record.kind, 'sdkwork.oem.access-token');
    assert.equal(record.oem.domain, 'sdkwork.com');
    assert.equal(record.surfaceId, 'sdkwork-cloudrouter-h5');
    assert.equal(record.token.accessToken, 'signed-runtime-access-token');
    assert.equal(record.token.appId, expectedAnchor);
    if (process.platform !== 'win32') {
      assert.equal(statSync(result.written[0]).mode & 0o777, 0o600);
    }
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test('OEM access-token refresh reuses a pre-minted management session without repeating login', async () => {
  if (!existsSync(path.join(CLOUDROUTER_ROOT, 'etc', 'oem', 'oem.catalog.json'))) return;
  const outputDir = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-token-shared-session-'));
  const calls = [];
  const fakeFetch = async (url, init) => {
    const pathname = new URL(url).pathname;
    calls.push({ pathname, headers: init.headers });
    if (pathname === '/app/v3/api/iam/app_access_tokens') {
      const body = JSON.parse(String(init.body));
      const anchor = String(body.installationId ?? '').split('_').pop();
      return response({
        code: 0,
        data: {
          item: {
            accessToken: 'signed-runtime-access-token',
            authToken: 'signed-runtime-auth-token',
            appId: anchor,
            installationId: body.installationId,
            environment: body.environment,
          },
        },
      });
    }
    throw new Error(`unexpected shared-session request ${url}`);
  };
  try {
    const result = await refreshOemAccessTokens({
      rootDir: CLOUDROUTER_ROOT,
      oemDomain: 'sdkwork.com',
      environment: 'production',
      surfaceIds: ['sdkwork-cloudrouter-h5'],
      outputDir,
      managementSession: { accessToken: 'preminted-access', authToken: 'preminted-auth' },
      env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: path.join(os.tmpdir(), 'sdkwork-oem-no-profile') },
      fetchImpl: fakeFetch,
    });
    assert.equal(result.written.length, 1);
    assert.deepEqual(calls.map((call) => call.pathname), ['/app/v3/api/iam/app_access_tokens']);
    assert.equal(calls[0].headers['access-token'], 'preminted-access');
    assert.equal(calls[0].headers.authorization, 'Bearer preminted-auth');
    assert.equal(result.plan.developer.source, 'management-session');
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test('OEM access-token refresh reads the domain developer directory and refuses a flat profile', async () => {
  if (!existsSync(path.join(CLOUDROUTER_ROOT, 'etc', 'oem', 'oem.catalog.json'))) return;
  const developerDir = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-developer-'));
  try {
    const domainDir = path.join(developerDir, 'sdkwork.com');
    mkdirSync(domainDir, { recursive: true });
    writeFileSync(
      path.join(domainDir, 'production.json'),
      JSON.stringify({ username: 'developer', password: 'domain-password' }),
      'utf8',
    );
    const result = await refreshOemAccessTokens({
      rootDir: CLOUDROUTER_ROOT,
      oemDomain: 'sdkwork.com',
      environment: 'production',
      dryRun: true,
      env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: developerDir },
    });
    assert.equal(result.plan.developer.source, path.join(domainDir, 'production.json'));
    assert.equal(result.plan.domain, 'sdkwork.com');

    writeFileSync(
      path.join(developerDir, 'production.json'),
      JSON.stringify({ username: 'developer', password: 'flat-password' }),
      'utf8',
    );
    rmSync(domainDir, { force: true, recursive: true });
    await assert.rejects(
      () => refreshOemAccessTokens({
        rootDir: CLOUDROUTER_ROOT,
        oemDomain: 'sdkwork.com',
        environment: 'production',
        dryRun: true,
        env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: developerDir },
      }),
      /missing local developer for OEM domain sdkwork\.com/u,
    );
  } finally {
    rmSync(developerDir, { force: true, recursive: true });
  }
});

test('OEM access-token refresh accepts only the system developer identity', async () => {
  if (!existsSync(path.join(CLOUDROUTER_ROOT, 'etc', 'oem', 'oem.catalog.json'))) return;
  const developerDir = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-developer-type-'));
  try {
    const domainDir = path.join(developerDir, 'sdkwork.com');
    mkdirSync(domainDir, { recursive: true });
    const writeProfile = (profile) => writeFileSync(
      path.join(domainDir, 'production.json'),
      JSON.stringify(profile),
      'utf8',
    );
    const tryRefresh = () => refreshOemAccessTokens({
      rootDir: CLOUDROUTER_ROOT,
      oemDomain: 'sdkwork.com',
      environment: 'production',
      dryRun: true,
      env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: developerDir },
    });

    writeProfile({ username: 'operator', password: 'legacy-password' });
    await assert.rejects(tryRefresh, /retired operator account/u);

    writeProfile({ username: 'ops', accountKind: 'ops', password: 'ops-password' });
    await assert.rejects(tryRefresh, /not a developer account/u);

    writeProfile({ username: 'open_developer', password: 'open-password' });
    await assert.rejects(tryRefresh, /system developer account is required/u);

    writeProfile({ username: 'custom-dev', developerType: 'system', password: 'custom-password' });
    const result = await tryRefresh();
    assert.equal(result.plan.developer.type, 'system');
    assert.equal(result.plan.developer.accountKind, 'developer');
  } finally {
    rmSync(developerDir, { force: true, recursive: true });
  }
});
