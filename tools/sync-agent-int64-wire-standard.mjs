#!/usr/bin/env node
// sync-agent-int64-wire-standard.mjs
//
// Propagates the int64 wire-string discipline from API_SPEC.md section 13.6
// into every repository (and, with --recursive, every nested component)
// AGENTS.md.
//
// The discipline exists as a managed block because the failure it prevents is
// silent precision loss: a backend that emits a 64-bit id (Rust i64/u64,
// Java long, Go int64/uint64, C# long/ulong) as a JSON number hands every
// browser an already-rounded value once the id passes Number.MAX_SAFE_INTEGER
// (2^53), and no frontend change can recover the lost digits. The rule was
// previously hand-copied into module AGENTS.md files as an unmanaged section;
// copies drifted and at least one module violated its own copy, so it is now
// propagated mechanically and verified in CI, like the other managed blocks.
// A pre-existing unmanaged "## Int64 Wire Contract (API_SPEC §13.6)" section
// is replaced by the managed block instead of duplicated.
//
// The block is managed between SDKWORK-INT64-WIRE-STANDARD markers, so the
// tool is idempotent: re-running it replaces the previous copy instead of
// duplicating it.
//
// Usage:
//   node sync-agent-int64-wire-standard.mjs --workspace <workspace-root> --check
//   node sync-agent-int64-wire-standard.mjs --workspace <workspace-root> --apply
//   node sync-agent-int64-wire-standard.mjs --root <workspace-root>/sdkwork-order --apply
//   node sync-agent-int64-wire-standard.mjs --workspace <workspace-root> --recursive --check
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

const MARKER_START = '<!-- SDKWORK-INT64-WIRE-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-INT64-WIRE-STANDARD: v1 -->';

// Heading of the unmanaged hand-copied section this block replaces.
const LEGACY_HEADING = '## Int64 Wire Contract (API_SPEC §13.6)';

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
## Int64/LONG Values Cross the JSON Boundary as Decimal Strings (API_SPEC §13.6)

Every 64-bit integer value — Rust \`i64\`/\`u64\`, Java \`long\`, Go \`int64\`/\`uint64\`, C# \`long\`/\`ulong\` —
MUST cross the HTTP JSON boundary as a decimal string. Native numeric types stay numeric
inside the server, the database, and domain code; only the wire representation is a string.
The rule is decided by the type's range, never by today's sample values: ids currently below
\`Number.MAX_SAFE_INTEGER\` (2^53) are still strings, because the next allocated id may pass 2^53
and silently round in every JavaScript client, replaying wrong ids into lookups. No frontend
change can recover digits already lost to JSON number parsing, so the backend owns this rule.

- OpenAPI \`int64\` properties and parameters MUST be \`type: string\`, \`format: int64\`, a decimal
  \`pattern\`, and \`x-sdkwork-int64-string: true\`. \`type: integer, format: int64\` is a contract
  violation: generated TypeScript SDKs then emit \`number\` and browsers round past 2^53.
- Generated TypeScript SDKs MUST keep \`int64\` as \`string\` (request bodies, responses, path and
  query parameters, arrays, maps). Frontend code MUST NOT convert ids, snowflake ids, versions,
  sequence numbers, byte counters, or monetary minor units to \`number\` for storage, comparison,
  formatting, or submission — round-tripping a string through \`Number\` is a violation even when
  the current sample survives it.
- Rust response DTOs MUST serialize 64-bit wire fields with
  \`#[serde(with = "sdkwork_utils_rust::serde_int64")]\` (\`i64\`) or
  \`#[serde(with = "sdkwork_utils_rust::serde_uint64")]\` (\`u64\`), or the \`::option\` variant; other
  languages' HTTP adapters MUST write the same decimal strings. Request boundaries MUST parse
  inbound int64 strings (accepting the legacy numeric form only where a lenient reader is
  documented) and pass native numerics into domain and database code.
- The only exemption is a document declared \`x-sdkwork-int64-openai-compat: true\` mirroring a
  third-party wire protocol whose values stay below 2^53 (API_SPEC §13.6); the marker MUST be
  present on the authority and every derived mirror.

Authority: \`${specsRel}/API_SPEC.md\` section 13.6, \`${specsRel}/SDK_SPEC.md\` (generated SDK int64 mapping).

Verification (from the repository root):

\`\`\`bash
node ${specsRel}/tools/check-api-operation-patterns.mjs --workspace .
node ${specsRel}/tools/sync-agent-int64-wire-standard.mjs --root . --check
\`\`\`

The first fails when a contract declares \`type: integer, format: int64\` or omits the int64-string
marker; the second fails when this block is out of date.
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
    // Replace the unmanaged hand-copied section instead of duplicating it:
    // the legacy section runs from its heading to the next section heading
    // or the next managed-block marker.
    const legacyStart = text.indexOf(LEGACY_HEADING);
    if (legacyStart >= 0) {
      const rest = text.slice(legacyStart + LEGACY_HEADING.length);
      const nextSection = rest.search(/\n(## |<!-- SDKWORK-)/);
      const before = text.slice(0, legacyStart).replace(/\s+$/, '');
      if (nextSection < 0) return `${before}\n\n${block}\n`;
      const after = rest.slice(nextSection + 1).replace(/^\s+/, '');
      return after ? `${before}\n\n${block}\n\n${after}` : `${before}\n\n${block}\n`;
    }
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
