// Frontend-only independent `-admin` / `-portal` modules
// (MODULE_SPEC.md section 4.3).
//
// An independent module whose repository name starts with `sdkwork-` and
// ends with `-admin` or `-portal` (for example `sdkwork-enterprise-admin`,
// `sdkwork-birdcoder2-portal`) is a frontend application module: it owns
// browser/app surfaces and consumes the owning domain's backend-api / app-api
// through generated SDKs. It MUST NOT author a Rust backend of its own — no
// Cargo workspace, no `crates/` or `services/` trees, no route, assembly,
// service, repository, or database-host crates, and no backend API
// implementation. The backend belongs to the owning domain repository (or the
// gateway-integrated assembly); a missing operation is fixed there and the
// SDK is regenerated, never worked around with a local Rust server.
//
// This library is the machine-readable half of that rule. It is deliberately
// narrow: it only fires on repository roots named
// `^sdkwork-(?:.+-)?(admin|portal)$` (the standard applies only to `sdkwork-`
// projects), and it only flags authored Rust surface — Cargo manifests,
// workspace locks, and Rust sources in backend trees. Generated SDK output
// (`generated/` trees), dependency caches, and read-only upstream trees are
// never findings. A pre-existing Rust backend in a classified repository is
// debt, not precedent: it is exempt only through
// `specs/frontend-only-no-rust-backend.allow.json` entries that carry a
// written reason, and an entry that matches nothing is itself a finding so
// the allowlist cannot silently go stale.

import fs from 'node:fs';
import path from 'node:path';

/** Repository-local exception register read by this check (MODULE_SPEC §4.3.3). */
export const FRONTEND_ONLY_ALLOW_PATH = 'specs/frontend-only-no-rust-backend.allow.json';

/**
 * Independent-module names in scope: `sdkwork-` prefixed projects ending in
 * `-admin` or `-portal`. The standard applies only to `sdkwork-` projects, so
 * a non-prefixed `foo-admin` repository is never classified by this rule.
 */
const FRONTEND_ONLY_NAME = /^sdkwork-(?:.+-)?(admin|portal)$/;

/** Directories never scanned: VCS, dependency stores, build output, upstream. */
const EXCLUDED_SEGMENTS = new Set([
  '.cache',
  '.git',
  '.next',
  '.pnpm',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'external',
  'node_modules',
  'out',
  'target',
  'third-party',
  'third_party',
  'vendor',
]);

/** Top-level trees that are Rust backend territory wherever they appear. */
const BACKEND_TREE_SEGMENTS = new Set(['backend', 'crates', 'server', 'services']);

/**
 * Whether a repository/module basename is an independent frontend-only
 * `-admin` / `-portal` module under MODULE_SPEC §4.3.1.
 *
 * @param {string} name basename of the candidate root
 * @returns {boolean}
 */
export function isFrontendOnlyModuleName(name) {
  return typeof name === 'string' && FRONTEND_ONLY_NAME.test(name);
}

/**
 * Classify a candidate root by its basename.
 *
 * @param {string} root absolute or relative root path
 * @returns {{ name: string, inScope: boolean }}
 */
export function classifyFrontendOnlyRoot(root) {
  const name = path.basename(path.resolve(root));
  return { name, inScope: isFrontendOnlyModuleName(name) };
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function walkFiles(dir, root, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (EXCLUDED_SEGMENTS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, root, out);
    } else if (entry.isFile()) {
      out.push(toPosix(path.relative(root, full)));
    }
  }
}

function isGeneratedPath(rel) {
  return rel.split('/').includes('generated');
}

function isBackendTreeSource(rel) {
  const segments = rel.split('/');
  return (
    segments.some((segment) => BACKEND_TREE_SEGMENTS.has(segment)) ||
    segments.includes('src-tauri')
  );
}

function collectRustSurface(root) {
  const files = [];
  walkFiles(root, root, files);
  const findings = [];
  for (const rel of files.sort()) {
    if (isGeneratedPath(rel)) continue;
    if (rel === 'Cargo.toml' || rel.endsWith('/Cargo.toml')) {
      findings.push({ path: rel, kind: 'cargo-manifest' });
    } else if (rel === 'Cargo.lock' || rel.endsWith('/Cargo.lock')) {
      findings.push({ path: rel, kind: 'cargo-lock' });
    } else if (rel.endsWith('.rs') && isBackendTreeSource(rel)) {
      findings.push({ path: rel, kind: 'rust-source' });
    }
  }
  return findings;
}

function readAllowlist(root) {
  const allowPath = path.join(root, ...FRONTEND_ONLY_ALLOW_PATH.split('/'));
  if (!fs.existsSync(allowPath)) return { entries: [], issues: [] };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(allowPath, 'utf8'));
  } catch (error) {
    return {
      entries: [],
      issues: [
        {
          path: FRONTEND_ONLY_ALLOW_PATH,
          kind: 'allowlist-invalid',
          message: `exception register is not valid JSON: ${error.message}`,
        },
      ],
    };
  }
  const raw = Array.isArray(parsed?.allow) ? parsed.allow : null;
  if (!raw) {
    return {
      entries: [],
      issues: [
        {
          path: FRONTEND_ONLY_ALLOW_PATH,
          kind: 'allowlist-invalid',
          message: 'exception register must be an object with an "allow" array',
        },
      ],
    };
  }
  const entries = [];
  const issues = [];
  for (const [index, entry] of raw.entries()) {
    const entryPath = typeof entry?.path === 'string' ? entry.path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '') : '';
    const reason = typeof entry?.reason === 'string' ? entry.reason.trim() : '';
    if (!entryPath) {
      issues.push({
        path: FRONTEND_ONLY_ALLOW_PATH,
        kind: 'allowlist-invalid',
        message: `allow[${index}] has no usable "path"`,
      });
      continue;
    }
    if (!reason) {
      issues.push({
        path: FRONTEND_ONLY_ALLOW_PATH,
        kind: 'allowlist-missing-reason',
        message: `allow entry "${entryPath}" has no written reason; an exception without a reason is not an exception`,
      });
      continue;
    }
    entries.push({ path: entryPath, reason });
  }
  return { entries, issues };
}

function matchesAllowlist(findingPath, entryPath) {
  return findingPath === entryPath || findingPath.startsWith(`${entryPath}/`);
}

const KIND_GUIDANCE = {
  'cargo-lock':
    'remove the Cargo workspace lock; this module owns no Rust workspace (MODULE_SPEC §4.3.2)',
  'cargo-manifest':
    'authored Cargo manifests are forbidden here; consume the owning domain backend through its generated SDK instead (MODULE_SPEC §4.3.2)',
  'rust-source':
    'authored Rust backend source is forbidden here; move the behavior to the owning domain repository (MODULE_SPEC §4.3.2)',
};

/**
 * Validate one candidate root. Out-of-classification roots (including every
 * non-`sdkwork-` project) always return no issues.
 *
 * @param {string} root repository/module root to validate
 * @returns {Array<{ path: string, kind: string, message: string }>}
 */
export function validateFrontendOnlyNoRustBackend(root) {
  const absRoot = path.resolve(root);
  if (!classifyFrontendOnlyRoot(absRoot).inScope) return [];

  const findings = collectRustSurface(absRoot);
  const { entries, issues } = readAllowlist(absRoot);
  const usedEntries = new Set();

  for (const finding of findings) {
    const entryIndex = entries.findIndex((entry) => matchesAllowlist(finding.path, entry.path));
    if (entryIndex >= 0) {
      usedEntries.add(entryIndex);
      continue;
    }
    issues.push({
      path: finding.path,
      kind: finding.kind,
      message: KIND_GUIDANCE[finding.kind] ?? finding.kind,
    });
  }

  for (const [index, entry] of entries.entries()) {
    if (!usedEntries.has(index)) {
      issues.push({
        path: FRONTEND_ONLY_ALLOW_PATH,
        kind: 'allowlist-unused',
        message: `allow entry "${entry.path}" matches no Rust surface; remove the stale exception`,
      });
    }
  }

  return issues.sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}
