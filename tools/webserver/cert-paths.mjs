// Canonical TLS certificate filesystem layout per CERTIFICATE_SPEC.md.

/** The single certificate inventory root on every SDKWork host. */
export const SDKWORK_CERT_ROOT = '/etc/sdkwork/certs';

/** Legacy layout kept readable during the CERTIFICATE_SPEC.md section 10 window. */
export const LEGACY_LETSENCRYPT_CERT_ROOT = '/etc/sdkwork/certs/letsencrypt';

/** Retired bootstrap path; MUST NOT appear in new configuration. */
export const RETIRED_LETSENCRYPT_CERT_ROOT = '/opt/certs/letsencrypt/live';

/** Canonical files inside one coverage-key directory. */
export const CANONICAL_CERT_FILES = Object.freeze(['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem']);

const COVERAGE_KEY_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/u;

export function isCoverageKey(value) {
  return typeof value === 'string' && value !== 'letsencrypt' && COVERAGE_KEY_RE.test(value);
}

export function certPaths(coverageKey, certRoot = SDKWORK_CERT_ROOT) {
  const base = `${certRoot}/${coverageKey}`;
  return {
    certFile: `${base}/fullchain.pem`,
    certKeyFile: `${base}/privkey.pem`,
    chainFile: `${base}/chain.pem`,
  };
}

export function certificateBlock(coverageKey, certRoot = SDKWORK_CERT_ROOT) {
  return certPaths(coverageKey, certRoot);
}

export function isRetiredCertPath(value) {
  return typeof value === 'string' && value.includes(RETIRED_LETSENCRYPT_CERT_ROOT);
}

export function isLegacyCertPath(value) {
  return typeof value === 'string' && value.startsWith(`${LEGACY_LETSENCRYPT_CERT_ROOT}/`);
}

export function isCanonicalCertPath(value) {
  if (typeof value !== 'string' || !value.startsWith(`${SDKWORK_CERT_ROOT}/`)) return false;
  const parts = value.slice(SDKWORK_CERT_ROOT.length + 1).split('/');
  if (parts.length !== 2) return false;
  const [key, file] = parts;
  const keyOk = isCoverageKey(key) || /^_[a-z0-9]+$/u.test(key);
  return keyOk && (
    CANONICAL_CERT_FILES.includes(file)
    || (key.startsWith('_') && (file === 'crl.pem' || file === 'clients.pem'))
  );
}
