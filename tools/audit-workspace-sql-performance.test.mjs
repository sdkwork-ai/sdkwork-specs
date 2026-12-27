import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { auditWorkspace } from './audit-workspace-sql-performance.mjs';

function write(root, relativePath, text) {
  const filePath = path.join(root, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, text);
}

describe('audit-workspace-sql-performance', () => {
  it('detects schema design and SQL query-shape findings and ignores temp backups', () => {
    const workspace = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-sql-audit-'));
    write(
      workspace,
      'sdkwork-demo/database/ddl/baseline/postgres/0001_demo_baseline.sql',
      `
CREATE TABLE IF NOT EXISTS demo_item (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT,
    parent_id BIGINT,
    organization_id BIGINT NOT NULL DEFAULT 0,
    title VARCHAR(255),
    status INTEGER,
    created_at TEXT,
    CONSTRAINT fk_demo_parent FOREIGN KEY (tenant_id) REFERENCES demo_parent (id),
    CONSTRAINT fk_demo_parent_row FOREIGN KEY (parent_id) REFERENCES demo_parent (id)
);
CREATE INDEX IF NOT EXISTS idx_demo_item_tenant_status ON demo_item (tenant_id, status);
`,
    );
    write(
      workspace,
      'sdkwork-demo/crates/demo/src/lib.rs',
      `const SQL: &str = r#"SELECT *, COUNT(*) OVER() AS total FROM demo_item
WHERE tenant_id = $1 AND title ILIKE '%' || $2 || '%' ORDER BY id LIMIT $3 OFFSET $4"#;
const JSON_SQL: &str = "SELECT payload_json->>'kind' FROM demo_item WHERE tenant_id = $1";`,
    );
    write(
      workspace,
      'sdkwork-demo/.tmp/stale/sdkwork-other/database/ddl/baseline/postgres/0001_other_baseline.sql',
      'CREATE TABLE ignored_table (id BIGSERIAL PRIMARY KEY);',
    );
    write(
      workspace,
      'sdkwork-demo/database/ddl/baseline/postgres/0002_retired_baseline.sql',
      `CREATE TABLE retired_table (
    id BIGINT PRIMARY KEY,
    tenant_id BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_retired_tenant ON retired_table (tenant_id);
DROP TABLE IF EXISTS retired_table;`,
    );

    const result = auditWorkspace(workspace);
    assert.equal(result.total.repos, 1);
    assert.equal(result.total.baselineFiles, 2);
    assert.equal(result.total.tables, 1);
    assert.equal(result.total.bigserialCols, 1);
    assert.equal(result.total.varcharCols, 1);
    assert.equal(result.total.nullableTenant, 1);
    assert.equal(result.total.tenantMissingIndex, 0);
    assert.equal(result.total.fkTotal, 2);
    assert.equal(result.total.fkUnindexed, 1);
    assert.equal(result.total.queryPatterns.countWindow.files, 1);
    assert.equal(result.total.queryPatterns.selectStar.files, 1);
    assert.equal(result.total.queryPatterns.offset.files, 1);
    assert.equal(result.total.queryPatterns.leadingLike.files, 1);
    assert.equal(result.total.queryPatterns.jsonExtract.files, 1);
  });

  it('counts a tenant table with no tenant-leading index', () => {
    const workspace = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-sql-audit-'));
    write(
      workspace,
      'sdkwork-demo/database/ddl/baseline/postgres/0001_demo_baseline.sql',
      `CREATE TABLE demo_child (
    id BIGINT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    organization_id BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_demo_child_status ON demo_child (status);`,
    );
    const result = auditWorkspace(workspace);
    assert.equal(result.total.tablesWithTenant ?? 0, 0);
    assert.equal(result.total.tenantMissingIndex, 1);
    assert.equal(result.repos[0].tenantMissingIndexSamples[0], 'demo_child');
  });
});
