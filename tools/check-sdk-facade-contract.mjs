#!/usr/bin/env node
/**
 * Composed SDK facade contract check.
 *
 * A facade's explicit imports/re-exports from a generated transport must resolve
 * to real generated exports. TypeScript declarations can exist while the runtime
 * export is absent (for example an old SdkworkClient name that the generator now
 * emits as SdkworkCustomClient); such a package passes install and d.ts checks
 * but fails at ESM import time. This gate typechecks facade-owned sources and
 * reports only missing generated exports/modules, ignoring unrelated environment
 * diagnostics (missing @types/node, DOM lib differences, and so on).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { discoverPublishableSdks, filterPublishable } from './lib/sdk-publish/discover-publishable-sdks.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WORKSPACE = path.resolve(SPECS_ROOT, '..');
const requireFromHere = createRequire(import.meta.url);
let cachedTypeScript = null;

function loadTypeScript(workspace) {
  if (cachedTypeScript) return cachedTypeScript;
  const candidates = [
    path.join(workspace, 'sdkwork-sdk-generator', 'node_modules', 'typescript'),
    path.join(DEFAULT_WORKSPACE, 'sdkwork-sdk-generator', 'node_modules', 'typescript'),
    path.join(workspace, 'node_modules', 'typescript'),
  ];
  for (const candidate of candidates) {
    try { cachedTypeScript = requireFromHere(candidate); return cachedTypeScript; } catch { /* try the next */ }
  }
  throw new Error('TypeScript compiler is required for the SDK facade contract check (sdkwork-sdk-generator dependencies not found)');
}

const MISSING_EXPORT_CODES = new Set([2305, 2306, 2459, 2614, 2694, 2724]);

function walkSourceFiles(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'generated'].includes(entry.name)) continue;
      walkSourceFiles(fullPath, out);
    } else if (entry.isFile() && /\.(?:ts|tsx|mts|cts)$/u.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function isGeneratedExportDiagnostic(diagnostic, ts) {
  if (MISSING_EXPORT_CODES.has(diagnostic.code)) return true;
  if (diagnostic.code !== 2307) return false;
  return /generated[\\/]/u.test(ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
}

/** @param {string} workspace */
export function checkSdkFacadeContract(workspace = DEFAULT_WORKSPACE) {
  const ts = loadTypeScript(workspace);
  const discovered = filterPublishable(discoverPublishableSdks(workspace), { language: 'typescript' });
  const violations = [];
  const seenRoots = new Set();
  let total = 0;
  let checked = 0;

  for (const item of discovered) {
    const root = item.languageRoot;
    if (!root || seenRoots.has(root)) continue;
    seenRoots.add(root);
    total += 1;
    const sourceFiles = [
      ...walkSourceFiles(path.join(root, 'src')),
      ...walkSourceFiles(path.join(root, 'composed')),
    ];
    if (sourceFiles.length === 0) continue;
    const referencesGenerated = sourceFiles.some((file) => {
      try { return fs.readFileSync(file, 'utf8').includes('generated/'); } catch { return false; }
    });
    if (!referencesGenerated) continue;
    checked += 1;
    const packageJson = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return {}; } })();
    const packageName = packageJson.name ?? item.packageName ?? item.sdkFamily ?? path.basename(root);
    const options = {
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true,
      allowJs: true,
      resolveJsonModule: true,
      types: [],
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    };
    const program = ts.createProgram(sourceFiles, options);
    for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
      if (!diagnostic.file || !isGeneratedExportDiagnostic(diagnostic, ts)) continue;
      const rel = path.relative(root, diagnostic.file.fileName).split(path.sep).join('/');
      if (rel.startsWith('..') || !(rel.startsWith('src/') || rel.startsWith('composed/'))) continue;
      if (rel.includes('/generated/') || rel.startsWith('generated/')) continue;
      violations.push({
        kind: 'missing-generated-export',
        packageName,
        repo: item.repoName,
        family: item.sdkFamily,
        file: path.join(root, ...rel.split('/')),
        diagnosticCode: diagnostic.code,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
      });
    }
  }

  return { ok: violations.length === 0, total, checked, violations };
}

function main() {
  const args = process.argv.slice(2);
  let workspace = DEFAULT_WORKSPACE;
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--workspace' || arg === '--root') { workspace = path.resolve(args[index + 1] ?? DEFAULT_WORKSPACE); index += 1; }
    else if (arg === '--json') json = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tools/check-sdk-facade-contract.mjs [--workspace <path>] [--json]');
      process.exit(0);
    } else {
      console.error(`unknown option: ${arg}`);
      process.exit(2);
    }
  }
  const result = checkSdkFacadeContract(workspace);
  if (json) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) console.log(`SDK facade contract passed (${result.checked} package(s) with generated imports, ${result.total} package(s) inspected)`);
  else {
    console.error(`SDK facade contract failed (${result.violations.length} violation(s)):`);
    for (const violation of result.violations) {
      console.error(`- ${violation.packageName}: [${violation.kind}] ${path.relative(workspace, violation.file)} (TS${violation.diagnosticCode}): ${violation.message}`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMainModule) main();
