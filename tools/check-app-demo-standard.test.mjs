import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECKER = path.join(HERE, 'check-app-demo-standard.mjs');
const ARCHITECTURES = [
  ['pc', 'APP_REACT', 'packages/app-pc-demo', '@demo/app-pc-demo', 'package.json'],
  ['pad', 'APP_REACT', 'packages/app-pad-demo', '@demo/app-pad-demo', 'package.json'],
  ['h5', 'APP_REACT', 'packages/app-h5-demo', '@demo/app-h5-demo', 'package.json'],
  ['static-web', 'APP_HTML', 'packages/app-static-web-demo', '@demo/app-static-web-demo', 'package.json'],
  ['flutter-mobile', 'APP_FLUTTER', 'packages/app_flutter_demo', 'app_flutter_demo', 'pubspec.yaml'],
  ['mini-program', 'APP_UNIAPP', 'packages/app-mp-demo', '@demo/app-mp-demo', 'package.json'],
  ['android-mobile', 'APP_REACT', 'android-demo', 'app-android-demo', 'package.json'],
  ['ios-mobile', 'APP_REACT', 'ios-demo', 'app-ios-demo', 'package.json'],
  ['harmony-mobile', 'APP_HARMONY', 'packages/app-harmony-demo', '@demo/app-harmony-demo', 'oh-package.json5'],
  ['uniapp', 'APP_UNIAPP', 'packages/app-uniapp-demo', '@demo/app-uniapp-demo', 'package.json'],
  ['uniappx', 'APP_UNIAPP', 'packages/app-uniappx-demo', '@demo/app-uniappx-demo', 'package.json'],
  ['unity', 'APP_UNITY', 'Packages/com.sdkwork.app-unity-demo', 'com.sdkwork.app-unity-demo', 'package.json'],
  ['desktop', 'APP_REACT', 'packages/app-desktop-demo', '@demo/app-desktop-demo', 'package.json'],
  ['server', 'NONE', 'demos/app-demo', '@demo/app-demo', 'package.json'],
  ['api', 'SDK', 'demos/api-demo', '@demo/api-demo', 'package.json'],
];

function createFixture(root, architecture, appType, packageDir, packageName, manifestFile, applicationKey = `app-${architecture}`) {
  const appDir = path.join(root, 'apps', applicationKey);
  const packageRoot = path.join(appDir, packageDir);
  fs.mkdirSync(path.join(packageRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(packageRoot, 'README.md'), '# demo\n');
  fs.writeFileSync(path.join(packageRoot, 'src', 'entry.ts'), 'export {};\n');
  if (manifestFile === 'package.json') {
    fs.writeFileSync(path.join(packageRoot, 'package.json'), JSON.stringify({ name: packageName, private: true }));
  } else if (manifestFile === 'pubspec.yaml') {
    fs.writeFileSync(path.join(packageRoot, 'pubspec.yaml'), `name: ${packageName}\n`);
  } else {
    fs.writeFileSync(path.join(packageRoot, 'oh-package.json5'), JSON.stringify({ name: packageName }));
  }
  const manifest = {
    schemaVersion: 1,
    kind: 'sdkwork.app.demo',
    applicationKey,
    architecture,
    appType,
    runtimeTarget: architecture,
    packageName,
    packagePath: path.posix.join('apps', applicationKey, packageDir),
    routeNamespace: `app.demo.${applicationKey}`,
    entry: 'src/entry.ts',
    enabledByDefaultIn: ['development', 'test', 'staging', 'demo'],
    features: [
      {
        id: 'feature-one',
        title: 'Feature one',
        description: 'Demonstrates feature one.',
        routeId: `app.demo.${applicationKey}.feature-one`,
        capability: 'demo-capability',
        sdkOperations: ['demo.operation'],
        entry: 'src/entry.ts',
        steps: ['Open feature', 'Run feature', 'Verify result'],
        verification: 'node --test demo.test.mjs',
      },
    ],
  };
  fs.writeFileSync(path.join(packageRoot, 'demo.manifest.json'), JSON.stringify(manifest, null, 2));
}

test('supports demo manifests for every SDKWork application architecture and app type', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-demo-standard-'));
  try {
    for (const [architecture, appType, packageDir, packageName, manifestFile] of ARCHITECTURES) {
      createFixture(root, architecture, appType, packageDir, packageName, manifestFile);
    }
    const result = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /15 app root\(s\), 15 demo manifest\(s\), 15 feature demo\(s\)/u);

    const featureResult = spawnSync(process.execPath, [CHECKER, '--root', root, '--feature', 'feature-one'], { encoding: 'utf8' });
    assert.equal(featureResult.status, 0, featureResult.stderr || featureResult.stdout);
    assert.match(featureResult.stdout, /"architecture": "pc"/u);
    assert.match(featureResult.stdout, /"architecture": "unity"/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects production default enablement and missing feature verification', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-demo-standard-bad-'));
  try {
    const [architecture, appType, packageDir, packageName, manifestFile] = ARCHITECTURES[0];
    createFixture(root, architecture, appType, packageDir, packageName, manifestFile);
    const manifestPath = path.join(root, 'apps', `app-${architecture}`, packageDir, 'demo.manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.enabledByDefaultIn.push('production');
    delete manifest.features[0].verification;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    const result = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /production must not be enabled by default/u);
    assert.match(result.stderr, /verification is required/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('accepts every APP_MANIFEST_SPEC appType value', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-demo-app-types-'));
  try {
    const appTypes = [
      'NONE', 'SDK', 'PPT', 'APP_HTML', 'APP_VUE', 'APP_FLUTTER',
      'APP_UNIAPP', 'APP_REACT', 'APP_UNITY', 'APP_HARMONY', 'VIDEO', 'POSTER',
    ];
    for (const appType of appTypes) {
      const key = `app-type-${appType.toLowerCase().replace(/_/g, '-')}`;
      createFixture(root, 'server', appType, `demos/${key}`, `@demo/${key}`, 'package.json', key);
    }
    const result = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /12 app root\(s\), 12 demo manifest\(s\), 12 feature demo\(s\)/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
