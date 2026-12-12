#!/usr/bin/env node
// sync-agent-frontend-only-no-rust-backend-standard.mjs
//
// Propagates the frontend-only discipline from MODULE_SPEC.md section 4.3
// into the AGENTS.md of every independent module it classifies: a repository
// whose name starts with `sdkwork-` and ends with `-admin` or `-portal`
// (for example `sdkwork-enterprise-admin`, `sdkwork-birdcoder2-portal`).
// Such a module owns frontend surfaces only and MUST NOT author a Rust
// backend; its backend-api / app-api capabilities live in the owning domain
// repository and are consumed through generated SDKs.
//
// Unlike the unconditional managed blocks, this block is conditional: it is
// written only into in-scope repositories. Out-of-classification roots
// (including every non-`sdkwork-` project) are skipped, so a domain
// repository that legitimately owns Rust crates never carries a false
// frontend-only claim. The classification rule itself lives in MODULE_SPEC
// section 4.3 and is loaded by agents before scaffolding any new module.
//
// The block is managed between
// SDKWORK-FRONTEND-ONLY-NO-RUST-BACKEND-STANDARD markers, so the tool is
// idempotent: re-running it replaces the previous copy instead of
// duplicating it.
//
// Usage:
//   node sync-agent-frontend-only-no-rust-backend-standard.mjs --workspace <workspace-root> --check
//   node sync-agent-frontend-only-no-rust-backend-standard.mjs --workspace <workspace-root> --apply
//   node sync-agent-frontend-only-no-rust-backend-standard.mjs --root <workspace-root>/sdkwork-enterprise-admin --apply
//   node sync-agent-frontend-only-no-rust-backend-standard.mjs --workspace <workspace-root> --recursive --check
//
// Exit codes: 0 = aligned (or the single --root target is out of
// classification), 1 = one or more in-scope AGENTS.md files are out of date.

import { readdirSync, readFileSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep, basename } from 'node:path';
import { DEFAULT_WORKSPACE_ROOT } from './lib/workspace-root.mjs';
import { isFrontendOnlyModuleName } from './lib/frontend-only-no-rust-backend.mjs';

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

const MARKER_START = '<!-- SDKWORK-FRONTEND-ONLY-NO-RUST-BACKEND-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-FRONTEND-ONLY-NO-RUST-BACKEND-STANDARD: v1 -->';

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
## Frontend-Only Module: No Rust Backend (MODULE_SPEC §4.3)

Authority: \`${specsRel}/MODULE_SPEC.md\` section 4.3.

This repository is an independent \`sdkwork-*-admin\` / \`sdkwork-*-portal\` module: it is
**frontend-only**. It owns browser/app surfaces and consumes backend-api / app-api
capabilities owned by domain repositories through generated SDKs. It MUST NOT author
a Rust backend here:

- No Cargo workspace: no root \`Cargo.toml\` / \`Cargo.lock\` and no authored crate
  manifests anywhere in this repository (generated SDK output under \`generated/\`
  trees excepted; never hand-edit it).
- No \`crates/\`, \`services/\`, \`backend/\`, or \`server/\` Rust trees, and no route,
  assembly, service, repository, or database-host crates. Do not implement a
  backend API, own backend persistence, or scaffold a Rust backend "to unblock"
  a page: fix the operation in the owning domain repository and regenerate the
  SDK (\`BACKEND_UI_SPEC.md\` section 6, \`SDK_SPEC.md\`).
- An \`-admin\` module consumes \`/backend/v3/api\` through generated backend SDKs
  (\`backend-admin\` surface). A \`-portal\` module consumes app-api (and backend-api
  only when its surface is classified \`backend-admin\`) through generated app
  SDKs. Never replace a missing SDK method with raw HTTP or a local Rust server.
- Pre-existing Rust surface is debt, not precedent: it stays lawful only through
  an entry with a written reason in \`specs/frontend-only-no-rust-backend.allow.json\`,
  it MUST NOT be expanded, and new modules MUST NOT create such an entry for
  convenience. Agents MUST refuse a request to add Rust backend work here and
  redirect it to the owning domain repository.

Verification (from the repository root):

\`\`\`bash
node ${specsRel}/tools/check-frontend-only-no-rust-backend.mjs --root .
node ${specsRel}/tools/sync-agent-frontend-only-no-rust-backend-standard.mjs --root . --check
\`\`\`

The first fails when authored Rust backend surface exists outside an allowlisted
path; the second fails when this block is out of date.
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
    // Conditional block: only classified sdkwork-*-admin / sdkwork-*-portal
    // independent modules receive it. Every other repository is skipped.
    if (!isFrontendOnlyModuleName(e.name)) continue;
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
      if (isNonEntrypointDataRoot(full, dir.split(/[\\/]/).filter(Boolean).pop() ?? '')) continue;
      walkAgents(full, out);
    } else if (e.isFile() && e.name === 'AGENTS.md') {
      out.push(full);
    }
  }
}

// Path segments whose descendants are stored data, runtime state, caches, or
// packaged scaffolding output rather than authored agent entrypoints.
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

if (ROOT && !isFrontendOnlyModuleName(basename(ROOT.replace(/\\/g, '/')))) {
  console.log(`skipped: ${basename(resolve(ROOT))} is not a sdkwork-*-admin/-portal independent module (MODULE_SPEC section 4.3 applies only to sdkwork- projects)`);
  process.exit(0);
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

process.exit((!APPLY && outdated.length > 0) || missing.length > 0 ? 1 : 0);
