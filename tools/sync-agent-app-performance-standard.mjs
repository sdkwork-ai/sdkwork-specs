#!/usr/bin/env node
// sync-agent-app-performance-standard.mjs
//
// Propagates the application page-load performance, bundle architecture, and
// delivery security standard (APP_PERFORMANCE_ARCHITECTURE_SPEC.md, PERFORMANCE_SPEC.md §4,
// SECURITY_SPEC.md §4) into every repository and (with --recursive) every nested
// module AGENTS.md in the SDKWork workspace.
//
// The block is managed between SDKWORK-APP-PERFORMANCE-STANDARD markers, so the
// tool is idempotent: re-running replaces the previous copy instead of
// duplicating it.
//
// Usage:
//   node sync-agent-app-performance-standard.mjs --workspace <workspace-root> --apply
//   node sync-agent-app-performance-standard.mjs --workspace <workspace-root> --apply --recursive
//   node sync-agent-app-performance-standard.mjs --workspace <workspace-root> --recursive --check
//   node sync-agent-app-performance-standard.mjs --root <workspace-root>/sdkwork-order --apply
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

const MARKER_START = '<!-- SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->';

// Mirrors the exclusion set used by the other AGENTS sync tools: tests,
// fixtures, snapshots, generated/build output, and vendor trees are not
// authored agent entrypoints.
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

export function buildPerformanceBlock(specsRel) {
  const s = specsRel;
  return `${MARKER_START}
## Application Architecture, Page-Load Performance, And Delivery Security

Every client/web application in this module is bound by the SDKWork page-load performance architecture and delivery security standard before any route, page, bundle, asset, SSR/edge, or client-renderer change. High-performance structure is the default at creation time: scaffold the route/service/SDK lazy boundaries, performance contract, and gates before implementing features.

- Authorities: \`${s}/APP_PERFORMANCE_ARCHITECTURE_SPEC.md\`, \`${s}/PERFORMANCE_SPEC.md\` §4, \`${s}/SECURITY_SPEC.md\` §4, \`${s}/FRONTEND_CODE_SPEC.md\` §6, and the matching root architecture spec (\`${s}/APP_PC_ARCHITECTURE_SPEC.md\`, \`${s}/APP_H5_ARCHITECTURE_SPEC.md\`, \`${s}/APP_PAD_ARCHITECTURE_SPEC.md\`, \`${s}/APP_STATIC_WEB_ARCHITECTURE_SPEC.md\`, \`${s}/FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md\`, \`${s}/MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md\`, \`${s}/UNIAPP_APP_ARCHITECTURE_SPEC.md\`, \`${s}/UNIAPP_X_APP_ARCHITECTURE_SPEC.md\`, \`${s}/ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md\`, \`${s}/IOS_APP_MOBILE_ARCHITECTURE_SPEC.md\`, \`${s}/HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md\`, \`${s}/DESKTOP_APP_ARCHITECTURE_SPEC.md\`, \`${s}/UNITY_APP_ARCHITECTURE_SPEC.md\`).
- **First screen must not download the application**: the initial graph is measured from the built HTML entry (entry script + module preloads + CSS + static import closure). Page-class budgets: \`web-desktop\` <= 400 KiB JS / 48 KiB CSS / 448 KiB total / 160 KiB largest chunk / 96 assets; \`web-mobile\` <= 260/40/300/150/64; \`transactional\` <= 120/10/130/32/32; \`static-web\` content readable without JS, JS <= 50 KiB, CSS <= 60 KiB, total <= 110 KiB. A home/landing/sign-in/payment first route MUST NOT fetch unrelated feature bundles, admin/console bundles, editors, charts, PDF/office engines, 3D/maps/media players, WASM runtimes, or generated SDKs of other routes.
- **Mandatory code splitting**: every PC/pad/H5/web route is a dynamic \`import()\`/lazy route boundary; entry and shell modules load only bootstrap, providers, shell layout, router, session/auth, i18n, and theme. Sign-in/registration/OAuth/QR pages are their own lazy boundary only for unauthenticated auth routes, separate from the authenticated shell and auth status/fallback component. Heavy libraries (charts, rich editors/Markdown/syntax highlighters, PDF/office, 3D, maps, media players, QR/barcode, WASM, admin SDKs, feature barrels) MUST load on demand at the point of use. Use narrow subpath/named imports; never \`import * as\` over large UI/icon barrel packages.
- **Route/service/SDK lazy boundary**: a data-backed route loads its page module, feature service module, and owning generated SDK clients together through a route-scoped lazy service registry/boundary with localized loading and accessible error-with-retry state. Generated SDK clients use memoized lazy getters scoped per session/auth composition (return \`null\` without importing when the app/backend base URL is unconfigured; release rejected promises for retry). Shells MUST NOT statically import all feature services, construct every admin service at boot, or issue a boot-time \`Promise.all\` over all generated SDK imports. Optional cross-domain aggregate ports (dashboards/overviews) load only when invoked and contain a lazy chunk failure as that section's limitation. Route/subroute or authorization-scope change resets the lazy boundary/registry so a previous route's service value is never reused.
- **Bundler and asset delivery**: explicit shared vendor chunks (react/router/i18n); lazy route chunks MUST NOT be swept into the entry vendor chunk; no broad \`manualChunks\` grouping of whole sibling repositories or all auth/admin/app feature directories into one catch-all chunk; preload helper isolated; build fails on static chunk cycles. Production output uses content-hashed assets, \`.gz\`/\`.br\` sidecars for payloads >= 1 KiB or declared equivalent edge compression, immutable \`/assets/*\` cache, revalidated HTML and \`no-store\`/no-cache runtime env, and no public source maps.
- **HTML boot, SSR, and rendering**: module entry with \`crossorigin\` + \`fetchpriority="high"\`, deferred non-critical bootstrap scripts, preload of \`/runtime-env.json\`, and a minimal loading fallback. SSR/SSG is bounded by timeout/concurrency with a static/CSR fallback; hydration is route/island-bounded. Cache P0 session/current-user/runtime/branding with invalidation on logout/tenant or organization switch/permission change. First-screen fetches are bounded, deduplicated/single-flight, cancellable (\`AbortController\`), with bounded jittered retries and \`429\`/\`Retry-After\` respect. Lists MUST follow \`${s}/LIST_QUERY_SPEC.md\`: no per-row query/SDK request fan-out or N+1, constant query/request count per page with batch hydration and owner-module list contracts; server pagination plus virtualisation beyond ~100 rows; no client-side slicing over fully downloaded arrays.
- **Images, media, fonts**: declare intrinsic dimensions/aspect ratio to prevent CLS; lazy-load below the fold; at most one \`fetchpriority="high"\` LCP image and never lazy-load the LCP image; use responsive modern formats and rendered-size thumbnails; system fonts or self-hosted WOFF2 subsets with \`font-display: swap\`; no oversized base64 payloads in HTML/entry chunks; icons tree-shaken per icon.
- **High concurrency and scale**: public pages and immutable artifacts are static-first, edge/CDN-cached so browser traffic does not scale origin application replicas. SSR/edge compute is bounded; request-storm amplification is prevented by single-flight refresh/session load, deduplicated mount fetches, bounded backoff/jitter, no unbounded polling. Claiming high-concurrency readiness requires load-test evidence (steady state, >= 3x peak headroom, p95 budgets) and cache-cold client load evidence on the declared device/network baseline.
- **Delivery security**: production edge emits CSP (\`default-src 'self'\`; \`script-src 'self'\` without \`unsafe-inline\`/\`eval\`; \`object-src 'none'\`; \`base-uri 'self'\`; bounded \`connect-src\`), HSTS, \`X-Content-Type-Options: nosniff\`, referrer/permissions policy. Only declared HTTPS third-party resources load (non-blocking, SRI + \`crossorigin\` where supported). Never ship secrets, session/auth/refresh tokens, private endpoints, or public source maps in artifacts; no \`eval\`/\`new Function\` in business code. Performance budgets never waive security controls.
- **Cross-architecture defaults** (\`${s}/APP_PERFORMANCE_ARCHITECTURE_SPEC.md\` §9): PC/pad/H5 use route lazy + route service/SDK lazy boundaries + named vendor chunks + static cycle guard (H5 also dynamic feature runtime loaders and dedicated framework-free \`transactional\` entries). Static web puts primary content in HTML with progressive JS only. Flutter uses deferred components/lazy routes, AOT, \`--tree-shake-icons\`, split debug info, lazy lists and sized images, and no blocking UI-isolate work. Mini programs/uni-app/uni-app x use platform subpackages (root package target <= 1.5 MiB under 2 MiB platform limit, non-startup capabilities in subpackages), lazy component loading, bounded setData, no full-subpackage preload, and per-target contracts. Native Android/iOS/Harmony enable release shrinking, lazy feature modules, virtualised lists, downsampled images, off-main-thread work, and startup/jank evidence. Desktop renderers follow browser budgets with host/local work off the main thread (cold start <= 3 s). Unity uses a minimal boot scene, Addressables/on-demand asset bundles per feature/scene, stripping, and startup/scene-load evidence. Browser and non-browser roots record first-screen/startup evidence in \`specs/performance.spec.json\`.
- **Project contract and gates**: every client application root (browser and non-browser) records \`specs/performance.spec.json\` (schema \`${s}/schemas/sdkwork.performance.spec.schema.v1.json\`) with architecture-matching entry \`kind\`, \`pageClass\`, budgets (non-browser: \`firstInteractiveMsP75\`/\`routeTransitionMs\`/\`jankFrameRatioPercent\`/\`coldStartMsP75\`/\`rootPackageBytesMax\`/\`startupAssetBytesMax\` as applicable), non-empty \`lazyBoundaries\`, \`gateCommand\`, and \`evidence\`, and wires the bundle/startup budget gate into build/verification/release. Scaffold these defaults before feature work. Before completion run:
  - \`node ${s}/tools/check-app-performance-standard.mjs --root .\`
  - \`node ${s}/tools/audit-web-app-bundle-budget.mjs --dist <dist-dir> --html <entry.html> --class <page-class>\` (add \`--no-sidecars\` only when the edge compresses dynamically).
- **AGENTS alignment gate**: this block is tool-owned; refresh with \`node ${s}/tools/sync-agent-app-performance-standard.mjs --workspace <workspace-root> --recursive --apply\` (or \`--root <repo-root> --recursive --apply\` for one repository) and verify with \`--recursive --check\`. Repository/app verification/release automation MUST include the \`--check\` gate so implementation automatically aligns with the current standard.
- Exceptions follow \`${s}/GOVERNANCE_SPEC.md\`; an exception never waives route/service/SDK splitting, forbidden-eager-import rules, delivery security headers, or first-screen limits without a dated removal milestone.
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
    if (EXCLUDED_SEGMENTS.has(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (isNonEntrypointDataRoot(full, parentName)) {
        continue;
      }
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

function applyBlock(text, block) {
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
    const block = buildPerformanceBlock(specsRelative(agentsPath));
    const region = blockRegion(current);
    if (region && region === block) {
      okCount += 1;
      continue;
    }
    const next = applyBlock(current, block);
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
  && toPosix(process.argv[1]).endsWith('/tools/sync-agent-app-performance-standard.mjs');
if (isMain) {
  runCli();
}
