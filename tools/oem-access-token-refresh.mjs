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
 * requires that domain's local operator credential, logs into the binding's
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
import { loadOemOperatorProfile, requireOemOperatorProfile } from './lib/oem-operator-profile.mjs';

const DEFAULT_ENVIRONMENT = 'production';
const DEFAULT_OPERATOR_APP_ID = 'sdkwork-iam';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 2;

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
    operatorProfile: '',
    username: '',
    password: '',
    operatorAppId: '',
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
      '--operator-profile', '--username', '--password', '--operator-app-id', '--output-dir',
    ].includes(token)) {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error(`${token} requires a value.`);
      const key = token === '--oem-domain' ? 'oemDomain'
        : token === '--deployment-profile' ? 'deploymentProfile'
          : token === '--operator-profile' ? 'operatorProfile'
            : token === '--operator-app-id' ? 'operatorAppId'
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

function resolveOperatorCredential(options, env) {
  const explicitUsername = trim(options.username);
  const explicitPassword = trim(options.password);
  if (explicitUsername && explicitPassword) {
    return {
      username: explicitUsername,
      password: explicitPassword,
      authToken: trim(env.SDKWORK_IAM_BOOTSTRAP_OPERATOR_AUTH_TOKEN)
        || trim(env.SDKWORK_IAM_BOOTSTRAP_AUTH_TOKEN),
      source: 'explicit-options',
    };
  }
  const profileOptions = {
    domain: options.oemDomain,
    env,
    environment: options.environment,
    deploymentProfile: options.deploymentProfile,
    profileId: `${options.deploymentProfile}.${options.environment}`,
    profileName: options.operatorProfile,
  };
  // A domain-local operator profile wins over ambient bootstrap env vars: a
  // process-wide env credential must not override the selected OEM's own
  // operator directory. The env fallback remains for CI one-shot use only when
  // no domain profile exists.
  const loaded = loadOemOperatorProfile(profileOptions);
  if (loaded) {
    return {
      username: loaded.username,
      password: loaded.password,
      authToken: loaded.authToken
        || trim(env.SDKWORK_IAM_BOOTSTRAP_OPERATOR_AUTH_TOKEN)
        || trim(env.SDKWORK_IAM_BOOTSTRAP_AUTH_TOKEN),
      source: loaded.path,
      operatorProfilePath: loaded.path,
    };
  }
  const username = trim(env.SDKWORK_IAM_BOOTSTRAP_OPERATOR_USERNAME)
    || trim(env.SDKWORK_IAM_BOOTSTRAP_USERNAME);
  const password = trim(env.SDKWORK_IAM_BOOTSTRAP_OPERATOR_PASSWORD)
    || trim(env.SDKWORK_IAM_BOOTSTRAP_PASSWORD);
  const authToken = trim(env.SDKWORK_IAM_BOOTSTRAP_OPERATOR_AUTH_TOKEN)
    || trim(env.SDKWORK_IAM_BOOTSTRAP_AUTH_TOKEN);
  if (username && password) {
    return { username, password, authToken, source: 'explicit-env' };
  }
  const missing = requireOemOperatorProfile(profileOptions);
  return {
    username: missing.username,
    password: missing.password,
    authToken: missing.authToken || authToken,
    source: missing.path,
    operatorProfilePath: missing.path,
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

export async function refreshOemAccessTokens({
  rootDir = process.cwd(),
  oemDomain = '',
  environment = DEFAULT_ENVIRONMENT,
  deploymentProfile = 'cloud',
  surfaceIds = [],
  operatorProfile = '',
  username = '',
  password = '',
  operatorAppId = '',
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
  const credential = resolveOperatorCredential(
    {
      oemDomain: domain,
      environment,
      deploymentProfile,
      operatorProfile,
      username,
      password,
    },
    env,
  );
  const resolvedOperatorAppId = trim(operatorAppId)
    || trim(env.SDKWORK_IAM_BOOTSTRAP_APP_ID)
    || DEFAULT_OPERATOR_APP_ID;
  const plan = {
    key: selected.key,
    domain,
    bindingSha256: selected.digest,
    environment,
    deploymentProfile,
    iamBaseUrl,
    tokenPath: binding.cluster?.tokenIssuer?.appAccessTokenPath ?? '/app/v3/api/iam/app_access_tokens',
    operator: { source: credential.source, ...(credential.operatorProfilePath ? { profilePath: credential.operatorProfilePath } : {}) },
    surfaces,
    outputDir: outputDir || defaultOutputDirectory(domain, selected.key, environment),
    dryRun: dryRun === true,
  };
  if (dryRun) return { ok: true, plan, written: [], requests: [] };
  if (!credential.username || !credential.password) {
    throw new Error(
      `OEM access-token refresh needs username/password operator credentials for ${domain}; `
      + 'authToken-only credentials cannot mint the management session.',
    );
  }

  const client = createBootstrapCredentialClient({
    iamBaseUrl,
    deployBaseUrl: trim(envBinding.deployBaseUrl),
    username: credential.username,
    password: credential.password,
    authToken: credential.authToken || '',
    appId: resolvedOperatorAppId,
    tenantId: trim(envBinding.tenantId),
    organizationId: trim(envBinding.organizationId),
    deviceId: `sdkwork-oem-access-token-refresh-${domain}`,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
  }, ...(fetchImpl ? [{ fetchImpl }] : []));
  const management = await client.mintManagementSession();
  const origin = resolveIamOrigin(iamBaseUrl);
  const tokenPath = plan.tokenPath.startsWith('/') ? plan.tokenPath : `/${plan.tokenPath}`;
  const url = `${origin}${tokenPath}`;
  const written = [];
  const requests = [];
  for (const surface of surfaces) {
    const body = {
      appId: surface.anchor,
      environment,
      ...(binding.tokens?.ownershipScope ? { ownershipScope: binding.tokens.ownershipScope } : {}),
    };
    const serialized = serializeRequestBody(body);
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
      : undefined;
    const payload = await (fetchImpl ?? fetch)(url, {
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
    }).then(async (response) => {
      const text = await response.text().catch(() => '');
      let parsed = {};
      if (text.trim()) {
        try { parsed = JSON.parse(text); } catch {
          throw new Error(`OEM IAM answered HTTP ${response.status} with a non-JSON body at ${url}.`);
        }
      }
      if (!response.ok) {
        const detail = trim(parsed?.detail) || trim(parsed?.title) || trim(parsed?.message);
        throw new Error(
          `OEM IAM rejected appAccessTokens.create for ${surface.surfaceId} with HTTP ${response.status}`
          + `${detail ? `: ${detail}` : ''}.`,
        );
      }
      return parsed;
    });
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
  --deployment-profile <p>    Operator/profile directory context (default cloud)
  --surface <id[,id]>         Surface id(s); default all anchored binding surfaces
  --operator-profile <stem>   Profile stem inside ~/.sdkwork/iam-bootstrap/<domain>/
  --username/--password       Explicit operator credential (or bootstrap env)
  --operator-app-id <anchor>  Anchor of the installation issuing the operator credential
  --output-dir <dir>          Domain-isolated private token directory
  --dry-run                   Validate binding/operator and print the plan without HTTP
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
    operatorProfile: options.operatorProfile,
    username: options.username,
    password: options.password,
    operatorAppId: options.operatorAppId,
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
