#!/usr/bin/env node

/**
 * Pre-package / pre-release access-token env validation hook.
 *
 * Authority: `APP_ACCESS_TOKEN_SPEC.md` §2, `OEM_SURFACE_CONFIG_SPEC.md` §5,
 * `PACKAGING_SPEC.md` §4, `GITHUB_WORKFLOW_SPEC.md`.
 *
 * Every packaging lane — browser H5/PC, Flutter Android/iOS/Harmony,
 * mini-program, Harmony native, native iOS/Android, desktop, server and
 * container — must run this hook before building or collecting artifacts.
 * It validates the declared token carrier matrix for the selected surface(s)
 * using the same materializer and token gates that a release pipeline runs:
 *
 *   1. an OEM-hosting repository must name its OEM domain and must have a
 *      complete, current domain-named surface-config set for that binding;
 *   2. the selected app root must be declared as a client-env surface;
 *   3. every token carrier for the selected surface/profile must exist, carry
 *      the exact public token shape, match its bound deployment anchor, and
 *      contain no pending placeholder;
 *   4. the canonical env carriers must equal the materialized projection
 *      (no stale URLs, profile claims, brand values, or token bytes).
 *
 * The hook never writes files and never prints token values.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { checkAppAccessTokenEnv } from './check-app-access-token-env.mjs';
import { materializeClientEnv } from './materialize-client-env.mjs';
import {
  loadOemCatalog,
  OEM_DOMAIN_ENV,
  readMaterialization,
  resolveReleaseOem,
} from './oem-binding.mjs';
import { verifyOemSurfaceConfigSetIntegrity } from './oem-surface-config.mjs';

function trim(value) {
  return String(value ?? '').trim();
}

function surfaceIdsForAppRoot(rootDir, appRoot) {
  const materialization = readMaterialization(rootDir);
  if (!materialization) return null;
  const absoluteAppRoot = path.resolve(rootDir, appRoot);
  const matching = (materialization.surfaces ?? [])
    .filter((surface) => path.resolve(rootDir, String(surface.root ?? '.')) === absoluteAppRoot)
    .map((surface) => trim(surface.id))
    .filter(Boolean);
  if (matching.length === 0) {
    throw new Error(
      `release access-token hook: app root ${path.relative(rootDir, absoluteAppRoot).replaceAll('\\', '/')} `
      + 'has no surface declaration in etc/client-env.materialization.json.',
    );
  }
  return matching;
}

/**
 * Run the release access-token env hook.
 * @param options - root, optional app root/profile/surface filters, OEM domain
 * @returns a redacted verification summary (never token values)
 */
export function runReleaseAccessTokenHook({
  rootDir = process.cwd(),
  appRoot = '',
  profileId = '',
  surfaceIds = [],
  oemDomain = '',
  env = process.env,
  phase = 'pre-package',
} = {}) {
  const root = path.resolve(rootDir);
  const materializationPath = path.join(root, 'etc', 'client-env.materialization.json');
  if (!existsSync(materializationPath)) {
    return {
      ok: true,
      skipped: true,
      phase,
      reason: 'no etc/client-env.materialization.json (not a client-env managed repository)',
    };
  }
  const catalog = loadOemCatalog(root);
  const domain = trim(oemDomain) || trim(env?.[OEM_DOMAIN_ENV]);
  let selectedOem = null;
  if (catalog) {
    if (!domain) {
      throw new Error(
        'release access-token hook: an OEM-hosting repository requires an explicit OEM domain '
        + '(--oem-domain or SDKWORK_OEM_DOMAIN); the catalog default is not a release input.',
      );
    }
    selectedOem = resolveReleaseOem({ rootDir: root, domain, env });
    verifyOemSurfaceConfigSetIntegrity({ rootDir: root, key: selectedOem.key });
  } else if (domain) {
    resolveReleaseOem({ rootDir: root, domain, env });
  }

  let chosenSurfaceIds = [...new Set((Array.isArray(surfaceIds) ? surfaceIds : [surfaceIds]).map(trim).filter(Boolean))];
  if (trim(appRoot)) {
    const fromRoot = surfaceIdsForAppRoot(root, appRoot);
    if (fromRoot === null) {
      chosenSurfaceIds = [];
    } else if (chosenSurfaceIds.length === 0) {
      chosenSurfaceIds = fromRoot;
    } else {
      const allowed = new Set(fromRoot);
      const mismatched = chosenSurfaceIds.filter((surfaceId) => !allowed.has(surfaceId));
      if (mismatched.length > 0) {
        throw new Error(
          `release access-token hook: surface(s) ${mismatched.join(', ')} are not declared by app root `
          + `${trim(appRoot)}.`,
        );
      }
    }
  }

  // checkAppAccessTokenEnv validates the exact token claims and anchors for
  // every selected surface format (env, Flutter JSON, mini-program JSON,
  // Harmony JSON, generic JSON runtime).
  const tokenResult = checkAppAccessTokenEnv({
    root,
    profileId: trim(profileId),
    surfaceIds: chosenSurfaceIds,
    env,
    requireAnchor: true,
    oem: selectedOem?.key ?? '',
    oemDomain: domain,
  });

  // The materializer check compares the whole canonical env carrier: origin,
  // profile identity, OEM brand/domain, anchor and token. A stale carrier
  // fails even when its token alone happens to look valid.
  const carrierFiles = materializeClientEnv({
    rootDir: root,
    check: true,
    surfaces: chosenSurfaceIds,
    oem: selectedOem?.key ?? '',
    oemDomain: domain,
    env,
  });

  return {
    ok: true,
    skipped: false,
    phase,
    oem: selectedOem
      ? { key: selectedOem.key, domain: selectedOem.binding.brand.primaryDomain, bindingSha256: selectedOem.digest }
      : null,
    checkedTokenFiles: tokenResult.files?.length ?? tokenResult.checked ?? 0,
    checkedCarrierFiles: carrierFiles.length,
    surfaceIds: chosenSurfaceIds,
    profileId: trim(profileId) || 'all-declared-profiles',
  };
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    appRoot: '',
    profileId: '',
    surfaceIds: [],
    oemDomain: '',
    phase: 'pre-package',
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') {
      continue;
    }
    if (token === '--help' || token === '-h') { options.help = true; continue; }
    if (token === '--json') { options.json = true; continue; }
    if (token === '--surface') {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error('--surface requires a value.');
      options.surfaceIds.push(...value.split(',').map((entry) => entry.trim()).filter(Boolean));
      index += 1;
      continue;
    }
    if (['--root', '--app-root', '--profile', '--oem-domain', '--phase'].includes(token)) {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error(`${token} requires a value.`);
      const key = token === '--app-root' ? 'appRoot'
        : token === '--profile' ? 'profileId'
          : token === '--oem-domain' ? 'oemDomain'
            : token.slice(2);
      options[key] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported release access-token hook option: ${token}`);
  }
  return options;
}

function printHelp() {
  console.log(`Usage: node tools/release-access-token-hook.mjs --root <repo> [options]

Pre-package access-token/env validation hook for every application architecture.

Options:
  --app-root <path>       Restrict to the surfaces declared by this app root
  --surface <id[,id]>     Restrict to explicit surface ids
  --profile <profileId>   Exact <standalone|cloud>.<environment>; default all declared
  --oem-domain <domain>   Required when etc/oem/oem.catalog.json exists
  --phase <label>         Hook phase label (default pre-package)
  --json                  Print a redacted machine-readable result
  -h, --help              Show this help
`);
}

function runCli() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { printHelp(); return; }
  const result = runReleaseAccessTokenHook({
    rootDir: options.root,
    appRoot: options.appRoot,
    profileId: options.profileId,
    surfaceIds: options.surfaceIds,
    oemDomain: options.oemDomain,
    phase: options.phase,
  });
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.skipped) {
    console.log(`release access-token hook skipped (${result.reason}).`);
    return;
  }
  console.log(
    `release access-token hook passed (${result.phase}): ${result.checkedTokenFiles} token file(s), `
    + `${result.checkedCarrierFiles} carrier file(s)`
    + `${result.oem ? `, OEM ${result.oem.domain} (${result.oem.key})` : ''}.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
