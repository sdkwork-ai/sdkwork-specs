#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { auditFastReleaseReadiness } from './check-fast-release-readiness.mjs';

const VERSION = '1.2.3';
const MIGRATION = 'CREATE TABLE demo_item (id BIGINT PRIMARY KEY);\n';

function write(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function commit(repo, message) {
  git(repo, ['add', '.']);
  git(repo, ['commit', '-m', message]);
}

function publishMain(repo) {
  const head = git(repo, ['rev-parse', 'HEAD']);
  git(repo, ['update-ref', 'refs/remotes/origin/main', head]);
}

function createFixture() {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-fast-release-'));
  const root = path.join(workspace, 'sdkwork-demo-app');
  const dependency = path.join(workspace, 'sdkwork-demo');
  write(
    path.join(root, 'agent.app.config.json'),
    `${JSON.stringify({
      app: { id: 'sdkwork-demo-app' },
      release: { currentVersion: VERSION },
      dependencies: [{ id: 'sdkwork-demo' }],
    }, null, 2)}\n`,
  );
  write(path.join(root, 'package.json'), `${JSON.stringify({ name: 'sdkwork-demo-app', version: VERSION }, null, 2)}\n`);
  write(
    path.join(root, 'agent.workflow.json'),
    `${JSON.stringify({
      release: { defaultVersion: VERSION },
      artifacts: [{ artifactPath: `dist/server/sdkwork-demo-app-${VERSION}-linux-x64.tar.gz` }],
      dependencies: [{ id: 'sdkwork-demo' }],
    }, null, 2)}\n`,
  );
  write(
    path.join(dependency, 'database/database.manifest.json'),
    `${JSON.stringify({ moduleId: 'demo', baselineStrategy: 'baseline-plus-migrations' }, null, 2)}\n`,
  );
  write(
    path.join(dependency, 'database/ddl/baseline/postgres/0001_demo_baseline.sql'),
    'CREATE TABLE demo_item (id BIGINT PRIMARY KEY);\n',
  );
  const migrationPath = path.join(
    dependency,
    'database/migrations/postgres/0001_demo_item.up.sql',
  );
  write(migrationPath, MIGRATION);
  for (const repo of [root, dependency]) {
    git(repo, ['init', '-b', 'main']);
    git(repo, ['config', 'user.email', 'release-test@sdkwork.invalid']);
    git(repo, ['config', 'user.name', 'SDKWork Release Test']);
    commit(repo, 'initial');
    publishMain(repo);
  }
  return { workspace, root, dependency, migrationPath };
}

test('accepts a clean release snapshot with immutable historical migrations', () => {
  const fixture = createFixture();
  try {
    const report = auditFastReleaseReadiness(fixture.root);
    assert.equal(report.ok, true, JSON.stringify(report.issues, null, 2));
    assert.equal(report.version, VERSION);
    assert.ok(report.repositories.includes('sdkwork-demo'));
  } finally {
    rmSync(fixture.workspace, { recursive: true, force: true });
  }
});

test('rejects a migration rewritten after its introducing commit', () => {
  const fixture = createFixture();
  try {
    writeFileSync(
      fixture.migrationPath,
      'CREATE TABLE demo_item (id BIGINT PRIMARY KEY, note TEXT);\n',
      'utf8',
    );
    commit(fixture.dependency, 'change historical migration');
    publishMain(fixture.dependency);
    const report = auditFastReleaseReadiness(fixture.root);
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((issue) => issue.code === 'historical-migration-modified'));
  } finally {
    rmSync(fixture.workspace, { recursive: true, force: true });
  }
});

test('checks current migration bytes against the exported production ledger', () => {
  const fixture = createFixture();
  try {
    const checksum = createHash('sha256').update(MIGRATION).digest('hex');
    const ledgerPath = path.join(fixture.workspace, 'production-ledger.json');
    write(
      ledgerPath,
      `${JSON.stringify({
        environment: 'production',
        migrations: [{ moduleId: 'demo', version: '0001', checksum }],
      }, null, 2)}\n`,
    );
    let report = auditFastReleaseReadiness(fixture.root, { productionLedger: ledgerPath });
    assert.equal(report.ok, true, JSON.stringify(report.issues, null, 2));

    write(
      ledgerPath,
      `${JSON.stringify({
        environment: 'production',
        migrations: [{ moduleId: 'demo', version: '0001', checksum: '0'.repeat(64) }],
      }, null, 2)}\n`,
    );
    report = auditFastReleaseReadiness(fixture.root, { productionLedger: ledgerPath });
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((issue) => issue.code === 'production-ledger-checksum-mismatch'));
  } finally {
    rmSync(fixture.workspace, { recursive: true, force: true });
  }
});

test('rejects release-version drift before packaging', () => {
  const fixture = createFixture();
  try {
    write(
      path.join(fixture.root, 'package.json'),
      `${JSON.stringify({ name: 'sdkwork-demo-app', version: '9.9.9' }, null, 2)}\n`,
    );
    commit(fixture.root, 'drift package version');
    publishMain(fixture.root);
    const report = auditFastReleaseReadiness(fixture.root);
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((issue) => issue.code === 'release-version-drift'));
  } finally {
    rmSync(fixture.workspace, { recursive: true, force: true });
  }
});

test('rejects dirty and unpushed release repositories', () => {
  const fixture = createFixture();
  try {
    writeFileSync(fixture.migrationPath, `${MIGRATION}-- local draft\n`, 'utf8');
    let report = auditFastReleaseReadiness(fixture.root);
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((issue) => issue.code === 'worktree-dirty'));

    commit(fixture.dependency, 'local unpublished release change');
    report = auditFastReleaseReadiness(fixture.root, { allowDirty: true });
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((issue) => issue.code === 'release-commit-unpushed'));
  } finally {
    rmSync(fixture.workspace, { recursive: true, force: true });
  }
});
