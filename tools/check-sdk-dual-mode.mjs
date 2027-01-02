#!/usr/bin/env node
/**
 * Dual-mode SDK packaging contract check.
 *
 * Local development and npm consumption intentionally use different manifests:
 * workspace sources address src/composed TypeScript, while a published tarball
 * must expose built dist JS/declarations with no workspace links. This check
 * validates both sides structurally for every public TypeScript SDK.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { discoverPublishableSdks, filterPublishable } from './lib/sdk-publish/discover-publishable-sdks.mjs';
import { getPublisher } from './lib/sdk-publish/publisher-registry.mjs';
import { readJson } from './lib/sdk-publish/util.mjs';
import {
  prepareComposedReleasePackageJson,
  requiresComposedReleaseBuild,
} from './lib/sdk-publish/composed-release.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WORKSPACE = path.resolve(SPECS_ROOT, '..');

function collectTargets(pkg) {
  const targets = [];
  for (const field of ['main', 'module', 'types', 'typings']) {
    if (typeof pkg?.[field] === 'string') targets.push({ field, target: pkg[field] });
  }
  const walk = (value, field) => {
    if (typeof value === 'string') targets.push({ field, target: value });
    else if (Array.isArray(value)) for (const item of value) walk(item, field);
    else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) walk(item, `${field}.${key}`);
    }
  };
  if (pkg?.exports !== undefined) walk(pkg.exports, 'exports');
  return targets;
}

function targetExists(packageRoot, target) {
  const clean = String(target).split('?')[0].replace(/^\.\//u, '');
  if (clean.includes('*')) {
    const prefix = clean.slice(0, clean.indexOf('*'));
    const directory = path.resolve(packageRoot, path.dirname(prefix));
    try {
      return fs.readdirSync(directory).length > 0;
    } catch {
      return false;
    }
  }
  return fs.existsSync(path.resolve(packageRoot, clean));
}

function isTypeScriptEntry(target) {
  return /\.(?:ts|tsx|mts|cts)$/u.test(target) && !/\.d\.(?:ts|mts|cts)$/u.test(target);
}

function importedLocalModuleExists(sourceFile, specifier) {
  const base = path.resolve(path.dirname(sourceFile), specifier);
  const ext = path.extname(base).toLowerCase();
  const sourceExtension = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'].includes(ext);
  const stem = sourceExtension ? base.slice(0, -ext.length) : base;
  const candidates = [
    base,
    `${stem}.ts`, `${stem}.tsx`, `${stem}.d.ts`, `${stem}.js`, `${stem}.mjs`, `${stem}.cjs`, `${stem}.json`,
    path.join(stem, 'index.ts'), path.join(stem, 'index.tsx'), path.join(stem, 'index.d.ts'), path.join(stem, 'index.js'),
  ];
  return candidates.some((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
}

function walkSourceFiles(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'generated', 'tests', '__tests__'].includes(entry.name)) continue;
      walkSourceFiles(fullPath, out);
    } else if (entry.isFile() && /\.(?:ts|tsx)$/u.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(fullPath);
    }
  }
  return out;
}

/** @param {string} workspace */
export function checkSdkDualMode(workspace = DEFAULT_WORKSPACE) {
  const publisher = getPublisher('typescript');
  const discovered = filterPublishable(discoverPublishableSdks(workspace), { language: 'typescript' });
  const violations = [];
  let checked = 0;

  for (const item of discovered) {
    const detected = publisher.detect(item.familyRoot, item.manifest);
    if (!detected) continue;
    const packageRoot = detected.packagePath;
    const pkg = readJson(path.join(packageRoot, 'package.json'));
    if (!pkg) continue;
    checked += 1;
    const hasBuildScript = typeof pkg.scripts?.build === 'string';
    const label = pkg.name ?? detected.packageName ?? item.sdkFamily;
    const add = (kind, file, message) => violations.push({ kind, packageName: label, repo: item.repoName, family: item.sdkFamily, file: path.join(packageRoot, file), message });

    const localTargets = collectTargets(pkg);
    if (localTargets.length === 0) add('local-entry-missing', 'package.json', 'package has no local entrypoints');
    for (const { field, target } of localTargets) {
      const isExportsField = field === 'exports' || field.startsWith('exports.');
      if (isExportsField && !String(target).startsWith('.')) {
        add('local-entry-non-relative', 'package.json', `${field} must use a local relative target, found ${target}`);
      }
      if (!targetExists(packageRoot, target) && !(hasBuildScript && !isTypeScriptEntry(target))) {
        add('local-target-missing', path.normalize(String(target).replace(/^\.\//u, '')), `local development entry ${field} points to a missing file: ${target}`);
      }
    }

    for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
      for (const [dependency, specifier] of Object.entries(pkg[section] ?? {})) {
        const text = String(specifier).trim();
        if (/^(?:file|link|portal|patch):/u.test(text) || /^\.{1,2}[\\/]/u.test(text) || /^[A-Za-z]:[\\/]/u.test(text)) {
          add('local-dependency-path', 'package.json', `${section}.${dependency} must not use a local filesystem path (${text})`);
        }
      }
    }

    if (requiresComposedReleaseBuild(pkg)) {
      const sourceFacade = path.join(packageRoot, 'src', 'index.ts');
      if (!fs.existsSync(sourceFacade)) {
        add('local-facade-missing', 'src/index.ts', 'source-first SDK requires src/index.ts for local development and release builds');
      }
      for (const directory of ['src', 'composed']) {
        for (const sourceFile of walkSourceFiles(path.join(packageRoot, directory))) {
          const source = fs.readFileSync(sourceFile, 'utf8');
          const importPattern = /(?:from\s*|import\s*\(?\s*)['"]([^'"]+)['"]/gu;
          for (const match of source.matchAll(importPattern)) {
            const specifier = match[1];
            if (!specifier.includes('/generated/')) continue;
            if (!importedLocalModuleExists(sourceFile, specifier)) {
              add(
                'local-generated-import-missing',
                path.relative(packageRoot, sourceFile),
                `source imports generated module that is missing: ${specifier}`,
              );
            }
          }
        }
      }
      const release = prepareComposedReleasePackageJson(pkg);
      const releaseTargets = collectTargets(release);
      for (const { field, target } of releaseTargets) {
        if (isTypeScriptEntry(target)) {
          add('release-entry-typescript', 'package.json', `release entry ${field} still points at TypeScript source: ${target}`);
        }
        if (!String(target).startsWith('./dist/') && !String(target).includes('/dist/')) {
          add('release-entry-not-dist', 'package.json', `release entry ${field} must target built dist output, found ${target}`);
        }
      }
      if (!Array.isArray(release.files) || !release.files.some((entry) => String(entry).replace(/\/$/u, '') === 'dist')) {
        add('release-files-missing-dist', 'package.json', 'release manifest must include dist in files');
      }
      for (const shipped of release.files ?? []) {
        const top = String(shipped).replace(/^\.\//u, '').split('/')[0];
        if (['src', 'composed', 'generated'].includes(top)) {
          add('release-ships-source-tree', 'package.json', `release files must not ship ${shipped}; consumers use built dist output`);
        }
      }
      if (!release.exports?.['.'] && !release.main) {
        add('release-root-missing', 'package.json', 'release manifest has no root export');
      }
    } else {
      for (const { field, target } of localTargets) {
        if (isTypeScriptEntry(target)) {
          add('release-entry-typescript', 'package.json', `dist-targeting package ${field} still points at TypeScript source: ${target}`);
        }
        if (!targetExists(packageRoot, target) && !hasBuildScript) {
          add('release-target-missing', path.normalize(String(target).replace(/^\.\//u, '')), `built entry ${field} is missing: ${target}`);
        }
      }
    }
  }

  return { ok: violations.length === 0, checked, violations };
}

function main() {
  const args = process.argv.slice(2);
  let workspace = DEFAULT_WORKSPACE;
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--workspace') { workspace = path.resolve(args[index + 1] ?? DEFAULT_WORKSPACE); index += 1; }
    else if (arg === '--json') json = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tools/check-sdk-dual-mode.mjs [--workspace <path>] [--json]');
      process.exit(0);
    } else {
      console.error(`unknown option: ${arg}`);
      process.exit(2);
    }
  }
  const result = checkSdkDualMode(workspace);
  if (json) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) console.log(`SDK dual-mode contract passed (${result.checked} package(s))`);
  else {
    console.error(`SDK dual-mode contract failed (${result.violations.length} violation(s)):`);
    for (const violation of result.violations) console.error(`- ${violation.packageName}: [${violation.kind}] ${violation.message}`);
  }
  process.exit(result.ok ? 0 : 1);
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMainModule) main();
