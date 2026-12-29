#!/usr/bin/env node

/**
 * Static architecture gate for page-load performance.
 *
 * Authority: APP_PERFORMANCE_ARCHITECTURE_SPEC.md section 11,
 * PERFORMANCE_SPEC.md section 4.
 *
 * Checks every client application root (`-pc`, `-pad`, `-h5`, `-static-web`,
 * `-flutter-mobile`, `-mini-program`, `-uniapp`, `-uniappx`, `-unity`,
 * `-android-mobile`, `-ios-mobile`, `-harmony-mobile`, `-desktop`) for:
 * - a valid `specs/performance.spec.json` contract with architecture-matching
 *   entry kind, budgets, lazy boundaries, gate command, and evidence;
 * - browser roots: route-level lazy loading evidence, no forbidden heavy library
 *   statically imported by root `src/`, bundle-budget gate, and module entry.
 *
 * Non-client helper modules (`-common`) are reported as not applicable; their
 * architecture/verification evidence is owned by their consuming roots.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const ARCHITECTURE_DEFINITIONS = [
  { suffix: '-pc', architecture: 'pc', kind: 'web-spa', allowedKinds: ['browser-entry'] },
  { suffix: '-pad', architecture: 'pad', kind: 'web-spa', allowedKinds: ['browser-entry'] },
  { suffix: '-h5', architecture: 'h5', kind: 'web-spa', allowedKinds: ['browser-entry'] },
  { suffix: '-static-web', architecture: 'static-web', kind: 'static-web', allowedKinds: ['browser-entry'] },
  { suffix: '-flutter-mobile', architecture: 'flutter-mobile', kind: 'client-native', allowedKinds: ['flutter-route'] },
  { suffix: '-mini-program', architecture: 'mini-program', kind: 'client-mini-program', allowedKinds: ['mini-program-package'] },
  { suffix: '-uniappx', architecture: 'uniappx', kind: 'client-cross-platform', allowedKinds: ['mini-program-package', 'browser-entry', 'native-route'] },
  { suffix: '-uniapp', architecture: 'uniapp', kind: 'client-cross-platform', allowedKinds: ['mini-program-package', 'browser-entry', 'native-route'] },
  { suffix: '-unity', architecture: 'unity', kind: 'client-unity', allowedKinds: ['unity-scene'] },
  { suffix: '-harmony-mobile', architecture: 'harmony-mobile', kind: 'client-native-route', allowedKinds: ['native-route'] },
  { suffix: '-android-mobile', architecture: 'android-mobile', kind: 'client-native-route', allowedKinds: ['native-route'] },
  { suffix: '-ios-mobile', architecture: 'ios-mobile', kind: 'client-native-route', allowedKinds: ['native-route'] },
  { suffix: '-desktop', architecture: 'desktop', kind: 'client-desktop', allowedKinds: ['desktop-renderer', 'browser-entry'] },
];

const NON_CLIENT_SUFFIXES = ['-common'];

const REQUIRED_BUDGET_FIELDS_BY_KIND = {
  'browser-entry': ['initialJsGzipBytes', 'initialCssGzipBytes', 'initialTotalGzipBytes', 'largestInitialChunkGzipBytes', 'initialAssetCount', 'minLazyRouteChunks'],
  'mini-program-package': ['rootPackageBytesMax', 'firstInteractiveMsP75', 'routeTransitionMs', 'jankFrameRatioPercent'],
  'flutter-route': ['firstInteractiveMsP75', 'routeTransitionMs', 'jankFrameRatioPercent'],
  'native-route': ['firstInteractiveMsP75', 'routeTransitionMs', 'jankFrameRatioPercent'],
  'desktop-renderer': ['coldStartMsP75'],
  'unity-scene': ['startupAssetBytesMax'],
};

// Declared contract budgets are targets enforced by the release gate. They must
// never be looser than the page-class caps in PERFORMANCE_SPEC §4.1 and
// APP_PERFORMANCE_ARCHITECTURE_SPEC §2.
const PAGE_CLASS_BUDGET_CAPS = {
  'web-desktop': {
    initialJsGzipBytes: 400 * 1024,
    initialCssGzipBytes: 48 * 1024,
    initialTotalGzipBytes: 448 * 1024,
    largestInitialChunkGzipBytes: 160 * 1024,
    initialAssetCount: 96,
  },
  'web-mobile': {
    initialJsGzipBytes: 260 * 1024,
    initialCssGzipBytes: 40 * 1024,
    initialTotalGzipBytes: 300 * 1024,
    largestInitialChunkGzipBytes: 150 * 1024,
    initialAssetCount: 64,
  },
  transactional: {
    initialJsGzipBytes: 120 * 1024,
    initialCssGzipBytes: 10 * 1024,
    initialTotalGzipBytes: 130 * 1024,
    largestInitialChunkGzipBytes: 32 * 1024,
    initialAssetCount: 32,
  },
  'static-web': {
    initialJsGzipBytes: 50 * 1024,
    initialCssGzipBytes: 60 * 1024,
    initialTotalGzipBytes: 110 * 1024,
    largestInitialChunkGzipBytes: 50 * 1024,
    initialAssetCount: 24,
  },
  'admin-dense': {
    initialJsGzipBytes: 400 * 1024,
    initialCssGzipBytes: 48 * 1024,
    initialTotalGzipBytes: 448 * 1024,
    largestInitialChunkGzipBytes: 160 * 1024,
    initialAssetCount: 96,
  },
};

const NON_BROWSER_BUDGET_CAPS = {
  firstInteractiveMsP75: 2000,
  routeTransitionMs: 300,
  jankFrameRatioPercent: 5,
  coldStartMsP75: 3000,
  rootPackageBytesMax: Math.floor(1.5 * 1024 * 1024),
};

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

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validatePerformanceContract(appRoot, architecture, allowedKinds) {
  const contractPath = path.join(appRoot, 'specs', 'performance.spec.json');
  if (!fs.existsSync(contractPath)) {
    return ['missing specs/performance.spec.json; every client application root must declare its page classes, entry kinds, budgets, lazy boundaries, gate command, and evidence'];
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
  let architectureEntryCount = 0;
  contract.entries.forEach((entry, index) => {
    const label = `entries[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`${label} must be an object`);
      return;
    }
    if (typeof entry.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(entry.id)) {
      problems.push(`${label}.id must be lower kebab-case`);
    }
    if (typeof entry.architecture === 'string' && entry.architecture !== architecture) {
      problems.push(`${label}.architecture must be "${architecture}" for this application root`);
    }
    if (!PERFORMANCE_CONTRACT_KINDS.has(entry.kind)) {
      problems.push(`${label}.kind is not a supported entry kind`);
    } else if (!allowedKinds.includes(entry.kind)) {
      problems.push(`${label}.kind "${entry.kind}" does not match architecture "${architecture}" (allowed: ${allowedKinds.join(', ')})`);
    } else {
      architectureEntryCount += 1;
    }
    if (!PERFORMANCE_CONTRACT_PAGE_CLASSES.has(entry.pageClass)) {
      problems.push(`${label}.pageClass is not a supported page class`);
    }
    if (entry.kind === 'browser-entry' && !isNonEmptyString(entry.html)) {
      problems.push(`${label}.html must declare the browser entry HTML path (for example index.html)`);
    }
    if (!Array.isArray(entry.runtimeTargets) || entry.runtimeTargets.length === 0
      || entry.runtimeTargets.some((target) => typeof target !== 'string' || target.trim().length === 0)) {
      problems.push(`${label}.runtimeTargets must be a non-empty array of non-empty strings`);
    }
    if (!Array.isArray(entry.lazyBoundaries) || entry.lazyBoundaries.length === 0
      || entry.lazyBoundaries.some((boundary) => !isNonEmptyString(boundary))) {
      problems.push(`${label}.lazyBoundaries must be a non-empty array of non-empty strings`);
    }
    if (!isNonEmptyString(entry.gateCommand)) {
      problems.push(`${label}.gateCommand must be a non-empty string`);
    }
    const evidenceValid = isNonEmptyString(entry.evidence)
      || (Array.isArray(entry.evidence) && entry.evidence.length > 0 && entry.evidence.every((item) => isNonEmptyString(item)));
    if (!evidenceValid) {
      problems.push(`${label}.evidence must be a non-empty string or non-empty string array`);
    }
    if (PERFORMANCE_CONTRACT_KINDS.has(entry.kind)) {
      const requiredBudgetFields = REQUIRED_BUDGET_FIELDS_BY_KIND[entry.kind] ?? [];
      const budget = entry.budget;
      if (!budget || typeof budget !== 'object' || Array.isArray(budget)) {
        problems.push(`${label}.budget must declare the ${entry.kind} budget fields (${requiredBudgetFields.join(', ') || 'declared metrics'})`);
      } else {
        for (const field of requiredBudgetFields) {
          const value = budget[field];
          const valid = field === 'minLazyRouteChunks'
            ? typeof value === 'number' && Number.isFinite(value) && value >= 0
            : typeof value === 'number' && Number.isFinite(value) && value > 0;
          if (!valid) {
            problems.push(`${label}.budget.${field} must be ${field === 'minLazyRouteChunks' ? 'a non-negative' : 'a positive'} number for kind "${entry.kind}"`);
          }
        }
      }
      if (budget && typeof budget === 'object' && !Array.isArray(budget)) {
        if (entry.kind === 'browser-entry') {
          const caps = PAGE_CLASS_BUDGET_CAPS[entry.pageClass];
          if (caps) {
            for (const [field, cap] of Object.entries(caps)) {
              const value = budget[field];
              if (typeof value === 'number' && Number.isFinite(value) && value > cap) {
                problems.push(`${label}.budget.${field} must not exceed the ${entry.pageClass} cap of ${cap} bytes`);
              }
            }
          }
          if (entry.pageClass !== 'static-web'
            && typeof budget.minLazyRouteChunks === 'number'
            && budget.minLazyRouteChunks < 1) {
            problems.push(`${label}.budget.minLazyRouteChunks must be >= 1 for a lazy-route SPA entry`);
          }
        } else {
          for (const [field, cap] of Object.entries(NON_BROWSER_BUDGET_CAPS)) {
            const value = budget[field];
            if (typeof value === 'number' && Number.isFinite(value) && value > cap) {
              const detail = field === 'rootPackageBytesMax'
                ? `must stay <= 1.5 MiB target and within the standard cap of ${cap}`
                : `must stay within the standard cap of ${cap}`;
              problems.push(`${label}.budget.${field} ${detail}`);
            }
          }
        }
      }
    }
  });
  if (architectureEntryCount === 0) {
    problems.push(`entries must declare at least one entry kind for architecture "${architecture}"`);
  }
  return problems;
}

function matchesArchitecture(name) {
  for (const entry of ARCHITECTURE_DEFINITIONS) {
    if (name.endsWith(entry.suffix)) {
      return entry;
    }
  }
  for (const suffix of NON_CLIENT_SUFFIXES) {
    if (name.endsWith(suffix)) {
      return { architecture: suffix.slice(1), kind: 'non-client', allowedKinds: [] };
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
    if (app.kind === 'non-client') {
      checked.push({ app: app.relative, kind: app.kind, architecture: app.architecture, applicable: false });
      continue;
    }
    const packageJsonPath = path.join(app.root, 'package.json');
    if (!fs.existsSync(app.root) || !fs.existsSync(packageJsonPath)) {
      continue;
    }
    const packageJson = readJson(packageJsonPath);
    for (const problem of validatePerformanceContract(app.root, app.architecture, app.allowedKinds)) {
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
    `App performance standard passed: ${applicable.length} client root(s) checked`
      + `${checked.length > applicable.length ? `, ${checked.length - applicable.length} non-client module(s) skipped` : ''}`,
  );
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
