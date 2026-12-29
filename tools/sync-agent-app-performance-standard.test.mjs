#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildPerformanceBlock } from './sync-agent-app-performance-standard.mjs';

function writeFile(root, relativePath, content = '') {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

test('buildPerformanceBlock carries the page-load, concurrency, and security constraints with relative spec paths', () => {
  const block = buildPerformanceBlock('../sdkwork-specs');
  assert.match(block, /SDKWORK-APP-PERFORMANCE-STANDARD: v1/u);
  assert.match(block, /\.\.\/sdkwork-specs\/APP_PERFORMANCE_ARCHITECTURE_SPEC\.md/u);
  assert.match(block, /First screen must not download the application/u);
  assert.match(block, /web-desktop.*400 KiB JS/u);
  assert.match(block, /web-mobile.*260\/40\/300\/150\/64/u);
  assert.match(block, /transactional.*120\/10\/130\/32\/32/u);
  assert.match(block, /Must load on demand|MUST load on demand/u);
  assert.match(block, /specs\/performance\.spec\.json/u);
  assert.match(block, /CSP/u);
  assert.match(block, /check-app-performance-standard\.mjs/u);
  assert.match(block, /audit-web-app-bundle-budget\.mjs/u);
  assert.match(block, /LIST_QUERY_SPEC\.md/u);
  assert.match(block, /Flutter uses deferred components/u);
  assert.match(block, /Mini programs\/uni-app\/uni-app x use platform subpackages/u);
});

test('sync tool reads workspace roots idempotently via CLI', async () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-agent-perf-ws-'));
  const repo = path.join(workspaceRoot, 'sdkwork-demo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFile(repo, 'AGENTS.md', '# Repository Guidelines\n\nCustom guidance.\n');
  writeFile(path.join(repo, 'apps', 'sdkwork-demo-pc'), 'AGENTS.md', '# PC Guidelines\n');
  writeFile(path.join(repo, 'apps', 'sdkwork-demo-pc', 'node_modules', 'pkg'), 'AGENTS.md', '# ignore\n');

  const { spawnSync } = await import('node:child_process');
  const tool = path.join(import.meta.dirname, 'sync-agent-app-performance-standard.mjs');
  const checkBefore = spawnSync(process.execPath, [tool, '--workspace', workspaceRoot, '--recursive', '--check'], { encoding: 'utf8' });
  assert.equal(checkBefore.status, 1);
  assert.match(checkBefore.stdout, /needs update/u);

  const apply = spawnSync(process.execPath, [tool, '--workspace', workspaceRoot, '--recursive', '--apply'], { encoding: 'utf8' });
  assert.equal(apply.status, 0, apply.stdout + apply.stderr);
  const checkAfter = spawnSync(process.execPath, [tool, '--workspace', workspaceRoot, '--recursive', '--check'], { encoding: 'utf8' });
  assert.equal(checkAfter.status, 0, checkAfter.stdout + checkAfter.stderr);
  assert.match(checkAfter.stdout, /targets\s+: 2/u);

  const top = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  assert.match(top, /Custom guidance\./u);
  assert.match(top, /APP_PERFORMANCE_ARCHITECTURE_SPEC\.md/u);
  assert.match(top, /\.\.\/sdkwork-specs\/tools\/check-app-performance-standard\.mjs/u);

  const nested = fs.readFileSync(path.join(repo, 'apps', 'sdkwork-demo-pc', 'AGENTS.md'), 'utf8');
  assert.match(nested, /PC Guidelines/u);
  assert.match(nested, /\.\.\/\.\.\/\.\.\/sdkwork-specs\/APP_PERFORMANCE_ARCHITECTURE_SPEC\.md/u);
  assert.doesNotMatch(fs.readFileSync(path.join(repo, 'apps', 'sdkwork-demo-pc', 'node_modules', 'pkg', 'AGENTS.md'), 'utf8'), /SDKWORK-APP-PERFORMANCE-STANDARD/u);

  // Apply is idempotent: block appears exactly once.
  const applyAgain = spawnSync(process.execPath, [tool, '--workspace', workspaceRoot, '--recursive', '--apply'], { encoding: 'utf8' });
  assert.equal(applyAgain.status, 0);
  const updatedAgain = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  assert.equal(updatedAgain.match(/<!-- SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->/gu).length, 1);
});

test('sync tool replaces an outdated block in place', async () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-agent-perf-replace-'));
  const repo = path.join(workspaceRoot, 'sdkwork-demo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFile(
    repo,
    'AGENTS.md',
    '# Repository Guidelines\n\n<!-- SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->\nold\n<!-- /SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->\n\nTail guidance.\n',
  );
  const { spawnSync } = await import('node:child_process');
  const tool = path.join(import.meta.dirname, 'sync-agent-app-performance-standard.mjs');
  const apply = spawnSync(process.execPath, [tool, '--workspace', workspaceRoot, '--apply'], { encoding: 'utf8' });
  assert.equal(apply.status, 0, apply.stdout + apply.stderr);
  const content = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  assert.doesNotMatch(content, /\nold\n/u);
  assert.match(content, /Tail guidance\./u);
  assert.equal(content.match(/<!-- SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->/gu).length, 1);
});
