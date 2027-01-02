/**
 * Automatic SemVer selection for publish runs.
 *
 * The policy is intentionally conservative and deterministic:
 *   - a local version that is unpublished and strictly newer than the registry
 *     baseline is published as-is (generation may already have bumped it);
 *   - otherwise the patch component is incremented from the highest known
 *     version until an unpublished immutable version is found.
 *
 * Registry versions are never reused or overwritten.
 */
import { compareCore, parseVersion } from './semver.mjs';
import { bumpVersion } from './util.mjs';

/**
 * @param {string} version
 * @returns {string}
 */
function normalizedCore(version) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`Invalid semantic version: ${version}`);
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

/**
 * @param {{ currentVersion: string, latestVersion?: string | null, publishedVersions?: string[] }} input
 * @returns {{ version: string, bumped: boolean, previousVersion: string }}
 */
export function resolveAutomaticVersion({ currentVersion, latestVersion = null, publishedVersions = [] }) {
  const current = parseVersion(currentVersion);
  if (!current) throw new Error(`Invalid current version: ${currentVersion}`);

  const published = new Set(publishedVersions);
  let highestPublished = parseVersion(latestVersion);
  for (const version of publishedVersions) {
    const parsed = parseVersion(version);
    if (parsed && (!highestPublished || compareCore(parsed, highestPublished) > 0)) {
      highestPublished = parsed;
    }
  }

  if (!published.has(currentVersion)
    && (!highestPublished || compareCore(current, highestPublished) > 0)) {
    return { version: currentVersion, bumped: false, previousVersion: currentVersion };
  }

  let candidate = bumpVersion(
    highestPublished
      ? `${highestPublished.major}.${highestPublished.minor}.${highestPublished.patch}`
      : normalizedCore(currentVersion),
    'patch',
  );
  let guard = 0;
  while (published.has(candidate)) {
    candidate = bumpVersion(candidate, 'patch');
    guard += 1;
    if (guard > 10000) {
      throw new Error(`Unable to find an unpublished version above ${currentVersion}`);
    }
  }

  return { version: candidate, bumped: true, previousVersion: currentVersion };
}
