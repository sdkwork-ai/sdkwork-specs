#!/usr/bin/env node

/**
 * Browser runtime-env standard checker (BROWSER_RUNTIME_ENV_SPEC.md).
 *
 * Verifies for one application repository:
 *  1. The workspace `@sdkwork/sdk-common` carries the framework fixes: the
 *     `SDKWORK_RUNTIME_ENV` browser bridge in `readRuntimeEnv` and the
 *     relative-base same-origin passthrough in `resolveBaseUrl`.
 *  2. Browser surfaces (`apps/<app>/vite.config.ts`) import the canonical
 *     runtime env tooling from `sdkwork-specs/tools/` directly or through a
 *     repository contract library that re-exports it: the dev-document
 *     builders (`browser-runtime-env.mjs`) or the shared Vite integration
 *     factory (`browser-runtime-env-vite.mjs`, APP_RUNTIME_ENV_SPEC.md §6).
 *  3. No browser app carries a checked-in `public/runtime-env.json` (deploy
 *     artifacts are materialized per build and would poison the dev server).
 *
 * Usage: node tools/check-browser-runtime-env-standard.mjs --root <repo>
 * Exit 0 on compliance, 1 with one line per violation.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  cloudApiOriginsForEnvironment,
  loadBrandDomains,
  orderedBasesForEnvironment,
  validateBrandDomains,
} from './brand-domains.mjs';
import { DEFAULT_PRODUCT_BASE_DOMAINS, baseDomainFromHost, environmentSuffix } from './webserver/host-registry.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Profile ids a browser carrier file may target (ENVIRONMENT_SPEC.md §5.1). */
const PROFILES = ['standalone', 'cloud'].flatMap((deploymentProfile) =>
  ['development', 'test', 'staging', 'demo', 'production'].map((environment) => `${deploymentProfile}.${environment}`));

/** Carrier keys that name the cloud API edge of one tier. */
const CARRIER_API_KEYS = [
  'appApiBaseUrl',
  'backendApiBaseUrl',
  'driveAppApiBaseUrl',
  'appbaseAppApiBaseUrl',
  'deployAppApiBaseUrl',
  'openApiBaseUrl',
  'sdkBaseUrl',
  'cloudApiBaseUrl',
  'SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL',
];

/** Carrier keys that name the application's public ingress. */
const CARRIER_INGRESS_KEYS = ['applicationPublicHttpUrl', 'SDKWORK_BIRDCODER_APPLICATION_PUBLIC_HTTP_URL'];

function readIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

function listBrowserSurfaceConfigs(repoRoot) {
  const appsDir = path.join(repoRoot, 'apps');
  if (!fs.existsSync(appsDir)) return [];
  return fs.readdirSync(appsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(appsDir, entry.name, 'vite.config.ts'))
    .filter((filePath) => fs.existsSync(filePath));
}

/** Every authored browser runtime document under `apps/`, with its profile id. */
function listCarrierDocuments(repoRoot) {
  const appsDir = path.join(repoRoot, 'apps');
  if (!fs.existsSync(appsDir)) return [];
  const documents = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'lib') continue;
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(filePath);
        continue;
      }
      if (!/^runtime-env\..*\.json$/u.test(entry.name)) continue;
      const profileId = entry.name.replace(/^runtime-env\./u, '').replace(/\.example\.json$/u, '').replace(/\.json$/u, '');
      if (!PROFILES.includes(profileId)) continue;
      documents.push({ filePath, profileId });
    }
  };
  walk(appsDir);
  return documents;
}

/** Split one carrier value into origins, failing on a malformed entry. */
function carrierOrigins(value, label, failures) {
  const entries = String(value).split(';').map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) {
    failures.push(`${label} declares no origin`);
    return [];
  }
  const origins = [];
  for (const entry of entries) {
    try {
      const url = new URL(entry);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('not HTTP(S)');
      if (url.pathname !== '/' || url.search !== '' || url.hash !== '') throw new Error('must be an origin without a path');
      origins.push(url);
    } catch {
      failures.push(`${label} entry ${JSON.stringify(entry)} is not an absolute HTTP(S) origin`);
    }
  }
  return origins;
}

/**
 * Section 4: authored browser runtime documents must name the deployment's own
 * endpoints. A single-origin API edge is the tier's primary brand origin; a
 * candidate list covers exactly the declared brand family. Every host resolves
 * on a registered base domain and carries the lifecycle suffix of its profile.
 */
function checkCarrierEndpoints(repoRoot, failures) {
  const documents = listCarrierDocuments(repoRoot);
  if (documents.length === 0) return 0;
  const registry = loadBrandDomains(repoRoot);
  let family = null;
  if (registry) {
    try {
      family = validateBrandDomains(registry);
    } catch (error) {
      failures.push(`etc/brand-domains.json is invalid: ${error instanceof Error ? error.message : String(error)}`);
      return documents.length;
    }
  }
  const registeredBases = family ? family.bases : DEFAULT_PRODUCT_BASE_DOMAINS;
  for (const { filePath, profileId } of documents) {
    const label = path.relative(repoRoot, filePath).replaceAll('\\', '/');
    let document;
    try {
      document = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
    } catch (error) {
      failures.push(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      failures.push(`${label} must be a JSON object`);
      continue;
    }
    const [deploymentProfile, environment] = profileId.split('.');
    if (document.environment !== undefined && document.environment !== environment) {
      failures.push(`${label} declares environment ${JSON.stringify(document.environment)}, not ${environment}`);
    }
    if (document.deploymentProfile !== undefined && document.deploymentProfile !== deploymentProfile) {
      failures.push(`${label} declares deploymentProfile ${JSON.stringify(document.deploymentProfile)}, not ${deploymentProfile}`);
    }
    const suffix = environmentSuffix(environment);
    const primaryBase = family ? orderedBasesForEnvironment(family, environment)[0] : registeredBases[0];
    const expectedSingle = `https://api${suffix}.${primaryBase}`;
    for (const [key, value] of Object.entries(document)) {
      if (typeof value !== 'string') continue;
      const isApi = CARRIER_API_KEYS.includes(key);
      const isIngress = CARRIER_INGRESS_KEYS.includes(key);
      if (!isApi && !isIngress) continue;
      if (value.trim() === '/') {
        if (deploymentProfile !== 'standalone') {
          failures.push(`${label} ${key} is "/" but a ${deploymentProfile} profile must name a deployment origin`);
        }
        continue;
      }
      const origins = carrierOrigins(value, `${label} ${key}`, failures);
      for (const origin of origins) {
        const base = baseDomainFromHost(origin.hostname);
        const loopback = origin.hostname === '127.0.0.1' || origin.hostname === 'localhost' || origin.hostname === '::1';
        if (loopback) {
          // A standalone deployment is served from the operator's own host, so
          // its loopback sample ingress is legitimate; a cloud profile that is
          // not development must name a deployment domain.
          if (deploymentProfile !== 'standalone' && environment !== 'development') {
            failures.push(`${label} ${key} uses the loopback host ${origin.hostname} outside development`);
          }
          continue;
        }
        if (origin.protocol !== 'https:') {
          failures.push(`${label} ${key} entry ${origin.origin} must use HTTPS`);
        }
        if (!base || !registeredBases.includes(base)) {
          failures.push(`${label} ${key} entry ${origin.origin} uses base domain ${base ?? '<none>'} outside the registered brand family`);
          continue;
        }
        if (!isApi) continue;
        const host = origin.hostname;
        const expectedHost = `api${suffix}.${base}`;
        if (host !== expectedHost) {
          failures.push(`${label} ${key} entry ${origin.origin} must use the ${environment} API host ${expectedHost}`);
        }
      }
      if (isApi && deploymentProfile === 'cloud' && origins.length > 0) {
        const bases = origins.map((origin) => baseDomainFromHost(origin.hostname)).filter(Boolean);
        if (origins.length === 1) {
          const normalized = origins[0].origin;
          if (normalized !== expectedSingle) {
            failures.push(`${label} ${key} is ${normalized}, not the ${environment} primary ${expectedSingle} (etc/brand-domains.json)`);
          }
        } else {
          const expected = new Set(registeredBases);
          const missing = [...expected].filter((base) => !bases.includes(base));
          const foreign = bases.filter((base) => !expected.has(base));
          if (missing.length > 0 || foreign.length > 0) {
            failures.push(`${label} ${key} candidate list does not cover the declared brand family`
              + `${missing.length > 0 ? ` (missing ${missing.join(', ')})` : ''}${foreign.length > 0 ? ` (foreign ${foreign.join(', ')})` : ''}`);
          }
        }
      }
    }
  }
  return documents.length;
}

function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: { root: { type: 'string' } },
  });
  const repoRoot = path.resolve(values.root ?? process.cwd());
  const failures = [];
  const notes = [];

  // 1. Framework fixes present in the resolved @sdkwork/sdk-common.
  const sdkCommonCandidates = [
    path.join(repoRoot, 'node_modules', '@sdkwork', 'sdk-common', 'src', 'utils', 'url.ts'),
    path.join(repoRoot, 'node_modules', '@sdkwork', 'sdk-common', 'src', 'utils', 'url.js'),
  ];
  const sdkCommonSource = sdkCommonCandidates.map(readIfExists).find(Boolean);
  if (!sdkCommonSource) {
    failures.push('@sdkwork/sdk-common is not resolvable from the repository root (expected node_modules/@sdkwork/sdk-common/src/utils/url.{ts,js}).');
  } else {
    if (!sdkCommonSource.includes('SDKWORK_RUNTIME_ENV')) {
      failures.push('@sdkwork/sdk-common readRuntimeEnv does not read the SDKWORK_RUNTIME_ENV browser bridge (BROWSER_RUNTIME_ENV_SPEC.md section 4).');
    }
    if (!sdkCommonSource.includes("'same-origin-relative'")) {
      failures.push("@sdkwork/sdk-common resolveBaseUrl lacks the relative-base 'same-origin-relative' passthrough (BROWSER_RUNTIME_ENV_SPEC.md section 5).");
    }
  }

  // 2. Canonical tool consumption by browser surfaces (directly or through a
  //    repository contract library), OR transport-style adoption through the
  //    canonical client-env materializer (APP_RUNTIME_ENV_SPEC.md §3): a
  //    repository declaring `etc/client-env.materialization.json` surfaces
  //    (vite/flutter/mini-program) materializes its base URLs from the same
  //    canonical matrix and resolves them at runtime through
  //    @sdkwork/sdk-common resolveBaseUrl (ENVIRONMENT_SPEC.md §6.3) —
  //    compliance for those repositories is owned by
  //    `tools/materialize-client-env.mjs --check` and
  //    `tools/check-base-url-resolution.mjs`, not by a dev-document import.
  const configPaths = listBrowserSurfaceConfigs(repoRoot);
  const surfaceSources = configPaths
    .map((filePath) => ({ filePath, content: fs.readFileSync(filePath, 'utf8') }));
  const canonicalToolPattern = /browser-runtime-env(?:-vite)?\.mjs/u;
  const contractLibDir = path.join(repoRoot, 'scripts', 'lib');
  const contractLibSource = fs.existsSync(contractLibDir)
    ? fs.readdirSync(contractLibDir)
      .filter((name) => name.endsWith('.mjs'))
      .map((name) => readIfExists(path.join(contractLibDir, name)))
      .filter((content) => content && canonicalToolPattern.test(content))
    : [];
  const materializationConfig = readIfExists(
    path.join(repoRoot, 'etc', 'client-env.materialization.json'),
  );
  const materializerSurfaces = (() => {
    if (!materializationConfig) return [];
    try {
      const config = JSON.parse(materializationConfig);
      if (config.schemaVersion !== 1 || config.kind !== 'sdkwork.client-env-materialization') {
        return [];
      }
      return (config.surfaces ?? []).filter((surface) => surface?.format && surface.format !== 'none');
    } catch {
      return [];
    }
  })();
  if (contractLibSource.length === 0) {
    const directSurface = surfaceSources.some(({ content }) => canonicalToolPattern.test(content));
    if (!directSurface && materializerSurfaces.length === 0) {
      failures.push('No browser surface or scripts/lib contract library imports the canonical runtime env tooling (sdkwork-specs/tools/browser-runtime-env.mjs or browser-runtime-env-vite.mjs), and no etc/client-env.materialization.json transport surfaces are declared.');
    } else if (directSurface) {
      notes.push('browser surfaces import the canonical runtime env tooling directly.');
    } else {
      notes.push(`transport-style adoption through etc/client-env.materialization.json (${materializerSurfaces.length} surface(s)); dev runtime documents remain the recommended browser shape (BROWSER_RUNTIME_ENV_SPEC.md section 2).`);
    }
  } else {
    notes.push(`contract library re-exports the canonical runtime env tooling (${contractLibSource.length} module(s)).`);
  }
  if (configPaths.length === 0) {
    notes.push('no apps/*/vite.config.ts surfaces found; surface checks skipped.');
  }

  // 3. public/runtime-env.json is a per-build artifact: it must be
  //    git-ignored, and any app that keeps one on disk must shadow it in dev
  //    through a serve-only runtime-env middleware (configureServer).
  const gitignore = readIfExists(path.join(repoRoot, '.gitignore')) ?? '';
  const gitignoreCovers = /public\/runtime-env\.json/u.test(gitignore);
  const appsDir = path.join(repoRoot, 'apps');
  if (fs.existsSync(appsDir)) {
    for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const artifact = path.join(appsDir, entry.name, 'public', 'runtime-env.json');
      if (!fs.existsSync(artifact)) continue;
      if (!gitignoreCovers) {
        failures.push(`${path.relative(repoRoot, artifact)} exists but the repository .gitignore does not cover public/runtime-env.json (BROWSER_RUNTIME_ENV_SPEC.md section 3).`);
        continue;
      }
      const viteConfig = readIfExists(path.join(appsDir, entry.name, 'vite.config.ts')) ?? '';
      // The dev shadow is either an inline configureServer middleware or the
      // shared integration factory (APP_RUNTIME_ENV_SPEC.md §6,
      // tools/browser-runtime-env-vite.mjs).
      const devShadowed = (viteConfig.includes('configureServer') && /runtime-env/iu.test(viteConfig))
        || viteConfig.includes('browser-runtime-env-vite.mjs');
      if (!devShadowed) {
        failures.push(`${path.relative(repoRoot, artifact)} exists but ${entry.name}/vite.config.ts has no serve-only runtime-env middleware; a stale deploy-time document would poison the dev server (BROWSER_RUNTIME_ENV_SPEC.md sections 2-3).`);
      }
    }
  }

  // 4. Authored browser runtime documents name the deployment's own endpoints:
  //    the tier's primary brand origin in a single-value slot, the declared
  //    brand family in a candidate list, and a registered base domain with the
  //    lifecycle suffix of the profile either way.
  const carrierCount = checkCarrierEndpoints(repoRoot, failures);
  if (carrierCount > 0) {
    notes.push(`authored runtime-env carriers checked against the brand family (${carrierCount} document(s)).`);
  }

  for (const note of notes) {
    process.stdout.write(`[browser-runtime-env] ${note}\n`);
  }
  if (failures.length > 0) {
    for (const failure of failures) {
      process.stderr.write(`[browser-runtime-env] FAIL: ${failure}\n`);
    }
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`[browser-runtime-env] standard ok: ${repoRoot}\n`);
}

main();
