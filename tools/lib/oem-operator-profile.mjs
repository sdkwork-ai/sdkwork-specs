/**
 * Domain-isolated local operator profile resolution for OEM tooling.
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

export const OEM_OPERATOR_PROFILE_DIR_ENV = 'SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR';
export const OEM_OPERATOR_PROFILE_ENV = 'SDKWORK_IAM_BOOTSTRAP_OPERATOR_PROFILE';
export const OEM_OPERATOR_DOMAIN_ENV = 'SDKWORK_OEM_DOMAIN';

export class OemOperatorProfileError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'OemOperatorProfileError';
    this.domain = details.domain ?? '';
    this.directory = details.directory ?? '';
    this.candidates = details.candidates ?? [];
  }
}

function trim(value) {
  return String(value ?? '').trim();
}

export function normalizeOperatorDomain(value) {
  const raw = trim(value);
  if (!raw) {
    throw new OemOperatorProfileError('an OEM domain is required to locate a local operator profile.');
  }
  const normalized = raw.toLowerCase();
  if (
    normalized.length > 253
    || normalized.startsWith('.')
    || normalized.endsWith('.')
    || normalized.includes('..')
    || !/^[a-z0-9.-]+$/u.test(normalized)
  ) {
    throw new OemOperatorProfileError(
      `OEM domain ${JSON.stringify(raw)} is not valid for the operator directory.`,
    );
  }
  return normalized;
}

export function resolveOperatorProfileDir(env = process.env) {
  const configured = trim(env[OEM_OPERATOR_PROFILE_DIR_ENV]);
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

export function resolveOperatorProfileStems({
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
  add(env[OEM_OPERATOR_PROFILE_ENV]);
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

export function resolveOemOperatorProfilePaths({
  domain = '',
  env = process.env,
  environment = '',
  deploymentProfile = '',
  profileId = '',
  profileName = '',
} = {}) {
  const normalizedDomain = normalizeOperatorDomain(domain);
  const directory = path.join(resolveOperatorProfileDir(env), normalizedDomain);
  const stems = resolveOperatorProfileStems({ env, environment, deploymentProfile, profileId, profileName });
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
  return { username, password, authToken, path: filePath };
}

/**
 * Load the operator credential for one OEM domain. Never probes a flat profile
 * or another domain's directory.
 * @param options - domain and active profile context
 * @returns `{domain, directory, path, username, password, authToken}` or null
 */
export function loadOemOperatorProfile(options = {}) {
  const domain = normalizeOperatorDomain(options.domain ?? options.env?.[OEM_OPERATOR_DOMAIN_ENV]);
  const paths = resolveOemOperatorProfilePaths({ ...options, domain });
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
 * Load the operator profile or fail with the exact domain directory/candidates.
 * @param options - domain and active profile context
 * @returns the loaded operator credential
 */
export function requireOemOperatorProfile(options = {}) {
  const domain = normalizeOperatorDomain(options.domain ?? options.env?.[OEM_OPERATOR_DOMAIN_ENV]);
  const directory = path.join(resolveOperatorProfileDir(options.env ?? process.env), domain);
  const candidates = resolveOemOperatorProfilePaths({ ...options, domain });
  const loaded = loadOemOperatorProfile({ ...options, domain });
  if (loaded) return loaded;
  throw new OemOperatorProfileError(
    `missing local operator for OEM domain ${domain}: expected a ${domain}/ operator profile under `
    + `${directory} (tried ${candidates.map((candidate) => path.basename(candidate)).join(', ')}); `
    + 'no flat or sibling-domain operator was accepted.',
    { domain, directory, candidates },
  );
}
