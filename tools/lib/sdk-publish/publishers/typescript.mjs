/**
 * TypeScript / npm publisher.
 *
 * Publishes the composed consumer SDK package or a React component library
 * (`@sdkwork/*`) to npmjs.com. Generated transport packages
 * (`*-generated-typescript` under `generated/server-openapi/`) are NEVER
 * published — see SDK_PACKAGE_NAMING_SPEC.md §1.1.
 *
 * Publish pipeline (PACKAGE_PUBLISH_SPEC.md §5):
 *   build -> pnpm pack -> validate packed tarball -> npm publish <tarball>
 *   -> registry verification -> optional fresh-machine install verification.
 *
 * Credentials: `NPM_TOKEN` (preferred) / `NODE_AUTH_TOKEN`. Falls back to a
 * logged-in `~/.npmrc` only when no env token is provided.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { bumpVersion, readJson, runCommand, toDisplayPath } from '../util.mjs';
import {
  checkDependencyAvailable,
  isVersionManifestVisible,
  isVersionPublished,
  NPM_REGISTRY_URL,
} from '../registry.mjs';
import { readPackageTarball } from '../tar.mjs';
import { findExtensionlessDtsSpecifiers } from '../dts-normalize.mjs';
import {
  buildComposedReleaseArtifacts,
  prepareComposedReleasePackageJson,
  requiresComposedReleaseBuild,
} from '../composed-release.mjs';

const SDKWORK_SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const SDKWORK_WORKSPACE_ROOT = path.resolve(SDKWORK_SPECS_ROOT, '..');
const requireFromHere = createRequire(import.meta.url);
let cachedTypeScript = null;
let cachedTypeScriptBin = null;

function loadTypeScript() {
  if (cachedTypeScript) return cachedTypeScript;
  const candidates = [
    path.join(SDKWORK_WORKSPACE_ROOT, 'sdkwork-sdk-generator', 'node_modules', 'typescript'),
    path.join(SDKWORK_WORKSPACE_ROOT, 'node_modules', 'typescript'),
  ];
  for (const candidate of candidates) {
    try {
      cachedTypeScript = requireFromHere(candidate);
      cachedTypeScriptBin = path.join(candidate, 'bin', 'tsc');
      return cachedTypeScript;
    } catch { /* try the next candidate */ }
  }
  throw new Error('TypeScript compiler is required for consumer verification (sdkwork-sdk-generator dependencies not found)');
}

export const language = 'typescript';
export const registry = 'npm';

/**
 * Detect a publishable package at an explicit package root (used for React
 * component libraries and shared dependency packages).
 *
 * @param {string} pkgPath
 * @returns {{ packageName: string, version: string, packagePath: string, packageJsonPath: string } | null}
 */
export function detectPackage(pkgPath) {
  const pkgJsonPath = path.join(pkgPath, 'package.json');
  const pkg = readJson(pkgJsonPath);
  if (!pkg || !pkg.name) return null;

  // Hard rule: never publish generated transport packages.
  if (String(pkg.name).endsWith('-generated-typescript')) return null;
  // Only SDKWork consumer packages are in scope.
  if (!String(pkg.name).startsWith('@sdkwork/')) return null;
  // Skip packages explicitly marked private.
  if (pkg.private === true) return null;

  return {
    packageName: pkg.name,
    version: pkg.version,
    packagePath: pkgPath,
    packageJsonPath: pkgJsonPath,
  };
}

/**
 * Detect a publishable TypeScript consumer package inside an SDK family root.
 * Returns `{ packageName, version, packagePath }` or `null`.
 */
export function detect(familyRoot, manifest) {
  const stem = path.basename(familyRoot);
  const candidates = [
    manifest?.typescript?.composedRoot
      ? path.join(familyRoot, manifest.typescript.composedRoot)
      : null,
    path.join(familyRoot, `${stem}-typescript`),
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const detected = detectPackage(candidate);
    if (detected) return detected;
  }
  return null;
}

export function build(pkgPath, { skipBuild }) {
  if (skipBuild) return { ok: true, detail: 'skipped build' };
  const pkg = readJson(path.join(pkgPath, 'package.json')) ?? {};
  if (requiresComposedReleaseBuild(pkg)) {
    return { ok: true, detail: 'composed release build runs during packaging' };
  }
  const hasBuildScript = pkg.scripts && typeof pkg.scripts.build === 'string';
  if (!hasBuildScript) return { ok: true, detail: 'no build script' };

  const r = runCommand('pnpm', ['-C', pkgPath, 'run', 'build'], { cwd: pkgPath, stdio: 'pipe' });
  if (r.error || r.status !== 0) {
    const tail = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split(/\r?\n/).slice(-8).join('\n');
    return { ok: false, detail: `build failed (status ${r.status ?? 'null'})${tail ? `: ${tail}` : ''}` };
  }
  return { ok: true, detail: 'built' };
}

/**
 * Bump the version in the package.json (in place) and return the new version.
 * npm forbids overwriting an already-published version.
 *
 * @param {string} pkgPath
 * @param {'patch'|'minor'|'major'} level
 * @returns {{ ok: true, version: string } | { ok: false, detail: string }}
 */
export function bumpPackageVersion(pkgPath, level) {
  const pkgJsonPath = path.join(pkgPath, 'package.json');
  const pkg = readJson(pkgJsonPath);
  if (!pkg || !pkg.version) {
    return { ok: false, detail: 'package.json missing version field' };
  }
  const next = bumpVersion(pkg.version, level);
  pkg.version = next;
  fs.writeFileSync(pkgJsonPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  return { ok: true, version: next };
}

/**
 * Pack the package with pnpm so that `workspace:*` / `catalog:` specifiers are
 * rewritten to concrete versions, then return the produced tarball.
 *
 * @param {string} pkgPath
 * @returns {{ ok: true, tarballPath: string, packDir: string } | { ok: false, detail: string }}
 */
export function pack(pkgPath) {
  const packageJsonPath = path.join(pkgPath, 'package.json');
  const sourcePackage = readJson(packageJsonPath);
  const needsReleaseBuild = sourcePackage !== null && requiresComposedReleaseBuild(sourcePackage);
  let originalPackageJson = null;
  try {
    if (needsReleaseBuild) {
      const built = buildComposedReleaseArtifacts(pkgPath);
      if (!built.ok) {
        return { ok: false, detail: `composed release build failed: ${built.detail}` };
      }
      originalPackageJson = fs.readFileSync(packageJsonPath, 'utf8');
      const releasePackage = prepareComposedReleasePackageJson(sourcePackage);
      fs.writeFileSync(packageJsonPath, JSON.stringify(releasePackage, null, 2) + '\n', 'utf8');
    }

    const packDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-pack-'));
    const r = runCommand('pnpm', ['pack', '--pack-destination', packDir], {
      cwd: pkgPath,
      stdio: 'pipe',
      // The composed release builder already emitted dist. Do not let a package
      // lifecycle script overwrite the release package.json or rebuild stale
      // entrypoints after it has been staged for packing.
      env: needsReleaseBuild ? { npm_config_ignore_scripts: 'true' } : undefined,
    });
    if (r.error || r.status !== 0) {
      const tail = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split(/\r?\n/).slice(-8).join('\n');
      try { fs.rmSync(packDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return { ok: false, detail: `pnpm pack failed (status ${r.status ?? 'null'})${tail ? `: ${tail}` : ''}` };
    }
    const tarballs = fs.readdirSync(packDir).filter((name) => name.endsWith('.tgz'));
    if (tarballs.length === 0) {
      try { fs.rmSync(packDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return { ok: false, detail: 'pnpm pack produced no tarball' };
    }
    return { ok: true, tarballPath: path.join(packDir, tarballs[0]), packDir };
  } finally {
    if (originalPackageJson !== null) {
      fs.writeFileSync(packageJsonPath, originalPackageJson, 'utf8');
    }
  }
}

/** @param {string} packDir */
export function cleanupPackDir(packDir) {
  if (!packDir) return;
  try { fs.rmSync(packDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

/** Collect every path-like conditional export target. @param {unknown} value @param {string[]} out */
function collectExportTargets(value, out = []) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, out);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectExportTargets(item, out);
  }
  return out;
}

/**
 * Validate a packed npm tarball before it is published.
 *
 * Fails when the package could not be installed from another machine/directory:
 *   - `workspace:` / `catalog:` / `file:` / `link:` protocol leaked into the tarball;
 *   - a runtime `@sdkwork/*` dependency is private, unpublished or unsatisfiable;
 *   - `react` / `react-dom` are listed as regular dependencies (duplicate React);
 *   - `exports` / `main` / `types` point at files missing from the tarball;
 *   - shipped `.d.ts` files carry extensionless relative specifiers that
 *     `moduleResolution: nodenext` / `node16` consumers cannot resolve.
 *
 * @param {{ tarballPath: string, packageName: string, version: string, plannedVersions?: Map<string, string> }} params
 * @returns {Promise<{ ok: boolean, errors: string[], warnings: string[], packageJson: object, files: string[] }>}
 */
export async function validateArtifact({ tarballPath, packageName, version, plannedVersions = new Map() }) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];

  let packageJson;
  let files;
  let entries;
  try {
    const parsed = readPackageTarball(tarballPath);
    packageJson = parsed.packageJson;
    files = parsed.files;
    entries = parsed.entries ?? [];
  } catch (err) {
    return {
      ok: false,
      errors: [`cannot read tarball: ${err.message || err}`],
      warnings,
      packageJson: {},
      files: [],
    };
  }

  if (packageJson.name !== packageName) {
    errors.push(`tarball name ${packageJson.name} does not match expected ${packageName}`);
  }
  if (packageJson.version !== version) {
    errors.push(`tarball version ${packageJson.version} does not match expected ${version}`);
  }

  const sections = ['dependencies', 'peerDependencies', 'optionalDependencies'];
  for (const section of sections) {
    for (const [depName, spec] of Object.entries(packageJson[section] ?? {})) {
      const text = String(spec);
      if (/^(workspace|catalog|file|link|portal|patch):/.test(text)) {
        errors.push(`${section}.${depName} = "${text}" was not rewritten to a concrete version`);
      } else if (/^(git\+|git:|ssh:|github:|gitlab:|bitbucket:|https?:)/.test(text)) {
        errors.push(`${section}.${depName} = "${text}" uses a non-registry source`);
      }
    }
  }

  for (const singleton of ['react', 'react-dom']) {
    if (packageJson.dependencies?.[singleton]) {
      errors.push(`"${singleton}" must be a peerDependency, not a runtime dependency (duplicate React breaks consumer hooks)`);
    }
  }

  const filesSet = new Set(files);
  const entryTargets = new Set();
  for (const field of ['main', 'module', 'types', 'typings']) {
    if (typeof packageJson[field] === 'string') entryTargets.add(packageJson[field]);
  }
  if (packageJson.exports !== undefined) collectExportTargets(packageJson.exports).forEach((t) => entryTargets.add(t));

  for (const target of entryTargets) {
    if (!target.startsWith('./')) continue;
    const clean = target.replace(/^\.\//, '');
    if (clean.includes('*')) {
      const prefix = clean.split('*')[0];
      if (!files.some((file) => file.startsWith(prefix))) {
        errors.push(`export target "./${clean}" matches no file in the tarball`);
      }
    } else if (!filesSet.has(clean)) {
      errors.push(`entry "./${clean}" is declared but missing from the tarball`);
    }
  }

  const runtimeDeps = {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.optionalDependencies ?? {}),
  };
  for (const [depName, spec] of Object.entries(runtimeDeps)) {
    if (!depName.startsWith('@sdkwork/')) continue;
    if (/^(workspace|catalog|file|link|portal|patch):/.test(String(spec))) continue; // already reported
    const check = await checkDependencyAvailable(depName, String(spec), plannedVersions);
    if (!check.ok) {
      errors.push(`runtime dependency ${depName}@${spec} cannot be installed: ${check.detail}`);
    }
  }

  // PACKAGE_PUBLISH_SPEC.md §3.1: published entry points must resolve to built
  // JavaScript. Shipping TypeScript sources forces every consumer to transpile
  // node_modules and breaks plain Node ESM/CJS imports.
  const tsTargets = [...entryTargets].filter((target) => /\.tsx?$/.test(target) && !/\.d\.ts$/.test(target));
  if (tsTargets.length > 0) {
    errors.push(
      `ships TypeScript sources as entry points (${tsTargets.join(', ')}); ` +
      'main/module/exports must resolve to built JavaScript in dist/ so consumers can import without transpiling node_modules',
    );
  }

  // PACKAGE_PUBLISH_SPEC.md §3.1: relative specifiers in shipped .d.ts files
  // must carry explicit extensions; tsc emits them extensionless, which
  // nodenext/node16 consumers cannot resolve (export * collapses to nothing).
  const dtsOffenders = findExtensionlessDtsSpecifiers(entries);
  if (dtsOffenders.length > 0) {
    const filesHit = new Set(dtsOffenders.map((item) => item.file));
    const sample = dtsOffenders
      .slice(0, 3)
      .map((item) => `${item.file} -> ${item.specifier}`)
      .join(', ');
    errors.push(
      `ships .d.ts with ${dtsOffenders.length} extensionless relative specifier(s) across ${filesHit.size} file(s) ` +
      `(e.g. ${sample}); nodenext/node16 consumers cannot resolve them — emit explicit .js extensions in dist/*.d.ts`,
    );
  }

  return { ok: errors.length === 0, errors, warnings, packageJson, files };
}

/**
 * Publish a prepared tarball (or package directory) with `npm publish`.
 *
 * Auth isolation: when `NPM_TOKEN` is present, a temporary user-level npmrc is
 * created OUTSIDE the repository and passed via `--userconfig` +
 * `npm_config_userconfig`, together with an explicit `--registry`. This
 * prevents a stale `//registry.npmjs.org/:_authToken` in `~/.npmrc` (or the
 * npmmirror default registry) from overriding the requested token.
 *
 * @param {string} pkgPath
 * @param {{ tag?: string, access?: string, version?: string, env?: object, tarballPath?: string }} options
 */
export function publish(pkgPath, { tag = 'latest', access = 'public', env = {}, tarballPath, version } = {}) {
  const target = tarballPath ?? pkgPath;
  const token = env.NPM_TOKEN || env.NODE_AUTH_TOKEN || process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN;

  let tmpDir = null;
  let npmrcPath = null;
  const childEnv = { ...env };
  if (token) {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-npmrc-'));
    npmrcPath = path.join(tmpDir, 'npmrc');
    fs.writeFileSync(
      npmrcPath,
      [
        `registry=${NPM_REGISTRY_URL}`,
        `//registry.npmjs.org/:_authToken=${token}`,
        'always-auth=true',
        '',
      ].join('\n'),
      'utf8',
    );
    childEnv.npm_config_userconfig = npmrcPath;
    childEnv.npm_config_registry = NPM_REGISTRY_URL;
    childEnv.npm_config_always_auth = 'true';
    delete childEnv.NPM_TOKEN;
    delete childEnv.NODE_AUTH_TOKEN;
  }

  const args = ['publish', target, '--access', access, '--tag', tag, '--registry', NPM_REGISTRY_URL];
  if (npmrcPath) args.push('--userconfig', npmrcPath);

  try {
    const r = runCommand('npm', args, { cwd: tmpDir ?? os.tmpdir(), env: childEnv, stdio: 'pipe' });
    if (r.error || r.status !== 0) {
      const output = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
      // npm can leave a version in an invisible staged state after accepting a
      // normal publish (registry-side processing bug). A retry then fails with
      // E409 "Cannot publish over previously staged version" even though the
      // public registry still has no such version. That is NOT a successful
      // concurrent publish: fail loudly so the release selects a new patch.
      if (/previously staged version/i.test(output)) {
        return {
          ok: false,
          detail: `npm holds version ${version ?? 'unknown'} in a staged (not publicly visible) state; increase the version and publish again`,
          output,
        };
      }
      // npm rejects re-publishing an existing version with E403. Another
      // publisher (parallel run / previous attempt that timed out during
      // verification) may have already shipped the exact same version; that
      // is not a failure for the release goal.
      if (/cannot publish over|EPUBLISHCONFLICT|previously published versions/i.test(output)) {
        return { ok: true, detail: `version ${version ?? 'unknown'} already present on npm (concurrent publish)`, output };
      }
      let detail = `npm publish exit ${r.status ?? 'null'}`;
      if (/Two-factor authentication|bypass 2fa/i.test(output)) {
        detail = 'npm rejected publish: token requires 2FA (generate a granular access token with "Bypass 2FA" enabled)';
      } else if (/EOTP|one-time pass/i.test(output)) {
        detail = 'npm rejected publish: one-time password required (pass npm_config_otp or use a bypass-2FA token)';
      } else if (/E403|403 Forbidden/.test(output)) {
        detail += ' (403 Forbidden: token lacks publish permission for this package)';
      } else if (/E404|404 Not Found/.test(output)) {
        detail += ' (404 Not Found: check registry and package scope)';
      } else {
        const tail = output.trim().split(/\r?\n/).slice(-4).join(' | ');
        if (tail) detail += `: ${tail}`;
      }
      return { ok: false, detail, output };
    }
    return { ok: true, detail: `published to npm (${tag})`, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  } finally {
    if (tmpDir) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}

/**
 * Poll the registry until the published version is visible.
 *
 * @param {string} packageName
 * @param {string} version
 * @param {{ attempts?: number, delayMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, detail: string }>}
 */
export async function verifyPublishedVersion(packageName, version, { attempts = 36, delayMs = 10000 } = {}) {
  // npm registry replication can lag several minutes after a successful upload
  // (especially right after first publish of a package). Poll long enough to
  // avoid false negatives, always bypassing cache with a fresh query.
  // Probe the per-version manifest first: it reflects the committed write
  // immediately, while the abbreviated packument is CDN-cached and trails it.
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      if (await isVersionManifestVisible(packageName, version)) {
        return { ok: true, detail: 'visible on registry' };
      }
    } catch { /* retry */ }
    try {
      if (await isVersionPublished(packageName, version, { fresh: true })) {
        return { ok: true, detail: 'visible on registry' };
      }
    } catch { /* retry */ }
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return { ok: false, detail: `registry did not expose ${packageName}@${version} after ${attempts} probes` };
}

/**
 * Fresh-directory install smoke test: `npm install <pkg>@<version>` in an empty
 * temporary project with a clean npmrc (no workspace, no repo node_modules).
 * This is the proof that another machine can install the published package.
 *
 * @param {string} packageName
 * @param {string} version
 * @returns {Promise<{ ok: boolean, detail: string }>}
 */
export async function verifyInstall(packageName, version, { attempts = 30, delayMs = 10000, typecheck = false } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const result = await verifyInstallOnce(packageName, version, { typecheck });
    if (result.ok) return { ok: true, detail: attempt === 1 ? result.detail : `${result.detail} (after ${attempt} attempts)` };
    // npm registry replicas are eventually consistent: the packument poll above can
    // succeed on one edge while `npm install` still hits a stale replica returning 404
    // or ETARGET ("No matching version found"). Retry only propagation-shaped failures;
    // real install or consumer errors fail immediately.
    if (!result.transient || attempt === attempts) {
      return {
        ok: false,
        detail: result.transient
          ? `registry did not expose ${packageName}@${version} to npm install after ${attempts} attempts: ${result.detail}`
          : result.detail,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return { ok: false, detail: `npm install verification exhausted for ${packageName}@${version}` };
}

async function verifyInstallOnce(packageName, version, { typecheck = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-install-verify-'));
  const npmrc = path.join(dir, 'npmrc');
  fs.writeFileSync(npmrc, `registry=${NPM_REGISTRY_URL}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'sdkwork-install-verify', private: true, version: '0.0.0' }, null, 2), 'utf8');

  try {
    const r = runCommand(
      'npm',
      ['install', `${packageName}@${version}`, '--no-audit', '--no-fund', '--ignore-scripts', '--prefer-online', '--registry', NPM_REGISTRY_URL, '--userconfig', npmrc],
      {
        cwd: dir,
        stdio: 'pipe',
        env: { npm_config_registry: NPM_REGISTRY_URL, npm_config_userconfig: npmrc },
      },
    );
    if (r.error || r.status !== 0) {
      const output = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
      const tail = output.trim().split(/\r?\n/).slice(-6).join(' | ');
      const transient = /\bE404\b|404 Not Found|is not in this registry|\bETARGET\b|No matching version found/i.test(output);
      return { ok: false, transient, detail: `npm install failed (exit ${r.status ?? 'null'}): ${tail}` };
    }
    const installed = readJson(path.join(dir, 'node_modules', ...packageName.split('/'), 'package.json'));
    if (!installed || installed.version !== version) {
      return { ok: false, transient: false, detail: `installed package version mismatch: expected ${version}, got ${installed?.version ?? 'missing'}` };
    }
    const consumer = verifyInstalledConsumer(dir, packageName, { typecheck });
    if (!consumer.ok) {
      return { ok: false, transient: false, detail: `consumer verification failed: ${consumer.detail}` };
    }
    return { ok: true, transient: false, detail: `fresh npm install succeeded; ${consumer.detail}` };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function verifyInstalledConsumer(dir, packageName, { typecheck = false } = {}) {
  const imports = runConsumerImportCheck(dir, packageName);
  if (!imports.ok) return imports;
  if (!typecheck) return { ok: true, detail: imports.detail };
  const declarations = verifyTypeScriptConsumer(dir, packageName, imports.jsSubpaths ?? []);
  if (!declarations.ok) return { ok: false, detail: `${imports.detail}; ${declarations.detail}` };
  return { ok: true, detail: `${imports.detail}; ${declarations.detail}` };
}

function runConsumerImportCheck(dir, packageName) {
  const scriptSource = path.join(SDKWORK_SPECS_ROOT, 'tools', 'lib', 'sdk-publish', 'consumer-verify-script.mjs');
  const scriptTarget = path.join(dir, 'sdkwork-consumer-verify.mjs');
  fs.copyFileSync(scriptSource, scriptTarget);
  const run = spawnSync(process.execPath, [scriptTarget, packageName], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 120000,
  });
  if (run.error) return { ok: false, detail: `consumer import check failed to start: ${run.error.message}` };
  let summary = null;
  try { summary = JSON.parse(run.stdout); } catch { /* handled below */ }
  if (!summary) {
    const tail = `${run.stdout ?? ''}\n${run.stderr ?? ''}`.trim().split(/\r?\n/).slice(-6).join(' | ');
    return { ok: false, detail: `consumer import check produced no JSON (exit ${run.status}): ${tail}` };
  }
  if (run.status !== 0 || summary.failed > 0) {
    const failures = (summary.failures ?? []).slice(0, 3).map((failure) => `${failure.subpath} (${failure.kind}): ${failure.error}`).join('; ');
    return { ok: false, detail: `${summary.failed}/${summary.checked} exported subpath import(s) failed: ${failures}` };
  }
  return {
    ok: true,
    detail: `${summary.ok}/${summary.checked} exported subpath import(s) succeeded`,
    jsSubpaths: summary.jsSubpaths ?? [],
  };
}

function installTypeDefinitions(dir) {
  const marker = path.join(dir, 'node_modules', '@types', 'react', 'package.json');
  if (fs.existsSync(marker)) return { ok: true };
  const npmrc = path.join(dir, 'npmrc');
  const r = runCommand('npm', [
    'install', '--no-save', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-online',
    '--registry', NPM_REGISTRY_URL, '--userconfig', npmrc,
    '@types/react@latest', '@types/react-dom@latest',
  ], {
    cwd: dir,
    stdio: 'pipe',
    env: { npm_config_registry: NPM_REGISTRY_URL, npm_config_userconfig: npmrc },
  });
  if (r.error || r.status !== 0) {
    const tail = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split(/\r?\n/).slice(-6).join(' | ');
    return { ok: false, detail: `component type declaration install failed (exit ${r.status ?? 'null'}): ${tail}` };
  }
  return { ok: true };
}

function verifyTypeScriptConsumer(dir, packageName, jsSubpaths) {
  const specs = [...new Set(jsSubpaths)];
  if (specs.length === 0) return { ok: true, detail: 'no JS subpaths to type-check' };
  const typesInstall = installTypeDefinitions(dir);
  if (!typesInstall.ok) return typesInstall;
  loadTypeScript();
  const lines = specs.map((spec, index) => `import * as M${index} from '${spec}';`);
  lines.push(`export const modules = [${specs.map((_, index) => `M${index}`).join(', ')}];`);
  const smokeFile = path.join(dir, 'sdkwork-consumer-smoke.ts');
  fs.writeFileSync(smokeFile, `${lines.join('\n')}\n`, 'utf8');
  for (const [label, moduleArgs] of [
    ['NodeNext', ['--module', 'NodeNext', '--moduleResolution', 'NodeNext']],
    ['Bundler', ['--module', 'ESNext', '--moduleResolution', 'Bundler']],
  ]) {
    const r = spawnSync(process.execPath, [cachedTypeScriptBin, '--noEmit', '--skipLibCheck', '--target', 'ES2022', ...moduleArgs, smokeFile], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 300000,
    });
    if (r.error || r.status !== 0) {
      const tail = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split(/\r?\n/).slice(-8).join(' | ');
      return { ok: false, detail: `consumer declarations did not type-check under ${label} (exit ${r.status ?? 'null'}): ${tail}` };
    }
  }
  return { ok: true, detail: `${specs.length} subpath declaration import(s) resolved (NodeNext + Bundler)` };
}

export function credentialName() {
  return 'NPM_TOKEN';
}

export function hasCredentials(env) {
  if (env.NPM_TOKEN || env.NODE_AUTH_TOKEN) return true;
  // Fallback: a logged-in ~/.npmrc (global or project-local) is also valid auth.
  try {
    for (const candidate of [path.join(os.homedir(), '.npmrc'), '.npmrc']) {
      if (fs.existsSync(candidate)) {
        const text = fs.readFileSync(candidate, 'utf8');
        if (/_authToken\s*=/.test(text)) return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

export { toDisplayPath };
