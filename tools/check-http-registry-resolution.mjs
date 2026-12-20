#!/usr/bin/env node
// Enforce the database-backed HTTP service registry migration ratchet.
//
// DISCOVERY_SPEC.md section 12.1 / APP_SDK_INTEGRATION_SPEC.md section 5.2:
// backend Rust modules that construct a generated HTTP SDK must resolve the
// base URL through `sdkwork_utils_rust::service_base_url` (registry-first), not
// from an ad-hoc environment read. Existing call sites are baselined while they
// migrate; any NEW file is a hard failure so the pattern cannot spread.
//
// Usage:
//   node sdkwork-specs/tools/check-http-registry-resolution.mjs --workspace <sdkwork-space-root>

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

const workspaceRoot = path.resolve(option('--workspace') ?? '.');
if (!existsSync(workspaceRoot)) {
  console.error(`workspace not found: ${workspaceRoot}`);
  process.exit(2);
}

// Legacy call sites that still construct an SDK from a configured base URL.
// The migration is complete: every detected production site resolves through
// the registry. Keep this set empty; a new entry needs an owner, a date, and a
// removal plan in the same change.
const BASELINED = new Set([]);

// APP_SDK_INTEGRATION_SPEC.md §5.2.2: the obligation attaches to the CALL, not to
// the transport a generator happened to produce. A raw `reqwest` client that
// dials an SDKWork surface is exactly as in-scope as a generated SDK client.
const CONSTRUCTOR =
  /(?:SdkworkConfig::new\(|new_with_base_url\(|reqwest::Client::new\(|Client::builder\(\))/u;

// §5.2.2 ownership test: paths owned by another SDKWork surface. Matched against
// the source text, so a path constant, a format! template, and a path embedded
// inside a longer format string all count.
const SDKWORK_SURFACE_PATH =
  /\/(?:app|backend|internal|open)\/v3\/api\/|\/app\/v3\/api|\/backend\/v3\/api\/|\/internal\/v3\/api\//u;

const REGISTRY_MARKERS = [
  'service_base_url',
  'registry_base_url_or',
  'registry_http_target',
  'install_resolver_from_env',
  'HttpServiceRegistry',
  'cloudrouter_base_url',
];

const SKIP_SEGMENTS = new Set([
  'target',
  'target-win',
  'node_modules',
  '.git',
  'dist',
  'generated',
  'sdks',
  'tests',
  'test',
  'benches',
]);

function walk(directory, files = []) {
  let entries;
  try {
    entries = readdirSync(directory);
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (SKIP_SEGMENTS.has(entry)) continue;
    const full = path.join(directory, entry);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      walk(full, files);
    } else if (stat.isFile() && entry.endsWith('.rs')) {
      files.push(full);
    }
  }
  return files;
}

function relative(file) {
  return path.relative(workspaceRoot, file).split(path.sep).join('/');
}

// §5.2.2: does this module dial a path owned by another SDKWork surface?
//
// Ownership is decided by the path, not the crate name. A vendor API, a
// provider webhook, or a partner callback is out of scope; an `/app|backend|
// internal|open/v3/api/` path is in scope wherever it appears.
function isSdkworkSurfaceCallSite(content) {
  // Doc comments and line comments mention paths without calling them
  // (`/// (POST /backend/v3/api/usage/ingest)`). Strip them before matching so a
  // comment can never manufacture a violation.
  const code = content
    .split(/\r?\n/u)
    .filter((line) => {
      const trimmed = line.trimStart();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*');
    })
    .join('\n');
  if (!SDKWORK_SURFACE_PATH.test(code)) return false;
  // A module that only REGISTERS these routes is serving the surface, not
  // calling it. `.route(` spans lines, so match it with a DOTALL pattern.
  const withoutRoutes = code
    .replace(/\.route\s*\((?:[^()]|\([^()]*\))*\)/gsu, '')
    .replace(/^\s*"[^"]*"\s*,?\s*$/gmu, '');
  if (!SDKWORK_SURFACE_PATH.test(withoutRoutes)) return false;
  // §5.2.2: a webhook/callback/partner endpoint is a destination value, not a
  // base URL this process resolves. A module whose only client is a webhook
  // sender is out of scope.
  const isWebhookOnly =
    /webhook|callback/iu.test(code) &&
    !/base_url|_URL_ENV|BASE_URL_ENV/u.test(code);
  if (isWebhookOnly) return false;
  // An outbound call names a method (or builds a URL) that reaches a handler.
  return /\.(?:post|get|put|patch|delete|send|request)\s*\(|Client::builder\(\)|reqwest::Client::new\(\)|format!\s*\(/iu.test(
    withoutRoutes,
  );
}

const cratesRoot = path.join(workspaceRoot, 'crates');
const files = [];
if (existsSync(cratesRoot)) {
  walk(cratesRoot, files);
} else {
  // Workspace root: scan each sibling repository's crates/ tree only. Walking
  // the whole workspace would descend into app node_modules and build caches.
  for (const entry of readdirSync(workspaceRoot)) {
    if (!entry.startsWith('sdkwork-')) continue;
    if (entry === 'sdkwork-specs' || entry === 'sdkwork-sdk-generator') continue;
    const childCrates = path.join(workspaceRoot, entry, 'crates');
    if (existsSync(childCrates)) walk(childCrates, files);
  }
}

const violations = [];
const baselined = [];
const registryCandidates = [];

for (const file of files) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (!CONSTRUCTOR.test(content)) continue;
  // Explicit, reviewable exemption for a test-only loopback stub or a
  // generated-test double. The marker must appear in the file; it is not a
  // baseline entry and carries no production authority.
  if (content.includes('registry:allow')) continue;
  const name = relative(file);
  if (REGISTRY_MARKERS.some((marker) => content.includes(marker))) {
    registryCandidates.push({ name, content });
    continue;
  }
  // §5.2.2 scope: a client that never touches an SDKWork surface path is a
  // third-party/vendor hop and carries no registry obligation. Distinguishing
  // the two here is what keeps the check credible: flagging every configured
  // vendor URL would train readers to baseline the whole rule away.
  if (!isSdkworkSurfaceCallSite(content)) continue;
  if (BASELINED.has(name)) {
    baselined.push(name);
  } else {
    violations.push(name);
  }
}

// APP_SDK_INTEGRATION_SPEC.md §5.2.1: a registry-resolved hop that acts on
// behalf of an end user MUST carry that caller's dual tokens. A bypass is only
// acceptable with one of the two reviewable in-file markers:
//   - a caller-identity carrier / setter (`CallerCredentials`,
//     `set_auth_token`, `set_access_token`, `missing_caller_identity`), or
//   - `identity:service <justification>` for a genuinely background/worker or
//     bootstrap-only path that is allowed an explicitly declared service
//     identity (never a borrowed end-user token).
const CALLER_IDENTITY_MARKERS = [
  'CallerCredentials',
  'caller_credentials',
  'missing_caller_identity',
  'set_auth_token',
  'set_access_token',
];
const SERVICE_IDENTITY_MARKER = 'identity:service';

// A direct process-credential read inside a registry-resolved call site is the
// substitution §5.2.1 forbids on a user-scoped path. Indirect reads (a const
// name passed to `env::var`) still need review; this heuristic catches the
// explicit form the known debt uses.
const PROCESS_TOKEN_ENV =
  /env::var\(\s*"[A-Z0-9_]*(?:ACCESS|AUTH)_TOKEN[A-Z0-9_]*"\s*\)/u;
// Indirect read through a `const ..._ACCESS_TOKEN_ENV` name (the same
// substitution with one more indirection).
const PROCESS_TOKEN_CONST = /const [A-Z0-9_]*ACCESS_TOKEN[A-Z0-9_]*_ENV\s*:/u;
// A generated client's `set_api_key` renders `X-Api-Key`. On a machine surface
// that is only legal with a declared `identity:service` (the service-identity
// pair is rendered instead); on a user-scoped surface it is the forbidden
// process-credential substitution. Either way the file must say which it is.
const PROCESS_API_KEY_SUBSTITUTION = /set_api_key\s*\(/u;
// An actual target-resolution call (not merely a mention of the module or an
// installation of the resolver). This is what makes a file a registry call
// site, so a raw HTTP client is audited exactly like a generated SDK caller.
const REGISTRY_CALL =
  /(?:registry_base_url_or|registry_base_url|registry_http_target)\s*\(/u;

// Known §5.2.1 debt, reviewed 2026-11-18. Each entry names the destination
// surface and what the migration must do; the entry is removed in the change
// that fixes the site. Never add an entry without a date and a removal plan.
const IDENTITY_BASELINE = new Map([
  // Reviewed 2026-11-27. These three hops are now registry-resolved (§5.2.2) but
  // still authenticate with a deployment-wide process token for a user-scoped
  // operation. Fixing them requires threading the caller pair through the port
  // contracts (MailDriveAttachmentPort, CommerceHttpBackend, the order account
  // adapter) and their composition roots — a cross-repo identity redesign, not a
  // mechanical edit. Tracked so the gap is visible instead of passing silently.
  [
    'sdkwork-mail/crates/sdkwork-mail-service-host/src/drive_attachment_http_adapter.rs',
    {
      destination: 'sdkwork-drive app-api',
      action:
        'add the caller dual tokens to MailDriveAttachmentPort::validate_attachments and thread CallerCredentials; remove SDKWORK_AUTH_TOKEN / SDKWORK_ACCESS_TOKEN reads',
    },
  ],
  [
    'sdkwork-order/crates/sdkwork-order-integration-account/src/http_adapter.rs',
    {
      destination: 'sdkwork-account backend-api',
      action:
        'carry the requesting user pair into the account ledger adapter; remove the SDKWORK_ACCESS_TOKEN process read and the *_ALLOW_INSECURE escape',
    },
  ],
  [
    'sdkwork-community/crates/sdkwork-community-service/src/integration/commerce_http.rs',
    {
      destination: 'sdkwork-membership / sdkwork-order backend-api',
      action:
        'replace the *_BACKEND_ACCESS_TOKEN deployment credentials with the caller pair from the community request context',
    },
  ],
]);

// Every file that resolves a target through the registry owes an identity
// decision, including raw HTTP clients that never construct a generated SDK.
// The CONSTRUCTOR filter above only governs which files must resolve through the
// registry; it must not hide a caller/service-identity gap.
const registryResolved = [];
for (const file of files) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (content.includes('registry:allow')) continue;
  if (!REGISTRY_CALL.test(content)) continue;
  registryResolved.push({ name: relative(file), content });
}

// APP_SDK_INTEGRATION_SPEC.md section 5.2.3: an HTTP-only SDK consumer must
// resolve through the registry in every profile. A file that derives
// `ServiceMode::Embedded` from `is_standalone_profile(...)` and constructs an
// HTTP SDK is the exact regression that emptied the standalone media provider
// registry. A real in-process dispatcher does not need this profile shortcut
// (it checks the installed port first), so this narrow pattern stays credible.
const profileShortcutViolations = [];
for (const file of files) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (content.includes('registry:allow')) continue;
  if (
    CONSTRUCTOR.test(content) &&
    /is_standalone_profile\s*\(/u.test(content) &&
    content.includes('ServiceMode::Embedded')
  ) {
    profileShortcutViolations.push(relative(file));
  }
}

const identityViolations = [];
const identityBaselined = [];
for (const { name, content } of registryResolved) {
  if (content.includes(SERVICE_IDENTITY_MARKER)) continue;
  const carriesIdentity = CALLER_IDENTITY_MARKERS.some((marker) =>
    content.includes(marker),
  );
  const substitutesProcessToken =
    PROCESS_TOKEN_ENV.test(content) || PROCESS_TOKEN_CONST.test(content);
  const appliesApiKey = PROCESS_API_KEY_SUBSTITUTION.test(content);
  // A declared service identity may render its own pair; only a file that
  // neither carries a caller identity nor declares `identity:service` while
  // applying `X-Api-Key` is a substitution.
  if (carriesIdentity && !substitutesProcessToken && (!appliesApiKey || content.includes(SERVICE_IDENTITY_MARKER))) {
    continue;
  }
  if (IDENTITY_BASELINE.has(name)) {
    identityBaselined.push(name);
    continue;
  }
  identityViolations.push({
    name,
    reason: substitutesProcessToken
      ? 'reads a process ACCESS/AUTH token env for a registry-resolved call'
      : appliesApiKey
        ? 'applies X-Api-Key to a registry-resolved call without declaring identity:service'
        : 'applies no caller identity to a registry-resolved call',
  });
}

// A baseline entry is temporary debt, not a permanent exemption. A stale entry
// hides a future regression (the site would silently pass again) and misreports
// the migration status, so the gate fails until the entry is removed in the
// change that resolves it.
const staleIdentityBaseline = [];
for (const name of IDENTITY_BASELINE.keys()) {
  const full = path.join(workspaceRoot, name);
  if (!existsSync(full)) {
    staleIdentityBaseline.push(`${name} (file no longer exists)`);
    continue;
  }
  const content = readFileSync(full, 'utf8');
  if (
    content.includes(SERVICE_IDENTITY_MARKER) ||
    CALLER_IDENTITY_MARKERS.some((marker) => content.includes(marker))
  ) {
    staleIdentityBaseline.push(`${name} (declares identity; remove the baseline entry)`);
  }
}
const staleRegistryBaseline = [];
for (const name of BASELINED) {
  const full = path.join(workspaceRoot, name);
  if (!existsSync(full)) {
    staleRegistryBaseline.push(`${name} (file no longer exists)`);
    continue;
  }
  const content = readFileSync(full, 'utf8');
  if (REGISTRY_MARKERS.some((marker) => content.includes(marker))) {
    staleRegistryBaseline.push(`${name} (now resolves through the registry; remove the baseline entry)`);
  }
}

const infra = [
  ['sdkwork-utils/packages/sdkwork-utils-rust/src/service_base_url.rs', 'pub trait HttpServiceRegistry'],
  ['sdkwork-utils/packages/sdkwork-utils-rust/src/caller_identity.rs', 'pub struct CallerCredentials'],
  ['sdkwork-discovery/crates/sdkwork-discovery-client/src/registry.rs', 'uk_discovery_service_instance_identity'],
  ['sdkwork-discovery/crates/sdkwork-discovery-client/src/selection.rs', 'pub enum LoadBalanceStrategy'],
  ['sdkwork-discovery/crates/sdkwork-discovery-client/src/resolver.rs', 'select_target_with'],
  ['sdkwork-specs/DISCOVERY_SPEC.md', '### 12.1 Database-Backed HTTP Service Registry For Backend SDKs'],
  ['sdkwork-specs/APP_SDK_INTEGRATION_SPEC.md', '### 5.2.1 Caller-Identity Propagation Through Backend SDK Calls'],
  ['sdkwork-specs/APP_SDK_INTEGRATION_SPEC.md', '### 5.4 Backend SDK Call Framework'],
];
const missingInfra = infra.filter(([file, marker]) => {
  const full = path.join(workspaceRoot, file);
  return !existsSync(full) || !readFileSync(full, 'utf8').includes(marker);
});

// Standalone service hosts must install the resolver themselves; embedded
// consumers inherit the composition root's installation.
const standaloneHosts = [
  'sdkwork-webserver/crates/sdkwork-api-webserver-standalone-gateway/src/main.rs',
  'sdkwork-webserver/crates/sdkwork-webserver-agent/src/main.rs',
];
const missingStandaloneBootstrap = standaloneHosts.filter((file) => {
  const full = path.join(workspaceRoot, file);
  return existsSync(full) && !readFileSync(full, 'utf8').includes('install_resolver_from_env');
});
if (missingStandaloneBootstrap.length > 0) {
  console.error('Standalone service hosts must install the HTTP service registry resolver:');
  for (const file of missingStandaloneBootstrap) {
    console.error(`  - ${file} is missing install_resolver_from_env`);
  }
  process.exit(1);
}

// The gateway must register its instance/port before it serves traffic, and
// deregister on graceful shutdown.
const gatewayMain = path.join(
  workspaceRoot,
  'sdkwork-api-cloud-gateway/crates/sdkwork-api-cloud-gateway/src/listener_main.rs',
);
if (existsSync(gatewayMain)) {
  const content = readFileSync(gatewayMain, 'utf8');
  const start = content.indexOf('ServiceRegistryRuntime::start');
  const serve = content.indexOf('axum::serve');
  const problems = [];
  if (start < 0) problems.push('missing ServiceRegistryRuntime::start');
  if (serve >= 0 && start > serve) problems.push('registration must run before axum::serve');
  if (!content.includes('service_registry.shutdown')) problems.push('missing graceful deregistration');
  if (problems.length > 0) {
    console.error('Gateway startup registration contract is broken:');
    for (const problem of problems) console.error(`  - listener_main.rs: ${problem}`);
    process.exit(1);
  }
}

if (missingInfra.length > 0) {
  console.error('HTTP service registry infrastructure is missing:');
  for (const [file, marker] of missingInfra) {
    console.error(`  - ${file} must contain: ${marker}`);
  }
  process.exit(1);
}

if (staleIdentityBaseline.length > 0 || staleRegistryBaseline.length > 0) {
  console.error('Stale baseline entries hide regressions; remove them in the change that resolved the site:');
  for (const entry of staleIdentityBaseline) console.error(`  - identity baseline: ${entry}`);
  for (const entry of staleRegistryBaseline) console.error(`  - registry baseline: ${entry}`);
  process.exit(1);
}

if (baselined.length > 0) {
  console.warn(
    `[warn] ${baselined.length} legacy HTTP SDK construction site(s) still bypass the registry; migrate them and remove the baseline entry:`,
  );
  for (const name of baselined) console.warn(`  - ${name}`);
}

if (profileShortcutViolations.length > 0) {
  console.error(
    `[error] ${profileShortcutViolations.length} HTTP SDK call site(s) derive EmbeddedInProcess from the standalone profile and bypass the HTTP service registry (APP_SDK_INTEGRATION_SPEC.md section 5.2.3):`,
  );
  for (const name of profileShortcutViolations) console.error(`  - ${name}`);
  console.error(
    'Use ServiceMode::Split for an HTTP-only SDK consumer and let the shared service_base_url resolver select a healthy registry target (with an explicit/authored fallback tier). Do not short-circuit on is_standalone_profile.',
  );
  process.exit(1);
}

if (violations.length > 0) {
  console.error(
    `[error] ${violations.length} new HTTP SDK construction site(s) bypass the database registry (DISCOVERY_SPEC.md section 12.1):`,
  );
  for (const name of violations) console.error(`  - ${name}`);
  console.error(
    'Resolve the base URL through sdkwork_utils_rust::service_base_url (registry_base_url_or / resolve) or install the resolver with sdkwork_discovery_client::install_resolver_from_env.',
  );
  process.exit(1);
}

if (identityViolations.length > 0) {
  console.error(
    `[error] ${identityViolations.length} registry-resolved SDK call site(s) do not carry caller identity (APP_SDK_INTEGRATION_SPEC.md section 5.2.1):`,
  );
  for (const violation of identityViolations) {
    console.error(`  - ${violation.name}: ${violation.reason}`);
  }
  console.error(
    'Thread the caller dual tokens through sdkwork_utils_rust::caller_identity::CallerCredentials (Authorization bearer + Access-Token) instead of process credentials, or annotate a genuinely background/bootstrap-only path with `identity:service <justification>`.',
  );
  process.exit(1);
}

if (identityBaselined.length > 0) {
  console.warn(
    `[warn] ${identityBaselined.length} registry-resolved call site(s) still owe caller-identity propagation (tracked, removal plan in this file):`,
  );
  for (const name of identityBaselined) {
    const entry = IDENTITY_BASELINE.get(name);
    const detail =
      typeof entry === 'string'
        ? entry
        : `dest=${entry.destination}; fix=${entry.action}`;
    console.warn(`  - ${name}\n      ${detail}`);
  }
}

console.log(
  `HTTP registry resolution gate passed (${files.length} Rust files scanned, ${baselined.length} baselined, ${registryResolved.length} registry-resolved sites, ${registryResolved.length - identityViolations.length - identityBaselined.length} aligned, ${identityBaselined.length} tracked).`,
);
