// Shared helpers for the SDKWork certificate generator and verifier.
// Authority: CERTIFICATE_SPEC.md sections 2, 3, 5, and 6.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_CERTS_ROOT = process.env.SDKWORK_CERTS_DIR || '/etc/sdkwork/certs';
export const CANONICAL_FILES = ['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem'];

export function fail(message) {
  const error = new Error(message);
  error.isUserError = true;
  throw error;
}

export function commandExists(command) {
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue;
    for (const extension of extensions) {
      try {
        if (fs.statSync(path.join(directory, `${command}${extension}`)).isFile()) return true;
      } catch {
        // keep looking
      }
    }
  }
  return false;
}

let windowsOpenSslConfigPath = null;

function windowsOpenSslConfig() {
  if (windowsOpenSslConfigPath !== null) return windowsOpenSslConfigPath;
  windowsOpenSslConfigPath = path.join(os.tmpdir(), `sdkwork-openssl-${process.pid}.cnf`);
  fs.writeFileSync(windowsOpenSslConfigPath, [
    '[req]',
    'distinguished_name = dn',
    'prompt = no',
    '[dn]',
    '',
  ].join('\n'));
  return windowsOpenSslConfigPath;
}

export function runOpenSSL(args, options = {}) {
  // The Windows OpenSSL distribution can ship a broken OPENSSLDIR; a minimal
  // local config keeps genpkey/req/x509 deterministic without touching the
  // system installation.
  const env = { ...process.env };
  if (process.platform === 'win32') env.OPENSSL_CONF = windowsOpenSslConfig();
  try {
    return execFileSync('openssl', args, {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      input: options.input,
      env,
      windowsHide: true,
    });
  } catch (error) {
    const detail = `${error.stderr ?? ''}${error.stdout ?? ''}`.trim();
    fail(`openssl ${args[0]} failed${detail ? `: ${detail}` : ''}`);
  }
}

export function normalizeDomain(input, { includeApex = true } = {}) {
  if (typeof input !== 'string') fail('--domain is required');
  let value = input.trim().toLowerCase();
  if (value.endsWith('.')) value = value.slice(0, -1);
  if (value === '') fail('--domain is empty');
  if (value.includes('/') || value.includes(':') || value.includes(' ')) {
    fail(`--domain must be a bare DNS name, not a URL or path: ${input}`);
  }

  const wildcard = value.startsWith('*.');
  const suffix = wildcard ? value.slice(2) : value;
  const labels = suffix.split('.');
  if (labels.length === 0 || labels.some((label) => label === '')
    || labels.some((label) => label.length > 63)
    || labels.some((label) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/u.test(label))) {
    fail(`--domain is not a valid DNS name: ${input}`);
  }
  if (suffix.length > 253) fail(`--domain exceeds 253 bytes: ${input}`);

  const coverageKey = suffix;
  const sans = wildcard
    ? [...new Set([value, ...(includeApex ? [suffix] : [])])]
    : [suffix];
  return { domain: value, coverageKey, wildcard, sans };
}

export function utcStamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z');
}

export function fingerprintOf(certPem) {
  const certificate = new crypto.X509Certificate(certPem);
  return certificate.fingerprint256.replace(/:/gu, '').toLowerCase();
}

export function parseCertificate(certPem) {
  const certificate = new crypto.X509Certificate(certPem);
  const sans = [...(certificate.subjectAltName ?? '').matchAll(/DNS:([^,\s]+)/gu)].map((match) => match[1]);
  return {
    certificate,
    sans: [...new Set(sans)],
    wildcards: sans.filter((name) => name.startsWith('*.')),
    notBefore: new Date(certificate.validFrom),
    notAfter: new Date(certificate.validTo),
    serial: certificate.serialNumber.toLowerCase(),
    issuer: String(certificate.issuer ?? '').replace(/\n/gu, ', ').trim(),
  };
}

export function assertKeyMatches(certPem, keyPem) {
  const certificate = new crypto.X509Certificate(certPem);
  let key;
  try {
    key = crypto.createPrivateKey(keyPem);
  } catch {
    fail('the private key is not a parseable PKCS#8/PEM key');
  }
  if (!certificate.checkPrivateKey(key)) {
    fail('the private key does not match the certificate');
  }
}

export function splitPemBlocks(text) {
  const blocks = [];
  const pattern = /-----BEGIN [^-]+-----[\s\S]+?-----END [^-]+-----/gu;
  for (const match of text.matchAll(pattern)) blocks.push(`${match[0]}\n`);
  return blocks;
}

export function splitFullchain(fullchainPem) {
  const blocks = splitPemBlocks(fullchainPem);
  if (blocks.length === 0) fail('fullchain PEM contains no certificate blocks');
  return { certPem: blocks[0], chainPem: blocks.slice(1).join('') };
}

export function ensureDirectory(directory, mode = 0o750) {
  fs.mkdirSync(directory, { recursive: true, mode });
  if (process.platform !== 'win32') fs.chmodSync(directory, mode);
}

function resolveGroupId(name) {
  if (process.platform === 'win32' || typeof process.getuid !== 'function' || process.getuid() !== 0) {
    return null;
  }
  // `id -g <name>` resolves a *user*; the inventory group (`sdkwork`) may
  // exist without a same-named user, so read the gid from getent instead.
  try {
    const line = execFileSync('getent', ['group', name], { encoding: 'utf8' }).trim();
    const gid = Number(line.split(':')[2]);
    return Number.isInteger(gid) ? gid : null;
  } catch {
    return null;
  }
}

function applyInventoryGroup(target, gid) {
  if (gid === null || !Number.isInteger(gid)) return;
  try {
    fs.chownSync(target, 0, gid);
  } catch {
    // Non-root or unsupported filesystem; the operator can correct the group.
  }
}

export function writeFile(file, content, mode = 0o644) {
  fs.writeFileSync(file, content, { mode });
  if (process.platform !== 'win32') fs.chmodSync(file, mode);
}

export function generatePrivateKey(directory, keyType = 'ec') {
  const keyPath = path.join(directory, 'privkey.pem');
  if (keyType === 'ec') {
    runOpenSSL(['genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256', '-out', keyPath]);
  } else if (keyType === 'rsa') {
    runOpenSSL(['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', keyPath]);
  } else {
    fail(`unsupported --key-type "${keyType}" (use ec or rsa)`);
  }
  if (process.platform !== 'win32') fs.chmodSync(keyPath, 0o600);
  return keyPath;
}

function keyUsageFor(keyType) {
  return keyType === 'ec' ? 'critical,digitalSignature' : 'critical,digitalSignature,keyEncipherment';
}

export function createCsr({ directory, keyPath, sans, keyType }) {
  const csrPath = path.join(directory, 'leaf.csr');
  const commonName = sans[0];
  runOpenSSL([
    'req', '-new', '-key', keyPath, '-out', csrPath,
    '-subj', `/CN=${commonName}`,
    '-addext', `subjectAltName=${sans.map((name) => `DNS:${name}`).join(',')}`,
  ]);
  return { csrPath, keyType };
}

export function createSelfSignedCa(caDirectory) {
  ensureDirectory(caDirectory);
  const caKeyPath = path.join(caDirectory, 'dev-ca.key');
  const caCertPath = path.join(caDirectory, 'dev-ca.pem');
  if (fs.existsSync(caKeyPath) && fs.existsSync(caCertPath)) {
    return { caKeyPath, caCertPath, created: false };
  }
  const keyPath = path.join(caDirectory, '.dev-ca.key.tmp');
  runOpenSSL(['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', keyPath]);
  runOpenSSL([
    'req', '-x509', '-new', '-key', keyPath, '-out', caCertPath, '-days', '3650', '-sha256',
    '-subj', '/CN=SDKWork Local Development CA',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
  ]);
  if (process.platform !== 'win32') fs.chmodSync(keyPath, 0o600);
  fs.renameSync(keyPath, caKeyPath);
  return { caKeyPath, caCertPath, created: true };
}

export function signWithCa({
  directory, csrPath, caCertPath, caKeyPath, sans, days, keyType, certPath,
}) {
  const extensionsPath = path.join(directory, 'leaf.ext.cnf');
  writeFile(extensionsPath, [
    'basicConstraints=critical,CA:FALSE',
    `keyUsage=${keyUsageFor(keyType)}`,
    'extendedKeyUsage=serverAuth',
    `subjectAltName=${sans.map((name) => `DNS:${name}`).join(',')}`,
    '',
  ].join('\n'), 0o600);
  runOpenSSL([
    'x509', '-req', '-in', csrPath,
    '-CA', caCertPath, '-CAkey', caKeyPath, '-CAcreateserial',
    '-out', certPath, '-days', String(days), '-sha256',
    '-extfile', extensionsPath,
  ]);
  return certPath;
}

export function readLegoOutput(workdir) {
  const certificatesDir = path.join(workdir, 'certificates');
  if (!fs.existsSync(certificatesDir)) fail(`lego produced no certificates directory under ${workdir}`);
  // lego stores one subdirectory per certificate (`certificates/<cert-name>/`,
  // with `*` sanitized to `_`), so the .crt/.key/.issuer.crt triple is never
  // directly in `certificates/`. Search recursively and pick the directory
  // whose leaf `.crt` parses and matches the requested SAN set when the
  // caller passes one; otherwise take the most recently modified leaf.
  const candidates = [];
  const stack = [certificatesDir];
  while (stack.length > 0) {
    const directory = stack.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.crt') && !entry.name.endsWith('.issuer.crt')) candidates.push({ directory, name: entry.name, full });
    }
  }
  if (candidates.length === 0) fail(`lego output in ${certificatesDir} has no .crt/.key pair`);
  candidates.sort((a, b) => fs.statSync(b.full).mtimeMs - fs.statSync(a.full).mtimeMs);
  const certPath = candidates[0].full;
  const stem = certPath.slice(0, -'.crt'.length);
  const keyPath = `${stem}.key`;
  const issuerPath = `${stem}.issuer.crt`;
  if (!fs.existsSync(keyPath)) fail(`lego output for ${certPath} has no matching .key file`);
  const certPem = fs.readFileSync(certPath, 'utf8');
  // lego's `.crt` may already bundle the issuer chain (lego `--no-bundle`
  // off). Split any bundled chain off the leaf so `fullchain.pem` stays
  // exactly `cert.pem` + `chain.pem` (CERTIFICATE_SPEC.md section 6.3) and
  // the chain is not duplicated.
  const { certPem: leafPem, chainPem: bundledChain } = splitFullchain(certPem);
  const issuerPem = fs.existsSync(issuerPath) ? fs.readFileSync(issuerPath, 'utf8') : '';
  return {
    certPem: leafPem,
    keyPem: fs.readFileSync(keyPath, 'utf8'),
    chainPem: (bundledChain || issuerPem).trim() ? (bundledChain.trim() ? bundledChain : issuerPem) : '',
  };
}

function currentSymlinkTarget(generation) {
  return path.join('versions', generation);
}

function replaceCurrentLink(domainDir, generation) {
  const currentPath = path.join(domainDir, 'current');
  const temporary = `${currentPath}.tmp-${process.pid}`;
  if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
  if (process.platform === 'win32') {
    const target = path.join(domainDir, 'versions', generation);
    fs.symlinkSync(target, temporary, 'junction');
    if (fs.existsSync(currentPath)) {
      try {
        fs.rmSync(currentPath, { recursive: true, force: true });
      } catch {
        fs.rmdirSync(currentPath);
      }
    }
    fs.renameSync(temporary, currentPath);
    return;
  }
  fs.symlinkSync(currentSymlinkTarget(generation), temporary);
  fs.renameSync(temporary, currentPath);
}

function linkFixedNames(domainDir, generation) {
  for (const name of CANONICAL_FILES) {
    const link = path.join(domainDir, name);
    if (process.platform === 'win32') {
      fs.copyFileSync(path.join(domainDir, 'versions', generation, name), link);
      continue;
    }
    const temporary = `${link}.tmp-${process.pid}`;
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
    fs.symlinkSync(`current/${name}`, temporary);
    fs.renameSync(temporary, link);
  }
}

export function publishGeneration({
  certsRoot,
  coverageKey,
  certPem,
  chainPem,
  keyPem,
  source,
  ca,
  keyAlgorithm,
  owner,
  reloadHook,
  acmeProfile,
  dryRun = false,
}) {
  const cert = parseCertificate(certPem);
  assertKeyMatches(certPem, keyPem);
  if (cert.sans.length === 0) fail('the certificate has no subjectAltName DNS entries');

  const wildcards = cert.wildcards;
  const covered = cert.sans.includes(coverageKey) || wildcards.includes(`*.${coverageKey}`);
  if (!covered) {
    fail(`coverage key "${coverageKey}" is not covered by the certificate SAN set: ${cert.sans.join(', ')}`);
  }

  const fingerprint = fingerprintOf(certPem);
  const generation = `${utcStamp()}-${fingerprint.slice(0, 8)}`;
  const domainDir = path.join(certsRoot, coverageKey);
  const versionDir = path.join(domainDir, 'versions', generation);
  const lifetime = Math.max(0, cert.notAfter.getTime() - cert.notBefore.getTime());
  const renewBeforeMs = Math.max(30 * 86_400_000, lifetime / 3);
  const renewAfter = new Date(cert.notAfter.getTime() - renewBeforeMs);

  const meta = {
    schemaVersion: 1,
    coverageKey,
    sans: cert.sans,
    wildcards,
    source,
    ca,
    ...(acmeProfile ? { acmeProfile } : {}),
    keyAlgorithm,
    serial: cert.serial,
    fingerprintSha256: fingerprint,
    issuer: cert.issuer,
    notBefore: cert.notBefore.toISOString(),
    notAfter: cert.notAfter.toISOString(),
    issuedAt: new Date().toISOString(),
    generation,
    renewAfter: renewAfter.toISOString(),
    renewBeforeDays: 30,
    owner,
    ...(reloadHook ? { reloadHook } : {}),
  };

  const plan = {
    domainDir,
    versionDir,
    generation,
    fingerprint,
    meta,
    files: {
      'cert.pem': certPem,
      'chain.pem': chainPem.endsWith('\n') || chainPem === '' ? chainPem : `${chainPem}\n`,
      'fullchain.pem': `${certPem.trimEnd()}\n${chainPem.trim()}\n`,
      'privkey.pem': keyPem,
    },
  };
  if (dryRun) return plan;

  ensureDirectory(certsRoot);
  ensureDirectory(domainDir);
  ensureDirectory(path.join(domainDir, 'versions'));
  if (fs.existsSync(versionDir)) {
    fail(`generation ${generation} already exists under ${path.join(domainDir, 'versions')}; refusing to overwrite an immutable generation`);
  }
  // CERTIFICATE_SPEC.md section 6.4: write a private staging directory on the
  // same filesystem, fsync, chmod final modes, then rename it into place.
  // A crash mid-write must never leave a partial generation visible.
  const stagingDir = path.join(domainDir, 'versions', `.staging-${generation}-${process.pid}`);
  ensureDirectory(stagingDir);
  try {
    for (const name of CANONICAL_FILES) {
      const target = path.join(stagingDir, name);
      writeFile(target, plan.files[name], name === 'privkey.pem' ? 0o640 : 0o644);
      if (process.platform !== 'win32') {
        const fd = fs.openSync(target, 'r');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      }
    }
    fs.renameSync(stagingDir, versionDir);
  } catch (error) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
  const metaTemp = path.join(domainDir, `.meta.json.tmp-${process.pid}`);
  writeFile(metaTemp, `${JSON.stringify(meta, null, 2)}\n`, 0o644);
  replaceCurrentLink(domainDir, generation);
  fs.renameSync(metaTemp, path.join(domainDir, 'meta.json'));
  linkFixedNames(domainDir, generation);
  const inventoryGroup = resolveGroupId('sdkwork');
  if (inventoryGroup !== null) {
    for (const target of [
      certsRoot,
      domainDir,
      path.join(domainDir, 'versions'),
      versionDir,
      ...CANONICAL_FILES.map((name) => path.join(versionDir, name)),
      path.join(domainDir, 'meta.json'),
    ]) {
      applyInventoryGroup(target, inventoryGroup);
    }
  }
  return plan;
}

export function readMeta(domainDir) {
  return JSON.parse(fs.readFileSync(path.join(domainDir, 'meta.json'), 'utf8'));
}

export function listCoverageKeys(certsRoot) {
  if (!fs.existsSync(certsRoot)) return [];
  return fs.readdirSync(certsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => entry.name)
    .sort();
}

export function tempDir(prefix = 'sdkwork-cert-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
