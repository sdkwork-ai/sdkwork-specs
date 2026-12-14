#!/usr/bin/env node

/**
 * OEM deployment binding loader and validator.
 *
 * Authority: `OEM_DEPLOYMENT_SPEC.md`.
 *
 * A repository opts into OEM support by committing `etc/oem/oem.catalog.json`
 * and one `etc/oem/<key>/oem.json` per customer. The loader is the only place
 * that resolves a binding key and validates the set; materializers, the
 * registrar, and the gates consume it so a second spelling cannot select a
 * different OEM.
 *
 * @module oem-binding
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {
  resolveApplicationAccessTokenEnvName,
  surfaceApplicationTokenEnvName,
} from './app-access-token.mjs';
import { baseDomainFromHost } from './webserver/host-registry.mjs';

export const OEM_CATALOG_RELATIVE_PATH = 'etc/oem/oem.catalog.json';
export const OEM_CATALOG_KIND = 'sdkwork.oem.catalog';
export const OEM_BINDING_KIND = 'sdkwork.oem.binding';
export const OEM_ENVIRONMENTS = Object.freeze([
  'development',
  'test',
  'staging',
  'demo',
  'production',
]);
export const OEM_KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
export const OEM_BINDING_DIGEST_ENV = 'SDKWORK_OEM_BINDING_SHA256';

export const OEM_LOCALE_PATTERN = /^[a-z]{2}(?:-[A-Z]{2})?$/u;
const SECRET_KEY_PATTERN = /(?:^|[_-])(?:password|passwd|secret|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|database[_-]?url|redis[_-]?url)(?:$|[_-])/iu;
const SECRET_KEY_CAMEL_PATTERN = /(?:password|passwd|secret|privatekey|apikey|accesstoken|authtoken|refreshtoken|databaseurl|redisurl)/iu;
const ALLOWED_SECRET_SHAPED_KEYS = new Set(['appAccessTokenPath', 'tokenPath', 'tokenIssuer']);
const REFERENCE_VALUE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u;
const HOST_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;
const UNSAFE_URL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);
const DOMAIN_PLACEHOLDER_PATTERN = /\{(?:env|envSuffix|slug|app|brand|suffix)\}/u;
const DOMAIN_PLACEHOLDERS = new Set(['env', 'envSuffix', 'slug', 'app', 'brand', 'suffix']);
const ENVIRONMENT_DOMAIN_SUFFIX = Object.freeze({
  development: '-dev',
  test: '-test',
  staging: '-staging',
  demo: '-demo',
  production: '',
});
const LIFECYCLE_API_HOST_PATTERN = /^api(?:-dev|-test|-staging|-demo)?\.(.+)$/u;

export class OemBindingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OemBindingError';
  }
}

function trim(value) {
  return String(value ?? '').trim();
}

/**
 * The lifecycle label suffix used by public API and installation domains:
 * production has no suffix, every other lifecycle has `-<short>`.
 * @param environment - canonical lifecycle environment
 * @returns the suffix, or an empty string for production
 */
export function oemEnvironmentSuffix(environment) {
  const key = trim(environment);
  if (!OEM_ENVIRONMENTS.includes(key)) {
    throw new OemBindingError(`unsupported OEM lifecycle ${JSON.stringify(environment)}.`);
  }
  return ENVIRONMENT_DOMAIN_SUFFIX[key];
}

/**
 * Environment variable that carries one surface's expanded installation domain
 * for the current profile. Deployment tooling and release manifests read this
 * instead of re-parsing the binding.
 * @param surfaceId - declared client surface id
 * @returns the canonical `SDKWORK_OEM_SURFACE_<ID>_PRIMARY_DOMAIN` key
 */
export function oemSurfaceDomainEnvName(surfaceId) {
  const token = trim(surfaceId).toUpperCase().replace(/[^A-Z0-9]+/gu, '_').replace(/^_+|_+$/gu, '');
  if (!token) {
    throw new OemBindingError('oemSurfaceDomainEnvName requires a non-empty surface id.');
  }
  return `SDKWORK_OEM_SURFACE_${token}_PRIMARY_DOMAIN`;
}

/**
 * Environment variable that carries one locale's brand display/vendor name so a
 * white-label build presents the brand in the active locale (i18n).
 * @param base - `SDKWORK_OEM_BRAND_NAME` or `SDKWORK_OEM_VENDOR_NAME`
 * @param locale - a locale tag such as `en-US` or `zh-CN`
 * @returns the canonical `<base>_<LOCALE>` key
 */
export function oemLocalizedNameEnvName(base, locale) {
  const token = trim(locale).toUpperCase().replace(/[^A-Z0-9]+/gu, '_').replace(/^_+|_+$/gu, '');
  if (!token) {
    throw new OemBindingError('oemLocalizedNameEnvName requires a non-empty locale.');
  }
  return `${base}_${token}`;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalize(value[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalOemJson(value) {
  return `${JSON.stringify(canonicalize(value), null, 2)}\n`;
}

export function oemBindingDigest(binding) {
  return createHash('sha256').update(canonicalOemJson(binding), 'utf8').digest('hex');
}

export function oemCatalogPath(rootDir) {
  return path.join(path.resolve(rootDir), OEM_CATALOG_RELATIVE_PATH);
}

/**
 * Read the OEM catalog, or return null when the repository has not opted in.
 * @param rootDir - repository root
 * @returns the parsed catalog, or null
 */
export function loadOemCatalog(rootDir) {
  const catalogPath = oemCatalogPath(rootDir);
  if (!existsSync(catalogPath)) {
    return null;
  }
  let catalog;
  try {
    catalog = readJson(catalogPath);
  } catch (error) {
    throw new OemBindingError(`OEM catalog is not valid JSON: ${catalogPath}: ${error.message}`);
  }
  validateOemCatalog(catalog, catalogPath);
  return catalog;
}

export function validateOemCatalog(catalog, catalogPath = OEM_CATALOG_RELATIVE_PATH) {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    throw new OemBindingError(`${catalogPath} must be a JSON object.`);
  }
  if (catalog.schemaVersion !== 1 || catalog.kind !== OEM_CATALOG_KIND) {
    throw new OemBindingError(`${catalogPath} must declare schemaVersion=1 and kind=${OEM_CATALOG_KIND}.`);
  }
  if (!catalog.oems || typeof catalog.oems !== 'object' || Array.isArray(catalog.oems)) {
    throw new OemBindingError(`${catalogPath} must declare an oems object.`);
  }
  const keys = Object.keys(catalog.oems);
  if (keys.length === 0) {
    throw new OemBindingError(`${catalogPath} declares no OEM binding.`);
  }
  for (const key of keys) {
    if (!OEM_KEY_PATTERN.test(key)) {
      throw new OemBindingError(`${catalogPath} declares malformed OEM key ${key}; use lowercase kebab-case.`);
    }
    const entry = catalog.oems[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new OemBindingError(`${catalogPath} entry ${key} must be an object.`);
    }
    const binding = trim(entry.binding);
    if (!binding) {
      throw new OemBindingError(`${catalogPath} entry ${key} must declare a binding path.`);
    }
    if (entry.label !== undefined && (typeof entry.label !== 'string' || !trim(entry.label))) {
      throw new OemBindingError(`${catalogPath} entry ${key} label must be a non-empty string when declared.`);
    }
    if (path.isAbsolute(binding) || binding.split(/[\\/]/u).includes('..')) {
      throw new OemBindingError(`${catalogPath} entry ${key} binding ${binding} must stay below etc/oem/.`);
    }
    if (!binding.endsWith('.json')) {
      throw new OemBindingError(`${catalogPath} entry ${key} binding ${binding} must be a .json file.`);
    }
  }
  const defaultKey = trim(catalog.default);
  if (!defaultKey) {
    throw new OemBindingError(`${catalogPath} must declare a default OEM key.`);
  }
  if (!Object.hasOwn(catalog.oems, defaultKey)) {
    throw new OemBindingError(`${catalogPath} default ${defaultKey} is not declared in oems.`);
  }
  return catalog;
}

export function oemBindingPath(rootDir, catalogEntry) {
  return path.join(path.resolve(rootDir), 'etc', 'oem', trim(catalogEntry.binding));
}

export function loadOemBinding(rootDir, key, { catalog } = {}) {
  const loadedCatalog = catalog ?? loadOemCatalog(rootDir);
  if (!loadedCatalog) {
    throw new OemBindingError(
      `OEM binding ${key} was requested, but ${OEM_CATALOG_RELATIVE_PATH} is missing; `
      + 'the repository has not opted into OEM deployment bindings.',
    );
  }
  const entry = loadedCatalog.oems[key];
  if (!entry) {
    throw new OemBindingError(
      `OEM key ${key} is not declared in ${OEM_CATALOG_RELATIVE_PATH}; declared keys: `
      + `${Object.keys(loadedCatalog.oems).join(', ')}.`,
    );
  }
  const bindingPath = oemBindingPath(rootDir, entry);
  if (!existsSync(bindingPath)) {
    throw new OemBindingError(`OEM binding ${key} is missing: ${bindingPath}.`);
  }
  let binding;
  try {
    binding = readJson(bindingPath);
  } catch (error) {
    throw new OemBindingError(`OEM binding ${key} is not valid JSON: ${bindingPath}: ${error.message}`);
  }
  validateOemBinding(binding, {
    key,
    bindingPath,
    rootDir,
    materialization: readMaterialization(rootDir),
  });
  return binding;
}

export function resolveOemKey({ rootDir, oem = '', env = process.env, catalog } = {}) {
  const loadedCatalog = catalog ?? loadOemCatalog(rootDir);
  if (!loadedCatalog) {
    if (trim(oem)) {
      throw new OemBindingError(
        `--oem ${trim(oem)} was requested, but ${OEM_CATALOG_RELATIVE_PATH} is missing.`,
      );
    }
    return null;
  }
  const explicit = trim(oem) || trim(env?.SDKWORK_OEM);
  const key = explicit || trim(loadedCatalog.default);
  if (!explicit && !key) {
    throw new OemBindingError(
      `no OEM selected: pass --oem, set SDKWORK_OEM, or declare a default in ${OEM_CATALOG_RELATIVE_PATH}.`,
    );
  }
  if (!Object.hasOwn(loadedCatalog.oems, key)) {
    throw new OemBindingError(
      `OEM key ${key} is not declared in ${OEM_CATALOG_RELATIVE_PATH}; declared keys: `
      + `${Object.keys(loadedCatalog.oems).join(', ')}.`,
    );
  }
  return key;
}

/**
 * Resolve the selected binding. Returns null when the repository has no OEM
 * catalog and no explicit selection; legacy repositories keep their behavior.
 */
export function resolveSelectedOem({ rootDir, oem = '', env = process.env } = {}) {
  const catalog = loadOemCatalog(rootDir);
  if (!catalog) {
    if (trim(oem)) {
      throw new OemBindingError(
        `--oem ${trim(oem)} was requested, but ${OEM_CATALOG_RELATIVE_PATH} is missing.`,
      );
    }
    return null;
  }
  const key = resolveOemKey({ rootDir, oem, env, catalog });
  const binding = loadOemBinding(rootDir, key, { catalog });
  return {
    key,
    catalog,
    binding,
    bindingPath: oemBindingPath(rootDir, catalog.oems[key]),
    digest: oemBindingDigest(binding),
  };
}

export function readMaterialization(rootDir) {
  const configPath = path.join(path.resolve(rootDir), 'etc', 'client-env.materialization.json');
  if (!existsSync(configPath)) {
    return null;
  }
  return readJson(configPath);
}

export function readTopologySpec(rootDir) {
  const specPath = path.join(path.resolve(rootDir), 'specs', 'topology.spec.json');
  if (!existsSync(specPath)) {
    return null;
  }
  return readJson(specPath);
}

function assertPositiveDecimal(value, label) {
  const text = trim(value);
  if (!/^\d+$/u.test(text) || text === '0') {
    throw new OemBindingError(`${label} must be a positive decimal deploy-application id, got ${JSON.stringify(value)}.`);
  }
  return text;
}

function assertUuid(value, label) {
  const text = trim(value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(text)) {
    throw new OemBindingError(`${label} must be a UUID, got ${JSON.stringify(value)}.`);
  }
  return text;
}

function assertAbsoluteOrigin(value, label, { allowLoopback = false } = {}) {
  const text = trim(value);
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new OemBindingError(`${label} must be an absolute URL, got ${JSON.stringify(value)}.`);
  }
  if (parsed.protocol !== 'https:' && !(allowLoopback && parsed.protocol === 'http:')) {
    throw new OemBindingError(`${label} must use https${allowLoopback ? ' (development may use http)' : ''}.`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new OemBindingError(`${label} must not carry userinfo, query, or fragment.`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowLoopback && (UNSAFE_URL_HOSTS.has(host) || /^\d+\.\d+\.\d+\.\d+$/u.test(host))) {
    throw new OemBindingError(`${label} must not target a loopback or IP host outside development.`);
  }
  return text.replace(/\/+$/u, '');
}

function assertHost(value, label) {
  const text = trim(value).toLowerCase();
  if (!HOST_PATTERN.test(text)) {
    throw new OemBindingError(`${label} must be a DNS hostname, got ${JSON.stringify(value)}.`);
  }
  return text;
}

/**
 * A cloud API origin must use the platform gateway role and the lifecycle
 * suffix of its environment, so a production profile can never point at an
 * `api-dev` host.
 */
function assertLifecycleApiHost(origin, environment, label) {
  const host = new URL(origin).hostname.toLowerCase();
  const match = LIFECYCLE_API_HOST_PATTERN.exec(host);
  if (!match) {
    throw new OemBindingError(
      `${label} must use the platform gateway role host api[-dev|-test|-staging|-demo].<base-domain>, got ${host}.`,
    );
  }
  const suffix = host.slice('api'.length, host.length - (match[1].length + 1));
  if (suffix !== oemEnvironmentSuffix(environment)) {
    throw new OemBindingError(
      `${label} host ${host} must carry lifecycle suffix ${oemEnvironmentSuffix(environment) || '<none>'} for ${environment}.`,
    );
  }
  return host;
}

function assertReference(value, label) {
  const text = trim(value);
  if (!text || !REFERENCE_VALUE_PATTERN.test(text) || text.includes('://') || text.includes('@')) {
    throw new OemBindingError(
      `${label} must be a non-secret reference name (no URL, credential, or @), got ${JSON.stringify(value)}.`,
    );
  }
  return text;
}

function assertNoSecrets(value, label) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecrets(item, `${label}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && /^(?:postgres|postgresql|mysql|redis):\/\//iu.test(value.trim())) {
      throw new OemBindingError(`${label} must not carry a database URL; use a reference name.`);
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (!ALLOWED_SECRET_SHAPED_KEYS.has(key)
      && (SECRET_KEY_PATTERN.test(key) || SECRET_KEY_CAMEL_PATTERN.test(key))) {
      throw new OemBindingError(`${label}.${key} is a secret-shaped key; OEM bindings carry references only.`);
    }
    assertNoSecrets(child, `${label}.${key}`);
  }
}

function normalizeDomainPattern(value, fallbackSuffix) {
  const pattern = trim(value) || `{slug}.{env}.${trim(fallbackSuffix) || '{suffix}'}`;
  const unknown = [...pattern.matchAll(/\{([^}]+)\}/gu)]
    .map((match) => match[1])
    .filter((token) => !DOMAIN_PLACEHOLDERS.has(token));
  if (unknown.length > 0) {
    throw new OemBindingError(`brand.domainPattern declares unsupported placeholders: ${unknown.join(', ')}.`);
  }
  return pattern;
}

/**
 * Expand a domain pattern. `{env}` is the full lifecycle name and
 * `{envSuffix}` is `-dev`/`-test`/`-staging`/`-demo`/empty, which is what a
 * host formula like `admin-{envSuffix}.{suffix}` needs.
 */
export function expandOemDomainPattern(pattern, {
  env = 'production',
  envSuffix = undefined,
  slug = 'app',
  app = '',
  brand = '',
  suffix = '',
} = {}) {
  const suffixToken = envSuffix === undefined ? oemEnvironmentSuffix(env) : trim(envSuffix);
  return trim(pattern)
    .replaceAll('{envSuffix}', suffixToken)
    .replaceAll('{env}', env)
    .replaceAll('{slug}', slug)
    .replaceAll('{app}', app || slug)
    .replaceAll('{brand}', brand || slug)
    .replaceAll('{suffix}', suffix);
}

function surfaceIdsOf(materialization) {
  return (materialization?.surfaces ?? [])
    .map((surface) => trim(surface?.id))
    .filter(Boolean);
}

function tokenBearingSurfaces(materialization) {
  return (materialization?.surfaces ?? []).filter(
    (surface) => surface?.accessToken && typeof surface.accessToken === 'object' && !Array.isArray(surface.accessToken),
  );
}

function normalizeBrandLocaleMap(value, label) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new OemBindingError(`${label} must be an object mapping locale tags to names.`);
  }
  const normalized = {};
  for (const [locale, name] of Object.entries(value)) {
    if (!OEM_LOCALE_PATTERN.test(locale)) {
      throw new OemBindingError(`${label} key ${JSON.stringify(locale)} is not a locale tag such as en-US or zh-CN.`);
    }
    const trimmed = trim(name);
    if (!trimmed) {
      throw new OemBindingError(`${label}.${locale} must be a non-empty name.`);
    }
    normalized[locale] = trimmed;
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

export function validateOemBinding(binding, {
  key,
  bindingPath = 'etc/oem/<key>/oem.json',
  rootDir = process.cwd(),
  materialization = readMaterialization(rootDir),
} = {}) {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
    throw new OemBindingError(`${bindingPath} must be a JSON object.`);
  }
  if (binding.schemaVersion !== 1 || binding.kind !== OEM_BINDING_KIND) {
    throw new OemBindingError(`${bindingPath} must declare schemaVersion=1 and kind=${OEM_BINDING_KIND}.`);
  }
  if (trim(binding.key) !== key) {
    throw new OemBindingError(`${bindingPath} declares key=${JSON.stringify(binding.key)}, expected ${key}.`);
  }
  if (!OEM_KEY_PATTERN.test(key)) {
    throw new OemBindingError(`${bindingPath} key ${key} is not lowercase kebab-case.`);
  }
  assertNoSecrets(binding, `$binding(${key})`);

  let releaseEnabled = true;
  if (binding.release !== undefined) {
    if (typeof binding.release !== 'object' || Array.isArray(binding.release) || typeof binding.release.enabled !== 'boolean') {
      throw new OemBindingError(`${bindingPath}.release must be an object with a boolean enabled field.`);
    }
    releaseEnabled = binding.release.enabled;
  }

  const brand = binding.brand;
  if (!brand || typeof brand !== 'object' || Array.isArray(brand)) {
    throw new OemBindingError(`${bindingPath} must declare a brand object.`);
  }
  const displayName = trim(brand.displayName);
  const vendorName = trim(brand.vendorName);
  const primaryDomain = trim(brand.primaryDomain);
  if (!displayName || !vendorName) {
    throw new OemBindingError(`${bindingPath}.brand must declare displayName and vendorName.`);
  }
  if (!HOST_PATTERN.test(primaryDomain.toLowerCase())) {
    throw new OemBindingError(`${bindingPath}.brand.primaryDomain must be a DNS hostname.`);
  }
  const domainSuffix = trim(brand.domainSuffix) || primaryDomain;
  if (!HOST_PATTERN.test(domainSuffix.toLowerCase())) {
    throw new OemBindingError(`${bindingPath}.brand.domainSuffix must be a DNS hostname.`);
  }
  const domainPattern = normalizeDomainPattern(brand.domainPattern, domainSuffix);
  const displayNames = normalizeBrandLocaleMap(brand.displayNames, `${bindingPath}.brand.displayNames`);
  const vendorNames = normalizeBrandLocaleMap(brand.vendorNames, `${bindingPath}.brand.vendorNames`);
  const domainClass = trim(brand.domainClass) || 'family';
  if (!['family', 'customer-managed'].includes(domainClass)) {
    throw new OemBindingError(
      `${bindingPath}.brand.domainClass must be family or customer-managed.`,
    );
  }
  if (domainClass === 'customer-managed') {
    if (primaryDomain.toLowerCase() !== primaryDomain) {
      throw new OemBindingError(`${bindingPath}.brand.primaryDomain must be lowercase.`);
    }
    if (baseDomainFromHost(primaryDomain) !== primaryDomain) {
      throw new OemBindingError(
        `${bindingPath}.brand.primaryDomain must be exactly two labels for a customer-managed binding.`,
      );
    }
  }

  const cluster = binding.cluster;
  if (!cluster || typeof cluster !== 'object' || Array.isArray(cluster)) {
    throw new OemBindingError(`${bindingPath} must declare a cluster object.`);
  }
  const clusterId = assertReference(cluster.id, `${bindingPath}.cluster.id`);
  const databaseProfileRef = assertReference(
    cluster.databaseProfileRef,
    `${bindingPath}.cluster.databaseProfileRef`,
  );
  const issuer = cluster.tokenIssuer;
  if (!issuer || typeof issuer !== 'object' || Array.isArray(issuer)) {
    throw new OemBindingError(`${bindingPath}.cluster.tokenIssuer must be an object.`);
  }
  if (trim(issuer.kind) !== 'sdkwork-iam') {
    throw new OemBindingError(`${bindingPath}.cluster.tokenIssuer.kind must be sdkwork-iam.`);
  }
  const issuerService = assertReference(issuer.service, `${bindingPath}.cluster.tokenIssuer.service`);
  const issuerPath = trim(issuer.appAccessTokenPath);
  if (issuerPath !== '/app/v3/api/iam/app_access_tokens') {
    throw new OemBindingError(
      `${bindingPath}.cluster.tokenIssuer.appAccessTokenPath must be ${'/app/v3/api/iam/app_access_tokens'}.`,
    );
  }
  if (cluster.shared !== undefined && typeof cluster.shared !== 'boolean') {
    throw new OemBindingError(`${bindingPath}.cluster.shared must be a boolean when declared.`);
  }

  if (!binding.environments || typeof binding.environments !== 'object' || Array.isArray(binding.environments)) {
    throw new OemBindingError(`${bindingPath} must declare an environments object.`);
  }
  const declaredEnvironments = Object.keys(binding.environments);
  for (const environment of OEM_ENVIRONMENTS) {
    if (!declaredEnvironments.includes(environment)) {
      throw new OemBindingError(`${bindingPath}.environments must declare ${environment}.`);
    }
  }
  const apiOrigins = new Map();
  for (const environment of declaredEnvironments) {
    if (!OEM_ENVIRONMENTS.includes(environment)) {
      throw new OemBindingError(`${bindingPath}.environments declares unsupported lifecycle ${environment}.`);
    }
    const envBinding = binding.environments[environment];
    if (!envBinding || typeof envBinding !== 'object' || Array.isArray(envBinding)) {
      throw new OemBindingError(`${bindingPath}.environments.${environment} must be an object.`);
    }
    const allowLoopback = environment === 'development';
    const apiBaseUrl = assertAbsoluteOrigin(
      envBinding.apiBaseUrl,
      `${bindingPath}.environments.${environment}.apiBaseUrl`,
      { allowLoopback },
    );
    if (!allowLoopback) {
      assertLifecycleApiHost(apiBaseUrl, environment, `${bindingPath}.environments.${environment}.apiBaseUrl`);
      if (domainClass === 'customer-managed') {
        const apiBaseDomain = baseDomainFromHost(new URL(apiBaseUrl).hostname);
        if (apiBaseDomain !== primaryDomain) {
          throw new OemBindingError(
            `${bindingPath}.environments.${environment}.apiBaseUrl must use the customer-managed `
            + `${primaryDomain} base domain.`,
          );
        }
      }
    }
    const deployBaseUrl = assertAbsoluteOrigin(
      envBinding.deployBaseUrl,
      `${bindingPath}.environments.${environment}.deployBaseUrl`,
      { allowLoopback },
    );
    const iamBaseUrl = assertAbsoluteOrigin(
      envBinding.iamBaseUrl,
      `${bindingPath}.environments.${environment}.iamBaseUrl`,
      { allowLoopback },
    );
    if (!/^\d+$/u.test(trim(envBinding.tenantId))) {
      throw new OemBindingError(`${bindingPath}.environments.${environment}.tenantId must be decimal.`);
    }
    if (!/^\d+$/u.test(trim(envBinding.organizationId))) {
      throw new OemBindingError(`${bindingPath}.environments.${environment}.organizationId must be decimal.`);
    }
    if (envBinding.publicHosts !== undefined) {
      if (!Array.isArray(envBinding.publicHosts) || envBinding.publicHosts.length === 0) {
        throw new OemBindingError(`${bindingPath}.environments.${environment}.publicHosts must be a non-empty array.`);
      }
      envBinding.publicHosts.forEach((host, index) => {
        assertHost(host, `${bindingPath}.environments.${environment}.publicHosts[${index}]`);
      });
    }
    if (domainClass === 'customer-managed') {
      const hosts = Array.isArray(envBinding.publicHosts) ? envBinding.publicHosts : [];
      if (hosts.length === 0) {
        throw new OemBindingError(
          `${bindingPath}.environments.${environment}.publicHosts must be declared for a `
          + 'customer-managed binding; it is the public host declaration of the customer domain.',
        );
      }
      if (!hosts.some((host) => baseDomainFromHost(String(host)) === primaryDomain)) {
        throw new OemBindingError(
          `${bindingPath}.environments.${environment}.publicHosts must declare a host on ${primaryDomain}.`,
        );
      }
    }
    apiOrigins.set(environment, apiBaseUrl);
  }

  const surfaces = binding.surfaces ?? {};
  if (typeof surfaces !== 'object' || Array.isArray(surfaces)) {
    throw new OemBindingError(`${bindingPath} must declare a surfaces object.`);
  }
  if (releaseEnabled && Object.keys(surfaces).length === 0) {
    throw new OemBindingError(
      `${bindingPath} is release-enabled and must declare at least one surface anchor.`,
    );
  }
  const declaredSurfaceIds = surfaceIdsOf(materialization);
  const surfaceAnchors = new Map();
  for (const [surfaceId, surfaceBinding] of Object.entries(surfaces)) {
    if (!surfaceBinding || typeof surfaceBinding !== 'object' || Array.isArray(surfaceBinding)) {
      throw new OemBindingError(`${bindingPath}.surfaces.${surfaceId} must be an object.`);
    }
    if (materialization && declaredSurfaceIds.length > 0 && !declaredSurfaceIds.includes(surfaceId)) {
      throw new OemBindingError(
        `${bindingPath}.surfaces.${surfaceId} is not declared in etc/client-env.materialization.json.`,
      );
    }
    // A staged binding (release.enabled=false) may be authored before the
    // customer's deploy applications exist. It may plan surfaces and domains,
    // but it must not carry a synthesized anchor.
    const anchor = releaseEnabled || trim(surfaceBinding.deployApplicationId)
      ? assertPositiveDecimal(
        surfaceBinding.deployApplicationId,
        `${bindingPath}.surfaces.${surfaceId}.deployApplicationId`,
      )
      : '';
    if (surfaceBinding.deployApplicationUuid !== undefined) {
      assertUuid(surfaceBinding.deployApplicationUuid, `${bindingPath}.surfaces.${surfaceId}.deployApplicationUuid`);
    }
    if (surfaceBinding.primaryDomain !== undefined) {
      assertHost(
        surfaceBinding.primaryDomain.replace(DOMAIN_PLACEHOLDER_PATTERN, 'x').replaceAll('{', '').replaceAll('}', ''),
        `${bindingPath}.surfaces.${surfaceId}.primaryDomain`,
      );
    }
    if (anchor) {
      surfaceAnchors.set(surfaceId, anchor);
    }
  }

  if (materialization && declaredSurfaceIds.length > 0) {
    for (const surface of tokenBearingSurfaces(materialization)) {
      const surfaceId = trim(surface.id);
      if (!Object.hasOwn(surfaces, surfaceId)) {
        if (releaseEnabled) {
          throw new OemBindingError(
            `${bindingPath} has no anchor for token-bearing surface ${surfaceId}; every surface that mints a `
            + 'public application token must declare its deploy application in the OEM binding.',
          );
        }
        continue;
      }
      if (releaseEnabled && !surfaceAnchors.has(surfaceId)) {
        throw new OemBindingError(
          `${bindingPath}.surfaces.${surfaceId} is release-enabled but has no deployApplicationId.`,
        );
      }
    }
  }

  let repositoryAnchor = '';
  if (binding.repository !== undefined) {
    if (!binding.repository || typeof binding.repository !== 'object' || Array.isArray(binding.repository)) {
      throw new OemBindingError(`${bindingPath}.repository must be an object.`);
    }
    repositoryAnchor = assertPositiveDecimal(
      binding.repository.deployApplicationId,
      `${bindingPath}.repository.deployApplicationId`,
    );
    if (binding.repository.deployApplicationUuid !== undefined) {
      assertUuid(binding.repository.deployApplicationUuid, `${bindingPath}.repository.deployApplicationUuid`);
    }
  }
  const baseAnchorConsumers = tokenBearingSurfaces(materialization).filter(
    (surface) => resolveApplicationAccessTokenEnvName(surface.accessToken) === 'SDKWORK_DEPLOY_APPLICATION_ID',
  );
  if (releaseEnabled && baseAnchorConsumers.length > 0 && !repositoryAnchor) {
    throw new OemBindingError(
      `${bindingPath} must declare repository.deployApplicationId because ${baseAnchorConsumers
        .map((surface) => trim(surface.id))
        .join(', ')} consume the repository-level anchor.`,
    );
  }

  const surfaceAnchorValues = [...surfaceAnchors.values()];
  if (new Set(surfaceAnchorValues).size !== surfaceAnchorValues.length) {
    throw new OemBindingError(`${bindingPath} declares the same deploy application anchor for more than one surface.`);
  }
  if (repositoryAnchor && surfaceAnchorValues.filter((anchor) => anchor === repositoryAnchor).length > 1) {
    throw new OemBindingError(
      `${bindingPath}.repository anchor may equal at most one surface anchor (the repository-root surface).`,
    );
  }

  const tokenScope = binding.tokens;
  if (tokenScope !== undefined) {
    if (!tokenScope || typeof tokenScope !== 'object' || Array.isArray(tokenScope)) {
      throw new OemBindingError(`${bindingPath}.tokens must be an object.`);
    }
    if (tokenScope.permissionScope !== undefined) {
      if (!Array.isArray(tokenScope.permissionScope) || tokenScope.permissionScope.length === 0) {
        throw new OemBindingError(`${bindingPath}.tokens.permissionScope must be a non-empty array.`);
      }
      tokenScope.permissionScope.forEach((scope, index) => {
        if (!trim(scope)) {
          throw new OemBindingError(`${bindingPath}.tokens.permissionScope[${index}] must be non-empty.`);
        }
      });
    }
    if (tokenScope.ownershipScope !== undefined && !['TENANT', 'ORGANIZATION', 'USER'].includes(tokenScope.ownershipScope)) {
      throw new OemBindingError(`${bindingPath}.tokens.ownershipScope must be TENANT, ORGANIZATION, or USER.`);
    }
    if (materialization) {
      for (const surface of tokenBearingSurfaces(materialization)) {
        const surfaceId = trim(surface.id);
        const declaredScope = trim(surface.accessToken.ownershipScope)
          || (trim(surface.accessToken.organizationId) && trim(surface.accessToken.organizationId) !== '0'
            ? 'ORGANIZATION'
            : 'TENANT');
        if (tokenScope.ownershipScope !== undefined && declaredScope !== tokenScope.ownershipScope) {
          throw new OemBindingError(
            `${bindingPath}.tokens.ownershipScope=${tokenScope.ownershipScope} contradicts `
            + `${surfaceId} accessToken release scope ${declaredScope}.`,
          );
        }
        if (Array.isArray(tokenScope.permissionScope) && Array.isArray(surface.accessToken.permissionScope)) {
          const declared = [...surface.accessToken.permissionScope].map((scope) => trim(scope)).sort();
          const bound = [...tokenScope.permissionScope].map((scope) => trim(scope)).sort();
          if (declared.length !== bound.length || declared.some((scope, index) => scope !== bound[index])) {
            throw new OemBindingError(
              `${bindingPath}.tokens.permissionScope contradicts ${surfaceId} accessToken.permissionScope.`,
            );
          }
        }
      }
    }
  }

  return {
    key,
    releaseEnabled,
    displayName,
    vendorName,
    displayNames,
    vendorNames,
    domainClass,
    primaryDomain,
    domainSuffix,
    domainPattern,
    clusterId,
    databaseProfileRef,
    issuerService,
    issuerPath,
    repositoryAnchor,
    surfaceAnchors,
    apiOrigins,
  };
}

/**
 * Validate every binding as a set: cross-OEM anchors, origins, domains, cluster
 * references, and catalog keys must not collide.
 * @param rootDir - repository root
 * @returns { catalog, bindings }
 */
export function validateOemCatalogSet(rootDir) {
  const catalog = loadOemCatalog(rootDir);
  if (!catalog) {
    return { catalog: null, bindings: new Map() };
  }
  const oemDir = path.join(path.resolve(rootDir), 'etc', 'oem');
  const referenced = new Set(
    Object.values(catalog.oems).map((entry) => path.posix.normalize(trim(entry.binding).replaceAll('\\', '/'))),
  );
  if (existsSync(oemDir)) {
    for (const entry of readdirSync(oemDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const relative = path.posix.normalize(`${entry.name}/oem.json`);
      if (!existsSync(path.join(oemDir, entry.name, 'oem.json'))) continue;
      if (referenced.has(relative)) continue;
      throw new OemBindingError(
        `etc/oem/${relative} is not declared in ${OEM_CATALOG_RELATIVE_PATH}; `
        + 'every OEM binding directory must be catalogued, and a removed customer must remove its binding.',
      );
    }
  }
  const materialization = readMaterialization(rootDir);
  const bindings = new Map();
  const anchors = new Map();
  const origins = new Map();
  const domains = new Map();
  const databaseRefs = new Map();
  const clusterIds = new Map();
  for (const key of Object.keys(catalog.oems)) {
    const binding = loadOemBinding(rootDir, key, { catalog });
    const validated = validateOemBinding(binding, { key, rootDir, materialization });
    bindings.set(key, binding);
    const allAnchors = [...new Set(
      [binding.repository?.deployApplicationId, ...Object.values(binding.surfaces ?? {}).map((s) => s.deployApplicationId)]
        .map((value) => trim(value))
        .filter(Boolean),
    )];
    for (const anchor of allAnchors) {
      if (anchors.has(anchor)) {
        throw new OemBindingError(
          `OEM anchor ${anchor} is declared by both ${anchors.get(anchor)} and ${key}; each OEM needs its own deploy application.`,
        );
      }
      anchors.set(anchor, key);
    }
    for (const [environment, origin] of Object.entries(binding.environments)) {
      const normalized = trim(origin.apiBaseUrl);
      const originKey = `${environment}:${normalized}`;
      if (origins.has(originKey)) {
        throw new OemBindingError(
          `OEM API origin ${normalized} for ${environment} is declared by both ${origins.get(originKey)} and ${key}.`,
        );
      }
      origins.set(originKey, key);
    }
    for (const [surfaceId, surface] of Object.entries(binding.surfaces ?? {})) {
      // The pattern default (`{slug}.{env}.{suffix}`) and the suffix fallback are
      // resolved by the binding validator; reading the raw manifest here would
      // refuse a binding that legitimately omits `brand.domainPattern`.
      const pattern = trim(surface.primaryDomain) || validated.domainPattern;
      for (const environment of OEM_ENVIRONMENTS) {
        const domain = expandOemDomainPattern(pattern, {
          env: environment,
          slug: surfaceId,
          brand: binding.key,
          suffix: validated.domainSuffix,
        }).toLowerCase();
        assertHost(
          domain,
          `OEM installation domain for ${key}/${surfaceId} in ${environment} (${JSON.stringify(pattern)})`,
        );
        const domainKey = `${environment}:${domain}`;
        if (domains.has(domainKey)) {
          throw new OemBindingError(
            `OEM installation domain ${domain} for ${environment} is declared by both ${domains.get(domainKey)} `
            + `and ${key}/${surfaceId}.`,
          );
        }
        domains.set(domainKey, `${key}/${surfaceId}`);
      }
    }
    const shared = binding.cluster?.shared === true;
    const dbRef = trim(binding.cluster.databaseProfileRef);
    const clusterId = trim(binding.cluster.id);
    if (!shared) {
      if (databaseRefs.has(dbRef)) {
        throw new OemBindingError(
          `OEM database profile ${dbRef} is shared by ${databaseRefs.get(dbRef)} and ${key} without cluster.shared=true.`,
        );
      }
      databaseRefs.set(dbRef, key);
      if (clusterIds.has(clusterId)) {
        throw new OemBindingError(
          `OEM cluster ${clusterId} is shared by ${clusterIds.get(clusterId)} and ${key} without cluster.shared=true.`,
        );
      }
      clusterIds.set(clusterId, key);
    }
  }
  return { catalog, bindings };
}

function standaloneValue() {
  return '/';
}

/**
 * Values contributed by a binding for one profile id. The caller merges these
 * after the repository layers so the selected OEM wins for its own keys.
 */
export function oemBindingEnvironmentValues(binding, profileId, {
  topologySpec = null,
  materialization = null,
} = {}) {
  const [deploymentProfile, environment] = String(profileId).split('.');
  if (!['standalone', 'cloud'].includes(deploymentProfile) || !OEM_ENVIRONMENTS.includes(environment)) {
    throw new OemBindingError(`OEM binding values require a canonical profile id, got ${JSON.stringify(profileId)}.`);
  }
  const envBinding = binding.environments[environment];
  if (!envBinding) {
    throw new OemBindingError(`OEM binding ${binding.key} does not declare ${environment}.`);
  }
  const apiBaseUrl = deploymentProfile === 'cloud'
    ? trim(envBinding.apiBaseUrl)
    : standaloneValue();
  const values = {
    SDKWORK_OEM: binding.key,
    SDKWORK_OEM_BRAND_NAME: binding.brand.displayName,
    SDKWORK_OEM_VENDOR_NAME: binding.brand.vendorName,
    SDKWORK_OEM_PRIMARY_DOMAIN: binding.brand.primaryDomain,
    SDKWORK_OEM_DOMAIN_CLASS: trim(binding.domainClass)
      || trim(binding.brand.domainClass)
      || 'family',
    SDKWORK_OEM_CLUSTER_ID: binding.cluster.id,
    SDKWORK_OEM_DATABASE_PROFILE_REF: binding.cluster.databaseProfileRef,
    SDKWORK_OEM_TOKEN_ISSUER: binding.cluster.tokenIssuer.service,
    SDKWORK_OEM_TOKEN_PATH: binding.cluster.tokenIssuer.appAccessTokenPath,
    SDKWORK_OEM_API_BASE_URL: apiBaseUrl,
    SDKWORK_OEM_DEPLOY_BASE_URL: trim(envBinding.deployBaseUrl),
    SDKWORK_OEM_IAM_BASE_URL: trim(envBinding.iamBaseUrl),
    SDKWORK_OEM_TENANT_ID: trim(envBinding.tenantId),
    SDKWORK_OEM_ORGANIZATION_ID: trim(envBinding.organizationId),
    [OEM_BINDING_DIGEST_ENV]: oemBindingDigest(binding),
  };
  const localizedLocales = new Set();
  for (const [locale, name] of Object.entries(binding.brand.displayNames ?? {})) {
    values[oemLocalizedNameEnvName('SDKWORK_OEM_BRAND_NAME', locale)] = name;
    localizedLocales.add(locale);
  }
  for (const [locale, name] of Object.entries(binding.brand.vendorNames ?? {})) {
    values[oemLocalizedNameEnvName('SDKWORK_OEM_VENDOR_NAME', locale)] = name;
    localizedLocales.add(locale);
  }
  if (localizedLocales.size > 0) {
    values.SDKWORK_OEM_LOCALES = [...localizedLocales].sort().join(';');
  }
  if (binding.tokens?.ownershipScope) {
    values.SDKWORK_OEM_OWNERSHIP_SCOPE = binding.tokens.ownershipScope;
  }
  if (binding.repository?.deployApplicationId) {
    values.SDKWORK_DEPLOY_APPLICATION_ID = trim(binding.repository.deployApplicationId);
    if (binding.repository.deployApplicationUuid) {
      values.SDKWORK_DEPLOY_APPLICATION_UUID = trim(binding.repository.deployApplicationUuid);
    }
  }
  // Accept both the validated binding (which carries the resolved default) and
  // the raw manifest, so an omitted `domainPattern` still expands to the
  // canonical `{slug}.{env}.{suffix}` instead of an empty installation domain.
  const domainSuffix = trim(binding.domainSuffix)
    || trim(binding.brand.domainSuffix)
    || trim(binding.brand.primaryDomain);
  for (const [surfaceId, surface] of Object.entries(binding.surfaces ?? {})) {
    const id = surfaceApplicationTokenEnvName('SDKWORK_DEPLOY_APPLICATION_ID', surfaceId);
    const uuidKey = surfaceApplicationTokenEnvName('SDKWORK_DEPLOY_APPLICATION_UUID', surfaceId);
    if (id && trim(surface.deployApplicationId)) values[id] = trim(surface.deployApplicationId);
    if (uuidKey && surface.deployApplicationUuid) values[uuidKey] = trim(surface.deployApplicationUuid);
    const pattern = trim(surface.primaryDomain)
      || trim(binding.domainPattern)
      || trim(binding.brand.domainPattern)
      || '{slug}.{env}.{suffix}';
    values[oemSurfaceDomainEnvName(surfaceId)] = expandOemDomainPattern(pattern, {
      env: environment,
      slug: surfaceId,
      brand: binding.key,
      suffix: domainSuffix,
    });
  }
  if (Array.isArray(envBinding.publicHosts) && envBinding.publicHosts.length > 0) {
    values.SDKWORK_OEM_PUBLIC_HOSTS = envBinding.publicHosts.map((host) => trim(host)).join(';');
  }
  const topologyEnvKeys = topologySpec?.envKeys ?? {};
  if (deploymentProfile === 'cloud') {
    for (const key of [topologyEnvKeys.apiGatewayBaseUrl, topologyEnvKeys.clientApiGatewayBaseUrl]) {
      if (trim(key)) {
        values[trim(key)] = apiBaseUrl;
      }
    }
    // The materialization declaration may bind a surface to a gateway key that
    // is not the topology spec's primary key (for example a Vite-specific key).
    for (const surface of materialization?.surfaces ?? []) {
      for (const sources of Object.values(surface.bindings ?? {})) {
        for (const source of sources?.sources ?? []) {
          if (/(?:PLATFORM_API_GATEWAY_HTTP_URL|_API_BASE_URL)$/u.test(source)) {
            values[trim(source)] = apiBaseUrl;
          }
        }
      }
    }
  }
  return values;
}

export function assertOemProfileSelection({ sourceValues, selectedOem, label = 'profile', allowMissing = false }) {
  const recorded = trim(sourceValues?.SDKWORK_OEM);
  if (!recorded && allowMissing) {
    return;
  }
  if (!selectedOem) {
    if (recorded) {
      throw new OemBindingError(
        `${label} records SDKWORK_OEM=${recorded}, but the repository has no OEM catalog; `
        + 'the resolved profile is stale or was copied from another repository.',
      );
    }
    return;
  }
  if (recorded !== selectedOem.key) {
    throw new OemBindingError(
      `${label} records SDKWORK_OEM=${recorded || '<empty>'}, expected ${selectedOem.key}; `
      + 're-materialize the profile for the selected OEM.',
    );
  }
  const digest = trim(sourceValues?.SDKWORK_OEM_BINDING_SHA256);
  if (digest && digest !== selectedOem.digest) {
    throw new OemBindingError(
      `${label} was materialized from OEM binding digest ${digest}, expected ${selectedOem.digest}; `
      + 're-materialize the profile for the selected OEM.',
    );
  }
}

function parseResolvedDotenv(contents) {
  const values = {};
  for (const rawLine of String(contents).split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const separator = line.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        // Keep the raw value; the resolved profiles do not quote JSON objects.
      }
    }
    values[key] = value;
  }
  return values;
}

/**
 * Read one resolved topology profile without importing the client materializer
 * (which would create a circular dependency). Gates use this to prove which
 * OEM binding produced a profile.
 */
export function readResolvedOemProfile(rootDir, profileId, {
  deploymentConfigPath = 'etc/sdkwork.deployment.config.json',
} = {}) {
  const indexPath = path.join(path.resolve(rootDir), deploymentConfigPath);
  if (!existsSync(indexPath)) {
    return null;
  }
  const index = readJson(indexPath);
  const relative = trim(index.profiles?.[profileId]?.config);
  if (!relative) {
    return null;
  }
  const filePath = path.resolve(path.dirname(indexPath), relative);
  const rootPrefix = `${path.resolve(rootDir)}${path.sep}`;
  if (!filePath.startsWith(rootPrefix)) {
    throw new OemBindingError(`resolved profile ${profileId} points outside the repository: ${relative}.`);
  }
  if (!existsSync(filePath)) {
    return null;
  }
  return { filePath, values: parseResolvedDotenv(readFileSync(filePath, 'utf8')) };
}

/**
 * Assert one resolved profile belongs to the selected OEM. Returns the selected
 * OEM (or null for a legacy repository) so a caller can reuse it.
 */
export function assertOemResolvedProfile({
  rootDir,
  profileId,
  oem = '',
  env = process.env,
  deploymentConfigPath = 'etc/sdkwork.deployment.config.json',
  required = true,
} = {}) {
  const catalog = loadOemCatalog(rootDir);
  const resolved = readResolvedOemProfile(rootDir, profileId, { deploymentConfigPath });
  if (!catalog) {
    if (resolved?.values?.SDKWORK_OEM) {
      throw new OemBindingError(
        `${profileId} records SDKWORK_OEM=${resolved.values.SDKWORK_OEM}, `
        + `but ${OEM_CATALOG_RELATIVE_PATH} is missing.`,
      );
    }
    return null;
  }
  const recorded = trim(resolved?.values?.SDKWORK_OEM);
  const key = trim(oem) || trim(env?.SDKWORK_OEM) || recorded || trim(catalog.default);
  const selected = resolveSelectedOem({ rootDir, oem: key, env });
  if (!resolved) {
    if (required) {
      throw new OemBindingError(`${profileId} has no resolved topology profile; run the topology env materializer.`);
    }
    return selected;
  }
  assertOemProfileSelection({
    sourceValues: resolved.values,
    selectedOem: selected,
    label: `${profileId} (${path.relative(rootDir, resolved.filePath).replaceAll('\\', '/')})`,
    allowMissing: false,
  });
  return selected;
}
