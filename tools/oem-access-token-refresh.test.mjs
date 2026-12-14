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

test('OEM access-token refresh requires the OEM domain and a local operator', async () => {
  if (!existsSync(path.join(CLOUDROUTER_ROOT, 'etc', 'oem', 'oem.catalog.json'))) return;
  const emptyOperatorDir = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-empty-operator-'));
  try {
    await assert.rejects(
      () => refreshOemAccessTokens({
        rootDir: CLOUDROUTER_ROOT,
        oemDomain: '',
        env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: emptyOperatorDir },
      }),
      /an OEM domain is required/u,
    );
    await assert.rejects(
      () => refreshOemAccessTokens({
        rootDir: CLOUDROUTER_ROOT,
        oemDomain: 'sdkwork.com',
        env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: emptyOperatorDir },
      }),
      /missing local operator for OEM domain sdkwork\.com/u,
    );
  } finally {
    rmSync(emptyOperatorDir, { force: true, recursive: true });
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
      expectedAnchor = body.appId;
      return response({
        code: 0,
        data: {
          item: {
            accessToken: 'signed-runtime-access-token',
            authToken: 'signed-runtime-auth-token',
            appId: body.appId,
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
        SDKWORK_IAM_BOOTSTRAP_OPERATOR_USERNAME: 'operator',
        SDKWORK_IAM_BOOTSTRAP_OPERATOR_PASSWORD: 'operator-password',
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

test('OEM access-token refresh reads the domain operator directory and refuses a flat profile', async () => {
  if (!existsSync(path.join(CLOUDROUTER_ROOT, 'etc', 'oem', 'oem.catalog.json'))) return;
  const operatorDir = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-operator-'));
  try {
    const domainDir = path.join(operatorDir, 'sdkwork.com');
    mkdirSync(domainDir, { recursive: true });
    writeFileSync(
      path.join(domainDir, 'production.json'),
      JSON.stringify({ username: 'domain-operator', password: 'domain-password' }),
      'utf8',
    );
    const result = await refreshOemAccessTokens({
      rootDir: CLOUDROUTER_ROOT,
      oemDomain: 'sdkwork.com',
      environment: 'production',
      dryRun: true,
      env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: operatorDir },
    });
    assert.equal(result.plan.operator.source, path.join(domainDir, 'production.json'));
    assert.equal(result.plan.domain, 'sdkwork.com');

    writeFileSync(
      path.join(operatorDir, 'production.json'),
      JSON.stringify({ username: 'flat-operator', password: 'flat-password' }),
      'utf8',
    );
    rmSync(domainDir, { force: true, recursive: true });
    await assert.rejects(
      () => refreshOemAccessTokens({
        rootDir: CLOUDROUTER_ROOT,
        oemDomain: 'sdkwork.com',
        environment: 'production',
        dryRun: true,
        env: { SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR: operatorDir },
      }),
      /missing local operator for OEM domain sdkwork\.com/u,
    );
  } finally {
    rmSync(operatorDir, { force: true, recursive: true });
  }
});
