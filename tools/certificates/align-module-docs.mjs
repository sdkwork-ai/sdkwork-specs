#!/usr/bin/env node

// Align every module under a workspace with the certificate deployment docs and
// the canonical inventory path.
//
// Usage:
//   node tools/certificates/align-module-docs.mjs --workspace D:\sdkwork-space
//   node tools/certificates/align-module-docs.mjs --workspace D:\sdkwork-space --apply
//
// It:
//   1. rewrites /etc/sdkwork/certs/letsencrypt/... to /etc/sdkwork/certs/...
//      in deployments/, docs/, and bin/;
//   2. adds a Certificates section to deployments/webserver/README.md;
//   3. adds one routing bullet to AGENTS.md (progressive loading, no spec copy);
//   4. adds CERTIFICATE_SPEC.md to specs/component.spec.json canonicalSpecs.
//
// `--check` is the default and exits non-zero when a module needs alignment.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const README_MARKER = '<!-- SDKWORK-CERTIFICATE-DEPLOYMENT: v1 -->';
const AGENTS_BULLET = '- Certificate/TLS/HTTPS changes: `../sdkwork-specs/CERTIFICATE_SPEC.md`, '
  + '`../sdkwork-specs/NGINX_SPEC.md`, and `../sdkwork-specs/SDKWORK_WEBSERVER_SPEC.md`; '
  + 'generate and verify with `../sdkwork-specs/bin/cert-generate.sh` and '
  + '`../sdkwork-specs/bin/cert-verify.sh`.';
const SKIP_DIRS = new Set([
  '.git', '.tmp', '.cache', '.runtime', '.workbuddy', '.artifacts', 'node_modules',
  'target', 'dist', 'build', 'tests', 'fixtures', '__pycache__',
]);
const TEXT_EXTENSIONS = new Set(['.toml', '.conf', '.md', '.yaml', '.yml']);

function parseArgs(argv) {
  const args = { workspace: null, apply: false, json: false };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--workspace') args.workspace = argv[++i];
    else if (arg === '--apply') args.apply = true;
    else if (arg === '--json') args.json = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

function usage() {
  console.log(`Usage: node tools/certificates/align-module-docs.mjs --workspace <root> [--apply] [--json]

Aligns every child module that has deployments/webserver/server.common.toml:
certificate paths, deployments/webserver/README.md, AGENTS.md routing, and
specs/component.spec.json canonicalSpecs.`);
}

function walk(dir, callback) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, callback);
      continue;
    }
    if (TEXT_EXTENSIONS.has(path.extname(entry.name))) callback(full);
  }
}

function migratePaths(moduleRoot, changes) {
  const roots = ['deployments', 'docs', 'bin'];
  let files = 0;
  for (const relative of roots) {
    const root = path.join(moduleRoot, relative);
    if (!fs.existsSync(root)) continue;
    walk(root, (file) => {
      const text = fs.readFileSync(file, 'utf8');
      if (!text.includes('certs/letsencrypt/')) return;
      const next = text.replaceAll('certs/letsencrypt/', 'certs/');
      if (next === text) return;
      files += 1;
      changes.push({ file: path.relative(moduleRoot, file), action: 'migrate-legacy-cert-path' });
      if (!changes.dryRun) fs.writeFileSync(file, next);
    });
  }
  return files;
}

function coverageKeys(moduleRoot) {
  const file = path.join(moduleRoot, 'deployments', 'webserver', 'server.common.toml');
  const text = fs.readFileSync(file, 'utf8');
  const keys = [];
  for (const match of text.matchAll(/\[http\.certificates\.(?:"([^"]+)"|([^\]\s]+))\]/gu)) {
    const key = match[1] ?? match[2];
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

function mismatchedKeys(moduleRoot) {
  const file = path.join(moduleRoot, 'deployments', 'webserver', 'server.common.toml');
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/u);
  const mismatches = [];
  let current = null;
  for (const line of lines) {
    const table = /^\s*\[http\.certificates\.(?:"([^"]+)"|([^\]\s]+))\]\s*$/u.exec(line);
    if (table) {
      current = table[1] ?? table[2];
      continue;
    }
    if (/^\s*\[/u.test(line)) {
      current = null;
      continue;
    }
    const certFile = /^\s*certFile\s*=\s*"([^"]+)"/u.exec(line);
    if (!certFile || !current) continue;
    const parts = certFile[1].split('/');
    const index = parts.indexOf('certs');
    let directory = index >= 0 ? parts[index + 1] : null;
    if (directory === 'letsencrypt' && index >= 0 && parts[index + 2]) {
      directory = parts[index + 2];
    }
    if (directory && directory !== current) mismatches.push(`${current} -> ${directory}`);
  }
  return mismatches;
}

function ensureReadme(moduleRoot, keys, changes) {
  const file = path.join(moduleRoot, 'deployments', 'webserver', 'README.md');
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes(README_MARKER)) {
    const fixed = text
      .replace(/(?:\.\.\/)+sdkwork-specs\/CERTIFICATE_SPEC\.md/gu, '../../../sdkwork-specs/CERTIFICATE_SPEC.md')
      .replace(/(?:\.\.\/)+sdkwork-specs\/bin\//gu, '../../../sdkwork-specs/bin/');
    if (fixed !== text) {
      changes.push({ file: path.relative(moduleRoot, file), action: 'fix-certificates-section-relative-paths' });
      if (!changes.dryRun) fs.writeFileSync(file, fixed);
      return true;
    }
    return false;
  }

  const key = keys[0] ?? 'example.com';
  const keyList = keys.length > 0 ? keys.map((value) => `\`${value}\``).join(', ') : '`<coverage-key>`';
  const block = [
    '',
    '## Certificates',
    '',
    README_MARKER,
    'Authority: [`../../../sdkwork-specs/CERTIFICATE_SPEC.md`](../../../sdkwork-specs/CERTIFICATE_SPEC.md).',
    '',
    `Coverage keys in this module: ${keyList}. A shared wildcard is referenced here;`,
    'this module does not request or store its own copy of the same certificate.',
    '',
    `- Inventory: \`/etc/sdkwork/certs/<coverage-key>/\`; a wildcard \`*.${key}\` is stored under \`${key}/\`.`,
    '- Generate on the host (a wildcard requires `dns-01`):',
    `  \`../../../sdkwork-specs/bin/cert-generate.sh --domain '*.${key}' --ca acme --email ops@example.com --dns-provider cloudflare\``,
    '- Verify: `../../../sdkwork-specs/bin/cert-verify.sh --certs-root /etc/sdkwork/certs --require-wildcard`.',
    `- Reload: \`sdkwork-webserver tls reload --coverage-key ${key}\`.`,
    '- Containers mount `/etc/sdkwork/certs:ro`; they never run ACME.',
    '',
  ].join('\n');
  changes.push({ file: path.relative(moduleRoot, file), action: 'add-certificates-section' });
  if (!changes.dryRun) fs.writeFileSync(file, `${text.trimEnd()}\n${block}`);
  return true;
}

function ensureAgents(moduleRoot, changes) {
  const file = path.join(moduleRoot, 'AGENTS.md');
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes('CERTIFICATE_SPEC.md')) return false;

  const lines = text.split(/\r?\n/u);
  const anchors = [
    /^- Runtime\/deployment\/release changes:/u,
    /^- API\/SDK\/RPC changes:/u,
  ];
  let insertAt = -1;
  for (const anchor of anchors) {
    insertAt = lines.findIndex((line) => anchor.test(line));
    if (insertAt >= 0) break;
  }
  if (insertAt < 0) insertAt = lines.findIndex((line) => /^Language-specific specs are on-demand/u.test(line));
  if (insertAt < 0) insertAt = lines.length;
  lines.splice(insertAt + 1, 0, AGENTS_BULLET);
  changes.push({ file: 'AGENTS.md', action: 'add-certificate-routing-bullet' });
  if (!changes.dryRun) fs.writeFileSync(file, `${lines.join('\n').trimEnd()}\n`);
  return true;
}

function ensureComponentSpec(moduleRoot, changes) {
  const file = path.join(moduleRoot, 'specs', 'component.spec.json');
  if (!fs.existsSync(file)) return false;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return false;
  }
  if (!Array.isArray(data.canonicalSpecs)) return false;
  if (data.canonicalSpecs.some((entry) => entry?.file === 'CERTIFICATE_SPEC.md')) return false;
  data.canonicalSpecs.push({
    file: 'CERTIFICATE_SPEC.md',
    path: '../sdkwork-specs/CERTIFICATE_SPEC.md',
    purpose: 'Certificate inventory, wildcard coverage key, issuance, renewal, and TLS serving rules.',
  });
  changes.push({ file: 'specs/component.spec.json', action: 'add-canonical-spec' });
  if (!changes.dryRun) fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return true;
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    usage();
    return 0;
  }
  if (!args.workspace) {
    console.error('align-module-docs: --workspace is required');
    return 2;
  }
  const workspace = path.resolve(args.workspace);
  if (!fs.existsSync(workspace)) {
    console.error(`align-module-docs: workspace does not exist: ${workspace}`);
    return 2;
  }

  const modules = fs.readdirSync(workspace, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(workspace, name, 'deployments', 'webserver', 'server.common.toml')));

  const report = [];
  let totalFiles = 0;
  for (const name of modules) {
    const moduleRoot = path.join(workspace, name);
    const changes = [];
    changes.dryRun = !args.apply;
    totalFiles += migratePaths(moduleRoot, changes);
    const keys = coverageKeys(moduleRoot);
    ensureReadme(moduleRoot, keys, changes);
    ensureAgents(moduleRoot, changes);
    ensureComponentSpec(moduleRoot, changes);
    const mismatches = mismatchedKeys(moduleRoot);
    if (changes.length > 0 || mismatches.length > 0) {
      report.push({ module: name, changes, mismatches });
    }
  }

  if (args.json) {
    console.log(JSON.stringify({ workspace, apply: args.apply, modules: modules.length, files: totalFiles, report }, null, 2));
  } else {
    for (const entry of report) {
      console.log(`${args.apply ? 'ALIGNED' : 'NEEDS  '} ${entry.module}`);
      for (const change of entry.changes) console.log(`  - ${change.action}: ${change.file}`);
      for (const mismatch of entry.mismatches) console.log(`  ! certificate table name/path mismatch: ${mismatch}`);
    }
    console.log(`align-module-docs: ${modules.length} module(s), ${totalFiles} file(s) migrated, ${report.length} module(s) ${args.apply ? 'aligned' : 'need alignment'}`);
  }
  return args.apply || report.length === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`align-module-docs: ${error.stack ?? error}`);
    process.exitCode = 1;
  }
}
