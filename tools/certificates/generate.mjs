#!/usr/bin/env node

// Generate a certificate into the SDKWork inventory.
//
// Modes:
//   --ca acme          ACME via lego (wildcard uses dns-01)
//   --ca self-signed   local development CA + leaf (never for production)
//   --ca private-ca    sign with an existing private CA
//   --import-dir DIR   import fullchain.pem + privkey.pem (or cert.pem + chain.pem)
//
// Usage:
//   node tools/certificates/generate.mjs --domain '*.sdkwork.com' --ca acme \
//     --email ops@example.com --dns-provider cloudflare --certs-root /etc/sdkwork/certs
//
//   node tools/certificates/generate.mjs --domain '*.example.com' --ca self-signed \
//     --certs-root "$HOME/.sdkwork/certs"
//
// The tool never runs ACME in a container and never overwrites an existing
// generation; every issuance publishes a new `versions/<generation>/`.

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_CERTS_ROOT,
  commandExists,
  createCsr,
  createSelfSignedCa,
  fail,
  generatePrivateKey,
  normalizeDomain,
  parseCertificate,
  publishGeneration,
  readLegoOutput,
  signWithCa,
  splitFullchain,
  tempDir,
} from './lib.mjs';

function parseArgs(argv) {
  const args = {
    ca: 'acme',
    certsRoot: DEFAULT_CERTS_ROOT,
    days: 90,
    includeApex: true,
    keyType: 'ec',
    owner: '',
    dryRun: false,
    reload: false,
    staging: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--domain') args.domain = argv[++i];
    else if (arg === '--email') args.email = argv[++i];
    else if (arg === '--ca') args.ca = argv[++i];
    else if (arg === '--certs-root') args.certsRoot = argv[++i];
    else if (arg === '--key-type') args.keyType = argv[++i];
    else if (arg === '--days') args.days = Number(argv[++i]);
    else if (arg === '--owner') args.owner = argv[++i];
    else if (arg === '--dns-provider') args.dnsProvider = argv[++i];
    else if (arg === '--webroot') args.webroot = argv[++i];
    else if (arg === '--ca-cert') args.caCert = argv[++i];
    else if (arg === '--ca-key') args.caKey = argv[++i];
    else if (arg === '--import-dir') args.importDir = argv[++i];
    else if (arg === '--reload') args.reload = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--staging') args.staging = true;
    else if (arg === '--no-apex') args.includeApex = false;
    else fail(`unknown argument: ${arg}`);
  }
  return args;
}

function usage() {
  console.log(`Usage: node tools/certificates/generate.mjs --domain <name> [options]

Generate a certificate into /etc/sdkwork/certs/<coverage-key>/.

  --domain <name>        exact host (api.example.com) or wildcard (*.example.com)
  --ca <mode>            acme | self-signed | private-ca (default: acme)
  --email <address>      ACME account email (required for --ca acme)
  --dns-provider <name>  lego DNS provider for a wildcard (example: cloudflare, manual)
  --webroot <dir>        http-01 webroot for an exact host (default: /var/lib/sdkwork/acme)
  --certs-root <dir>     inventory root (default: $SDKWORK_CERTS_DIR or /etc/sdkwork/certs)
  --key-type <ec|rsa>    leaf key type (default: ec)
  --days <n>             leaf lifetime for self-signed/private-ca (default: 90)
  --ca-cert <file>       private CA certificate (default: <certs-root>/_ca/chain.pem)
  --ca-key <file>        private CA key (default: <certs-root>/_ca/ca.key)
  --import-dir <dir>     import fullchain.pem + privkey.pem (or cert.pem + chain.pem)
  --no-apex              do not add the wildcard suffix (example.com) as a SAN
  --owner <name>         meta.json owner (default: current OS user)
  --reload               run sdkwork-webserver tls reload after publishing
  --staging              use the Let's Encrypt staging directory
  --dry-run              print the plan without writing the inventory
  --help                 show this help

A wildcard certificate MUST use dns-01. The certificate is published through a
new immutable generation and one atomic rename of <coverage-key>/current.`);
}

function keyAlgorithmFor(keyPem) {
  const key = crypto.createPrivateKey(keyPem);
  if (key.asymmetricKeyType === 'rsa') {
    return key.asymmetricKeyDetails?.modulusLength === 3072 ? 'rsa-3072' : 'rsa-2048';
  }
  if (key.asymmetricKeyType === 'ec') return 'ecdsa-p256';
  fail(`unsupported private key type: ${key.asymmetricKeyType}`);
}

function issueSelfSigned({ domain, args, workdir }) {
  // A dry run must not create state under the real inventory root.
  const caDirectory = args.dryRun ? path.join(workdir, '_ca') : path.join(args.certsRoot, '_ca');
  const ca = createSelfSignedCa(caDirectory);
  const keyPath = generatePrivateKey(workdir, args.keyType);
  const { csrPath } = createCsr({ directory: workdir, keyPath, sans: domain.sans, keyType: args.keyType });
  const certPath = path.join(workdir, 'cert.pem');
  signWithCa({
    directory: workdir,
    csrPath,
    caCertPath: ca.caCertPath,
    caKeyPath: ca.caKeyPath,
    sans: domain.sans,
    days: args.days,
    keyType: args.keyType,
    certPath,
  });
  return {
    certPem: fs.readFileSync(certPath, 'utf8'),
    keyPem: fs.readFileSync(keyPath, 'utf8'),
    chainPem: fs.readFileSync(ca.caCertPath, 'utf8'),
    source: 'operator',
    ca: 'local-dev',
    caCreated: ca.created,
  };
}

function issuePrivateCa({ domain, args, workdir }) {
  const caCertPath = args.caCert ?? path.join(args.certsRoot, '_ca', 'chain.pem');
  const caKeyPath = args.caKey ?? path.join(args.certsRoot, '_ca', 'ca.key');
  if (!fs.existsSync(caCertPath)) fail(`private CA certificate not found: ${caCertPath}`);
  if (!fs.existsSync(caKeyPath)) fail(`private CA key not found: ${caKeyPath}`);
  const keyPath = generatePrivateKey(workdir, args.keyType);
  const { csrPath } = createCsr({ directory: workdir, keyPath, sans: domain.sans, keyType: args.keyType });
  const certPath = path.join(workdir, 'cert.pem');
  signWithCa({
    directory: workdir,
    csrPath,
    caCertPath,
    caKeyPath,
    sans: domain.sans,
    days: args.days,
    keyType: args.keyType,
    certPath,
  });
  return {
    certPem: fs.readFileSync(certPath, 'utf8'),
    keyPem: fs.readFileSync(keyPath, 'utf8'),
    chainPem: fs.readFileSync(caCertPath, 'utf8'),
    source: 'private-ca',
    ca: 'private-ca',
  };
}

function legoCommand({ domain, args, workdir }) {
  const command = ['lego', '--path', workdir, '--accept-tos', '--email', args.email];
  if (args.staging) {
    command.push('--server', 'https://acme-staging-v02.api.letsencrypt.org/directory');
  }
  command.push('--key-type', args.keyType === 'ec' ? 'ec256' : 'rsa2048');
  for (const name of domain.sans) command.push('--domains', name);
  if (domain.wildcard) {
    const provider = args.dnsProvider ?? 'manual';
    command.push('--dns', provider);
  } else {
    const webroot = args.webroot ?? '/var/lib/sdkwork/acme';
    if (!args.dryRun && !fs.existsSync(webroot)) fail(`http-01 webroot does not exist: ${webroot}`);
    command.push('--http', '--http.webroot', webroot);
  }
  command.push('run');
  return command;
}

function issueAcme({ domain, args, workdir }) {
  if (!args.email) fail('--email is required for --ca acme');
  const command = legoCommand({ domain, args, workdir });
  if (args.dryRun) {
    console.log(`dry-run: ${command.map((part) => (part.includes(' ') ? `'${part}'` : part)).join(' ')}`);
    return { dryRun: true };
  }
  if (!commandExists('lego')) {
    fail('lego is not installed; install it (https://go-acme.github.io/lego/) or use '
      + '--ca self-signed, --ca private-ca, or --import-dir');
  }
  const result = spawnSync(command[0], command.slice(1), { stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) fail(`lego failed with exit code ${result.status ?? 'signal'}`);
  const output = readLegoOutput(workdir);
  return {
    ...output,
    source: 'acme',
    ca: args.staging ? 'letsencrypt-staging' : 'letsencrypt',
    acmeProfile: args.staging ? 'letsencrypt-staging' : 'letsencrypt',
  };
}

function importCertificate({ args }) {
  const directory = args.importDir;
  if (!fs.existsSync(directory)) fail(`--import-dir does not exist: ${directory}`);
  const fullchainPath = path.join(directory, 'fullchain.pem');
  const certPath = path.join(directory, 'cert.pem');
  const chainPath = path.join(directory, 'chain.pem');
  const keyPath = path.join(directory, 'privkey.pem');
  if (!fs.existsSync(keyPath)) fail(`missing privkey.pem in ${directory}`);
  let certPem;
  let chainPem = '';
  if (fs.existsSync(fullchainPath)) {
    ({ certPem, chainPem } = splitFullchain(fs.readFileSync(fullchainPath, 'utf8')));
  } else if (fs.existsSync(certPath)) {
    certPem = fs.readFileSync(certPath, 'utf8');
    if (fs.existsSync(chainPath)) chainPem = fs.readFileSync(chainPath, 'utf8');
  } else {
    fail(`missing fullchain.pem or cert.pem in ${directory}`);
  }
  return {
    certPem,
    keyPem: fs.readFileSync(keyPath, 'utf8'),
    chainPem,
    source: 'operator',
    ca: 'imported',
  };
}

function reloadEdge(coverageKey) {
  if (!commandExists('sdkwork-webserver')) {
    console.log(`reload skipped: sdkwork-webserver is not on PATH; run `
      + `\`sdkwork-webserver tls reload --coverage-key ${coverageKey}\` on the host`);
    return;
  }
  const result = spawnSync('sdkwork-webserver', ['tls', 'reload', '--coverage-key', coverageKey], {
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.status !== 0) fail(`sdkwork-webserver tls reload failed with exit code ${result.status}`);
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    usage();
    return 0;
  }
  if (!args.domain) fail('--domain is required');
  if (!['acme', 'self-signed', 'private-ca'].includes(args.ca) && !args.importDir) {
    fail('--ca must be acme, self-signed, or private-ca (or use --import-dir)');
  }
  if (!Number.isInteger(args.days) || args.days < 1 || args.days > 3650) fail('--days must be 1..3650');

  const domain = normalizeDomain(args.domain, { includeApex: args.includeApex });
  if (!args.importDir && domain.wildcard && args.ca === 'acme' && !args.dnsProvider && !args.dryRun) {
    fail('a wildcard ACME certificate requires --dns-provider (for example: cloudflare, manual)');
  }
  if (!args.importDir && domain.wildcard && args.ca === 'acme' && args.dnsProvider === undefined) {
    args.dnsProvider = 'manual';
  }

  const workdir = tempDir();
  let material;
  if (args.importDir) {
    material = importCertificate({ args });
  } else if (args.ca === 'self-signed') {
    material = issueSelfSigned({ domain, args, workdir });
  } else if (args.ca === 'private-ca') {
    material = issuePrivateCa({ domain, args, workdir });
  } else {
    material = issueAcme({ domain, args, workdir });
    if (material.dryRun) return 0;
  }

  const keyAlgorithm = keyAlgorithmFor(material.keyPem);
  const owner = args.owner || os.userInfo().username || 'operator';
  const plan = publishGeneration({
    certsRoot: args.certsRoot,
    coverageKey: domain.coverageKey,
    certPem: material.certPem,
    chainPem: material.chainPem,
    keyPem: material.keyPem,
    source: material.source,
    ca: material.ca,
    keyAlgorithm,
    owner,
    reloadHook: args.reload ? 'host' : undefined,
    acmeProfile: material.acmeProfile,
    dryRun: args.dryRun,
  });

  const cert = parseCertificate(material.certPem);
  const label = args.dryRun ? 'would issue' : 'issued';
  console.log(`${label} ${domain.coverageKey} generation ${plan.generation}`);
  console.log(`  certificate : ${path.join(plan.domainDir, 'fullchain.pem')}`);
  console.log(`  SANs        : ${cert.sans.join(', ')}`);
  console.log(`  wildcard    : ${cert.wildcards.length > 0 ? cert.wildcards.join(', ') : 'no'}`);
  console.log(`  expires     : ${cert.notAfter.toISOString()}`);
  console.log(`  next renew  : ${plan.meta.renewAfter}`);
  if (material.caCreated) {
    console.log('  CA          : created a local development CA under _ca/ (development use only)');
  }
  if (!args.dryRun && args.reload) reloadEdge(domain.coverageKey);
  if (!args.dryRun && !args.reload) {
    console.log(`  reload      : sdkwork-webserver tls reload --coverage-key ${domain.coverageKey}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    if (error.isUserError) {
      console.error(`cert-generate: ${error.message}`);
      process.exitCode = 2;
    } else {
      console.error(error?.stack ?? error);
      process.exitCode = 1;
    }
  }
}
