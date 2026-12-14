#!/usr/bin/env node

/**
 * Brand domain family registry (OEM_DEPLOYMENT_SPEC.md §2.1).
 *
 * One repository declares the registrable base domains it serves, ordered with
 * its own brand first, in `etc/brand-domains.json`. Every derived surface —
 * `cloudApiBaseUrl`, the topology `cloudPublicHosts` families, CORS and
 * certificate registration — orders those bases the same way, so the shipped
 * default endpoint is the application's own brand instead of whichever base the
 * framework registry happened to list first.
 *
 * The registry reorders and selects; it does not invent domains. A brand-new
 * registrable base is a framework change (APP_RUNTIME_TOPOLOGY_NAMING.md §9.3
 * and `tools/webserver/host-registry.mjs`), because the nginx/certificate
 * registry must know it.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_PRODUCT_BASE_DOMAINS,
  baseDomainFromHost,
  environmentSuffix,
} from './webserver/host-registry.mjs';

export const BRAND_DOMAINS_RELATIVE_PATH = 'etc/brand-domains.json';
export const BRAND_DOMAINS_KIND = 'sdkwork.brand-domains';
export const BRAND_DOMAINS_SCHEMA_VERSION = 1;
export const BRAND_DOMAIN_LIFECYCLES = ['development', 'test', 'staging', 'demo', 'production'];

const BASE_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u;
const ALLOWED_KEYS = new Set(['schemaVersion', 'kind', 'primary', 'bases', 'customerManaged', 'environments']);

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

/**
 * Read the repository's brand domain registry.
 * @param rootDir - repository root
 * @returns the parsed registry, or null when the repository declares none
 */
export function loadBrandDomains(rootDir = process.cwd()) {
  const filePath = path.join(path.resolve(rootDir), ...BRAND_DOMAINS_RELATIVE_PATH.split('/'));
  if (!existsSync(filePath)) {
    return null;
  }
  return readJson(filePath);
}

function baseDomainOfDeclaration(value) {
  const raw = String(value ?? '').trim();
  if (raw === '') return null;
  try {
    const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
    const base = baseDomainFromHost(url.hostname);
    return base || null;
  } catch {
    return null;
  }
}

/**
 * Registrable base domains the deployment owns outside the framework registry —
 * the customer-managed / OEM domain family (`OEM_DEPLOYMENT_SPEC.md` §2.1,
 * `CORS_SPEC.md` §5.2).
 *
 * The authority is operator data, never a source constant: the deployment index
 * `etc/sdkwork.deployment.config.json` declares the installation's public hosts,
 * and a binding whose `brand.domainClass` is `customer-managed` declares its own
 * registrable base domain. Those bases are trusted as derived surfaces (CORS
 * origin family, browser runtime env, certificates) without being added to
 * `etc/brand-domains.json` or the framework registry.
 *
 * @param rootDir - repository root
 * @returns sorted base domains outside `DEFAULT_PRODUCT_BASE_DOMAINS`
 */
export function customerManagedBaseDomains(rootDir = process.cwd()) {
  const root = path.resolve(rootDir);
  const bases = new Set();
  const registered = new Set(DEFAULT_PRODUCT_BASE_DOMAINS.map((base) => base.toLowerCase()));
  const add = (value) => {
    const base = baseDomainOfDeclaration(value);
    if (base && !registered.has(base)) bases.add(base);
  };

  const deploymentPath = path.join(root, 'etc', 'sdkwork.deployment.config.json');
  if (existsSync(deploymentPath)) {
    try {
      const deployment = readJson(deploymentPath);
      for (const entry of Object.values(deployment?.environments ?? {})) {
        for (const host of entry?.publicHosts ?? []) add(host);
        for (const url of String(entry?.cloudApiBaseUrl ?? '').split(';')) add(url);
      }
    } catch {
      // An invalid deployment index is reported by its own gate; the derivation
      // simply contributes nothing here.
    }
  }

  const oemDir = path.join(root, 'etc', 'oem');
  if (existsSync(oemDir)) {
    const catalogPath = path.join(oemDir, 'oem.catalog.json');
    if (existsSync(catalogPath)) {
      try {
        const catalog = readJson(catalogPath);
        for (const entry of Object.values(catalog?.oems ?? {})) {
          const bindingPath = path.join(oemDir, String(entry?.binding ?? ''));
          if (!existsSync(bindingPath)) continue;
          const binding = readJson(bindingPath);
          if (String(binding?.brand?.domainClass ?? 'family').trim() !== 'customer-managed') continue;
          add(binding?.brand?.primaryDomain);
        }
      } catch {
        // A malformed catalog/binding fails its own gate.
      }
    }
  }
  // A repository may also declare customer-managed bases locally, so an OEM
  // domain never needs a framework registry edit (`OEM_DEPLOYMENT_SPEC.md` §2.5).
  const brandPath = path.join(root, ...BRAND_DOMAINS_RELATIVE_PATH.split('/'));
  if (existsSync(brandPath)) {
    try {
      const registry = readJson(brandPath);
      for (const base of registry?.customerManaged ?? []) add(base);
    } catch {
      // An invalid registry is reported by check-brand-domains.
    }
  }
  return [...bases].sort();
}

function assertBaseDomain(base, registeredBases, label) {
  if (typeof base !== 'string' || base.trim() === '') {
    throw new Error(`${label} must be a non-empty registrable base domain`);
  }
  const normalized = base.trim().toLowerCase();
  if (normalized !== base.trim()) {
    throw new Error(`${label} must be lowercase: ${base}`);
  }
  if (!BASE_DOMAIN_PATTERN.test(normalized)) {
    throw new Error(`${label} is not a DNS base domain: ${base}`);
  }
  if (baseDomainFromHost(normalized) !== normalized) {
    throw new Error(`${label} must be exactly two labels (<name>.<tld>): ${base}`);
  }
  if (!registeredBases.includes(normalized)) {
    throw new Error(
      `${label} ${normalized} is not a registered framework base domain. A new registrable base `
      + 'requires the framework registry (tools/webserver/host-registry.mjs and '
      + 'APP_RUNTIME_TOPOLOGY_NAMING.md §9.3) because the nginx/certificate registry resolves it.',
    );
  }
  return normalized;
}

/**
 * Validate a registry against the framework's registered base domains.
 * @param registry - parsed `etc/brand-domains.json`
 * @param options - registered base domains and a label prefix for messages
 * @returns the normalized registry
 */
export function validateBrandDomains(registry, {
  registeredBases = DEFAULT_PRODUCT_BASE_DOMAINS,
  label = BRAND_DOMAINS_RELATIVE_PATH,
} = {}) {
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    throw new Error(`${label} must be a JSON object`);
  }
  const unknown = Object.keys(registry).filter((key) => !ALLOWED_KEYS.has(key));
  if (unknown.length > 0) {
    throw new Error(`${label} has unsupported key(s) ${unknown.join(', ')}`);
  }
  if (registry.schemaVersion !== BRAND_DOMAINS_SCHEMA_VERSION) {
    throw new Error(`${label} schemaVersion must be ${BRAND_DOMAINS_SCHEMA_VERSION}`);
  }
  if (registry.kind !== BRAND_DOMAINS_KIND) {
    throw new Error(`${label} kind must be ${BRAND_DOMAINS_KIND}`);
  }
  if (!Array.isArray(registry.bases) || registry.bases.length === 0) {
    throw new Error(`${label} must declare at least one base domain`);
  }
  const bases = registry.bases.map((base, index) => assertBaseDomain(base, registeredBases, `${label} bases[${index}]`));
  if (new Set(bases).size !== bases.length) {
    throw new Error(`${label} repeats a base domain`);
  }
  const customerManaged = [];
  if (registry.customerManaged !== undefined) {
    if (!Array.isArray(registry.customerManaged)) {
      throw new Error(`${label} customerManaged must be an array of registrable base domains`);
    }
    for (const [index, base] of registry.customerManaged.entries()) {
      const normalized = assertCustomerManagedDomain(base, registeredBases, `${label} customerManaged[${index}]`);
      if (bases.includes(normalized)) {
        throw new Error(`${label} customerManaged[${index}] ${normalized} is already a registered family base`);
      }
      if (customerManaged.includes(normalized)) {
        throw new Error(`${label} repeats the customer-managed base domain ${normalized}`);
      }
      customerManaged.push(normalized);
    }
  }
  const primary = assertBaseDomain(registry.primary, registeredBases, `${label} primary`);
  if (!bases.includes(primary)) {
    throw new Error(`${label} primary ${primary} is not listed in bases`);
  }

  const environments = {};
  const declared = registry.environments;
  if (declared !== undefined) {
    if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
      throw new Error(`${label} environments must be an object keyed by lifecycle`);
    }
    for (const [environment, entry] of Object.entries(declared)) {
      if (!BRAND_DOMAIN_LIFECYCLES.includes(environment)) {
        throw new Error(`${label} environments names an unsupported lifecycle ${environment}`);
      }
      const keys = Object.keys(entry ?? {});
      const unsupported = keys.filter((key) => key !== 'primary');
      if (unsupported.length > 0) {
        throw new Error(`${label} environments.${environment} has unsupported key(s) ${unsupported.join(', ')}`);
      }
      const entryPrimary = assertBaseDomain(
        entry?.primary,
        registeredBases,
        `${label} environments.${environment}.primary`,
      );
      if (!bases.includes(entryPrimary)) {
        throw new Error(`${label} environments.${environment}.primary ${entryPrimary} is not listed in bases`);
      }
      environments[environment] = { primary: entryPrimary };
    }
  }

  return {
    schemaVersion: BRAND_DOMAINS_SCHEMA_VERSION,
    kind: BRAND_DOMAINS_KIND,
    primary,
    bases,
    customerManaged,
    environments,
  };
}

/**
 * Validate one customer-managed base: a registrable two-label domain the
 * deployment serves for an OEM customer, never a framework-registered base
 * (`OEM_DEPLOYMENT_SPEC.md` §2.5).
 */
function assertCustomerManagedDomain(base, registeredBases, label) {
  if (typeof base !== 'string' || base.trim() === '') {
    throw new Error(`${label} must be a non-empty registrable base domain`);
  }
  const normalized = base.trim().toLowerCase();
  if (normalized !== base.trim()) {
    throw new Error(`${label} must be lowercase: ${base}`);
  }
  if (!BASE_DOMAIN_PATTERN.test(normalized) || baseDomainFromHost(normalized) !== normalized) {
    throw new Error(`${label} must be exactly two DNS labels (<name>.<tld>): ${base}`);
  }
  if (registeredBases.includes(normalized)) {
    throw new Error(
      `${label} ${normalized} is a framework-registered base domain; declare it in bases, not customerManaged`,
    );
  }
  return normalized;
}

/**
 * Bases in the order one lifecycle resolves them: that lifecycle's primary
 * first, then the declared order.
 * @param registry - normalized registry
 * @param environment - lifecycle name
 * @returns ordered base domains
 */
export function orderedBasesForEnvironment(registry, environment) {
  const primary = registry?.environments?.[environment]?.primary ?? registry?.primary;
  if (!primary) {
    throw new Error('brand domain registry has no primary base domain');
  }
  return [primary, ...registry.bases.filter((base) => base !== primary)];
}

/** Primary base domain of one lifecycle. */
export function primaryBaseDomainForEnvironment(registry, environment) {
  return orderedBasesForEnvironment(registry, environment)[0];
}

/**
 * The `api` gateway origin family of one lifecycle, own brand first.
 * @param registry - normalized registry
 * @param environment - lifecycle name
 * @returns ordered HTTPS origins
 */
export function cloudApiOriginsForEnvironment(registry, environment) {
  const suffix = environmentSuffix(environment);
  return orderedBasesForEnvironment(registry, environment)
    .map((base) => `https://api${suffix}.${base}`);
}
