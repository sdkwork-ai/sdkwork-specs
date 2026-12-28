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

test('skips non-browser roots as architecture-specific', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-native-'));
  writeFile(path.join(root, 'apps', 'sdkwork-demo-flutter-mobile'), 'package.json', '{}');
  const { issues, checked } = checkAppPerformanceStandard(root);
  assert.deepEqual(issues, []);
  assert.equal(checked.length, 1);
  assert.equal(checked[0].applicable, false);
  assert.equal(checked[0].kind, 'non-browser');
});

test('validates a declared performance contract shape', () => {
  const { root, appRoot } = createRepoFixture();
  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    schemaVersion: 1,
    applicationCode: 'demo',
    entries: [
      {
        id: 'home',
        kind: 'browser-entry',
        pageClass: 'web-desktop',
        runtimeTargets: ['browser'],
      },
    ],
  }));
  let result = checkAppPerformanceStandard(root);
  assert.deepEqual(result.issues, []);

  writeFile(appRoot, 'specs/performance.spec.json', JSON.stringify({
    schemaVersion: 2,
    applicationCode: 'Demo',
    entries: [{ id: 'home', kind: 'unknown', pageClass: 'unknown', runtimeTargets: [] }],
  }));
  result = checkAppPerformanceStandard(root);
  assert.ok(result.issues.some((issue) => issue.rule === 'APP-PERF-005'));
});

test('scans sibling repositories from a workspace root', () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-workspace-'));
  const repoRoot = path.join(workspaceRoot, 'sdkwork-demo');
  const appRoot = path.join(repoRoot, 'apps', 'sdkwork-demo-pc');
  writeFile(appRoot, 'package.json', JSON.stringify({ name: 'sdkwork-demo-pc' }));
  writeFile(appRoot, 'index.html', '<!doctype html><html><body><script type="module" src="/src/main.tsx"></script></body></html>');
  writeFile(appRoot, 'src/App.tsx', 'import * as echarts from "echarts";\n');
  const { issues, checked } = checkAppPerformanceStandard(workspaceRoot);
  assert.equal(checked.length, 1);
  assert.equal(checked[0].app, 'sdkwork-demo/apps/sdkwork-demo-pc');
  assert.ok(issues.some((issue) => issue.rule === 'APP-PERF-002'));
});

test('checks static-web roots for an entry document without requiring a budget gate', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-app-perf-static-'));
  const appRoot = path.join(root, 'apps', 'sdkwork-demo-static-web');
  writeFile(appRoot, 'package.json', '{"name":"sdkwork-demo-static-web"}');
  writeFile(appRoot, 'index.html', '<!doctype html><html><body><main>Landing</main></body></html>');
  writeFile(appRoot, 'src/core/layout.js', 'export const layout = true;\n');
  const { issues } = checkAppPerformanceStandard(root);
  assert.deepEqual(issues, []);
});
