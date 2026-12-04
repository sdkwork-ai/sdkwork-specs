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

const MARKER_START = '<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->';

// Directories never scanned in --recursive mode. Mirrors the exclusion set used
// by the other sync tools: tests, fixtures, snapshots, notes, and generated/build
// output are not authored agent entrypoints and must never receive a managed block.
const EXCLUDED_SEGMENTS = new Set([
  '.agents',
  '.cache',
  '.git',
  '.next',
  '.pnpm',
  '.turbo',
  '__fixtures__',
  '__tests__',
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
## Tenant Identity Is Server-Resolved (API_SPEC §10, FRONTEND_SPEC §6)

The caller's tenant and organization are resolved by the server from the verified credential.
A client does not choose them.

- A client MUST NOT supply \`tenantId\`, \`organizationId\`, \`tenant_id\`, \`organization_id\`,
  \`X-Tenant-Id\`, or an equivalent value to identify **the caller's own** tenant or organization.
  Ordinary business traffic is authenticated by \`Authorization\` and \`Access-Token\` alone; the
  server resolves ambient scope from those credentials. Passing the caller's own tenant id is a
  defect even when the server would verify it, because it creates a second tenant authority that
  disagrees across surfaces — a desktop WebView and a browser tab hold separate token stores — and
  then fails closed for reasons unrelated to the request.
- A client MUST NOT decode a JWT to obtain \`tenant_id\`, \`organization_id\`, \`user_id\`, or any
  authorization-bearing claim and send it as request context. A tenant value the server
  *projected* into a session response MAY be read for display, but it is not a credential.
- The only permitted client-supplied tenant and organization ids are **target** ids of an
  administration operation: tenant or organization CRUD, cross-tenant membership, installation or
  application provisioning, or an organization-scoped business resource the caller is explicitly
  authorized to act in. Those operations are \`backend-admin\` or platform scoped, declare a
  platform/cross-tenant permission, and are verified server-side; a caller lacking the permission
  is rejected with \`40301\`/\`40303\`, never silently defaulted to a scope.
- When a client cannot resolve a tenant projection, it MUST still send the request with its
  credential and let the server resolve scope or reject it. A client-side throw before dispatch is
  a defect: it makes routing, account-group selection, and mock accounts unreachable and surfaces
  as "the request was never sent".

Authority: \`${specsRel}/API_SPEC.md\` section 10, \`${specsRel}/FRONTEND_SPEC.md\` section 6.

Verification (from the repository root):

\`\`\`bash
node ${specsRel}/tools/check-api-operation-patterns.mjs --workspace .
node ${specsRel}/tools/sync-agent-tenant-identity-standard.mjs --root . --check
\`\`\`

The first fails when a protected contract declares a current-tenant selector; the second fails
when this block is out of date.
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
  const start = normalized.indexOf(MARKER_START);
  if (start < 0) return null;
  const end = normalized.indexOf(MARKER_END, start);
  if (end < 0) return null;
  return normalized.slice(start, end + MARKER_END.length);
}

function applyBlock(text, block) {
  const start = text.indexOf(MARKER_START);
  if (start < 0) {
    const trimmed = text.replace(/\s+$/, '');
    return `${trimmed}\n\n${block}\n`;
  }
  const end = text.indexOf(MARKER_END, start);
  if (end < 0) {
    // Corrupted marker pair: replace from the start marker to the end of file.
    return `${text.slice(0, start).replace(/\s+$/, '')}\n\n${block}\n`;
  }
  const before = text.slice(0, start).replace(/\s+$/, '');
  const after = text.slice(end + MARKER_END.length).replace(/^\s+/, '');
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
