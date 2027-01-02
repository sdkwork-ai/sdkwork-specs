import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  bumpAppliesToItem,
  itemPackageName,
  matchesFamilySelection,
  matchesPackageSelection,
  parseCli,
  selectPublishTargets,
} from './publish-sdk.mjs';

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n');
}

function makeSelectionWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-selection-'));
  const repo = path.join(ws, 'sdkwork-demo');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# demo\n');
  writeJson(path.join(repo, 'package.json'), { name: 'sdkwork-demo', private: true });
  const familyRoot = path.join(repo, 'sdks', 'sdkwork-demo-app-sdk');
  const tsRoot = path.join(familyRoot, 'sdkwork-demo-app-sdk-typescript');
  writeJson(path.join(tsRoot, 'package.json'), { name: '@sdkwork/demo-app-sdk', version: '1.0.0' });
  writeJson(path.join(familyRoot, 'sdk-manifest.json'), {
    schemaVersion: 1,
    sdkFamily: 'sdkwork-demo-app-sdk',
    packageName: '@sdkwork/demo-app-sdk',
    sdkOwner: 'sdkwork-demo',
    languages: [{ language: 'typescript' }],
    typescript: { composedRoot: 'sdkwork-demo-app-sdk-typescript' },
  });
  writeJson(path.join(repo, 'sdkwork-demo-pc-react', 'package.json'), {
    name: '@sdkwork/demo-pc-react',
    version: '2.0.0',
    main: './dist/index.js',
    peerDependencies: { react: '>=18.0.0' },
  });
  const other = path.join(ws, 'sdkwork-other');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'AGENTS.md'), '# other\n');
  writeJson(path.join(other, 'package.json'), { name: 'sdkwork-other', private: true });
  writeJson(path.join(other, 'sdkwork-other-pc-react', 'package.json'), {
    name: '@sdkwork/other-pc-react',
    version: '3.0.0',
    main: './dist/index.js',
    peerDependencies: { react: '>=18.0.0' },
  });
  return ws;
}

test('exact package and family selectors support single, multiple, and invalid selections', () => {
  const ws = makeSelectionWorkspace();
  try {
    const all = selectPublishTargets(ws, { scope: 'all', language: 'typescript' });
    assert.equal(all.targets.length, 3);
    assert.equal(all.allSdks.filter((item) => item.sdkFamily === 'sdkwork-demo-app-sdk').length, 1);
    assert.deepEqual(all.targets.map((item) => item.kind ?? 'sdk').sort(), ['component', 'component', 'sdk']);

    const sdk = all.targets.find((item) => (item.kind ?? 'sdk') === 'sdk');
    assert.equal(itemPackageName(sdk), '@sdkwork/demo-app-sdk');
    assert.equal(matchesFamilySelection(sdk, ['sdkwork-demo-app-sdk']), true);
    assert.equal(matchesFamilySelection(sdk, ['demo-app-sdk']), true);
    assert.equal(matchesPackageSelection(sdk, ['@sdkwork/demo-app-sdk']), true);

    const one = selectPublishTargets(ws, { scope: 'all', language: 'typescript', packages: ['@sdkwork/demo-app-sdk'] });
    assert.deepEqual(one.targets.map((item) => itemPackageName(item)), ['@sdkwork/demo-app-sdk']);
    assert.deepEqual(one.unmatchedPackages, []);

    const two = selectPublishTargets(ws, { scope: 'all', language: 'typescript', packages: ['@sdkwork/demo-pc-react', '@sdkwork/other-pc-react'] });
    assert.deepEqual(two.targets.map((item) => itemPackageName(item)).sort(), ['@sdkwork/demo-pc-react', '@sdkwork/other-pc-react']);

    const families = selectPublishTargets(ws, { scope: 'all', language: 'typescript', families: ['sdkwork-demo-app-sdk', 'demo-pc-react'] });
    assert.deepEqual(families.targets.map((item) => itemPackageName(item)).sort(), ['@sdkwork/demo-app-sdk', '@sdkwork/demo-pc-react']);

    const components = selectPublishTargets(ws, { scope: 'component', language: 'typescript' });
    assert.equal(components.targets.length, 2);
    assert.ok(components.targets.every((item) => item.kind === 'component'));

    const scopeMismatch = selectPublishTargets(ws, { scope: 'sdk', language: 'typescript', packages: ['@sdkwork/demo-pc-react'] });
    assert.equal(scopeMismatch.targets.length, 0);
    assert.deepEqual(scopeMismatch.unmatchedPackages, ['@sdkwork/demo-pc-react']);

    const missing = selectPublishTargets(ws, { scope: 'all', language: 'typescript', packages: ['@sdkwork/demo-app-sdk', '@sdkwork/missing'] });
    assert.equal(missing.targets.length, 1);
    assert.deepEqual(missing.unmatchedPackages, ['@sdkwork/missing']);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('parseCli accepts repeatable exact packages, families, and dependency bump opt-in', () => {
  const options = parseCli([
    '--package', '@sdkwork/a,@sdkwork/b',
    '--package', '@sdkwork/c',
    '--family', 'sdkwork-demo-app-sdk,demo-pc-react',
    '--family', 'other-pc-react',
    '--bump-dependencies',
    '--scope', 'all',
  ]);
  assert.deepEqual(options.packages, ['@sdkwork/a', '@sdkwork/b', '@sdkwork/c']);
  assert.deepEqual(options.families, ['sdkwork-demo-app-sdk', 'demo-pc-react', 'other-pc-react']);
  assert.equal(options.bumpDependencies, true);
  assert.equal(options.scope, 'all');
});

test('closure dependency bumps require explicit opt-in', () => {
  assert.equal(bumpAppliesToItem('sdk', {}), true);
  assert.equal(bumpAppliesToItem('component', {}), true);
  assert.equal(bumpAppliesToItem('dependency', {}), false);
  assert.equal(bumpAppliesToItem('dependency', { bumpDependencies: true }), true);
});
