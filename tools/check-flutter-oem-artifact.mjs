#!/usr/bin/env node

/**
 * Reopen a built Flutter artifact (APK/AAB/IPA or unpacked directory) and
 * verify its embedded OEM build record and runtime carrier against the
 * domain-selected OEM binding and its domain-named surface config.
 *
 * Authority: `OEM_SURFACE_CONFIG_SPEC.md` §5, `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2.
 *
 * The standard Flutter package embeds two files in the Flutter asset bundle:
 *   assets/sdkwork/oem-build-record.json
 *   assets/sdkwork/oem-runtime-env.json
 *
 * Usage:
 *   node <sdkwork-specs>/tools/check-flutter-oem-artifact.mjs --root . \
 *     --artifact dist/birdcoder.com/standalone.production/surface/app.apk \
 *     --oem-domain birdcoder.com --surface <surfaceId> --profile standalone.production
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import {
  normalizeOemDomain,
  OEM_DOMAIN_ENV,
  readMaterialization,
  resolveReleaseOem,
} from './oem-binding.mjs';
import { deriveNativeAppId } from './oem-native-identity.mjs';
import {
  oemSurfaceConfigDirectory,
  oemSurfaceConfigFileName,
  verifyOemSurfaceConfigSetIntegrity,
} from './oem-surface-config.mjs';

export const FLUTTER_OEM_RECORD_KIND = 'sdkwork.flutter.oem-build-record';
export const FLUTTER_OEM_RECORD_SCHEMA_VERSION = 1;
export const FLUTTER_OEM_RECORD_ASSET = 'assets/sdkwork/oem-build-record.json';
export const FLUTTER_OEM_CARRIER_ASSET = 'assets/sdkwork/oem-runtime-env.json';

function trim(value) {
  return String(value ?? '').trim();
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function normalizeEntryName(name) {
  return trim(name).replaceAll('\\', '/').replace(/^\/+/u, '');
}

function entryMatches(name, expected) {
  const normalized = normalizeEntryName(name);
  return normalized === expected || normalized.endsWith(`/${expected}`);
}

function findSingleEntry(names, expected, artifact) {
  const matches = names.filter((name) => entryMatches(name, expected));
  if (matches.length === 0) {
    throw new Error(`${artifact} is missing the Flutter OEM artifact entry ${expected}.`);
  }
  if (matches.length > 1) {
    throw new Error(
      `${artifact} contains more than one ${expected} entry: ${matches.sort().join(', ')}.`,
    );
  }
  return matches[0];
}

function collectDirectoryEntries(rootDir, artifact) {
  const entries = new Map();
  const walk = (dir, relative) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      const childPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(childPath, childRelative);
      } else if (entry.isFile()) {
        entries.set(childRelative, () => readFileSync(childPath));
      }
    }
  };
  walk(rootDir, '');
  if (entries.size === 0) {
    throw new Error(`${artifact} is an empty artifact directory.`);
  }
  return entries;
}

function readZipEntries(archivePath) {
  const buffer = readFileSync(archivePath);
  const minEocd = Math.max(0, buffer.length - 65557);
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= minEocd; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error(`${archivePath} is not a ZIP/APK/AAB/IPA archive (end of central directory not found).`);
  }
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff) {
    throw new Error(`${archivePath} uses ZIP64, which this verifier does not support.`);
  }
  if (centralOffset + centralSize > buffer.length) {
    throw new Error(`${archivePath} has a truncated ZIP central directory.`);
  }
  const entries = new Map();
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`${archivePath} has a malformed ZIP central directory entry at ${cursor}.`);
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    cursor += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error(`${archivePath} entry ${name} uses ZIP64, which this verifier does not support.`);
    }
    entries.set(name, () => {
      if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw new Error(`${archivePath} entry ${name} has a malformed local file header.`);
      }
      const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return Buffer.from(compressed);
      if (method === 8) return inflateRawSync(compressed);
      throw new Error(`${archivePath} entry ${name} uses unsupported ZIP compression method ${method}.`);
    });
  }
  return entries;
}

/**
 * Read the standard Flutter OEM record and carrier from an archive or directory.
 * @param artifact - APK/AAB/IPA or an unpacked artifact directory
 * @returns decoded record JSON and raw carrier bytes and entry names
 */
export function readFlutterOemArtifactBundle(artifact) {
  const resolved = path.resolve(artifact);
  if (!existsSync(resolved)) {
    throw new Error(`Flutter artifact is missing: ${resolved}.`);
  }
  const info = statSync(resolved);
  const namesSource = info.isDirectory()
    ? collectDirectoryEntries(resolved, resolved)
    : readZipEntries(resolved);
  const names = [...namesSource.keys()];
  const recordEntry = findSingleEntry(names, FLUTTER_OEM_RECORD_ASSET, resolved);
  const carrierEntry = findSingleEntry(names, FLUTTER_OEM_CARRIER_ASSET, resolved);
  const recordBytes = namesSource.get(recordEntry)();
  const carrierBytes = namesSource.get(carrierEntry)();
  let record;
  try {
    record = JSON.parse(recordBytes.toString('utf8').replace(/^\uFEFF/u, ''));
  } catch (error) {
    throw new Error(`Flutter OEM build record is not valid JSON: ${error.message}`);
  }
  return { record, recordEntry, carrierEntry, carrierBytes, artifact: resolved };
}

/**
 * Verify one Flutter artifact against the domain-selected OEM binding.
 * @param options - root, artifact path, OEM domain, optional surface/profile
 * @returns verification summary with the verified identity
 */
export function checkFlutterOemArtifact({
  rootDir = process.cwd(),
  artifact = '',
  oemDomain = '',
  surfaceId = '',
  profileId = '',
  env = process.env,
} = {}) {
  const root = path.resolve(rootDir);
  if (!trim(artifact)) throw new Error('--artifact <apk|aab|ipa|directory> is required.');
  const selectedOem = resolveReleaseOem({
    rootDir: root,
    domain: trim(oemDomain) || trim(env?.[OEM_DOMAIN_ENV]),
    env,
  });
  const domain = normalizeOemDomain(selectedOem.binding.brand.primaryDomain);
  const materialization = readMaterialization(root);
  if (!materialization) {
    throw new Error('etc/client-env.materialization.json is required to verify a Flutter OEM artifact.');
  }
  verifyOemSurfaceConfigSetIntegrity({ rootDir: root, domain });
  const bundle = readFlutterOemArtifactBundle(artifact);
  const record = bundle.record;
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('Flutter OEM build record must be a JSON object.');
  }
  if (record.schemaVersion !== FLUTTER_OEM_RECORD_SCHEMA_VERSION
    || record.kind !== FLUTTER_OEM_RECORD_KIND) {
    throw new Error(
      `Flutter OEM build record must declare schemaVersion=${FLUTTER_OEM_RECORD_SCHEMA_VERSION} and kind=${FLUTTER_OEM_RECORD_KIND}.`,
    );
  }
  const expectedSurfaceId = trim(surfaceId) || trim(record.surfaceId);
  const expectedProfileId = trim(profileId) || trim(record.profileId);
  if (!expectedSurfaceId) throw new Error('Flutter OEM build record is missing surfaceId.');
  if (!expectedProfileId) throw new Error('Flutter OEM build record is missing profileId.');
  if (trim(surfaceId) && trim(record.surfaceId) !== trim(surfaceId)) {
    throw new Error(`Flutter artifact records surface ${record.surfaceId}, expected ${surfaceId}.`);
  }
  if (trim(profileId) && trim(record.profileId) !== trim(profileId)) {
    throw new Error(`Flutter artifact records profile ${record.profileId}, expected ${profileId}.`);
  }
  const surface = (materialization.surfaces ?? []).find(
    (candidate) => trim(candidate.id) === expectedSurfaceId,
  );
  if (!surface) {
    throw new Error(`Flutter surface ${expectedSurfaceId} is not declared in etc/client-env.materialization.json.`);
  }
  if (trim(surface.format) !== 'flutter') {
    throw new Error(`Surface ${expectedSurfaceId} uses format ${surface.format}, expected flutter.`);
  }
  const profileIds = Array.isArray(materialization.profiles)
    ? materialization.profiles
    : ['standalone', 'cloud'].flatMap((deploymentProfile) => [
      'development', 'test', 'staging', 'demo', 'production',
    ].map((environment) => `${deploymentProfile}.${environment}`));
  if (!profileIds.includes(expectedProfileId)) {
    throw new Error(`Profile ${expectedProfileId} is not declared for the materialization matrix.`);
  }
  const recordOem = record.oem ?? {};
  if (trim(recordOem.key) !== selectedOem.key) {
    throw new Error(`Flutter artifact records OEM key ${recordOem.key}, expected ${selectedOem.key}.`);
  }
  if (trim(recordOem.domain) !== domain) {
    throw new Error(`Flutter artifact records OEM domain ${recordOem.domain}, expected ${domain}.`);
  }
  if (trim(recordOem.bindingSha256) !== selectedOem.digest) {
    throw new Error('Flutter artifact OEM binding digest does not match the selected binding.');
  }
  if (trim(record.runtimeTarget) !== trim(surface.runtimeTarget)) {
    throw new Error(
      `Flutter artifact records runtimeTarget ${record.runtimeTarget}, expected ${surface.runtimeTarget}.`,
    );
  }
  const expectedNativeAppId = deriveNativeAppId(domain);
  if (trim(record.nativeAppId) !== expectedNativeAppId) {
    throw new Error(
      `Flutter artifact records nativeAppId ${record.nativeAppId || '<missing>'}, expected `
      + `${expectedNativeAppId} derived from ${domain}.`,
    );
  }
  const expectedConfigName = oemSurfaceConfigFileName({
    domain,
    surfaceId: expectedSurfaceId,
    profileId: expectedProfileId,
    format: surface.format,
  });
  if (trim(record.surfaceConfigFile) !== expectedConfigName) {
    throw new Error(
      `Flutter artifact records surfaceConfigFile ${record.surfaceConfigFile}, expected ${expectedConfigName}.`,
    );
  }
  if (trim(record.carrierFile) && normalizeEntryName(record.carrierFile) !== FLUTTER_OEM_CARRIER_ASSET) {
    throw new Error(
      `Flutter artifact records carrierFile ${record.carrierFile}, expected ${FLUTTER_OEM_CARRIER_ASSET}.`,
    );
  }
  const configDir = oemSurfaceConfigDirectory(selectedOem.key, domain);
  const configPath = path.join(root, ...configDir.split('/'), expectedConfigName);
  if (!existsSync(configPath)) {
    throw new Error(`OEM surface config is missing: ${path.relative(root, configPath).replaceAll('\\', '/')}.`);
  }
  const expectedConfigContent = readFileSync(configPath, 'utf8');
  const expectedConfigSha256 = sha256(expectedConfigContent);
  if (trim(record.surfaceConfigSha256) !== expectedConfigSha256) {
    throw new Error('Flutter artifact surfaceConfigSha256 does not match the domain-selected surface config.');
  }
  if (trim(record.carrierSha256) !== expectedConfigSha256) {
    throw new Error('Flutter artifact carrierSha256 does not match the domain-selected surface config.');
  }
  if (sha256(bundle.carrierBytes) !== expectedConfigSha256) {
    throw new Error('Flutter artifact bundled OEM runtime carrier is not byte-identical to the domain-selected surface config.');
  }
  if (bundle.carrierBytes.toString('utf8') !== expectedConfigContent) {
    throw new Error('Flutter artifact bundled OEM runtime carrier does not match the selected surface config content.');
  }
  return {
    ok: true,
    artifact: bundle.artifact,
    artifactSha256: statSync(bundle.artifact).isDirectory()
      ? null
      : sha256(readFileSync(bundle.artifact)),
    oem: {
      key: selectedOem.key,
      domain,
      bindingSha256: selectedOem.digest,
    },
    surfaceId: expectedSurfaceId,
    runtimeTarget: trim(surface.runtimeTarget),
    profileId: expectedProfileId,
    nativeAppId: expectedNativeAppId,
    surfaceConfigFile: expectedConfigName,
    surfaceConfigPath: path.relative(root, configPath).replaceAll('\\', '/'),
    surfaceConfigSha256: expectedConfigSha256,
    recordEntry: bundle.recordEntry,
    carrierEntry: bundle.carrierEntry,
  };
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    artifact: '',
    oemDomain: '',
    surfaceId: '',
    profileId: '',
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') continue;
    if (token === '--json') { options.json = true; continue; }
    if (['--root', '--artifact', '--oem-domain', '--surface', '--profile'].includes(token)) {
      const value = trim(argv[index + 1]);
      if (!value) throw new Error(`${token} requires a value.`);
      if (token === '--root') options.root = path.resolve(value);
      else if (token === '--artifact') options.artifact = value;
      else if (token === '--oem-domain') options.oemDomain = value;
      else if (token === '--surface') options.surfaceId = value;
      else options.profileId = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported Flutter OEM artifact check option: ${token}`);
  }
  return options;
}

function runCli() {
  const options = parseArgs(process.argv.slice(2));
  const result = checkFlutterOemArtifact(options);
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(
    `Flutter OEM artifact verified: ${result.oem.domain} (${result.oem.key}), `
    + `${result.surfaceId}, ${result.runtimeTarget}, ${result.profileId}, `
    + `${result.surfaceConfigFile} (${result.surfaceConfigSha256.slice(0, 12)}…).`,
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
