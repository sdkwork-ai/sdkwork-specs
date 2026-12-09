import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  ARCHITECTURE_MATRIX,
  DECLARATION_RELATIVE_PATH,
  validateApplicationCapabilities,
} from './check-app-platform-composition.mjs';

// ---- fixture helpers -----------------------------------------------------

async function createApp(t, { clients, roots }) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sdkwork-app-platform-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'specs'), { recursive: true });
  await writeFile(
    path.join(root, DECLARATION_RELATIVE_PATH),
    JSON.stringify({ schemaVersion: 1, kind: 'sdkwork.app-capabilities', application: 'sdkwork-fixture', clients }),
  );
  for (const [relativeRoot, manifest] of Object.entries(roots ?? {})) {
    await mkdir(path.join(root, relativeRoot), { recursive: true });
    await writeFile(
      path.join(root, relativeRoot, manifest.fileName ?? 'package.json'),
      manifest.content,
    );
  }
  return root;
}

const compliantH5 = {
  root: 'apps/app-h5',
  identity: { package: ARCHITECTURE_MATRIX.h5.identity, runtimePackage: ARCHITECTURE_MATRIX.h5.runtime, status: 'compliant' },
  settings: { package: ARCHITECTURE_MATRIX.h5.settings, corePackage: ARCHITECTURE_MATRIX.h5.settingsCore, status: 'compliant' },
};

const h5Manifest = JSON.stringify({
  name: 'app-h5',
  dependencies: {
    [ARCHITECTURE_MATRIX.h5.identity]: 'workspace:*',
    [ARCHITECTURE_MATRIX.h5.runtime]: 'workspace:*',
    [ARCHITECTURE_MATRIX.h5.settings]: 'workspace:*',
    [ARCHITECTURE_MATRIX.h5.settingsCore]: 'workspace:*',
  },
});

// ---- valid declarations --------------------------------------------------

test('a compliant root that declares the matrix packages passes', async (t) => {
  const root = await createApp(t, {
    clients: { h5: compliantH5 },
    roots: { 'apps/app-h5': { content: h5Manifest } },
  });
  assert.deepEqual(validateApplicationCapabilities(root), []);
});

test('an in-progress entry with gap, owner and milestone passes', async (t) => {
  const root = await createApp(t, {
    clients: {
      h5: {
        ...compliantH5,
        settings: {
          package: ARCHITECTURE_MATRIX.h5.settings,
          status: 'in-progress',
          gap: 'bespoke settings screen',
          owner: 'client team',
          targetMilestone: 'M4',
        },
      },
    },
    roots: { 'apps/app-h5': { content: h5Manifest } },
  });
  assert.deepEqual(validateApplicationCapabilities(root), []);
});

test('a platform-gap settings entry on an architecture without a renderer passes', async (t) => {
  const root = await createApp(t, {
    clients: {
      harmony: {
        root: 'apps/app-harmony',
        identity: { package: ARCHITECTURE_MATRIX.harmony.identity, status: 'compliant' },
        settings: {
          status: 'platform-gap',
          gap: 'appbase has no HarmonyOS settings renderer yet',
          owner: 'platform team',
          expiry: '2027-06-30',
        },
      },
    },
    roots: {
      'apps/app-harmony': {
        fileName: 'oh-package.json5',
        content: `{ "dependencies": { "${ARCHITECTURE_MATRIX.harmony.identity}": "1.0.0" } }`,
      },
    },
  });
  assert.deepEqual(validateApplicationCapabilities(root), []);
});

// ---- findings ------------------------------------------------------------

test('a missing declaration is reported', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sdkwork-app-platform-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const issues = validateApplicationCapabilities(root);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /missing specs/u);
});

test('a package that differs from the architecture matrix is rejected', async (t) => {
  const root = await createApp(t, {
    clients: {
      h5: {
        ...compliantH5,
        identity: { package: '@sdkwork/iam-react', status: 'compliant' },
      },
    },
    roots: { 'apps/app-h5': { content: h5Manifest } },
  });
  const issues = validateApplicationCapabilities(root);
  assert.ok(issues.some((issue) => /identity\.package must be @sdkwork\/iam-h5-auth/u.test(issue)));
});

test('compliant requires the package to be declared by the client root', async (t) => {
  const root = await createApp(t, {
    clients: { h5: compliantH5 },
    roots: { 'apps/app-h5': { content: JSON.stringify({ name: 'app-h5', dependencies: {} }) } },
  });
  const issues = validateApplicationCapabilities(root);
  assert.ok(issues.some((issue) => /not declared by apps\/app-h5/u.test(issue)));
});

test('an in-progress entry without its gap fields is rejected', async (t) => {
  const root = await createApp(t, {
    clients: {
      h5: {
        ...compliantH5,
        identity: { package: ARCHITECTURE_MATRIX.h5.identity, status: 'in-progress' },
      },
    },
    roots: { 'apps/app-h5': { content: h5Manifest } },
  });
  const issues = validateApplicationCapabilities(root);
  for (const field of ['gap', 'owner', 'targetMilestone']) {
    assert.ok(issues.some((issue) => issue.includes(`identity.${field} is required`)), field);
  }
});

test('platform-gap on an architecture that has a renderer is rejected', async (t) => {
  const root = await createApp(t, {
    clients: {
      h5: {
        ...compliantH5,
        settings: { status: 'platform-gap', gap: 'x', owner: 'y', expiry: '2027-01-01' },
      },
    },
    roots: { 'apps/app-h5': { content: h5Manifest } },
  });
  const issues = validateApplicationCapabilities(root);
  assert.ok(issues.some((issue) => /has a platform package/u.test(issue)));
});

test('a compliant React root that still defines an identity credential form is rejected', async (t) => {
  const root = await createApp(t, {
    clients: { h5: compliantH5 },
    roots: { 'apps/app-h5': { content: h5Manifest } },
  });
  await mkdir(path.join(root, 'apps/app-h5/src'), { recursive: true });
  await writeFile(
    path.join(root, 'apps/app-h5/src/LoginScreen.tsx'),
    'export function LoginScreen() { return <input type="password" />; }\n',
  );
  const issues = validateApplicationCapabilities(root);
  assert.ok(issues.some((issue) => /still defines an application-local identity credential form/u.test(issue)));
});

test('a password field outside an identity flow is not an identity form', async (t) => {
  const root = await createApp(t, {
    clients: { h5: compliantH5 },
    roots: { 'apps/app-h5': { content: h5Manifest } },
  });
  await mkdir(path.join(root, 'apps/app-h5/src'), { recursive: true });
  await writeFile(
    path.join(root, 'apps/app-h5/src/ProviderKeyField.tsx'),
    'export function ProviderKeyField() { return <input type="password" aria-label="provider api key" />; }\n',
  );
  assert.deepEqual(validateApplicationCapabilities(root), []);
});

test('a missing client root is reported', async (t) => {
  const root = await createApp(t, { clients: { h5: compliantH5 }, roots: {} });
  const issues = validateApplicationCapabilities(root);
  assert.ok(issues.some((issue) => /root does not exist/u.test(issue)));
});
