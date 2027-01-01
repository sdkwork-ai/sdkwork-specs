#!/usr/bin/env node

/**
 * Validate OEM deployment bindings as a set and prove the selected resolved
 * profile matrix belongs to the selected binding.
 *
 * Authority: `OEM_DEPLOYMENT_SPEC.md` §9.
 *
 * Usage:
 *   node <sdkwork-specs>/tools/check-oem-binding-standard.mjs --root <repository>
 *   node <sdkwork-specs>/tools/check-oem-binding-standard.mjs --root <repository> --oem-domain <domain>
 *   node <sdkwork-specs>/tools/check-oem-binding-standard.mjs --root <repository> --json
 *   node <sdkwork-specs>/tools/check-oem-binding-standard.mjs --root <repository> \
 *     --oem-domain <domain> --release-context
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  OEM_BINDING_DIGEST_ENV,
  OEM_ENVIRONMENTS,
  assertOemResolvedProfile,
  loadOemCatalog,
  readMaterialization,
  resolveSelectedOem,
  validateOemCatalogSet,
} from './oem-binding.mjs';
import { deriveNativeAppId } from './oem-native-identity.mjs';
import { BRAND_DOMAINS_RELATIVE_PATH, loadBrandDomains, validateBrandDomains } from './brand-domains.mjs';
import { baseDomainFromHost } from './webserver/host-registry.mjs';
import { surfaceApplicationTokenEnvName } from './app-access-token.mjs';
import {
  PUBLIC_APP_ACCESS_TOKEN_KEY,
  decodeApplicationAccessToken,
} from './app-access-token.mjs';
import { verifyOemSurfaceConfigSetIntegrity } from './oem-surface-config.mjs';

const PROFILE_PATTERN = /^(?:standalone|cloud)\.(?:development|test|staging|demo|production)$/u;

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    domain: '',
    json: false,
    all: false,
    requireMaterialized: false,
    releaseContext: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') continue;
    if (token === '--json') {
      options.json = true;
      continue;
    }
    if (token === '--all') {
      options.all = true;
      continue;
    }
    if (token === '--require-materialized') {
      options.requireMaterialized = true;
      continue;
    }
    if (token === '--release-context') {
      options.releaseContext = true;
      continue;
    }
    if (token === '--root' || token === '--oem-domain') {
      const value = String(argv[index + 1] ?? '').trim();
      if (!value) {
        throw new Error(`${token} requires a value.`);
      }
      options[token === '--oem-domain' ? 'domain' : 'root'] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported OEM binding check option: ${token}`);
  }
  options.root = path.resolve(options.root);
  return options;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function tokenAnchorVariables(surface, binding) {
  const surfaceId = String(surface?.id ?? '').trim();
  const anchor = String(binding.surfaces?.[surfaceId]?.deployApplicationId ?? '').trim();
  return { surfaceId, anchor };
}

function bindingAnchorSet(binding) {
  return new Set([
    binding.repository?.deployApplicationId,
    ...Object.values(binding.surfaces ?? {}).map((surface) => surface.deployApplicationId),
  ].map((value) => String(value ?? '').trim()).filter(Boolean));
}

function allBindingAnchors(bindings) {
  const map = new Map();
  for (const [key, binding] of bindings) {
    for (const anchor of bindingAnchorSet(binding)) {
      if (!map.has(anchor)) {
        map.set(anchor, key);
      }
    }
  }
  return map;
}

/**
 * Every declared binding stays inside the repository's brand domain family
 * (OEM_DEPLOYMENT_SPEC.md §2.1): the family lists the registrable bases this
 * repository serves, so a binding that names another base is not deployable.
 */
function brandDomainFailures(root, catalog, bindings, failures) {
  const registry = loadBrandDomains(root);
  if (!registry) return;
  let normalized;
  try {
    normalized = validateBrandDomains(registry);
  } catch (error) {
    failures.push({
      scope: 'brand-domains',
      file: BRAND_DOMAINS_RELATIVE_PATH,
      reason: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  const bases = new Set(normalized.bases);
  for (const [key, binding] of bindings) {
    const primaryDomain = String(binding?.brand?.primaryDomain ?? '').trim();
    const domainClass = String(binding?.brand?.domainClass ?? 'family').trim() || 'family';
    if (domainClass === 'customer-managed') {
      // A customer-managed OEM domain is a declared host alias, not a family
      // member (`OEM_DEPLOYMENT_SPEC.md` §2.1, §2.3): it must stay out of the
      // family registry, and the default binding may lead with it.
      if (primaryDomain && bases.has(primaryDomain)) {
        failures.push({
          scope: 'brand-domains',
          binding: key,
          reason: `customer-managed brand.primaryDomain ${primaryDomain} must not be listed `
            + `in ${BRAND_DOMAINS_RELATIVE_PATH}`,
        });
      }
      if (primaryDomain && normalized.customerManaged.length > 0
        && !normalized.customerManaged.includes(primaryDomain)) {
        failures.push({
          scope: 'brand-domains',
          binding: key,
          reason: `customer-managed brand.primaryDomain ${primaryDomain} is not declared in `
            + `${BRAND_DOMAINS_RELATIVE_PATH} customerManaged`,
        });
      }
      continue;
    }
    if (primaryDomain && !bases.has(primaryDomain)) {
      failures.push({
        scope: 'brand-domains',
        binding: key,
        reason: `brand.primaryDomain ${primaryDomain} is outside ${BRAND_DOMAINS_RELATIVE_PATH}`,
      });
    }
    if (key === catalog.default && primaryDomain && primaryDomain !== normalized.primary) {
      failures.push({
        scope: 'brand-domains',
        binding: key,
        reason: `the default binding declares ${primaryDomain}, but ${BRAND_DOMAINS_RELATIVE_PATH} `
          + `declares ${normalized.primary}`,
      });
    }
    for (const [environment, entry] of Object.entries(binding?.environments ?? {})) {
      const origin = String(entry?.apiBaseUrl ?? '').trim();
      if (!origin) continue;
      let base = null;
      try {
        base = baseDomainFromHost(new URL(origin).hostname);
      } catch {
        base = null;
      }
      if (!base || !bases.has(base)) {
        failures.push({
          scope: 'brand-domains',
          binding: key,
          reason: `environments.${environment}.apiBaseUrl ${origin} is outside ${BRAND_DOMAINS_RELATIVE_PATH}`,
        });
      }
    }
  }
}

function surfaceProfilePath(rootDir, surface, profileId) {
  const appRoot = path.resolve(rootDir, String(surface.root ?? ''));
  if (surface.format === 'vite' || surface.format === 'dotenv-root') {
    return path.join(appRoot, `.env.${profileId}`);
  }
  if (surface.format === 'flutter') {
    return path.join(appRoot, 'env', `sdkwork.${profileId}.json`);
  }
  if (surface.format === 'mini-program') {
    return path.join(appRoot, 'config', 'mini-program', `runtime-env.${profileId}.json`);
  }
  if (surface.format === 'harmony-native') {
    return path.join(appRoot, 'config', 'app', `runtime-env.${profileId}.json`);
  }
  return '';
}

function readSurfaceToken(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return '';
  }
  if (filePath.endsWith('.json')) {
    const values = readJson(filePath);
    return String(values[PUBLIC_APP_ACCESS_TOKEN_KEY] ?? '').trim();
  }
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const separator = line.indexOf('=');
    if (separator > 0 && line.slice(0, separator).trim() === PUBLIC_APP_ACCESS_TOKEN_KEY) {
      return line.slice(separator + 1).trim();
    }
  }
  return '';
}

function readResolvedValues(rootDir, deployment, profileId) {  const relative = String(deployment.profiles?.[profileId]?.config ?? '').trim();
  if (!relative) {
    return null;
  }
  const filePath = path.resolve(rootDir, 'etc', relative);
  if (!existsSync(filePath)) {
    return null;
  }
  const values = {};
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const separator = line.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    let value = line.slice(separator + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        // Keep the raw value.
      }
    }
    values[line.slice(0, separator).trim()] = value;
  }
  return { filePath, values };
}

function readRecordedOemDomain(rootDir) {
  const deploymentPath = path.join(rootDir, 'etc', 'sdkwork.deployment.config.json');
  if (!existsSync(deploymentPath)) {
    return '';
  }
  let deployment;
  try {
    deployment = readJson(deploymentPath);
  } catch {
    return '';
  }
  for (const profile of Object.values(deployment.profiles ?? {})) {
    const relative = String(profile?.config ?? '').trim();
    if (!relative) continue;
    const filePath = path.resolve(rootDir, 'etc', relative);
    if (!existsSync(filePath)) continue;
    for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/u)) {
      const line = rawLine.trim();
      if (line.startsWith('SDKWORK_OEM_DOMAIN=')) {
        const value = line.slice('SDKWORK_OEM_DOMAIN='.length).trim().replace(/^["']|["']$/gu, '');
        if (value) return value;
      }
    }
  }
  return '';
}

export function checkOemBindingStandard({
  rootDir = process.cwd(),
  domain = '',
  env = process.env,
  all = false,
  requireMaterialized = false,
  releaseContext = false,
} = {}) {
  const root = path.resolve(rootDir);
  const catalog = loadOemCatalog(root);
  const failures = [];
  const checkedProfiles = [];
  if (!catalog) {
    return {
      root,
      skipped: true,
      reason: 'etc/oem/oem.catalog.json is absent; the repository uses the legacy single binding',
      selectedOem: null,
      bindings: [],
      profiles: [],
      releaseReadiness: [],
      failures,
    };
  }
  // A read-only check without an explicit domain may use the domain recorded in
  // the resolved topology profile, so switching the active OEM carrier does not
  // make the multi-OEM gate demand the catalog default's profile. Release
  // packaging passes the domain explicitly via --oem-domain.
  const selectionDomain = String(domain ?? '').trim()
    || String(env?.SDKWORK_OEM_DOMAIN ?? '').trim()
    || readRecordedOemDomain(root);

  let set;
  try {
    set = validateOemCatalogSet(root);
  } catch (error) {
    failures.push({ scope: 'catalog', reason: error instanceof Error ? error.message : String(error) });
    return {
      root,
      skipped: false,
      selectedOem: null,
      bindings: [],
      profiles: [],
      releaseReadiness: [],
      failures,
    };
  }

  let selected;
  try {
    selected = resolveSelectedOem({
      rootDir: root,
      domain: selectionDomain,
      env: { SDKWORK_OEM_DOMAIN: '' },
    });
  } catch (error) {
    failures.push({ scope: 'selection', reason: error instanceof Error ? error.message : String(error) });
    return {
      root,
      skipped: false,
      selectedOem: null,
      bindings: [...set.bindings.keys()],
      profiles: [],
      releaseReadiness: [],
      failures,
    };
  }
  const selectedAnchors = bindingAnchorSet(selected.binding);
  const foreignAnchors = allBindingAnchors(set.bindings);
  brandDomainFailures(root, catalog, set.bindings, failures);

  const deploymentPath = path.join(root, 'etc', 'sdkwork.deployment.config.json');
  if (!existsSync(deploymentPath)) {
    failures.push({ scope: 'profile', reason: 'etc/sdkwork.deployment.config.json is missing' });
    return {
      root,
      skipped: false,
      selectedOem: selected.key,
      bindings: [...set.bindings.keys()],
      profiles: [],
      releaseReadiness: [],
      failures,
    };
  }
  const deployment = readJson(deploymentPath);
  const profiles = Object.keys(deployment.profiles ?? {}).filter((profileId) => PROFILE_PATTERN.test(profileId));
  if (profiles.length === 0) {
    failures.push({ scope: 'profile', reason: 'no <deployment-profile>.<environment> profiles are declared' });
  }

  const materialization = readMaterialization(root);
  const tokenSurfaces = (materialization?.surfaces ?? []).filter(
    (surface) => surface?.accessToken && typeof surface.accessToken === 'object' && !Array.isArray(surface.accessToken),
  );

  if (releaseContext) {
    // Server/container release artifacts derive their immutable runtime env
    // directly from the binding. The tracked resolved profiles stay assigned
    // to whichever OEM is active for local development and are intentionally
    // not rewritten merely to package another OEM. The domain-named surface
    // manifest is the release input that must match this selection.
    try {
      verifyOemSurfaceConfigSetIntegrity({
        rootDir: root,
        domain: selected.binding.brand.primaryDomain,
      });
    } catch (error) {
      failures.push({
        scope: 'release',
        oem: selected.key,
        reason: `domain-named OEM surface-config set is not valid for release context: `
          + `${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  for (const profileId of (releaseContext ? [] : profiles)) {
    try {
      assertOemResolvedProfile({
        rootDir: root,
        profileId,
        domain: selected.binding.brand.primaryDomain,
        env: {},
        deploymentConfigPath: 'etc/sdkwork.deployment.config.json',
      });
    } catch (error) {
      failures.push({
        scope: 'profile',
        profileId,
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    const resolved = readResolvedValues(root, deployment, profileId);
    if (!resolved) {
      failures.push({ scope: 'profile', profileId, reason: 'resolved profile file is missing' });
      continue;
    }
    const { values } = resolved;
    checkedProfiles.push(profileId);
    if (values[OEM_BINDING_DIGEST_ENV] !== selected.digest) {
      failures.push({
        scope: 'profile',
        profileId,
        reason: `${OEM_BINDING_DIGEST_ENV}=${values[OEM_BINDING_DIGEST_ENV] || '<empty>'} does not match `
          + `the ${selected.key} binding digest ${selected.digest}`,
      });
    }
    const [deploymentProfile, environment] = profileId.split('.');
    const envBinding = selected.binding.environments?.[environment] ?? {};
    const expectedApiBaseUrl = deploymentProfile === 'cloud'
      ? String(envBinding.apiBaseUrl ?? '').trim()
      : '/';
    const profileFacts = [
      ['SDKWORK_OEM_BRAND_NAME', selected.binding.brand.displayName],
      ['SDKWORK_OEM_VENDOR_NAME', selected.binding.brand.vendorName],
      ['SDKWORK_OEM_PRIMARY_DOMAIN', selected.binding.brand.primaryDomain],
      ['SDKWORK_OEM_NATIVE_APP_ID', deriveNativeAppId(selected.binding.brand.primaryDomain)],
      ['SDKWORK_OEM_CLUSTER_ID', selected.binding.cluster.id],
      ['SDKWORK_OEM_DATABASE_PROFILE_REF', selected.binding.cluster.databaseProfileRef],
      ['SDKWORK_OEM_API_BASE_URL', expectedApiBaseUrl],
      ['SDKWORK_OEM_DEPLOY_BASE_URL', envBinding.deployBaseUrl],
      ['SDKWORK_OEM_IAM_BASE_URL', envBinding.iamBaseUrl],
      ['SDKWORK_OEM_TENANT_ID', envBinding.tenantId],
      ['SDKWORK_OEM_ORGANIZATION_ID', envBinding.organizationId],
    ];
    for (const [key, expected] of profileFacts) {
      if (String(values[key] ?? '').trim() !== String(expected ?? '').trim()) {
        failures.push({
          scope: 'profile',
          profileId,
          reason: `${key}=${values[key] ?? '<empty>'} does not match the ${selected.key} binding `
            + `(${expected ?? '<empty>'})`,
        });
      }
    }
    if (selected.binding.repository?.deployApplicationId
      && values.SDKWORK_DEPLOY_APPLICATION_ID !== selected.binding.repository.deployApplicationId) {
      failures.push({
        scope: 'profile',
        profileId,
        reason: `SDKWORK_DEPLOY_APPLICATION_ID=${values.SDKWORK_DEPLOY_APPLICATION_ID || '<empty>'} `
          + `does not match the ${selected.key} repository anchor`,
      });
    }
    for (const surface of tokenSurfaces) {
      if (Array.isArray(surface.excludeProfiles) && surface.excludeProfiles.includes(profileId)) {
        continue;
      }
      const { surfaceId, anchor } = tokenAnchorVariables(surface, selected.binding);
      if (!anchor) {
        continue;
      }
      const anchorKey = surfaceApplicationTokenEnvName('SDKWORK_DEPLOY_APPLICATION_ID', surfaceId);
      if (values[anchorKey] !== anchor) {
        failures.push({
          scope: 'profile',
          profileId,
          reason: `${anchorKey}=${values[anchorKey] || '<empty>'} does not match the ${selected.key} ${surfaceId} anchor`,
        });
      }
      const token = readSurfaceToken(surfaceProfilePath(root, surface, profileId));
      if (token) {
        try {
          const payload = decodeApplicationAccessToken(token).payload;
          const tokenAnchor = String(payload.app_id ?? '').trim();
          if (tokenAnchor !== anchor) {
            failures.push({
              scope: 'profile',
              profileId,
              reason: `${surfaceId} token app_id=${tokenAnchor || '<empty>'} does not match `
                + `the ${selected.key} anchor ${anchor}`,
            });
          }
        } catch (error) {
          failures.push({
            scope: 'profile',
            profileId,
            reason: `${surfaceId} token is not a valid public application token: `
              + `${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
    }
    // A foreign anchor in the profile is a cross-OEM leak even when the token
    // shape is valid.
    for (const [key, value] of Object.entries(values)) {
      if (!key.startsWith('SDKWORK_DEPLOY_APPLICATION_ID')) {
        continue;
      }
      const owner = foreignAnchors.get(String(value).trim());
      if (owner && owner !== selected.key) {
        failures.push({
          scope: 'profile',
          profileId,
          reason: `${key}=${value} belongs to OEM ${owner}, not ${selected.key}`,
        });
      }
    }
    const declaredOrganization = values.SDKWORK_OEM_ORGANIZATION_ID;
    if (declaredOrganization !== undefined && !/^\d+$/u.test(String(declaredOrganization))) {
      failures.push({ scope: 'profile', profileId, reason: 'SDKWORK_OEM_ORGANIZATION_ID must be decimal' });
    }
  }

  const resolvedOemKeys = new Set();
  for (const profileId of profiles) {
    const resolved = readResolvedValues(root, deployment, profileId);
    const recorded = String(resolved?.values?.SDKWORK_OEM ?? '').trim();
    if (recorded) {
      resolvedOemKeys.add(recorded);
    }
  }
  const readinessKeys = all
    ? [...set.bindings.keys()]
    : [...set.bindings.keys()].filter((key) => key === selected.key);
  const surfaceConfigReady = new Map();
  for (const key of readinessKeys) {
    let ready = false;
    try {
      verifyOemSurfaceConfigSetIntegrity({
        rootDir: root,
        domain: set.bindings.get(key).brand.primaryDomain,
      });
      ready = true;
    } catch {
      ready = false;
    }
    surfaceConfigReady.set(key, ready);
  }
  const releaseReadiness = readinessKeys.map((key) => ({
    key,
    enabled: set.bindings.get(key)?.release?.enabled !== false,
    materialized: resolvedOemKeys.has(key) || surfaceConfigReady.get(key) === true,
  }));
  if (requireMaterialized) {
    for (const [key, binding] of set.bindings) {
      if (binding.release?.enabled === false) {
        continue;
      }
      let surfaceConfigPresent = surfaceConfigReady.has(key)
        ? surfaceConfigReady.get(key) === true
        : false;
      if (!surfaceConfigReady.has(key)) {
        try {
          verifyOemSurfaceConfigSetIntegrity({
            rootDir: root,
            domain: set.bindings.get(key).brand.primaryDomain,
          });
          surfaceConfigPresent = true;
        } catch {
          surfaceConfigPresent = false;
        }
      }
      if (!resolvedOemKeys.has(key) && !surfaceConfigPresent) {
        failures.push({
          scope: 'release',
          oem: key,
          reason: 'release-enabled binding has neither a materialized resolved profile nor a complete '
            + 'domain-named OEM surface-config set; materialize the binding build context before the release gate',
        });
      }
    }
  }

  for (const [key, binding] of set.bindings) {
    if (binding.release?.enabled === false && key === selected.key) {
      failures.push({ scope: 'binding', oem: key, reason: 'the selected OEM is marked release.enabled=false' });
    }
    for (const environment of OEM_ENVIRONMENTS) {
      if (!binding.environments?.[environment]) {
        failures.push({ scope: 'binding', oem: key, reason: `missing environment ${environment}` });
      }
    }
  }

  return {
    root,
    skipped: false,
    selectedOem: selected.key,
    bindings: [...set.bindings.keys()],
    profiles: checkedProfiles,
    releaseReadiness,
    failures,
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = checkOemBindingStandard({
    rootDir: options.root,
    domain: options.domain,
    all: options.all,
    requireMaterialized: options.requireMaterialized,
    releaseContext: options.releaseContext,
  });
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.skipped) {
    console.log(`OEM binding standard: skipped (${result.reason}).`);
  } else if (result.failures.length === 0) {
    console.log(
      `OEM binding standard ok: ${result.bindings.length} binding(s), selected ${result.selectedOem}, `
      + `${result.profiles.length} resolved profile(s) verified.`,
    );
    for (const entry of result.releaseReadiness ?? []) {
      console.log(
        `  - ${entry.key}: ${entry.enabled ? 'release-enabled' : 'staged'}, `
        + `${entry.materialized ? 'materialized' : 'not materialized'}`,
      );
    }
  } else {
    for (const failure of result.failures) {
      const subject = [failure.oem, failure.profileId].filter(Boolean).join(' ');
      console.error(`OEM binding failure${subject ? ` (${subject})` : ''}: ${failure.reason}`);
    }
  }
  process.exitCode = result.failures.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
