#!/usr/bin/env node

/**
 * Enforce one React runtime per browser build and one React ownership model per workspace.
 *
 * Authority: APP_PC_ARCHITECTURE_SPEC.md §2.0.1 (no package-specifier aliases),
 * APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md §2 (application roots own their runtime).
 *
 * Rules
 *   A. A library package (anything that is not an application root) must not declare
 *      `react` / `react-dom` in `dependencies`. The application owns the concrete version;
 *      libraries declare the supported range in `peerDependencies`. A private dependency is
 *      what lets a bundle carry two React instances.
 *   B. Every browser application root with a Vite config must declare
 *      `resolve.dedupe` containing `react` and `react-dom`, so every importer (including
 *      source-linked workspace packages) resolves one copy.
 *   C. A workspace lockfile must not resolve more than one React version.
 *   D. With `--dist`, the newest emitted browser bundle must not carry more than one
 *      React runtime (measured by `react.transitional.element` symbol definitions).
 *
 * Usage: node tools/check-react-single-instance.mjs --root <repository-root> [--dist]
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.vite', '.turbo',
  '.cache', 'target', 'out', '.output', 'vendor',
]);
const VITE_CONFIG_NAMES = new Set(['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs', 'vite.config.cjs']);
const ELEMENT_SYMBOL = 'react.transitional.element';
const HEALTHY_SYMBOL_COUNT = 3; // react + react-dom + react/jsx-runtime each define it once

const { values } = parseArgs({
  options: {
    root: { type: 'string', default: '.' },
    dist: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (values.help) {
  console.log('Usage: node tools/check-react-single-instance.mjs --root <repository-root> [--dist]');
  process.exit(0);
}

const repositoryRoot = path.resolve(values.root);
const violations = [];

if (!fs.existsSync(repositoryRoot)) {
  console.error(`check-react-single-instance: root does not exist: ${repositoryRoot}`);
  process.exit(1);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Collect every authored package.json in the workspace (node_modules excluded). */
function collectPackages(dir, depth, found) {
  if (depth > 6) {
    return;
  }
  const pkgPath = path.join(dir, 'package.json');
  if (isFile(pkgPath)) {
    const pkg = readJson(pkgPath);
    if (pkg) {
      found.push({ dir, pkg });
    }
  }
  for (const entry of readDir(dir)) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) {
      continue;
    }
    collectPackages(path.join(dir, entry.name), depth + 1, found);
  }
}

const packages = [];
collectPackages(repositoryRoot, 0, packages);

/** An application root owns the renderer entry (index.html) or the application manifest. */
function isApplicationRoot(dir) {
  return isFile(path.join(dir, 'index.html')) || isFile(path.join(dir, 'agent.app.config.json'));
}

/**
 * Backups, vendored upstream trees, and test fixtures are not deployable application roots.
 * Their configs are never built for release and must not be forced into this policy.
 */
function isNonDeployableTree(dir) {
  const relative = path.relative(repositoryRoot, dir).replaceAll('\\', '/');
  return /(^|\/)(backup|backups|external|vendor|third_party)(\/|$)/u.test(relative)
    || /(^|\/)tests?\/fixtures?(\/|$)/u.test(relative);
}

function viteConfigOf(dir) {
  return readDir(dir).map((entry) => entry.name).find((name) => VITE_CONFIG_NAMES.has(name)) ?? null;
}

/**
 * `resolve.dedupe` is either an inline array or a named constant imported from a local module.
 * Resolve both shapes to the list of package names it pins.
 */
function resolveDedupeNames(configPath) {
  const text = fs.readFileSync(configPath, 'utf8');
  const inline = text.match(/dedupe\s*:\s*\[([\s\S]*?)\]/u);
  if (inline) {
    return [...inline[1].matchAll(/['"`]([^'"`]+)['"`]/gu)].map((match) => match[1]);
  }
  const identifier = text.match(/dedupe\s*:\s*([A-Za-z_$][\w$]*)\s*[,}]/u);
  if (!identifier) {
    return [];
  }
  const constantName = identifier[1];
  const configDir = path.dirname(configPath);
  const names = new Set();
  const visitLocalModule = (modulePath) => {
    if (!isFile(modulePath)) {
      return;
    }
    const moduleText = fs.readFileSync(modulePath, 'utf8');
    const assignment = moduleText.match(new RegExp(`(?:const|let|var)\\s+${constantName}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'u'));
    if (!assignment) {
      return;
    }
    for (const match of assignment[1].matchAll(/['"`]([^'"`]+)['"`]/gu)) {
      names.add(match[1]);
    }
  };
  for (const match of text.matchAll(/from\s+['"](\.[^'"]+)['"]/gu)) {
    const specifier = match[1];
    const base = path.resolve(configDir, specifier);
    visitLocalModule(base);
    if (!path.extname(base)) {
      for (const suffix of ['.mjs', '.js', '.ts', '.mts']) {
        visitLocalModule(`${base}${suffix}`);
      }
    }
  }
  return [...names];
}

// Rule A — library packages must not own the React runtime.
// Rule B — every browser application root pins one React via dedupe.
for (const { dir, pkg } of packages) {
  const relative = path.relative(repositoryRoot, dir).replaceAll('\\', '/') || '.';
  const dependencies = pkg.dependencies ?? {};
  const ownsReact = Boolean(dependencies.react || dependencies['react-dom']);
  const applicationRoot = isApplicationRoot(dir) && !isNonDeployableTree(dir);

  if (ownsReact && !applicationRoot && !isNonDeployableTree(dir)) {
    violations.push(
      `${relative}: library "${pkg.name ?? '?'}" declares `
      + `${[dependencies.react ? 'react' : null, dependencies['react-dom'] ? 'react-dom' : null].filter(Boolean).join(' + ')} `
      + 'in dependencies — libraries must declare the supported range in peerDependencies and let the application own the version',
    );
  }

  if (applicationRoot) {
    const config = viteConfigOf(dir);
    if (config) {
      const dedupe = resolveDedupeNames(path.join(dir, config));
      for (const required of ['react', 'react-dom']) {
        if (!dedupe.includes(required)) {
          violations.push(
            `${relative}/${config}: resolve.dedupe is missing "${required}" — two React instances break every hook in the second copy`,
          );
        }
      }
    }
  }
}

/**
 * A repository that still hosts a React 18 application is a deliberate separate migration;
 * its lockfile legitimately resolves both React lines until that application is migrated.
 */
const hostsReact18Application = packages.some(({ dir, pkg }) => {
  if (!isApplicationRoot(dir) || isNonDeployableTree(dir)) {
    return false;
  }
  const spec = pkg.dependencies?.react ?? pkg.devDependencies?.react;
  return Boolean(spec && /^[\^~]?18\./u.test(String(spec)));
});

// Rule C — one React version per workspace lockfile.
const lockPath = path.join(repositoryRoot, 'pnpm-lock.yaml');
if (isFile(lockPath) && !hostsReact18Application) {
  const lock = fs.readFileSync(lockPath, 'utf8');
  const versions = new Set();
  // Snapshot keys only: an override key (`react@19.2.4: 19.3.1`) pins a range, it does not resolve one.
  for (const match of lock.matchAll(/^ {2}react@([\d.]+)(?:\([^)]*\))?:\s*$/gmu)) {
    versions.add(match[1]);
  }
  if (versions.size > 1) {
    violations.push(
      `pnpm-lock.yaml resolves ${versions.size} React versions `
      + `(${[...versions].sort().join(', ')}) — pin one version in the workspace catalog`,
    );
  }
}

// Rule D — the emitted bundle carries one React instance.
if (values.dist) {
  const candidates = [];
  const walk = (dir, depth) => {
    if (depth > 6) {
      return;
    }
    for (const entry of readDir(dir)) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!entry.name.endsWith('.js')) {
        continue;
      }
      let size = 0;
      try {
        size = fs.statSync(full).size;
      } catch {
        continue;
      }
      if (size > 40_000) {
        candidates.push({ full, size, mtime: fs.statSync(full).mtimeMs });
      }
    }
  };
  walk(path.join(repositoryRoot, 'dist'), 0);
  const newest = candidates.sort((a, b) => b.mtime - a.mtime)[0];
  if (newest) {
    const text = fs.readFileSync(newest.full, 'utf8');
    let count = 0;
    let index = 0;
    while ((index = text.indexOf(ELEMENT_SYMBOL, index)) !== -1) {
      count += 1;
      index += ELEMENT_SYMBOL.length;
    }
    if (count > HEALTHY_SYMBOL_COUNT) {
      violations.push(
        `${path.relative(repositoryRoot, newest.full)} defines ${ELEMENT_SYMBOL} ${count} times `
        + `(expected ${HEALTHY_SYMBOL_COUNT}) — the bundle carries more than one React runtime`,
      );
    }
  }
}

if (violations.length > 0) {
  console.error(`check-react-single-instance: ${violations.length} violation(s) in ${repositoryRoot}`);
  for (const violation of violations) {
    console.error(`  - ${violation}`);
  }
  process.exitCode = 1;
} else {
  console.log(`check-react-single-instance: OK (${packages.length} package(s) checked in ${repositoryRoot})`);
}
