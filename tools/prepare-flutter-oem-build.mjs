#!/usr/bin/env node

/**
 * Prepare or clean the generated OEM build evidence assets of a Flutter root.
 *
 * Authority: `OEM_SURFACE_CONFIG_SPEC.md` §5, `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2.
 *
 * A domain-selected Flutter build runs this tool immediately before
 * `flutter build`:
 *   1. materialize/verify the standard OEM build context for the explicit domain;
 *   2. run the standard release access-token env hook for the selected surface;
 *   3. verify the domain-named surface config matches the canonical carrier;
 *   4. write the two generated Flutter assets:
 *        <appRoot>/assets/sdkwork/oem-build-record.json
 *        <appRoot>/assets/sdkwork/oem-runtime-env.json
 *
 * The wrapper cleans the generated files after the build (`--cleanup`) unless
 * it deliberately commits them.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  FLUTTER_OEM_CARRIER_ASSET,
  FLUTTER_OEM_RECORD_ASSET,
  FLUTTER_OEM_RECORD_KIND,
  FLUTTER_OEM_RECORD_SCHEMA_VERSION,
} from './check-flutter-oem-artifact.mjs';
import { prepareOemBuildContext } from './oem-build-context.mjs';
import { deriveNativeAppId } from './oem-native-identity.mjs';
import {
  OEM_DOMAIN_ENV,
  readMaterialization,
  resolveReleaseOem,
} from './oem-binding.mjs';
import {
  assertOemSurfaceConfigFile,
  oemSurfaceConfigDirectory,
  oemSurfaceConfigFileName,
  verifyOemSurfaceConfigSetIntegrity,
} from './oem-surface-config.mjs';
import { runReleaseAccessTokenHook } from './release-access-token-hook.mjs';

function trim(value) {
  return String(value ?? '').trim();
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function writeFile(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function removeIfExists(filePath) {
  if (existsSync(filePath)) unlinkSync(filePath);
}

function flutterSurface(materialization, surfaceId) {
  const surfaces = (materialization?.surfaces ?? []).filter(
    (surface) => trim(surface.format) === 'flutter',
  );
  if (trim(surfaceId)) {
    const declared = (materialization?.surfaces ?? []).find(
      (surface) => trim(surface.id) === trim(surfaceId),
    );
    if (!declared) {
      throw new Error(`Flutter surface ${surfaceId} is not declared in etc/client-env.materialization.json.`);
    }
    if (trim(declared.format) !== 'flutter') {
      throw new Error(`Surface ${surfaceId} uses format ${declared.format}, expected flutter.`);
    }
    return declared;
  }
  if (surfaces.length === 0) {
    throw new Error('etc/client-env.materialization.json declares no flutter surface.');
  }
  if (surfaces.length > 1) {
    throw new Error(
      `--surface is required: etc/client-env.materialization.json declares multiple flutter surfaces (${surfaces.map((surface) => surface.id).join(', ')}).`,
    );
  }
  return surfaces[0];
}

function declaredProfileIds(materialization) {
  return Array.isArray(materialization?.profiles)
    ? materialization.profiles
    : ['standalone', 'cloud'].flatMap((deploymentProfile) => [
      'development', 'test', 'staging', 'demo', 'production',
    ].map((environment) => `${deploymentProfile}.${environment}`));
}

/**
 * Clean the generated Flutter OEM build assets from an app root.
 * @param options - root and app root
 */
export function cleanupFlutterOemBuild({ rootDir = process.cwd(), appRoot = 'app' } = {}) {
  const root = path.resolve(rootDir);
  const absoluteAppRoot = path.resolve(root, appRoot);
  const removed = [];
  for (const relative of [FLUTTER_OEM_RECORD_ASSET, FLUTTER_OEM_CARRIER_ASSET]) {
    const filePath = path.join(absoluteAppRoot, ...relative.split('/'));
    if (existsSync(filePath)) {
      removeIfExists(filePath);
      removed.push(filePath);
    }
  }
  return { removed };
}

/**
 * Prepare the Flutter OEM build assets for one domain/surface/profile.
 * @param options - root, app root, OEM domain, surface, profile
 * @returns the resolved identity and generated asset paths
 */
export function prepareFlutterOemBuild({
  rootDir = process.cwd(),
  appRoot = 'app',
  oemDomain = '',
  surfaceId = '',
  profileId = '',
  env = process.env,
} = {}) {
  const root = path.resolve(rootDir);
  const absoluteAppRoot = path.resolve(root, appRoot);
  const relativeAppRoot = path.relative(root, absoluteAppRoot).replaceAll('\\', '/');
  if (!relativeAppRoot || relativeAppRoot.startsWith('..')) {
    throw new Error(`Flutter app root ${appRoot} must stay inside the repository.`);
  }
  const domainInput = trim(oemDomain) || trim(env?.[OEM_DOMAIN_ENV]);
  if (!domainInput) {
    throw new Error(
      'prepare-flutter-oem-build: an explicit OEM domain is required '
      + '(--oem-domain <domain> or SDKWORK_OEM_DOMAIN); the catalog default is not a release input.',
    );
  }
  const selectedOem = resolveReleaseOem({ rootDir: root, domain: domainInput, env });
  const domain = selectedOem.binding.brand.primaryDomain;
  const materialization = readMaterialization(root);
  if (!materialization) {
    throw new Error('etc/client-env.materialization.json is required for a Flutter OEM build.');
  }
  const surface = flutterSurface(materialization, surfaceId);
  const chosenProfile = trim(profileId);
  if (!chosenProfile) {
    throw new Error('prepare-flutter-oem-build: --profile <standalone|cloud>.<environment> is required.');
  }
  if (!declaredProfileIds(materialization).includes(chosenProfile)) {
    throw new Error(`Profile ${chosenProfile} is not declared in etc/client-env.materialization.json.`);
  }

  prepareOemBuildContext({ rootDir: root, oemDomain: domain, env });
  verifyOemSurfaceConfigSetIntegrity({ rootDir: root, domain });
  runReleaseAccessTokenHook({
    rootDir: root,
    appRoot: relativeAppRoot,
    profileId: chosenProfile,
    surfaceIds: [trim(surface.id)],
    oemDomain: domain,
    env,
    phase: 'pre-build',
  });

  const carrierPath = path.join(
    absoluteAppRoot,
    'env',
    `sdkwork.${chosenProfile}.json`,
  );
  if (!existsSync(carrierPath)) {
    throw new Error(
      `Flutter runtime carrier is missing: ${path.relative(root, carrierPath).replaceAll('\\', '/')}.`,
    );
  }
  const carrierContent = readFileSync(carrierPath, 'utf8');
  const configName = oemSurfaceConfigFileName({
    domain,
    surfaceId: surface.id,
    profileId: chosenProfile,
    format: surface.format,
  });
  assertOemSurfaceConfigFile({
    rootDir: root,
    domain,
    surfaceId: surface.id,
    profileId: chosenProfile,
    format: surface.format,
    content: carrierContent,
  });
  const configPath = path.join(
    root,
    ...oemSurfaceConfigDirectory(selectedOem.key, domain).split('/'),
    configName,
  );
  const configContent = readFileSync(configPath, 'utf8');
  if (configContent !== carrierContent) {
    throw new Error('Flutter runtime carrier is not byte-identical to the selected OEM surface config.');
  }
  const configSha256 = sha256(configContent);
  const record = {
    schemaVersion: FLUTTER_OEM_RECORD_SCHEMA_VERSION,
    kind: FLUTTER_OEM_RECORD_KIND,
    oem: {
      key: selectedOem.key,
      domain,
      bindingSha256: selectedOem.digest,
    },
    surfaceId: trim(surface.id),
    runtimeTarget: trim(surface.runtimeTarget),
    profileId: chosenProfile,
    // Installed identity the platform build must use (`OEM_NATIVE_IDENTITY_SPEC.md`).
    nativeAppId: deriveNativeAppId(domain),
    surfaceConfigFile: configName,
    surfaceConfigSha256: configSha256,
    carrierFile: FLUTTER_OEM_CARRIER_ASSET,
    carrierSha256: configSha256,
  };
  const recordPath = path.join(absoluteAppRoot, ...FLUTTER_OEM_RECORD_ASSET.split('/'));
  const carrierAssetPath = path.join(absoluteAppRoot, ...FLUTTER_OEM_CARRIER_ASSET.split('/'));
  writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  writeFile(carrierAssetPath, configContent);
  return {
    oem: record.oem,
    surfaceId: record.surfaceId,
    runtimeTarget: record.runtimeTarget,
    profileId: record.profileId,
    nativeAppId: record.nativeAppId,
    surfaceConfigFile: configName,
    surfaceConfigSha256: configSha256,
    surfaceConfigPath: path.relative(root, configPath).replaceAll('\\', '/'),
    carrierPath: path.relative(root, carrierPath).replaceAll('\\', '/'),
    recordPath,
    carrierAssetPath,
  };
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    appRoot: 'app',
    oemDomain: '',
    surfaceId: '',
    profileId: '',
    cleanup: false,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') continue;
    if (token === '--cleanup') { options.cleanup = true; continue; }
    if (token === '--json') { options.json = true; continue; }
    if (['--root', '--app-root', '--oem-domain', '--surface', '--profile'].includes(token)) {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error(`${token} requires a value.`);
      if (token === '--root') options.root = value;
      else if (token === '--app-root') options.appRoot = value;
      else if (token === '--oem-domain') options.oemDomain = value;
      else if (token === '--surface') options.surfaceId = value;
      else options.profileId = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported Flutter OEM build prepare option: ${token}`);
  }
  return options;
}

function runCli() {
  const options = parseArgs(process.argv.slice(2));
  if (options.cleanup) {
    const result = cleanupFlutterOemBuild(options);
    if (options.json) console.log(JSON.stringify(result, null, 2));
    else console.log(`Flutter OEM build assets cleaned: ${result.removed.length} file(s).`);
    return;
  }
  const result = prepareFlutterOemBuild(options);
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(
    `Flutter OEM build prepared for ${result.oem.domain} (${result.oem.key}): `
    + `${result.surfaceId}, ${result.runtimeTarget}, ${result.profileId}, ${result.surfaceConfigFile}.`,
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
