#!/usr/bin/env node

/**
 * Static architecture gate for page-load performance.
 *
 * Authority: APP_PERFORMANCE_ARCHITECTURE_SPEC.md section 11,
 * PERFORMANCE_SPEC.md section 4.
 *
 * Checks browser client roots (`-pc`, `-pad`, `-h5`, `-static-web`) for:
 * - route-level lazy loading evidence (non-static-web SPA roots);
 * - no forbidden heavy library statically imported by root `src/`;
 * - presence of an entry-graph bundle budget gate (non-static-web browser roots);
 * - module entry script in the root HTML document (non-static-web).
 *
 * Non-browser roots are reported as not applicable; their architecture specs
 * define their own verification evidence.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const BROWSER_ARCHITECTURE_SUFFIXES = [
  { suffix: '-pc', architecture: 'pc', kind: 'web-spa' },
  { suffix: '-pad', architecture: 'pad', kind: 'web-spa' },
  { suffix: '-h5', architecture: 'h5', kind: 'web-spa' },
  { suffix: '-static-web', architecture: 'static-web', kind: 'static-web' },
];

const NON_BROWSER_SUFFIXES = [
  '-flutter-mobile',
  '-mini-program',
  '-uniappx',
  '-uniapp',
  '-unity',
  '-harmony-mobile',
  '-android-mobile',
  '-ios-mobile',
  '-common',
  '-desktop',
];

export const FORBIDDEN_ENTRY_IMPORT_PACKAGES = [
  'echarts',
  'recharts',
  'chart.js',
  'd3',
  'highcharts',
  'lightweight-charts',
  '@tiptap/react',
  '@tiptap/core',
  '@tiptap/starter-kit',
  'prosemirror-state',
  'prosemirror-view',
  'slate',
  'quill',
  'monaco-editor',
  '@monaco-editor/react',
  '@codemirror/state',
  '@codemirror/view',
  '@uiw/react-codemirror',
  'jspdf',
  'pdfjs-dist',
  'pdf-lib',
  'docx',
  'xlsx',
  'exceljs',
  'mammoth',
  'react-syntax-highlighter',
  'prismjs',
  'highlight.js',
  'shiki',
  'react-markdown',
  'three',
  '@react-three/fiber',
  '@react-three/drei',
  'babylonjs',
  '@tensorflow/tfjs',
  'onnxruntime-web',
  '@mediapipe/tasks-vision',
  'sql.js',
  'video.js',
  'hls.js',
  'flv.js',
  'leaflet',
  'mapbox-gl',
  'maplibre-gl',
  'qrcode',
  'react-qr-code',
  'jszip',
];

const STATIC_IMPORT_FROM_PATTERN = /(?:^|\n)\s*import\s+(?!type\b)[\s\S]*?\bfrom\s*["']([^"']+)["']/gu;
const STATIC_SIDE_EFFECT_IMPORT_PATTERN = /(?:^|\n)\s*import\s*["']([^"']+)["']/gu;
const STATIC_EXPORT_FROM_PATTERN = /(?:^|\n)\s*export\s+(?!type\b)[\s\S]*?\bfrom\s*["']([^"']+)["']/gu;
const STATIC_REQUIRE_PATTERN = /\brequire\(\s*["']([^"']+)["']\s*\)/gu;
const LAZY_IMPORT_PATTERN = /\b(?:lazy\s*\(|React\.lazy\s*\(|lazyNamed\s*\(|defineAsyncComponent\s*\(|import\s*\(\s*["'`]|import\s*\(\s*[a-zA-Z_$])/u;
const PERFORMANCE_CONTRACT_PAGE_CLASSES = new Set([
  'web-desktop',
  'web-mobile',
  'transactional',
  'static-web',
  'admin-dense',
  'native-mobile',
  'desktop',
  'mini-program',
  'unity',
]);
const PERFORMANCE_CONTRACT_KINDS = new Set([
  'browser-entry',
  'native-route',
  'mini-program-package',
  'flutter-route',
  'desktop-renderer',
  'unity-scene',
]);

function validatePerformanceContract(appRoot) {
  const contractPath = path.join(appRoot, 'specs', 'performance.spec.json');
  if (!fs.existsSync(contractPath)) {
    return [];
  }
  const problems = [];
  const contract = readJson(contractPath);
  if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
    return ['specs/performance.spec.json is not a valid JSON object'];
  }
  if (contract.schemaVersion !== 1) {
    problems.push('schemaVersion must be 1');
  }
  if (typeof contract.applicationCode !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(contract.applicationCode)) {
    problems.push('applicationCode must be lower kebab-case');
  }
  if (!Array.isArray(contract.entries) || contract.entries.length === 0) {
    problems.push('entries must be a non-empty array');
    return problems;
  }
  contract.entries.forEach((entry, index) => {
    const label = `entries[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`${label} must be an object`);
      return;
    }
    if (typeof entry.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(entry.id)) {
      problems.push(`${label}.id must be lower kebab-case`);
    }
    if (!PERFORMANCE_CONTRACT_KINDS.has(entry.kind)) {
      problems.push(`${label}.kind is not a supported entry kind`);
    }
    if (!PERFORMANCE_CONTRACT_PAGE_CLASSES.has(entry.pageClass)) {
      problems.push(`${label}.pageClass is not a supported page class`);
    }
    if (!Array.isArray(entry.runtimeTargets) || entry.runtimeTargets.length === 0) {
      problems.push(`${label}.runtimeTargets must be a non-empty array`);
    }
  });
  return problems;
}

function matchesArchitecture(name) {
  for (const entry of BROWSER_ARCHITECTURE_SUFFIXES) {
    if (name.endsWith(entry.suffix)) {
      return entry;
    }
  }
  for (const suffix of NON_BROWSER_SUFFIXES) {
    if (name.endsWith(suffix)) {
      return { architecture: suffix.slice(1), kind: 'non-browser' };
    }
  }
  return null;
}

function listApplicationRoots(inputRoot) {
  const appsDir = path.join(inputRoot, 'apps');
  if (fs.existsSync(appsDir) && fs.statSync(appsDir).isDirectory()) {
    const roots = [];
    for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('sdkwork-')) {
        continue;
      }
      const matched = matchesArchitecture(entry.name);
      if (!matched) {
        continue;
      }
      roots.push({
        name: entry.name,
        root: path.join(appsDir, entry.name),
        relative: `apps/${entry.name}`,
        ...matched,
      });
    }
    return roots;
  }
  const ownName = path.basename(inputRoot);
  const matched = matchesArchitecture(ownName);
  if (matched) {
    return [{ name: ownName, root: inputRoot, relative: '.', ...matched }];
  }
  // Workspace root: scan sibling repository roots (`sdkwork-*`), each of which
  // may contain an `apps/` directory.
  if (!fs.existsSync(inputRoot) || !fs.statSync(inputRoot).isDirectory()) {
    return [];
  }
  const roots = [];
  for (const entry of fs.readdirSync(inputRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('sdkwork-')) {
      continue;
    }
    const repoRoot = path.join(inputRoot, entry.name);
    const repoAppsDir = path.join(repoRoot, 'apps');
    if (!fs.existsSync(repoAppsDir) || !fs.statSync(repoAppsDir).isDirectory()) {
      continue;
    }
    for (const appEntry of fs.readdirSync(repoAppsDir, { withFileTypes: true })) {
      if (!appEntry.isDirectory() || !appEntry.name.startsWith('sdkwork-')) {
        continue;
      }
      const appMatched = matchesArchitecture(appEntry.name);
      if (!appMatched) {
        continue;
      }
      roots.push({
        name: appEntry.name,
        root: path.join(repoAppsDir, appEntry.name),
        relative: `${entry.name}/apps/${appEntry.name}`,
        ...appMatched,
      });
    }
  }
  return roots;
}

function collectFiles(directory, { extensions, skipDirectories = new Set(['node_modules', 'dist', 'build', '.git']) }) {
  const files = [];
  if (!fs.existsSync(directory)) {
    return files;
  }
  const stack = [directory];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!skipDirectories.has(entry.name)) {
          stack.push(path.join(current, entry.name));
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      if (extensions.some((extension) => entry.name.endsWith(extension))) {
        files.push(path.join(current, entry.name));
      }
    }
  }
  return files;
}

function importedPackageNames(source) {
  const specifiers = new Set();
  for (const pattern of [
    STATIC_IMPORT_FROM_PATTERN,
    STATIC_SIDE_EFFECT_IMPORT_PATTERN,
    STATIC_EXPORT_FROM_PATTERN,
    STATIC_REQUIRE_PATTERN,
  ]) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) {
      specifiers.add(match[1]);
    }
  }
  return specifiers;
}

function isForbiddenHeavySpecifier(specifier) {
  return FORBIDDEN_ENTRY_IMPORT_PACKAGES.some((packageName) => (
    specifier === packageName || specifier.startsWith(`${packageName}/`)
  ));
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function hasBudgetGate(appRoot, packageJson) {
  const scripts = packageJson?.scripts ?? {};
  const scriptValues = Object.values(scripts)
    .filter((value) => typeof value === 'string');
  if (scriptValues.some((value) => /audit-bundle-budget|size-limit|bundle-budget|check:size/u.test(value))) {
    return true;
  }
  const directCandidates = [
    '.size-limit.json',
    '.size-limit.cjs',
    '.size-limit.mjs',
    'scripts/audit-bundle-budget.mjs',
    'scripts/audit-bundle-budget.cjs',
    'specs/performance.spec.json',
  ];
  if (directCandidates.some((candidate) => fs.existsSync(path.join(appRoot, candidate)))) {
    return true;
  }
  const scriptFiles = collectFiles(path.join(appRoot, 'scripts'), {
    extensions: ['.mjs', '.js', '.cjs', '.ts'],
  });
  return scriptFiles.some((filePath) => /bundle-budget|size-limit|performance-budget/u.test(path.basename(filePath)));
}

function hasModuleEntryScript(indexHtml) {
  for (const match of indexHtml.matchAll(/<script\b[^>]*>/gu)) {
    const tag = match[0];
    if (/\btype=["']module["']/u.test(tag) && /\bsrc=["'][^"']+["']/u.test(tag)) {
      return true;
    }
  }
  return false;
}

/**
 * Check one repository/application root for page-load performance architecture.
 *
 * @param {string} inputRoot repository root (with `apps/`) or one application root
 * @returns {{ issues: Array<{ app: string, rule: string, message: string }>, checked: Array<object> }}
 */
export function checkAppPerformanceStandard(inputRoot) {
  const issues = [];
  const checked = [];
  const roots = listApplicationRoots(inputRoot);
  for (const app of roots) {
    if (app.kind === 'non-browser') {
      checked.push({ app: app.relative, kind: app.kind, architecture: app.architecture, applicable: false });
      continue;
    }
    const packageJsonPath = path.join(app.root, 'package.json');
    if (!fs.existsSync(app.root) || !fs.existsSync(packageJsonPath)) {
      continue;
    }
    const packageJson = readJson(packageJsonPath);
    for (const problem of validatePerformanceContract(app.root)) {
      issues.push({
        app: app.relative,
        rule: 'APP-PERF-005',
        message: `specs/performance.spec.json: ${problem}`,
      });
    }
    const srcRoot = path.join(app.root, 'src');
    const sourceFiles = collectFiles(srcRoot, {
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
    });

    // APP-PERF-002: forbidden heavy static imports in root src/.
    for (const filePath of sourceFiles) {
      const source = fs.readFileSync(filePath, 'utf8');
      for (const specifier of importedPackageNames(source)) {
        if (!isForbiddenHeavySpecifier(specifier)) {
          continue;
        }
        issues.push({
          app: app.relative,
          rule: 'APP-PERF-002',
          message: `root src module statically imports heavy package "${specifier}" (${path.relative(app.root, filePath).replaceAll('\\', '/')}); load it through dynamic import() at the point of use`,
        });
      }
    }

    if (app.kind === 'web-spa') {
      // APP-PERF-001: route-level lazy loading evidence across src/ and packages/.
      const packageFiles = collectFiles(path.join(app.root, 'packages'), {
        extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
      });
      const lazyEvidence = [...sourceFiles, ...packageFiles].some((filePath) => (
        LAZY_IMPORT_PATTERN.test(fs.readFileSync(filePath, 'utf8'))
      ));
      if (!lazyEvidence) {
        issues.push({
          app: app.relative,
          rule: 'APP-PERF-001',
          message: 'no route-level lazy loading evidence (dynamic import()/lazy route) found in src/ or packages/',
        });
      }

      // APP-PERF-003: built artifact bundle budget gate must exist.
      if (!hasBudgetGate(app.root, packageJson)) {
        issues.push({
          app: app.relative,
          rule: 'APP-PERF-003',
          message: 'missing bundle budget gate (expected .size-limit.json, scripts/audit-bundle-budget.mjs, specs/performance.spec.json, or a package script invoking the budget gate)',
        });
      }

      // APP-PERF-004: root HTML must carry a module entry script.
      const indexHtmlPath = path.join(app.root, 'index.html');
      if (!fs.existsSync(indexHtmlPath)) {
        issues.push({
          app: app.relative,
          rule: 'APP-PERF-004',
          message: 'missing root index.html entry document',
        });
      } else if (!hasModuleEntryScript(fs.readFileSync(indexHtmlPath, 'utf8'))) {
        issues.push({
          app: app.relative,
          rule: 'APP-PERF-004',
          message: 'index.html has no <script type="module" src="..."> primary entry',
        });
      }
    } else if (app.kind === 'static-web') {
      const indexCandidates = [
        path.join(app.root, 'index.html'),
        path.join(app.root, 'src', 'pages', 'index.html'),
      ];
      if (!indexCandidates.some((candidate) => fs.existsSync(candidate))) {
        issues.push({
          app: app.relative,
          rule: 'APP-PERF-004',
          message: 'static web root has no index.html or src/pages/index.html entry',
        });
      }
    }

    checked.push({
      app: app.relative,
      kind: app.kind,
      architecture: app.architecture,
      applicable: true,
      sourceFileCount: sourceFiles.length,
    });
  }
  return { issues, checked };
}

function printHelp() {
  console.log(`Usage: node check-app-performance-standard.mjs [options]

Options:
  --root <path>       Repository root (with apps/) or one application root.
  --app-root <path>   One application root.
  --workspace <path>  Workspace root (same as --root).
  -h, --help          Show this help.
`);
}

function runCli() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      'app-root': { type: 'string' },
      workspace: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    printHelp();
    return;
  }
  const targetRoot = path.resolve(values['app-root'] ?? values.workspace ?? values.root ?? process.cwd());
  const { issues, checked } = checkAppPerformanceStandard(targetRoot);
  const applicable = checked.filter((entry) => entry.applicable);
  if (issues.length > 0) {
    for (const issue of issues) {
      console.error(`FAIL [${issue.rule}] ${issue.app}: ${issue.message}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `App performance standard passed: ${applicable.length} browser root(s) checked`
      + `${checked.length > applicable.length ? `, ${checked.length - applicable.length} non-browser root(s) skipped (architecture-specific verification)` : ''}`,
  );
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
