import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkSdkDualMode } from './check-sdk-dual-mode.mjs';

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-dual-mode-'));
  const repo = path.join(root, 'sdkwork-demo');
  writeJson(path.join(repo, 'package.json'), { name: 'sdkwork-demo', private: true });
  const family = path.join(repo, 'sdks', 'sdkwork-demo-app-sdk');
  const tsRoot = path.join(family, 'sdkwork-demo-app-sdk-typescript');
  writeJson(path.join(family, 'sdk-manifest.json'), {
    schemaVersion: 1,
    sdkFamily: 'sdkwork-demo-app-sdk',
    sdkName: 'sdkwork-demo-app-sdk',
    packageName: '@sdkwork/demo-app-sdk',
    sdkOwner: 'sdkwork-demo',
    languages: [{ language: 'typescript' }],
    typescript: { composedRoot: 'sdkwork-demo-app-sdk-typescript' },
  });
  const pkgPath = path.join(tsRoot, 'package.json');
  writeJson(pkgPath, {
    name: '@sdkwork/demo-app-sdk',
    version: '0.1.0',
    private: false,
    type: 'module',
    main: './src/index.ts',
    module: './src/index.ts',
    types: './src/index.ts',
    exports: { '.': { types: './src/index.ts', import: './src/index.ts', default: './src/index.ts' } },
    dependencies: { '@sdkwork/sdk-common': 'workspace:*' },
    files: ['src', 'dist', 'README.md'],
    publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
  });
  fs.mkdirSync(path.join(tsRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(tsRoot, 'src', 'index.ts'), 'export const demo = true;\n');
  return { root, tsRoot, pkgPath };
}

test('dual-mode check accepts a source-first SDK with local entries and dist release projection', () => {
  const ws = makeWorkspace();
  const result = checkSdkDualMode(ws.root);
  assert.equal(result.ok, true);
  assert.equal(result.checked, 1);
  assert.deepEqual(result.violations, []);
});

test('dual-mode check rejects filesystem dependencies and a missing local facade', () => {
  const ws = makeWorkspace();
  const pkg = JSON.parse(fs.readFileSync(ws.pkgPath, 'utf8'));
  pkg.dependencies['@sdkwork/local-only'] = 'file:../local-only';
  writeJson(ws.pkgPath, pkg);
  fs.rmSync(path.join(ws.tsRoot, 'src', 'index.ts'));
  const result = checkSdkDualMode(ws.root);
  assert.equal(result.ok, false);
  const kinds = new Set(result.violations.map((violation) => violation.kind));
  assert.ok(kinds.has('local-dependency-path'));
  assert.ok(kinds.has('local-target-missing'));
  assert.ok(kinds.has('local-facade-missing'));
});

test('dual-mode check rejects a source facade that imports a missing generated transport', () => {
  const ws = makeWorkspace();
  fs.writeFileSync(
    path.join(ws.tsRoot, 'src', 'index.ts'),
    "export * from '../generated/server-openapi/src/index';\n",
  );
  const result = checkSdkDualMode(ws.root);
  assert.equal(result.ok, false);
  assert.ok(result.violations.some((violation) => violation.kind === 'local-generated-import-missing'));
});
