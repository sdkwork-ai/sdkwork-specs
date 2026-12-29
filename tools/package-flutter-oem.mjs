#!/usr/bin/env node

/**
 * Package one domain-selected Flutter artifact (APK/AAB/IPA) with the
 * standard OEM preparation, isolated output, metadata sidecar, and readback
 * verification.
 *
 * Authority: `OEM_SURFACE_CONFIG_SPEC.md` §5, `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2.
 *
 * Sequence:
 *   1. resolve the release-enabled OEM binding by explicit domain;
 *   2. prepare/verify the OEM build context, access-token env, and carrier,
 *      and generate the two Flutter build evidence assets;
 *   3. run `flutter build <target> --dart-define-from-file=env/sdkwork.<profile>.json`
 *      (extra Flutter flags after `--` are forwarded);
 *   4. copy the produced artifact into
 *      `<output-dir>/<domain>/<profileId>/<surfaceId>/<domain>-<artifact>`;
 *   5. reopen the copied artifact through `check-flutter-oem-artifact.mjs`
 *      and write `<artifact stem>.oem.json` next to it;
 *   6. always remove the generated source assets from the Flutter app root.
 *
 * Usage:
 *   node <sdkwork-specs>/tools/package-flutter-oem.mjs --root . --app-root app \
 *     --oem-domain birdcoder.com --surface <surfaceId> --profile standalone.production \
 *     --target apk
 */

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { checkFlutterOemArtifact } from './check-flutter-oem-artifact.mjs';
import { cleanupFlutterOemBuild, prepareFlutterOemBuild } from './prepare-flutter-oem-build.mjs';
import {
  OEM_DOMAIN_ENV,
  resolveReleaseOem,
} from './oem-binding.mjs';

const TARGETS = {
  apk: {
    flutterTarget: 'apk',
    runtimeTarget: 'flutter-android',
    extension: '.apk',
    defaultArtifact: 'build/app/outputs/flutter-apk/app-release.apk',
  },
  appbundle: {
    flutterTarget: 'appbundle',
    runtimeTarget: 'flutter-android',
    extension: '.aab',
    defaultArtifact: 'build/app/outputs/bundle/release/app-release.aab',
  },
  ipa: {
    flutterTarget: 'ipa',
    runtimeTarget: 'flutter-ios',
    extension: '.ipa',
    defaultArtifact: '',
  },
};

function trim(value) {
  return String(value ?? '').trim();
}

function relativeInside(root, target, label) {
  const relative = path.relative(root, target).replaceAll('\\', '/');
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${label} must stay inside the repository: ${target}.`);
  }
  return relative;
}

function resolveSourceArtifact(absoluteAppRoot, targetName, artifactOption) {
  const target = TARGETS[targetName];
  const explicit = trim(artifactOption);
  if (explicit) {
    return path.isAbsolute(explicit) ? explicit : path.resolve(absoluteAppRoot, explicit);
  }
  if (targetName === 'ipa') {
    const dir = path.join(absoluteAppRoot, 'build', 'ios', 'ipa');
    if (!existsSync(dir)) {
      throw new Error(`Flutter IPA output directory is missing: ${dir}.`);
    }
    const ipas = readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.ipa'))
      .map((name) => path.join(dir, name))
      .filter((file) => statSync(file).isFile());
    if (ipas.length !== 1) {
      throw new Error(
        `Expected exactly one .ipa in ${dir}, found ${ipas.length}; pass --artifact <path>.`,
      );
    }
    return ipas[0];
  }
  return path.resolve(absoluteAppRoot, target.defaultArtifact);
}

function artifactBaseName(source, domain, oemKey, extension, requested) {
  const base = path.basename(source);
  const name = trim(requested) || `${domain}-${base}`;
  if (!name.toLowerCase().endsWith(extension)) {
    throw new Error(`Artifact name ${name} must end with ${extension}.`);
  }
  if (!name.startsWith(`${domain}-`) && !name.startsWith(`${oemKey}-`)) {
    throw new Error(
      `Artifact name ${name} must start with the selected OEM domain (${domain}-) or key (${oemKey}-).`,
    );
  }
  if (name.includes('/') || name.includes('\\')) {
    throw new Error(`Artifact name must be a file name, got ${name}.`);
  }
  return name;
}

/**
 * Build, package, and verify one Flutter OEM artifact.
 * @param options - root/app root, domain, surface/profile, target, flutter args
 * @returns verification summary plus the isolated artifact and sidecar paths
 */
export function packageFlutterOem({
  rootDir = process.cwd(),
  appRoot = 'app',
  oemDomain = '',
  surfaceId = '',
  profileId = '',
  target = 'apk',
  flutterBin = 'flutter',
  outputDir = 'dist/oem',
  artifact = '',
  artifactName = '',
  extraArgs = [],
  dryRun = false,
  env = process.env,
} = {}) {
  const root = path.resolve(rootDir);
  const absoluteAppRoot = path.resolve(root, appRoot);
  relativeInside(root, absoluteAppRoot, 'Flutter app root');
  const domainInput = trim(oemDomain) || trim(env?.[OEM_DOMAIN_ENV]);
  if (!domainInput) {
    throw new Error(
      'package-flutter-oem: an explicit OEM domain is required '
      + '(--oem-domain <domain> or SDKWORK_OEM_DOMAIN); the catalog default is not a release input.',
    );
  }
  const selectedOem = resolveReleaseOem({ rootDir: root, domain: domainInput, env });
  const domain = selectedOem.binding.brand.primaryDomain;
  const targetName = trim(target) || 'apk';
  const targetSpec = TARGETS[targetName];
  if (!targetSpec) {
    throw new Error(`Unsupported Flutter OEM target ${targetName}; expected one of: ${Object.keys(TARGETS).join(', ')}.`);
  }
  const argsList = (Array.isArray(extraArgs) ? extraArgs : []).map((arg) => String(arg));
  if (argsList.some((arg) => arg === '--dart-define-from-file' || arg.startsWith('--dart-define-from-file='))) {
    throw new Error('package-flutter-oem: extra Flutter flags must not override --dart-define-from-file.');
  }
  const chosenProfile = trim(profileId);
  if (!chosenProfile) {
    throw new Error('package-flutter-oem: --profile <standalone|cloud>.<environment> is required.');
  }
  const outputRoot = path.resolve(root, trim(outputDir) || 'dist/oem');
  relativeInside(root, outputRoot, 'Flutter OEM output directory');

  let prepared = null;
  try {
    prepared = prepareFlutterOemBuild({
      rootDir: root,
      appRoot,
      oemDomain: domain,
      surfaceId,
      profileId: chosenProfile,
      env,
    });
    if (prepared.runtimeTarget !== targetSpec.runtimeTarget) {
      throw new Error(
        `Flutter surface ${prepared.surfaceId} uses runtimeTarget ${prepared.runtimeTarget}, `
        + `which does not match --target ${targetName} (${targetSpec.runtimeTarget}).`,
      );
    }
    const flutterArgs = [
      'build',
      targetSpec.flutterTarget,
      `--dart-define-from-file=env/sdkwork.${chosenProfile}.json`,
      ...argsList,
    ];
    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        oem: prepared.oem,
        surfaceId: prepared.surfaceId,
        runtimeTarget: prepared.runtimeTarget,
        profileId: prepared.profileId,
        flutterDir: relativeInside(root, absoluteAppRoot, 'Flutter app root'),
        flutterArgs,
        outputDir: relativeInside(root, outputRoot, 'Flutter OEM output directory'),
      };
    }

    const flutter = trim(flutterBin) || 'flutter';
    const result = spawnSync(flutter, flutterArgs, {
      cwd: absoluteAppRoot,
      env,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (result.error) {
      throw new Error(`flutter build failed to start (${flutter}): ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(`flutter build ${targetSpec.flutterTarget} failed with exit code ${result.status}.`);
    }

    const source = resolveSourceArtifact(absoluteAppRoot, targetName, artifact);
    relativeInside(absoluteAppRoot, source, 'Flutter artifact source');
    if (!existsSync(source) || !statSync(source).isFile()) {
      throw new Error(`Flutter ${targetName} artifact is missing after the build: ${source}.`);
    }
    const name = artifactBaseName(source, domain, selectedOem.key, targetSpec.extension, artifactName);
    const outDir = path.join(outputRoot, domain, prepared.profileId, prepared.surfaceId);
    mkdirSync(outDir, { recursive: true });
    const destination = path.join(outDir, name);
    copyFileSync(source, destination);

    const verification = checkFlutterOemArtifact({
      rootDir: root,
      artifact: destination,
      oemDomain: domain,
      surfaceId: prepared.surfaceId,
      profileId: prepared.profileId,
      env,
    });
    const sidecar = path.join(outDir, `${name.slice(0, -targetSpec.extension.length)}.oem.json`);
    writeFileSync(
      sidecar,
      `${JSON.stringify({
        ...verification,
        artifact: relativeInside(root, destination, 'Flutter OEM artifact'),
        flutterArgs,
      }, null, 2)}\n`,
      'utf8',
    );
    return {
      ...verification,
      artifact: relativeInside(root, destination, 'Flutter OEM artifact'),
      sidecar: relativeInside(root, sidecar, 'Flutter OEM metadata sidecar'),
      flutterArgs,
    };
  } finally {
    if (prepared) {
      cleanupFlutterOemBuild({ rootDir: root, appRoot });
    }
  }
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    appRoot: 'app',
    oemDomain: '',
    surfaceId: '',
    profileId: '',
    target: 'apk',
    flutterBin: 'flutter',
    outputDir: 'dist/oem',
    artifact: '',
    artifactName: '',
    extraArgs: [],
    dryRun: false,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') {
      options.extraArgs = argv.slice(index + 1);
      break;
    }
    if (token === '--dry-run') { options.dryRun = true; continue; }
    if (token === '--json') { options.json = true; continue; }
    if ([
      '--root', '--app-root', '--oem-domain', '--surface', '--profile',
      '--target', '--flutter', '--output-dir', '--artifact', '--artifact-name',
    ].includes(token)) {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error(`${token} requires a value.`);
      if (token === '--root') options.root = value;
      else if (token === '--app-root') options.appRoot = value;
      else if (token === '--oem-domain') options.oemDomain = value;
      else if (token === '--surface') options.surfaceId = value;
      else if (token === '--profile') options.profileId = value;
      else if (token === '--target') options.target = value;
      else if (token === '--flutter') options.flutterBin = value;
      else if (token === '--output-dir') options.outputDir = value;
      else if (token === '--artifact') options.artifact = value;
      else options.artifactName = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported Flutter OEM package option: ${token}`);
  }
  return options;
}

function runCli() {
  const options = parseArgs(process.argv.slice(2));
  const result = packageFlutterOem(options);
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.dryRun) {
    console.log(`Flutter OEM package dry-run for ${result.oem.domain} (${result.oem.key}): ${result.flutterArgs.join(' ')}`);
    return;
  }
  console.log(
    `Flutter OEM artifact packaged and verified: ${result.oem.domain} (${result.oem.key}), `
    + `${result.surfaceId}, ${result.profileId}, ${result.artifact}.`,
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
