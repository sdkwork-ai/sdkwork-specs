import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkComponentDocs, syncComponentDocs } from './lib/component-docs.mjs';

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n');
}

function makeFixture() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-component-docs-'));
  const repo = path.join(ws, 'sdkwork-ui');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# ui\n');
  const pkgRoot = path.join(repo, 'sdkwork-ui-pc-react');
  writeJson(path.join(pkgRoot, 'package.json'), {
    name: '@sdkwork/ui-pc-react',
    version: '1.2.3',
    description: 'SDKWork test component library',
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' }, './theme': './dist/theme.js' },
    peerDependencies: { react: '>=18.0.0' },
    files: ['dist', 'README.md'],
  });
  writeJson(path.join(pkgRoot, 'specs', 'component.spec.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.component.spec',
    component: { name: 'sdkwork-ui-pc-react', displayName: 'SDKWork UI PC React', version: '1.0.0', type: 'react-package', root: 'sdkwork-ui/sdkwork-ui-pc-react', domain: 'platform', capability: 'component', status: 'ACTIVE', languages: ['typescript', 'react'], generated: false, private: false, manifests: ['package.json'] },
  });
  fs.writeFileSync(path.join(pkgRoot, 'README.md'), [
    '# `@sdkwork/ui-pc-react`',
    '',
    'Human-facing introduction.',
    '',
    '## Usage',
    '',
    '```tsx',
    "import { Button } from '@sdkwork/ui-pc-react/theme';",
    '```',
    '',
    '## SDKWork Documentation Contract',
    '',
    '### Public API',
    '',
    'Declared in specs/component.spec.json.',
    '',
    '### Configuration',
    '',
    'Declared in specs/component.spec.json.',
    '',
    '### Security',
    '',
    'No secrets.',
    '',
    '### Verification',
    '',
    '- pnpm typecheck',
    '',
    '### Owner And Status',
    '',
    'See specs/component.spec.json.',
    '',
  ].join('\n'));
  return { ws, pkgRoot };
}

test('component docs check detects stale metadata and sync repairs README and component spec', () => {
  const { ws, pkgRoot } = makeFixture();
  try {
    const before = checkComponentDocs(ws);
    assert.equal(before.checked, 1);
    assert.equal(before.ok, false);
    assert.ok(before.errors.some((error) => error.includes('missing the generated component docs block')));
    assert.ok(before.errors.some((error) => error.includes('component.name must be @sdkwork/ui-pc-react')));
    assert.ok(before.errors.some((error) => error.includes('component.version must be 1.2.3')));

    const synced = syncComponentDocs(ws, { apply: true });
    assert.equal(synced.ok, true);
    assert.equal(synced.errors.length, 0);
    assert.ok(synced.changed.some((change) => change.kind === 'component-readme'));
    assert.ok(synced.changed.some((change) => change.kind === 'component-spec'));

    const readme = fs.readFileSync(path.join(pkgRoot, 'README.md'), 'utf8');
    assert.match(readme, /<!-- sdkwork-component-docs:start -->/u);
    assert.match(readme, /- Version: `1\.2\.3`/u);
    assert.match(readme, /- Peer dependencies: `react`: `>=18\.0\.0`/u);
    assert.match(readme, /- `\.` — types: `\.\/dist\/index\.d\.ts`; import: `\.\/dist\/index\.js`/u);
    assert.ok(readme.indexOf('<!-- sdkwork-component-docs:start -->') < readme.indexOf('## SDKWork Documentation Contract'));

    const spec = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'specs', 'component.spec.json'), 'utf8'));
    assert.equal(spec.component.name, '@sdkwork/ui-pc-react');
    assert.equal(spec.component.version, '1.2.3');
    assert.equal(checkComponentDocs(ws).ok, true);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('component docs freshness follows package version and requires real usage documentation', () => {
  const { ws, pkgRoot } = makeFixture();
  try {
    assert.equal(syncComponentDocs(ws, { apply: true }).ok, true);
    const pkgPath = path.join(pkgRoot, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pkg.version = '1.2.4';
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
    const stale = checkComponentDocs(ws);
    assert.equal(stale.ok, false);
    assert.ok(stale.errors.some((error) => error.includes('generated component docs block is stale')));
    assert.ok(stale.errors.some((error) => error.includes('component.version must be 1.2.4')));
    assert.equal(syncComponentDocs(ws, { apply: true }).ok, true);
    assert.equal(checkComponentDocs(ws).ok, true);

    const readmePath = path.join(pkgRoot, 'README.md');
    fs.writeFileSync(readmePath, fs.readFileSync(readmePath, 'utf8').replace('## Security', '## Securty'));
    const missingHeading = checkComponentDocs(ws);
    assert.equal(missingHeading.ok, false);
    assert.ok(missingHeading.errors.some((error) => error.includes('missing required heading')));

    const unknown = syncComponentDocs(ws, { apply: false, packageNames: ['@sdkwork/missing'] });
    assert.equal(unknown.ok, false);
    assert.ok(unknown.errors.some((error) => error.includes('publishable React component not found')));
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
