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

/** Attempts per registry request; transient TLS/socket resets are retried. */
const REGISTRY_FETCH_ATTEMPTS = 3;
const REGISTRY_RETRY_DELAY_MS = 700;

/**
 * Network-level failures worth retrying. npm registry drops TLS handshakes
 * sporadically on this network (ECONNRESET before the socket is established),
 * which would otherwise fail a valid package during preflight.
 *
 * @param {unknown} err
 */
function isTransientFetchError(err) {
  const code = String(err?.cause?.code ?? err?.code ?? '');
  if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE', 'ERR_SOCKET_CLOSED', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) {
    return true;
  }
  return err?.name === 'TimeoutError' || err?.name === 'AbortError';
}

/**
 * `fetch` with a per-request timeout and retry for transient network errors and
 * 5xx responses. Non-retryable errors (404, 4xx, parse errors) propagate at once.
 *
 * @param {string} url
 * @param {RequestInit} init
 * @returns {Promise<Response>}
 */
async function fetchRegistry(url, init) {
  let lastError;
  for (let attempt = 1; attempt <= REGISTRY_FETCH_ATTEMPTS; attempt += 1) {
    let response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS) });
    } catch (err) {
      lastError = err;
      if (attempt === REGISTRY_FETCH_ATTEMPTS || !isTransientFetchError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, REGISTRY_RETRY_DELAY_MS * attempt));
      continue;
    }
    if (response.status >= 500 && attempt < REGISTRY_FETCH_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, REGISTRY_RETRY_DELAY_MS * attempt));
      continue;
    }
    return response;
  }
  throw lastError ?? new Error(`registry request failed: ${url}`);
}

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
    const res = await fetchRegistry(url, { headers: { Accept: 'application/vnd.npm.install-v1+json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`registry HTTP ${res.status} for ${name}`);
    return await res.json();
  })();
  if (!fresh) {
    packumentCache.set(name, promise);
    // Every derived promise needs a rejection handler: an unhandled rejection
    // here crashes the whole publish run (Node exits on unhandled rejections).
    promise.catch(() => packumentCache.delete(name));
    // Never cache a 404: publish verification polls the same name until it appears.
    promise.then(
      (value) => { if (value === null) packumentCache.delete(name); },
      () => {},
    );
  }
  return promise;
}

/**
 * Published versions and the current latest dist-tag for a package.
 *
 * Release automation uses this once per package to choose an immutable version
 * that is strictly ahead of the registry baseline. The default is a fresh read
 * because a cached packument from an earlier release must never decide whether
 * another package version may be reused.
 *
 * @param {string} name
 * @param {{ fresh?: boolean }} [options]
 * @returns {Promise<{ versions: string[], latest: string | null }>}
 */
export async function publishedVersionInfo(name, { fresh = true } = {}) {
  const packument = await fetchPackument(name, { fresh });
  return {
    versions: Object.keys(packument?.versions ?? {}),
    latest: packument?.['dist-tags']?.latest ?? null,
  };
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
    const res = await fetchRegistry(url, { headers: { Accept: 'application/json', 'cache-control': 'no-cache' } });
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
