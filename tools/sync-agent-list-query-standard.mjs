#!/usr/bin/env node
// sync-agent-list-query-standard.mjs
//
// Propagates the complete list query standard (LIST_QUERY_SPEC.md and
// PAGINATION_SPEC.md) into every repository and (with --recursive) nested
// module AGENTS.md in the SDKWork workspace.
//
// The block is managed between SDKWORK-LIST-QUERY-STANDARD markers so runs are
// idempotent. A legacy unmanaged `## List And Search Pagination` section
// produced by the older alignment tool is replaced by this managed block
// instead of duplicated.
//
// Usage:
//   node sync-agent-list-query-standard.mjs --workspace <workspace-root> --apply
//   node sync-agent-list-query-standard.mjs --workspace <workspace-root> --recursive --apply
//   node sync-agent-list-query-standard.mjs --workspace <workspace-root> --recursive --check
//   node sync-agent-list-query-standard.mjs --root <workspace-root>/sdkwork-order --apply
//
// Exit codes: 0 = aligned, 1 = one or more AGENTS.md files are out of date or unreadable.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';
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

const MARKER_START = '<!-- SDKWORK-LIST-QUERY-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-LIST-QUERY-STANDARD: v1 -->';
const LEGACY_HEADING = '## List And Search Pagination';

// Matches the exclusion set used by the other AGENTS sync tools: tests,
// fixtures, snapshots, generated/build output, vendor trees, and runtime data
// are not authored agent entrypoints.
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

const NON_ENTRYPOINT_SEGMENTS = new Set(['data', 'templates']);
const NON_ENTRYPOINT_SDKWORK_CHILDREN = new Set(['runtime', 'tmp', 'cache']);

function isNonEntrypointDataRoot(dir, parentName) {
  const name = dir.split(/[\\/]/).filter(Boolean).pop() ?? '';
  if (NON_ENTRYPOINT_SEGMENTS.has(name)) return true;
  return parentName === '.sdkwork' && NON_ENTRYPOINT_SDKWORK_CHILDREN.has(name);
}

function toPosix(value) {
  return value.split(sep).join('/');
}

function specsRelative(agentsPath) {
  const dir = agentsPath.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
  const specs = join(WORKSPACE, 'sdkwork-specs').replace(/\\/g, '/');
  const rel = toPosix(relative(dir, specs));
  if (!rel || rel === '.') return '.';
  return rel.startsWith('.') ? rel : `./${rel}`;
}

export function buildListQueryBlock(specsRel) {
  const s = specsRel;
  return `${MARKER_START}
## List And Search Pagination

All L2+ list/search APIs and their backing services, repositories, projection/read models, generated SDKs, BFF adapters, and interactive frontend/desktop/mobile lists MUST follow \`${s}/LIST_QUERY_SPEC.md\` and \`${s}/PAGINATION_SPEC.md\`:

- **Row fan-out / N+1 is strictly forbidden:** serving or rendering a list of \`N\` rows MUST NOT issue \`O(N)\` queries, repository calls, external requests, or SDK calls. Never query detail, members, counts, status, usage, or any relation per row or per row-discovered id. Forbidden: backend \`for row { repo.get_detail(row.id) }\`, ORM lazy relation loads, per-row \`COUNT(*)\`/aggregate/external calls, BFF per-row module calls, frontend \`Promise.all(rows.map(r => client.x.members.list(r.id)))\`, and per-row \`useEffect\`/render fetches. Bounded-concurrency wrappers, semaphores, and cancellable legacy fallbacks do NOT make N+1 compliant.
- **Batch hydration is mandatory:** fetch the page once with store-level filtering/sorting/pagination (\`PAGINATION_SPEC.md\` §2/§5/§6), then hydrate related fields for the whole page with a constant number of set-based operations independent of row count (\`JOIN\`, batch \`WHERE parent_id = ANY($ids)\`, \`GROUP BY\`/CTE aggregate, or fixed batched lookups keyed by page ids). Preserve page order; a missing relation projects as \`[]\`/default, never as another per-row query. Nested collections in list items MUST be documented and bounded (\`maxItems\`), and counts MUST be precomputed in the owner projection.
- **High cohesion, low coupling, owner contract:** the owning independent module owns the list query, tenant/organization scope, authorization, batch hydration, aggregation, projection, and generated SDK DTO. List DTOs MUST expose every field the standard list view renders; if a field is missing, repair the owner module's API/backend/tests and regenerate its SDK — never orchestrate other modules' row-level endpoints from the page, use raw HTTP, mocks, or local business persistence. Row components receive hydrated rows and MUST NOT fetch their own detail/count/relation on mount/render.
- **Pagination and zero-debt wire contract:** standard \`SdkWorkListQuery\` or \`page\`/\`page_size\` or \`cursor\`/\`page_size\` per \`API_SPEC.md\` §14.1; default \`page_size\` 20, max 200 unless a documented exception exists; output \`SdkWorkApiResponse.data.items\` + \`pageInfo\` with \`PageInfo.mode\` per \`API_SPEC.md\` §16. No \`pageSize\`/\`limit\`/\`page_no\`/\`pageNo\`/\`per_page\`/\`size\` query aliases, no default \`listAll*\` on P0/P1 interactive paths, and no client \`slice\` pagination over full downloads.
- **High performance and concurrency:** query/statement/request count per list page MUST be \`O(1)\` with respect to row count (a documented constant \`K\`), never proportional to visible/total rows. Push filtering/sorting/aggregation to SQL or maintained indexes; batch all enrichment; bound nested payload by \`page_size × documented bound\`; use single-flight/dedupe, cancellation (\`AbortSignal\`), timeouts, and bounded concurrency only for fixed independent work — never an unbounded \`Promise.all\` or per-row fan-out. Meet \`PERFORMANCE_SPEC.md\` p95 budgets and index/plan evidence requirements.
- **Exceptions:** only an explicit single-row user action (detail drawer for one clicked row) or an explicit export/background batch job with progress, cancellation, rate limits, and idempotency may load child data row by row. A time-boxed legacy fallback for an old backend response MUST record owner, window, removal milestone, risk, and monitoring, must not be the default new-list path, and must be removed once the hydrated contract is released. Per-row hydration is NEVER an exception for a normal list page.

Before completing list/search API, repository, read-model, SDK list helper, or page work, run:

\`\`\`bash
node ${s}/tools/check-pagination.mjs --workspace <workspace-root>
node ${s}/tools/sync-agent-list-query-standard.mjs --root . --check
\`\`\`

Also add repository/service/UI regression tests proving the query or request count for a 1-row page and a many-row page is the same constant, that batch hydration returns every row's related data, and that opening the list never issues per-row detail/member/count requests.

Authority: \`${s}/LIST_QUERY_SPEC.md\`, \`${s}/PAGINATION_SPEC.md\`, \`${s}/API_SPEC.md\` §14.1/§16, \`${s}/DATABASE_SPEC.md\` §20.5, \`${s}/WEB_BACKEND_SPEC.md\` §12, \`${s}/SDK_SPEC.md\` §4.2/§6, \`${s}/FRONTEND_SPEC.md\`, \`${s}/APP_SDK_INTEGRATION_SPEC.md\` §9, \`${s}/PERFORMANCE_SPEC.md\`.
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
    if (existsSync(top) || existsSync(join(repo, '.git'))) {
      files.push(top);
    }
    if (recursive) {
      walkAgents(repo, files);
    }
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

function pathBasename(dir) {
  return dir.split(/[\\/]/).filter(Boolean).pop() ?? '';
}

function blockRegion(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  const start = normalized.indexOf(MARKER_START);
  if (start < 0) return null;
  const end = normalized.indexOf(MARKER_END, start);
  if (end < 0) return null;
  return normalized.slice(start, end + MARKER_END.length);
}

export function applyListQueryBlock(text, block) {
  const start = text.indexOf(MARKER_START);
  if (start < 0) {
    const legacyStart = text.indexOf(LEGACY_HEADING);
    if (legacyStart >= 0) {
      const before = text.slice(0, legacyStart).replace(/\s+$/, '');
      const tail = text.slice(legacyStart + LEGACY_HEADING.length);
      const next = tail.search(/\n(?=## |<!-- SDKWORK-)/u);
      const after = next < 0 ? '' : tail.slice(next).replace(/^\s+/, '');
      return after ? `${before}\n\n${block}\n\n${after}` : `${before}\n\n${block}\n`;
    }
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
    const block = buildListQueryBlock(specsRelative(agentsPath));
    const region = blockRegion(current);
    if (region && region === block) {
      okCount += 1;
      continue;
    }
    const next = applyListQueryBlock(current, block);
    if (exists && next === current) {
      okCount += 1;
      continue;
    }
    outdated.push(agentsPath);
    if (APPLY) {
      writeFileSync(agentsPath, next);
    }
  }

  const rel = (p) => toPosix(relative(WORKSPACE, p));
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
  && toPosix(process.argv[1]).endsWith('/tools/sync-agent-list-query-standard.mjs');
if (isMain) {
  runCli();
}
