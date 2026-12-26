#!/usr/bin/env node
/**
 * Read-only fast-release readiness gate for FAST_RELEASE_DEPLOYMENT_SPEC.md.
 *
 * The gate runs before a production image build. It checks the three failures
 * that otherwise surface late and force repeated packaging/deployment cycles:
 *   1. release version drift and dirty or unpushed build inputs;
 *   2. historical migration files whose current bytes differ from the commit
 *      that first introduced them;
 *   3. current migration checksums against an exported production ledger.
 *
 * It deliberately performs no build, network request, checkout, or mutation.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SEMVER_RE = /\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?=-(?:linux|windows|macos|android|ios|web|browser|server|container)\b|\.|$)/u;
const MIGRATION_RE = /^(\d{4,})_[A-Za-z0-9_]+\.(?:up|down)\.sql$/u;

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function runGit(repoRoot, args, { buffer = false } = {}) {
  const result = spawnSync('git', ['-C', repoRoot, ...args], {
    encoding: buffer ? null : 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? (buffer ? Buffer.alloc(0) : ''),
    stderr: result.stderr ?? (buffer ? Buffer.alloc(0) : ''),
  };
}

function walkFiles(root, predicate) {
  if (!existsSync(root)) return [];
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && predicate(absolute)) files.push(absolute);
    }
  };
  visit(root);
  return files;
}

function normalizeModuleId(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^sdkwork-/u, '');
}

function versionArtifactPaths(value, found = []) {
  if (Array.isArray(value)) {
    for (const item of value) versionArtifactPaths(item, found);
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (key === 'artifactPath' && typeof child === 'string') found.push(child);
      else versionArtifactPaths(child, found);
    }
  }
  return found;
}

function checkReleaseIdentity(root, issues) {
  const appPath = path.join(root, 'agent.app.config.json');
  const packagePath = path.join(root, 'package.json');
  const workflowPath = path.join(root, 'agent.workflow.json');
  if (!existsSync(appPath)) {
    issues.push({ code: 'app-manifest-missing', message: 'agent.app.config.json is missing', path: appPath });
    return { version: null };
  }
  const app = readJson(appPath);
  const version = typeof app.release?.currentVersion === 'string' ? app.release.currentVersion.trim() : '';
  if (!version) issues.push({ code: 'release-version-missing', message: 'release.currentVersion is missing', path: appPath });

  if (existsSync(packagePath)) {
    const pkg = readJson(packagePath);
    if (version && pkg.version && pkg.version !== version) {
      issues.push({
        code: 'release-version-drift',
        message: `package.json version ${pkg.version} differs from release.currentVersion ${version}`,
        path: packagePath,
      });
    }
  }
  if (existsSync(workflowPath)) {
    const workflow = readJson(workflowPath);
    const workflowVersion = workflow.release?.defaultVersion;
    if (version && workflowVersion && workflowVersion !== version) {
      issues.push({
        code: 'release-version-drift',
        message: `agent.workflow.json release.defaultVersion ${workflowVersion} differs from ${version}`,
        path: workflowPath,
      });
    }
    if (version) {
      for (const artifactPath of versionArtifactPaths(workflow)) {
        const namedVersion = artifactPath.match(SEMVER_RE)?.[0];
        if (namedVersion && namedVersion !== version) {
          issues.push({
            code: 'release-artifact-version-drift',
            message: `artifactPath pins ${namedVersion}, expected ${version}: ${artifactPath}`,
            path: workflowPath,
          });
        }
      }
    }
  }
  return { version, app };
}

function checkGitState(repoRoot, label, { allowDirty, allowUnpushed }, issues) {
  const top = runGit(repoRoot, ['rev-parse', '--show-toplevel']);
  if (!top.ok) {
    issues.push({ code: 'git-repository-missing', message: `${label} is not a git work tree`, path: repoRoot });
    return;
  }
  if (!allowDirty) {
    const status = runGit(repoRoot, ['status', '--short', '--untracked-files=normal']);
    if (!status.ok || status.stdout.trim()) {
      issues.push({
        code: 'worktree-dirty',
        message: `${label} has uncommitted or untracked files`,
        path: repoRoot,
        detail: status.stdout.trim().split('\n').slice(0, 20),
      });
    }
  }
  if (!allowUnpushed) {
    const branch = runGit(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    if (!branch.ok || branch.stdout.trim() !== 'main') {
      issues.push({
        code: 'release-branch-not-main',
        message: `${label} must be on main for a production release`,
        path: repoRoot,
      });
    }
    const head = runGit(repoRoot, ['rev-parse', '--verify', 'HEAD^{commit}']);
    const origin = runGit(repoRoot, ['rev-parse', '--verify', 'origin/main^{commit}']);
    if (!head.ok || !origin.ok || head.stdout.trim() !== origin.stdout.trim()) {
      issues.push({
        code: 'release-commit-unpushed',
        message: `${label} HEAD is not exactly origin/main`,
        path: repoRoot,
      });
    }
  }
}

function checkMigrationImmutability(repoRoot, label, issues, warnings) {
  const migrationRoot = path.join(repoRoot, 'database', 'migrations', 'postgres');
  const migrationFiles = walkFiles(migrationRoot, (file) => MIGRATION_RE.test(path.basename(file)));
  if (migrationFiles.length === 0) return;

  // One history query per repository keeps the gate fast on large monorepos.
  // Files touched by one commit can only match their introducing commit.
  const history = runGit(repoRoot, [
    'log',
    '--format=',
    '--name-only',
    '--',
    'database/migrations/postgres',
  ]);
  if (!history.ok) {
    issues.push({
      code: 'migration-history-unavailable',
      message: `${label} migration history could not be read`,
      path: migrationRoot,
    });
    return;
  }
  const touchCounts = new Map();
  for (const line of history.stdout.split('\n')) {
    const value = line.trim().replaceAll('\\', '/');
    if (value) touchCounts.set(value, (touchCounts.get(value) ?? 0) + 1);
  }

  for (const absolute of migrationFiles) {
    const relative = path.relative(repoRoot, absolute).replaceAll('\\', '/');
    if ((touchCounts.get(relative) ?? 0) <= 1) continue;
    const fileHistory = runGit(repoRoot, ['log', '--follow', '--format=%H', '--', relative]);
    if (!fileHistory.ok) {
      issues.push({
        code: 'migration-history-unavailable',
        message: `${label} migration history could not be read: ${relative}`,
        path: absolute,
      });
      continue;
    }
    const commits = fileHistory.stdout.trim().split('\n').filter(Boolean);
    if (commits.length === 0) continue;
    const introducedBy = commits.at(-1);
    const introduced = runGit(repoRoot, ['show', `${introducedBy}:${relative}`], { buffer: true });
    if (!introduced.ok) {
      warnings.push({
        code: 'migration-origin-path-unresolved',
        message: `${label} migration was renamed; verify its original checksum manually: ${relative}`,
        path: absolute,
      });
      continue;
    }
    const current = readFileSync(absolute);
    if (sha256(current) !== sha256(introduced.stdout)) {
      issues.push({
        code: 'historical-migration-modified',
        message: `${label} historical migration differs from its introducing commit: ${relative}`,
        path: absolute,
        introducedBy,
        expected: sha256(introduced.stdout),
        actual: sha256(current),
      });
    }
  }
}

function loadReleaseRepositories(root, app, issues) {
  const repositories = new Map();
  const add = (id, repoRoot, manifest) => {
    const databaseManifestPath = path.join(repoRoot, 'database', 'database.manifest.json');
    const databaseManifest = existsSync(databaseManifestPath) ? readJson(databaseManifestPath) : null;
    repositories.set(id, { id, root: repoRoot, manifest, databaseManifest });
  };
  add(app.app?.id ?? path.basename(root), root, app);

  const workflowPath = path.join(root, 'agent.workflow.json');
  const workflow = existsSync(workflowPath) ? readJson(workflowPath) : null;
  const declaredDependencies = Array.isArray(workflow?.dependencies)
    ? workflow.dependencies
    : app.dependencies ?? [];
  for (const dependency of declaredDependencies) {
    const id = String(dependency?.id ?? '').trim();
    if (!id) continue;
    const dependencyRoot = path.resolve(root, '..', id);
    if (!existsSync(dependencyRoot)) {
      issues.push({
        code: 'release-dependency-missing',
        message: `declared release dependency ${id} is not checked out at ${dependencyRoot}`,
        path: dependencyRoot,
      });
      continue;
    }
    add(id, dependencyRoot, null);
  }
  return repositories;
}

function normalizeLedgerEntries(document) {
  const rows = Array.isArray(document)
    ? document
    : Array.isArray(document?.migrations)
      ? document.migrations
      : Array.isArray(document?.entries)
        ? document.entries
        : [];
  return rows.map((row) => ({
    moduleId: String(row?.moduleId ?? row?.module_id ?? '').trim(),
    version: String(row?.version ?? '').trim(),
    checksum: String(row?.checksum ?? '').trim().toLowerCase(),
  }));
}

function discoverDatabaseModules(repositories) {
  const modules = new Map();
  const scores = new Map();
  for (const repository of repositories.values()) {
    const listed = runGit(repository.root, [
      'ls-files',
      '--',
      '*database.manifest.json',
    ]);
    const manifestPaths = new Set();
    if (listed.ok) {
      for (const relative of listed.stdout.trim().split('\n').filter(Boolean)) {
        manifestPaths.add(path.join(repository.root, relative));
      }
    }
    const rootManifest = path.join(repository.root, 'database', 'database.manifest.json');
    if (existsSync(rootManifest)) manifestPaths.add(rootManifest);
    for (const manifestPath of manifestPaths) {
      if (!existsSync(manifestPath)) continue;
      const databaseRoot = path.dirname(manifestPath);
      const moduleRoot = path.dirname(databaseRoot);
      const databaseManifest = readJson(manifestPath);
      const moduleId = String(databaseManifest.moduleId ?? '').trim();
      if (!moduleId) continue;
      const descriptor = { repository, moduleId, moduleRoot, databaseRoot };
      const normalizedModuleId = normalizeModuleId(moduleId);
      // Legacy nested modules can reuse a domain module id. Prefer the
      // repository whose identity is the module identity (for example
      // sdkwork-order over sdkwork-cloudrouter/database/modules/order).
      const score = normalizeModuleId(repository.id) === normalizedModuleId ? 1 : 0;
      if (score >= (scores.get(normalizedModuleId) ?? -1)) {
        modules.set(normalizedModuleId, descriptor);
        scores.set(normalizedModuleId, score);
      }
      if (moduleRoot === repository.root) {
        const normalizedRepositoryId = normalizeModuleId(repository.id);
        modules.set(normalizedRepositoryId, descriptor);
        scores.set(normalizedRepositoryId, 1);
      }
    }
  }
  return modules;
}

function checkProductionLedger(root, ledgerPath, databaseModules, issues, warnings) {
  if (!ledgerPath) return;
  const absolute = path.resolve(ledgerPath);
  if (!existsSync(absolute)) {
    issues.push({ code: 'production-ledger-missing', message: 'production migration ledger file does not exist', path: absolute });
    return;
  }
  let document;
  try {
    document = readJson(absolute);
  } catch (error) {
    issues.push({
      code: 'production-ledger-invalid',
      message: `production migration ledger is not valid JSON: ${error.message}`,
      path: absolute,
    });
    return;
  }
  const entries = normalizeLedgerEntries(document);
  if (entries.length === 0) {
    issues.push({
      code: 'production-ledger-empty',
      message: 'production migration ledger contains no module/version/checksum rows',
      path: absolute,
    });
    return;
  }
  for (const entry of entries) {
    if (!entry.moduleId || !entry.version || !/^[0-9a-f]{64}$/u.test(entry.checksum)) {
      issues.push({
        code: 'production-ledger-row-invalid',
        message: `invalid ledger row module=${entry.moduleId || '<empty>'} version=${entry.version || '<empty>'}`,
        path: absolute,
      });
      continue;
    }
    const module = databaseModules.get(normalizeModuleId(entry.moduleId));
    if (!module) {
      issues.push({
        code: 'production-ledger-module-unresolved',
        message: `ledger module ${entry.moduleId} is not declared by this release`,
        path: absolute,
      });
      continue;
    }
    const migrationDir = path.join(module.databaseRoot, 'migrations', 'postgres');
    const candidates = walkFiles(migrationDir, (file) => {
      const base = path.basename(file);
      return base.endsWith('.up.sql') && (base.startsWith(`${entry.version}_`) || base.startsWith(`${entry.version}-`));
    });
    if (candidates.length === 0) {
      const baselineDir = path.join(module.databaseRoot, 'ddl', 'baseline', 'postgres');
      const hasBaseline = walkFiles(baselineDir, (file) => file.endsWith('.sql')).length > 0;
      const target = hasBaseline ? warnings : issues;
      target.push({
        code: hasBaseline ? 'production-ledger-migration-absent' : 'production-ledger-migration-and-baseline-absent',
        message: `${module.repository.id}/${module.moduleId} production ledger has ${entry.version}, but no matching current up migration exists`,
        path: migrationDir,
      });
      continue;
    }
    if (candidates.length > 1) {
      issues.push({
        code: 'production-ledger-migration-ambiguous',
        message: `${module.repository.id}/${module.moduleId} has multiple ${entry.version} up migrations`,
        path: migrationDir,
      });
      continue;
    }
    const actual = sha256(readFileSync(candidates[0]));
    if (actual !== entry.checksum) {
      issues.push({
        code: 'production-ledger-checksum-mismatch',
        message: `${module.repository.id}/${module.moduleId} ${entry.version} current checksum differs from production ledger`,
        path: candidates[0],
        expected: entry.checksum,
        actual,
      });
    }
  }
}

export function auditFastReleaseReadiness(root, options = {}) {
  const resolvedRoot = path.resolve(root);
  const settings = {
    allowDirty: Boolean(options.allowDirty),
    allowUnpushed: Boolean(options.allowUnpushed),
    oemDomain: String(options.oemDomain ?? '').trim().toLowerCase(),
    productionLedger: options.productionLedger ? path.resolve(options.productionLedger) : '',
    cargoTargetDir: String(options.cargoTargetDir ?? process.env.CARGO_TARGET_DIR ?? '').trim(),
  };
  const issues = [];
  const warnings = [];
  const identity = checkReleaseIdentity(resolvedRoot, issues);
  const repositories = loadReleaseRepositories(resolvedRoot, identity.app ?? {}, issues);
  const databaseModules = discoverDatabaseModules(repositories);

  checkGitState(resolvedRoot, identity.app?.app?.id ?? path.basename(resolvedRoot), settings, issues);
  for (const repository of repositories.values()) {
    if (repository.root !== resolvedRoot) {
      checkGitState(repository.root, repository.id, settings, issues);
    }
  }
  checkProductionLedger(resolvedRoot, settings.productionLedger, databaseModules, issues, warnings);
  // A production ledger is the stronger and faster authority: every applied
  // migration is compared directly with its deployed bytes. Fall back to git
  // history when no ledger was exported, such as local feature diagnosis.
  if (!settings.productionLedger) {
    for (const repository of repositories.values()) {
      checkMigrationImmutability(repository.root, repository.id, issues, warnings);
    }
  }

  if (settings.oemDomain) {
    const expectedTarget = `/home/${settings.oemDomain}/cargo-target`;
    const normalizedTarget = settings.cargoTargetDir.replaceAll('\\', '/').replace(/\/+$/u, '');
    if (normalizedTarget !== expectedTarget) {
      issues.push({
        code: 'cargo-target-dir-invalid',
        message: `CARGO_TARGET_DIR must be exactly ${expectedTarget} for OEM ${settings.oemDomain}`,
        path: resolvedRoot,
        expected: expectedTarget,
        actual: normalizedTarget || '<unset>',
      });
    }
  }

  return {
    ok: issues.length === 0,
    root: resolvedRoot,
    version: identity.version,
    issueCount: issues.length,
    warningCount: warnings.length,
    issues,
    warnings,
    repositories: [...repositories.values()].map((repository) => repository.id),
  };
}

function parseArgs(argv) {
  const settings = {
    root: process.cwd(),
    allowDirty: false,
    allowUnpushed: false,
    oemDomain: '',
    productionLedger: '',
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--root':
        settings.root = argv[++index] ?? '';
        break;
      case '--oem-domain':
        settings.oemDomain = argv[++index] ?? '';
        break;
      case '--production-ledger':
        settings.productionLedger = argv[++index] ?? '';
        break;
      case '--allow-dirty':
        settings.allowDirty = true;
        break;
      case '--allow-unpushed':
        settings.allowUnpushed = true;
        break;
      case '--json':
        settings.json = true;
        break;
      case '-h':
      case '--help':
        settings.help = true;
        break;
      default:
        throw new Error(`unsupported argument: ${arg}`);
    }
  }
  return settings;
}

function printHelp() {
  console.log(`Usage: node check-fast-release-readiness.mjs --root <app-root> [options]

Options:
  --root <dir>               SDKWork application root
  --oem-domain <domain>      Require CARGO_TARGET_DIR=/home/<domain>/cargo-target
  --production-ledger <file> Compare current migrations with an exported production ledger
  --allow-dirty              Local diagnosis only; production releases must stay clean
  --allow-unpushed           Local diagnosis only; production releases must match origin/main
  --json                     Print machine-readable evidence
  -h, --help                 Show help`);
}

function main() {
  const settings = parseArgs(process.argv.slice(2));
  if (settings.help) {
    printHelp();
    return;
  }
  if (!settings.root) throw new Error('--root requires a directory');
  const report = auditFastReleaseReadiness(settings.root, settings);
  if (settings.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `Fast release readiness ${report.ok ? 'PASS' : 'FAIL'}: version=${report.version ?? '<missing>'} `
      + `repositories=${report.repositories.length} issues=${report.issueCount} warnings=${report.warningCount}`,
    );
    for (const warning of report.warnings) console.log(`  WARN ${warning.code}: ${warning.message}`);
    for (const issue of report.issues) console.log(`  FAIL ${issue.code}: ${issue.message}`);
  }
  process.exitCode = report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
