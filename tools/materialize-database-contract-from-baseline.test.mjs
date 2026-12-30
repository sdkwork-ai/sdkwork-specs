import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const toolPath = fileURLToPath(
  new URL('./materialize-database-contract-from-baseline.mjs', import.meta.url),
);

function write(root, relativePath, content) {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function runTool(root) {
  execFileSync(
    process.execPath,
    [
      toolPath,
      '--root', root,
      '--baseline', 'database/ddl/baseline/postgres/0001_test_baseline.sql',
      '--module-id', 'test',
      '--owner', 'test-platform',
    ],
    { stdio: 'pipe' },
  );
}

test('materialization preserves semantic contract metadata and is idempotent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-database-materialize-'));
  write(
    root,
    'database/ddl/baseline/postgres/0001_test_baseline.sql',
    [
      'CREATE TABLE IF NOT EXISTS alpha_record (id BIGINT PRIMARY KEY);',
      'CREATE TABLE IF NOT EXISTS beta_record (id BIGINT PRIMARY KEY);',
      '',
    ].join('\n'),
  );
  write(
    root,
    'database/database.manifest.json',
    `${JSON.stringify({
      schemaVersion: 2,
      databaseRole: 'authoritative-server',
      contractVersion: '1.4.0',
      engines: ['postgres'],
      defaultEngine: 'postgres',
      lifecycle: { autoMigrate: false },
    }, null, 2)}\n`,
  );
  write(
    root,
    'database/contract/schema.yaml',
    [
      'schema_version: 1',
      'kind: sdkwork.database.schema',
      'database_role: authoritative-server',
      'module_id: test',
      'contract_version: 1.4.0',
      'owner_team: test-platform',
      'compliance_level: L2',
      'engines:',
      '  - postgres',
      'table_prefixes:',
      '  - alpha_',
      '  - beta_',
      'tables:',
      '  - name: alpha_record',
      '    lifecycle_status: active',
      '    owner: test-platform',
      '    indexes:',
      '      - name: uk_alpha_record_id',
      '        columns:',
      '          - id',
      '        unique: true',
      '',
    ].join('\n'),
  );

  runTool(root);

  const schemaPath = path.join(root, 'database/contract/schema.yaml');
  const manifestPath = path.join(root, 'database/database.manifest.json');
  const firstSchema = fs.readFileSync(schemaPath, 'utf8');
  const firstManifest = fs.readFileSync(manifestPath, 'utf8');
  assert.match(firstSchema, /^contract_version: 1\.4\.0$/m);
  assert.match(firstSchema, /^table_prefixes:\n  - alpha_\n  - beta_$/m);
  assert.match(firstSchema, /name: uk_alpha_record_id/);
  assert.match(firstSchema, /^  - name: beta_record$/m);
  assert.equal(JSON.parse(firstManifest).contractVersion, '1.4.0');
  assert.equal(JSON.parse(firstManifest).lifecycle.autoMigrate, false);

  runTool(root);

  assert.equal(fs.readFileSync(schemaPath, 'utf8'), firstSchema);
  assert.equal(fs.readFileSync(manifestPath, 'utf8'), firstManifest);
});

test('materialization preserves trailing top-level schema sections after the table list', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-database-trailing-'));
  write(
    root,
    'database/ddl/baseline/postgres/0001_test_baseline.sql',
    [
      'CREATE TABLE IF NOT EXISTS alpha_record (id BIGINT PRIMARY KEY);',
      'CREATE TABLE IF NOT EXISTS beta_record (id BIGINT PRIMARY KEY);',
      '',
    ].join('\n'),
  );
  write(
    root,
    'database/database.manifest.json',
    `${JSON.stringify({
      schemaVersion: 2,
      databaseRole: 'authoritative-server',
      contractVersion: '1.0.0',
      engines: ['postgres'],
      defaultEngine: 'postgres',
      lifecycle: { autoMigrate: false },
    }, null, 2)}\n`,
  );
  write(
    root,
    'database/contract/schema.yaml',
    [
      'schema_version: 1',
      'kind: sdkwork.database.schema',
      'database_role: authoritative-server',
      'module_id: test',
      'contract_version: 1.0.0',
      'owner_team: test-platform',
      'compliance_level: L2',
      'engines:',
      '  - postgres',
      'table_prefix: alpha_',
      'tables:',
      '  - name: alpha_record',
      '    lifecycle_status: active',
      '    owner: test-platform',
      '# trailing authored overrides',
      'engine_overrides:',
      '  postgres:',
      '    alpha_record:',
      '      columns: []',
      '',
    ].join('\n'),
  );
  runTool(root);
  const schemaPath = path.join(root, 'database/contract/schema.yaml');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  assert.match(schema, /^  - name: beta_record$/m);
  assert.match(schema, /^  - name: alpha_record$/m);
  assert.match(schema, /^# trailing authored overrides\nengine_overrides:\n  postgres:\n    alpha_record:\n      columns: \[\]$/m);
  assert.ok(schema.indexOf('beta_record') < schema.indexOf('engine_overrides'));
});

test('materialization resolves schema-qualified and quoted table identifiers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-database-schema-qualified-'));
  write(
    root,
    'database/ddl/baseline/postgres/0001_test_baseline.sql',
    [
      'CREATE TABLE sdkwork_ai_prod.commerce_order (id BIGINT PRIMARY KEY);',
      'CREATE TABLE IF NOT EXISTS "public"."beta_record" (id BIGINT PRIMARY KEY);',
      '',
    ].join('\n'),
  );
  write(
    root,
    'database/database.manifest.json',
    `${JSON.stringify({
      schemaVersion: 2,
      databaseRole: 'authoritative-server',
      contractVersion: '1.0.0',
      engines: ['postgres'],
      defaultEngine: 'postgres',
      lifecycle: { autoMigrate: false },
    }, null, 2)}\n`,
  );
  write(
    root,
    'database/contract/schema.yaml',
    [
      'schema_version: 1',
      'kind: sdkwork.database.schema',
      'database_role: authoritative-server',
      'module_id: test',
      'contract_version: 1.0.0',
      'owner_team: test-platform',
      'compliance_level: L2',
      'engines:',
      '  - postgres',
      'table_prefix: commerce_',
      'tables:',
      '',
    ].join('\n'),
  );
  runTool(root);
  const registry = JSON.parse(
    fs.readFileSync(path.join(root, 'database/contract/table-registry.json'), 'utf8'),
  );
  assert.deepEqual(
    registry.tables.map((entry) => entry.table_name),
    ['commerce_order', 'beta_record'],
  );
});

test('materialization rejects mismatched contract versions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-database-version-mismatch-'));
  write(
    root,
    'database/ddl/baseline/postgres/0001_test_baseline.sql',
    'CREATE TABLE IF NOT EXISTS test_record (id BIGINT PRIMARY KEY);\n',
  );
  write(
    root,
    'database/database.manifest.json',
    `${JSON.stringify({
      schemaVersion: 2,
      databaseRole: 'authoritative-server',
      contractVersion: '2.0.0',
      engines: ['postgres'],
      defaultEngine: 'postgres',
      lifecycle: {},
    })}\n`,
  );
  write(
    root,
    'database/contract/schema.yaml',
    'contract_version: 1.0.0\ntables:\n  - name: test_record\n',
  );

  assert.throws(
    () => runTool(root),
    /database contract version mismatch: manifest=2\.0\.0, schema=1\.0\.0/,
  );
});

test('materialization rejects client-local and mixed-engine manifests', () => {
  for (const manifest of [
    {
      schemaVersion: 2,
      databaseRole: 'client-local',
      contractVersion: '1.0.0',
      engines: ['sqlite'],
      defaultEngine: 'sqlite',
    },
    {
      schemaVersion: 2,
      databaseRole: 'authoritative-server',
      contractVersion: '1.0.0',
      engines: ['postgres', 'sqlite'],
      defaultEngine: 'postgres',
    },
  ]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-database-role-rejection-'));
    write(
      root,
      'database/ddl/baseline/postgres/0001_test_baseline.sql',
      'CREATE TABLE IF NOT EXISTS test_record (id BIGINT PRIMARY KEY);\n',
    );
    write(root, 'database/database.manifest.json', `${JSON.stringify(manifest)}\n`);

    assert.throws(
      () => runTool(root),
      /contract materialization requires databaseRole=authoritative-server|authoritative contract materialization requires engines=\[postgres\] and defaultEngine=postgres/,
    );
  }
});
