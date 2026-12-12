import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  classifyFrontendOnlyRoot,
  isFrontendOnlyModuleName,
  validateFrontendOnlyNoRustBackend,
} from './lib/frontend-only-no-rust-backend.mjs';

const CHECKER = path.resolve(import.meta.dirname, 'check-frontend-only-no-rust-backend.mjs');
const SYNC = path.resolve(import.meta.dirname, 'sync-agent-frontend-only-no-rust-backend-standard.mjs');

function createModule(name, { files = {}, allowlist } = {}) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-only-'));
  const root = path.join(workspace, name);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'AGENTS.md'), `# ${name}\n`, 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
  }
  if (allowlist !== undefined) {
    fs.mkdirSync(path.join(root, 'specs'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'specs', 'frontend-only-no-rust-backend.allow.json'),
      JSON.stringify({ allow: allowlist }, null, 2),
      'utf8',
    );
  }
  return { workspace, root };
}

function cleanup(workspace) {
  fs.rmSync(workspace, { recursive: true, force: true });
}

test('classification applies only to sdkwork-*-admin / sdkwork-*-portal independent modules', () => {
  assert.equal(isFrontendOnlyModuleName('sdkwork-enterprise-admin'), true);
  assert.equal(isFrontendOnlyModuleName('sdkwork-birdcoder2-portal'), true);
  assert.equal(isFrontendOnlyModuleName('sdkwork-portal'), true);
  assert.equal(isFrontendOnlyModuleName('sdkwork-dtupay-portal'), true);

  // The standard applies only to sdkwork- projects.
  assert.equal(isFrontendOnlyModuleName('foo-admin'), false);
  assert.equal(isFrontendOnlyModuleName('enterprise-portal'), false);

  // sdkwork- projects outside the suffixes are never classified.
  assert.equal(isFrontendOnlyModuleName('sdkwork-iam'), false);
  assert.equal(isFrontendOnlyModuleName('sdkwork-aiadmin'), false);
  assert.equal(isFrontendOnlyModuleName('sdkwork-specs'), false);
  assert.equal(isFrontendOnlyModuleName('sdkwork-enterprise-admin-pc'), false);

  assert.deepEqual(classifyFrontendOnlyRoot(path.join('somewhere', 'sdkwork-enterprise-admin')), {
    name: 'sdkwork-enterprise-admin',
    inScope: true,
  });
});

test('a clean frontend-only module passes', () => {
  const { workspace, root } = createModule('sdkwork-birdcoder2-portal', {
    files: {
      'apps/sdkwork-birdcoder2-portal-pc/package.json': '{}\n',
      'apps/sdkwork-birdcoder2-portal-pc/src/index.tsx': 'export {};\n',
    },
  });
  try {
    assert.deepEqual(validateFrontendOnlyNoRustBackend(root), []);
  } finally {
    cleanup(workspace);
  }
});

test('authored Rust backend surface is flagged in an in-scope module', () => {
  const { workspace, root } = createModule('sdkwork-enterprise-admin', {
    files: {
      'Cargo.toml': '[workspace]\nmembers = ["crates/sdkwork-api-enterprise-admin-assembly"]\n',
      'Cargo.lock': '# lock\n',
      'crates/sdkwork-api-enterprise-admin-assembly/Cargo.toml': '[package]\nname = "sdkwork-api-enterprise-admin-assembly"\n',
      'crates/sdkwork-api-enterprise-admin-assembly/src/lib.rs': 'pub fn boot() {}\n',
    },
  });
  try {
    const issues = validateFrontendOnlyNoRustBackend(root);
    const paths = issues.map((issue) => issue.path);
    assert.deepEqual(paths, [
      'Cargo.lock',
      'Cargo.toml',
      'crates/sdkwork-api-enterprise-admin-assembly/Cargo.toml',
      'crates/sdkwork-api-enterprise-admin-assembly/src/lib.rs',
    ]);
    assert.match(issues[0].message, /MODULE_SPEC/);
  } finally {
    cleanup(workspace);
  }
});

test('generated SDK output, caches, and upstream trees are never findings', () => {
  const { workspace, root } = createModule('sdkwork-enterprise-admin', {
    files: {
      'sdks/sdkwork-enterprise-admin-backend-sdk/sdkwork-enterprise-admin-backend-sdk-rust/generated/Cargo.toml': '[package]\n',
      'node_modules/some-dep/Cargo.toml': '[package]\n',
      'external/upstream/crates/x/src/lib.rs': 'pub fn x() {}\n',
      'apps/sdkwork-enterprise-admin-pc/node_modules/.vite/deps/Cargo.toml': '[package]\n',
    },
  });
  try {
    assert.deepEqual(validateFrontendOnlyNoRustBackend(root), []);
  } finally {
    cleanup(workspace);
  }
});

test('out-of-classification roots are never flagged, even with Rust backends', () => {
  for (const name of ['sdkwork-iam', 'foo-admin']) {
    const { workspace, root } = createModule(name, {
      files: {
        'Cargo.toml': '[workspace]\n',
        'crates/sdkwork-iam-service/src/lib.rs': 'pub fn x() {}\n',
      },
    });
    try {
      assert.deepEqual(validateFrontendOnlyNoRustBackend(root), []);
    } finally {
      cleanup(workspace);
    }
  }
});

test('an allowlist entry with a written reason exempts existing surface only', () => {
  const { workspace, root } = createModule('sdkwork-portal', {
    files: {
      'crates/sdkwork-routes-portal-app-api/Cargo.toml': '[package]\nname = "sdkwork-routes-portal-app-api"\n',
      'crates/sdkwork-routes-portal-app-api/src/lib.rs': 'pub fn x() {}\n',
      'crates/sdkwork-new-backend/Cargo.toml': '[package]\nname = "sdkwork-new-backend"\n',
    },
    allowlist: [
      {
        path: 'crates/sdkwork-routes-portal-app-api',
        reason: 'canonical platform/portal domain backend owned by this repository; recorded exception, no expansion',
      },
    ],
  });
  try {
    const issues = validateFrontendOnlyNoRustBackend(root);
    assert.deepEqual(issues.map((issue) => issue.path), ['crates/sdkwork-new-backend/Cargo.toml']);
  } finally {
    cleanup(workspace);
  }
});

test('an allowlist entry without a reason does not exempt anything', () => {
  const { workspace, root } = createModule('sdkwork-portal', {
    files: {
      'crates/sdkwork-routes-portal-app-api/Cargo.toml': '[package]\n',
    },
    allowlist: [{ path: 'crates/sdkwork-routes-portal-app-api', reason: '   ' }],
  });
  try {
    const issues = validateFrontendOnlyNoRustBackend(root);
    assert.equal(issues.some((issue) => issue.kind === 'allowlist-missing-reason'), true);
    assert.equal(issues.some((issue) => issue.path === 'crates/sdkwork-routes-portal-app-api/Cargo.toml'), true);
  } finally {
    cleanup(workspace);
  }
});

test('a stale allowlist entry that matches nothing is itself a finding', () => {
  const { workspace, root } = createModule('sdkwork-birdcoder2-portal', {
    allowlist: [{ path: 'crates/legacy', reason: 'was removed last year' }],
  });
  try {
    const issues = validateFrontendOnlyNoRustBackend(root);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].kind, 'allowlist-unused');
  } finally {
    cleanup(workspace);
  }
});

test('the checker CLI exits 1 on a violation and 0 when clean or out of scope', () => {
  const dirty = createModule('sdkwork-enterprise-admin', {
    files: { 'Cargo.toml': '[workspace]\n' },
  });
  const clean = createModule('sdkwork-birdcoder2-portal', {});
  const outOfScope = createModule('sdkwork-iam', {
    files: { 'Cargo.toml': '[workspace]\n' },
  });
  try {
    const dirtyRun = spawnSync(process.execPath, [CHECKER, '--root', dirty.root], { encoding: 'utf8' });
    assert.equal(dirtyRun.status, 1);
    assert.match(dirtyRun.stdout, /sdkwork-enterprise-admin: FAIL/);

    const cleanRun = spawnSync(process.execPath, [CHECKER, '--root', clean.root], { encoding: 'utf8' });
    assert.equal(cleanRun.status, 0);
    assert.match(cleanRun.stdout, /ok \(frontend-only/);

    const skippedRun = spawnSync(process.execPath, [CHECKER, '--root', outOfScope.root], { encoding: 'utf8' });
    assert.equal(skippedRun.status, 0);
    assert.match(skippedRun.stdout, /skipped/);
  } finally {
    cleanup(dirty.workspace);
    cleanup(clean.workspace);
    cleanup(outOfScope.workspace);
  }
});

test('the sync tool writes the managed block only into in-scope modules', () => {
  const inScope = createModule('sdkwork-birdcoder2-portal', {});
  const outOfScope = createModule('sdkwork-iam', {});
  try {
    const apply = spawnSync(
      process.execPath,
      [SYNC, '--workspace', inScope.workspace, '--root', inScope.root, '--apply'],
      { encoding: 'utf8' },
    );
    assert.equal(apply.status, 0, apply.stdout + apply.stderr);
    const agents = fs.readFileSync(path.join(inScope.root, 'AGENTS.md'), 'utf8');
    assert.match(agents, /SDKWORK-FRONTEND-ONLY-NO-RUST-BACKEND-STANDARD: v1/);
    assert.match(agents, /MUST NOT author\s+a Rust backend/);
    assert.match(agents, /check-frontend-only-no-rust-backend\.mjs --root \./);

    // Re-running is idempotent: the block appears exactly once.
    const again = spawnSync(
      process.execPath,
      [SYNC, '--workspace', inScope.workspace, '--root', inScope.root, '--apply'],
      { encoding: 'utf8' },
    );
    assert.equal(again.status, 0, again.stdout + again.stderr);
    const agentsAfter = fs.readFileSync(path.join(inScope.root, 'AGENTS.md'), 'utf8');
    assert.equal(agentsAfter.split('<!-- SDKWORK-FRONTEND-ONLY-NO-RUST-BACKEND-STANDARD: v1 -->').length - 1, 1);

    // --check passes after applying, and an out-of-scope root is skipped untouched.
    const check = spawnSync(
      process.execPath,
      [SYNC, '--workspace', inScope.workspace, '--root', inScope.root, '--check'],
      { encoding: 'utf8' },
    );
    assert.equal(check.status, 0, check.stdout + check.stderr);

    const skipped = spawnSync(
      process.execPath,
      [SYNC, '--workspace', outOfScope.workspace, '--root', outOfScope.root, '--apply'],
      { encoding: 'utf8' },
    );
    assert.equal(skipped.status, 0, skipped.stdout + skipped.stderr);
    assert.match(skipped.stdout, /skipped/);
    assert.equal(fs.readFileSync(path.join(outOfScope.root, 'AGENTS.md'), 'utf8'), '# sdkwork-iam\n');
  } finally {
    cleanup(inScope.workspace);
    cleanup(outOfScope.workspace);
  }
});
