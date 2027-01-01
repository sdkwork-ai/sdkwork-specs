#!/usr/bin/env node
// sync-agent-open-libs-standard.mjs
//
// Propagates the OPEN_LIBS_SPEC.md single-gateway router into repository and
// (with --recursive) nested module AGENTS.md files. The block is intentionally
// a progressive-loading router, not a copy of the standard. Runs are idempotent
// between SDKWORK-OPEN-LIBS-STANDARD markers.
//
// Usage:
//   node sync-agent-open-libs-standard.mjs --workspace <workspace-root> --recursive --apply
//   node sync-agent-open-libs-standard.mjs --workspace <workspace-root> --recursive --check
//   node sync-agent-open-libs-standard.mjs --root <repo-root> --apply
//   node sync-agent-open-libs-standard.mjs --root <repo-root> --check
// Exit codes: 0 aligned, 1 out of date/unreadable, 2 invalid usage.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';
import { DEFAULT_WORKSPACE_ROOT } from './lib/workspace-root.mjs';

const args = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const index = args.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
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

export const MARKER_START = '<!-- SDKWORK-OPEN-LIBS-STANDARD: v1 -->';
export const MARKER_END = '<!-- /SDKWORK-OPEN-LIBS-STANDARD: v1 -->';

const EXCLUDED_SEGMENTS = new Set([
  '.agents', '.cache', '.git', '.next', '.pnpm', '.screenshots', '.tmp', '.turbo',
  '.workbuddy', '.trae', '__fixtures__', '__tests__', '_scratch', 'artifacts', 'build',
  'coverage', 'dist', 'external', 'fixture', 'fixtures', 'gen', 'generated', 'node_modules',
  'out', 'snapshots', 'target', 'test', 'test-data', 'testdata', 'tests', 'third-party',
  'third_party', 'upstream', 'vendor',
]);

const NON_ENTRYPOINT_SEGMENTS = new Set(['data', 'templates']);
const NON_ENTRYPOINT_SDKWORK_CHILDREN = new Set(['runtime', 'tmp', 'cache']);

function toPosix(value) {
  return value.split(sep).join('/');
}

function pathBasename(dir) {
  return dir.split(/[\\/]/u).filter(Boolean).pop() ?? '';
}

function isNonEntrypointDataRoot(dir, parentName) {
  const name = pathBasename(dir);
  if (NON_ENTRYPOINT_SEGMENTS.has(name)) return true;
  return parentName === '.sdkwork' && NON_ENTRYPOINT_SDKWORK_CHILDREN.has(name);
}

export function specsRelative(agentsPath, workspace = WORKSPACE) {
  const dir = agentsPath.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
  const specs = join(workspace, 'sdkwork-specs').replace(/\\/g, '/');
  const rel = toPosix(relative(dir, specs));
  if (!rel || rel === '.') return '.';
  return rel.startsWith('.') ? rel : `./${rel}`;
}

export function buildOpenLibsBlock(specsRel) {
  const s = specsRel;
  return `${MARKER_START}
## Open Platform Integration

Third-party open platform work: OAuth/OIDC and social login, mini programs, official accounts/open-platform authorization, payments, cloud, messaging, storage, open APIs, webhooks, and media — MUST follow \`${s}/OPEN_LIBS_SPEC.md\`.

- Provider protocol definitions, endpoints/metadata, signing, cryptography, token exchange, userinfo parsing, and webhook verification live in \`sdkwork-open-libs\`; this repository MUST NOT reimplement them or call provider endpoints directly.
- Load \`OPEN_LIBS_SPEC.md\` only when the task reaches a third-party integration boundary, then load only the consumed capability crate/facade rules. Do not add provider endpoints to this block or AGENTS.md.
- Before completing such work, run \`node ${s}/tools/check-open-libs-standard.mjs --root .\`. A migration gap requires an entry in \`specs/open-libs-exceptions.json\` with owner and expiry.

Authority: \`${s}/OPEN_LIBS_SPEC.md\`.
${MARKER_END}`;
}

function targetFiles(workspaceRoot, explicitRoot, recursive) {
  const roots = explicitRoot
    ? [explicitRoot.replace(/\\/g, '/')]
    : readdirSync(workspaceRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('sdkwork-'))
      .map((entry) => join(workspaceRoot, entry.name))
      .filter((repo) => existsSync(join(repo, '.git')) || existsSync(join(repo, 'AGENTS.md')))
      .sort();
  const files = [];
  for (const repo of roots) {
    const top = join(repo, 'AGENTS.md');
    if (existsSync(top) || existsSync(join(repo, '.git'))) files.push(top);
    if (recursive) walkAgents(repo, files);
  }
  return [...new Set(files.map((file) => toPosix(file)))].sort();
}

function walkAgents(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const parentName = pathBasename(dir);
  for (const entry of entries) {
    if (EXCLUDED_SEGMENTS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (isNonEntrypointDataRoot(full, parentName)) continue;
      walkAgents(full, out);
    } else if (entry.isFile() && entry.name === 'AGENTS.md') {
      out.push(full);
    }
  }
}

function blockRegion(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  const start = normalized.indexOf(MARKER_START);
  if (start < 0) return null;
  const end = normalized.indexOf(MARKER_END, start);
  if (end < 0) return null;
  return normalized.slice(start, end + MARKER_END.length);
}

export function applyOpenLibsBlock(text, block) {
  const start = text.indexOf(MARKER_START);
  if (start < 0) {
    const trimmed = text.replace(/\s+$/, '');
    return `${trimmed}\n\n${block}\n`;
  }
  const end = text.indexOf(MARKER_END, start);
  if (end < 0) {
    return `${text.slice(0, start).replace(/\s+$/, '')}\n\n${block}\n`;
  }
  const before = text.slice(0, start).replace(/\s+$/, '');
  const after = text.slice(end + MARKER_END.length).replace(/^\s+/, '');
  return after ? `${before}\n\n${block}\n\n${after}` : `${before}\n\n${block}\n`;
}

function runCli() {
  if (APPLY && CHECK) {
    console.error('use either --apply or --check, not both');
    process.exit(2);
  }
  if (ROOT && !existsSync(ROOT)) {
    console.error(`root not found: ${ROOT}`);
    process.exit(2);
  }
  if (!ROOT && !existsSync(WORKSPACE)) {
    console.error(`workspace not found: ${WORKSPACE}`);
    process.exit(2);
  }
  const files = targetFiles(WORKSPACE, ROOT, RECURSIVE);
  const missing = [];
  const outdated = [];
  let okCount = 0;

  for (const agentsPath of files) {
    let current = '# Repository Guidelines\n';
    const exists = existsSync(agentsPath);
    if (exists) {
      try {
        if (!statSync(agentsPath).isFile()) continue;
        current = readFileSync(agentsPath, 'utf8');
      } catch {
        missing.push(agentsPath);
        continue;
      }
    }
    const block = buildOpenLibsBlock(specsRelative(agentsPath));
    const region = blockRegion(current);
    if (region && region === block) {
      okCount += 1;
      continue;
    }
    const next = applyOpenLibsBlock(current, block);
    if (exists && next === current) {
      okCount += 1;
      continue;
    }
    outdated.push(agentsPath);
    if (APPLY) {
      if (!exists) continue;
      writeFileSync(agentsPath, next);
    }
  }

  const rel = (pathValue) => toPosix(relative(WORKSPACE, pathValue));
  const mode = APPLY ? 'applied' : CHECK ? 'check' : 'dry-run';
  console.log(`mode      : ${mode}`);
  console.log(`recursive : ${RECURSIVE}`);
  console.log(`targets   : ${files.length}`);
  console.log(`aligned   : ${okCount}`);
  console.log(`updated   : ${outdated.length}`);
  console.log(`unreadable: ${missing.length}`);
  if (missing.length) console.log(`  unreadable: ${missing.map(rel).join(', ')}`);
  if (outdated.length && !APPLY) console.log(`  needs update: ${outdated.map(rel).join(', ')}`);
  if (outdated.length && APPLY) console.log(`  updated: ${outdated.map(rel).join(', ')}`);
  const failed = missing.length > 0 || (!APPLY && outdated.length > 0);
  process.exit(failed ? 1 : 0);
}

const isMain = process.argv[1]
  && toPosix(process.argv[1]).endsWith('/tools/sync-agent-open-libs-standard.mjs');
if (isMain) runCli();
