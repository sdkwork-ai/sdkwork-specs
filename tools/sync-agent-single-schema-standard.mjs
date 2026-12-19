#!/usr/bin/env node
// sync-agent-single-schema-standard.mjs
//
// Propagates the single-workspace-schema contract into every independent
// repository AGENTS.md. The managed block is idempotent and points to the
// normative database standards instead of duplicating their full bodies.
//
// Usage:
//   node sync-agent-single-schema-standard.mjs --workspace <workspace-root> --check
//   node sync-agent-single-schema-standard.mjs --workspace <workspace-root> --apply
//   node sync-agent-single-schema-standard.mjs --root <repo> --check
//   node sync-agent-single-schema-standard.mjs --workspace <workspace-root> --recursive --check

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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

const MARKER_START = '<!-- SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->';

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
  const verify = `node ${specsRel}/tools/sync-agent-single-schema-standard.mjs --root . --check`;
  return `${MARKER_START}
## Single Workspace Schema Contract

Authority: \`${specsRel}/DATABASE_SPEC.md\` §3.3 and
\`${specsRel}/DATABASE_FRAMEWORK_SPEC.md\` §4.1.1, §7.4.

One deployed SDKWork workspace has one authoritative PostgreSQL database and exactly one active
business schema, whose name equals the database name. All bundled modules in that workspace share
that one schema.

- Request code, repositories, services, handlers, and workers MUST consume the current schema
  directly. They MUST NOT probe \`pg_attribute\`, \`information_schema\`, \`to_regclass\`, migration
  history, or equivalent metadata to choose between old and new schema generations.
- Cross-schema compatibility branches, legacy/mirror schemas, and per-request schema fallback are
  forbidden. \`public\` is not an alternate application schema; production keeps
  \`SDKWORK_DATABASE_SCHEMA_FALLBACK_PUBLIC=false\`.
- Repository SQL that references a new column, table, index, constraint, function, or type MUST
  land with the reviewed forward migration, the matching baseline end state, and the materialized
  database contract in the same change.
- Existing deployments converge only through ordered forward migrations. Fresh installs use the
  committed baseline, which MUST express the same end state as the migration chain.
- A missing or stale schema object is a migration/deployment defect. Startup and readiness MUST
  fail closed before serving traffic; request paths MUST NOT turn it into per-request 500/503
  errors or silently skip the missing SQL.
- Repository and migration tests MUST provision their schema from committed baseline and
  migration assets. Ad hoc production-column patches inside tests are forbidden because they hide
  missing migrations.
- Cross-application data access MUST use the owner's HTTP, SDK, RPC, or event contract rather
  than reading another application's database or schema.

Verification (from the repository root):

\`\`\`bash
${verify}
\`\`\`
${MARKER_END}`;
}

function toPosix(value) {
  return value.split(sep).join('/');
}

function repoRoots() {
  if (ROOT) return [ROOT.replace(/\\/g, '/')];
  return readdirSync(WORKSPACE, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('sdkwork-'))
    .map((entry) => join(WORKSPACE, entry.name))
    .filter((repo) => existsSync(join(repo, '.git')) || existsSync(join(repo, 'AGENTS.md')))
    .sort();
}

function walkAgents(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (EXCLUDED_SEGMENTS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkAgents(full, out);
    } else if (entry.isFile() && entry.name === 'AGENTS.md') {
      out.push(full);
    }
  }
}

function targetFiles() {
  const files = [];
  for (const repo of repoRoots()) {
    const top = join(repo, 'AGENTS.md');
    if (existsSync(top)) files.push(top);
    const appsDir = join(repo, 'apps');
    if (existsSync(appsDir)) {
      for (const entry of readdirSync(appsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const appAgents = join(appsDir, entry.name, 'AGENTS.md');
        if (existsSync(appAgents)) files.push(appAgents);
      }
    }
    if (RECURSIVE) {
      const nested = [];
      walkAgents(repo, nested);
      for (const file of nested) {
        if (toPosix(file) !== toPosix(top)) files.push(file);
      }
    }
  }
  return [...new Set(files.map((file) => file.replace(/\\/g, '/')))].sort();
}

function specsRelative(agentsPath) {
  const dir = agentsPath.split('/').slice(0, -1).join('/');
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
    return `${text.replace(/\s+$/, '')}\n\n${block}\n`;
  }
  const end = text.indexOf(MARKER_END, start);
  if (end < 0) {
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
for (const file of outdated) {
  console.log(`  ${APPLY ? 'updated' : 'outdated'}: ${rel(file)}`);
}
if (missing.length > 0) process.exitCode = 1;
if (CHECK && outdated.length > 0) process.exitCode = 1;
