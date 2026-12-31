/**
 * Dynamic discovery of publishable React component libraries.
 *
 * A package is a publishable React component library when ALL of these hold:
 *   - `package.json#name` is scoped `@sdkwork/*`;
 *   - it is not `private: true`;
 *   - it declares `react` or `react-dom` in `peerDependencies` (or carries a
 *     `react` token in its name together with a React runtime dependency);
 *   - it exposes an entry (`exports`, `main`, or `module`);
 *   - it is a workspace library package, i.e. at `<repo>/<pkg>`,
 *     `<repo>/packages/**\/<pkg>`, or `<repo>/<container>/packages/**\/<pkg>`.
 *     Application-internal directories (`apps/`, `sdks/`, `plugins/`,
 *     `services/`, `examples/`, `tests/`, ...) are never scanned.
 *
 * Discovery is purely filesystem-driven: adding a new repository/package makes it
 * appear on the next run; deleting the package or repository removes it.
 *
 * Authority: PACKAGE_PUBLISH_SPEC.md §3, PNPM_WORKSPACE_DEPENDENCY_SPEC.md §2.
 */
import fs from 'node:fs';
import path from 'node:path';

import { listWorkspaceRepos } from '../app-sdk-consumer-import-patterns.mjs';
import { readJson, toDisplayPath } from './util.mjs';

/** Directories that never hold publishable component libraries and are not traversed. */
const PRUNE_DIRS = new Set([
  'apps',
  'sdks',
  'plugins',
  'services',
  'service',
  'deployments',
  'examples',
  'example',
  'tests',
  'test',
  '__tests__',
  '__mocks__',
  'scripts',
  'bin',
  'docs',
  'etc',
  'config',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  'vendor',
  'third_party',
  'src',
  'lib',
  'public',
  'static',
  'assets',
]);

/** Hard cap on nested `packages/` traversal depth inside one repository. */
const MAX_PACKAGE_TREE_DEPTH = 5;

/**
 * @typedef {Object} PublishableComponent
 * @property {'component'} kind
 * @property {string} repoRoot
 * @property {string} repoName
 * @property {string} familyRoot       - package root (absolute)
 * @property {string} sdkFamily        - npm package name
 * @property {string} familyStem       - directory name
 * @property {'typescript'} language
 * @property {string} languageRoot
 * @property {string} manifestPath     - package.json path
 * @property {object} manifest         - parsed package.json
 * @property {boolean} manifestDriven
 */

/**
 * @param {string} workspaceRoot
 * @returns {PublishableComponent[]}
 */
export function discoverPublishableComponents(workspaceRoot) {
  /** @type {Map<string, PublishableComponent>} */
  const byName = new Map();

  for (const repoRoot of listWorkspaceRepos(workspaceRoot)) {
    const repoName = path.basename(repoRoot);

    /**
     * @param {string} pkgRoot
     * @param {object} pkg
     */
    const register = (pkgRoot, pkg) => {
      if (!isPublishableReactLibrary(pkg)) return;
      if (byName.has(pkg.name)) return;
      byName.set(pkg.name, {
        kind: 'component',
        repoRoot,
        repoName,
        familyRoot: pkgRoot,
        sdkFamily: pkg.name,
        familyStem: path.basename(pkgRoot),
        language: 'typescript',
        languageRoot: pkgRoot,
        manifestPath: path.join(pkgRoot, 'package.json'),
        manifest: pkg,
        manifestDriven: true,
      });
    };

    /**
     * Traverse a `packages/` tree, which may contain group directories
     * (`packages/common/rpc/<pkg>`), direct packages (`packages/<pkg>`), or
     * nested workspace containers (`<pkg>/packages/<subpkg>`).
     *
     * @param {string} dir
     * @param {number} depth
     */
    const scanPackagesTree = (dir, depth) => {
      if (depth > MAX_PACKAGE_TREE_DEPTH) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || PRUNE_DIRS.has(entry.name)) continue;
        const child = path.join(dir, entry.name);
        const pkg = readJson(path.join(child, 'package.json'));
        if (pkg) {
          register(child, pkg);
          const nestedPackages = path.join(child, 'packages');
          if (isDirectory(nestedPackages)) scanPackagesTree(nestedPackages, depth + 1);
          continue;
        }
        scanPackagesTree(child, depth + 1);
      }
    };

    let topEntries;
    try {
      topEntries = fs.readdirSync(repoRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of topEntries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || PRUNE_DIRS.has(entry.name)) continue;
      const child = path.join(repoRoot, entry.name);
      if (entry.name === 'packages') {
        scanPackagesTree(child, 0);
        continue;
      }
      const pkg = readJson(path.join(child, 'package.json'));
      if (pkg) register(child, pkg);
      // A workspace package or container directory may own a nested `packages/` tree.
      const nestedPackages = path.join(child, 'packages');
      if (isDirectory(nestedPackages)) scanPackagesTree(nestedPackages, 0);
    }
  }

  return [...byName.values()].sort((a, b) => {
    const r = a.repoName.localeCompare(b.repoName);
    if (r !== 0) return r;
    return a.sdkFamily.localeCompare(b.sdkFamily);
  });
}

/** @param {string} dir */
function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {object | null} pkg
 * @returns {boolean}
 */
export function isPublishableReactLibrary(pkg) {
  if (!pkg || typeof pkg.name !== 'string') return false;
  if (!pkg.name.startsWith('@sdkwork/')) return false;
  if (pkg.private === true) return false;
  if (!pkg.exports && !pkg.main && !pkg.module) return false;

  const peers = pkg.peerDependencies ?? {};
  const deps = pkg.dependencies ?? {};
  const hasReactPeer = Boolean(peers.react || peers['react-dom']);
  const hasReactToken = /(^|[-/])react([-/]|$)/.test(pkg.name);
  const hasReactRuntime = Boolean(deps.react || deps['react-dom']);
  return hasReactPeer || (hasReactToken && hasReactRuntime);
}

/**
 * Human-readable descriptor used by `--list`.
 * @param {PublishableComponent} item
 */
export function describePublishableComponent(item) {
  const version = item.manifest?.version ?? '0.0.0';
  return `${item.repoName}/${item.sdkFamily}@${version} [react-component] @ ${toDisplayPath(item.languageRoot)}`;
}
