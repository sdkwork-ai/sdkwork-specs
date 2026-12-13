#!/usr/bin/env node

// Validates the certificate inventory and TLS references per CERTIFICATE_SPEC.md.
//
// Usage:
//   node tools/check-certificate-standard.mjs --root <module-root>
//   node tools/check-certificate-standard.mjs --root <module-root> --certs-root /etc/sdkwork/certs
//   node tools/check-certificate-standard.mjs --root <module-root> --strict
//   node tools/check-certificate-standard.mjs --root <module-root> --json
//
// `--strict` promotes warnings (legacy layout, `key.pem`, session tickets) to
// failures; use it after the CERTIFICATE_SPEC section 10 compatibility window.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CANONICAL_ROOT = '/etc/sdkwork/certs';
const LEGACY_ROOT = '/etc/sdkwork/certs/letsencrypt';
const RETIRED_ROOTS = ['/opt/certs/letsencrypt/live', '/opt/certs'];
const CANONICAL_FILES = new Set(['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem']);
const RESERVED_FILES = new Set(['crl.pem', 'clients.pem']);
const LEGACY_FILES = new Set(['key.pem', 'server.pem']);
const META_SOURCES = new Set(['acme', 'operator', 'private-ca']);
const META_KEY_ALGORITHMS = new Set(['ecdsa-p256', 'rsa-2048', 'rsa-3072']);
const COVERAGE_KEY_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const WILDCARD_RE = /^\*\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const GENERATION_RE = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/;
const FINGERPRINT_RE = /^[0-9a-f]{64}$/;
const FORBIDDEN_CIPHER_RE = /\b(?:RC4|3DES|DES-CBC3|EXPORT|aNULL|eNULL|NULL|MD5)\b|\bDES(?:-|\b)/;
const SKIP_DIRS = new Set(['node_modules', '.git', 'target', 'dist', 'build', '.sdkwork', '.venv', '__pycache__']);
const TEXT_LIMIT = 2 * 1024 * 1024;

function parseArgs(argv) {
  const args = {
    root: null,
    scope: null,
    certsRoot: null,
    json: false,
    strict: false,
    quiet: false,
    requireWildcard: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--root') args.root = argv[i + 1];
    else if (flag === '--scope') args.scope = argv[i + 1];
    else if (flag === '--certs-root') args.certsRoot = argv[i + 1];
    else if (flag === '--json') args.json = true;
    else if (flag === '--strict') args.strict = true;
    else if (flag === '--require-wildcard') args.requireWildcard = true;
    else if (flag === '--quiet') args.quiet = true;
    else if (flag === '--help' || flag === '-h') args.help = true;
  }
  return args;
}

function usage() {
  console.log(`Usage: node tools/check-certificate-standard.mjs --root <module-root> [--scope <dir>] [--certs-root <dir>] [--require-wildcard] [--strict] [--json]

Validates certificate references, coverage-key directories, compose mounts, and
TLS policy against CERTIFICATE_SPEC.md. --scope limits the scan to one
directory (for example deployments/webserver) while keeping root-relative paths.`);
}

function walk(dir, callback, relative = '', skipAbsolute = null) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (skipAbsolute && path.resolve(full) === skipAbsolute) continue;
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(full, callback, rel, skipAbsolute);
    else if (entry.isFile()) callback(full, rel);
  }
}

function readText(file) {
  try {
    if (fs.statSync(file).size > TEXT_LIMIT) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function createReport(strict) {
  const issues = [];
  const push = (level, code, file, line, message) => {
    issues.push({ level, code, file, line, message });
  };
  return {
    issues,
    error(code, file, line, message) {
      push('error', code, file, line, message);
    },
    warn(code, file, line, message) {
      push(strict ? 'error' : 'warning', code, file, line, message);
    },
    info(code, file, line, message) {
      push('info', code, file, line, message);
    },
    get errors() {
      return issues.filter((issue) => issue.level === 'error');
    },
    get warnings() {
      return issues.filter((issue) => issue.level === 'warning');
    },
  };
}

function validateCoverageKey(key, report, file, line) {
  if (key === 'letsencrypt') {
    report.error(
      'cert.key-retired',
      file,
      line,
      'coverage key "letsencrypt" is a retired layout segment and MUST NOT name a certificate directory',
    );
    return;
  }
  if (key.startsWith('_')) {
    if (!/^_[a-z0-9]+$/u.test(key)) {
      report.error('cert.key-reserved', file, line, `reserved inventory directory "${key}" must match ^_[a-z0-9]+$`);
    }
    return;
  }
  if (!COVERAGE_KEY_RE.test(key)) {
    report.error(
      'cert.key-syntax',
      file,
      line,
      `coverage key "${key}" must be a lowercase DNS name without scheme, port, wildcard, or trailing dot (CERTIFICATE_SPEC section 3.1)`,
    );
  }
}

function validateReference(value, report, file, line, label) {
  if (typeof value !== 'string' || value.length === 0) {
    report.error('cert.ref-empty', file, line, `${label} is empty`);
    return null;
  }
  if (value.includes('\\')) {
    report.error('cert.ref-separator', file, line, `${label} uses a Windows path separator: ${value}`);
    return null;
  }
  if (value.startsWith('secret://')) {
    return { kind: 'secret', key: null, file: null };
  }
  if (value.includes('deployments/webserver/certs/')) {
    report.error(
      'cert.ref-dev-material',
      file,
      line,
      `${label} points at the retired in-repository development certificates location; `
      + `keep development material outside the repository under SDKWORK_CERTS_DIR (CERTIFICATE_SPEC section 5.5)`,
    );
    return null;
  }
  if (value.startsWith('certs://')) {
    const rest = value.slice('certs://'.length);
    const parts = rest.split('/');
    if (parts.length !== 2) {
      report.error('cert.uri-shape', file, line, `${label} must be certs://<coverage-key>/<file>: ${value}`);
      return null;
    }
    const [key, name] = parts;
    validateCoverageKey(key, report, file, line);
    validateFileName(name, key, report, file, line);
    return { kind: 'uri', key, file: name };
  }
  if (!value.startsWith('/')) {
    report.error('cert.ref-relative', file, line, `${label} must be an absolute path or certs:// reference: ${value}`);
    return null;
  }
  for (const retired of RETIRED_ROOTS) {
    if (value === retired || value.startsWith(`${retired}/`)) {
      report.error(
        'cert.ref-retired',
        file,
        line,
        `${label} uses the retired certificate root ${retired}; use ${CANONICAL_ROOT}/<coverage-key>/ (CERTIFICATE_SPEC section 10)`,
      );
      return null;
    }
  }
  if (value.startsWith(`${LEGACY_ROOT}/`)) {
    const parts = value.slice(LEGACY_ROOT.length + 1).split('/');
    report.warn(
      'cert.ref-legacy',
      file,
      line,
      `${label} uses the legacy letsencrypt/ layout; migrate to ${CANONICAL_ROOT}/<coverage-key>/ (CERTIFICATE_SPEC section 10)`,
    );
    if (parts.length >= 2) validateFileName(parts[1], parts[0], report, file, line);
    return { kind: 'legacy', key: parts[0] ?? null, file: parts[1] ?? null };
  }
  if (!value.startsWith(`${CANONICAL_ROOT}/`)) {
    report.error(
      'cert.ref-root',
      file,
      line,
      `${label} must live under ${CANONICAL_ROOT}/<coverage-key>/ or use certs://: ${value}`,
    );
    return null;
  }
  const parts = value.slice(CANONICAL_ROOT.length + 1).split('/');
  if (parts.length !== 2) {
    report.error(
      'cert.ref-depth',
      file,
      line,
      `${label} must be ${CANONICAL_ROOT}/<coverage-key>/<file>, not a nested or generation path: ${value}`,
    );
    return null;
  }
  const [key, name] = parts;
  validateCoverageKey(key, report, file, line);
  validateFileName(name, key, report, file, line);
  return { kind: 'path', key, file: name };
}

function validateFileName(name, key, report, file, line) {
  if (CANONICAL_FILES.has(name) || (key.startsWith('_') && RESERVED_FILES.has(name))) return;
  if (LEGACY_FILES.has(name)) {
    report.warn(
      'cert.file-legacy',
      file,
      line,
      `certificate file "${name}" is a legacy name; use cert.pem, chain.pem, fullchain.pem, or privkey.pem`,
    );
    return;
  }
  report.error(
    'cert.file-unknown',
    file,
    line,
    `certificate file "${name}" is not part of the canonical set (cert.pem, chain.pem, fullchain.pem, privkey.pem)`,
  );
}

function scanWebserverToml(text, rel, report) {
  const lines = text.split(/\r?\n/u);
  let currentCertificate = null;
  const seen = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const table = /^\s*\[http\.certificates\.(?:"([^"]+)"|([^\]\s]+))\]\s*$/u.exec(line);
    if (table) {
      currentCertificate = table[1] ?? table[2];
      continue;
    }
    if (/^\s*\[/u.test(line)) {
      currentCertificate = null;
      continue;
    }
    const entry = /^\s*(certFile|certKeyFile|chainFile)\s*=\s*"([^"]*)"/u.exec(line);
    if (entry) {
      const [, key, value] = entry;
      const reference = validateReference(value, report, rel, i + 1, key);
      if (!reference?.key || !currentCertificate || seen.has(currentCertificate)) continue;
      seen.add(currentCertificate);
      if (!reference.key.startsWith('_') && reference.key !== currentCertificate) {
        report.error(
          'cert.name-mismatch',
          rel,
          i + 1,
          `[http.certificates.${currentCertificate}] references directory "${reference.key}"; the certificate name must equal its coverage key (CERTIFICATE_SPEC section 4.2)`,
        );
      }
      continue;
    }
    const acme = /^\s*acme\s*=\s*"([^"]*)"/u.exec(line);
    if (!acme || !currentCertificate || seen.has(currentCertificate)) continue;
    seen.add(currentCertificate);
    if (!COVERAGE_KEY_RE.test(acme[1])) {
      report.error(
        'cert.acme-key',
        rel,
        i + 1,
        `[http.certificates.${currentCertificate}] acme value "${acme[1]}" must be a coverage key (lowercase DNS name)`,
      );
    } else if (acme[1] !== currentCertificate) {
      report.error(
        'cert.name-mismatch',
        rel,
        i + 1,
        `[http.certificates.${currentCertificate}] acme value "${acme[1]}" must equal its coverage key (CERTIFICATE_SPEC section 4.2)`,
      );
    }
  }
}

function scanNginxConf(text, rel, report) {
  const lines = text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const directive = /^\s*(ssl_certificate|ssl_certificate_key|ssl_trusted_certificate)\s+([^;\s]+)\s*;/u.exec(line);
    if (directive) {
      validateReference(directive[2], report, rel, i + 1, directive[1]);
    }
    if (/Public-Key-Pins/u.test(line)) {
      report.error(
        'tls.hpkp',
        rel,
        i + 1,
        'HPKP (Public-Key-Pins) is forbidden; RFC 7469 is deprecated (CERTIFICATE_SPEC section 7)',
      );
    }
    if (/\bssl_protocols\b/u.test(line)) {
      const tokens = line.match(/TLSv[0-9.]+|SSLv[0-9.]+/gu) ?? [];
      for (const token of tokens) {
        if (token !== 'TLSv1.2' && token !== 'TLSv1.3') {
          report.error('tls.protocol', rel, i + 1, `protocol "${token}" is forbidden; use TLSv1.2 and TLSv1.3 only`);
        }
      }
    }
    if (/\bssl_ciphers\b/u.test(line) && FORBIDDEN_CIPHER_RE.test(line)) {
      report.error('tls.cipher', rel, i + 1, 'ssl_ciphers contains a forbidden legacy suite');
    }
    if (/\bssl_session_tickets\s+on\b/u.test(line)) {
      report.warn('tls.session-tickets', rel, i + 1, 'ssl_session_tickets must be off (CERTIFICATE_SPEC section 7)');
    }
  }
}

function scanTomlTlsPolicy(text, rel, report) {
  const lines = text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*#/u.test(line)) continue;
    if (/\bPublicKeyPins\b|\bpublicKeyPins\b/u.test(line)) {
      report.error('tls.hpkp', rel, i + 1, 'certificate pinning is forbidden in generated TLS configuration');
    }
    const protocols = /^\s*protocols\s*=\s*\[([^\]]*)\]/u.exec(line);
    if (protocols) {
      for (const token of protocols[1].match(/"[^"]+"/gu) ?? []) {
        const value = token.slice(1, -1);
        if (value !== 'TLSv1.2' && value !== 'TLSv1.3') {
          report.error('tls.protocol', rel, i + 1, `protocol "${value}" is forbidden; use TLSv1.2 and TLSv1.3 only`);
        }
      }
    }
    if (/\bsessionTickets\s*=\s*true\b/u.test(line)) {
      report.warn('tls.session-tickets', rel, i + 1, 'session tickets must be disabled (CERTIFICATE_SPEC section 7)');
    }
    if (/\bciphers\s*=/u.test(line) && FORBIDDEN_CIPHER_RE.test(line)) {
      report.error('tls.cipher', rel, i + 1, 'cipher list contains a forbidden legacy suite');
    }
  }
}

function scanCompose(text, rel, report) {
  const lines = text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const env = /^\s*SDKWORK_CERTS_DIR:\s*["']?([^"'\s#]+)/u.exec(line);
    if (env && !env[1].includes('${')) {
      if (path.posix.normalize(env[1]) !== CANONICAL_ROOT) {
        report.error(
          'compose.certs-dir',
          rel,
          i + 1,
          `SDKWORK_CERTS_DIR must be ${CANONICAL_ROOT} in a public deployment: ${env[1]}`,
        );
      }
    }
    const mount = /^\s*-\s*([^:\s]+):(\/etc\/sdkwork\/certs(?:\/[^\s:]*)?)(?::([a-z,]+))?\s*$/u.exec(line);
    if (!mount) continue;
    const [, source, target, options = ''] = mount;
    if (target !== CANONICAL_ROOT) {
      report.error(
        'compose.mount-nested',
        rel,
        i + 1,
        `mount the inventory root ${CANONICAL_ROOT}, not a domain or generation subdirectory: ${target}`,
      );
    }
    if (source !== CANONICAL_ROOT && !source.includes('${')) {
      report.error(
        'compose.mount-source',
        rel,
        i + 1,
        `certificate source must be ${CANONICAL_ROOT}: ${source}`,
      );
    }
    if (!options.split(',').includes('ro')) {
      report.error('compose.mount-rw', rel, i + 1, `certificate mount must be read-only (append :ro): ${line.trim()}`);
    }
  }
}

function validateInventory(certsRoot, report, options = {}) {
  let directories;
  try {
    directories = fs.readdirSync(certsRoot, { withFileTypes: true });
  } catch {
    report.error('inventory.missing', certsRoot, 0, `certificate inventory root does not exist: ${certsRoot}`);
    return 0;
  }
  let count = 0;
  for (const entry of directories) {
    if (!entry.isDirectory()) continue;
    const key = entry.name;
    if (key.startsWith('_')) continue;
    count += 1;
    const domainDir = path.join(certsRoot, key);
    validateCoverageKey(key, report, `${certsRoot}/${key}`, 0);
    const metaPath = path.join(domainDir, 'meta.json');
    if (!fs.existsSync(metaPath)) {
      report.error('inventory.meta-missing', metaPath, 0, 'missing meta.json');
      continue;
    }
    const metaText = readText(metaPath);
    let meta;
    try {
      meta = JSON.parse(metaText ?? '');
    } catch {
      report.error('inventory.meta-json', metaPath, 0, 'meta.json is not valid JSON');
      continue;
    }
    if (meta.schemaVersion !== 1) report.error('inventory.meta-version', metaPath, 0, 'schemaVersion must be 1');
    if (meta.coverageKey !== key) {
      report.error(
        'inventory.meta-key',
        metaPath,
        0,
        `coverageKey "${meta.coverageKey}" must equal its directory "${key}"`,
      );
    }
    if (typeof meta.generation !== 'string' || !GENERATION_RE.test(meta.generation)) {
      report.error('inventory.generation', metaPath, 0, 'generation must match <YYYYMMDDTHHMMSSZ>-<8 hex>');
    }
    if (typeof meta.fingerprintSha256 !== 'string' || !FINGERPRINT_RE.test(meta.fingerprintSha256)) {
      report.error('inventory.fingerprint', metaPath, 0, 'fingerprintSha256 must be 64 lowercase hex characters');
    }
    if (!Array.isArray(meta.sans) || meta.sans.length === 0) {
      report.error('inventory.sans', metaPath, 0, 'sans must contain at least one name');
    }
    if (!Array.isArray(meta.wildcards)) {
      report.error('inventory.wildcards', metaPath, 0, 'wildcards must be an array');
    } else {
      for (const wildcard of meta.wildcards) {
        if (typeof wildcard !== 'string' || !WILDCARD_RE.test(wildcard)) {
          report.error('inventory.wildcard-syntax', metaPath, 0, `invalid wildcard SAN "${wildcard}"`);
        } else if (wildcard.slice(2) !== key) {
          report.error(
            'inventory.wildcard-key',
            metaPath,
            0,
            `wildcard "${wildcard}" must be stored under coverage key "${wildcard.slice(2)}"`,
          );
        }
      }
    }
    if (
      options.requireWildcard
      && (!Array.isArray(meta.wildcards) || !meta.wildcards.includes(`*.${key}`))
    ) {
      report.error(
        'inventory.wildcard-required',
        metaPath,
        0,
        `--require-wildcard: meta.wildcards must include "*.${key}"`,
      );
    }
    for (const field of ['source', 'ca', 'keyAlgorithm', 'notBefore', 'notAfter', 'issuedAt', 'renewAfter', 'owner']) {
      if (typeof meta[field] !== 'string' || meta[field].trim() === '') {
        report.error('inventory.meta-field', metaPath, 0, `missing required string field "${field}"`);
      }
    }
    if (typeof meta.source === 'string' && !META_SOURCES.has(meta.source)) {
      report.error('inventory.meta-source', metaPath, 0, `source "${meta.source}" must be acme, operator, or private-ca`);
    }
    if (typeof meta.keyAlgorithm === 'string' && !META_KEY_ALGORITHMS.has(meta.keyAlgorithm)) {
      report.error(
        'inventory.meta-key-algorithm',
        metaPath,
        0,
        `keyAlgorithm "${meta.keyAlgorithm}" must be ecdsa-p256, rsa-2048, or rsa-3072`,
      );
    }
    for (const field of ['notBefore', 'notAfter', 'issuedAt', 'renewAfter']) {
      if (typeof meta[field] === 'string' && !Number.isFinite(Date.parse(meta[field]))) {
        report.error('inventory.meta-date', metaPath, 0, `${field} must be an ISO-8601 date-time`);
      }
    }
    if (meta.renewBeforeDays !== undefined && !Number.isInteger(meta.renewBeforeDays)) {
      report.error('inventory.meta-renew-before', metaPath, 0, 'renewBeforeDays must be an integer');
    }
    const currentPath = path.join(domainDir, 'current');
    let currentTarget = null;
    try {
      currentTarget = fs.readlinkSync(currentPath);
    } catch {
      report.error('inventory.current-missing', currentPath, 0, 'missing current symlink');
    }
    if (currentTarget !== null && !currentTarget.includes(meta.generation)) {
      report.error(
        'inventory.current-mismatch',
        currentPath,
        0,
        `current points at "${currentTarget}" but meta.json records "${meta.generation}"`,
      );
    }
    for (const name of CANONICAL_FILES) {
      const link = path.join(domainDir, name);
      let stat;
      try {
        stat = fs.lstatSync(link);
      } catch {
        report.error('inventory.link-missing', link, 0, `missing fixed ${name} link`);
        continue;
      }
      if (process.platform === 'win32') continue;
      if (!stat.isSymbolicLink()) {
        report.error('inventory.link-type', link, 0, `fixed ${name} must be a symlink through current`);
        continue;
      }
      let target;
      try {
        target = fs.readlinkSync(link);
      } catch {
        report.error('inventory.link-target', link, 0, `cannot read the fixed ${name} link`);
        continue;
      }
      if (target !== `current/${name}`) {
        report.error('inventory.link-target', link, 0, `fixed ${name} must point at current/${name}, not "${target}"`);
      }
    }
    for (const name of CANONICAL_FILES) {
      const file = path.join(domainDir, 'versions', meta.generation, name);
      if (!fs.existsSync(file)) {
        report.error('inventory.file-missing', file, 0, `missing ${name} in the active generation`);
      }
    }
    const privkey = path.join(domainDir, 'versions', meta.generation, 'privkey.pem');
    if (fs.existsSync(privkey) && process.platform !== 'win32') {
      const mode = fs.statSync(privkey).mode & 0o777;
      if (mode === 0o640 || mode === 0o600) {
        if (mode === 0o600) {
          report.warn(
            'inventory.key-mode',
            privkey,
            0,
            'privkey.pem is 0600; the edge group 0640 is the canonical mode',
          );
        }
      } else {
        report.error(
          'inventory.key-mode',
          privkey,
          0,
          `privkey.pem mode ${mode.toString(8)} must be 0640 root:sdkwork`,
        );
      }
    }
  }
  return count;
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    usage();
    process.exit(0);
  }
  const root = path.resolve(args.root ?? process.cwd());
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    console.error(`check-certificate-standard: refusing to report success: not a directory: ${root}`);
    process.exit(2);
  }
  const scope = args.scope ? path.resolve(root, args.scope) : root;
  if (!fs.existsSync(scope) || !fs.statSync(scope).isDirectory()) {
    console.error(`check-certificate-standard: scope is not a directory: ${scope}`);
    process.exit(2);
  }
  const scopeRelative = path.relative(root, scope).split(path.sep).join('/');

  const report = createReport(args.strict);
  const counts = { webserverToml: 0, nginxConf: 0, compose: 0, inventory: 0 };
  const certsRootAbsolute = args.certsRoot ? path.resolve(args.certsRoot) : null;
  const skipCertsRoot = certsRootAbsolute && certsRootAbsolute.startsWith(`${root}${path.sep}`)
    ? certsRootAbsolute
    : null;

  walk(scope, (full, rel) => {
    if (rel.endsWith('.toml') && rel.includes('deployments/')) {
      const text = readText(full);
      if (text === null) return;
      counts.webserverToml += 1;
      scanWebserverToml(text, rel, report);
      scanTomlTlsPolicy(text, rel, report);
      return;
    }
    if (rel.endsWith('.conf')) {
      const text = readText(full);
      if (text === null) return;
      counts.nginxConf += 1;
      scanNginxConf(text, rel, report);
      return;
    }
    if (/(?:^|\/)docker-compose[^/]*\.ya?ml$/u.test(rel) || /(?:^|\/)compose\/[^/]*\.ya?ml$/u.test(rel)) {
      const text = readText(full);
      if (text === null) return;
      counts.compose += 1;
      scanCompose(text, rel, report);
      return;
    }
    if (/\.(?:pem|key|crt)$/u.test(rel)) {
      const text = readText(full);
      if (text && /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/u.test(text)) {
        report.error(
          'material.private-key',
          rel,
          0,
          'private key material must never be committed or packaged; the inventory lives under /etc/sdkwork/certs and development material outside the repository (CERTIFICATE_SPEC sections 2 and 5.5)',
        );
      }
    }
  }, scopeRelative, skipCertsRoot);

  if (args.certsRoot) {
    const certsRoot = path.resolve(args.certsRoot);
    if (!fs.existsSync(certsRoot)) {
      console.error(`check-certificate-standard: certificate inventory root does not exist: ${certsRoot}`);
      process.exit(2);
    }
    counts.inventory = validateInventory(certsRoot, report, {
      requireWildcard: args.requireWildcard,
    });
  }

  const errors = report.errors;
  const warnings = report.warnings;
  const carriers = counts.webserverToml + counts.nginxConf + counts.compose + counts.inventory;

  if (args.json) {
    console.log(JSON.stringify({ ok: errors.length === 0, root, counts, issues: report.issues }, null, 2));
  } else {
    if (!args.quiet) {
      for (const issue of report.issues) {
        const location = issue.line > 0 ? `${issue.file}:${issue.line}` : issue.file;
        const text = `${issue.level}: ${location} [${issue.code}] ${issue.message}`;
        if (issue.level === 'error') console.error(text);
        else if (issue.level === 'warning') console.warn(text);
        else console.log(text);
      }
      if (carriers === 0) {
        console.log(`notice: no certificate carriers found under ${root}`);
      }
      console.log(
        `check-certificate-standard: ${counts.webserverToml} webserver toml, ${counts.nginxConf} nginx conf, `
        + `${counts.compose} compose file(s), ${counts.inventory} inventory director(ies), `
        + `${errors.length} error(s), ${warnings.length} warning(s)`,
      );
    }
  }

  process.exit(errors.length > 0 ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
