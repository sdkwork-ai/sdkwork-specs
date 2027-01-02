/**
 * Host-neutral reference runtime for SKILL_USER_SPEC.md.
 *
 * A host resolves one skill-user profile to the application session bound to that profile,
 * reuses a matching interactive host session (BirdCoder or another host), keeps dedicated
 * per-profile sessions for other signed-in users, and gates each protected capability call
 * through an exact capability allowlist. Tokens stay inside this module; every public summary
 * strips them.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';

export const SKILL_USER_CONFIG_VERSION = 1;
export const SKILL_USER_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
export const CAPABILITY_REF_PATTERN = /^@sdkwork\/[a-z0-9]+(?:-[a-z0-9]+)*-(?:app|backend)-sdk#[a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+$/u;
const ROLE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/u;
const USER_ID_PATTERN = /^[0-9]+$/u;
const MAX_FILE_BYTES = 1024 * 1024;
const SECRET_KEY_PATTERN = /(?:token|secret|password|cookie|authorization)$/iu;
const SESSION_MODES = new Set(['reuse-host', 'oauth']);

export const SETUP_GUIDE_REFERENCE = 'SKILL_USER_SPEC.md section 8';

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readJsonFile(filePath) {
  let stat;
  try {
    stat = statSync(filePath);
  } catch (error) {
    if (isMissing(error)) return { kind: 'absent' };
    return { kind: 'invalid' };
  }
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return { kind: 'invalid' };
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch {
    return { kind: 'invalid' };
  }
  try {
    return { kind: 'ok', value: JSON.parse(text) };
  } catch {
    return { kind: 'invalid' };
  }
}

function isMissing(error) {
  return error instanceof Error && (error).code === 'ENOENT';
}

function ownerOnlyWrite(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${process.pid}.tmp`;
  writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(temporary, 0o600);
  } catch {
    // Windows has no POSIX mode bits; the user profile ACL applies.
  }
  renameSync(temporary, filePath);
}

export function resolveSkillUsersRoot({ env = process.env, hostHome } = {}) {
  const explicit = env.SDKWORK_SKILL_USERS_HOME?.trim();
  if (explicit !== undefined && explicit !== '') return resolve(explicit);
  const home = hostHome?.trim() || env.DSH_HOME?.trim() || join(homedir(), '.dsh');
  return join(resolve(home), 'skill-users');
}

export function resolveHostHome({ env = process.env, hostHome } = {}) {
  return resolve(hostHome?.trim() || env.DSH_HOME?.trim() || join(homedir(), '.dsh'));
}

export function configFilePath(root) {
  return join(root, 'config.json');
}

export function profileSessionPath(root, userId) {
  return join(root, 'sessions', `${userId}.json`);
}

function findSecretKeys(value, path, found) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => findSecretKeys(entry, `${path}[${index}]`, found));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    const nextPath = path === '' ? key : `${path}.${key}`;
    if (SECRET_KEY_PATTERN.test(key)) found.push(nextPath);
    findSecretKeys(entry, nextPath, found);
  }
}

export function validateSkillUserConfig(value) {
  const errors = [];
  if (!isRecord(value)) return ['configuration must be one JSON object'];
  if (value.version !== SKILL_USER_CONFIG_VERSION) errors.push('version must be 1');
  if (!Array.isArray(value.users)) {
    errors.push('users must be an array');
    return errors;
  }
  const knownKeys = new Set(['id', 'label', 'role', 'application', 'account', 'session', 'capabilities']);
  const secretKeys = [];
  findSecretKeys(value, '', secretKeys);
  for (const entry of secretKeys) errors.push(`credential-bearing field is forbidden in configuration: ${entry}`);
  const seen = new Set();
  value.users.forEach((user, index) => {
    const where = `users[${index}]`;
    if (!isRecord(user)) {
      errors.push(`${where} must be an object`);
      return;
    }
    for (const key of Object.keys(user)) {
      if (!knownKeys.has(key)) errors.push(`${where}.${key} is not a supported field`);
    }
    const id = user.id;
    if (typeof id !== 'string' || id.length < 1 || id.length > 64 || !SKILL_USER_ID_PATTERN.test(id)) {
      errors.push(`${where}.id must be lowercase kebab-case of 1-64 characters`);
    } else if (seen.has(id)) {
      errors.push(`${where}.id "${id}" is duplicated`);
    } else {
      seen.add(id);
    }
    if (user.label !== undefined && (typeof user.label !== 'string' || user.label.length > 128)) {
      errors.push(`${where}.label must be a string of at most 128 characters`);
    }
    if (typeof user.role !== 'string' || !ROLE_PATTERN.test(user.role)) {
      errors.push(`${where}.role must be a lower-case role label`);
    }
    if (user.application !== undefined && (typeof user.application !== 'string' || user.application.length > 128)) {
      errors.push(`${where}.application must be a string of at most 128 characters`);
    }
    if (!isRecord(user.account)) {
      errors.push(`${where}.account must be an object`);
    } else {
      const accountKeys = new Set(['userId', 'account', 'email']);
      for (const key of Object.keys(user.account)) {
        if (!accountKeys.has(key)) errors.push(`${where}.account.${key} is not a supported field`);
      }
      if (user.account.userId !== undefined
        && (typeof user.account.userId !== 'string' || !USER_ID_PATTERN.test(user.account.userId))) {
        errors.push(`${where}.account.userId must be a decimal IAM user id string`);
      }
      if (user.account.account !== undefined && typeof user.account.account !== 'string') {
        errors.push(`${where}.account.account must be a string`);
      }
      if (user.account.email !== undefined && typeof user.account.email !== 'string') {
        errors.push(`${where}.account.email must be a string`);
      }
    }
    if (user.session !== undefined) {
      if (!isRecord(user.session)) {
        errors.push(`${where}.session must be an object`);
      } else {
        for (const key of Object.keys(user.session)) {
          if (key !== 'mode') errors.push(`${where}.session.${key} is not a supported field`);
        }
        if (user.session.mode !== undefined && !SESSION_MODES.has(user.session.mode)) {
          errors.push(`${where}.session.mode must be reuse-host or oauth`);
        }
      }
    }
    if (!Array.isArray(user.capabilities) || user.capabilities.length === 0) {
      errors.push(`${where}.capabilities must be a non-empty array of exact capability references`);
    } else {
      const granted = new Set();
      for (const capability of user.capabilities) {
        if (typeof capability !== 'string' || !CAPABILITY_REF_PATTERN.test(capability)) {
          errors.push(`${where}.capabilities contains an invalid capability reference: ${String(capability)}`);
        } else if (granted.has(capability)) {
          errors.push(`${where}.capabilities contains a duplicate reference: ${capability}`);
        } else {
          granted.add(capability);
        }
      }
    }
  });
  return errors;
}

export function loadSkillUserConfig(root) {
  const filePath = configFilePath(root);
  const file = readJsonFile(filePath);
  if (file.kind === 'absent') return { path: filePath, exists: false, config: null, errors: [] };
  if (file.kind === 'invalid') {
    return { path: filePath, exists: true, config: null, errors: ['configuration is unreadable or is not valid JSON'] };
  }
  const errors = validateSkillUserConfig(file.value);
  return {
    path: filePath,
    exists: true,
    config: errors.length === 0 ? file.value : null,
    errors,
  };
}

export function saveSkillUserConfig(root, config) {
  const errors = validateSkillUserConfig(config);
  if (errors.length > 0) throw new Error(`invalid skill-user configuration: ${errors.join('; ')}`);
  const filePath = configFilePath(root);
  ownerOnlyWrite(filePath, `${JSON.stringify(config, null, 2)}\n`);
  return filePath;
}

export function upsertSkillUser(root, user) {
  const loaded = loadSkillUserConfig(root);
  if (loaded.exists && loaded.errors.length > 0) {
    throw new Error(`existing skill-user configuration is invalid: ${loaded.errors.join('; ')}`);
  }
  const config = loaded.config ?? { version: SKILL_USER_CONFIG_VERSION, users: [] };
  const index = config.users.findIndex((entry) => entry.id === user.id);
  if (index === -1) config.users.push(user);
  else config.users[index] = user;
  saveSkillUserConfig(root, config);
  return user;
}

export function grantSkillUserCapability(root, userId, capability) {
  if (typeof capability !== 'string' || !CAPABILITY_REF_PATTERN.test(capability)) {
    throw new Error('capability must be an exact <sdk>#<operationId> reference');
  }
  const loaded = loadSkillUserConfig(root);
  if (loaded.errors.length > 0) throw new Error(loaded.errors.join('; '));
  if (!loaded.exists || loaded.config === null) throw new Error('no skill-user configuration exists');
  const user = loaded.config.users.find((entry) => entry.id === userId);
  if (user === undefined) throw new Error(`skill user "${userId}" is not configured`);
  if (!user.capabilities.includes(capability)) user.capabilities.push(capability);
  saveSkillUserConfig(root, loaded.config);
  return user;
}

export function validateCapabilityReference(sdk, operationId) {
  if (typeof sdk !== 'string' || typeof operationId !== 'string') return false;
  return CAPABILITY_REF_PATTERN.test(`${sdk}#${operationId}`);
}

export function publicSkillUser(user) {
  return {
    id: user.id,
    ...(user.label === undefined ? {} : { label: user.label }),
    role: user.role,
    ...(user.application === undefined ? {} : { application: user.application }),
    account: {
      userId: user.account.userId,
      ...(user.account.account === undefined ? {} : { account: user.account.account }),
      ...(user.account.email === undefined ? {} : { email: user.account.email }),
    },
    sessionMode: user.session?.mode ?? 'reuse-host',
    capabilities: [...user.capabilities],
  };
}

function readSessionRecord(filePath) {
  const file = readJsonFile(filePath);
  if (file.kind !== 'ok') return { kind: file.kind };
  let value = file.value;
  if (isRecord(value) && isRecord(value.payload)) value = value.payload;
  if (!isRecord(value)) return { kind: 'invalid' };
  const authToken = typeof value.authToken === 'string' && value.authToken.trim() !== '' ? value.authToken : undefined;
  const accessToken = typeof value.accessToken === 'string' && value.accessToken.trim() !== '' ? value.accessToken : undefined;
  if (authToken === undefined && accessToken === undefined) return { kind: 'invalid' };
  const scope = isRecord(value.scope) ? value.scope : undefined;
  const principal = scope !== undefined && typeof scope.userId === 'string' && scope.userId !== '' ? scope.userId : undefined;
  return {
    kind: 'token',
    principal,
    session: {
      ...(authToken === undefined ? {} : { authToken }),
      ...(accessToken === undefined ? {} : { accessToken }),
      ...(typeof value.refreshToken === 'string' ? { refreshToken: value.refreshToken } : {}),
      ...(scope === undefined ? {} : { scope }),
      ...(typeof value.savedAt === 'string' ? { savedAt: value.savedAt } : {}),
    },
  };
}

export function readHostSession(hostHome) {
  const candidates = [join(hostHome, 'iam', 'relay-session.json'), join(hostHome, 'iam', 'session.json')];
  let sawInvalid = false;
  for (const candidate of candidates) {
    const record = readSessionRecord(candidate);
    if (record.kind === 'token') return { ...record, sourcePath: candidate };
    if (record.kind === 'invalid') sawInvalid = true;
  }
  return { kind: sawInvalid ? 'invalid' : 'absent' };
}

export function failure(status, code, message, details) {
  return {
    status,
    error: {
      code,
      message,
      retryable: false,
      ...(details === undefined ? {} : { details }),
    },
  };
}

function guideDetails(userId, configPath, extra = {}) {
  return {
    skillUser: userId,
    configPath,
    guide: SETUP_GUIDE_REFERENCE,
    ...extra,
  };
}

export function resolveSkillUser({ userId, root, hostHome, env = process.env } = {}) {
  if (typeof userId !== 'string' || userId.length < 1 || userId.length > 64 || !SKILL_USER_ID_PATTERN.test(userId)) {
    return failure('invalid-input', 'skill_user.invalid_id', 'A skill-user id must be lowercase kebab-case of 1-64 characters.', { skillUser: userId });
  }
  const resolvedHome = resolveHostHome({ env, hostHome });
  const resolvedRoot = root ?? resolveSkillUsersRoot({ env, hostHome: resolvedHome });
  const loaded = loadSkillUserConfig(resolvedRoot);
  if (!loaded.exists) {
    return failure(
      'context-required',
      'skill_user.config_unavailable',
      `No skill-user configuration exists at ${loaded.path}. Configure the "${userId}" skill user before retrying.`,
      guideDetails(userId, loaded.path, { users: [] }),
    );
  }
  if (loaded.errors.length > 0) {
    return failure(
      'context-required',
      'skill_user.config_invalid',
      `The skill-user configuration at ${loaded.path} is invalid.`,
      guideDetails(userId, loaded.path, { errors: loaded.errors.slice(0, 8) }),
    );
  }
  const user = loaded.config.users.find((entry) => entry.id === userId);
  if (user === undefined) {
    return failure(
      'context-required',
      'skill_user.not_configured',
      `Skill user "${userId}" is not configured. Add it to ${loaded.path} or run the skill-user add-user command.`,
      guideDetails(userId, loaded.path, { users: loaded.config.users.map((entry) => entry.id) }),
    );
  }
  const boundUserId = user.account.userId;
  if (typeof boundUserId !== 'string' || boundUserId === '') {
    return failure(
      'context-required',
      'skill_user.account_unbound',
      `Skill user "${userId}" has no bound IAM user. Bind account.userId before using it.`,
      guideDetails(userId, loaded.path),
    );
  }
  const mode = user.session?.mode ?? 'reuse-host';
  if (mode === 'reuse-host') {
    const host = readHostSession(resolvedHome);
    if (host.kind === 'token' && host.principal === boundUserId) {
      return { status: 'ok', source: 'host-reuse', user: publicSkillUser(user), session: host.session };
    }
  }
  const own = readSessionRecord(profileSessionPath(resolvedRoot, userId));
  if (own.kind === 'token') {
    if (own.principal !== boundUserId) {
      return failure(
        'context-required',
        'skill_user.session_principal_mismatch',
        `The stored session for skill user "${userId}" belongs to another principal and cannot be used.`,
        guideDetails(userId, loaded.path),
      );
    }
    return { status: 'ok', source: 'profile-session', user: publicSkillUser(user), session: own.session };
  }
  return failure(
    'auth-required',
    'skill_user.session_required',
    `Skill user "${userId}" is not signed in. Reuse a host login for the bound account or sign in through the host's OAuth surface.`,
    guideDetails(userId, loaded.path, { sessionMode: mode, accountUserId: boundUserId }),
  );
}

export function checkSkillUser({ userId, sdk, operationId, root, hostHome, env = process.env } = {}) {
  const capability = `${String(sdk)}#${String(operationId)}`;
  if (!validateCapabilityReference(sdk, operationId)) {
    return failure('invalid-input', 'skill_user.invalid_capability', 'The capability must be an exact <sdk>#<operationId> reference.', { skillUser: userId });
  }
  const resolved = resolveSkillUser({ userId, root, hostHome, env });
  if (resolved.status !== 'ok') return resolved;
  if (!resolved.user.capabilities.includes(capability)) {
    return failure(
      'permission-denied',
      'skill_user.capability_not_granted',
      `Skill user "${userId}" is not granted ${capability}.`,
      { skillUser: userId, capability, granted: [...resolved.user.capabilities] },
    );
  }
  return { ...resolved, capability };
}

export function recordProfileSession({ root, userId, session, env = process.env } = {}) {
  const resolvedRoot = root ?? resolveSkillUsersRoot({ env });
  const loaded = loadSkillUserConfig(resolvedRoot);
  if (loaded.errors.length > 0) throw new Error(loaded.errors.join('; '));
  if (!loaded.exists || loaded.config === null) throw new Error('no skill-user configuration exists');
  const user = loaded.config.users.find((entry) => entry.id === userId);
  if (user === undefined) throw new Error(`skill user "${userId}" is not configured`);
  if (!isRecord(session)) throw new Error('session must be one object');
  const authToken = typeof session.authToken === 'string' && session.authToken.trim() !== '' ? session.authToken : undefined;
  const accessToken = typeof session.accessToken === 'string' && session.accessToken.trim() !== '' ? session.accessToken : undefined;
  if (authToken === undefined && accessToken === undefined) throw new Error('session must contain authToken or accessToken');
  const scope = isRecord(session.scope) ? session.scope : undefined;
  const principal = scope !== undefined && typeof scope.userId === 'string' ? scope.userId : undefined;
  if (principal !== user.account.userId) {
    throw new Error(`session principal "${String(principal)}" does not match skill user "${userId}" binding`);
  }
  const filePath = profileSessionPath(resolvedRoot, userId);
  const record = {
    version: 1,
    ...(authToken === undefined ? {} : { authToken }),
    ...(accessToken === undefined ? {} : { accessToken }),
    ...(typeof session.refreshToken === 'string' ? { refreshToken: session.refreshToken } : {}),
    scope,
    savedAt: new Date().toISOString(),
  };
  ownerOnlyWrite(filePath, `${JSON.stringify(record, null, 2)}\n`);
  return { path: filePath, skillUser: userId, accountUserId: user.account.userId };
}

export function removeProfileSession({ root, userId, env = process.env } = {}) {
  const resolvedRoot = root ?? resolveSkillUsersRoot({ env });
  const filePath = profileSessionPath(resolvedRoot, userId);
  const existed = existsSync(filePath);
  rmSync(filePath, { force: true });
  return { path: filePath, removed: existed };
}

export function skillUserStatus({ root, hostHome, env = process.env } = {}) {
  const resolvedHome = resolveHostHome({ env, hostHome });
  const resolvedRoot = root ?? resolveSkillUsersRoot({ env, hostHome: resolvedHome });
  const loaded = loadSkillUserConfig(resolvedRoot);
  const users = [];
  if (loaded.exists && loaded.config !== null) {
    for (const user of loaded.config.users) {
      const resolved = resolveSkillUser({ userId: user.id, root: resolvedRoot, hostHome: resolvedHome, env });
      users.push({
        ...publicSkillUser(user),
        session: resolved.status === 'ok'
          ? { available: true, source: resolved.source }
          : { available: false, status: resolved.status, code: resolved.error.code },
      });
    }
  }
  return {
    configPath: loaded.path,
    exists: loaded.exists,
    errors: loaded.errors,
    users,
  };
}

export function loginGuide(userId, { root, hostHome, env = process.env } = {}) {
  const resolvedRoot = root ?? resolveSkillUsersRoot({ env, hostHome: resolveHostHome({ env, hostHome }) });
  const loaded = loadSkillUserConfig(resolvedRoot);
  const user = loaded.config?.users.find((entry) => entry.id === userId);
  const resolved = resolveSkillUser({ userId, root: resolvedRoot, hostHome, env });
  return {
    skillUser: userId,
    status: resolved.status === 'ok' ? 'ok' : resolved.status,
    ...(user === undefined ? {} : { sessionMode: user.session?.mode ?? 'reuse-host', accountUserId: user.account.userId }),
    configPath: loaded.path,
    steps: [
      'Configure the profile with the skill-user add-user command, including id, role, userId, and every required capability.',
      'Make sure the profile account.userId names the IAM account that should own the work (for example the content_operator account).',
      'If the host application is already signed in as that same account, the runtime reuses the host session without another login.',
      'Otherwise sign in through the host application\'s existing OAuth surface as that account; the host stores a dedicated session for this profile.',
      'Run skill-user verify for the required capability and retry the skill. Never paste a password, token, or authorization code into the conversation.',
    ],
  };
}
