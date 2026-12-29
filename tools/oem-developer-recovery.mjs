#!/usr/bin/env node

/**
 * Domain-isolated system-developer recovery for an SDKWork OEM deployment.
 *
 * Authority: `IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2, §6.2, §6.3 and
 * `APP_ACCESS_TOKEN_SPEC.md` §10.
 *
 * When the local domain developer profile is missing or its password is
 * rejected, the tool connects with passwordless SSH (`BatchMode=yes`) to the
 * selected OEM deployment host `ubuntu@api.<brand.primaryDomain>`, invokes the
 * deployment's server-local account command to ensure the canonical system
 * developer exists and rotate its password to a locally generated secret, then
 * verifies a real developer login through the deployment's IAM authority and
 * writes the resulting credential only to the 0600 domain-local profile.
 *
 * Secrets never enter argv, stdout, stderr, or a shared profile path.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createBootstrapCredentialClient, restrictCredentialFile } from './app-registration/bootstrap-credentials.mjs';
import {
  loadOemBinding,
  loadOemCatalog,
  normalizeOemDomain,
  resolveReleaseOem,
} from './oem-binding.mjs';
import {
  loadOemDeveloperProfile,
  requireSystemDeveloperIdentity,
  resolveDeveloperProfileDir,
  resolveOemDeveloperProfilePaths,
} from './lib/oem-developer-profile.mjs';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE_ROOT = path.resolve(TOOLS_DIR, '..', '..');
const GATEWAY_MODULE = 'sdkwork-api-cloud-gateway';

function trim(value) {
  return String(value ?? '').trim();
}

function generatePassword() {
  // 24 characters from a URL-safe alphabet across all character classes.
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+';
  const all = `${upper}${lower}${digits}${symbols}`;
  const bytes = randomBytes(48);
  const chars = [];
  chars.push(upper[bytes[0] % upper.length]);
  chars.push(lower[bytes[1] % lower.length]);
  chars.push(digits[bytes[2] % digits.length]);
  chars.push(symbols[bytes[3] % symbols.length]);
  for (let index = 4; chars.length < 24; index += 1) {
    chars.push(all[bytes[index % bytes.length] % all.length]);
  }
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = bytes[(index + 7) % bytes.length] % (index + 1);
    [chars[index], chars[swap]] = [chars[swap], chars[index]];
  }
  return chars.join('');
}

function resolveGatewayContext({ workspaceRoot, domain, env }) {
  const gatewayRoot = path.join(path.resolve(workspaceRoot), GATEWAY_MODULE);
  const catalog = loadOemCatalog(gatewayRoot);
  if (!catalog) {
    throw new Error(`gateway OEM catalog is missing under ${gatewayRoot}`);
  }
  const selected = resolveReleaseOem({ rootDir: gatewayRoot, domain, env });
  const binding = loadOemBinding(gatewayRoot, selected.key, { catalog });
  const environment = trim(env.SDKWORK_ENVIRONMENT) || 'production';
  const envBinding = binding.environments?.[environment];
  if (!envBinding?.iamBaseUrl) {
    throw new Error(`gateway OEM binding ${selected.key} has no ${environment}.iamBaseUrl`);
  }
  const anchor = trim(binding.repository?.deployApplicationId)
    || trim(binding.surfaces?.[GATEWAY_MODULE]?.deployApplicationId);
  if (!anchor) {
    throw new Error(`gateway OEM binding ${selected.key} has no deploy application anchor`);
  }
  return {
    gatewayRoot,
    key: selected.key,
    binding,
    anchor,
    environment,
    iamBaseUrl: trim(envBinding.iamBaseUrl),
    deployBaseUrl: trim(envBinding.deployBaseUrl) || trim(envBinding.iamBaseUrl),
    tenantId: trim(envBinding.tenantId) || '100001',
    organizationId: trim(envBinding.organizationId) || '0',
    primaryDomain: normalizeOemDomain(binding.brand.primaryDomain),
  };
}

async function verifyDeveloperLogin({ context, username, password, domain }) {
  const client = createBootstrapCredentialClient({
    iamBaseUrl: context.iamBaseUrl,
    deployBaseUrl: context.deployBaseUrl,
    username,
    password,
    appId: context.anchor,
    tenantId: context.tenantId,
    organizationId: context.organizationId,
    deviceId: `sdkwork-developer-recovery-${domain}`,
    timeoutMs: 12_000,
    maxAttempts: 2,
  });
  await client.mintDeployCredential();
  await client.mintManagementSession();
  return true;
}

function remoteRotateDeveloperPassword({
  domain,
  apiHost,
  newPassword,
  adminPassword = '',
  adminFallbackPassword = '',
}) {
  const script = `set -euo pipefail
IFS= read -r pw
IFS= read -r admin_candidate || true
IFS= read -r admin_fallback || true
# Prefer the deployment bundle's server-only iam-account adapter: it creates
# the canonical system developer with explicit roles through the IAM API, so
# it works even when the running gateway image predates the 'developer'
# account kind (the old binary accepts only admin/manager/operator/publisher).
BUNDLE=""
for candidate in /opt/deploy/sdkwork-api-cloud-gateway/bundle /opt/sdkwork/api-gateway/bundle; do
  if [ -x "$candidate/iam-account" ] && [ -r "$candidate/env/production.env" ]; then
    BUNDLE="$candidate"
    break
  fi
done
if [ -z "$BUNDLE" ]; then
  found="$(sudo -n find /opt -maxdepth 6 -type f -name iam-account -path '*/bundle/iam-account' 2>/dev/null | head -n 1 || true)"
  if [ -n "$found" ]; then
    BUNDLE="$(dirname "$found")"
  fi
fi
ADMIN_RESET=""
if [ -n "$BUNDLE" ]; then
  # Work on a temporary copy of the bundle's small ops surface so the live env
  # file is never rewritten with an operator password.
  T="$(mktemp -d)"
  trap 'rm -rf "$T"' EXIT
  cp -r "$BUNDLE/ops" "$T/ops"
  cp "$BUNDLE/iam-account" "$T/iam-account"
  mkdir -p "$T/env" "$T/oem"
  cp "$BUNDLE/env/production.env" "$T/env/production.env"
  cp "$BUNDLE/oem/production.env" "$T/oem/production.env"
  chmod -R go-rwx "$T"
  PW_FILE="$T/.actor-password"
  : > "$PW_FILE"
  chmod 600 "$PW_FILE"
  ensure_developer() {
    local actor_file="$PW_FILE"
    local roles
    # Prefer the canonical platform_developer role. Older deployments predate
    # that role and expose only the tenant administrative roles, so fall back to
    # that set there instead of failing the recovery.
    for roles in "platform_developer app_user" "platform_system_admin platform_super_admin app_user"; do
      role_args=()
      for role in $roles; do role_args+=(--role "$role"); done
      # register is idempotent: on an existing account its own login check may
      # fail because it never overwrites the password, so treat it as
      # best-effort and let reset-password prove the actor credential.
      printf '%s' "$pw" | sudo -n "$T/iam-account" register --actor admin --username developer \\
        --display-name "System Developer" --email developer@sdkwork.com \\
        "\${role_args[@]}" --actor-password-file "$actor_file" --password-stdin >/dev/null 2>&1 || true
      printf '%s' "$pw" | sudo -n "$T/iam-account" reset-password --actor admin --user developer \\
        --actor-password-file "$actor_file" --password-stdin >/dev/null 2>&1 || continue
      sudo -n "$T/iam-account" assign-role --actor admin --user developer \\
        "\${role_args[@]}" --actor-password-file "$actor_file" >/dev/null 2>&1 || continue
      return 0
    done
    return 1
  }
  live_admin="$(awk -F= '/^GATEWAY_IAM_SUPER_ADMIN_PASSWORD=/{print substr($0, index($0,"=")+1)}' "$BUNDLE/env/production.env" | tail -n1)"
  actor_ok=0
  if [ -n "$live_admin" ]; then
    printf '%s' "$live_admin" > "$PW_FILE"
    if ensure_developer; then actor_ok=1; fi
  fi
  if [ "$actor_ok" -ne 1 ] && [ -n "$admin_candidate" ]; then
    printf '%s' "$admin_candidate" > "$PW_FILE"
    if ensure_developer; then actor_ok=1; fi
  fi
  if [ "$actor_ok" -ne 1 ]; then
    # No working administrator credential: reset the canonical admin password
    # through the deployment's own account command, then use it once in the
    # adapter. The caller stores the new credential 0600 locally.
    [ -n "$admin_fallback" ] || { echo "no fallback administrator password was supplied" >&2; exit 3; }
    container="$(docker ps --format '{{.Names}}' | grep -E '^sdkwork-api-cloud-gateway.*gateway' | head -n 1 || true)"
    [ -n "$container" ] || { echo "no running sdkwork-api-cloud-gateway container" >&2; exit 3; }
    BIN=/opt/sdkwork/api-gateway/bin/sdkwork-api-cloud-gateway
    export SDKWORK_DEPLOY_ACCOUNT_PASSWORD="$admin_fallback"
    docker exec -e SDKWORK_DEPLOY_ACCOUNT_PASSWORD "$container" "$BIN" --account-set-password admin >/dev/null 2>&1 \\
      || docker exec -e SDKWORK_DEPLOY_ACCOUNT_PASSWORD "$container" "$BIN" --account-create admin >/dev/null
    printf '%s' "$admin_fallback" > "$PW_FILE"
    ensure_developer || { echo "deployment adapter rejected the reset administrator credential" >&2; exit 3; }
    ADMIN_RESET=1
  fi
else
  # Fallback for a deployment that ships only the gateway binary. Account kinds
  # are validated by that binary; a pre-'developer' image fails closed here.
  container="$(docker ps --format '{{.Names}}' | grep -E '^sdkwork-api-cloud-gateway.*gateway' | head -n 1 || true)"
  if [ -z "$container" ]; then
    echo "no running sdkwork-api-cloud-gateway container and no bundle iam-account adapter" >&2
    exit 3
  fi
  BIN=/opt/sdkwork/api-gateway/bin/sdkwork-api-cloud-gateway
  export SDKWORK_DEPLOY_ACCOUNT_PASSWORD="$pw"
  docker exec -e SDKWORK_DEPLOY_ACCOUNT_PASSWORD "$container" "$BIN" --account-create developer >/dev/null
  docker exec -e SDKWORK_DEPLOY_ACCOUNT_PASSWORD "$container" "$BIN" --account-set-password developer >/dev/null
fi
echo RECOVERED
[ -z "$ADMIN_RESET" ] || echo ADMIN_PASSWORD_RESET
`;
  const encoded = Buffer.from(script, 'utf8').toString('base64');
  const remoteCommand = `f=$(mktemp); echo ${encoded} | base64 -d > "$f"; trap 'rm -f "$f"' EXIT; bash "$f"`;
  const result = spawnSync(
    'ssh',
    [
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=15',
      '-o', 'StrictHostKeyChecking=accept-new',
      `ubuntu@${apiHost}`,
      remoteCommand,
    ],
    {
      input: `${newPassword}\n${adminPassword}\n${adminFallbackPassword}\n`,
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
    },
  );
  if (result.error) {
    throw new Error(`SSH recovery for ${domain} (${apiHost}) failed: ${result.error.message}`);
  }
  if (result.status !== 0 || !trim(result.stdout).includes('RECOVERED')) {
    const detail = trim(result.stderr || result.stdout).slice(0, 400);
    throw new Error(
      `SSH recovery for ${domain} (${apiHost}) failed with exit ${result.status}`
      + `${detail ? `: ${detail}` : ''}`,
    );
  }
  return { adminReset: trim(result.stdout).includes('ADMIN_PASSWORD_RESET') };
}

function writeDeveloperProfile(filePath, record, profileDir) {
  mkdirSync(profileDir, { recursive: true });
  const temporary = `${filePath}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  restrictCredentialFile(temporary);
  renameSync(temporary, filePath);
  if (process.platform !== 'win32') {
    restrictCredentialFile(filePath);
  }
}

const ADMIN_RECOVERY_PROFILE_FILE = 'admin.json';

function readStoredAdminRecoveryPassword(profileDir) {
  const filePath = path.join(profileDir, ADMIN_RECOVERY_PROFILE_FILE);
  if (!existsSync(filePath)) return '';
  try {
    const value = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
    if (trim(value?.username) !== 'admin') return '';
    return trim(value?.password);
  } catch {
    return '';
  }
}

function writeAdminRecoveryProfile(profileDir, password, { domain, environment, deploymentProfile }) {
  const filePath = path.join(profileDir, ADMIN_RECOVERY_PROFILE_FILE);
  writeDeveloperProfile(filePath, {
    kind: 'sdkwork.oem.admin-recovery',
    domain,
    environment,
    deploymentProfile,
    username: 'admin',
    email: 'admin@sdkwork.com',
    password,
    note: 'Restricted local recovery credential for the canonical platform administrator; '
      + 'never commit, package, or expose it.',
  }, profileDir);
  return filePath;
}

export function parseArgs(argv) {
  const options = {
    workspace: DEFAULT_WORKSPACE_ROOT,
    oemDomain: '',
    environment: 'production',
    deploymentProfile: 'cloud',
    profileName: '',
    apiHost: '',
    checkOnly: false,
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') continue;
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--check') { options.checkOnly = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    const value = trim(argv[index + 1]);
    if (!value) throw new Error(`${arg} requires a value.`);
    if (arg === '--workspace') { options.workspace = path.resolve(value); index += 1; continue; }
    if (arg === '--oem-domain') { options.oemDomain = normalizeOemDomain(value); index += 1; continue; }
    if (arg === '--environment') { options.environment = value.toLowerCase(); index += 1; continue; }
    if (arg === '--deployment-profile') { options.deploymentProfile = value.toLowerCase(); index += 1; continue; }
    if (arg === '--profile') { options.profileName = value; index += 1; continue; }
    if (arg === '--ssh-host') { options.apiHost = value; index += 1; continue; }
    throw new Error(`Unsupported option: ${arg}`);
  }
  if (options.help) {
    return options;
  }
  if (!options.oemDomain) {
    options.oemDomain = normalizeOemDomain(process.env.SDKWORK_OEM_DOMAIN || '');
  }
  if (!options.oemDomain) {
    throw new Error('an explicit OEM domain is required: pass --oem-domain <domain> or set SDKWORK_OEM_DOMAIN.');
  }
  return options;
}

export async function recoverOemDeveloperProfile(options = {}, deps = {}) {
  const workspaceRoot = path.resolve(options.workspace ?? DEFAULT_WORKSPACE_ROOT);
  const domain = normalizeOemDomain(options.oemDomain);
  const environment = trim(options.environment) || 'production';
  const deploymentProfile = trim(options.deploymentProfile) || 'cloud';
  const env = {
    ...(deps.env ?? process.env),
    SDKWORK_OEM_DOMAIN: domain,
    SDKWORK_ENVIRONMENT: environment,
  };
  const context = resolveGatewayContext({ workspaceRoot, domain, env });
  const profileDir = path.join(resolveDeveloperProfileDir(env), domain);
  const profilePaths = resolveOemDeveloperProfilePaths({
    domain,
    env,
    environment,
    deploymentProfile,
    profileName: trim(options.profileName),
  });
  const targetPath = profilePaths[0];
  const apiHost = trim(options.apiHost) || `api.${context.primaryDomain}`;
  const existing = loadOemDeveloperProfile({
    domain,
    env,
    environment,
    deploymentProfile,
    profileName: trim(options.profileName),
  });
  if (existing) {
    try {
      requireSystemDeveloperIdentity({
        username: existing.username,
        developerType: existing.developerType,
        accountKind: existing.accountKind,
        source: existing.path,
      });
      await verifyDeveloperLogin({
        context,
        username: existing.username,
        password: existing.password,
        domain,
      });
      return {
        ok: true,
        action: 'verified',
        domain,
        profilePath: existing.path,
        developer: existing.username,
      };
    } catch (error) {
      if (options.checkOnly) {
        throw new Error(
          `existing developer profile ${existing.path} failed verification: `
          + `${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  } else if (options.checkOnly) {
    throw new Error(`no domain developer profile exists for ${domain} under ${profileDir}`);
  }
  const ssh = deps.ssh ?? remoteRotateDeveloperPassword;
  const password = generatePassword();
  const adminCandidate = readStoredAdminRecoveryPassword(profileDir);
  const adminFallback = generatePassword();
  const recovery = await ssh({
    domain,
    apiHost,
    newPassword: password,
    adminPassword: adminCandidate,
    adminFallbackPassword: adminFallback,
  });
  try {
    await verifyDeveloperLogin({ context, username: 'developer', password, domain });
  } catch (error) {
    throw new Error(
      `recovered deployment accepted the password reset at ${apiHost}, but the local IAM login `
      + `verification failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const record = {
    username: 'developer',
    email: 'developer@sdkwork.com',
    password,
    accountKind: 'developer',
    developerType: 'system',
  };
  writeDeveloperProfile(targetPath, record, profileDir);
  let adminProfilePath = '';
  if (recovery && typeof recovery === 'object' && recovery.adminReset) {
    adminProfilePath = writeAdminRecoveryProfile(profileDir, adminFallback, {
      domain,
      environment,
      deploymentProfile,
    });
  }
  return {
    ok: true,
    action: 'recovered',
    domain,
    profilePath: targetPath,
    developer: 'developer',
    sshHost: apiHost,
    ...(adminProfilePath ? { adminProfilePath, adminPasswordReset: true } : {}),
  };
}

function printHelp() {
  console.log(`Usage: node tools/oem-developer-recovery.mjs --oem-domain <domain> [options]

Verifies the domain-isolated system developer profile; when missing or rejected,
uses passwordless SSH to ubuntu@api.<primaryDomain> to create/repair the system
developer account and rotate its password, then writes the 0600 profile.
When neither the deployment's configured administrator password nor the stored
0600 admin.json recovery credential is accepted, it resets the canonical admin
password through the deployment's own account command and stores that new
credential only in the domain-local admin.json (0600), never on stdout.

Options:
  --workspace <dir>            Workspace root (default: parent of sdkwork-specs)
  --oem-domain <domain>        Required OEM domain (or SDKWORK_OEM_DOMAIN)
  --environment <name>         Lifecycle (default production)
  --deployment-profile <p>     Profile context (default cloud)
  --profile <stem>             Profile file stem (default <environment>)
  --ssh-host <host>            Override api.<domain> SSH target
  --check                      Verify only; fail when recovery would be needed
  --json                       Machine-readable safe result
`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  const result = await recoverOemDeveloperProfile(options);
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(
    `OEM developer ${result.action} for ${result.domain}: ${result.developer} `
    + `(${result.profilePath}).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
