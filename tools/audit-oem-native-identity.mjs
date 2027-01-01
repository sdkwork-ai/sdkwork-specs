#!/usr/bin/env node

/**
 * Workspace/module OEM native-identity alignment audit (OEM_NATIVE_IDENTITY_SPEC.md §2.8).
 *
 * Every application manifest (`agent.app.config.json`) and every native packaging config
 * (Tauri `identifier`, electron-builder `appId`, Capacitor `appId`, Gradle `applicationId`,
 * HarmonyOS `app.json5` `bundleName`, iOS `Info.plist` `CFBundleIdentifier`) must carry the
 * identity derived by `oem-native-identity.mjs` for its application, surface, and owning domain:
 *
 *   - family identity   `com.sdkwork.<application>[.<surface>]` (manifest default and single-identity apps)
 *   - OEM identity      `<oem-base>.<application>[.<surface>]` or bare `<oem-base>` (primary product)
 *
 * Surfaces without a native identity (mini-program, web, SDK, backend) must leave the manifest
 * identifier null.
 *
 * Advisory by default; `--strict` fails on errors; `--fix` rewrites only the deterministic
 * derivation errors (a value whose expected identity is uniquely resolved) and prints each change.
 *
 * Usage:
 *   node <sdkwork-specs>/tools/audit-oem-native-identity.mjs --workspace <root>
 *   node <sdkwork-specs>/tools/audit-oem-native-identity.mjs --root <module>
 *   node <sdkwork-specs>/tools/audit-oem-native-identity.mjs --root <module> --strict
 *   node <sdkwork-specs>/tools/audit-oem-native-identity.mjs --workspace <root> --json
 *   node <sdkwork-specs>/tools/audit-oem-native-identity.mjs --root <module> --fix
 */

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { OEM_CATALOG_RELATIVE_PATH, loadOemCatalog, validateOemCatalogSet } from './oem-binding.mjs';
import {
  NATIVE_APP_ID_MAX_LENGTH,
  NATIVE_APP_ID_PATTERN,
  applicationSegmentFromName,
  deriveNativeAppId,
} from './oem-native-identity.mjs';

export const FAMILY_DOMAIN = 'sdkwork.com';
const MANIFEST = 'agent.app.config.json';
const IDENTIFIER_FIELDS = ['packageName', 'bundleId', 'desktopAppId'];
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.dart_tool', 'target', 'oh_modules', '.next', 'coverage',
  '.pnpm-store', '.turbo', 'out', 'vendor', '.gradle', 'external', '.workbuddy', '.sdkwork',
  '.harness-tmp', '.agents', 'templates', 'fixtures', 'fixture', '__fixtures__', '__tests__',
]);

/** Trailing surface tokens of an app root directory or manifest key, longest first. */
const SURFACE_SUFFIXES = [
  ['flutter-mobile', 'mobile'],
  ['harmony-mobile', 'mobile'],
  ['android-mobile', 'mobile'],
  ['ios-mobile', 'mobile'],
  ['mini-program', 'mini'],
  ['pc-react', 'pc'],
  ['web-app', 'web'],
  ['uniappx', 'mobile'],
  ['mobile', 'mobile'],
  ['desktop', 'desktop'],
  ['pad', 'pad'],
  ['pc', 'pc'],
  ['h5', 'h5'],
  ['web', 'web'],
  ['flutter', 'mobile'],
];

/** Surfaces with no installable native identity; their manifest identifiers must stay null. */
const NON_NATIVE_SURFACES = new Set(['mini', 'web']);

export class OemNativeIdentityAuditError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OemNativeIdentityAuditError';
  }
}

function trim(value) {
  return String(value ?? '').trim();
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function skipDir(name) {
  return SKIP_DIRS.has(name) || name.startsWith('.') || name.startsWith('node_modules.');
}

function walkFiles(rootDir, matcher, maxDepth = 8) {
  const hits = [];
  const rootDepth = rootDir.split(path.sep).length;
  const visit = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipDir(entry.name)) continue;
        visit(full, depth + 1);
      } else if (entry.isFile() && matcher(full, entry.name)) {
        hits.push(full);
      }
    }
  };
  visit(rootDir, rootDir.split(path.sep).length - rootDepth);
  return hits.sort();
}

function splitSurface(tail) {
  const lower = trim(tail).toLowerCase();
  for (const [suffix, surface] of SURFACE_SUFFIXES) {
    if (lower === suffix) return { surface, rest: '' };
    if (lower.endsWith(`-${suffix}`)) {
      return { surface, rest: lower.slice(0, -(suffix.length + 1)) };
    }
  }
  return { surface: '', rest: lower };
}

/** Module application code: repository name minus `sdkwork-` and a trailing surface token. */
export function moduleApplicationCode(moduleName) {
  const base = trim(moduleName).toLowerCase().replace(/^sdkwork[-_\s]+/u, '');
  const { rest } = splitSurface(base);
  return applicationSegmentFromName(rest || base);
}

function moduleSurface(moduleName) {
  const base = trim(moduleName).toLowerCase().replace(/^sdkwork[-_\s]+/u, '');
  return splitSurface(base).surface;
}

/** Surface of an app root relative to its module root, from its directory name or manifest key. */
function appRootSurface(moduleName, appRootRelative, manifestKey) {
  if (!appRootRelative) return moduleSurface(moduleName);
  const dirName = appRootRelative.split('/').pop();
  if (dirName && dirName !== moduleName) {
    const { surface, rest } = splitSurface(dirName.replace(/^sdkwork-/u, ''));
    if (surface && (rest === '' || !rest.endsWith('-'))) return surface;
    if (dirName === 'desktop' || dirName === 'web' || dirName === 'pad') return dirName;
  }
  if (manifestKey) {
    const { surface } = splitSurface(trim(manifestKey).replace(/^sdkwork-/u, ''));
    if (surface) return surface;
  }
  return moduleSurface(moduleName);
}

function surfaceVariant(surface) {
  return surface ? surface : '';
}

function owningDomains(moduleDir) {
  const domains = [FAMILY_DOMAIN];
  const catalogPath = path.join(moduleDir, OEM_CATALOG_RELATIVE_PATH);
  if (!existsSync(catalogPath)) return domains;
  try {
    const catalog = loadOemCatalog(moduleDir);
    const set = validateOemCatalogSet(moduleDir);
    for (const binding of set.bindings.values()) {
      const domain = trim(binding.brand?.primaryDomain).toLowerCase();
      if (domain && !domains.includes(domain)) domains.push(domain);
    }
    if (catalog && Array.isArray(catalog.oems)) return domains;
  } catch {
    // An invalid catalog is reported by audit-oem-workspace.mjs; the family domain still applies.
  }
  return domains;
}

function isIdLike(value) {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._-]*\.[A-Za-z0-9._-]+$/u.test(value);
}

function matchesPattern(value) {
  return NATIVE_APP_ID_PATTERN.test(value) && value.length <= NATIVE_APP_ID_MAX_LENGTH;
}

/**
 * Resolve the expected identity set for one application root.
 * @returns {{ appCode: string, surface: string, family: string, allowed: string[], expectNull: boolean }}
 */
export function resolveExpectation({ moduleName, appRootRelative, manifestKey, appType, domains }) {
  const appCode = moduleApplicationCode(moduleName);
  const surface = appRootSurface(moduleName, appRootRelative, manifestKey);
  const expectNull = NON_NATIVE_SURFACES.has(surface);
  const variant = surfaceVariant(surface);
  const family = deriveNativeAppId(FAMILY_DOMAIN, { app: appCode, variant });
  const allowed = [family];
  for (const domain of domains) {
    if (domain === FAMILY_DOMAIN) continue;
    allowed.push(deriveNativeAppId(domain, { app: appCode, variant }));
    allowed.push(deriveNativeAppId(domain));
  }
  return { appCode, surface, family, allowed: [...new Set(allowed)], expectNull };
}

function finding(level, scope, file, field, message, extra = {}) {
  return { level, scope, file, field, message, ...extra };
}

function parseJsonManifest(filePath) {
  return readJson(filePath);
}

function manifestRootRelative(moduleDir, manifestPath) {
  const relativeDir = path.dirname(path.relative(moduleDir, manifestPath));
  return relativeDir === '.' ? '' : toPosix(relativeDir);
}

function enclosingManifest(moduleDir, filePath) {
  let dir = path.dirname(filePath);
  const moduleRoot = path.resolve(moduleDir);
  while (true) {
    const candidate = path.join(dir, MANIFEST);
    if (existsSync(candidate)) return candidate;
    if (path.resolve(dir) === moduleRoot) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** App root of a native packaging config: nearest manifest dir, else `apps/<name>`, else module root. */
function resolveAppRootRelative(moduleDir, configPath) {
  const moduleRoot = path.resolve(moduleDir);
  const nearest = enclosingManifest(moduleDir, configPath);
  if (nearest) {
    const relative = manifestRootRelative(moduleDir, nearest);
    if (relative) return relative;
  }
  const segments = toPosix(path.relative(moduleRoot, path.dirname(configPath))).split('/');
  if (segments[0] === 'apps' && segments[1]) return `apps/${segments[1]}`;
  return '';
}

/** Vendor/plugin payloads inside a module are not the module's own packaging configs. */
function isVendorPayload(moduleDir, configPath) {
  const relative = toPosix(path.relative(path.resolve(moduleDir), configPath));
  if (!/(^|\/)(plugins|packages|vendor|third_party|external)\//u.test(relative)) return false;
  const nearest = enclosingManifest(moduleDir, configPath);
  return !nearest || !manifestRootRelative(moduleDir, nearest);
}

function auditManifest({ moduleDir, moduleName, manifestPath, domains, findings, fixes }) {
  let manifest;
  try {
    manifest = parseJsonManifest(manifestPath);
  } catch (error) {
    findings.push(finding(
      'error', 'manifest', toPosix(path.relative(moduleDir, manifestPath)), '',
      `not valid JSON: ${error.message}`,
    ));
    return;
  }
  const app = manifest.app ?? {};
  const identifiers = app.identifiers ?? {};
  const appRootRelative = manifestRootRelative(moduleDir, manifestPath);
  const expectation = resolveExpectation({
    moduleName,
    appRootRelative,
    manifestKey: app.key,
    appType: app.appType,
    domains,
  });
  const file = toPosix(path.relative(moduleDir, manifestPath));

  for (const field of IDENTIFIER_FIELDS) {
    const current = identifiers[field];
    if (current === null || current === undefined) continue;
    if (expectation.expectNull) {
      findings.push(finding(
        'error', 'manifest', file, field,
        `${field} ${JSON.stringify(current)} is declared on a surface with no native identity `
          + `(appType ${app.appType ?? 'unknown'}, surface ${expectation.surface || 'none'}); it must be null`,
        { current, expected: null, fix: 'null' },
      ));
      fixes.push({ kind: 'manifest', file: manifestPath, field, value: null });
      continue;
    }
    if (typeof current !== 'string') {
      findings.push(finding(
        'error', 'manifest', file, field,
        `${field} must be a string or null, got ${JSON.stringify(current)}`,
        { current, expected: expectation.family },
      ));
      continue;
    }
    const value = trim(current);
    if (expectation.allowed.includes(value) && matchesPattern(value)) continue;
    const reason = !matchesPattern(value)
      ? 'is not a derived native application id shape (lowercase reverse-DNS, no hyphen/@/uppercase)'
      : `is not derived from ${FAMILY_DOMAIN} for application ${expectation.appCode}`
        + `${expectation.surface ? ` and surface ${expectation.surface}` : ''}`;
    findings.push(finding(
      'error', 'manifest', file, field,
      `${field} ${JSON.stringify(value)} ${reason}; expected ${expectation.family}`,
      { current: value, expected: expectation.family, fix: 'replace' },
    ));
    fixes.push({ kind: 'manifest', file: manifestPath, field, value: expectation.family });
  }
}

function replaceManifestField(text, field, value) {
  const pattern = new RegExp(`("${field}"\\s*:\\s*)"[^"]*"`, 'u');
  if (!pattern.test(text)) return null;
  const rendered = value === null ? 'null' : JSON.stringify(value);
  return text.replace(pattern, `$1${rendered}`);
}

function nativeExpectations({ moduleName, moduleDir, configPath, domains }) {
  const appRootRelative = resolveAppRootRelative(moduleDir, configPath);
  let manifestKey = '';
  const nearest = enclosingManifest(moduleDir, configPath);
  if (nearest && manifestRootRelative(moduleDir, nearest) === appRootRelative) {
    try {
      manifestKey = readJson(nearest).app?.key ?? '';
    } catch {
      manifestKey = '';
    }
  }
  return resolveExpectation({ moduleName, appRootRelative, manifestKey, appType: '', domains });
}

function checkNativeValue({ moduleDir, configPath, field, current, expectation, findings, fixes, kind }) {
  const file = toPosix(path.relative(moduleDir, configPath));
  const value = trim(current);
  if (!value || value.includes('$(') || value.includes('${') || value.startsWith('__')) return;
  if (expectation.allowed.includes(value) && matchesPattern(value)) return;
  const reason = !matchesPattern(value)
    ? 'is not a derived native application id shape'
    : `is not derived for application ${expectation.appCode}`
      + `${expectation.surface ? ` and surface ${expectation.surface}` : ''}`;
  findings.push(finding(
    'error', kind, file, field,
    `${field} ${JSON.stringify(value)} ${reason}; expected ${expectation.family}`,
    { current: value, expected: expectation.family, fix: 'replace' },
  ));
  fixes.push({ kind: 'text', file: configPath, field, current: value, value: expectation.family });
}

function nativeFiles(moduleDir, matcher, maxDepth = 7) {
  return walkFiles(moduleDir, matcher, maxDepth).filter((file) => !isVendorPayload(moduleDir, file));
}

function auditNativeConfigs({ moduleDir, moduleName, domains, findings, fixes }) {
  // Tauri identifier
  for (const file of nativeFiles(moduleDir, (_full, name) => name === 'tauri.conf.json')) {
    let config;
    try {
      config = readJson(file);
    } catch {
      continue;
    }
    const identifier = config?.identifier;
    if (typeof identifier !== 'string') continue;
    const expectation = nativeExpectations({ moduleName, moduleDir, configPath: file, domains });
    checkNativeValue({
      moduleDir, configPath: file, field: 'identifier', current: identifier, expectation,
      findings, fixes, kind: 'tauri',
    });
  }
  // electron-builder appId
  for (const file of nativeFiles(moduleDir, (_full, name) => /^electron-builder\.ya?ml$/u.test(name))) {
    const text = readFileSync(file, 'utf8');
    const match = text.match(/^\s*appId\s*:\s*["']?([^\s"']+)/mu);
    if (!match) continue;
    const expectation = nativeExpectations({ moduleName, moduleDir, configPath: file, domains });
    checkNativeValue({
      moduleDir, configPath: file, field: 'appId', current: match[1], expectation,
      findings, fixes, kind: 'electron',
    });
  }
  // Capacitor appId
  for (const file of nativeFiles(moduleDir, (_full, name) => /^capacitor\.config\.(ts|json)$/u.test(name))) {
    const text = readFileSync(file, 'utf8');
    const match = text.match(/appId\s*:\s*["']([^"']+)["']/u);
    if (!match) continue;
    const expectation = nativeExpectations({ moduleName, moduleDir, configPath: file, domains });
    checkNativeValue({
      moduleDir, configPath: file, field: 'appId', current: match[1], expectation,
      findings, fixes, kind: 'capacitor',
    });
  }
  // Android applicationId
  for (const file of nativeFiles(moduleDir, (_full, name) => name === 'build.gradle.kts' || name === 'build.gradle', 8)) {
    const text = readFileSync(file, 'utf8');
    const match = text.match(/applicationId\s*=?\s*["']([^"']+)["']/u);
    if (!match) continue;
    const expectation = nativeExpectations({ moduleName, moduleDir, configPath: file, domains });
    checkNativeValue({
      moduleDir, configPath: file, field: 'applicationId', current: match[1], expectation,
      findings, fixes, kind: 'android',
    });
  }
  // HarmonyOS bundleName
  for (const file of nativeFiles(moduleDir, (_full, name) => name === 'app.json5')) {
    const text = readFileSync(file, 'utf8');
    const match = text.match(/bundleName\s*:\s*["']([^"']+)["']/u);
    if (!match) continue;
    const expectation = nativeExpectations({ moduleName, moduleDir, configPath: file, domains });
    const base = expectation.family.split('.').length >= 3 ? expectation.family : `${expectation.family}.app`;
    const allowed = new Set(expectation.allowed.map((id) => (id.split('.').length >= 3 ? id : `${id}.app`)));
    if (allowed.has(trim(match[1]))) continue;
    findings.push(finding(
      'error', 'harmony', toPosix(path.relative(moduleDir, file)), 'bundleName',
      `bundleName ${JSON.stringify(match[1])} is not derived for application ${expectation.appCode}; expected ${base}`,
      { current: match[1], expected: base, fix: 'replace' },
    ));
    fixes.push({ kind: 'text', file, field: 'bundleName', current: match[1], value: base });
  }
  // iOS/macOS CFBundleIdentifier literals under an app root
  for (const file of nativeFiles(moduleDir, (_full, name) => name === 'Info.plist', 8)) {
    const nearest = enclosingManifest(moduleDir, file);
    if (!(nearest && manifestRootRelative(moduleDir, nearest)) && !/[/\\](ios|macos|app)[/\\]/u.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    const match = text.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/u);
    if (!match) continue;
    const expectation = nativeExpectations({ moduleName, moduleDir, configPath: file, domains });
    checkNativeValue({
      moduleDir, configPath: file, field: 'CFBundleIdentifier', current: match[1], expectation,
      findings, fixes, kind: 'ios',
    });
  }
}

function applyTextFix(fix) {
  const text = readFileSync(fix.file, 'utf8');
  const patterns = {
    identifier: new RegExp(`("identifier"\\s*:\\s*)"${escapeRegExp(fix.current)}"`, 'u'),
    appId: new RegExp(`(appId\\s*:\\s*["']?)${escapeRegExp(fix.current)}(["']?)`, 'u'),
    applicationId: new RegExp(`(applicationId\\s*=?\\s*["'])${escapeRegExp(fix.current)}(["'])`, 'u'),
    bundleName: new RegExp(`(bundleName\\s*:\\s*["'])${escapeRegExp(fix.current)}(["'])`, 'u'),
    CFBundleIdentifier: new RegExp(
      `(<key>CFBundleIdentifier</key>\\s*<string>)${escapeRegExp(fix.current)}(</string>)`, 'u',
    ),
  };
  const pattern = patterns[fix.field];
  if (!pattern || !pattern.test(text)) return false;
  const replacement = fix.field === 'identifier' ? `$1"${fix.value}"` : `$1${fix.value}$2`;
  writeFileSync(fix.file, text.replace(pattern, replacement), 'utf8');
  return true;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

export function auditModule(moduleDir, { fix = false } = {}) {
  const resolved = path.resolve(moduleDir);
  const moduleName = path.basename(resolved);
  const domains = owningDomains(resolved);
  const findings = [];
  const fixes = [];
  const manifests = walkFiles(resolved, (_full, name) => name === MANIFEST, 4);
  for (const manifestPath of manifests) {
    auditManifest({ moduleDir: resolved, moduleName, manifestPath, domains, findings, fixes });
  }
  auditNativeConfigs({ moduleDir: resolved, moduleName, domains, findings, fixes });
  const applied = [];
  if (fix) {
    const manifestFixes = new Map();
    for (const entry of fixes) {
      if (entry.kind === 'manifest') {
        const list = manifestFixes.get(entry.file) ?? [];
        list.push(entry);
        manifestFixes.set(entry.file, list);
      } else if (entry.kind === 'text') {
        if (applyTextFix(entry)) applied.push(`${toPosix(path.relative(resolved, entry.file))}: ${entry.field} -> ${entry.value}`);
      }
    }
    for (const [file, entries] of manifestFixes) {
      let text = readFileSync(file, 'utf8');
      let changed = false;
      for (const entry of entries) {
        const next = replaceManifestField(text, entry.field, entry.value);
        if (next !== null && next !== text) {
          text = next;
          changed = true;
          applied.push(`${toPosix(path.relative(resolved, file))}: ${entry.field} -> ${entry.value === null ? 'null' : entry.value}`);
        }
      }
      if (changed) writeFileSync(file, text, 'utf8');
    }
  }
  return { name: moduleName, domains, findings, applied };
}

export function auditWorkspace(workspaceDir, options = {}) {
  const root = path.resolve(workspaceDir);
  const modules = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('sdkwork-'))
    .map((entry) => path.join(root, entry.name))
    .sort();
  return modules.map((moduleDir) => auditModule(moduleDir, options));
}

function parseArgs(argv) {
  const options = { workspace: '', root: '', json: false, strict: false, fix: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--json') { options.json = true; continue; }
    if (token === '--strict') { options.strict = true; continue; }
    if (token === '--fix') { options.fix = true; continue; }
    if (token === '--workspace' || token === '--root') {
      const value = String(argv[index + 1] ?? '').trim();
      if (!value) throw new OemNativeIdentityAuditError(`${token} requires a value.`);
      options[token.slice(2)] = value;
      index += 1;
      continue;
    }
    throw new OemNativeIdentityAuditError(`Unsupported option: ${token}`);
  }
  if (!options.workspace && !options.root) {
    throw new OemNativeIdentityAuditError('declare --workspace <root> or --root <module>.');
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const reports = options.root
    ? [auditModule(options.root, { fix: options.fix })]
    : auditWorkspace(options.workspace, { fix: options.fix });
  const errors = reports.flatMap((report) => report.findings.filter((entry) => entry.level === 'error'));
  const warnings = reports.flatMap((report) => report.findings.filter((entry) => entry.level === 'warning'));
  const applied = reports.flatMap((report) => report.applied.map((line) => `${report.name}/${line}`));
  if (options.json) {
    process.stdout.write(`${JSON.stringify({
      modules: reports,
      applied,
      summary: { modules: reports.length, errors: errors.length, warnings: warnings.length, fixed: applied.length },
    }, null, 2)}\n`);
  } else {
    for (const report of reports) {
      if (report.findings.length === 0 && report.applied.length === 0) continue;
      const marker = report.findings.some((entry) => entry.level === 'error') ? 'FAIL' : 'OK  ';
      process.stdout.write(`${marker} ${report.name}\n`);
      for (const entry of report.findings) {
        process.stdout.write(`     [${entry.level}] ${entry.file} ${entry.field}: ${entry.message}\n`);
      }
      for (const line of report.applied) process.stdout.write(`     [fixed] ${line}\n`);
    }
    process.stdout.write(
      `\nOEM native identity audit: ${reports.length} module(s) — ${errors.length} error(s), `
        + `${warnings.length} warning(s)${applied.length > 0 ? `, ${applied.length} fixed` : ''}\n`,
    );
  }
  if (options.strict && errors.length > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`audit-oem-native-identity: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
