/**
 * Publish plan: workspace package index, dependency closure and ordering.
 *
 * The plan answers three questions before anything is built or published:
 *   1. Which workspace `@sdkwork/*` packages are needed at runtime by the
 *      selected SDK / React component packages? (dependency closure)
 *   2. Is every needed runtime dependency actually publishable? A runtime
 *      dependency on a `private: true` or missing package is a hard error,
 *      because the published tarball would not install on any other machine.
 *   3. In what order must packages be published so that every dependency is
 *      already on the registry when its dependents are published?
 *
 * Authority: PACKAGE_PUBLISH_SPEC.md §4-§6.
 */
import fs from 'node:fs';
import path from 'node:path';

import { listWorkspaceRepos } from '../app-sdk-consumer-import-patterns.mjs';
import { readJson, toDisplayPath } from './util.mjs';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  '.turbo',
  '.workbuddy',
  'vendor',
  'third_party',
]);

const WORKSPACE_PROTOCOL = /^(workspace|catalog|file|link|portal|patch):/;

/**
 * Index every `@sdkwork/*` package in the workspace by package name.
 *
 * @param {string} workspaceRoot
 * @returns {Map<string, { packageRoot: string, pkg: object, repoName: string, repoRoot: string }>}
 */
export function buildWorkspacePackageIndex(workspaceRoot) {
  const index = new Map();

  /**
   * @param {string} dir
   * @param {number} depth
   * @param {string} repoRoot
   * @param {string} repoName
   */
  function walk(dir, depth, repoRoot, repoName) {
    if (depth > 6) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const child = path.join(dir, entry.name);
      const pkgJsonPath = path.join(child, 'package.json');
      if (fs.existsSync(pkgJsonPath)) {
        const pkg = readJson(pkgJsonPath);
        if (pkg && typeof pkg.name === 'string' && pkg.name.startsWith('@sdkwork/')) {
          const existing = index.get(pkg.name);
          const candidate = { packageRoot: child, pkg, repoName, repoRoot };
          // Prefer the public copy when the same name exists twice.
          if (!existing || (existing.pkg.private === true && pkg.private !== true)) {
            index.set(pkg.name, candidate);
          }
        }
      }
      walk(child, depth + 1, repoRoot, repoName);
    }
  }

  for (const repoRoot of listWorkspaceRepos(workspaceRoot)) {
    walk(repoRoot, 0, repoRoot, path.basename(repoRoot));
  }
  return index;
}

/**
 * Resolve the publishable package.json backing a plan item.
 *
 * @param {object} item
 * @returns {{ packageRoot: string, packageJsonPath: string, pkg: object } | null}
 */
export function resolveItemPackage(item) {
  if (item.kind === 'component' || item.kind === 'dependency') {
    const packageRoot = item.languageRoot ?? item.familyRoot;
    const packageJsonPath = path.join(packageRoot, 'package.json');
    const pkg = readJson(packageJsonPath);
    return pkg ? { packageRoot, packageJsonPath, pkg } : null;
  }

  // SDK family: TypeScript consumer package lives at composedRoot or <stem>-typescript.
  if (item.language !== 'typescript') return null;
  const stem = path.basename(item.familyRoot);
  const candidates = [
    item.manifest?.typescript?.composedRoot ? path.join(item.familyRoot, item.manifest.typescript.composedRoot) : null,
    path.join(item.familyRoot, `${stem}-typescript`),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const packageJsonPath = path.join(candidate, 'package.json');
    const pkg = readJson(packageJsonPath);
    if (pkg && pkg.name && pkg.name.startsWith('@sdkwork/') && !String(pkg.name).endsWith('-generated-typescript')) {
      return { packageRoot: candidate, packageJsonPath, pkg };
    }
  }
  return null;
}

/**
 * Whether a dependency specifier still points at the local workspace.
 * After `pnpm pack` these must all be rewritten to concrete versions.
 * @param {string} spec
 */
export function isWorkspaceSpecifier(spec) {
  return WORKSPACE_PROTOCOL.test(String(spec ?? '').trim());
}

/**
 * Collect runtime dependencies of a package manifest that target `@sdkwork/*`.
 * @param {object} pkg
 * @returns {Array<[string, string]>}
 */
export function workspaceRuntimeDeps(pkg) {
  const merged = { ...(pkg.dependencies ?? {}), ...(pkg.optionalDependencies ?? {}) };
  return Object.entries(merged).filter(([name]) => name.startsWith('@sdkwork/'));
}

/**
 * Expand selected items with the workspace packages their runtime dependencies
 * require, and report every dependency that cannot be published.
 *
 * @param {{ items: object[], index: Map<string, any> }} params
 * @returns {{ items: object[], additions: object[], errors: string[] }}
 */
export function expandDependencyClosure({ items, index }) {
  const byName = new Map();
  for (const item of items) {
    const resolved = resolveItemPackage(item);
    const name = resolved?.pkg?.name ?? item.packageName ?? item.sdkFamily;
    if (name) byName.set(name, item);
  }

  const queue = [...items];
  const additions = [];
  const errors = [];

  while (queue.length > 0) {
    const item = queue.shift();
    const resolved = resolveItemPackage(item);
    if (!resolved) continue;
    const ownerLabel = resolved.pkg.name ?? item.sdkFamily;

    for (const [depName, spec] of workspaceRuntimeDeps(resolved.pkg)) {
      if (!isWorkspaceSpecifier(spec)) continue; // concrete version -> registry resolution
      const located = index.get(depName);
      if (!located) {
        errors.push(`${ownerLabel}: runtime dependency ${depName}@${spec} is not present in the workspace`);
        continue;
      }
      if (located.pkg.private === true) {
        errors.push(
          `${ownerLabel}: runtime dependency ${depName}@${spec} resolves to private package at ` +
          `${toDisplayPath(located.packageRoot)}; published consumers cannot install it. ` +
          'Move build/test-only usage to devDependencies, or make the package publishable.',
        );
        continue;
      }
      if (byName.has(depName)) continue;
      const depItem = {
        kind: 'dependency',
        repoRoot: located.repoRoot,
        repoName: located.repoName,
        familyRoot: located.packageRoot,
        sdkFamily: depName,
        familyStem: path.basename(located.packageRoot),
        language: 'typescript',
        languageRoot: located.packageRoot,
        manifestPath: path.join(located.packageRoot, 'package.json'),
        manifest: located.pkg,
        manifestDriven: true,
        packageName: depName,
      };
      byName.set(depName, depItem);
      additions.push(depItem);
      queue.push(depItem);
    }
  }

  return { items: [...items, ...additions], additions, errors };
}

/**
 * Topologically order plan items so dependencies are published first.
 * Ties keep the incoming order (SDK/component discovery order).
 *
 * @param {object[]} items
 * @returns {{ ordered: object[], errors: string[] }}
 */
export function orderPlan(items) {
  const entries = items.map((item) => {
    const resolved = resolveItemPackage(item);
    // Non-TypeScript language roots share an SDK family stem; key them by
    // their unique language root so they are never collapsed into one entry.
    const key = resolved?.pkg?.name
      ? `pkg:${resolved.pkg.name}`
      : `item:${item.repoName}:${item.sdkFamily}:${item.language}:${item.languageRoot}`;
    return { item, key, name: resolved?.pkg?.name, pkg: resolved?.pkg };
  });
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const keyByName = new Map();
  for (const entry of entries) {
    if (entry.name) keyByName.set(entry.name, entry.key);
  }
  /** @type {Map<string, Set<string>>} key -> dependency keys inside the plan */
  const edges = new Map();
  for (const entry of entries) {
    const deps = new Set();
    if (entry.pkg) {
      for (const [depName] of workspaceRuntimeDeps(entry.pkg)) {
        const depKey = keyByName.get(depName);
        if (depKey && depKey !== entry.key) deps.add(depKey);
      }
    }
    edges.set(entry.key, deps);
  }

  const ordered = [];
  const state = new Map(); // 0 visiting, 1 done
  const errors = [];

  /** @param {string} key @param {string[]} trail */
  function visit(key, trail) {
    const mark = state.get(key);
    if (mark === 1) return;
    if (mark === 0) {
      const cycleStart = trail.indexOf(key);
      const labelOf = (k) => byKey.get(k)?.name ?? byKey.get(k)?.item?.sdkFamily ?? k;
      const cycle = [...trail.slice(cycleStart), key].map(labelOf).join(' -> ');
      errors.push(`publish dependency cycle: ${cycle}`);
      return;
    }
    state.set(key, 0);
    for (const dep of edges.get(key) ?? []) visit(dep, [...trail, key]);
    state.set(key, 1);
    ordered.push(byKey.get(key).item);
  }

  for (const entry of entries) visit(entry.key, []);
  return { ordered, errors };
}

/**
 * Convenience wrapper: index + closure + ordering.
 *
 * @param {{ workspaceRoot: string, items: object[] }} params
 */
export function buildPublishPlan({ workspaceRoot, items }) {
  const index = buildWorkspacePackageIndex(workspaceRoot);
  const closure = expandDependencyClosure({ items, index });
  const ordering = orderPlan(closure.items);
  return {
    index,
    items: ordering.ordered,
    additions: closure.additions,
    errors: [...closure.errors, ...ordering.errors],
  };
}
