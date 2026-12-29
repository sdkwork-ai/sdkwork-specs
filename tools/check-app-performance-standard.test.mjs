#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkAppPerformanceStandard } from './check-app-performance-standard.mjs';

function writeFile(root, relativePath, content = '') {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function browserContract(overrides = {}) {
  return {
    schemaVersion: 1,
    applicationCode: 'demo',
    entries: [
      {
        id: 'home',
        architecture: 'pc',
        kind: 'browser-entry',
        pageClass: 'web-desktop',
        runtimeTargets: ['browser'],
        html: 'index.html',
        budget: {
          initialJsGzipBytes: 409600,
          initialCssGzipBytes: 49152,
          initialTotalGzipBytes: 458752,
          largestInitialChunkGzipBytes: 163840,
          initialAssetCount: 96,
          minLazyRouteChunks: 1,
        },
        lazyBoundaries: ['home route dynamic import'],
        gateCommand: 'pnpm check:size',
        evidence: ['Measured built entry graph.'],
      },
    ],
    ...overrides,
  };
}

function miniProgramContract(overrides = {}) {
  return {
    schemaVersion: 1,
    applicationCode: 'demo-mini-program',
    entries: [
      {
        id: 'mini-entry',
        architecture: 'mini-program',
        kind: 'mini-program-package',
        pageClass: 'mini-program',
        runtimeTargets: ['mini-program'],
        budget: {
          rootPackageBytesMax: 1572864,
          subpackageBytesMax: 1572864,
          firstInteractiveMsP75: 2000,
          routeTransitionMs: 300,
          jankFrameRatioPercent: 5,
        },
        lazyBoundaries: ['non-startup capability projected to subpackage'],
        gateCommand: 'pnpm --dir apps/sdkwork-demo-mini-program verify',
        evidence: ['Root package build measured under target.'],
      },
    ],
    ...overrides,
  };
}

function flutterContract(overrides = {}) {
  return {
    schemaVersion: 1,
    applicationCode: 'demo-flutter-mobile',
    entries: [
      {
        id: 'flutter-entry',
        architecture: 'flutter-mobile',
        kind: 'flutter-route',
        pageClass: 'native-mobile',
        runtimeTargets: ['flutter-android', 'flutter-ios'],
        budget: {
          firstInteractiveMsP75: 2000,
          routeTransitionMs: 300,
          jankFrameRatioPercent: 5,
        },
        lazyBoundaries: ['selected/visited tab pages constructed only'],
        gateCommand: 'pnpm --dir apps/sdkwork-demo-flutter-mobile check',
        evidence: ['Release build uses AOT, tree-shaken icons, split debug info.'],
      },
    ],
    ...overrides,
  };
}

function createRepoFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-'));
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-pc');
  writeFile(appRoot, 'package.json', JSON.stringify({
    name: 'sdkwork-demo-pc',
    scripts: { build: 'vite build', 'check:size': 'node scripts/audit-bundle-budget.mjs' },
  }));
  writeFile(
    appRoot,
    'index.html',
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
  );
  writeFile(appRoot, 'scripts/audit-bundle-budget.mjs', 'console.log("budget");\n');
  writeFile(
    appRoot,
    'src/App.tsx',
    'import { lazy } from "react";\nconst Home = lazy(() => import("./Home"));\nexport default Home;\n',
  );
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify(browserContract()));
  return { root, appRoot };
}

test('passes a compliant web PC application root', () => {
  const { root } = createRepoFixture();
  const { issues, checked } = checkAppPerformanceStandard(root);
  assert.deepEqual(issues, []);
  assert.equal(checked.length, 1);
  assert.equal(checked[0].applicable, true);
});

test('fails when root src statically imports a forbidden heavy library', () => {
  const { root, appRoot } = createRepoFixture();
  writeFile(
    appRoot,
    'src/App.tsx',
    'import * as echarts from "echarts";\nimport { lazy } from "react";\nconst Home = lazy(() => import("./Home"));\n',
  );
  const { issues } = checkAppPerformanceStandard(root);
  assert.ok(issues.some((issue) => issue.rule === 'APP-PERF-002' && /echarts/u.test(issue.message)));
});

test('allows type-only imports of heavy libraries', () => {
  const { root, appRoot } = createRepoFixture();
  writeFile(
    appRoot,
    'src/App.tsx',
    'import type { EChartsOption } from "echarts";\nimport { lazy } from "react";\nconst Home = lazy(() => import("./Home"));\nexport type { EChartsOption };\n',
  );
  const { issues } = checkAppPerformanceStandard(root);
  assert.deepEqual(issues, []);
});

test('fails when no route-level lazy loading evidence exists', () => {
  const { root, appRoot } = createRepoFixture();
  writeFile(appRoot, 'src/App.tsx', 'import Home from "./Home";\nexport default Home;\n');
  const { issues } = checkAppPerformanceStandard(root);
  assert.ok(issues.some((issue) => issue.rule === 'APP-PERF-001'));
});

test('fails when the bundle budget gate is missing', () => {
  const { root, appRoot } = createRepoFixture();
  fs.rmSync(path.join(appRoot, 'scripts/audit-bundle-budget.mjs'));
  writeFile(appRoot, 'package.json', JSON.stringify({ name: 'sdkwork-demo-pc', scripts: { build: 'vite build' } }));
  const { issues } = checkAppPerformanceStandard(root);
  assert.ok(issues.some((issue) => issue.rule === 'APP-PERF-003'));
});

test('fails when index.html has no module entry', () => {
  const { root, appRoot } = createRepoFixture();
  writeFile(appRoot, 'index.html', '<!doctype html><html><body><div id="root"></div></body></html>');
  const { issues } = checkAppPerformanceStandard(root);
  assert.ok(issues.some((issue) => issue.rule === 'APP-PERF-004'));
});

test('skips non-client common helper roots as architecture-specific', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-common-'));
  writeFile(path.join(root, 'apps', 'sdkwork-demo-common'), 'package.json', '{}');
  const { issues, checked } = checkAppPerformanceStandard(root);
  assert.deepEqual(issues, []);
  assert.equal(checked.length, 1);
  assert.equal(checked[0].applicable, false);
  assert.equal(checked[0].kind, 'non-client');
});

test('validates non-browser Flutter roots through the performance contract', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-flutter-'));
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-flutter-mobile');
  writeFile(appRoot, 'package.json', '{"name":"sdkwork-demo-flutter-mobile"}');
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify(flutterContract()));
  let result = checkAppPerformanceStandard(root);
  assert.deepEqual(result.issues, []);
  assert.equal(result.checked[0].applicable, true);

  fs.rmSync(path.join(appRoot, 'specs', 'performance.spec.json'));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => issue.rule === 'APP-PERF-005' && /missing specs\/performance\.spec\.json/u.test(issue.message)));

  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    ...flutterContract(),
    entries: [{ ...flutterContract().entries[0], kind: 'browser-entry' }],
  }));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => issue.rule === 'APP-PERF-005' && /does not match architecture "flutter-mobile"/u.test(issue.message)));

  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    ...flutterContract(),
    entries: [{ ...flutterContract().entries[0], budget: {} }],
  }));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => issue.rule === 'APP-PERF-005' && /firstInteractiveMsP75/u.test(issue.message)));
});

test('validates mini-program root package budget and architecture kind', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-mini-'));
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-mini-program');
  writeFile(appRoot, 'package.json', '{"name":"sdkwork-demo-mini-program"}');
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify(miniProgramContract()));
  let result = checkAppPerformanceStandard(root);
  assert.deepEqual(result.issues, []);

  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    ...miniProgramContract(),
    entries: [{ ...miniProgramContract().entries[0], budget: { rootPackageBytesMax: 2097152 } }],
  }));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => issue.rule === 'APP-PERF-005' && /1\.5 MiB target/u.test(issue.message)));
});

test('validates a declared performance contract shape', () => {
  const { root, appRoot } = createRepoFixture();
  let result = checkAppPerformanceStandard(root);
  assert.deepEqual(result.issues, []);

  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    schemaVersion: 2,
    applicationCode: 'Demo',
    entries: [{ id: 'home', kind: 'unknown', pageClass: 'unknown', runtimeTargets: [] }],
  }));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => issue.rule === 'APP-PERF-005'));

  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    ...browserContract(),
    entries: [{ ...browserContract().entries[0], lazyBoundaries: [], gateCommand: '', evidence: [] }],
  }));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => /lazyBoundaries/u.test(issue.message)));
  assert.ok(result.issues.some((issue) => /gateCommand/u.test(issue.message)));
  assert.ok(result.issues.some((issue) => /evidence/u.test(issue.message)));
});

test('scans sibling repositories from a workspace root', () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-workspace-'));
  const repoRoot = path.join(workspaceRoot, 'sdkwork-demo');
  const appRoot = path.join(repoRoot, 'apps', 'sdkwork-demo-pc');
  writeFile(appRoot, 'package.json', JSON.stringify({ name: 'sdkwork-demo-pc' }));
  writeFile(appRoot, 'index.html', '<!doctype html><html><body><script type="module" src="/src/main.tsx"></script></body></html>');
  writeFile(appRoot, 'src/App.tsx', 'import * as echarts from "echarts";\n');
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify(browserContract()));
  const { issues, checked } = checkAppPerformanceStandard(workspaceRoot);
  assert.equal(checked.length, 1);
  assert.equal(checked[0].app, 'sdkwork-demo/apps/sdkwork-demo-pc');
  assert.ok(issues.some((issue) => issue.rule === 'APP-PERF-002'));
});

test('checks static-web roots for entry document and performance contract', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-static-'));
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-static-web');
  writeFile(appRoot, 'package.json', '{"name":"sdkwork-demo-static-web"}');
  writeFile(appRoot, 'index.html', '<!doctype html><html><body><main>Landing</main></body></html>');
  writeFile(appRoot, 'src/core/layout.js', 'export const layout = true;\n');
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    schemaVersion: 1,
    applicationCode: 'demo-static-web',
    entries: [{
      id: 'landing',
      architecture: 'static-web',
      kind: 'browser-entry',
      pageClass: 'static-web',
      runtimeTargets: ['browser'],
      html: 'index.html',
      budget: {
        initialJsGzipBytes: 51200,
        initialCssGzipBytes: 61440,
        initialTotalGzipBytes: 112640,
        largestInitialChunkGzipBytes: 51200,
        initialAssetCount: 24,
        minLazyRouteChunks: 0,
      },
      lazyBoundaries: ['progressive enhancement script loaded per page group'],
      gateCommand: 'pnpm verify',
      evidence: ['Primary content is present in HTML without JavaScript.'],
    }],
  }));
  let result = checkAppPerformanceStandard(root);
  assert.deepEqual(result.issues, []);

  fs.rmSync(path.join(appRoot, 'specs', 'performance.spec.json'));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => issue.rule === 'APP-PERF-005' && /missing specs\/performance\.spec\.json/u.test(issue.message)));
});

test('rejects declared browser budgets looser than the page-class caps', () => {
  const { root, appRoot } = createRepoFixture();
  const contract = browserContract();
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    ...contract,
    entries: [{
      ...contract.entries[0],
      budget: {
        ...contract.entries[0].budget,
        initialJsGzipBytes: 500 * 1024,
        minLazyRouteChunks: 0,
      },
    }],
  }));
  const { issues } = checkAppPerformanceStandard(root);
  assert.ok(issues.some((issue) => /initialJsGzipBytes must not exceed the web-desktop cap/u.test(issue.message)));
  assert.ok(issues.some((issue) => /minLazyRouteChunks must be >= 1/u.test(issue.message)));
});

test('rejects non-browser budgets looser than the standard startup caps', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-flutter-cap-'));
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-flutter-mobile');
  writeFile(appRoot, 'package.json', '{"name":"sdkwork-demo-flutter-mobile"}');
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    ...flutterContract(),
    entries: [{
      ...flutterContract().entries[0],
      budget: {
        firstInteractiveMsP75: 3500,
        routeTransitionMs: 500,
        jankFrameRatioPercent: 12,
      },
    }],
  }));
  const result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => /firstInteractiveMsP75 must stay within the standard cap of 2000/u.test(issue.message)));
  assert.ok(result.issues.some((issue) => /routeTransitionMs must stay within the standard cap of 300/u.test(issue.message)));
  assert.ok(result.issues.some((issue) => /jankFrameRatioPercent must stay within the standard cap of 5/u.test(issue.message)));
});

test('requires mini-program startup metrics alongside the root package budget', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-mini-fields-'));
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-mini-program');
  writeFile(appRoot, 'package.json', '{"name":"sdkwork-demo-mini-program"}');
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    ...miniProgramContract(),
    entries: [{
      ...miniProgramContract().entries[0],
      budget: { rootPackageBytesMax: 1572864 },
    }],
  }));
  const result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => /firstInteractiveMsP75 must be a positive number/u.test(issue.message)));
  assert.ok(result.issues.some((issue) => /routeTransitionMs must be a positive number/u.test(issue.message)));
  assert.ok(result.issues.some((issue) => /jankFrameRatioPercent must be a positive number/u.test(issue.message)));
});
