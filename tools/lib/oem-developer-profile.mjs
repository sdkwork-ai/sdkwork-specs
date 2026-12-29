/**
 * Domain-isolated local developer profile resolution for OEM tooling.
 *
 * Authority: `IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2 and the OEM deployment
 * standard. The TypeScript and Rust loaders implement the same directory
 * contract for servers/apps; this module is the CLI-side implementation used by
 * the standard OEM access-token refresh tool.
 */

import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const OEM_DEVELOPER_PROFILE_DIR_ENV = 'SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR';
export const OEM_DEVELOPER_PROFILE_ENV = 'SDKWORK_IAM_BOOTSTRAP_DEVELOPER_PROFILE';
export const OEM_DEVELOPER_DOMAIN_ENV = 'SDKWORK_OEM_DOMAIN';

export const DEVELOPER_TYPE_SYSTEM = 'system';
export const DEVELOPER_TYPE_OPEN_PLATFORM = 'open-platform';
export const DEVELOPER_ACCOUNT_KINDS = Object.freeze({
  developer: DEVELOPER_TYPE_SYSTEM,
  platform_developer: DEVELOPER_TYPE_SYSTEM,
  open_developer: DEVELOPER_TYPE_OPEN_PLATFORM,
  open_platform_developer: DEVELOPER_TYPE_OPEN_PLATFORM,
});
export const CANONICAL_DEVELOPER_USERNAMES = Object.freeze({
  developer: DEVELOPER_TYPE_SYSTEM,
  'developer@sdkwork.com': DEVELOPER_TYPE_SYSTEM,
  open_developer: DEVELOPER_TYPE_OPEN_PLATFORM,
  'open_developer@sdkwork.com': DEVELOPER_TYPE_OPEN_PLATFORM,
});
const NON_DEVELOPER_ACCOUNT_KINDS = new Set([
  'admin',
  'manager',
  'ops',
  'finance',
  'content_operator',
  'publisher',
  'app_user',
  'org_admin',
  'org_finance',
  'org_operations',
  'platform_ops',
  'platform_finance',
  'platform_content_operator',
  'platform_system_admin',
  'platform_super_admin',
]);

export class OemDeveloperProfileError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'OemDeveloperProfileError';
    this.domain = details.domain ?? '';
    this.directory = details.directory ?? '';
    this.candidates = details.candidates ?? [];
  }
}

function trim(value) {
  return String(value ?? '').trim();
}

function normalizeDeveloperType(value) {
  const normalized = trim(value).toLowerCase().replace(/[\s_]+/gu, '-');
  if (!normalized) return '';
  if (['system', 'system-developer', 'developer', 'platform-developer'].includes(normalized)) {
    return DEVELOPER_TYPE_SYSTEM;
  }
  if ([
    'open-platform',
    'open-platform-developer',
    'open-developer',
    'openplatform-developer',
    'openplatformdeveloper',
    'platform-open-developer',
  ].includes(normalized)) {
    return DEVELOPER_TYPE_OPEN_PLATFORM;
  }
  return '';
}

export function normalizeDeveloperAccountKind(value) {
  const normalized = trim(value).toLowerCase().replace(/[\s-]+/gu, '_');
  if (!normalized) return '';
  return normalized;
}

/**
 * Classify one local/CLI developer identity into the built-in system developer
 * or open-platform developer lanes. The IAM server remains the authority for
 * role bindings; this fails closed on the client when the profile names a
 * non-developer account (admin, ops, finance, publisher, legacy operator).
 * @param input - `{username, developerType, accountKind, source}`
 * @returns `{developerType, accountKind, username}`
 */
export function classifyDeveloperIdentity(input = {}) {
  const username = trim(input.username);
  const rawAccountKind = normalizeDeveloperAccountKind(input.accountKind);
  const rawDeveloperType = trim(input.developerType);
  const source = trim(input.source) || 'developer identity';
  if (rawAccountKind && NON_DEVELOPER_ACCOUNT_KINDS.has(rawAccountKind)) {
    throw new OemDeveloperProfileError(
      `${source} is account kind "${rawAccountKind}", not a developer account.`,
    );
  }
  if (rawAccountKind === 'operator' || username === 'operator') {
    throw new OemDeveloperProfileError(
      `${source} uses the retired operator account; use the built-in system developer account "developer".`,
    );
  }
  const explicitType = normalizeDeveloperType(rawDeveloperType)
    || (rawAccountKind ? DEVELOPER_ACCOUNT_KINDS[rawAccountKind] ?? '' : '');
  if (rawDeveloperType && !explicitType) {
    throw new OemDeveloperProfileError(
      `${source} declares unsupported developerType "${rawDeveloperType}"; expected system or open-platform.`,
    );
  }
  if (rawAccountKind && !explicitType) {
    throw new OemDeveloperProfileError(
      `${source} declares unsupported accountKind "${rawAccountKind}"; expected developer or open_developer.`,
    );
  }
  const canonicalType = CANONICAL_DEVELOPER_USERNAMES[username] ?? '';
  if (explicitType && canonicalType && explicitType !== canonicalType) {
    throw new OemDeveloperProfileError(
      `${source} declares developerType "${explicitType}" conflicting with canonical username "${username}".`,
    );
  }
  const developerType = explicitType || canonicalType;
  if (!developerType) {
    throw new OemDeveloperProfileError(
      `${source} (username "${username || '<empty>'}") is not a recognized developer account; `
      + 'use the canonical system developer ("developer") or open-platform developer ("open_developer"), '
      + 'or declare accountKind/developerType explicitly.',
    );
  }
  return {
    username,
    accountKind: rawAccountKind || (developerType === DEVELOPER_TYPE_OPEN_PLATFORM
      ? 'open_developer'
      : 'developer'),
    developerType,
  };
}

export function requireSystemDeveloperIdentity(input = {}) {
  const identity = classifyDeveloperIdentity(input);
  if (identity.developerType !== DEVELOPER_TYPE_SYSTEM) {
    throw new OemDeveloperProfileError(
      'the system developer account is required for tenant/organization application access-token issuance; '
      + 'an open_platform_developer may operate only its own USER-owned applications.',
    );
  }
  return identity;
}

export function requireOpenPlatformDeveloperIdentity(input = {}) {
  const identity = classifyDeveloperIdentity(input);
  if (identity.developerType !== DEVELOPER_TYPE_OPEN_PLATFORM) {
    throw new OemDeveloperProfileError(
      'open-platform application registration requires the open_developer account; '
      + 'use --auth developer with the system developer for tenant-owned applications.',
    );
  }
  return identity;
}

export function normalizeDeveloperDomain(value) {
  const raw = trim(value);
  if (!raw) {
    throw new OemDeveloperProfileError('an OEM domain is required to locate a local developer profile.');
  }
  const normalized = raw.toLowerCase();
  if (
    normalized.length > 253
    || normalized.startsWith('.')
    || normalized.endsWith('.')
    || normalized.includes('..')
    || !/^[a-z0-9.-]+$/u.test(normalized)
  ) {
    throw new OemDeveloperProfileError(
      `OEM domain ${JSON.stringify(raw)} is not valid for the developer directory.`,
    );
  }
  return normalized;
}

export function resolveDeveloperProfileDir(env = process.env) {
  const configured = trim(env[OEM_DEVELOPER_PROFILE_DIR_ENV]);
  if (configured) return path.resolve(configured);
  return path.join(os.homedir(), '.sdkwork', 'iam-bootstrap');
}

function normalizeLifecycle(value) {
  const normalized = trim(value).toLowerCase();
  if (normalized === 'dev' || normalized === 'local') return 'development';
  if (normalized === 'prod') return 'production';
  if (['development', 'test', 'staging', 'demo', 'production'].includes(normalized)) return normalized;
  return '';
}

export function resolveDeveloperProfileStems({
  env = process.env,
  environment = '',
  deploymentProfile = '',
  profileId = '',
  profileName = '',
} = {}) {
  const stems = [];
  const add = (value) => {
    const stem = trim(value);
    if (stem && !stems.includes(stem)) stems.push(stem);
  };
  add(profileName);
  add(env[OEM_DEVELOPER_PROFILE_ENV]);
  add(env.SDKWORK_SUPER_ADMIN_PROFILE);
  const lifecycle = normalizeLifecycle(
    environment || env.SDKWORK_ENVIRONMENT || env.SDKWORK_ENV || env.SDKWORK_IM_ENVIRONMENT,
  );
  if (lifecycle) add(lifecycle);
  const resolvedProfileId = trim(profileId) || trim(env.SDKWORK_PROFILE_ID);
  if (resolvedProfileId) add(resolvedProfileId);
  const deployment = trim(deploymentProfile) || trim(env.SDKWORK_DEPLOYMENT_PROFILE) || 'standalone';
  if (lifecycle) add(`${deployment}.${lifecycle}`);
  add('default');
  add('super-admin');
  return stems;
}

export function resolveOemDeveloperProfilePaths({
  domain = '',
  env = process.env,
  environment = '',
  deploymentProfile = '',
  profileId = '',
  profileName = '',
} = {}) {
  const normalizedDomain = normalizeDeveloperDomain(domain);
  const directory = path.join(resolveDeveloperProfileDir(env), normalizedDomain);
  const stems = resolveDeveloperProfileStems({ env, environment, deploymentProfile, profileId, profileName });
  return stems.map((stem) => path.join(directory, `${stem}.json`));
}

function profileFromFile(filePath) {
  if (!existsSync(filePath)) return null;
  let value;
  try {
    value = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const username = trim(value.username || value.email || value.phone || value.account);
  const password = trim(value.password);
  const authToken = trim(value.authToken || value.auth_token);
  if ((!username || !password) && !authToken) return null;
  if (!username || !password) {
    // The API refresh chain needs a password login to mint the management
    // session; an authToken-only profile cannot do that step silently.
    return null;
  }
  const identity = classifyDeveloperIdentity({
    username,
    accountKind: value.accountKind ?? value.account_kind,
    developerType: value.developerType ?? value.developer_type,
    source: `developer profile ${filePath}`,
  });
  return {
    username,
    password,
    authToken,
    path: filePath,
    accountKind: identity.accountKind,
    developerType: identity.developerType,
  };
}

/**
 * Load the developer credential for one OEM domain. Never probes a flat profile
 * or another domain's directory.
 * @param options - domain and active profile context
 * @returns `{domain, directory, path, username, password, authToken}` or null
 */
export function loadOemDeveloperProfile(options = {}) {
  const domain = normalizeDeveloperDomain(options.domain ?? options.env?.[OEM_DEVELOPER_DOMAIN_ENV]);
  const paths = resolveOemDeveloperProfilePaths({ ...options, domain });
  for (const filePath of paths) {
    const profile = profileFromFile(filePath);
    if (profile) {
      return {
        domain,
        directory: path.dirname(filePath),
        ...profile,
      };
    }
  }
  return null;
}

/**
 * Load the developer profile or fail with the exact domain directory/candidates.
 * @param options - domain and active profile context
 * @returns the loaded developer credential
 */
export function requireOemDeveloperProfile(options = {}) {
  const domain = normalizeDeveloperDomain(options.domain ?? options.env?.[OEM_DEVELOPER_DOMAIN_ENV]);
  const directory = path.join(resolveDeveloperProfileDir(options.env ?? process.env), domain);
  const candidates = resolveOemDeveloperProfilePaths({ ...options, domain });
  const loaded = loadOemDeveloperProfile({ ...options, domain });
  if (loaded) return loaded;
  throw new OemDeveloperProfileError(
    `missing local developer for OEM domain ${domain}: expected a ${domain}/ developer profile under `
    + `${directory} (tried ${candidates.map((candidate) => path.basename(candidate)).join(', ')}); `
    + 'no flat or sibling-domain developer was accepted.',
    { domain, directory, candidates },
  );
}

/**
 * Resolve and require the built-in system developer profile for one OEM domain.
 * Tenant/OEM token generation and default TENANT application registration must
 * not run with an open-platform developer or any non-developer account.
 * @param options - domain and active profile context
 * @returns the loaded system developer credential
 */
export function requireOemSystemDeveloperProfile(options = {}) {
  const loaded = requireOemDeveloperProfile(options);
  requireSystemDeveloperIdentity({
    username: loaded.username,
    accountKind: loaded.accountKind,
    developerType: loaded.developerType,
    source: `developer profile ${loaded.path}`,
  });
  return loaded;
}
