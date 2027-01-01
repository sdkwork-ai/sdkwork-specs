import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  FAMILY_DOMAIN,
  auditModule,
  moduleApplicationCode,
  resolveExpectation,
} from './audit-oem-native-identity.mjs';

function write(root, relative, content) {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

function manifest(key, appType, identifiers) {
  return `${JSON.stringify({ app: { key, appType, identifiers } }, null, 2)}\n`;
}

function fixtureModule() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'oem-native-audit-'));
  const moduleDir = path.join(root, 'sdkwork-demo');
  mkdirSync(moduleDir, { recursive: true });
  write(moduleDir, 'agent.app.config.json', manifest('sdkwork-demo', 'APP_REACT', {
    packageName: null,
    bundleId: null,
    desktopAppId: 'com.sdkwork.sdkwork.demo.desktop',
  }));
  write(moduleDir, 'apps/sdkwork-demo-pc/agent.app.config.json', manifest('sdkwork-demo-pc', 'APP_REACT', {
    packageName: null,
    bundleId: null,
    desktopAppId: 'com.sdkwork.demo.pc.desktop',
  }));
  write(moduleDir, 'apps/sdkwork-demo-flutter-mobile/agent.app.config.json',
    manifest('sdkwork-demo-flutter-mobile', 'APP_FLUTTER', {
      packageName: 'com.sdkwork.demo.flutter',
      bundleId: 'com.sdkwork.demo.flutter',
      desktopAppId: null,
    }));
  write(moduleDir, 'apps/sdkwork-demo-mini-program/agent.app.config.json',
    manifest('sdkwork-demo-mini-program', 'APP_UNIAPP', {
      packageName: 'sdkwork-demo-mini-program',
      bundleId: null,
      desktopAppId: null,
    }));
  write(moduleDir, 'apps/sdkwork-demo-pc/src-tauri/tauri.conf.json', JSON.stringify({
    identifier: 'com.demo.pc',
  }, null, 2));
  write(moduleDir, 'apps/sdkwork-demo-flutter-mobile/android/app/build.gradle.kts', [
    'android {',
    '  defaultConfig {',
    '    applicationId = "com.sdkwork.sdkwork_demo_flutter_mobile"',
    '    namespace = "io.github.demo.dsh_app"',
    '  }',
    '}',
  ].join('\n'));
  write(moduleDir, 'plugins/vendor/electron-builder.yml', 'appId: com.vendor.app\n');
  return { root, moduleDir };
}

test('module application code strips the sdkwork prefix and a trailing surface token', () => {
  assert.equal(moduleApplicationCode('sdkwork-drive'), 'drive');
  assert.equal(moduleApplicationCode('sdkwork-birdcoder2-flutter-mobile'), 'birdcoder2');
  assert.equal(moduleApplicationCode('sdkwork-birdcoder2-portal'), 'birdcoder2portal');
  assert.equal(moduleApplicationCode('sdkwork-agent-studio'), 'agentstudio');
});

test('expectation resolves the family identity, surface, and OEM alternatives', () => {
  const root = resolveExpectation({
    moduleName: 'sdkwork-demo',
    appRootRelative: '',
    manifestKey: 'sdkwork-demo',
    appType: 'APP_REACT',
    domains: [FAMILY_DOMAIN],
  });
  assert.equal(root.family, 'com.sdkwork.demo');
  assert.equal(root.surface, '');
  assert.equal(root.expectNull, false);

  const pc = resolveExpectation({
    moduleName: 'sdkwork-demo',
    appRootRelative: 'apps/sdkwork-demo-pc',
    manifestKey: 'sdkwork-demo-pc',
    appType: 'APP_REACT',
    domains: [FAMILY_DOMAIN, 'birdcoder.com'],
  });
  assert.equal(pc.family, 'com.sdkwork.demo.pc');
  assert.ok(pc.allowed.includes('com.sdkwork.demo.pc'));
  assert.ok(pc.allowed.includes('com.birdcoder.demo.pc'));
  assert.ok(pc.allowed.includes('com.birdcoder'));

  const mobile = resolveExpectation({
    moduleName: 'sdkwork-demo',
    appRootRelative: 'apps/sdkwork-demo-flutter-mobile',
    manifestKey: 'sdkwork-demo-flutter-mobile',
    appType: 'APP_FLUTTER',
    domains: [FAMILY_DOMAIN],
  });
  assert.equal(mobile.family, 'com.sdkwork.demo.mobile');
  assert.equal(mobile.surface, 'mobile');

  const mini = resolveExpectation({
    moduleName: 'sdkwork-demo',
    appRootRelative: 'apps/sdkwork-demo-mini-program',
    manifestKey: 'sdkwork-demo-mini-program',
    appType: 'APP_UNIAPP',
    domains: [FAMILY_DOMAIN],
  });
  assert.equal(mini.expectNull, true);
});

test('audit reports manifest and native config drift, skipping vendor payloads', () => {
  const { root, moduleDir } = fixtureModule();
  try {
    const report = auditModule(moduleDir);
    const byFile = new Map(report.findings.map((entry) => [`${entry.file}#${entry.field}`, entry]));
    assert.equal(byFile.get('agent.app.config.json#desktopAppId').expected, 'com.sdkwork.demo');
    assert.equal(
      byFile.get('apps/sdkwork-demo-pc/agent.app.config.json#desktopAppId').expected,
      'com.sdkwork.demo.pc',
    );
    assert.equal(
      byFile.get('apps/sdkwork-demo-flutter-mobile/agent.app.config.json#packageName').expected,
      'com.sdkwork.demo.mobile',
    );
    const mini = byFile.get('apps/sdkwork-demo-mini-program/agent.app.config.json#packageName');
    assert.equal(mini.expected, null);
    assert.equal(
      byFile.get('apps/sdkwork-demo-pc/src-tauri/tauri.conf.json#identifier').expected,
      'com.sdkwork.demo.pc',
    );
    assert.equal(
      byFile.get('apps/sdkwork-demo-flutter-mobile/android/app/build.gradle.kts#applicationId').expected,
      'com.sdkwork.demo.mobile',
    );
    assert.equal(byFile.has('plugins/vendor/electron-builder.yml#appId'), false);
    assert.equal(report.findings.length, 7);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('--fix rewrites only deterministic derivation errors and leaves aligned files intact', () => {
  const { root, moduleDir } = fixtureModule();
  try {
    const report = auditModule(moduleDir, { fix: true });
    assert.equal(report.applied.length, 7);
    const rootManifest = JSON.parse(readFileSync(path.join(moduleDir, 'agent.app.config.json'), 'utf8'));
    assert.equal(rootManifest.app.identifiers.desktopAppId, 'com.sdkwork.demo');
    const pcManifest = JSON.parse(
      readFileSync(path.join(moduleDir, 'apps/sdkwork-demo-pc/agent.app.config.json'), 'utf8'),
    );
    assert.equal(pcManifest.app.identifiers.desktopAppId, 'com.sdkwork.demo.pc');
    const mobileManifest = JSON.parse(
      readFileSync(path.join(moduleDir, 'apps/sdkwork-demo-flutter-mobile/agent.app.config.json'), 'utf8'),
    );
    assert.equal(mobileManifest.app.identifiers.packageName, 'com.sdkwork.demo.mobile');
    const miniManifest = JSON.parse(
      readFileSync(path.join(moduleDir, 'apps/sdkwork-demo-mini-program/agent.app.config.json'), 'utf8'),
    );
    assert.equal(miniManifest.app.identifiers.packageName, null);
    const tauri = JSON.parse(
      readFileSync(path.join(moduleDir, 'apps/sdkwork-demo-pc/src-tauri/tauri.conf.json'), 'utf8'),
    );
    assert.equal(tauri.identifier, 'com.sdkwork.demo.pc');
    const gradle = readFileSync(
      path.join(moduleDir, 'apps/sdkwork-demo-flutter-mobile/android/app/build.gradle.kts'), 'utf8',
    );
    assert.match(gradle, /applicationId = "com\.sdkwork\.demo\.mobile"/u);
    assert.match(gradle, /namespace = "io\.github\.demo\.dsh_app"/u);
    const after = auditModule(moduleDir);
    assert.equal(after.findings.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
