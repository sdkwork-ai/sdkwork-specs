import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runReleaseAccessTokenHook } from './release-access-token-hook.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = path.resolve(SPECS_ROOT, '..');
const CLOUDROUTER = path.join(WORKSPACE, 'sdkwork-cloudrouter');
const PLACEHOLDER_APP = path.join(WORKSPACE, 'sdkwork-missory');

test('release access-token hook requires the OEM domain and proves the domain config set', () => {
  if (!existsSync(path.join(CLOUDROUTER, 'etc', 'oem', 'oem.catalog.json'))) return;
  assert.throws(
    () => runReleaseAccessTokenHook({
      rootDir: CLOUDROUTER,
      appRoot: path.join(CLOUDROUTER, 'apps', 'sdkwork-cloudrouter-h5'),
    }),
    /requires an explicit OEM domain/u,
  );
  const result = runReleaseAccessTokenHook({
    rootDir: CLOUDROUTER,
    appRoot: path.join(CLOUDROUTER, 'apps', 'sdkwork-cloudrouter-h5'),
    oemDomain: 'sdkwork.com',
  });
  assert.equal(result.ok, true);
  assert.equal(result.oem.domain, 'sdkwork.com');
  assert.ok(result.checkedTokenFiles > 0);
});

test('release access-token hook fails closed before reading placeholder tokens without an OEM domain', () => {
  const appRoot = path.join(PLACEHOLDER_APP, 'apps', 'sdkwork-missory-h5');
  if (!existsSync(appRoot)) return;
  assert.throws(
    () => runReleaseAccessTokenHook({ rootDir: PLACEHOLDER_APP, appRoot }),
    /requires an explicit OEM domain/u,
  );
});
