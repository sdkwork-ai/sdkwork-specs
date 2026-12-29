#!/usr/bin/env node

/**
 * OEM surface configuration materializer and verifier.
 *
 * Authority: `OEM_SURFACE_CONFIG_SPEC.md`.
 *
 * One OEM binding is combined with the repository's materialized client-env
 * carriers and written as an OEM-domain-named configuration set:
 *
 *   etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<ext>
 *   etc/oem/<key>/config/<domain>/<domain>.manifest.json
 *
 * The runtime carriers inside a package keep their canonical names
 * (`.env.<profileId>`, `env/sdkwork.<profileId>.json`, ...). This set is the
 * immutable, addressable build input that a release build proves it loaded.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { CLIENT_ENV_PROFILE_IDS, materializeClientEnv } from './materialize-client-env.mjs';
import {
  loadOemBinding,
  loadOemCatalog,
  normalizeOemDomain,
  OEM_DOMAIN_ENV,
  readMaterialization,
  resolveSelectedOem,
} from './oem-binding.mjs';

export const OEM_SURFACE_CONFIG_SCHEMA_VERSION = 1;
export const OEM_SURFACE_CONFIG_KIND = 'sdkwork.oem.surface-config-set';
export const OEM_SURFACE_CONFIG_EXTENSIONS = Object.freeze({
  vite: 'env',
  'dotenv-root': 'env',
  flutter: 'json',
  'mini-program': 'json',
  'harmony-native': 'json',
  'json-runtime': 'json',
});

function trim(value) {
  return String(value ?? '').trim();
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safeFileToken(value, label) {
  const token = trim(value);
  if (!token || token === '.' || token === '..' || /[\\/\0]/u.test(token)) {
    throw new Error(`${label} ${JSON.stringify(value)} cannot be used in an OEM surface-config file name.`);
  }
  return token;
}

/**
 * The OEM-scoped configuration directory for one binding and domain.
 * @param key - catalog binding key
 * @param domain - normalized OEM domain
 * @returns repository-relative POSIX directory
 */
export function oemSurfaceConfigDirectory(key, domain) {
  return path.posix.join('etc', 'oem', safeFileToken(key, 'OEM key'), 'config', normalizeOemDomain(domain));
}

/**
 * The file extension for one client-env surface format.
 * @param format - client-env surface format
 * @returns `env` or `json`
 */
export function oemSurfaceConfigExtension(format) {
  const extension = OEM_SURFACE_CONFIG_EXTENSIONS[trim(format)];
  if (!extension) {
    throw new Error(`Unsupported OEM surface-config format ${JSON.stringify(format)}.`);
  }
  return extension;
}

/**
 * The OEM-domain-named file for one surface profile.
 * @param options - domain, surface id, profile id, format
 * @returns safe base file name
 */
export function oemSurfaceConfigFileName({ domain, surfaceId, profileId, format }) {
  const normalizedDomain = normalizeOemDomain(domain);
  const surface = safeFileToken(surfaceId, 'surface id');
  const profile = safeFileToken(profileId, 'profile id');
  return `${normalizedDomain}.${surface}.${profile}.${oemSurfaceConfigExtension(format)}`;
}

/**
 * The manifest file name for one OEM configuration set.
 * @param domain - OEM domain
 * @returns safe base file name containing the domain
 */
export function oemSurfaceConfigManifestName(domain) {
  return `${normalizeOemDomain(domain)}.manifest.json`;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function expectedManifest({ rootDir, selectedOem, domain, carriers, materialization }) {
  const files = [];
  for (const carrier of carriers) {
    const surface = (materialization.surfaces ?? []).find(
      (candidate) => trim(candidate.id) === carrier.surfaceId,
    );
    if (!surface) {
      throw new Error(`surface ${carrier.surfaceId} is missing from etc/client-env.materialization.json.`);
    }
    const name = oemSurfaceConfigFileName({
      domain,
      surfaceId: carrier.surfaceId,
      profileId: carrier.profileId,
      format: carrier.format,
    });
    files.push({
      file: name,
      format: carrier.format,
      profileId: carrier.profileId,
      runtimeTarget: carrier.runtimeTarget,
      sha256: sha256(carrier.content),
      surfaceId: carrier.surfaceId,
    });
  }
  files.sort((left, right) => left.file.localeCompare(right.file));
  const manifest = {
    schemaVersion: OEM_SURFACE_CONFIG_SCHEMA_VERSION,
    kind: OEM_SURFACE_CONFIG_KIND,
    oem: {
      key: selectedOem.key,
      domain,
      bindingSha256: selectedOem.digest,
      bindingPath: path.relative(rootDir, selectedOem.bindingPath).replaceAll('\\', '/'),
    },
    files,
  };
  return {
    manifest,
    contents: new Map(carriers.map((carrier) => [
      oemSurfaceConfigFileName({
        domain,
        surfaceId: carrier.surfaceId,
        profileId: carrier.profileId,
        format: carrier.format,
      }),
      carrier.content,
    ])),
  };
}

function assertExactDirectory(dirPath, expectedNames) {
  if (!existsSync(dirPath)) {
    throw new Error(`OEM surface-config directory is missing: ${dirPath}.`);
  }
  const actual = readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  const expected = [...expectedNames].sort();
  if (actual.length !== expected.length || actual.some((name, index) => name !== expected[index])) {
    const unexpected = actual.filter((name) => !expected.includes(name));
    const missing = expected.filter((name) => !actual.includes(name));
    throw new Error(
      `OEM surface-config directory ${dirPath} is stale`
      + `${missing.length > 0 ? `; missing: ${missing.join(', ')}` : ''}`
      + `${unexpected.length > 0 ? `; unexpected: ${unexpected.join(', ')}` : ''}.`,
    );
  }
}

/**
 * Materialize or verify one OEM's domain-named surface-configuration set.
 *
 * The binding is resolved from the explicit OEM domain. The catalog default is
 * never used by this release-oriented entry point.
 * @param options - root, OEM domain, env, and check flag
 * @returns the manifest path, directory, domain, key, and file count
 */
export function materializeOemSurfaceConfigs({
  rootDir = process.cwd(),
  oemDomain = '',
  env = process.env,
  check = false,
} = {}) {
  const root = path.resolve(rootDir);
  const catalog = loadOemCatalog(root);
  const explicitDomain = trim(oemDomain) || trim(env?.[OEM_DOMAIN_ENV]);
  if (!catalog) {
    if (explicitDomain) {
      throw new Error(
        `OEM domain ${explicitDomain} was requested, but etc/oem/oem.catalog.json is missing.`,
      );
    }
    return { skipped: true };
  }
  if (!explicitDomain) {
    throw new Error(
      `an OEM domain is required: pass --oem-domain <domain> or set ${OEM_DOMAIN_ENV}.`,
    );
  }
  const domain = normalizeOemDomain(explicitDomain);
  const selectedOem = resolveSelectedOem({
    rootDir: root,
    domain,
    env: { ...env, SDKWORK_OEM: '', SDKWORK_OEM_DOMAIN: '' },
  });
  if (!selectedOem) {
    throw new Error(`OEM domain ${domain} did not resolve to a declared binding.`);
  }
  if (normalizeOemDomain(selectedOem.binding.brand.primaryDomain) !== domain) {
    throw new Error(
      `OEM binding ${selectedOem.key} declares ${selectedOem.binding.brand.primaryDomain}, not ${domain}.`,
    );
  }
  if (selectedOem.binding.release?.enabled === false) {
    throw new Error(
      `OEM binding ${selectedOem.key} is staged (release.enabled=false); it cannot materialize a release configuration set.`,
    );
  }
  const materialization = readMaterialization(root);
  if (!materialization) {
    throw new Error('etc/client-env.materialization.json is required to materialize OEM surface configs.');
  }
  // Collect from the same generator every consumer uses, without touching the
  // canonical runtime carriers. The generated content, not a second template,
  // is the source of the domain-named configuration set.
  const carriers = materializeClientEnv({
    rootDir: root,
    oemDomain: domain,
    env,
    collect: true,
  });
  const { manifest, contents } = expectedManifest({
    rootDir: root,
    selectedOem,
    domain,
    carriers,
    materialization,
  });
  const relativeDir = oemSurfaceConfigDirectory(selectedOem.key, domain);
  const dirPath = path.join(root, ...relativeDir.split('/'));
  const manifestName = oemSurfaceConfigManifestName(domain);
  const manifestPath = path.join(dirPath, manifestName);
  const manifestContent = `${JSON.stringify(manifest, null, 2)}\n`;

  if (check) {
    assertExactDirectory(dirPath, [...contents.keys(), manifestName]);
    for (const [name, content] of contents) {
      const filePath = path.join(dirPath, name);
      const actual = readFileSync(filePath, 'utf8');
      if (actual !== content) {
        throw new Error(
          `OEM surface config ${path.relative(root, filePath).replaceAll('\\', '/')} is stale for ${domain}; `
          + 're-run oem-surface-config materialization.',
        );
      }
    }
    if (!existsSync(manifestPath)) {
      throw new Error(`OEM surface config manifest is missing: ${path.relative(root, manifestPath)}.`);
    }
    if (readFileSync(manifestPath, 'utf8') !== manifestContent) {
      throw new Error(`OEM surface config manifest is stale: ${path.relative(root, manifestPath)}.`);
    }
    return {
      skipped: false,
      key: selectedOem.key,
      domain,
      directory: relativeDir,
      manifestPath,
      fileCount: contents.size,
    };
  }

  // Remove only files enumerated by the previous generated manifest that are
  // no longer expected. Never delete by pattern or from an unvalidated path.
  if (existsSync(manifestPath)) {
    try {
      const previous = readJson(manifestPath);
      for (const entry of Array.isArray(previous.files) ? previous.files : []) {
        const name = path.basename(String(entry?.file ?? ''));
        if (!name || contents.has(name) || name === manifestName) {
          continue;
        }
        const candidate = path.join(dirPath, name);
        if (!existsSync(candidate)) continue;
        const info = statSync(candidate);
        if (info.isFile() && path.dirname(candidate) === dirPath) {
          unlinkSync(candidate);
        }
      }
    } catch {
      // A malformed previous manifest must not authorize deletion. The write
      // below replaces it; the check lane will report any unexpected residue.
    }
  }
  mkdirSync(dirPath, { recursive: true });
  for (const [name, content] of contents) {
    writeFileSync(path.join(dirPath, name), content, 'utf8');
  }
  writeFileSync(manifestPath, manifestContent, 'utf8');
  return {
    skipped: false,
    key: selectedOem.key,
    domain,
    directory: relativeDir,
    manifestPath,
    fileCount: contents.size,
  };
}

/**
 * Prove that one build is reading the selected OEM's domain-named surface
 * configuration and that it agrees with the runtime carrier about to be built.
 *
 * This is the build-time half of the standard: it never regenerates anything,
 * never searches by glob, and fails closed when the manifest, domain, binding
 * digest, file hash, or carrier content belongs to another OEM/profile.
 * @param options - root, domain, surface, profile, format, and optional carrier content
 * @returns the verified manifest entry and file path
 */
export function assertOemSurfaceConfigFile({
  rootDir = process.cwd(),
  domain = '',
  surfaceId = '',
  profileId = '',
  format = '',
  content = '',
} = {}) {
  const root = path.resolve(rootDir);
  const normalizedDomain = normalizeOemDomain(domain);
  const selectedOem = resolveSelectedOem({
    rootDir: root,
    domain: normalizedDomain,
    env: { ...process.env, SDKWORK_OEM: '', SDKWORK_OEM_DOMAIN: '' },
  });
  if (!selectedOem) {
    throw new Error(`OEM domain ${normalizedDomain} did not resolve to a declared binding.`);
  }
  const materialization = readMaterialization(root);
  const surface = (materialization?.surfaces ?? []).find(
    (candidate) => trim(candidate.id) === trim(surfaceId),
  );
  if (!surface) {
    throw new Error(`OEM surface ${JSON.stringify(surfaceId)} is not declared in etc/client-env.materialization.json.`);
  }
  const effectiveFormat = trim(format) || trim(surface.format);
  const name = oemSurfaceConfigFileName({
    domain: normalizedDomain,
    surfaceId,
    profileId,
    format: effectiveFormat,
  });
  const dirPath = path.join(root, ...oemSurfaceConfigDirectory(selectedOem.key, normalizedDomain).split('/'));
  const manifestPath = path.join(dirPath, oemSurfaceConfigManifestName(normalizedDomain));
  if (!existsSync(manifestPath)) {
    throw new Error(
      `OEM surface-config manifest is missing: ${path.relative(root, manifestPath).replaceAll('\\', '/')}; `
      + `run node <sdkwork-specs>/tools/oem-build-context.mjs --root . --oem-domain ${normalizedDomain}.`,
    );
  }
  const manifest = readJson(manifestPath);
  if (manifest.schemaVersion !== OEM_SURFACE_CONFIG_SCHEMA_VERSION
    || manifest.kind !== OEM_SURFACE_CONFIG_KIND) {
    throw new Error(`OEM surface-config manifest has an unsupported kind/version: ${manifestPath}.`);
  }
  if (trim(manifest.oem?.key) !== selectedOem.key
    || trim(manifest.oem?.domain) !== normalizedDomain
    || trim(manifest.oem?.bindingSha256) !== selectedOem.digest) {
    throw new Error(
      `OEM surface-config manifest ${manifestPath} belongs to `
      + `${manifest.oem?.key ?? '<empty>'}/${manifest.oem?.domain ?? '<empty>'}, `
      + `expected ${selectedOem.key}/${normalizedDomain}.`,
    );
  }
  const entry = (manifest.files ?? []).find((item) => trim(item?.file) === name);
  if (!entry) {
    throw new Error(
      `OEM surface config ${name} is not listed in ${path.relative(root, manifestPath).replaceAll('\\', '/')}.`,
    );
  }
  const filePath = path.join(dirPath, name);
  if (!existsSync(filePath)) {
    throw new Error(`OEM surface config file is missing: ${path.relative(root, filePath).replaceAll('\\', '/')}.`);
  }
  const actual = readFileSync(filePath, 'utf8');
  if (sha256(actual) !== trim(entry.sha256)) {
    throw new Error(`OEM surface config file ${path.relative(root, filePath).replaceAll('\\', '/')} does not match its manifest hash.`);
  }
  if (content && actual !== content) {
    throw new Error(
      `OEM surface config ${path.relative(root, filePath).replaceAll('\\', '/')} does not match the runtime carrier `
      + `for ${profileId}; the build would load a different file than the selected OEM domain.`,
    );
  }
  return { entry, filePath, manifestPath, selectedOem };
}

/**
 * Verify one generated surface-config set without regenerating it.
 *
 * Completeness is checked against the declared surface/profile matrix; each
 * file's hash is checked against the manifest; the manifest's OEM identity is
 * checked against the binding. This is the repo-wide readiness form that lets
 * every release-enabled OEM keep its own domain-named set side by side.
 * @param options - root and OEM registrable domain
 * @returns the verified manifest and file count
 */
export function verifyOemSurfaceConfigSetIntegrity({
  rootDir = process.cwd(),
  domain = '',
  verifyHashes = true,
} = {}) {
  const root = path.resolve(rootDir);
  const normalizedDomain = normalizeOemDomain(domain);
  const selectedOem = resolveSelectedOem({
    rootDir: root,
    domain: normalizedDomain,
    env: { SDKWORK_OEM_DOMAIN: '' },
  });
  if (!selectedOem) {
    throw new Error(`OEM domain ${JSON.stringify(domain)} is not declared.`);
  }
  if (normalizeOemDomain(selectedOem.binding.brand.primaryDomain) !== normalizedDomain) {
    throw new Error(`OEM binding ${selectedOem.key} does not declare domain ${normalizedDomain}.`);
  }
  const materialization = readMaterialization(root);
  if (!materialization) {
    throw new Error('etc/client-env.materialization.json is missing.');
  }
  const profiles = Array.isArray(materialization.profiles)
    ? materialization.profiles
    : CLIENT_ENV_PROFILE_IDS;
  const expectedNames = [];
  for (const surface of materialization.surfaces ?? []) {
    if (surface.format === 'none') continue;
    for (const profileId of profiles) {
      if (Array.isArray(surface.excludeProfiles) && surface.excludeProfiles.includes(profileId)) {
        continue;
      }
      expectedNames.push(oemSurfaceConfigFileName({
        domain: normalizedDomain,
        surfaceId: trim(surface.id),
        profileId,
        format: surface.format,
      }));
    }
  }
  const dirPath = path.join(root, ...oemSurfaceConfigDirectory(selectedOem.key, normalizedDomain).split('/'));
  const manifestName = oemSurfaceConfigManifestName(normalizedDomain);
  const manifestPath = path.join(dirPath, manifestName);
  if (!existsSync(manifestPath)) {
    throw new Error(
      `OEM surface-config set for ${selectedOem.key} (${normalizedDomain}) is missing: `
      + `${path.relative(root, manifestPath).replaceAll('\\', '/')}.`,
    );
  }
  const manifest = readJson(manifestPath);
  if (manifest.schemaVersion !== OEM_SURFACE_CONFIG_SCHEMA_VERSION
    || manifest.kind !== OEM_SURFACE_CONFIG_KIND) {
    throw new Error(`OEM surface-config manifest has an unsupported kind/version: ${manifestPath}.`);
  }
  if (trim(manifest.oem?.key) !== selectedOem.key
    || trim(manifest.oem?.domain) !== normalizedDomain
    || trim(manifest.oem?.bindingSha256) !== selectedOem.digest) {
    throw new Error(
      `OEM surface-config manifest ${manifestPath} does not belong to ${selectedOem.key}/${normalizedDomain}.`,
    );
  }
  const listedNames = (manifest.files ?? []).map((entry) => trim(entry?.file)).sort();
  const expected = expectedNames.sort();
  if (listedNames.length !== expected.length
    || listedNames.some((name, index) => name !== expected[index])) {
    throw new Error(
      `OEM surface-config manifest for ${selectedOem.key} (${normalizedDomain}) does not list exactly the `
      + 'declared surface/profile files.',
    );
  }
  assertExactDirectory(dirPath, [...expected, manifestName]);
  if (verifyHashes) {
    for (const entry of manifest.files ?? []) {
      const filePath = path.join(dirPath, trim(entry.file));
      const content = readFileSync(filePath);
      const actual = createHash('sha256').update(content).digest('hex');
      if (actual !== trim(entry.sha256)) {
        throw new Error(
          `OEM surface config ${path.relative(root, filePath).replaceAll('\\', '/')} does not match its manifest hash.`,
        );
      }
    }
  }
  return { manifest, key: selectedOem.key, domain: normalizedDomain, fileCount: expected.length };
}

function parseArgs(argv) {
  const options = { root: process.cwd(), oemDomain: '', check: false, all: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') {
      continue;
    }
    if (token === '--check') {
      options.check = true;
      continue;
    }
    if (token === '--all') {
      options.all = true;
      continue;
    }
    if (token === '--root' || token === '--oem-domain') {
      const value = trim(argv[index + 1]);
      if (!value) {
        throw new Error(`${token} requires a value.`);
      }
      options[token === '--oem-domain' ? 'oemDomain' : 'root'] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported OEM surface-config option: ${token}`);
  }
  return options;
}

function runCli() {
  const options = parseArgs(process.argv.slice(2));
  if (options.all) {
    const root = path.resolve(options.root);
    const catalog = loadOemCatalog(root);
    if (!catalog) {
      console.log('OEM surface-config standard: skipped (etc/oem/oem.catalog.json is absent).');
      return;
    }
    let verified = 0;
    let staged = 0;
    for (const key of Object.keys(catalog.oems)) {
      const binding = loadOemBinding(root, key, { catalog });
      if (binding.release?.enabled === false) {
        staged += 1;
        continue;
      }
      const result = verifyOemSurfaceConfigSetIntegrity({
        rootDir: root,
        domain: binding.brand.primaryDomain,
      });
      verified += result.fileCount;
    }
    console.log(
      `OEM surface-config sets verified: ${verified} files across release-enabled bindings`
      + `${staged ? ` (${staged} staged binding(s) skipped)` : ''}.`,
    );
    return;
  }
  const result = materializeOemSurfaceConfigs({
    rootDir: options.root,
    oemDomain: options.oemDomain,
    check: options.check,
  });
  if (result.skipped) {
    console.log('OEM surface-config standard: skipped (etc/oem/oem.catalog.json is absent).');
    return;
  }
  console.log(
    `OEM surface configs ${options.check ? 'verified' : 'materialized'} for ${result.domain} `
    + `(${result.key}): ${result.fileCount} files -> ${result.directory}.`,
  );
}

const entryPath = fileURLToPath(import.meta.url);
if (path.resolve(process.argv[1] ?? '') === entryPath) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
