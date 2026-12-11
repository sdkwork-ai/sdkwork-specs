#!/usr/bin/env node
/**
 * Online dev standard checker (`APP_ONLINE_DEV_SPEC.md`).
 *
 * Validates the repository side of the `prod` capability: the pinned profile,
 * the declared edge carriers, per-runtime coverage in the launcher, the browser
 * dev-server fan-out wiring, and the online dev contract document.
 *
 * Usage:
 *   node tools/check-online-dev-standard.mjs --root <repo> [--json]
 *
 * A repository without a `prod` entry point is reported as `skip` (the
 * capability is opt-in per `PNPM_SCRIPT_SPEC.md` §3.1).
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const EDGE_KEYS = [/^SDKWORK_[A-Z0-9_]*_WEB_DEV_API_PROXY_TARGET$/u, /^SDKWORK_[A-Z0-9_]*_WEB_DEV_API_PROXY_TARGETS$/u];
const HOSTED_EDGE_PATTERN = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);
const RUNTIME_SUFFIXES = [
  ['-mini-program', 'mini-program'],
  ['-flutter-mobile', 'flutter'],
  ['-harmony-mobile', 'harmony'],
  ['-android-mobile', 'android'],
  ['-ios-mobile', 'ios'],
  ['-pc', 'pc'],
  ['-h5', 'h5'],
];

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '');
}

function readJson(file) {
  return JSON.parse(readText(file));
}

function listFiles(directory, predicate = () => true) {
  if (!fs.existsSync(directory)) {
    return [];
  }
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(fullPath, predicate));
    } else if (predicate(fullPath)) {
      files.push(fullPath);
    }
  }
  return files;
}

function normalizeOrigin(value) {
  const raw = String(value ?? '').trim().replace(/\/+$/u, '');
  if (!raw) {
    return { ok: false, error: 'empty origin' };
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'not an absolute URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'must use HTTPS' };
  }
  if (LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: 'must be a deployed host, not loopback' };
  }
  if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'must not carry a port or credentials' };
  }
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    return { ok: false, error: 'must be an origin without path, query, or fragment' };
  }
  if (!HOSTED_EDGE_PATTERN.test(parsed.origin)) {
    return { ok: false, error: 'must be a domain-only HTTPS origin' };
  }
  return { ok: true, origin: parsed.origin };
}

function detectShippedRuntimeTargets(root) {
  const appsDirectory = path.join(root, 'apps');
  if (!fs.existsSync(appsDirectory)) {
    return [];
  }
  const targets = new Set();
  for (const entry of fs.readdirSync(appsDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    for (const [suffix, target] of RUNTIME_SUFFIXES) {
      if (entry.name.endsWith(suffix)) {
        targets.add(target);
        break;
      }
    }
  }
  return [...targets].sort();
}

function extractLauncherPath(root, prodScript) {
  const match = /node\s+"?([^"\s]+\.(?:mjs|js|cjs))"?/u.exec(prodScript);
  if (!match) {
    return null;
  }
  return path.resolve(root, match[1]);
}

/**
 * Audit one repository against the online dev standard.
 *
 * @param {{ root: string }} options
 * @returns {{ status: 'pass'|'fail'|'skip', findings: Array<{ level: string, code: string, message: string }> }}
 */
export function auditOnlineDevStandard({ root }) {
  const repoRoot = path.resolve(root);
  const findings = [];
  const add = (level, code, message) => findings.push({ level, code, message });
  const packagePath = path.join(repoRoot, 'package.json');
  if (!fs.existsSync(packagePath)) {
    return { status: 'fail', findings: [{ level: 'error', code: 'PACKAGE_MISSING', message: 'package.json is required.' }] };
  }
  const manifest = readJson(packagePath);
  const prodScript = String(manifest.scripts?.prod ?? '').trim();
  if (!prodScript) {
    return {
      status: 'skip',
      findings: [{
        level: 'info',
        code: 'NO_PROD_ENTRY',
        message: 'No `prod` entry point declared; the online dev capability is opt-in.',
      }],
    };
  }

  if (!/--deployment-profile\s+cloud/u.test(prodScript) || !/--environment\s+production/u.test(prodScript)) {
    add('error', 'PROD_NOT_PINNED', '`prod` must resolve deployment profile cloud and environment production explicitly.');
  }

  const launcherPath = extractLauncherPath(repoRoot, prodScript);
  const launcherText = launcherPath && fs.existsSync(launcherPath) ? readText(launcherPath) : '';
  if (!launcherPath || !launcherText) {
    add('error', 'LAUNCHER_MISSING', '`prod` must delegate to a local launcher script (node <file>.mjs).');
  }

  const shipped = detectShippedRuntimeTargets(repoRoot);
  if (shipped.length === 0) {
    add('error', 'NO_CLIENTS', '`prod` is declared but no client application root was found under apps/.');
  }

  const edgeFiles = listFiles(path.join(repoRoot, 'etc', 'topology'), (file) => file.endsWith('.env'));
  const cloudProductionFiles = edgeFiles.filter((file) => file.includes('cloud.production'));
  const carrierSource = cloudProductionFiles.length > 0 ? cloudProductionFiles : edgeFiles;
  const carriers = new Map();
  for (const file of carrierSource) {
    for (const line of readText(file).split(/\r?\n/u)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.+)$/u.exec(line);
      if (!match) {
        continue;
      }
      const [, key, rawValue] = match;
      if (EDGE_KEYS.some((pattern) => pattern.test(key))) {
        carriers.set(key, { value: rawValue.trim(), file: path.relative(repoRoot, file) });
      }
    }
  }
  const primaryKey = [...carriers.keys()].find((key) => key.endsWith('_WEB_DEV_API_PROXY_TARGET'));
  const listKey = [...carriers.keys()].find((key) => key.endsWith('_WEB_DEV_API_PROXY_TARGETS'));
  if (!primaryKey) {
    add('error', 'EDGE_PRIMARY_MISSING', 'cloud.production must declare *_WEB_DEV_API_PROXY_TARGET.');
  }
  if (!listKey) {
    add('error', 'EDGE_ALLOWLIST_MISSING', 'cloud.production must declare *_WEB_DEV_API_PROXY_TARGETS as the allow-list.');
  }
  const declaredOrigins = [];
  if (primaryKey) {
    const primary = normalizeOrigin(carriers.get(primaryKey).value);
    if (!primary.ok) {
      add('error', 'EDGE_PRIMARY_INVALID', `${primaryKey}: ${primary.error}.`);
    } else {
      declaredOrigins.push(primary.origin);
    }
  }
  if (listKey) {
    for (const entry of carriers.get(listKey).value.split(',')) {
      if (!entry.trim()) {
        continue;
      }
      const origin = normalizeOrigin(entry);
      if (!origin.ok) {
        add('error', 'EDGE_ALLOWLIST_INVALID', `${listKey}: ${origin.error} (${entry.trim()}).`);
      } else {
        declaredOrigins.push(origin.origin);
      }
    }
  }
  if (primaryKey && listKey && declaredOrigins.length > 0) {
    const primary = normalizeOrigin(carriers.get(primaryKey).value);
    const allowlist = carriers.get(listKey).value.split(',').map((entry) => normalizeOrigin(entry))
      .filter((entry) => entry.ok)
      .map((entry) => entry.origin);
    if (primary.ok && !allowlist.includes(primary.origin)) {
      add('error', 'EDGE_PRIMARY_NOT_ALLOWLISTED', 'The primary edge must be part of the declared allow-list.');
    }
  }

  for (const target of shipped) {
    // The id may be a quoted string literal or an object key (`pc:`), and
    // hyphenated ids can only appear as a quoted string.
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const pattern = new RegExp(
      `['"\`]${escaped}['"\`]|(?:^|[\\s{,])${escaped}\\s*:`,
      'u',
    );
    if (!launcherText || !pattern.test(launcherText)) {
      add(
        'error',
        'SURFACE_NOT_COVERED',
        `Shipped runtime target "${target}" is not declared in the launcher surface registry.`,
      );
    }
  }

  if (shipped.some((target) => target === 'pc' || target === 'h5')) {
    const browserCandidates = [
      ...listFiles(path.join(repoRoot, 'tools'), (file) => file.endsWith('.mjs')),
      ...listFiles(path.join(repoRoot, 'apps'), (file) => /vite\.config\.(?:ts|mts|js)$/u.test(file)),
    ];
    const wired = browserCandidates.some((file) => readText(file).includes('SDKWORK_DEV_API_PROXY_TARGET'));
    if (!wired) {
      add(
        'error',
        'BROWSER_PROXY_MISSING',
        'A browser surface is shipped but no dev-server proxy reads SDKWORK_DEV_API_PROXY_TARGET.',
      );
    }
  }

  const contractCandidates = [
    path.join(repoRoot, 'docs', 'online-dev-contract.md'),
    path.join(repoRoot, 'docs', 'browser-access-contract.md'),
  ];
  const contractPath = contractCandidates.find((candidate) => fs.existsSync(candidate));
  if (!contractPath) {
    add('error', 'CONTRACT_DOC_MISSING', 'docs/online-dev-contract.md (or docs/browser-access-contract.md) is required.');
  } else {
    const doc = readText(contractPath);
    if (!doc.includes('pnpm prod')) {
      add('error', 'CONTRACT_DOC_COMMAND', `${path.relative(repoRoot, contractPath)} must document \`pnpm prod\`.`);
    }
    if (!/WEB_DEV_API_PROXY_TARGET/u.test(doc)) {
      add('error', 'CONTRACT_DOC_EDGE', `${path.relative(repoRoot, contractPath)} must name the edge carrier key.`);
    }
    for (const target of shipped) {
      if (!doc.includes(target)) {
        add(
          'error',
          'CONTRACT_DOC_SURFACE',
          `${path.relative(repoRoot, contractPath)} must document the "${target}" runtime target.`,
        );
      }
    }
  }

  const hasErrors = findings.some((finding) => finding.level === 'error');
  return { status: hasErrors ? 'fail' : 'pass', findings };
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string', default: '.' },
      json: { type: 'boolean', default: false },
    },
    strict: true,
  });
  const root = path.resolve(values.root);
  const result = auditOnlineDevStandard({ root });
  if (values.json) {
    console.log(JSON.stringify({ root, ...result }, null, 2));
  } else {
    const relative = path.relative(path.resolve('.'), root) || '.';
    console.log(`[online-dev] checking ${relative}`);
    for (const finding of result.findings) {
      console.log(`[online-dev] ${finding.level}: ${finding.code} ${finding.message}`);
    }
    console.log(`[online-dev] ${result.status.toUpperCase()}`);
  }
  return result.status === 'fail' ? 1 : 0;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`[online-dev] error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
