import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  MARKER_END,
  MARKER_START,
  applyOpenLibsBlock,
  buildOpenLibsBlock,
  specsRelative,
} from './sync-agent-open-libs-standard.mjs';

const SYNC = path.resolve(import.meta.dirname, 'sync-agent-open-libs-standard.mjs');

test('the managed block is a progressive router, not a spec copy', () => {
  const block = buildOpenLibsBlock('../sdkwork-specs');
  assert.ok(block.startsWith(MARKER_START));
  assert.ok(block.endsWith(MARKER_END));
  assert.ok(block.includes('../sdkwork-specs/OPEN_LIBS_SPEC.md'));
  assert.ok(block.includes('check-open-libs-standard.mjs --root .'));
  assert.ok(block.includes('sdkwork-open-libs'));
  assert.equal(block.includes('https://'), false);
  assert.equal(block.includes('api.weixin'), false);
  assert.equal(block.includes('openapi.alipay'), false);
  assert.equal(block.includes('appleid.apple'), false);
});

test('applying the block is idempotent and replaces a stale copy', () => {
  const block = buildOpenLibsBlock('../sdkwork-specs');
  const base = '# Repository Guidelines\n\n## SDKWORK Standards\n';
  const once = applyOpenLibsBlock(base, block);
  assert.ok(once.includes(block));
  assert.equal(applyOpenLibsBlock(once, block), once);
  const stale = once.replace('check-open-libs-standard', 'old-check-open-libs');
  const refreshed = applyOpenLibsBlock(stale, block);
  assert.equal(refreshed, once);
  assert.equal((refreshed.match(/SDKWORK-OPEN-LIBS-STANDARD/g) ?? []).length, 2);
});

test('relative specs paths match repository and nested module depth', () => {
  const root = path.join(os.tmpdir(), 'ws');
  assert.equal(specsRelative(path.join(root, 'sdkwork-iam', 'AGENTS.md'), root), '../sdkwork-specs');
  assert.equal(
    specsRelative(path.join(root, 'sdkwork-iam', 'apps', 'pc', 'AGENTS.md'), root),
    '../../../sdkwork-specs',
  );
  assert.equal(specsRelative(path.join(root, 'sdkwork-specs', 'AGENTS.md'), root), '.');
});

test('the CLI applies and then checks a repository AGENTS.md', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'open-libs-agents-'));
  const repo = path.join(workspace, 'sdkwork-example');
  try {
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Repository Guidelines\n\n## SDKWORK Standards\n', 'utf8');
    const checkBefore = spawnSync(process.execPath, [SYNC, '--root', repo, '--check'], { encoding: 'utf8' });
    assert.equal(checkBefore.status, 1);
    const applied = spawnSync(process.execPath, [SYNC, '--root', repo, '--apply'], { encoding: 'utf8' });
    assert.equal(applied.status, 0);
    const checkAfter = spawnSync(process.execPath, [SYNC, '--root', repo, '--check'], { encoding: 'utf8' });
    assert.equal(checkAfter.status, 0);
    const text = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
    assert.ok(text.includes(MARKER_START));
    assert.equal((text.match(/<!-- SDKWORK-OPEN-LIBS-STANDARD: v1 -->/g) ?? []).length, 1);
    assert.equal((text.match(/<!-- \/SDKWORK-OPEN-LIBS-STANDARD: v1 -->/g) ?? []).length, 1);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
