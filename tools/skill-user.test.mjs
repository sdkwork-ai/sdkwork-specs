import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkSkillUser,
  grantSkillUserCapability,
  loginGuide,
  profileSessionPath,
  recordProfileSession,
  resolveSkillUser,
  saveSkillUserConfig,
  skillUserStatus,
  upsertSkillUser,
  validateSkillUserConfig,
} from './lib/skill-user-runtime.mjs';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(toolsDir, 'skill-user.mjs');
const SDK = '@sdkwork/knowledgebase-app-sdk';
const LIST = `${SDK}#spaces.list`;
const CREATE = `${SDK}#spaces.create`;
const INGEST = `${SDK}#ingests.create`;

const OPERATOR_CAPABILITIES = [LIST, CREATE, INGEST];

function operator(overrides = {}) {
  return {
    id: 'content-operator',
    label: '内容运营',
    role: 'content_operator',
    application: 'sdkwork-knowledgebase',
    account: { userId: '4', account: 'content_operator' },
    session: { mode: 'reuse-host' },
    capabilities: [...OPERATOR_CAPABILITIES],
    ...overrides,
  };
}

function reviewer(overrides = {}) {
  return {
    id: 'news-reviewer',
    label: '新闻审核',
    role: 'reviewer',
    account: { userId: '9', account: 'news_reviewer' },
    session: { mode: 'oauth' },
    capabilities: [LIST],
    ...overrides,
  };
}

function harness(users = [operator()]) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-skill-users-'));
  const hostHome = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-skill-users-host-'));
  if (users.length > 0) saveSkillUserConfig(root, { version: 1, users });
  return {
    root,
    hostHome,
    env: { ...process.env, SDKWORK_SKILL_USERS_HOME: root, DSH_HOME: hostHome },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
      rmSync(hostHome, { recursive: true, force: true });
    },
  };
}

function writeHostSession(hostHome, { token, userId }) {
  mkdirSync(path.join(hostHome, 'iam'), { recursive: true });
  writeFileSync(path.join(hostHome, 'iam', 'relay-session.json'), JSON.stringify({
    version: 1,
    authToken: token,
    savedAt: '2026-01-02T00:00:00.000Z',
    scope: { loginScope: 'TENANT', tenantId: '100001', organizationId: '0', userId, sessionId: `session-${userId}` },
  }), 'utf8');
}

function writeProfileSession(root, userId, { token, principal }) {
  const filePath = profileSessionPath(root, userId);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify({
    version: 1,
    authToken: token,
    scope: { loginScope: 'TENANT', tenantId: '100001', organizationId: '0', userId: principal, sessionId: `session-${principal}` },
  }), 'utf8');
  return filePath;
}

function runCli(env, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env,
    windowsHide: true,
  });
  return result;
}

test('reuses the matching host session for a reuse-host profile', () => {
  const h = harness();
  try {
    writeHostSession(h.hostHome, { token: 'host-token-4', userId: '4' });
    const resolved = resolveSkillUser({ userId: 'content-operator', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(resolved.status, 'ok');
    assert.equal(resolved.source, 'host-reuse');
    assert.equal(resolved.session.authToken, 'host-token-4');
    assert.equal(resolved.user.id, 'content-operator');
    const checked = checkSkillUser({ userId: 'content-operator', sdk: SDK, operationId: 'spaces.list', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(checked.status, 'ok');
    assert.equal(checked.capability, LIST);
  } finally {
    h.cleanup();
  }
});

test('keeps concurrent profiles on their own sessions and never uses another account', () => {
  const h = harness([operator(), reviewer()]);
  try {
    writeHostSession(h.hostHome, { token: 'host-token-4', userId: '4' });
    writeProfileSession(h.root, 'news-reviewer', { token: 'profile-token-9', principal: '9' });
    const content = resolveSkillUser({ userId: 'content-operator', root: h.root, hostHome: h.hostHome, env: h.env });
    const reviewerResolved = resolveSkillUser({ userId: 'news-reviewer', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(content.status, 'ok');
    assert.equal(content.source, 'host-reuse');
    assert.equal(reviewerResolved.status, 'ok');
    assert.equal(reviewerResolved.source, 'profile-session');
    assert.notEqual(content.session.authToken, reviewerResolved.session.authToken);
    assert.equal(reviewerResolved.session.authToken, 'profile-token-9');

    const status = skillUserStatus({ root: h.root, hostHome: h.hostHome, env: h.env });
    const byId = Object.fromEntries(status.users.map((entry) => [entry.id, entry]));
    assert.equal(byId['content-operator'].session.source, 'host-reuse');
    assert.equal(byId['news-reviewer'].session.source, 'profile-session');
    assert.equal(JSON.stringify(status).includes('host-token-4'), false);
    assert.equal(JSON.stringify(status).includes('profile-token-9'), false);
  } finally {
    h.cleanup();
  }
});

test('does not reuse a host session for a different profile account', () => {
  const h = harness([operator(), reviewer()]);
  try {
    writeHostSession(h.hostHome, { token: 'host-token-4', userId: '4' });
    const result = resolveSkillUser({ userId: 'news-reviewer', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(result.status, 'auth-required');
    assert.equal(result.error.code, 'skill_user.session_required');
    assert.equal(result.error.details.skillUser, 'news-reviewer');
    assert.equal(result.error.details.sessionMode, 'oauth');
    assert.equal(Object.hasOwn(result, 'session'), false);
  } finally {
    h.cleanup();
  }
});

test('refuses a profile session whose principal does not match the binding', () => {
  const h = harness();
  try {
    assert.throws(() => recordProfileSession({
      root: h.root,
      userId: 'content-operator',
      session: { authToken: 'wrong-user-token', scope: { userId: '9' } },
    }), /does not match/);
    writeProfileSession(h.root, 'content-operator', { token: 'wrong-user-token', principal: '9' });
    const result = resolveSkillUser({ userId: 'content-operator', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(result.status, 'context-required');
    assert.equal(result.error.code, 'skill_user.session_principal_mismatch');
  } finally {
    h.cleanup();
  }
});

test('returns typed missing-user outcomes with a safe configuration guide', () => {
  const empty = harness([]);
  try {
    const missingConfig = resolveSkillUser({ userId: 'content-operator', root: empty.root, hostHome: empty.hostHome, env: empty.env });
    assert.equal(missingConfig.status, 'context-required');
    assert.equal(missingConfig.error.code, 'skill_user.config_unavailable');
    assert.equal(missingConfig.error.details.skillUser, 'content-operator');
    assert.equal(missingConfig.error.details.guide, 'SKILL_USER_SPEC.md section 8');
    assert.ok(missingConfig.error.details.configPath.endsWith('config.json'));
  } finally {
    empty.cleanup();
  }
  const h = harness([operator()]);
  try {
    const notConfigured = resolveSkillUser({ userId: 'unknown-user', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(notConfigured.status, 'context-required');
    assert.equal(notConfigured.error.code, 'skill_user.not_configured');
    assert.deepEqual(notConfigured.error.details.users, ['content-operator']);
    const unbound = resolveSkillUser({ userId: 'content-operator', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(unbound.error.code, 'skill_user.session_required');
    saveSkillUserConfig(h.root, { version: 1, users: [operator({ account: { account: 'content_operator' } })] });
    const noBinding = resolveSkillUser({ userId: 'content-operator', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(noBinding.status, 'context-required');
    assert.equal(noBinding.error.code, 'skill_user.account_unbound');
  } finally {
    h.cleanup();
  }
});

test('enforces the exact profile capability allowlist', () => {
  const h = harness();
  try {
    writeHostSession(h.hostHome, { token: 'host-token-4', userId: '4' });
    const allowed = checkSkillUser({ userId: 'content-operator', sdk: SDK, operationId: 'ingests.create', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(allowed.status, 'ok');
    const denied = checkSkillUser({ userId: 'content-operator', sdk: SDK, operationId: 'spaces.delete', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(denied.status, 'permission-denied');
    assert.equal(denied.error.code, 'skill_user.capability_not_granted');
    assert.equal(denied.error.details.capability, `${SDK}#spaces.delete`);
    assert.equal(Object.hasOwn(denied, 'session'), false);
    grantSkillUserCapability(h.root, 'content-operator', `${SDK}#spaces.delete`);
    const regranted = checkSkillUser({ userId: 'content-operator', sdk: SDK, operationId: 'spaces.delete', root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(regranted.status, 'ok');
  } finally {
    h.cleanup();
  }
});

test('rejects wildcard capabilities and credential-bearing configuration', () => {
  const wildcard = validateSkillUserConfig({ version: 1, users: [operator({ capabilities: ['@sdkwork/knowledgebase-app-sdk#*'] })] });
  assert.ok(wildcard.some((entry) => entry.includes('invalid capability reference')));
  const secret = validateSkillUserConfig({ version: 1, users: [operator({ accessToken: 'leak' })] });
  assert.ok(secret.some((entry) => entry.includes('credential-bearing field')));
  const duplicate = validateSkillUserConfig({ version: 1, users: [operator(), operator()] });
  assert.ok(duplicate.some((entry) => entry.includes('duplicated')));
});

test('CLI status, verify, and login-guide never print a token', () => {
  const h = harness();
  try {
    writeHostSession(h.hostHome, { token: 'SECRET-TOKEN-XYZ', userId: '4' });
    const status = runCli(h.env, 'status');
    assert.equal(status.status, 0, status.stderr);
    assert.equal(status.stdout.includes('SECRET-TOKEN-XYZ'), false);
    const statusJson = JSON.parse(status.stdout);
    assert.equal(statusJson.users[0].session.source, 'host-reuse');

    const verify = runCli(h.env, 'verify', '--user', 'content-operator', '--sdk', SDK, '--operation', 'spaces.list');
    assert.equal(verify.status, 0, verify.stderr);
    assert.equal(verify.stdout.includes('SECRET-TOKEN-XYZ'), false);
    assert.equal(JSON.parse(verify.stdout).status, 'ok');

    const guide = runCli(h.env, 'login-guide', '--user', 'content-operator');
    assert.equal(guide.status, 0, guide.stderr);
    assert.equal(guide.stdout.includes('SECRET-TOKEN-XYZ'), false);
    assert.ok(JSON.parse(guide.stdout).steps.length >= 4);
  } finally {
    h.cleanup();
  }
});

test('CLI configures a profile, binds a host-exported session, and verifies it', () => {
  const h = harness([]);
  try {
    const added = runCli(h.env, 'add-user', '--id', 'content-operator', '--label', '内容运营',
      '--role', 'content_operator', '--userId', '4', '--mode', 'oauth',
      '--capability', LIST);
    assert.equal(added.status, 0, added.stderr);
    assert.equal(JSON.parse(added.stdout).saved, true);

    const sessionFile = path.join(h.hostHome, 'exported-session.json');
    writeFileSync(sessionFile, JSON.stringify({
      authToken: 'oauth-token-4',
      accessToken: 'oauth-access-4',
      refreshToken: 'oauth-refresh-4',
      scope: { userId: '4', tenantId: '100001', organizationId: '0', loginScope: 'TENANT', sessionId: 's-4' },
    }), 'utf8');
    const bound = runCli(h.env, 'bind-session', '--user', 'content-operator', '--file', sessionFile);
    assert.equal(bound.status, 0, bound.stderr);
    assert.equal(JSON.parse(bound.stdout).bound, true);
    assert.equal(bound.stdout.includes('oauth-token-4'), false);

    const verify = runCli(h.env, 'verify', '--user', 'content-operator', '--sdk', SDK, '--operation', 'spaces.list');
    assert.equal(verify.status, 0, verify.stderr);
    assert.equal(JSON.parse(verify.stdout).source, 'profile-session');
    assert.equal(verify.stdout.includes('oauth-token-4'), false);

    const missing = runCli(h.env, 'verify', '--user', 'content-operator', '--sdk', SDK, '--operation', 'spaces.delete');
    assert.equal(missing.status, 1);
    assert.equal(JSON.parse(missing.stdout).status, 'permission-denied');
  } finally {
    h.cleanup();
  }
});

test('login guide describes reuse and OAuth without credentials', () => {
  const h = harness();
  try {
    writeHostSession(h.hostHome, { token: 'host-token-4', userId: '4' });
    const guide = loginGuide('content-operator', { root: h.root, hostHome: h.hostHome, env: h.env });
    assert.equal(guide.status, 'ok');
    assert.equal(guide.sessionMode, 'reuse-host');
    assert.equal(guide.accountUserId, '4');
    assert.ok(guide.steps.some((step) => step.includes('reuses the host session')));
    assert.ok(guide.steps.some((step) => step.includes('Never paste a password')));
    assert.equal(JSON.stringify(guide).includes('host-token-4'), false);
    assert.equal(upsertSkillUser(h.root, operator()).id, 'content-operator');
  } finally {
    h.cleanup();
  }
});

test('allows exact backend-admin grants and enforces them separately from app grants', () => {
  const backendPublish = '@sdkwork/news-backend-sdk#items.publish';
  const h = harness([operator({ capabilities: [...OPERATOR_CAPABILITIES, backendPublish] })]);
  try {
    assert.deepEqual(validateSkillUserConfig({ version: 1, users: [operator({ capabilities: [...OPERATOR_CAPABILITIES, backendPublish] })] }), []);
    writeHostSession(h.hostHome, { token: 'host-token-4', userId: '4' });
    const allowed = checkSkillUser({
      userId: 'content-operator',
      sdk: '@sdkwork/news-backend-sdk',
      operationId: 'items.publish',
      root: h.root,
      hostHome: h.hostHome,
      env: h.env,
    });
    assert.equal(allowed.status, 'ok');
    assert.equal(allowed.capability, backendPublish);
    assert.equal(allowed.source, 'host-reuse');
    const denied = checkSkillUser({
      userId: 'content-operator',
      sdk: '@sdkwork/news-backend-sdk',
      operationId: 'items.schedule',
      root: h.root,
      hostHome: h.hostHome,
      env: h.env,
    });
    assert.equal(denied.status, 'permission-denied');
    assert.equal(denied.error.code, 'skill_user.capability_not_granted');
    assert.equal(denied.error.details.capability, '@sdkwork/news-backend-sdk#items.schedule');
    const invalid = validateSkillUserConfig({ version: 1, users: [operator({ capabilities: ['@sdkwork/news-backend-sdk#items.*'] })] });
    assert.ok(invalid.some((entry) => entry.includes('invalid capability reference')));
  } finally {
    h.cleanup();
  }
});
