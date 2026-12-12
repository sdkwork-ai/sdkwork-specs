#!/usr/bin/env node
// check-frontend-only-no-rust-backend.mjs
//
// Enforces MODULE_SPEC.md section 4.3: an independent module whose name
// starts with `sdkwork-` and ends with `-admin` or `-portal` (for example
// `sdkwork-enterprise-admin`, `sdkwork-birdcoder2-portal`) is frontend-only
// and MUST NOT author a Rust backend. The standard applies only to
// `sdkwork-` projects; every other root is out of classification and is
// reported as skipped, never as a violation.
//
// Usage:
//   node check-frontend-only-no-rust-backend.mjs --root <repo>
//   node check-frontend-only-no-rust-backend.mjs --workspace <workspace-root>
//
// Exit codes: 0 = every in-scope repository is clean, 1 = a violation.

import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_WORKSPACE_ROOT } from './lib/workspace-root.mjs';
import {
  classifyFrontendOnlyRoot,
  isFrontendOnlyModuleName,
  validateFrontendOnlyNoRustBackend,
} from './lib/frontend-only-no-rust-backend.mjs';

const args = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const index = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (index < 0) return fallback;
  const hit = args[index];
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  const next = args[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
};

const ROOT = getArg('root', null);
const WORKSPACE = getArg('workspace', ROOT ? null : DEFAULT_WORKSPACE_ROOT);

function workspaceRepos() {
  const out = [];
  let skipped = 0;
  for (const entry of readdirSync(WORKSPACE, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith('sdkwork-')) continue;
    const repo = join(WORKSPACE, entry.name);
    if (!existsSync(join(repo, '.git')) && !existsSync(join(repo, 'AGENTS.md'))) continue;
    if (!isFrontendOnlyModuleName(entry.name)) {
      skipped += 1;
      continue;
    }
    out.push(repo);
  }
  return { repos: out.sort(), skipped };
}

let failures = 0;
let checked = 0;

function checkOne(root) {
  const { name, inScope } = classifyFrontendOnlyRoot(root);
  if (!inScope) {
    console.log(`${name}: skipped (not a sdkwork-*-admin/-portal independent module)`);
    return;
  }
  checked += 1;
  const issues = validateFrontendOnlyNoRustBackend(root);
  if (issues.length === 0) {
    console.log(`${name}: ok (frontend-only, no authored Rust backend)`);
    return;
  }
  failures += issues.length;
  console.log(`${name}: FAIL (${issues.length} issue${issues.length === 1 ? '' : 's'})`);
  for (const issue of issues) {
    console.log(`  ${issue.path} [${issue.kind}] ${issue.message}`);
  }
}

if (ROOT) {
  checkOne(ROOT);
} else {
  const { repos, skipped } = workspaceRepos();
  for (const repo of repos) checkOne(repo);
  console.log(`checked: ${checked} in-scope repositories, skipped: ${skipped} out-of-classification sdkwork- repositories`);
}

process.exit(failures > 0 ? 1 : 0);
