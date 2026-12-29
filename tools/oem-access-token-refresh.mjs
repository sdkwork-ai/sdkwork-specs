#!/usr/bin/env node

/**
 * Regenerate runtime access tokens through the selected OEM's IAM API.
 *
 * Authority: `APP_ACCESS_TOKEN_SPEC.md` §8, `OEM_SURFACE_CONFIG_SPEC.md`,
 * `IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2, `OEM_DEPLOYMENT_SPEC.md` §7.
 *
 * The public application access token matrix is still materialized locally by
 * `materialize-client-env.mjs` and must name the OEM domain. This tool is the
 * separate signed runtime credential path: it resolves the OEM domain binding,
 * requires that domain's local developer credential, logs into the binding's
 * `iamBaseUrl`, and calls its `cluster.tokenIssuer.appAccessTokenPath`
 * (`appAccessTokens.create`) for the selected surface anchors. It writes the
 * returned signed token to a domain-isolated private directory; it never edits
 * committed public token files.
 */

import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  createBootstrapCredentialClient,
  restrictCredentialFile,
} from './app-registration/bootstrap-credentials.mjs';
import { resolveIamOrigin } from './app-registration/iam-client.mjs';
import { bodyFingerprintHeaders, serializeRequestBody } from './app-registration/http-fingerprint.mjs';
import {
  normalizeOemDomain,
  OEM_DOMAIN_ENV,
  resolveReleaseOem,
} from './oem-binding.mjs';
import {
  classifyDeveloperIdentity,
  loadOemDeveloperProfile,
  requireOemDeveloperProfile,
  requireSystemDeveloperIdentity,
} from './lib/oem-developer-profile.mjs';

const DEFAULT_ENVIRONMENT = 'production';
const DEFAULT_DEVELOPER_APP_ID = 'sdkwork-iam';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 2;
const DEFAULT_TOKEN_REQUEST_MAX_ATTEMPTS = 5;
const DEFAULT_TOKEN_REQUEST_RETRY_MS = 1000;
const MAX_TOKEN_REQUEST_RETRY_MS = 20_000;

function trim(value) {
  return String(value ?? '').trim();
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    oemDomain: '',
    environment: DEFAULT_ENVIRONMENT,
    deploymentProfile: 'cloud',
    surfaceIds: [],
    developerProfile: '',
    username: '',
    password: '',
    developerAppId: '',
    outputDir: '',
    dryRun: false,
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') continue;
    if (token === '--dry-run') { options.dryRun = true; continue; }
    if (token === '--json') { options.json = true; continue; }
    if (token === '--help' || token === '-h') { options.help = true; continue; }
    if (token === '--surface') {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error('--surface requires a surface id.');
      options.surfaceIds.push(...value.split(',').map((entry) => entry.trim()).filter(Boolean));
      index += 1;
      continue;
    }
    if ([
      '--root', '--oem-domain', '--environment', '--deployment-profile',
      '--developer-profile', '--username', '--password', '--developer-type', '--account-kind',
      '--developer-app-id', '--output-dir',
    ].includes(token)) {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error(`${token} requires a value.`);
      const key = token === '--oem-domain' ? 'oemDomain'
        : token === '--deployment-profile' ? 'deploymentProfile'
          : token === '--developer-profile' ? 'developerProfile'
            : token === '--developer-app-id' ? 'developerAppId'
              : token === '--output-dir' ? 'outputDir'
                : token.slice(2);
      options[key] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported OEM access-token refresh option: ${token}`);
  }
  return options;
}

function defaultOutputDirectory(domain, key, environment) {
  return path.join(os.homedir(), '.sdkwork', 'oem-access-tokens', domain, key, environment);
}

function resolveDeveloperCredential(options, env) {
  const explicitUsername = trim(options.username);
  const explicitPassword = trim(options.password);
  if (explicitUsername && explicitPassword) {
    const identity = classifyDeveloperIdentity({
      username: explicitUsername,
      developerType: options.developerType,
      accountKind: options.accountKind,
      source: 'explicit developer options',
    });
    return {
      username: explicitUsername,
      password: explicitPassword,
      authToken: trim(env.SDKWORK_IAM_BOOTSTRAP_DEVELOPER_AUTH_TOKEN),
      developerType: identity.developerType,
      accountKind: identity.accountKind,
      source: 'explicit-options',
    };
  }
  const profileOptions = {
    domain: options.oemDomain,
    env,
    environment: options.environment,
    deploymentProfile: options.deploymentProfile,
    profileId: `${options.deploymentProfile}.${options.environment}`,
    profileName: options.developerProfile,
  };
  // A domain-local developer profile wins over ambient bootstrap env vars: a
  // process-wide env credential must not override the selected OEM's own
  // developer directory. The env fallback remains for CI one-shot use only when
  // no domain profile exists and names the developer-owned variables only.
  const loaded = loadOemDeveloperProfile(profileOptions);
  if (loaded) {
    return {
      username: loaded.username,
      password: loaded.password,
      authToken: loaded.authToken
        || trim(env.SDKWORK_IAM_BOOTSTRAP_DEVELOPER_AUTH_TOKEN),
      developerType: loaded.developerType,
      accountKind: loaded.accountKind,
      source: loaded.path,
      developerProfilePath: loaded.path,
    };
  }
  const username = trim(env.SDKWORK_IAM_BOOTSTRAP_DEVELOPER_USERNAME);
  const password = trim(env.SDKWORK_IAM_BOOTSTRAP_DEVELOPER_PASSWORD);
  const authToken = trim(env.SDKWORK_IAM_BOOTSTRAP_DEVELOPER_AUTH_TOKEN);
  if (username && password) {
    const identity = classifyDeveloperIdentity({
      username,
      developerType: options.developerType,
      accountKind: options.accountKind,
      source: 'developer environment credentials',
    });
    return {
      username,
      password,
      authToken,
      developerType: identity.developerType,
      accountKind: identity.accountKind,
      source: 'explicit-env',
    };
  }
  const missing = requireOemDeveloperProfile(profileOptions);
  return {
    username: missing.username,
    password: missing.password,
    authToken: missing.authToken || authToken,
    developerType: missing.developerType,
    accountKind: missing.accountKind,
    source: missing.path,
    developerProfilePath: missing.path,
  };
}

function atomicPrivateWrite(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.tmp`;
  writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600 });
  restrictCredentialFile(temporary);
  renameSync(temporary, filePath);
  if (existsSync(filePath)) chmodSync(filePath, 0o600);
}

/**
 * Mint the developer management session used by OEM access-token issuance.
 *
 * The workspace tool mints one session per `(domain, environment, developer,
 * endpoints)` and reuses it across modules, so a 91-module sync does not repeat
 * the bootstrap-credential and password-login round trips.
 * @param options - developer credential, endpoints, and scope
 * @returns `{ accessToken, authToken }`
 */
export async function mintOemDeveloperManagementSession({
  iamBaseUrl = '',
  deployBaseUrl = '',
  username = '',
  password = '',
  authToken = '',
  developerAppId = '',
  tenantId = '100001',
  organizationId = '0',
  deviceId = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  fetchImpl = null,
} = {}) {
  const origin = trim(iamBaseUrl);
  if (!origin) throw new Error('OEM developer management-session mint requires iamBaseUrl.');
  if (!trim(username) || !trim(password)) {
    throw new Error(
      'OEM developer management-session mint needs username/password developer credentials; '
      + 'authToken-only credentials cannot mint the management session.',
    );
  }
  const client = createBootstrapCredentialClient({
    iamBaseUrl: origin,
    deployBaseUrl: trim(deployBaseUrl),
    username: trim(username),
    password: trim(password),
    authToken: trim(authToken),
    appId: trim(developerAppId) || DEFAULT_DEVELOPER_APP_ID,
    tenantId: trim(tenantId) || '100001',
    organizationId: trim(organizationId) || '0',
    deviceId: trim(deviceId) || 'sdkwork-oem-access-token-refresh',
    timeoutMs,
    maxAttempts,
  }, ...(fetchImpl ? [{ fetchImpl }] : []));
  const deploy = await client.mintDeployCredential();
  const management = await client.mintManagementSession();
  return {
    accessToken: trim(management.accessToken),
    authToken: trim(management.authToken),
    deployAccessToken: trim(deploy.accessToken),
    deployAuthToken: trim(deploy.authToken),
  };
}

export async function refreshOemAccessTokens({
  rootDir = process.cwd(),
  oemDomain = '',
  environment = DEFAULT_ENVIRONMENT,
  deploymentProfile = 'cloud',
  surfaceIds = [],
  developerProfile = '',
  username = '',
  password = '',
  developerType = '',
  accountKind = '',
  developerAppId = '',
  managementSession = null,
  outputDir = '',
  dryRun = false,
  env = process.env,
  fetchImpl = null,
} = {}) {
  const root = path.resolve(rootDir);
  const domain = normalizeOemDomain(trim(oemDomain) || trim(env[OEM_DOMAIN_ENV]));
  const selected = resolveReleaseOem({ rootDir: root, domain, env });
  const binding = selected.binding;
  const envBinding = binding.environments?.[environment];
  if (!envBinding) {
    throw new Error(`OEM binding ${selected.key} does not declare environment ${environment}.`);
  }
  const iamBaseUrl = trim(envBinding.iamBaseUrl);
  if (!iamBaseUrl) {
    throw new Error(`OEM binding ${selected.key} environment ${environment} has no iamBaseUrl.`);
  }
  const declaredSurfaces = Object.entries(binding.surfaces ?? {})
    .filter(([, surface]) => trim(surface?.deployApplicationId));
  const requested = surfaceIds.length > 0 ? surfaceIds : declaredSurfaces.map(([surfaceId]) => surfaceId);
  const surfaces = requested.map((surfaceId) => {
    const surface = binding.surfaces?.[surfaceId];
    if (!surface) throw new Error(`OEM binding ${selected.key} does not declare surface ${surfaceId}.`);
    const anchor = trim(surface.deployApplicationId);
    if (!anchor) throw new Error(`OEM surface ${surfaceId} has no deployApplicationId anchor.`);
    return { surfaceId, anchor, runtimeTarget: trim(surface.runtimeTarget) || '' };
  });
  if (surfaces.length === 0) {
    throw new Error(`OEM binding ${selected.key} has no token-bearing surfaces for ${environment}.`);
  }
  const prebuiltSession = managementSession
    ? {
      accessToken: trim(managementSession.accessToken),
      authToken: trim(managementSession.authToken),
    }
    : null;
  const hasPrebuiltSession = Boolean(prebuiltSession?.accessToken && prebuiltSession?.authToken);
  let credential;
  try {
    credential = resolveDeveloperCredential(
      {
        oemDomain: domain,
        environment,
        deploymentProfile,
        developerProfile,
        username,
        password,
        developerType,
        accountKind,
      },
      env,
    );
  } catch (error) {
    if (!hasPrebuiltSession) throw error;
    credential = {
      username: '',
      password: '',
      authToken: '',
      developerType: 'prebuilt-session',
      accountKind: 'developer',
      source: 'management-session',
    };
  }
  if (credential.developerType !== 'prebuilt-session') {
    requireSystemDeveloperIdentity({
      username: credential.username,
      developerType: credential.developerType,
      accountKind: credential.accountKind,
      source: `OEM developer credential ${credential.source}`,
    });
  }
  const resolvedDeveloperAppId = trim(developerAppId)
    || trim(env.SDKWORK_IAM_BOOTSTRAP_APP_ID)
    || trim(binding.repository?.deployApplicationId)
    || trim(declaredSurfaces[0]?.[1]?.deployApplicationId)
    || DEFAULT_DEVELOPER_APP_ID;
  const plan = {
    key: selected.key,
    domain,
    bindingSha256: selected.digest,
    environment,
    deploymentProfile,
    iamBaseUrl,
    tokenPath: binding.cluster?.tokenIssuer?.appAccessTokenPath ?? '/app/v3/api/iam/app_access_tokens',
    developer: {
      source: credential.source,
      type: credential.developerType,
      accountKind: credential.accountKind,
      ...(credential.developerProfilePath ? { profilePath: credential.developerProfilePath } : {}),
    },
    surfaces,
    outputDir: outputDir || defaultOutputDirectory(domain, selected.key, environment),
    dryRun: dryRun === true,
  };
  if (dryRun) return { ok: true, plan, written: [], requests: [] };
  let management;
  if (hasPrebuiltSession) {
    management = prebuiltSession;
  } else {
    if (!credential.username || !credential.password) {
      throw new Error(
        `OEM access-token refresh needs username/password developer credentials for ${domain}; `
        + 'authToken-only credentials cannot mint the management session.',
      );
    }
    management = await mintOemDeveloperManagementSession({
      iamBaseUrl,
      deployBaseUrl: trim(envBinding.deployBaseUrl),
      username: credential.username,
      password: credential.password,
      authToken: credential.authToken || '',
      developerAppId: resolvedDeveloperAppId,
      tenantId: trim(envBinding.tenantId),
      organizationId: trim(envBinding.organizationId),
      deviceId: `sdkwork-oem-access-token-refresh-${domain}-${process.pid}`,
      fetchImpl,
    });
  }
  const origin = resolveIamOrigin(iamBaseUrl);
  const tokenPath = plan.tokenPath.startsWith('/') ? plan.tokenPath : `/${plan.tokenPath}`;
  const url = `${origin}${tokenPath}`;
  const written = [];
  const requests = [];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const retryAfterMs = (response) => {
    const raw = response?.headers?.get?.('retry-after');
    if (!raw) return 0;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? Math.max(0, parsed - Date.now()) : 0;
  };
  async function requestAccessToken(surface, serialized) {
    // IAM throttles app-token minting per (tenant, user) over its rate-limit
    // window (default 10 requests / 60 seconds). A workspace sync can exceed one
    // window, so 429 retries wait for the window instead of exhausting a short
    // exponential budget.
    const maxAttempts = DEFAULT_TOKEN_REQUEST_MAX_ATTEMPTS + 2;
    for (let attempt = 1; ; attempt += 1) {
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
        : undefined;
      let response;
      try {
        response = await (fetchImpl ?? fetch)(url, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization: `Bearer ${management.authToken}`,
            'access-token': management.accessToken,
            ...bodyFingerprintHeaders(serialized),
          },
          body: serialized,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        if (attempt < maxAttempts) {
          await sleep(Math.min(DEFAULT_TOKEN_REQUEST_RETRY_MS * attempt, MAX_TOKEN_REQUEST_RETRY_MS));
          continue;
        }
        throw new Error(
          `OEM IAM appAccessTokens.create request for ${surface.surfaceId} is unreachable at ${url}: `
          + `${error instanceof Error ? error.message : String(error)}.`,
        );
      }
      const text = await response.text().catch(() => '');
      let parsed = {};
      if (text.trim()) {
        try { parsed = JSON.parse(text); } catch {
          throw new Error(`OEM IAM answered HTTP ${response.status} with a non-JSON body at ${url}.`);
        }
      }
      if (response.ok) return parsed;
      const retryable = response.status === 429 || response.status >= 500;
      if (response.status === 429 && attempt < maxAttempts) {
        const announced = retryAfterMs(response);
        await sleep(announced > 0 ? announced : 61_000);
        continue;
      }
      if (retryable && attempt < maxAttempts) {
        const announced = retryAfterMs(response);
        const backoff = Math.min(
          DEFAULT_TOKEN_REQUEST_RETRY_MS * (2 ** (attempt - 1)),
          MAX_TOKEN_REQUEST_RETRY_MS,
        );
        await sleep(Math.min(Math.max(announced, backoff), MAX_TOKEN_REQUEST_RETRY_MS));
        continue;
      }
      const detail = trim(parsed?.detail) || trim(parsed?.title) || trim(parsed?.message);
      throw new Error(
        `OEM IAM rejected appAccessTokens.create for ${surface.surfaceId} with HTTP ${response.status}`
        + `${detail ? `: ${detail}` : ''}.`,
      );
    }
  }
  for (const surface of surfaces) {
    // Name the installation by the deterministic IAM row id
    // (`tapp_<tenant>_<organization>_<deploy anchor>`). `appId` is the
    // deployment anchor and remains the sentinel the response echoes, but the
    // app-api client-context guard rejects an `appId` request body key.
    const installationId = `tapp_${trim(envBinding.tenantId)}_${trim(envBinding.organizationId) || '0'}_${surface.anchor}`;
    const body = {
      installationId,
      environment,
      ...(binding.tokens?.ownershipScope ? { ownershipScope: binding.tokens.ownershipScope } : {}),
    };
    const serialized = serializeRequestBody(body);
    const payload = await requestAccessToken(surface, serialized);
    const item = payload?.data?.item ?? payload?.data ?? payload?.item ?? payload;
    if (!item || typeof item !== 'object' || !trim(item.accessToken ?? item.access_token)) {
      throw new Error(`OEM IAM returned no signed accessToken for ${surface.surfaceId}.`);
    }
    const returnedAppId = trim(item.appId ?? item.app_id);
    if (returnedAppId && returnedAppId !== surface.anchor) {
      throw new Error(
        `OEM IAM returned an access token for appId ${returnedAppId}, expected surface anchor ${surface.anchor} (${surface.surfaceId}).`,
      );
    }
    const itemOut = {
      accessToken: trim(item.accessToken ?? item.access_token),
      ...(trim(item.authToken ?? item.auth_token) ? { authToken: trim(item.authToken ?? item.auth_token) } : {}),
      ...(trim(item.expiresAt ?? item.expires_at) ? { expiresAt: trim(item.expiresAt ?? item.expires_at) } : {}),
      ...(returnedAppId ? { appId: returnedAppId } : {}),
      ...(trim(item.installationId ?? item.installation_id) ? { installationId: trim(item.installationId ?? item.installation_id) } : {}),
      ...(trim(item.organizationId ?? item.organization_id) ? { organizationId: trim(item.organizationId ?? item.organization_id) } : {}),
      ...(trim(item.ownershipScope ?? item.ownership_scope) ? { ownershipScope: trim(item.ownershipScope ?? item.ownership_scope) } : {}),
      ...(trim(item.environment) ? { environment: trim(item.environment) } : {}),
      ...(trim(item.sessionId ?? item.session_id) ? { sessionId: trim(item.sessionId ?? item.session_id) } : {}),
    };
    const record = {
      schemaVersion: 1,
      kind: 'sdkwork.oem.access-token',
      oem: { key: selected.key, domain, bindingSha256: selected.digest },
      surfaceId: surface.surfaceId,
      runtimeTarget: surface.runtimeTarget,
      profileId: `${deploymentProfile}.${environment}`,
      environment,
      deploymentProfile,
      iamBaseUrl,
      tokenPath,
      token: itemOut,
    };
    const filePath = path.join(plan.outputDir, `${surface.surfaceId}.json`);
    atomicPrivateWrite(filePath, `${JSON.stringify(record, null, 2)}\n`);
    written.push(filePath);
    requests.push({ surfaceId: surface.surfaceId, url, appId: surface.anchor, tokenClass: 'signed-runtime' });
  }
  return { ok: true, plan, written, requests };
}

function printHelp() {
  console.log(`Usage: node tools/oem-access-token-refresh.mjs --root <repo> --oem-domain <domain> [options]

Regenerate signed runtime access tokens through the selected OEM domain's IAM API
(${'/app/v3/api/iam/app_access_tokens'}). The public committed token matrix is still
materialized locally by materialize-client-env.mjs and must name the OEM domain.

Options:
  --oem-domain <domain>       Required OEM domain (or SDKWORK_OEM_DOMAIN)
  --environment <name>        Lifecycle environment (default ${DEFAULT_ENVIRONMENT})
  --deployment-profile <p>    Developer/profile directory context (default cloud)
  --surface <id[,id]>         Surface id(s); default all anchored binding surfaces
  --developer-profile <stem>   Profile stem inside ~/.sdkwork/iam-bootstrap/<domain>/
  --username/--password       Explicit developer credential (or bootstrap env)
  --developer-app-id <anchor>  Anchor of the installation issuing the developer credential
  --output-dir <dir>          Domain-isolated private token directory
  --dry-run                   Validate binding/developer and print the plan without HTTP
  --json                      Print machine-readable result (token values are never printed)
`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { printHelp(); return; }
  const result = await refreshOemAccessTokens({
    rootDir: options.root,
    oemDomain: options.oemDomain,
    environment: options.environment,
    deploymentProfile: options.deploymentProfile,
    surfaceIds: options.surfaceIds,
    developerProfile: options.developerProfile,
    username: options.username,
    password: options.password,
    developerType: options.developerType,
    accountKind: options.accountKind,
    developerAppId: options.developerAppId,
    outputDir: options.outputDir,
    dryRun: options.dryRun,
  });
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(
    `OEM access tokens ${result.plan.dryRun ? 'plan' : 'refreshed'} for ${result.plan.domain} `
    + `(${result.plan.key}) via ${result.plan.iamBaseUrl}${result.plan.tokenPath}: `
    + `${result.plan.surfaces.length} surface(s)${result.written.length ? `, ${result.written.length} private file(s)` : ''}.`,
  );
  if (result.written.length > 0) {
    console.log(`Private token directory: ${result.plan.outputDir} (mode 0600; never committed).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
