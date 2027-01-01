import assert from 'node:assert/strict';
import test from 'node:test';

import {
  NATIVE_APP_ID_MAX_LENGTH,
  applicationSegmentFromName,
  assertNativeAppId,
  deriveNativeAppId,
  nativeIdentityProjection,
} from './oem-native-identity.mjs';

test('a registrable domain derives its reversed native application id', () => {
  assert.equal(deriveNativeAppId('birdcoder.com'), 'com.birdcoder');
  assert.equal(deriveNativeAppId('BIRDCODER.COM'), 'com.birdcoder');
  assert.equal(deriveNativeAppId('acme.dev'), 'dev.acme');
  assert.equal(deriveNativeAppId('alpha.example.com'), 'com.example.alpha');
  assert.equal(deriveNativeAppId('sdkwork.cn'), 'cn.sdkwork');
});

test('hyphenated and digit-leading labels normalize to one cross-platform identifier', () => {
  assert.equal(deriveNativeAppId('my-brand.com'), 'com.mybrand');
  assert.equal(deriveNativeAppId('a-b-c.example.org'), 'org.example.abc');
  assert.equal(deriveNativeAppId('86offer.com'), 'com.x86offer');
  assert.equal(deriveNativeAppId('offer86.com'), 'com.offer86');
  assert.equal(deriveNativeAppId('123.example.com'), 'com.example.x123');
});

test('a variant appends lowercase segments to the derived base', () => {
  assert.equal(deriveNativeAppId('birdcoder.com', { variant: 'test' }), 'com.birdcoder.test');
  assert.equal(deriveNativeAppId('birdcoder.com', { variant: 'run' }), 'com.birdcoder.run');
  assert.equal(deriveNativeAppId('birdcoder.com', { variant: 'chat' }), 'com.birdcoder.chat');
  assert.equal(deriveNativeAppId('birdcoder.com', { variant: 'run.chat' }), 'com.birdcoder.run.chat');
  assert.equal(deriveNativeAppId('birdcoder.com', { variant: ['run', 'chat'] }), 'com.birdcoder.run.chat');
});

test('an application segment keeps sibling apps distinct under one OEM domain', () => {
  assert.equal(deriveNativeAppId('sdkwork.com', { app: 'drive' }), 'com.sdkwork.drive');
  assert.equal(deriveNativeAppId('birdcoder.com', { app: 'drive' }), 'com.birdcoder.drive');
  assert.equal(deriveNativeAppId('birdcoder.com', { app: 'drive', variant: 'test' }), 'com.birdcoder.drive.test');
  assert.equal(deriveNativeAppId('alpha.example.com', { app: 'portal' }), 'com.example.alpha.portal');
  assert.equal(deriveNativeAppId('birdcoder.com', { app: ['agent', 'studio'] }), 'com.birdcoder.agent.studio');
  assert.notEqual(
    deriveNativeAppId('birdcoder.com', { app: 'drive' }),
    deriveNativeAppId('birdcoder.com', { app: 'mail' }),
  );
  assert.throws(() => deriveNativeAppId('birdcoder.com', { app: 'Drive' }), /application segment/u);
  assert.throws(() => deriveNativeAppId('birdcoder.com', { app: 'my-drive' }), /application segment/u);
  assert.throws(() => deriveNativeAppId('birdcoder.com', { app: '9drive' }), /application segment/u);
});

test('applicationSegmentFromName normalizes repository and app names', () => {
  assert.equal(applicationSegmentFromName('sdkwork-birdcoder2-portal'), 'birdcoder2portal');
  assert.equal(applicationSegmentFromName('sdkwork-drive'), 'drive');
  assert.equal(applicationSegmentFromName('BirdCoder'), 'birdcoder');
  assert.equal(applicationSegmentFromName('sdkwork_agent_studio'), 'agentstudio');
  assert.equal(applicationSegmentFromName('2048-game'), 'x2048game');
  assert.throws(() => applicationSegmentFromName('sdkwork-'), /empty/u);
});

test('platform projections append the application segment and keep HarmonyOS at three segments', () => {
  const drive = nativeIdentityProjection('sdkwork.com', { key: 'sdkwork', app: 'drive' });
  assert.equal(drive.base, 'com.sdkwork.drive');
  assert.equal(drive.android.applicationId, 'com.sdkwork.drive');
  assert.equal(drive.ios.bundleId, 'com.sdkwork.drive');
  assert.equal(drive.harmony.bundleName, 'com.sdkwork.drive');
  assert.equal(drive.linux.desktopFile, 'com.sdkwork.drive.desktop');
  assert.equal(drive.linux.flatpakAppId, 'com.sdkwork.drive');

  const driveOem = nativeIdentityProjection('birdcoder.com', { key: 'birdcoder', app: 'drive' });
  assert.equal(driveOem.base, 'com.birdcoder.drive');
  assert.equal(driveOem.harmony.bundleName, 'com.birdcoder.drive');
});

test('malformed domains, variants, and over-long identifiers are refused', () => {
  assert.throws(() => deriveNativeAppId(''), /DNS hostname/u);
  assert.throws(() => deriveNativeAppId('https://birdcoder.com'), /DNS hostname/u);
  assert.throws(() => deriveNativeAppId('birdcoder'), /DNS hostname/u);
  assert.throws(() => deriveNativeAppId('birdcoder.com', { variant: 'Test' }), /variant segment/u);
  assert.throws(() => deriveNativeAppId('birdcoder.com', { variant: 'my-test' }), /variant segment/u);
  assert.throws(() => deriveNativeAppId('birdcoder.com', { variant: '.test' }), /variant segment/u);
  assert.throws(() => deriveNativeAppId('birdcoder.com', { variant: '9test' }), /variant segment/u);
  const longDomain = `${'a'.repeat(30)}.${'b'.repeat(30)}.com`;
  assert.throws(
    () => deriveNativeAppId(longDomain),
    new RegExp(`exceeds the ${NATIVE_APP_ID_MAX_LENGTH}-character`, 'u'),
  );
});

test('assertNativeAppId accepts only a derived identifier shape', () => {
  assert.equal(assertNativeAppId('com.birdcoder'), 'com.birdcoder');
  assert.throws(() => assertNativeAppId('Com.Birdcoder'), /must match/u);
  assert.throws(() => assertNativeAppId('com.bird-coder'), /must match/u);
  assert.throws(() => assertNativeAppId('birdcoder'), /must match/u);
  assert.throws(() => assertNativeAppId('com.9birdcoder'), /must match/u);
});

test('platform projections derive every installed identity from the one domain', () => {
  assert.deepEqual(nativeIdentityProjection('birdcoder.com', { key: 'birdcoder' }), {
    base: 'com.birdcoder',
    android: { applicationId: 'com.birdcoder' },
    ios: { bundleId: 'com.birdcoder' },
    harmony: { bundleName: 'com.birdcoder.app' },
    windows: { appId: 'com.birdcoder', msixIdentityName: 'com.birdcoder' },
    macos: { bundleId: 'com.birdcoder' },
    linux: {
      appId: 'com.birdcoder',
      desktopFile: 'com.birdcoder.desktop',
      flatpakAppId: 'com.birdcoder.Birdcoder',
    },
  });
});

test('HarmonyOS keeps a three-segment base and Flatpak PascalCases the binding key', () => {
  const threeSegment = nativeIdentityProjection('alpha.example.com', { key: 'acme-workspace' });
  assert.equal(threeSegment.harmony.bundleName, 'com.example.alpha');
  assert.equal(threeSegment.linux.flatpakAppId, 'com.example.alpha.AcmeWorkspace');

  const digitKey = nativeIdentityProjection('86offer.com', { key: '86-offer' });
  assert.equal(digitKey.base, 'com.x86offer');
  assert.equal(digitKey.harmony.bundleName, 'com.x86offer.app');
  assert.equal(digitKey.linux.flatpakAppId, 'com.x86offer.X86Offer');

  const noKey = nativeIdentityProjection('birdcoder.com');
  assert.equal(Object.hasOwn(noKey.linux, 'flatpakAppId'), false);
});
