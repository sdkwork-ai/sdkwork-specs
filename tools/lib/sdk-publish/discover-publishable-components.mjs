/**
 * Dynamic discovery of publishable React component libraries.
 *
 * A package is a publishable React component library when ALL of these hold:
 *   - it lives at a repository top level (`<repo>/<pkg>`) or in `<repo>/packages/<pkg>`
 *     (never under `apps/`, `sdks/`, `plugins/`, `services/`, `examples/`, ...);
 *   - `package.json#name` is scoped `@sdkwork/*`;
 *   - it is not `private: true`;
 *   - it declares `react` or `react-dom` in `peerDependencies`, or its name
 *     carries a `react` token;
 *   - it exposes an entry (`exports` or `main`).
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

/** Directories under a repository root that never hold publishable libraries. */
const NON_LIBRARY_DIRS = new Set([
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
  'scripts',
  'bin',
  'docs',
  'etc',
  'config',
  'node_modules',
  'dist',
  'build',
  'target',
  'coverage',
  'vendor',
  'third_party',
  'packages',
]);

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
 *
 * @param {string} workspaceRoot
 * @returns {PublishableComponent[]}
 */
export function discoverPublishableComponents(workspaceRoot) {
  /** @type {Map<string, PublishableComponent>} */
  const byName = new Map();

  for (const repoRoot of listWorkspaceRepos(workspaceRoot)) {
    const repoName = path.basename(repoRoot);
    for (const baseDir of [repoRoot, path.join(repoRoot, 'packages')]) {
      let entries;
      try {
        entries = fs.readdirSync(baseDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.') || NON_LIBRARY_DIRS.has(entry.name)) continue;
        const pkgRoot = path.join(baseDir, entry.name);
        const pkgJsonPath = path.join(pkgRoot, 'package.json');
        const pkg = readJson(pkgJsonPath);
        if (!isPublishableReactLibrary(pkg)) continue;
        if (!byName.has(pkg.name)) {
          byName.set(pkg.name, {
            kind: 'component',
            repoRoot,
            repoName,
            familyRoot: pkgRoot,
            sdkFamily: pkg.name,
            familyStem: entry.name,
            language: 'typescript',
            languageRoot: pkgRoot,
            manifestPath: pkgJsonPath,
            manifest: pkg,
            manifestDriven: true,
          });
        }
      }
    }
  }

  return [...byName.values()].sort((a, b) => {
    const r = a.repoName.localeCompare(b.repoName);
    if (r !== 0) return r;
    return a.sdkFamily.localeCompare(b.sdkFamily);
  });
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
