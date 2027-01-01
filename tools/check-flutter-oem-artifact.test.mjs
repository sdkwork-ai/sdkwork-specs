import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  checkFlutterOemArtifact,
  FLUTTER_OEM_CARRIER_ASSET,
  FLUTTER_OEM_RECORD_ASSET,
  FLUTTER_OEM_RECORD_KIND,
  readFlutterOemArtifactBundle,
} from './check-flutter-oem-artifact.mjs';
import { materializeClientEnv } from './materialize-client-env.mjs';
import { materializeTopologyEnv } from './materialize-topology-env.mjs';
import { materializeOemSurfaceConfigs, oemSurfaceConfigFileName } from './oem-surface-config.mjs';
import { resolveReleaseOem } from './oem-binding.mjs';
import { cleanupFlutterOemBuild, prepareFlutterOemBuild } from './prepare-flutter-oem-build.mjs';
import { packageFlutterOem } from './package-flutter-oem.mjs';

function write(root, relativePath, contents) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents, 'utf8');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-flutter-oem-artifact-'));
  write(root, 'etc/sdkwork.deployment.config.json', JSON.stringify({
    profiles: {
      'cloud.production': { config: 'topology/cloud.production.env' },
    },
    environments: {
      production: { cloudApiBaseUrl: 'https://api.default.example.com' },
    },
  }, null, 2));
  write(root, 'specs/topology.spec.json', JSON.stringify({
    envKeys: {
      deploymentProfile: 'APP_DEPLOYMENT_PROFILE',
      environment: 'APP_ENVIRONMENT',
      profileId: 'APP_PROFILE_ID',
    },
  }, null, 2));
  write(root, 'etc/client-env.materialization.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.client-env-materialization',
    application: 'app',
    deploymentConfig: 'sdkwork.deployment.config.json',
    profiles: ['cloud.production'],
    sourceIdentity: {
      deploymentProfileKeys: ['APP_DEPLOYMENT_PROFILE'],
      environmentKeys: ['APP_ENVIRONMENT'],
      profileIdKeys: ['APP_PROFILE_ID'],
    },
    surfaces: [
      {
        id: 'app-flutter',
        root: 'app',
        format: 'flutter',
        runtimeTarget: 'flutter-android',
        accessToken: {
          appIdEnv: 'SDKWORK_DEPLOY_APPLICATION_ID',
          tenantId: '100001',
          organizationId: '0',
        },
        bindings: {
          SDKWORK_API_BASE_URL: {
            sources: ['SDKWORK_OEM_IAM_BASE_URL'],
            required: true,
          },
        },
        constants: {
          SDKWORK_APP_ID: 'app',
        },
        requiredOutputKeys: [
          'SDKWORK_API_BASE_URL',
          'SDKWORK_ENVIRONMENT',
          'SDKWORK_DEPLOYMENT_PROFILE',
          'SDKWORK_PROFILE_ID',
          'SDKWORK_RUNTIME_TARGET',
        ],
      },
    ],
  }, null, 2));
  write(root, 'etc/topology/overrides/cloud.production.env', [
    'APP_DEPLOYMENT_PROFILE=cloud',
    'APP_ENVIRONMENT=production',
    'APP_PROFILE_ID=cloud.production',
    '',
  ].join('\n'));
  write(root, 'etc/oem/oem.catalog.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'acme',
    oems: { acme: { label: 'Acme', binding: 'acme/oem.json' } },
  }, null, 2));
  write(root, 'etc/oem/acme/oem.json', JSON.stringify({
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: 'acme',
    release: { enabled: true },
    brand: {
      displayName: 'Acme',
      vendorName: 'Acme',
      primaryDomain: 'acme.example.com',
      domainSuffix: 'acme.example.com',
      domainPattern: '{slug}.{env}.{suffix}',
    },
    cluster: {
      id: 'acme-production',
      databaseProfileRef: 'SDKWORK_OEM_ACME_DATABASE_PROFILE',
      tokenIssuer: {
        kind: 'sdkwork-iam',
        service: 'sdkwork-iam',
        appAccessTokenPath: '/app/v3/api/iam/app_access_tokens',
      },
    },
    environments: Object.fromEntries(
      ['development', 'test', 'staging', 'demo', 'production'].map((environment) => [
        environment,
        {
          apiBaseUrl: `https://${{ development: 'api-dev', test: 'api-test', staging: 'api-staging', demo: 'api-demo', production: 'api' }[environment]}.acme.example.com`,
          deployBaseUrl: 'https://deploy.acme.example.com',
          iamBaseUrl: 'https://iam.acme.example.com',
          tenantId: '100001',
          organizationId: '0',
        },
      ]),
    ),
    repository: { deployApplicationId: '9001' },
    surfaces: { 'app-flutter': { deployApplicationId: '9002' } },
    tokens: { permissionScope: ['iam:self'], ownershipScope: 'TENANT' },
  }, null, 2));
  return root;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeStoreZip(filePath, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(content);
    const checksum = crc32(data);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);
    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralOffset = offset;
  const central = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);
  const archive = Buffer.concat([...locals, central, eocd]);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, archive);
}

function prepare(root) {
  materializeTopologyEnv({ root, oemDomain: 'acme.example.com' });
  materializeClientEnv({ rootDir: root, oemDomain: 'acme.example.com' });
  materializeOemSurfaceConfigs({ rootDir: root, oemDomain: 'acme.example.com' });
  const selected = resolveReleaseOem({ rootDir: root, domain: 'acme.example.com' });
  const surfaceId = 'app-flutter';
  const profileId = 'cloud.production';
  const configName = oemSurfaceConfigFileName({
    domain: 'acme.example.com',
    surfaceId,
    profileId,
    format: 'flutter',
  });
  const configPath = path.join(
    root,
    'etc', 'oem', 'acme', 'config', 'acme.example.com', configName,
  );
  const configContent = readFileSync(configPath, 'utf8');
  const configSha256 = sha256(configContent);
  const record = {
    schemaVersion: 1,
    kind: FLUTTER_OEM_RECORD_KIND,
    oem: {
      key: selected.key,
      domain: 'acme.example.com',
      bindingSha256: selected.digest,
    },
    surfaceId,
    runtimeTarget: 'flutter-android',
    profileId,
    nativeAppId: 'com.example.acme',
    surfaceConfigFile: configName,
    surfaceConfigSha256: configSha256,
    carrierFile: FLUTTER_OEM_CARRIER_ASSET,
    carrierSha256: configSha256,
  };
  return { surfaceId, profileId, configName, configContent, record };
}

test('a Flutter APK/directory artifact carries a verified OEM record and carrier', () => {
  const root = createRoot();
  try {
    const prepared = prepare(root);
    const directoryArtifact = path.join(root, 'dist', 'unpacked');
    write(directoryArtifact, `flutter_assets/${FLUTTER_OEM_RECORD_ASSET}`, JSON.stringify(prepared.record, null, 2));
    write(directoryArtifact, `flutter_assets/${FLUTTER_OEM_CARRIER_ASSET}`, prepared.configContent);
    const directoryResult = checkFlutterOemArtifact({
      rootDir: root,
      artifact: directoryArtifact,
      oemDomain: 'acme.example.com',
      surfaceId: prepared.surfaceId,
      profileId: prepared.profileId,
    });
    assert.equal(directoryResult.ok, true);
    assert.equal(directoryResult.artifactSha256, null);
    assert.equal(directoryResult.oem.key, 'acme');
    assert.equal(directoryResult.surfaceConfigFile, prepared.configName);
    assert.equal(directoryResult.runtimeTarget, 'flutter-android');

    const apkPath = path.join(root, 'dist', 'acme-app.apk');
    writeStoreZip(apkPath, [
      ['AndroidManifest.xml', '<manifest/>'],
      [`assets/flutter_assets/${FLUTTER_OEM_RECORD_ASSET}`, JSON.stringify(prepared.record)],
      [`assets/flutter_assets/${FLUTTER_OEM_CARRIER_ASSET}`, prepared.configContent],
    ]);
    const apkResult = checkFlutterOemArtifact({
      rootDir: root,
      artifact: apkPath,
      oemDomain: 'acme.example.com',
      surfaceId: prepared.surfaceId,
      profileId: prepared.profileId,
    });
    assert.equal(apkResult.ok, true);
    assert.equal(apkResult.surfaceConfigSha256, prepared.record.surfaceConfigSha256);
    assert.match(apkResult.artifactSha256, /^[0-9a-f]{64}$/u);
    const bundle = readFlutterOemArtifactBundle(apkPath);
    assert.equal(bundle.record.oem.key, 'acme');
    assert.equal(bundle.carrierEntry, `assets/flutter_assets/${FLUTTER_OEM_CARRIER_ASSET}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a tampered carrier, foreign binding digest, or missing record fails the artifact gate', () => {
  const root = createRoot();
  try {
    const prepared = prepare(root);
    const directoryArtifact = path.join(root, 'dist', 'unpacked');
    write(directoryArtifact, FLUTTER_OEM_RECORD_ASSET, JSON.stringify(prepared.record));
    write(directoryArtifact, FLUTTER_OEM_CARRIER_ASSET, `${prepared.configContent}#tampered\n`);
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: directoryArtifact,
        oemDomain: 'acme.example.com',
      }),
      /carrier|byte-identical|does not match/u,
    );

    write(directoryArtifact, FLUTTER_OEM_CARRIER_ASSET, prepared.configContent);
    const foreign = {
      ...prepared.record,
      oem: { ...prepared.record.oem, bindingSha256: '0'.repeat(64) },
    };
    write(directoryArtifact, FLUTTER_OEM_RECORD_ASSET, JSON.stringify(foreign));
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: directoryArtifact,
        oemDomain: 'acme.example.com',
      }),
      /binding digest/u,
    );

    const wrongIdentity = {
      ...prepared.record,
      nativeAppId: 'com.example.other',
    };
    write(directoryArtifact, FLUTTER_OEM_RECORD_ASSET, JSON.stringify(wrongIdentity));
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: directoryArtifact,
        oemDomain: 'acme.example.com',
      }),
      /nativeAppId/u,
    );
    const missingIdentity = { ...prepared.record };
    delete missingIdentity.nativeAppId;
    write(directoryArtifact, FLUTTER_OEM_RECORD_ASSET, JSON.stringify(missingIdentity));
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: directoryArtifact,
        oemDomain: 'acme.example.com',
      }),
      /nativeAppId <missing>/u,
    );
    write(directoryArtifact, FLUTTER_OEM_RECORD_ASSET, JSON.stringify(prepared.record));

    rmSync(path.join(directoryArtifact, FLUTTER_OEM_RECORD_ASSET));
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: directoryArtifact,
        oemDomain: 'acme.example.com',
      }),
      /missing the Flutter OEM artifact entry/u,
    );
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: directoryArtifact,
        oemDomain: 'other.example.com',
      }),
      /did not resolve|not declared/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a staged or unknown OEM domain is rejected before reading the artifact', () => {
  const root = createRoot();
  try {
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: path.join(root, 'missing.apk'),
        oemDomain: '',
      }),
      /requires an explicit OEM domain/u,
    );
    assert.throws(
      () => checkFlutterOemArtifact({
        rootDir: root,
        artifact: path.join(root, 'missing.apk'),
        oemDomain: 'unknown.example.com',
      }),
      /did not resolve|not declared/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prepareFlutterOemBuild writes source assets and cleanup removes only generated files', () => {
  const root = createRoot();
  try {
    const result = prepareFlutterOemBuild({
      rootDir: root,
      appRoot: 'app',
      oemDomain: 'acme.example.com',
      surfaceId: 'app-flutter',
      profileId: 'cloud.production',
    });
    assert.equal(result.oem.key, 'acme');
    assert.equal(result.surfaceId, 'app-flutter');
    assert.equal(result.nativeAppId, 'com.example.acme');
    const recordPath = path.join(root, 'app', FLUTTER_OEM_RECORD_ASSET);
    const carrierPath = path.join(root, 'app', FLUTTER_OEM_CARRIER_ASSET);
    assert.equal(readFileSync(carrierPath, 'utf8'), result.surfaceConfigSha256
      ? readFileSync(path.join(root, result.surfaceConfigPath), 'utf8')
      : '');
    const record = JSON.parse(readFileSync(recordPath, 'utf8'));
    assert.equal(record.kind, FLUTTER_OEM_RECORD_KIND);
    assert.equal(record.nativeAppId, 'com.example.acme');
    assert.equal(record.surfaceConfigSha256, result.surfaceConfigSha256);
    const keep = path.join(root, 'app', 'assets', 'sdkwork', '.gitkeep');
    write(root, 'app/assets/sdkwork/.gitkeep', '');
    cleanupFlutterOemBuild({ rootDir: root, appRoot: 'app' });
    assert.equal(existsSync(recordPath), false);
    assert.equal(existsSync(carrierPath), false);
    assert.equal(existsSync(keep), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('packageFlutterOem builds with the carrier, isolates and verifies the artifact, then cleans source assets', () => {
  const root = createRoot();
  try {
    const prepared = prepare(root);
    const tools = path.join(root, 'test-tools');
    mkdirSync(tools, { recursive: true });
    const fakeScript = path.join(tools, 'fake-flutter.mjs');
    writeFileSync(fakeScript, `
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const cwd = process.cwd();
const entries = [
  ['AndroidManifest.xml', Buffer.from('<manifest/>')],
  ['assets/flutter_assets/assets/sdkwork/oem-build-record.json', readFileSync(path.join(cwd, 'assets/sdkwork/oem-build-record.json'))],
  ['assets/flutter_assets/assets/sdkwork/oem-runtime-env.json', readFileSync(path.join(cwd, 'assets/sdkwork/oem-runtime-env.json'))],
];
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const locals = [];
const centrals = [];
let offset = 0;
for (const [name, data] of entries) {
  const nameBytes = Buffer.from(name, 'utf8');
  const checksum = crc32(data);
  const local = Buffer.alloc(30 + nameBytes.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  nameBytes.copy(local, 30);
  const central = Buffer.alloc(46 + nameBytes.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(offset, 42);
  nameBytes.copy(central, 46);
  locals.push(local, data);
  centrals.push(central);
  offset += local.length + data.length;
}
const central = Buffer.concat(centrals);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(entries.length, 8);
eocd.writeUInt16LE(entries.length, 10);
eocd.writeUInt32LE(central.length, 12);
eocd.writeUInt32LE(offset, 16);
const apkDir = path.join(cwd, 'build/app/outputs/flutter-apk');
mkdirSync(apkDir, { recursive: true });
writeFileSync(path.join(apkDir, 'app-release.apk'), Buffer.concat([...locals, central, eocd]));
if (process.env.FAKE_FLUTTER_ARGS) {
  appendFileSync(process.env.FAKE_FLUTTER_ARGS, JSON.stringify(process.argv.slice(2)) + '\\n');
}
`, 'utf8');
    const posixWrapper = path.join(tools, 'fake-flutter');
    writeFileSync(posixWrapper, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeScript)} "$@"\n`, 'utf8');
    chmodSync(posixWrapper, 0o755);
    const windowsWrapper = path.join(tools, 'fake-flutter.cmd');
    writeFileSync(windowsWrapper, `@echo off\r\n"${process.execPath}" "${fakeScript}" %*\r\n`, 'utf8');
    const flutterBin = process.platform === 'win32' ? windowsWrapper : posixWrapper;
    const argsFile = path.join(root, 'flutter-args.jsonl');
    const result = packageFlutterOem({
      rootDir: root,
      appRoot: 'app',
      oemDomain: 'acme.example.com',
      surfaceId: prepared.surfaceId,
      profileId: prepared.profileId,
      target: 'apk',
      flutterBin,
      env: { ...process.env, FAKE_FLUTTER_ARGS: argsFile },
    });
    assert.equal(result.ok, true);
    assert.equal(result.oem.key, 'acme');
    const artifact = path.join(
      root, 'dist', 'oem', 'acme.example.com', 'cloud.production', 'app-flutter',
      'acme.example.com-app-release.apk',
    );
    assert.equal(result.artifact, 'dist/oem/acme.example.com/cloud.production/app-flutter/acme.example.com-app-release.apk');
    assert.equal(existsSync(artifact), true);
    const sidecar = JSON.parse(readFileSync(
      path.join(root, 'dist', 'oem', 'acme.example.com', 'cloud.production', 'app-flutter', 'acme.example.com-app-release.oem.json'),
      'utf8',
    ));
    assert.equal(sidecar.oem.bindingSha256, result.oem.bindingSha256);
    assert.equal(sidecar.artifact, result.artifact);
    assert.deepEqual(
      JSON.parse(readFileSync(argsFile, 'utf8').trim()),
      ['build', 'apk', '--dart-define-from-file=env/sdkwork.cloud.production.json'],
    );
    assert.equal(existsSync(path.join(root, 'app', 'assets', 'sdkwork', FLUTTER_OEM_RECORD_ASSET)), false);
    assert.equal(existsSync(path.join(root, 'app', 'assets', 'sdkwork', FLUTTER_OEM_CARRIER_ASSET)), false);
    assert.throws(
      () => packageFlutterOem({
        rootDir: root,
        appRoot: 'app',
        oemDomain: 'acme.example.com',
        surfaceId: prepared.surfaceId,
        profileId: prepared.profileId,
        target: 'ipa',
        flutterBin,
      }),
      /runtimeTarget.*does not match/u,
    );
    assert.throws(
      () => packageFlutterOem({
        rootDir: root,
        appRoot: 'app',
        oemDomain: 'acme.example.com',
        surfaceId: prepared.surfaceId,
        profileId: prepared.profileId,
        target: 'apk',
        extraArgs: ['--dart-define-from-file=env/other.json'],
      }),
      /must not override --dart-define-from-file/u,
    );
    assert.throws(
      () => packageFlutterOem({
        rootDir: root,
        appRoot: 'app',
        surfaceId: prepared.surfaceId,
        profileId: prepared.profileId,
        target: 'apk',
        env: {},
      }),
      /explicit OEM domain/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
