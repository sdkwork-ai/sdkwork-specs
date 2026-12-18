#!/usr/bin/env node
// sync-agent-tenant-identity-standard.mjs
//
// Propagates the client-side tenant identity discipline from API_SPEC.md
// section 10 into every repository (and, with --recursive, every nested
// component) AGENTS.md.
//
// The discipline exists as a managed block because the failure it prevents is
// cheap to reintroduce and expensive to diagnose: a client that derives a
// tenant from a decoded JWT, or that passes the caller's own tenantId, creates
// a second tenant authority that disagrees across surfaces and aborts requests
// before they are sent. Per-repository hand-written guidance kept losing this
// rule, so it is propagated mechanically and verified in CI.
//
// The block is managed between SDKWORK-TENANT-IDENTITY-STANDARD markers, so the
// tool is idempotent: re-running it replaces the previous copy instead of
// duplicating it.
//
// Usage:
//   node sync-agent-tenant-identity-standard.mjs --workspace <workspace-root> --check
//   node sync-agent-tenant-identity-standard.mjs --workspace <workspace-root> --apply
//   node sync-agent-tenant-identity-standard.mjs --root <workspace-root>/sdkwork-order --apply
//   node sync-agent-tenant-identity-standard.mjs --workspace <workspace-root> --recursive --check
//
// Exit codes: 0 = aligned, 1 = one or more AGENTS.md files are out of date.

import { readdirSync, readFileSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { DEFAULT_WORKSPACE_ROOT } from './lib/workspace-root.mjs';

const args = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const index = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (index < 0) return fallback;
  const hit = args[index];
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  const next = args[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
};

const WORKSPACE = getArg('workspace', DEFAULT_WORKSPACE_ROOT);
const ROOT = getArg('root', null);
const APPLY = args.includes('--apply');
const CHECK = args.includes('--check');
const RECURSIVE = args.includes('--recursive');

const MARKER_START = '<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->';
const MARKER_END = '<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->';
const LEGACY_MARKERS = [
  [
    '<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v3 -->',
    '<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v3 -->',
  ],
  [
    '<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v2 -->',
    '<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v2 -->',
  ],
  [
    '<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->',
    '<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->',
  ],
];

// Directories never scanned in --recursive mode. Mirrors the exclusion set used
// by the other sync tools: tests, fixtures, snapshots, notes, and generated/build
// output are not authored agent entrypoints and must never receive a managed block.
const EXCLUDED_SEGMENTS = new Set([
  '.agents',
  '.cache',
  '.git',
  '.next',
  '.pnpm',
  '.screenshots',
  '.tmp',
  '.turbo',
  '.workbuddy',
  '.trae',
  '__fixtures__',
  '__tests__',
  '_scratch',
  'artifacts',
  'build',
  'coverage',
  'dist',
  'external',
  'fixture',
  'fixtures',
  'gen',
  'generated',
  'node_modules',
  'out',
  'snapshots',
  'target',
  'test',
  'test-data',
  'testdata',
  'tests',
  'third-party',
  'third_party',
  'upstream',
  'vendor',
]);

function buildBlock(specsRel) {
  return `${MARKER_START}
## Tenant And Organization Login Scope Is Server-Resolved (API_SPEC §10.4, IAM_SPEC §5.1)

The caller's login scope, tenant, and organization are resolved by the server from the verified
credential. Two login scopes exist; every protected page and endpoint reachable under a scope
MUST behave correctly for it. An application MAY be organization-only by IAM login policy
(\`requiredLoginScope\`), enforced server-side rather than by a hard-coded client assumption:

| Login scope | Verified token claims | Resolved \`organization_id\` | Data rule |
| --- | --- | --- | --- |
| \`TENANT\` | \`login_scope = "TENANT"\`, organization absent or \`0\` | sentinel \`0\` (tenant-global bucket shared by every user of the tenant) | tenant-global rows (\`organization_id = 0\`) only; never every organization — except an explicitly declared cross-scope analytics read model (API_SPEC §10.4.1) |
| \`ORGANIZATION\` | \`login_scope = "ORGANIZATION"\`, positive \`organization_id\` bound to tenant/user membership | that organization id | only that organization's rows inside the verified tenant by default; tenant-global \`0\` rows only through an explicitly declared, allowlisted fallback (API_SPEC §10.4.2); never another organization |

- The verified \`auth_token\` decides whether this is a \`TENANT\` or an \`ORGANIZATION\` login; the
  matching \`access_token\` MUST carry the same \`login_scope\`, \`organization_id\`, \`tenant_id\`,
  subject, and session. Missing, unsupported, or contradictory claims fail \`40103\`. Never infer scope
  from the route, host, application mode, membership list, a request field, or a deployment default.
- Server: project the resolved scope once into
  \`WebRequestContext.tenancy.organization_id\` — \`0\` for a \`TENANT\` login and the positive claim
  id for an \`ORGANIZATION\` login. Every read, write, uniqueness check, join/CTE/subquery, aggregate,
  cache/idempotency/rate-limit key, queue partition, object-storage prefix, audit record, and
  database seed/initialization MUST bind both \`tenant_id\` and this organization scope. A
  NULL-optional predicate, a widening to all organizations, or an implicit fallback to a
  default organization or the tenant-global bucket is a defect. A target organization id in a
  path/body is a resource identifier
  authorized against the resolved scope, never an ambient selector; mismatches fail \`40304\`.
- A \`TENANT\` login is tenant-level isolation, not an unscoped admin credential. An operation
  contractually bound to one non-zero organization MUST reject a \`TENANT\` request with \`40304\`
  instead of degrading to tenant-level data or selecting an organization.
- The only exception to the tenant-level sentinel is a read-only analytics operation that the
  owning API contract explicitly declares as a cross-scope read model and registers in
  \`API_SPEC.md\` §10.4.1. For such an operation a \`TENANT\` login aggregates every organization
  row of its verified tenant while an \`ORGANIZATION\` login still binds only its own organization;
  the tenant predicate is always bound and no other operation inherits the exception. Any read or
  write not registered there follows the sentinel rule above.
- Tenant-global sharing and fallback: \`organization_id = 0\` is the tenant-global bucket shared by
  all users of the verified tenant, not a private scope for a \`TENANT\` login. An \`ORGANIZATION\`
  login MUST NOT include \`0\` rows (\`IN (:organization_id, 0)\`, \`= :organization_id OR = 0\`,
  or any equivalent predicate) unless the owning module/API contract explicitly declares the
  fallback in an allowlisted domain under \`API_SPEC.md\` §10.4.2: payment, storage, SMS, email,
  model pricing, base data, system role catalog. The system role catalog fallback covers only
  platform-defined system role definitions read through an organization-scoped binding; role
  bindings, grants, and assignments never fall back. Routing resources (account groups, upstream
  accounts, credentials, membership, quotas) are never fallback domains. Absence of a declaration
  means no fallback.
- Frontend: when the application login policy permits both scopes, the same page/service MUST work
  in both without sending its own tenant or organization as request context. A client MUST NOT
  decode a JWT to obtain scope, hard-code an organization id, pick the first membership, or append
  the caller's own id to make a request pass. An organization-only application relies on the
  server-enforced IAM login policy and MUST NOT emulate a tenant-level view.
  A server-projected \`loginScope\`/\`organizationId\` MAY drive display, copy, and cache namespacing
  only; it is not a credential. On \`40304\` under \`TENANT\`, render an honest organization-login-
  required/unavailable state — never silently fall back to tenant-level data, choose an
  organization, or render an empty list as success.
- A tenant/organization switch or a \`40304\` scope response MUST invalidate organization-derived
  caches and state and use only the newly issued token pair. The same rules apply to app-api,
  backend-api, and open-api credential records.
- The only permitted client-supplied tenant and organization ids are **target** ids of a
  \`backend-admin\` or platform-scoped administration operation (tenant/organization CRUD,
  cross-tenant membership, installation or application provisioning) verified server-side; a
  caller lacking the permission is rejected with \`40301\`/\`40303\`, never defaulted to a scope.
- When the client cannot resolve a tenant projection it MUST still send the request with its
  credential and let the server resolve or reject it. A client-side throw before dispatch is a
  defect.

Authority (load only the section the current task reaches):
\`${specsRel}/API_SPEC.md\` §10.4-10.6 (including §10.4.1 and §10.4.2), \`${specsRel}/IAM_SPEC.md\` §5.1,
\`${specsRel}/DATABASE_SPEC.md\` §16, \`${specsRel}/FRONTEND_SPEC.md\` §6.

Verification (from the repository root):

\`\`\`bash
node ${specsRel}/tools/check-api-operation-patterns.mjs --workspace .
node ${specsRel}/tools/check-tenant-isolation-sql.mjs --root .
node ${specsRel}/tools/sync-agent-tenant-identity-standard.mjs --root . --check
\`\`\`

The first fails when a protected contract declares a current-tenant selector, the second when an
executable SQL predicate makes tenant/organization scope optional or nullable, and the third when
this block is out of date.
${MARKER_END}`;
}

function toPosix(value) {
  return value.split(sep).join('/');
}

const noGit = [];

function repoRoots() {
  if (ROOT) return [ROOT.replace(/\\/g, '/')];
  const out = [];
  for (const e of readdirSync(WORKSPACE, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    if (!e.name.startsWith('sdkwork-')) continue;
    const repo = join(WORKSPACE, e.name);
    const hasGit = existsSync(join(repo, '.git'));
    const hasAgents = existsSync(join(repo, 'AGENTS.md'));
    if (!hasGit && !hasAgents) continue;
    if (!hasGit) noGit.push(e.name);
    out.push(repo);
  }
  return out.sort();
}

function walkAgents(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (EXCLUDED_SEGMENTS.has(e.name)) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      // Runtime data, caches, and scaffolding fixtures carry their own
      // AGENTS.md files that are user content or templates, not authored agent
      // entrypoints. Injecting a managed block into them rewrites stored user
      // data (knowledge-base drive objects) and packaged templates, so the walk
      // stops at these roots entirely rather than descending and filtering.
      if (isNonEntrypointDataRoot(full, dir.split(/[\\/]/).filter(Boolean).pop() ?? '')) continue;
      walkAgents(full, out);
    } else if (e.isFile() && e.name === 'AGENTS.md') {
      out.push(full);
    }
  }
}

// Path segments whose descendants are stored data, runtime state, caches, or
// packaged scaffolding output rather than authored agent entrypoints. Injecting
// a managed block into them would rewrite stored user data (knowledge-base drive
// objects) or packaged templates, so the walk stops at such a directory instead
// of descending into it.
//
// `runtime` and `tmp` are matched only as direct children of `.sdkwork`, because
// a plain `runtime/` or `tmp/` segment can legitimately appear in an authored
// package path.
const NON_ENTRYPOINT_SEGMENTS = new Set(['data', 'templates']);
const NON_ENTRYPOINT_SDKWORK_CHILDREN = new Set(['runtime', 'tmp', 'cache']);

/**
 * Whether `dir` is a data root the walk must not descend into.
 *
 * @param {string} dir absolute directory path being visited
 * @param {string} parentName basename of the directory that contains `dir`
 * @returns {boolean} true when descendants are data rather than entrypoints
 */
function isNonEntrypointDataRoot(dir, parentName) {
  const name = dir.split(/[\\/]/).filter(Boolean).pop() ?? '';
  if (NON_ENTRYPOINT_SEGMENTS.has(name)) return true;
  return parentName === '.sdkwork' && NON_ENTRYPOINT_SDKWORK_CHILDREN.has(name);
}

function targetFiles() {
  const roots = repoRoots();
  const files = [];
  for (const repo of roots) {
    const top = join(repo, 'AGENTS.md');
    if (existsSync(top)) files.push(top);
    if (RECURSIVE) {
      const nested = [];
      walkAgents(repo, nested);
      for (const f of nested) {
        if (toPosix(f) !== toPosix(top)) files.push(f);
      }
    }
  }
  return files.sort();
}

// Relative path from the AGENTS.md directory to sdkwork-specs.
function specsRelative(agentsPath) {
  const dir = agentsPath.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
  const specs = join(WORKSPACE, 'sdkwork-specs').replace(/\\/g, '/');
  const rel = toPosix(relative(dir, specs));
  if (!rel || rel === '.') return '.';
  return rel.startsWith('.') ? rel : `./${rel}`;
}

function blockRegion(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  for (const [startMarker, endMarker] of [
    [MARKER_START, MARKER_END],
    ...LEGACY_MARKERS,
  ]) {
    const start = normalized.indexOf(startMarker);
    if (start < 0) continue;
    const end = normalized.indexOf(endMarker, start);
    if (end < 0) return null;
    return normalized.slice(start, end + endMarker.length);
  }
  return null;
}

function applyBlock(text, block) {
  let start = -1;
  let endMarker = MARKER_END;
  for (const [candidateStart, candidateEnd] of [
    [MARKER_START, MARKER_END],
    ...LEGACY_MARKERS,
  ]) {
    const index = text.indexOf(candidateStart);
    if (index >= 0 && (start < 0 || index < start)) {
      start = index;
      endMarker = candidateEnd;
    }
  }
  if (start < 0) {
    const trimmed = text.replace(/\s+$/, '');
    return `${trimmed}\n\n${block}\n`;
  }
  const end = text.indexOf(endMarker, start);
  if (end < 0) {
    // Corrupted marker pair: replace from the start marker to the end of file.
    return `${text.slice(0, start).replace(/\s+$/, '')}\n\n${block}\n`;
  }
  const before = text.slice(0, start).replace(/\s+$/, '');
  const after = text.slice(end + endMarker.length).replace(/^\s+/, '');
  return after ? `${before}\n\n${block}\n\n${after}` : `${before}\n\n${block}\n`;
}

const files = targetFiles();
const missing = [];
const outdated = [];
const ok = [];

for (const agentsPath of files) {
  let current;
  try {
    if (!statSync(agentsPath).isFile()) continue;
    current = readFileSync(agentsPath, 'utf8');
  } catch {
    missing.push(agentsPath);
    continue;
  }
  const block = buildBlock(specsRelative(agentsPath));
  const region = blockRegion(current);
  if (region && region === block) {
    ok.push(agentsPath);
    continue;
  }
  const next = applyBlock(current, block);
  if (next === current) {
    ok.push(agentsPath);
    continue;
  }
  outdated.push(agentsPath);
  if (APPLY) writeFileSync(agentsPath, next);
}

const rel = (p) => toPosix(relative(WORKSPACE, p));
const mode = APPLY ? 'applied' : CHECK ? 'check' : 'dry-run';
console.log(`mode      : ${mode}`);
console.log(`recursive : ${RECURSIVE}`);
console.log(`targets   : ${files.length}`);
console.log(`aligned   : ${ok.length}`);
console.log(`updated   : ${outdated.length}`);
console.log(`unreadable: ${missing.length}`);
console.log(`no .git   : ${noGit.length}`);
if (noGit.length) console.log(`  missing .git: ${noGit.join(', ')}`);
if (missing.length) console.log(`  unreadable: ${missing.map(rel).join(', ')}`);
if (outdated.length && !APPLY) console.log(`  needs update: ${outdated.map(rel).join(', ')}`);
if (outdated.length && APPLY) console.log(`  updated: ${outdated.map(rel).join(', ')}`);

process.exit(outdated.length > 0 || missing.length > 0 ? 1 : 0);
