import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCAFFOLD = path.join(HERE, 'scaffold-app-demo.mjs');
const CHECKER = path.join(HERE, 'check-app-demo-standard.mjs');
function findManifest(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findManifest(full);
      if (found) return found;
    } else if (entry.name === 'demo.manifest.json') {
      return full;
    }
  }
  return null;
}

const ARCHITECTURES = [
  ['pc', 'APP_REACT'], ['pad', 'APP_REACT'], ['h5', 'APP_REACT'],
  ['static-web', 'APP_HTML'], ['flutter-mobile', 'APP_FLUTTER'],
  ['mini-program', 'APP_UNIAPP'], ['android-mobile', 'APP_REACT'],
  ['ios-mobile', 'APP_REACT'], ['harmony-mobile', 'APP_HARMONY'],
  ['uniapp', 'APP_UNIAPP'], ['uniappx', 'APP_UNIAPP'], ['unity', 'APP_UNITY'],
  ['desktop', 'APP_REACT'], ['server', 'NONE'], ['api', 'SDK'],
];

test('scaffolds a valid demo package for every application architecture and app type', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-demo-scaffold-'));
  try {
    for (const [architecture, appType] of ARCHITECTURES) {
      const appRoot = `apps/app-${architecture}`;
      fs.mkdirSync(path.join(root, appRoot), { recursive: true });
      fs.writeFileSync(path.join(root, appRoot, 'agent.app.config.json'), JSON.stringify({ app: { appId: `app-${architecture}`, appType } }));
      const result = spawnSync(process.execPath, [
        SCAFFOLD, '--root', root, '--app-root', appRoot,
        '--architecture', architecture, '--app-type', appType,
        '--feature', 'sample-feature', '--feature', 'second-feature',
      ], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const manifestPath = findManifest(path.join(root, appRoot));
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/u, ''));
      assert.equal(manifest.architecture, architecture);
      assert.equal(manifest.appType, appType);
      assert.equal(manifest.features.length, 2);
    }
    const check = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr || check.stdout);
    assert.match(check.stdout, /15 app root\(s\), 15 demo manifest\(s\), 30 feature demo\(s\)/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('supports non-client app types and refuses silent overwrite', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-demo-scaffold-types-'));
  try {
    for (const appType of ['APP_VUE', 'PPT', 'VIDEO', 'POSTER']) {
      const appRoot = `apps/content-${appType.toLowerCase()}`;
      fs.mkdirSync(path.join(root, appRoot), { recursive: true });
      const result = spawnSync(process.execPath, [SCAFFOLD, '--root', root, '--app-root', appRoot, '--app-type', appType], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    }
    const check = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr || check.stdout);
    const again = spawnSync(process.execPath, [SCAFFOLD, '--root', root, '--app-root', 'apps/content-ppt', '--app-type', 'PPT'], { encoding: 'utf8' });
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /Refusing to overwrite/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
