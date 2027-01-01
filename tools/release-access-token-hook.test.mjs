import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runReleaseAccessTokenHook } from './release-access-token-hook.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = path.resolve(SPECS_ROOT, '..');
const CLOUDROUTER = path.join(WORKSPACE, 'sdkwork-cloudrouter');
const PLACEHOLDER_APP = path.join(WORKSPACE, 'sdkwork-missory');

// The live repository is materialized for one of its bindings; selecting any other
// binding must fail closed on the recorded profile, so the test selects the domain the
// profiles actually carry.
function materializedDomain(repo) {
  const profile = path.join(repo, 'etc', 'topology', 'standalone.development.env');
  if (!existsSync(profile)) return '';
  const match = readFileSync(profile, 'utf8').match(/^SDKWORK_OEM_DOMAIN=(\S+)/mu);
  return match ? match[1].trim() : '';
}

test('release access-token hook requires the OEM domain and proves the domain config set', () => {
  if (!existsSync(path.join(CLOUDROUTER, 'etc', 'oem', 'oem.catalog.json'))) return;
  const domain = materializedDomain(CLOUDROUTER);
  assert.ok(domain, 'sdkwork-cloudrouter must have a materialized topology profile');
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
    oemDomain: domain,
  });
  assert.equal(result.ok, true);
  assert.equal(result.oem.domain, domain);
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
