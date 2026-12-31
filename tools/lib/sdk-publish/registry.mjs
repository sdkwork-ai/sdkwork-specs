/**
 * npm registry helpers shared by publish validation and verification.
 *
 * All reads go to the public npm registry (no auth), so they can run in
 * dry-run mode without credentials. Results are cached per process.
 */
import { satisfies } from './semver.mjs';

export const NPM_REGISTRY_URL = 'https://registry.npmjs.org/';

/** Abort a registry request after this long so probes never hang a publish run. */
const REGISTRY_TIMEOUT_MS = 15000;

/** @type {Map<string, Promise<object|null>>} */
const packumentCache = new Map();

/**
 * Fetch (and cache) the registry packument for a package.
 * Returns `null` when the package does not exist (404).
 *
 * @param {string} name
 * @returns {Promise<object|null>}
 */
export function fetchPackument(name, { fresh = false } = {}) {
  if (!fresh && packumentCache.has(name)) return packumentCache.get(name);
  const url = `${NPM_REGISTRY_URL}${encodeURIComponent(name)}${fresh ? `?t=${Date.now()}` : ''}`;
  const promise = (async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS), headers: { Accept: 'application/vnd.npm.install-v1+json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`registry HTTP ${res.status} for ${name}`);
    return await res.json();
  })();
  if (!fresh) {
    packumentCache.set(name, promise);
    promise.catch(() => packumentCache.delete(name));
    // Never cache a 404: publish verification polls the same name until it appears.
    promise.then((value) => { if (value === null) packumentCache.delete(name); });
  }
  return promise;
}

/**
 * Clear the packument cache (used by tests).
 */
export function clearPackumentCache() {
  packumentCache.clear();
}

/**
 * Published versions of a package (empty when the package is not on npm).
 *
 * @param {string} name
 * @returns {Promise<string[]>}
 */
export async function publishedVersions(name, options = {}) {
  const packument = await fetchPackument(name, options);
  return Object.keys(packument?.versions ?? {});
}

/**
 * Whether the registry already contains (name, version).
 *
 * @param {string} name
 * @param {string} version
 * @param {{ fresh?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function isVersionPublished(name, version, options = {}) {
  const versions = await publishedVersions(name, options);
  return versions.includes(version);
}

/**
 * Direct version-manifest probe: `GET /<name>/<version>`.
 *
 * The abbreviated packument served to `fetchPackument` is CDN-cached and can
 * lag tens of seconds behind a successful `npm publish`, which made publish
 * verification report freshly published packages as missing. The per-version
 * document becomes available as soon as the write is committed, so it is the
 * primary visibility signal; the packument probe remains as a fallback.
 *
 * @param {string} name
 * @param {string} version
 * @returns {Promise<boolean>}
 */
export async function isVersionManifestVisible(name, version) {
  try {
    const url = `${NPM_REGISTRY_URL}${encodeURIComponent(name)}/${encodeURIComponent(version)}?t=${Date.now()}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS), headers: { Accept: 'application/json', 'cache-control': 'no-cache' } });
    return res.status === 200;
  } catch {
    return false;
  }
}

/**
 * Check that a dependency range is satisfiable by either the current publish
 * plan or the registry.
 *
 * @param {string} name
 * @param {string} range
 * @param {Map<string, string>} plannedVersions
 * @returns {Promise<{ ok: boolean, detail?: string }>}
 */
export async function checkDependencyAvailable(name, range, plannedVersions) {
  const planned = plannedVersions.get(name);
  if (planned) {
    if (satisfies(planned, range)) return { ok: true };
    return { ok: false, detail: `planned version ${planned} does not satisfy ${range}` };
  }
  let versions;
  try {
    versions = await publishedVersions(name);
  } catch (err) {
    return { ok: false, detail: `registry probe failed: ${err.message || err}` };
  }
  if (versions.length === 0) return { ok: false, detail: 'package is not published on npm' };
  if (versions.some((version) => satisfies(version, range))) return { ok: true };
  return {
    ok: false,
    detail: `no published version satisfies ${range} (published: ${versions.slice(-5).join(', ')})`,
  };
}
