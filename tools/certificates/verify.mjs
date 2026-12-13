#!/usr/bin/env node

// Verify the SDKWork certificate inventory for one or every coverage key.
//
// Usage:
//   node tools/certificates/verify.mjs --certs-root /etc/sdkwork/certs
//   node tools/certificates/verify.mjs --certs-root /etc/sdkwork/certs --coverage-key sdkwork.com
//   node tools/certificates/verify.mjs --certs-root /etc/sdkwork/certs --require-wildcard
//
// Checks: leaf/SAN, key match, fullchain composition, meta.json consistency,
// expiry, fixed symlinks (POSIX), and the optional wildcard requirement.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CANONICAL_FILES,
  DEFAULT_CERTS_ROOT,
  assertKeyMatches,
  listCoverageKeys,
  parseCertificate,
  readMeta,
} from './lib.mjs';

function parseArgs(argv) {
  const args = { certsRoot: DEFAULT_CERTS_ROOT, requireWildcard: false, json: false };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--certs-root') args.certsRoot = argv[++i];
    else if (arg === '--coverage-key') args.coverageKey = argv[++i];
    else if (arg === '--require-wildcard') args.requireWildcard = true;
    else if (arg === '--json') args.json = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

function usage() {
  console.log(`Usage: node tools/certificates/verify.mjs [--certs-root <dir>] [--coverage-key <key>] [--require-wildcard] [--json]

Verifies each <coverage-key>/ directory: certificate SAN, key match,
fullchain, meta.json, expiry, and fixed symlinks.`);
}

function sameSet(left, right) {
  if (left.length !== right.length) return false;
  const expected = [...right].sort();
  return [...left].sort().every((value, index) => value === expected[index]);
}

function checkFixedLinks(domainDir, errors) {
  if (process.platform === 'win32') return;
  for (const name of CANONICAL_FILES) {
    const link = path.join(domainDir, name);
    let stat;
    try {
      stat = fs.lstatSync(link);
    } catch {
      errors.push(`missing fixed ${name} link`);
      continue;
    }
    if (!stat.isSymbolicLink()) {
      errors.push(`fixed ${name} is not a symlink`);
      continue;
    }
    const target = fs.readlinkSync(link);
    if (target !== `current/${name}`) errors.push(`fixed ${name} points at ${target}, not current/${name}`);
  }
}

function verifyCoverageKey(certsRoot, coverageKey, requireWildcard) {
  const errors = [];
  const warnings = [];
  const domainDir = path.join(certsRoot, coverageKey);
  let meta;
  try {
    meta = readMeta(domainDir);
  } catch (error) {
    return { coverageKey, ok: false, errors: [`meta.json missing or invalid: ${error.message}`], warnings, info: null };
  }

  const files = {};
  for (const name of CANONICAL_FILES) {
    const file = path.join(domainDir, name);
    try {
      files[name] = fs.readFileSync(file, 'utf8');
    } catch {
      errors.push(`missing fixed ${name}`);
    }
  }
  if (errors.length > 0) return { coverageKey, ok: false, errors, warnings, info: null };

  let cert;
  try {
    cert = parseCertificate(files['cert.pem']);
    assertKeyMatches(files['cert.pem'], files['privkey.pem']);
  } catch (error) {
    return { coverageKey, ok: false, errors: [error.message], warnings, info: null };
  }

  if (!(cert.sans.includes(coverageKey) || cert.wildcards.includes(`*.${coverageKey}`))) {
    errors.push(`certificate does not cover coverage key ${coverageKey}`);
  }
  if (!sameSet(cert.sans, meta.sans ?? [])) errors.push('meta.sans does not equal the certificate SAN set');
  if (!sameSet(cert.wildcards, meta.wildcards ?? [])) errors.push('meta.wildcards does not equal the certificate wildcard set');
  if (meta.coverageKey !== coverageKey) errors.push(`meta.coverageKey ${meta.coverageKey} does not match ${coverageKey}`);
  if (meta.fingerprintSha256 !== cert.certificate.fingerprint256.replace(/:/gu, '').toLowerCase()) {
    errors.push('meta.fingerprintSha256 does not match the leaf');
  }
  if (Date.parse(meta.notAfter) !== cert.notAfter.getTime()) errors.push('meta.notAfter does not match the leaf');
  if (Date.parse(meta.notBefore) !== cert.notBefore.getTime()) errors.push('meta.notBefore does not match the leaf');

  const expectedFullchain = `${files['cert.pem'].trim()}\n${files['chain.pem'].trim()}`.trim();
  if (files['fullchain.pem'].trim() !== expectedFullchain) {
    errors.push('fullchain.pem is not cert.pem followed by chain.pem');
  }
  if (files['chain.pem'].trim() === '') warnings.push('chain.pem is empty (leaf-only import)');

  const remainingMs = cert.notAfter.getTime() - Date.now();
  const remainingDays = Math.ceil(remainingMs / 86_400_000);
  if (remainingDays < 0) errors.push(`certificate expired ${Math.abs(remainingDays)} day(s) ago`);
  if (requireWildcard && !cert.wildcards.includes(`*.${coverageKey}`)) {
    errors.push(`--require-wildcard: certificate must include SAN *.${coverageKey}`);
  }
  checkFixedLinks(domainDir, errors);

  return {
    coverageKey,
    ok: errors.length === 0,
    errors,
    warnings,
    info: {
      sans: cert.sans,
      wildcards: cert.wildcards,
      notAfter: cert.notAfter.toISOString(),
      remainingDays,
      issuer: cert.issuer,
      generation: meta.generation,
    },
  };
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    usage();
    return 0;
  }
  if (!fs.existsSync(args.certsRoot)) {
    console.error(`cert-verify: certificate root does not exist: ${args.certsRoot}`);
    return 2;
  }
  const keys = args.coverageKey ? [args.coverageKey] : listCoverageKeys(args.certsRoot);
  if (keys.length === 0) {
    console.log(`cert-verify: no coverage-key directories under ${args.certsRoot}`);
    return 0;
  }
  const results = keys.map((key) => verifyCoverageKey(args.certsRoot, key, args.requireWildcard));
  if (args.json) {
    console.log(JSON.stringify({ certsRoot: args.certsRoot, results }, null, 2));
  } else {
    for (const result of results) {
      const state = result.ok ? 'OK  ' : 'FAIL';
      const detail = result.info
        ? `${result.info.wildcards.length > 0 ? result.info.wildcards.join(',') : 'exact'}; `
          + `expires ${result.info.notAfter} (${result.info.remainingDays}d); `
          + `SANs ${result.info.sans.join(',')}`
        : '';
      console.log(`${state} ${result.coverageKey.padEnd(32)} ${detail}`);
      for (const warning of result.warnings) console.warn(`     warning: ${warning}`);
      for (const error of result.errors) console.error(`     error: ${error}`);
    }
    const failed = results.filter((result) => !result.ok).length;
    console.log(`cert-verify: ${results.length - failed}/${results.length} coverage key(s) valid`);
  }
  return results.some((result) => !result.ok) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`cert-verify: ${error.message}`);
    process.exitCode = 2;
  }
}
