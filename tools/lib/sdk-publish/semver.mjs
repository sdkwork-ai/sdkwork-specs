/**
 * Minimal semver helper for publish preflight checks.
 *
 * Only the range shapes used by SDKWork package manifests are supported:
 *   exact ("1.2.3"), caret ("^1.2.3"), tilde ("~1.2.3"),
 *   comparators (">=1.0.0 <2.0.0", ">", "<=", "<", "="), "*" / "latest",
 *   and "||" unions. Build metadata is ignored; prerelease ordering is
 *   approximated by comparing the numeric core and ignoring the suffix.
 */

/**
 * @param {string} value
 * @returns {{ major: number, minor: number, patch: number, pre: string } | null}
 */
export function parseVersion(value) {
  const raw = String(value ?? '').trim().replace(/^v/i, '').split('+')[0];
  const match = raw.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-(.+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2] ?? 0),
    patch: Number(match[3] ?? 0),
    pre: match[4] ?? '',
  };
}

/**
 * @param {{ major:number, minor:number, patch:number }} a
 * @param {{ major:number, minor:number, patch:number }} b
 * @returns {number}
 */
export function compareCore(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

/**
 * @param {ReturnType<typeof parseVersion>} version
 * @param {string} range
 * @returns {boolean}
 */
export function satisfies(version, range) {
  const v = typeof version === 'string' ? parseVersion(version) : version;
  if (!v) return false;
  const rawRange = String(range ?? '').trim();
  if (!rawRange || rawRange === '*' || rawRange === 'latest') return true;

  for (const clause of rawRange.split('||')) {
    if (satisfiesClause(v, clause.trim())) return true;
  }
  return false;
}

/**
 * @param {{ major:number, minor:number, patch:number }} v
 * @param {string} clause
 */
function satisfiesClause(v, clause) {
  if (!clause) return false;
  const tokens = clause.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  for (const token of tokens) {
    if (!satisfiesToken(v, token)) return false;
  }
  return true;
}

/**
 * @param {{ major:number, minor:number, patch:number }} v
 * @param {string} token
 */
function satisfiesToken(v, token) {
  if (token === '*' || token === 'latest' || token === 'x' || token === 'X') return true;

  if (token.startsWith('^')) {
    const base = parseVersion(token.slice(1));
    if (!base) return false;
    if (compareCore(v, base) < 0) return false;
    if (base.major > 0) return v.major === base.major;
    if (base.minor > 0) return v.major === 0 && v.minor === base.minor;
    return v.major === 0 && v.minor === 0 && v.patch === base.patch;
  }

  if (token.startsWith('~')) {
    const base = parseVersion(token.slice(1));
    if (!base) return false;
    if (compareCore(v, base) < 0) return false;
    return v.major === base.major && v.minor === base.minor;
  }

  const comparator = token.match(/^(>=|<=|>|<|=)?(.+)$/);
  if (!comparator) return false;
  const op = comparator[1] ?? '=';
  const base = parseVersion(comparator[2]);
  if (!base) return false;
  const order = compareCore(v, base);
  switch (op) {
    case '>=': return order >= 0;
    case '<=': return order <= 0;
    case '>': return order > 0;
    case '<': return order < 0;
    default: return order === 0;
  }
}

/**
 * Whether `version` is strictly greater than every version in `versions`.
 * @param {string} version
 * @param {string[]} versions
 */
export function isNewerThanAll(version, versions) {
  const v = parseVersion(version);
  if (!v) return false;
  for (const other of versions) {
    const o = parseVersion(other);
    if (o && compareCore(v, o) <= 0) return false;
  }
  return true;
}
