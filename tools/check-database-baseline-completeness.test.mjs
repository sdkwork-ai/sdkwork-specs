#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateBaselineCompleteness } from './lib/database-baseline-completeness.mjs';

function scaffold(manifestFields, baselineSql, migrations, extraFiles = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-baseline-completeness-'));
  const databaseDir = path.join(root, 'database');
  fs.mkdirSync(path.join(databaseDir, 'ddl/baseline/postgres'), { recursive: true });
  fs.mkdirSync(path.join(databaseDir, 'migrations/postgres'), { recursive: true });
  fs.writeFileSync(
    path.join(databaseDir, 'database.manifest.json'),
    `${JSON.stringify({
      schemaVersion: 2,
      kind: 'sdkwork.database.module',
      databaseRole: 'authoritative-server',
      moduleId: 'demo',
      baselineStrategy: 'baseline-plus-migrations',
      engines: ['postgres'],
      defaultEngine: 'postgres',
      tablePrefix: 'demo_',
      ...manifestFields,
    }, null, 2)}\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(databaseDir, 'ddl/baseline/postgres/0001_demo_baseline.sql'),
    baselineSql,
    'utf8',
  );
  for (const [name, sql] of Object.entries(migrations)) {
    fs.writeFileSync(path.join(databaseDir, 'migrations/postgres', name), sql, 'utf8');
  }
  for (const [name, content] of Object.entries(extraFiles)) {
    fs.writeFileSync(path.join(databaseDir, name), content, 'utf8');
  }
  return databaseDir;
}

const completeDatabase = scaffold(
  {},
  `
  -- CREATE TABLE baseline_comment_only (id BIGINT);
  CREATE TABLE IF NOT EXISTS demo_probe (
    id BIGINT PRIMARY KEY,
    status INTEGER,
    memo TEXT,
    CONSTRAINT uk_demo_probe_label UNIQUE (label)
  );
  CREATE INDEX IF NOT EXISTS idx_demo_probe_created ON demo_probe (created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS uk_demo_probe_external ON demo_probe (external_id);
  CREATE INDEX IF NOT EXISTS idx_demo_probe_status ON demo_probe (status);
  CREATE TABLE demo_audit (id BIGINT);
  CREATE OR REPLACE FUNCTION demo_compute() RETURNS INTEGER LANGUAGE sql AS $fn$
    SELECT 1; -- CREATE TABLE ignored_in_function (id BIGINT);
  $fn$;
  CREATE VIEW demo_probe_view AS SELECT id FROM demo_probe;
  CREATE TRIGGER trg_demo_probe BEFORE UPDATE ON demo_probe FOR EACH ROW EXECUTE FUNCTION demo_compute();
  `,
  {
    '0001_add_status.up.sql': `
      ALTER TABLE demo_probe ADD COLUMN status INTEGER;
      CREATE TABLE demo_audit (id BIGINT);
      ALTER TABLE demo_old RENAME TO demo_renamed;
    `,
    '0002_retire_and_reconcile.up.sql': `
      DROP TABLE IF EXISTS demo_renamed;
      CREATE UNIQUE INDEX IF NOT EXISTS uk_demo_probe_external ON demo_probe (external_id);
      CREATE INDEX IF NOT EXISTS idx_demo_probe_status ON demo_probe (status);
      ALTER TABLE demo_probe ADD COLUMN note TEXT;
      ALTER TABLE demo_probe RENAME COLUMN note TO memo;
    `,
  },
);
const complete = validateBaselineCompleteness(completeDatabase);
assert.equal(complete.ok, true, complete.failures.join('\n'));
assert.equal(complete.checkedMigrations, 2);

const incompleteDatabase = scaffold(
  {},
  'CREATE TABLE demo_probe (id BIGINT PRIMARY KEY);\n',
  {
    '0001_missing_objects.up.sql': `
      ALTER TABLE demo_probe ADD COLUMN status INTEGER;
      ALTER TABLE demo_probe RENAME COLUMN status TO state;
      CREATE TABLE demo_missing (id BIGINT);
      CREATE INDEX idx_demo_missing_scope ON demo_missing (scope);
      CREATE OR REPLACE FUNCTION demo_missing_fn() RETURNS INTEGER LANGUAGE sql AS $$ SELECT 1 $$;
      CREATE VIEW demo_missing_view AS SELECT 1 AS one;
      CREATE TRIGGER trg_demo_missing BEFORE UPDATE ON demo_probe FOR EACH ROW EXECUTE FUNCTION demo_missing_fn();
    `,
  },
);
const incomplete = validateBaselineCompleteness(incompleteDatabase);
assert.equal(incomplete.ok, false);
const joined = incomplete.failures.join('\n');
assert.match(joined, /missing table object\(s\).*demo_missing/u);
assert.match(joined, /missing column object\(s\).*demo_probe\.state/u);
assert.match(joined, /missing index object\(s\).*idx_demo_missing_scope/u);
assert.match(joined, /missing function object\(s\).*demo_missing_fn/u);
assert.match(joined, /missing view object\(s\).*demo_missing_view/u);
assert.match(joined, /missing trigger object\(s\).*trg_demo_missing/u);

const constraintCoversIndexDatabase = scaffold(
  {},
  'CREATE TABLE demo_probe (id BIGINT PRIMARY KEY, CONSTRAINT uk_demo_probe_scope UNIQUE (scope));\n',
  {
    '0001_unique_scope.up.sql': 'CREATE UNIQUE INDEX IF NOT EXISTS uk_demo_probe_scope ON demo_probe (scope);\n',
  },
);
assert.equal(validateBaselineCompleteness(constraintCoversIndexDatabase).ok, true);

const exceptionDatabase = scaffold(
  {},
  'CREATE TABLE demo_probe (id BIGINT PRIMARY KEY);\n',
  {
    '0001_foreign.up.sql': `
      CREATE TABLE foreign_owned (id BIGINT);
      CREATE INDEX idx_foreign_owned_scope ON foreign_owned (scope);
    `,
  },
  {
    'baseline-completeness-exceptions.json': `${JSON.stringify({
      schemaVersion: 1,
      kind: 'sdkwork.database.baseline-completeness-exceptions',
      exceptions: [
        { kind: 'table', name: 'foreign_owned', owner: 'sibling', reason: 'owned by sibling module' },
        { kind: 'index', name: 'idx_foreign_owned_scope', owner: 'sibling', reason: 'index on sibling table' },
      ],
    }, null, 2)}\n`,
  },
);
assert.equal(validateBaselineCompleteness(exceptionDatabase).ok, true);

const staleExceptionDatabase = scaffold(
  {},
  'CREATE TABLE demo_probe (id BIGINT PRIMARY KEY);\n',
  { '0001_noop.up.sql': 'SELECT 1;\n' },
  {
    'baseline-completeness-exceptions.json': `${JSON.stringify({
      schemaVersion: 1,
      kind: 'sdkwork.database.baseline-completeness-exceptions',
      exceptions: [
        { kind: 'table', name: 'foreign_owned', owner: 'sibling', reason: 'stale exception must fail' },
      ],
    }, null, 2)}\n`,
  },
);
const staleException = validateBaselineCompleteness(staleExceptionDatabase);
assert.equal(staleException.ok, false);
assert.match(staleException.failures.join('\n'), /exception table:foreign_owned no longer matches/u);

const danglingMarkerDatabase = scaffold(
  {},
  'CREATE TABLE demo_probe (id BIGINT PRIMARY KEY);\n-- folded migration: migrations/postgres/0001_retired.up.sql\nALTER TABLE demo_probe ADD COLUMN retired_flag BOOLEAN;\n',
  { '0001_noop.up.sql': 'SELECT 1;\n' },
);
const danglingMarker = validateBaselineCompleteness(danglingMarkerDatabase);
assert.equal(danglingMarker.ok, false);
assert.match(danglingMarker.failures.join('\n'), /dangling folded migration marker/u);

const migrationsOnlyDatabase = scaffold(
  { baselineStrategy: 'migrations-only' },
  '',
  { '0001_init.up.sql': 'CREATE TABLE demo_probe (id BIGINT PRIMARY KEY);\n' },
);
assert.equal(validateBaselineCompleteness(migrationsOnlyDatabase).skipped, true);

const clientLocalDatabase = scaffold(
  { databaseRole: 'client-local' },
  '',
  {},
);
assert.equal(validateBaselineCompleteness(clientLocalDatabase).skipped, true);

console.log('database-baseline-completeness.test.mjs passed');
