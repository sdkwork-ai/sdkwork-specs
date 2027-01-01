#!/usr/bin/env node
// Enforces OPEN_LIBS_SPEC.md: third-party open platform protocol code and
// provider endpoints live in sdkwork-open-libs, not in consumer repositories.
//
// Usage:
//   node tools/check-open-libs-standard.mjs --root <repo>
//   node tools/check-open-libs-standard.mjs --workspace <workspace-root>
// Exit codes: 0 clean, 1 violations, 2 invalid usage/root.

import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  collectOpenLibsViolations,
  isOpenLibsOwner,
  workspaceRepositories,
} from './lib/open-libs-standard.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    workspace: { type: 'string' },
    json: { type: 'boolean', default: false },
    'include-tests': { type: 'boolean', default: false },
  },
});

const workspace = values.workspace ? path.resolve(values.workspace) : values.root ? null : path.resolve(SPECS_ROOT, '..');
const root = values.root ? path.resolve(values.root) : null;

if (root && workspace) {
  console.error('use either --root or --workspace, not both');
  process.exit(2);
}
if (root && (!existsSync(root) || !statSync(root).isDirectory())) {
  console.error(`open-libs check cannot run: not a directory: ${root}`);
  process.exit(2);
}
if (workspace && (!existsSync(workspace) || !statSync(workspace).isDirectory())) {
  console.error(`open-libs check cannot run: not a directory: ${workspace}`);
  process.exit(2);
}

const targets = root ? [root] : workspaceRepositories(workspace);
const report = [];
let total = 0;
let checked = 0;

for (const target of targets) {
  if (isOpenLibsOwner(target)) continue;
  checked += 1;
  const violations = collectOpenLibsViolations(target, { includeTests: values['include-tests'] });
  total += violations.length;
  report.push({ root: target, violations });
}

if (values.json) {
  console.log(JSON.stringify({ checked, total, repositories: report }, null, 2));
} else if (root) {
  const repo = path.basename(root);
  if (targets.length > 0 && isOpenLibsOwner(root)) {
    console.log(`${repo}: skipped (open-libs owner of provider protocol)`);
  } else if (total === 0) {
    console.log(`${repo}: ok (no direct third-party open-platform protocol outside sdkwork-open-libs)`);
  } else {
    console.log(`${repo}: FAIL (${total} finding${total === 1 ? '' : 's'})`);
    for (const { violations } of report) {
      for (const v of violations.slice(0, 200)) {
        console.log(`  ${v.file}:${v.line} [${v.kind}] ${v.detail}`);
      }
      if (violations.length > 200) console.log(`  ... and ${violations.length - 200} more`);
    }
  }
} else {
  for (const { root: target, violations } of report) {
    const name = path.basename(target);
    if (violations.length === 0) {
      console.log(`${name}: ok`);
    } else {
      console.log(`${name}: FAIL (${violations.length} finding${violations.length === 1 ? '' : 's'})`);
      for (const v of violations.slice(0, 20)) {
        console.log(`  ${v.file}:${v.line} [${v.kind}] ${v.detail}`);
      }
      if (violations.length > 20) console.log(`  ... and ${violations.length - 20} more`);
    }
  }
  console.log(`checked ${checked} repositories; ${total} finding${total === 1 ? '' : 's'}`);
}

process.exit(total > 0 ? 1 : 0);
