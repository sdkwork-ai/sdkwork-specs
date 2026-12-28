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
    forceRenewal: false,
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
    else if (arg === '--lego-path') args.legoPath = argv[++i];
    else if (arg === '--dns-resolvers') args.dnsResolvers = argv[++i];
    else if (arg === '--dns-propagation-disable-rns') args.dnsPropagationDisableRns = true;
    else if (arg === '--webroot') args.webroot = argv[++i];
    else if (arg === '--ca-cert') args.caCert = argv[++i];
    else if (arg === '--ca-key') args.caKey = argv[++i];
    else if (arg === '--import-dir') args.importDir = argv[++i];
    else if (arg === '--reload') args.reload = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--force') args.forceRenewal = true;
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
  --dns-provider <name>  lego DNS provider for a wildcard (example: cloudflare, manual, tencentcloud)
  --lego-path <dir>      persistent lego storage (account + certificates); REQUIRED for renewal
                         reuse — a temporary path creates a fresh ACME account per issuance
  --dns-resolvers <list> lego --dns.resolvers value (comma-separated host:port list)
  --dns-propagation-disable-rns
                         skip lego's recursive-resolver propagation check (authoritative
                         check only); use when a stale TXT answer is cached at a stub resolver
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
  --force                force lego to reissue an ACME certificate that is not yet due (requires v5)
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

function legoMajorVersion() {
  const version = spawnSync('lego', ['--version'], { encoding: 'utf8' });
  if (version.error) return null;
  const versionText = `${version.stdout ?? ''}\n${version.stderr ?? ''}`;
  const match = /\b(\d+)\.\d+(?:\.\d+)?\b/u.exec(versionText);
  if (match) return Number(match[1]);

  // Distribution packages may build lego without version metadata and print
  // only "lego version dev". The run help is the stable CLI discriminator:
  // v5 exposes global flags (including --path) on the run subcommand, while
  // v4 keeps them before the subcommand and shows only run-specific flags.
  const help = spawnSync('lego', ['run', '--help'], { encoding: 'utf8' });
  if (help.error) return null;
  const helpText = `${help.stdout ?? ''}\n${help.stderr ?? ''}`;
  if (/--path(?:[=\s]|$)/mu.test(helpText)) return 5;
  if (/USAGE:\s*lego run/mu.test(helpText)) return 4;
  return null;
}

function legoCommand({ domain, args, workdir }) {
  const legoPath = args.legoPath ?? workdir;
  // lego v5 moved every flag from the global command to the `run`
  // subcommand (`lego run --path ... --email ...`) and upper-cased key
  // types; lego v4 takes global flags before `run` with lowercase key
  // types. Detect the installed major so both work; when lego is absent
  // (dry-run) print the current (v5) shape.
  const major = legoMajorVersion();
  const v5 = major === null || major >= 5;
  if (!v5 && (args.forceRenewal || args.dnsPropagationDisableRns)) {
    fail('lego v4 cannot perform this renewal: --renew-force and '
      + '--dns.propagation.disable-rns require lego v5');
  }
  const runFlags = [];
  if (args.staging) {
    runFlags.push('--server', 'https://acme-staging-v02.api.letsencrypt.org/directory');
  }
  if (args.forceRenewal) runFlags.push('--renew-force');
  // The host timer already provides the schedule jitter required by
  // CERTIFICATE_SPEC section 6.2. lego's additional long random sleep can
  // exceed the systemd unit timeout and turn a valid renewal into a failure.
  if (v5) runFlags.push('--no-random-sleep');
  runFlags.push('--key-type', args.keyType === 'ec' ? (v5 ? 'EC256' : 'ec256') : (v5 ? 'RSA2048' : 'rsa2048'));
  for (const name of domain.sans) runFlags.push('--domains', name);
  if (domain.wildcard) {
    const provider = args.dnsProvider ?? 'manual';
    runFlags.push('--dns', provider);
    if (args.dnsResolvers) runFlags.push('--dns.resolvers', args.dnsResolvers);
    if (args.dnsPropagationDisableRns) runFlags.push('--dns.propagation.disable-rns');
  } else {
    const webroot = args.webroot ?? '/var/lib/sdkwork/acme';
    if (!args.dryRun && !fs.existsSync(webroot)) fail(`http-01 webroot does not exist: ${webroot}`);
    runFlags.push('--http', '--http.webroot', webroot);
  }
  if (v5) {
    return ['lego', 'run', '--path', legoPath, '--accept-tos', '--email', args.email, ...runFlags];
  }
  const command = ['lego', '--path', legoPath, '--accept-tos', '--email', args.email, ...runFlags, 'run'];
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
  const output = readLegoOutput(args.legoPath ?? workdir);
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
  if (commandExists('sdkwork-webserver')) {
    const result = spawnSync('sdkwork-webserver', ['tls', 'reload', '--coverage-key', coverageKey], {
      stdio: 'inherit',
      windowsHide: true,
    });
    if (result.status !== 0) fail(`sdkwork-webserver tls reload failed with exit code ${result.status}`);
    return;
  }
  // CERTIFICATE_SPEC.md section 6.5 nginx-compatible sidecar row. Host nginx
  // edges (the current production edge shape) have no sdkwork-webserver
  // binary; test the configuration, then reload without dropping connections.
  if (commandExists('nginx')) {
    const tested = spawnSync('nginx', ['-t'], { stdio: 'inherit', windowsHide: true });
    if (tested.status !== 0) fail(`nginx -t failed with exit code ${tested.status}; not reloading`);
    const reloaded = spawnSync('nginx', ['-s', 'reload'], { stdio: 'inherit', windowsHide: true });
    if (reloaded.status !== 0) fail(`nginx -s reload failed with exit code ${reloaded.status}`);
    console.log(`reload: nginx -t && nginx -s reload (coverage key ${coverageKey}; verify with an SNI probe)`);
    return;
  }
  console.log(`reload skipped: neither sdkwork-webserver nor nginx is on PATH; run `
    + `\`sdkwork-webserver tls reload --coverage-key ${coverageKey}\` (or \`nginx -t && nginx -s reload\`) on the host`);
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

  const cert = parseCertificate(material.certPem);
  if (material.source === 'acme') {
    const activeCertPath = path.join(args.certsRoot, domain.coverageKey, 'cert.pem');
    if (fs.existsSync(activeCertPath)) {
      const active = parseCertificate(fs.readFileSync(activeCertPath, 'utf8')).certificate;
      if (active.fingerprint256 === cert.certificate.fingerprint256) {
        fail('lego returned the active certificate without renewing it; refusing to publish a duplicate generation');
      }
      const activePublicKey = active.publicKey.export({ type: 'spki', format: 'der' });
      const renewedPublicKey = cert.certificate.publicKey.export({ type: 'spki', format: 'der' });
      if (Buffer.compare(activePublicKey, renewedPublicKey) === 0) {
        fail('lego reused the active private key; CERTIFICATE_SPEC section 5.3 requires a new key on every renewal');
      }
    }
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
