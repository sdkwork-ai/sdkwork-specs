#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

import { buildListQueryBlock, applyListQueryBlock } from './sync-agent-list-query-standard.mjs';

function writeFile(root, relativePath, content = '') {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

test('buildListQueryBlock carries anti-N+1, batch hydration, architecture, concurrency, and gate constraints', () => {
  const block = buildListQueryBlock('../sdkwork-specs');
  assert.match(block, /SDKWORK-LIST-QUERY-STANDARD: v1/u);
  assert.match(block, /\.\.\/sdkwork-specs\/LIST_QUERY_SPEC\.md/u);
  assert.match(block, /\.\.\/sdkwork-specs\/PAGINATION_SPEC\.md/u);
  assert.match(block, /Row fan-out \/ N\+1 is strictly forbidden/u);
  assert.match(block, /Promise\.all\(rows\.map/u);
  assert.match(block, /Batch hydration is mandatory/u);
  assert.match(block, /constant number of set-based operations/u);
  assert.match(block, /High cohesion, low coupling, owner contract/u);
  assert.match(block, /High performance and concurrency/u);
  assert.match(block, /O\(1\).*row count/u);
  assert.match(block, /check-pagination\.mjs/u);
  assert.match(block, /sync-agent-list-query-standard\.mjs/u);
  assert.match(block, /query or request count/u);
});

test('sync tool updates independent modules and nested modules idempotently via CLI', () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-agent-list-query-ws-'));
  const repo = path.join(workspaceRoot, 'sdkwork-demo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFile(repo, 'AGENTS.md', '# Repository Guidelines\n\nCustom guidance.\n');
  writeFile(path.join(repo, 'apps', 'sdkwork-demo-pc'), 'AGENTS.md', '# PC Guidelines\n');
  writeFile(path.join(repo, 'apps', 'sdkwork-demo-pc', 'node_modules', 'pkg'), 'AGENTS.md', '# ignore\n');

  const tool = path.join(import.meta.dirname, 'sync-agent-list-query-standard.mjs');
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
  assert.match(top, /LIST_QUERY_SPEC\.md/u);
  assert.match(top, /\.\.\/sdkwork-specs\/tools\/sync-agent-list-query-standard\.mjs/u);

  const nested = fs.readFileSync(path.join(repo, 'apps', 'sdkwork-demo-pc', 'AGENTS.md'), 'utf8');
  assert.match(nested, /PC Guidelines/u);
  assert.match(nested, /\.\.\/\.\.\/\.\.\/sdkwork-specs\/LIST_QUERY_SPEC\.md/u);
  assert.doesNotMatch(
    fs.readFileSync(path.join(repo, 'apps', 'sdkwork-demo-pc', 'node_modules', 'pkg', 'AGENTS.md'), 'utf8'),
    /SDKWORK-LIST-QUERY-STANDARD/u,
  );

  const applyAgain = spawnSync(process.execPath, [tool, '--workspace', workspaceRoot, '--recursive', '--apply'], { encoding: 'utf8' });
  assert.equal(applyAgain.status, 0);
  const updatedAgain = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  assert.equal(updatedAgain.match(/<!-- SDKWORK-LIST-QUERY-STANDARD: v1 -->/gu).length, 1);
});

test('sync tool replaces an outdated block and a legacy pagination section in place', () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-agent-list-query-replace-'));
  const repo = path.join(workspaceRoot, 'sdkwork-demo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFile(
    repo,
    'AGENTS.md',
    '# Repository Guidelines\n\n<!-- SDKWORK-LIST-QUERY-STANDARD: v1 -->\nold\n<!-- /SDKWORK-LIST-QUERY-STANDARD: v1 -->\n\nTail guidance.\n',
  );

  const tool = path.join(import.meta.dirname, 'sync-agent-list-query-standard.mjs');
  const apply = spawnSync(process.execPath, [tool, '--workspace', workspaceRoot, '--apply'], { encoding: 'utf8' });
  assert.equal(apply.status, 0, apply.stdout + apply.stderr);
  const content = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  assert.doesNotMatch(content, /\nold\n/u);
  assert.match(content, /Tail guidance\./u);
  assert.equal(content.match(/<!-- SDKWORK-LIST-QUERY-STANDARD: v1 -->/gu).length, 1);

  const legacy = [
    '# Repository Guidelines',
    '',
    '## List And Search Pagination',
    '',
    'Old unmanaged pagination text.',
    '',
    '## Human Review Rules',
    '',
    'Keep this tail.',
    '',
  ].join('\n');
  const block = buildListQueryBlock('../sdkwork-specs');
  const migrated = applyListQueryBlock(legacy, block);
  assert.doesNotMatch(migrated, /Old unmanaged pagination text/u);
  assert.match(migrated, /SDKWORK-LIST-QUERY-STANDARD: v1/u);
  assert.match(migrated, /## Human Review Rules/u);
  assert.match(migrated, /Keep this tail\./u);
  assert.equal(migrated.match(/## List And Search Pagination/gu).length, 1);
});
