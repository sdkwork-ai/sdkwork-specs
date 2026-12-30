#!/usr/bin/env node
/**
 * Static baseline-completeness gate for every `baseline-plus-migrations` and
 * `baseline-only-dev` module in a repository or workspace.
 *
 * DATABASE_FRAMEWORK_SPEC.md section 7.5 requires a consolidated baseline to
 * express the end state of its ordered migration chain: applying the baseline
 * records every migration version as covered, so any migration object omitted
 * from the baseline is absent from every fresh install. The canonical
 * `check-database-framework-standard.mjs` validator already runs this check per
 * module; this CLI runs the same check across one repository or the whole
 * workspace for regression sweeps and CI evidence.
 *
 * Usage:
 *   node check-database-baseline-completeness.mjs --root <repo-root>
 *   node check-database-baseline-completeness.mjs --workspace <workspace-root>
 *   node check-database-baseline-completeness.mjs --root <repo-root> --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateBaselineCompleteness } from './lib/database-baseline-completeness.mjs';

const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(TOOL_DIR, '../..');

function readValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function parseArgs(argv) {
  const args = { workspace: null, root: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--workspace') {
      args.workspace = path.resolve(readValue(argv, index, token));
      index += 1;
    } else if (token === '--root') {
      args.root = path.resolve(readValue(argv, index, token));
      index += 1;
    } else if (token === '--json') {
      args.json = true;
    } else {
      throw new Error(`unsupported argument: ${token}`);
    }
  }
  if (args.workspace && args.root) {
    throw new Error('--workspace and --root are mutually exclusive');
  }
  if (!args.workspace && !args.root) args.workspace = WORKSPACE_ROOT;
  return args;
}

function discoverModuleRoots(rootDir) {
  const databaseDir = path.join(rootDir, 'database');
  const roots = [];
  const visit = (directory, depth) => {
    if (depth > 4) return;
    if (fs.existsSync(path.join(directory, 'database.manifest.json'))) roots.push(directory);
    const modulesDir = path.join(directory, 'modules');
    if (!fs.existsSync(modulesDir)) return;
    for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true })) {
      if (entry.isDirectory()) visit(path.join(modulesDir, entry.name), depth + 1);
    }
  };
  if (fs.existsSync(databaseDir)) visit(databaseDir, 0);
  const clientLocal = path.join(rootDir, 'database-client-local');
  if (fs.existsSync(path.join(clientLocal, 'database.manifest.json'))) roots.push(clientLocal);
  return roots;
}

function readModuleLabel(moduleDir, workspaceRoot) {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(moduleDir, 'database.manifest.json'), 'utf8').replace(/^\uFEFF/u, ''),
    );
    return manifest.moduleId ?? path.basename(moduleDir);
  } catch {
    return path.basename(moduleDir);
  }
}

if (import.meta.url === (process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const repos = args.root
      ? [args.root]
      : fs
          .readdirSync(args.workspace, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && entry.name.startsWith('sdkwork-'))
          .map((entry) => path.join(args.workspace, entry.name))
          .sort();

    const results = [];
    for (const repoRoot of repos) {
      for (const moduleDir of discoverModuleRoots(repoRoot)) {
        const result = validateBaselineCompleteness(moduleDir);
        if (result.skipped) continue;
        results.push({
          repo: path.basename(repoRoot),
          module: readModuleLabel(moduleDir, args.workspace ?? path.dirname(repoRoot)),
          moduleDir: path.relative(args.root ?? args.workspace, moduleDir).split(path.sep).join('/'),
          checkedMigrations: result.checkedMigrations,
          ok: result.ok,
          failures: result.failures,
        });
      }
    }

    if (results.length === 0) {
      throw new Error('no baseline-plus-migrations module found');
    }
    const failing = results.filter((result) => !result.ok);
    if (args.json) {
      process.stdout.write(`${JSON.stringify({ results, failing: failing.length }, null, 2)}\n`);
    } else {
      for (const result of failing) {
        process.stderr.write(`\n=== ${result.repo} / ${result.module} (${result.moduleDir})\n`);
        for (const failure of result.failures) process.stderr.write(`  - ${failure}\n`);
      }
      process.stdout.write(
        `Database baseline completeness ${failing.length === 0 ? 'passed' : 'failed'}: ` +
          `${results.length - failing.length}/${results.length} module(s) clean\n`,
      );
    }
    if (failing.length > 0) process.exit(1);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
}
