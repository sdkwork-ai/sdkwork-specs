/**
 * Unit tests for dynamic package discovery, dependency closure, publish
 * ordering, semver ranges, tarball validation, and tarball reading.
 *
 * Run with: node --test tools/publish-package-flow.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  discoverPublishableComponents,
  isPublishableReactLibrary,
} from './lib/sdk-publish/discover-publishable-components.mjs';
import {
  buildPublishPlan,
  expandDependencyClosure,
  orderPlan,
} from './lib/sdk-publish/publish-plan.mjs';
import { satisfies } from './lib/sdk-publish/semver.mjs';
import { readPackageTarball } from './lib/sdk-publish/tar.mjs';
import { normalizeDtsSpecifiersInTarball } from './lib/sdk-publish/dts-normalize.mjs';
import { validateArtifact } from './lib/sdk-publish/publishers/typescript.mjs';

function makeTempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-pubflow-'));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

/** Build a gzipped tar buffer from `{ name, content }` entries. */
function buildTarGz(entries) {
  const blocks = [];
  for (const entry of entries) {
    const content = Buffer.from(entry.content ?? '', 'utf8');
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, 'utf8');
    header.write('0000644\0', 100, 8, 'ascii');
    header.write('0000000\0', 108, 8, 'ascii');
    header.write('0000000\0', 116, 8, 'ascii');
    header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
    header.write('00000000000\0', 136, 12, 'ascii');
    header.write('        ', 148, 8, 'ascii');
    header.write(entry.type === 'dir' ? '5' : '0', 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    blocks.push(header);
    if (content.length > 0) {
      blocks.push(content);
      const pad = (512 - (content.length % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad));
    }
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

test('isPublishableReactLibrary requires @sdkwork scope, non-private, react peer and an entry', () => {
  assert.equal(isPublishableReactLibrary({ name: '@sdkwork/ui-pc-react', exports: { '.': './dist/index.js' }, peerDependencies: { react: '>=18' } }), true);
  assert.equal(isPublishableReactLibrary({ name: '@sdkwork/ui-pc-react', exports: { '.': './dist/index.js' }, peerDependencies: { react: '>=18' }, private: true }), false);
  assert.equal(isPublishableReactLibrary({ name: '@sdkwork/ui-pc-react', exports: { '.': './dist/index.js' } }), false);
  assert.equal(isPublishableReactLibrary({ name: '@sdkwork/ui-pc-react', peerDependencies: { react: '>=18' } }), false);
  assert.equal(isPublishableReactLibrary({ name: 'other/ui-pc-react', exports: { '.': './dist/index.js' }, peerDependencies: { react: '>=18' } }), false);
});

test('discoverPublishableComponents finds public libraries, skips private and app packages, and tracks new/deleted modules', () => {
  const ws = makeTempWorkspace();

  // Public library at repository top level.
  const ui = path.join(ws, 'sdkwork-ui');
  fs.mkdirSync(ui, { recursive: true });
  fs.writeFileSync(path.join(ws, 'sdkwork-ui', 'AGENTS.md'), '# ui');
  writeJson(path.join(ui, 'sdkwork-ui-pc-react', 'package.json'), {
    name: '@sdkwork/ui-pc-react',
    version: '1.2.0',
    main: './dist/index.js',
    peerDependencies: { react: '>=18' },
  });
  // Private library in the same repository.
  writeJson(path.join(ui, 'sdkwork-ui-mobile-react', 'package.json'), {
    name: '@sdkwork/ui-mobile-react',
    version: '1.2.0',
    main: './src/index.ts',
    peerDependencies: { react: '>=18' },
    private: true,
  });
  // App-internal component packages are never library candidates.
  writeJson(path.join(ui, 'apps', 'sdkwork-ui-pc', 'packages', 'feature', 'package.json'), {
    name: '@sdkwork/ui-pc-feature',
    version: '1.0.0',
    main: './src/index.tsx',
    peerDependencies: { react: '>=18' },
  });

  let items = discoverPublishableComponents(ws);
  assert.deepEqual(items.map((item) => item.sdkFamily), ['@sdkwork/ui-pc-react']);
  assert.equal(items[0].kind, 'component');
  assert.equal(items[0].repoName, 'sdkwork-ui');

  // New repository appears automatically.
  const core = path.join(ws, 'sdkwork-core');
  fs.mkdirSync(core, { recursive: true });
  fs.writeFileSync(path.join(core, 'AGENTS.md'), '# core');
  writeJson(path.join(core, 'sdkwork-core-pc-react', 'package.json'), {
    name: '@sdkwork/core-pc-react',
    version: '0.1.0',
    main: './src/index.ts',
    peerDependencies: { react: '>=18', 'react-dom': '>=18' },
  });
  items = discoverPublishableComponents(ws);
  assert.deepEqual(items.map((item) => item.sdkFamily).sort(), ['@sdkwork/core-pc-react', '@sdkwork/ui-pc-react']);

  // Deleted repository disappears automatically.
  fs.rmSync(core, { recursive: true, force: true });
  items = discoverPublishableComponents(ws);
  assert.deepEqual(items.map((item) => item.sdkFamily), ['@sdkwork/ui-pc-react']);
});

test('discoverPublishableComponents scans nested workspace package trees and skips private feature packages', () => {
  const ws = makeTempWorkspace();
  // Monorepo container package (private) with nested public feature packages.
  writeJson(path.join(ws, 'sdkwork-app', 'AGENTS.md'), '');
  writeJson(path.join(ws, 'sdkwork-app', 'sdkwork-app-pc-react', 'package.json'), {
    name: '@sdkwork/app-pc-react',
    version: '0.1.0',
    private: true,
    main: './src/index.ts',
    peerDependencies: { react: '>=18' },
  });
  writeJson(path.join(ws, 'sdkwork-app', 'sdkwork-app-pc-react', 'packages', 'sdkwork-app-core', 'package.json'), {
    name: '@sdkwork/app-core',
    version: '1.0.0',
    private: true,
    main: './src/index.ts',
  });
  writeJson(path.join(ws, 'sdkwork-app', 'sdkwork-app-pc-react', 'packages', 'sdkwork-app-news', 'package.json'), {
    name: '@sdkwork/app-news',
    version: '1.0.0',
    main: './src/index.ts',
    peerDependencies: { react: '>=18' },
    dependencies: { '@sdkwork/app-core': 'workspace:*' },
  });
  writeJson(path.join(ws, 'sdkwork-app', 'sdkwork-app-pc-react', 'packages', 'sdkwork-app-internal', 'package.json'), {
    name: '@sdkwork/app-internal',
    version: '1.0.0',
    private: true,
    main: './src/index.ts',
    peerDependencies: { react: '>=18' },
  });
  // Grouped packages tree: <repo>/packages/<group>/<group>/<pkg>.
  writeJson(path.join(ws, 'sdkwork-lib', 'AGENTS.md'), '');
  writeJson(path.join(ws, 'sdkwork-lib', 'packages', 'common', 'ui', 'sdkwork-widget-react', 'package.json'), {
    name: '@sdkwork/widget-react',
    version: '0.2.0',
    main: './dist/index.js',
    peerDependencies: { react: '>=18' },
  });

  const items = discoverPublishableComponents(ws);
  assert.deepEqual(items.map((item) => item.sdkFamily).sort(), ['@sdkwork/app-news', '@sdkwork/widget-react']);

  // A nested public component whose runtime dependency is private must hard-fail the plan.
  const plan = buildPublishPlan({ workspaceRoot: ws, items });
  assert.equal(plan.errors.length, 1);
  assert.match(plan.errors[0], /@sdkwork\/app-news/);
  assert.match(plan.errors[0], /@sdkwork\/app-core/);
  assert.match(plan.errors[0], /private package/);

  // Deleted nested package disappears automatically.
  fs.rmSync(path.join(ws, 'sdkwork-app', 'sdkwork-app-pc-react', 'packages', 'sdkwork-app-news'), { recursive: true, force: true });
  assert.deepEqual(discoverPublishableComponents(ws).map((item) => item.sdkFamily), ['@sdkwork/widget-react']);
});

test('dependency closure adds publishable workspace runtime deps and orders them first', () => {
  const ws = makeTempWorkspace();
  writeJson(path.join(ws, 'sdkwork-core', 'AGENTS.md'), '');
  const compDir = path.join(ws, 'sdkwork-core', 'sdkwork-core-pc-react');
  writeJson(path.join(compDir, 'package.json'), {
    name: '@sdkwork/core-pc-react',
    version: '0.1.0',
    main: './src/index.ts',
    peerDependencies: { react: '>=18' },
    dependencies: { '@sdkwork/sdk-common': 'workspace:*' },
  });
  writeJson(path.join(ws, 'sdkwork-sdk-commons', 'AGENTS.md'), '');
  writeJson(path.join(ws, 'sdkwork-sdk-commons', 'sdkwork-sdk-common-typescript', 'package.json'), {
    name: '@sdkwork/sdk-common',
    version: '1.0.10',
    main: './dist/index.js',
    dependencies: { '@sdkwork/utils': 'workspace:*' },
  });
  writeJson(path.join(ws, 'sdkwork-utils', 'AGENTS.md'), '');
  writeJson(path.join(ws, 'sdkwork-utils', 'packages', 'sdkwork-utils-typescript', 'package.json'), {
    name: '@sdkwork/utils',
    version: '0.11.1',
    main: './src/index.ts',
  });

  const component = discoverPublishableComponents(ws)[0];
  const plan = buildPublishPlan({ workspaceRoot: ws, items: [component] });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.items.map((item) => item.sdkFamily), ['@sdkwork/utils', '@sdkwork/sdk-common', '@sdkwork/core-pc-react']);
  assert.deepEqual(plan.items.map((item) => item.kind), ['dependency', 'dependency', 'component']);
});

test('dependency closure rejects runtime dependencies on private workspace packages', () => {
  const ws = makeTempWorkspace();
  writeJson(path.join(ws, 'sdkwork-ui', 'AGENTS.md'), '');
  writeJson(path.join(ws, 'sdkwork-ui', 'sdkwork-ui-pc-react', 'package.json'), {
    name: '@sdkwork/ui-pc-react',
    version: '0.1.0',
    main: './dist/index.js',
    peerDependencies: { react: '>=18' },
    dependencies: { '@sdkwork/internal-helper': 'workspace:*' },
  });
  writeJson(path.join(ws, 'sdkwork-iam', 'AGENTS.md'), '');
  writeJson(path.join(ws, 'sdkwork-iam', 'internal-helper', 'package.json'), {
    name: '@sdkwork/internal-helper',
    version: '0.1.0',
    private: true,
    main: './src/index.ts',
  });

  const component = discoverPublishableComponents(ws)[0];
  const plan = buildPublishPlan({ workspaceRoot: ws, items: [component] });
  assert.equal(plan.errors.length, 1);
  assert.match(plan.errors[0], /private package/);
  assert.match(plan.errors[0], /@sdkwork\/internal-helper/);
});

test('orderPlan detects dependency cycles', () => {
  const ws = makeTempWorkspace();
  writeJson(path.join(ws, 'sdkwork-a', 'AGENTS.md'), '');
  const itemA = {
    kind: 'dependency',
    repoName: 'sdkwork-a',
    sdkFamily: '@sdkwork/a',
    language: 'typescript',
    languageRoot: path.join(ws, 'sdkwork-a', 'a'),
    familyRoot: path.join(ws, 'sdkwork-a', 'a'),
    manifest: {},
  };
  const itemB = {
    kind: 'dependency',
    repoName: 'sdkwork-a',
    sdkFamily: '@sdkwork/b',
    language: 'typescript',
    languageRoot: path.join(ws, 'sdkwork-a', 'b'),
    familyRoot: path.join(ws, 'sdkwork-a', 'b'),
    manifest: {},
  };
  writeJson(path.join(itemA.languageRoot, 'package.json'), { name: '@sdkwork/a', version: '1.0.0', dependencies: { '@sdkwork/b': 'workspace:*' } });
  writeJson(path.join(itemB.languageRoot, 'package.json'), { name: '@sdkwork/b', version: '1.0.0', dependencies: { '@sdkwork/a': 'workspace:*' } });

  const result = orderPlan([itemA, itemB]);
  assert.ok(result.errors.some((error) => /cycle/.test(error)));
});

test('satisfies handles caret, tilde, comparator, exact and union ranges', () => {
  assert.equal(satisfies('1.0.10', '^1.0.9'), true);
  assert.equal(satisfies('2.0.0', '^1.0.9'), false);
  assert.equal(satisfies('0.11.1', '^0.11.0'), true);
  assert.equal(satisfies('0.12.0', '^0.11.0'), false);
  assert.equal(satisfies('0.0.3', '^0.0.2'), false);
  assert.equal(satisfies('1.4.2', '~1.4.0'), true);
  assert.equal(satisfies('1.5.0', '~1.4.0'), false);
  assert.equal(satisfies('18.2.0', '>=18.0.0 <20.0.0'), true);
  assert.equal(satisfies('20.0.0', '>=18.0.0 <20.0.0'), false);
  assert.equal(satisfies('19.3.1', '>=18'), true);
  assert.equal(satisfies('1.0.0', '1.0.0'), true);
  assert.equal(satisfies('1.0.1', '1.0.0'), false);
  assert.equal(satisfies('2.0.0', '^1.0.0 || ^2.0.0'), true);
  assert.equal(satisfies('3.0.0', '^1.0.0 || ^2.0.0'), false);
});

test('readPackageTarball reads package.json and file list', () => {
  const dir = makeTempWorkspace();
  const tgz = path.join(dir, 'fake-1.0.0.tgz');
  fs.writeFileSync(tgz, buildTarGz([
    { name: 'package/package.json', content: JSON.stringify({ name: '@sdkwork/fake', version: '1.0.0' }) },
    { name: 'package/dist/index.js', content: 'export {};' },
    { name: 'package/README.md', content: '# fake' },
  ]));
  const parsed = readPackageTarball(tgz);
  assert.equal(parsed.packageJson.name, '@sdkwork/fake');
  assert.deepEqual(parsed.files.sort(), ['README.md', 'dist/index.js', 'package.json']);
});

test('validateArtifact fails on unresolved workspace protocol, duplicate react dependency, missing export target and unpublished dependency', async () => {
  const dir = makeTempWorkspace();
  const tgz = path.join(dir, 'bad-1.0.0.tgz');
  fs.writeFileSync(tgz, buildTarGz([
    {
      name: 'package/package.json',
      content: JSON.stringify({
        name: '@sdkwork/bad',
        version: '1.0.0',
        main: './dist/index.js',
        exports: { '.': { import: './dist/index.js', types: './dist/index.d.ts' } },
        dependencies: {
          react: '^18.0.0',
          '@sdkwork/unpublished-dep': '^9.9.9',
          '@sdkwork/leaked-workspace': 'workspace:*',
        },
      }),
    },
    { name: 'package/dist/index.js', content: '' },
  ]));

  const result = await validateArtifact({ tarballPath: tgz, packageName: '@sdkwork/bad', version: '1.0.0' });
  assert.equal(result.ok, false);
  const joined = result.errors.join('\n');
  assert.match(joined, /workspace:\*/);
  assert.match(joined, /"react" must be a peerDependency/);
  assert.match(joined, /dist\/index\.d\.ts/);
  assert.match(joined, /@sdkwork\/unpublished-dep/);
});

test('validateArtifact accepts resolved workspace deps when present in plannedVersions', async () => {
  const dir = makeTempWorkspace();
  const tgz = path.join(dir, 'good-1.0.0.tgz');
  fs.writeFileSync(tgz, buildTarGz([
    {
      name: 'package/package.json',
      content: JSON.stringify({
        name: '@sdkwork/good',
        version: '1.0.0',
        main: './dist/index.js',
        exports: { '.': { import: './dist/index.js', types: './dist/index.d.ts' } },
        peerDependencies: { react: '>=18.0.0 <20.0.0' },
        dependencies: { '@sdkwork/planned-dep': '1.2.3' },
      }),
    },
    { name: 'package/dist/index.js', content: '' },
    { name: 'package/dist/index.d.ts', content: '' },
  ]));

  const ok = await validateArtifact({
    tarballPath: tgz,
    packageName: '@sdkwork/good',
    version: '1.0.0',
    plannedVersions: new Map([['@sdkwork/planned-dep', '1.2.3']]),
  });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.ok, true);
});

test('validateArtifact rejects tarballs whose entry points resolve to TypeScript sources', async () => {
  const dir = makeTempWorkspace();
  const tgz = path.join(dir, 'source-first-1.0.0.tgz');
  fs.writeFileSync(tgz, buildTarGz([
    {
      name: 'package/package.json',
      content: JSON.stringify({
        name: '@sdkwork/source-first',
        version: '1.0.0',
        type: 'module',
        exports: { '.': { types: './src/index.ts', import: './src/index.ts', default: './src/index.ts' } },
      }),
    },
    { name: 'package/src/index.ts', content: 'export const x = 1;' },
  ]));

  const result = await validateArtifact({ tarballPath: tgz, packageName: '@sdkwork/source-first', version: '1.0.0' });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /TypeScript sources as entry points/);
});

test('validateArtifact rejects .d.ts files with extensionless relative specifiers', async () => {
  const dir = makeTempWorkspace();
  const tgz = path.join(dir, 'dts-extensionless-1.0.0.tgz');
  fs.writeFileSync(tgz, buildTarGz([
    {
      name: 'package/package.json',
      content: JSON.stringify({
        name: '@sdkwork/dts-bad',
        version: '1.0.0',
        main: './dist/index.js',
        types: './dist/index.d.ts',
        exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
      }),
    },
    { name: 'package/dist/index.js', content: '' },
    { name: 'package/dist/index.d.ts', content: "export * from './env/index';\n" },
    { name: 'package/dist/env/index.js', content: '' },
    { name: 'package/dist/env/index.d.ts', content: "import type { X } from '../internal/contracts';\nexport declare const env: X;\n" },
    { name: 'package/dist/internal/contracts.d.ts', content: 'export interface X { a: string }\n' },
  ]));

  const result = await validateArtifact({ tarballPath: tgz, packageName: '@sdkwork/dts-bad', version: '1.0.0' });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /extensionless relative specifier\(s\)/);
  assert.match(result.errors.join('\n'), /dist\/index\.d\.ts -> \.\/env\/index/);
});

test('normalizeDtsSpecifiersInTarball rewrites .d.ts specifiers to explicit .js and unblocks validation', async () => {
  const dir = makeTempWorkspace();
  const tgz = path.join(dir, 'dts-fixable-1.0.0.tgz');
  fs.writeFileSync(tgz, buildTarGz([
    {
      name: 'package/package.json',
      content: JSON.stringify({
        name: '@sdkwork/dts-fixable',
        version: '1.0.0',
        main: './dist/index.js',
        types: './dist/index.d.ts',
        exports: {
          '.': { types: './dist/index.d.ts', import: './dist/index.js' },
          './hooks': { types: './dist/hooks/index.d.ts', import: './dist/hooks/index.js' },
        },
      }),
    },
    { name: 'package/dist/index.js', content: '' },
    { name: 'package/dist/index.d.ts', content: "export * from './env/index';\nexport * from './internal/contracts';\n" },
    { name: 'package/dist/env/index.js', content: '' },
    { name: 'package/dist/env/index.d.ts', content: "import type { X } from '../internal/contracts';\nexport declare const env: X;\n" },
    { name: 'package/dist/hooks/index.js', content: '' },
    { name: 'package/dist/hooks/index.d.ts', content: "export declare function h(): import('..').X;\n" },
    { name: 'package/dist/internal/contracts.d.ts', content: 'export interface X { a: string }\n' },
  ]));

  const before = await validateArtifact({ tarballPath: tgz, packageName: '@sdkwork/dts-fixable', version: '1.0.0' });
  assert.equal(before.ok, false);

  const normalized = normalizeDtsSpecifiersInTarball(tgz);
  assert.equal(normalized.unresolved.length, 0);
  assert.equal(normalized.changed, 4);

  const { entries } = readPackageTarball(tgz);
  const text = (name) => entries.find((entry) => entry.name === name).content.toString('utf8');
  assert.match(text('dist/index.d.ts'), /export \* from '\.\/env\/index\.js';/);
  assert.match(text('dist/index.d.ts'), /export \* from '\.\/internal\/contracts\.js';/);
  assert.match(text('dist/env/index.d.ts'), /from '\.\.\/internal\/contracts\.js'/);
  assert.match(text('dist/hooks/index.d.ts'), /import\('\.\.\/index\.js'\)/);

  const after = await validateArtifact({ tarballPath: tgz, packageName: '@sdkwork/dts-fixable', version: '1.0.0' });
  assert.equal(after.ok, true, after.errors.join('\n'));
});

test('expandDependencyClosure tolerates concrete registry dependencies and missing local resolution', () => {
  const ws = makeTempWorkspace();
  writeJson(path.join(ws, 'sdkwork-x', 'AGENTS.md'), '');
  const pkgDir = path.join(ws, 'sdkwork-x', 'lib');
  writeJson(path.join(pkgDir, 'package.json'), {
    name: '@sdkwork/lib',
    version: '1.0.0',
    main: './dist/index.js',
    dependencies: { '@sdkwork/utils': '^0.11.0' },
  });
  const item = {
    kind: 'component',
    repoName: 'sdkwork-x',
    sdkFamily: '@sdkwork/lib',
    language: 'typescript',
    languageRoot: pkgDir,
    familyRoot: pkgDir,
    manifest: { name: '@sdkwork/lib' },
  };
  const result = expandDependencyClosure({ items: [item], index: new Map() });
  assert.deepEqual(result.errors, []);
  assert.equal(result.additions.length, 0);
});
