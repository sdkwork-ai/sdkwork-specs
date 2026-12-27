#!/usr/bin/env node
/**
 * Workspace SQL and database performance audit.
 *
 * Heuristic read-only inventory for SDKWork workspace repositories:
 * - parses authoritative PostgreSQL `database/ddl/baseline/postgres/*.sql`;
 * - inventories schema type/design findings (type variants, forbidden ids,
 *   nullable scope columns, missing tenant-leading/reference indexes, FK type
 *   mismatches, duplicate leading index column sets);
 * - scans Rust `src/` SQL text for common query-shape risks (COUNT(*) OVER(),
 *   OFFSET, SELECT *, leading-wildcard LIKE/ILIKE, JSON extraction).
 *
 * Usage:
 *   node tools/audit-workspace-sql-performance.mjs --workspace .. [--json]
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SKIP_DIRS = new Set([
  'node_modules',
  'target',
  'dist',
  'vendor',
  '.git',
  'origin.git',
  '.workbuddy',
  '.tmp-ops',
  '.sdkwork',
  '.sdkwork-ci-verify',
  'round2',
  '.local-tools',
  'bin',
  'configs',
  'docs',
  'seed',
]);

const QUERY_PATTERNS = [
  {
    key: 'countWindow',
    label: 'COUNT(*) OVER() total windows',
    regex: /COUNT\(\s*\*\s*\)\s+OVER\s*\(/i,
  },
  {
    key: 'offset',
    label: 'OFFSET pagination',
    regex: /OFFSET\s+(?:\$[0-9]+|[0-9]+)/i,
  },
  {
    key: 'selectStar',
    label: 'SELECT * projection',
    regex: /SELECT\s+\*/i,
  },
  {
    key: 'leadingLike',
    label: "Leading-wildcard LIKE/ILIKE",
    regex: /(?:I?LIKE)\s+'%/i,
  },
  {
    key: 'jsonExtract',
    label: 'JSON extraction in SQL text',
    regex: /(?:->>|#>>|jsonb_extract_path_text\s*\()/i,
  },
];

function normalizeType(raw) {
  let t = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (t.startsWith('timestamp with time zone') || t.startsWith('timestamptz')) return 'timestamptz';
  if (
    t.startsWith('timestamp without time zone') ||
    t === 'timestamp' ||
    t.startsWith('timestamp(') ||
    t.startsWith('timestamp ')
  ) {
    return 'timestamp';
  }
  if (t.startsWith('character varying') || t.startsWith('varchar')) return 'varchar';
  if (t.startsWith('character') || t === 'char') return 'char';
  if (t === 'int' || t === 'int4' || t === 'integer') return 'integer';
  if (t === 'int8' || t === 'bigint') return 'bigint';
  if (t === 'int2' || t === 'smallint') return 'smallint';
  if (t === 'bigserial') return 'bigserial';
  if (t === 'serial') return 'serial';
  if (t === 'bool' || t === 'boolean') return 'boolean';
  if (t === 'decimal' || t.startsWith('numeric') || t.startsWith('decimal')) return 'numeric';
  if (t === 'float8' || t === 'double precision' || t.startsWith('double')) return 'double';
  if (t === 'float4' || t === 'real') return 'real';
  if (t === 'float') return 'float';
  if (t.startsWith('jsonb')) return 'jsonb';
  if (t.startsWith('json')) return 'json';
  if (t.startsWith('text')) return 'text';
  if (t.startsWith('uuid')) return 'uuid';
  if (t.startsWith('bytea')) return 'bytea';
  if (t.startsWith('date')) return 'date';
  return t.split(' ')[0].split('(')[0];
}

function splitTopLevel(text) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

function columnList(text) {
  return text
    .split(',')
    .map((part) =>
      part
        .trim()
        .replace(/"/g, '')
        .split(/\s+/)[0]
        .toLowerCase(),
    )
    .filter(Boolean);
}

function walkFiles(root, predicate, out = [], depth = 0) {
  if (depth > 10) return out;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (
        SKIP_DIRS.has(entry.name) ||
        entry.name.startsWith('.local') ||
        entry.name.startsWith('.tmp')
      ) {
        continue;
      }
      walkFiles(full, predicate, out, depth + 1);
    } else if (entry.isFile() && predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

function parseBaseline(sql, repoFacts) {
  const sqlClean = sql.replace(/--[^\n]*/g, '');
  const droppedTables = new Set();
  for (const drop of sqlClean.matchAll(/(?:^|;)\s*drop\s+table\s+(?:if\s+exists\s+)?([a-z0-9_."]+)/gi)) {
    droppedTables.add(drop[1].replace(/"/g, '').split('.').pop().toLowerCase());
  }
  const tables = new Map();
  const tableRe =
    /create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z0-9_."]+)\s*\(([\s\S]*?)\)\s*(?:partition by[^;]*)?;/gi;
  let match;
  while ((match = tableRe.exec(sqlClean))) {
    const table = match[1].replace(/"/g, '').split('.').pop();
    if (droppedTables.has(table.toLowerCase())) continue;
    const cols = new Map();
    const pkCols = [];
    const fks = [];
    repoFacts.tables += 1;
    for (const rawPart of splitTopLevel(match[2])) {
      const line = rawPart.replace(/\s+/g, ' ');
      const constraint = line.match(
        /^(?:constraint\s+[a-z0-9_]+\s+)?(primary key|unique|foreign key|check|exclude)\b([\s\S]*)$/i,
      );
      if (constraint) {
        const kind = constraint[1].toLowerCase();
        if (kind === 'primary key') {
          const pm = constraint[2].match(/\(([^)]+)\)/);
          if (pm) pkCols.push(...columnList(pm[1]));
        } else if (kind === 'foreign key') {
          const fm = constraint[2].match(
            /\(([^)]+)\)\s*references\s+([a-z0-9_."]+)\s*(?:\(([^)]+)\))?/i,
          );
          if (fm) {
            fks.push({
              cols: columnList(fm[1]),
              refTable: fm[2].replace(/"/g, '').split('.').pop(),
              refCols: fm[3] ? columnList(fm[3]) : ['id'],
            });
          }
        }
        continue;
      }
      const colMatch = line.match(
        /^"?([a-z_][a-z0-9_]*)"?\s+([a-z]+(?:\s+(?:varying|with(?:out)? time zone|precision))?)\s*(\([^)]*\))?/i,
      );
      if (!colMatch) continue;
      const col = colMatch[1].toLowerCase();
      const type = normalizeType(colMatch[2] + (colMatch[3] || ''));
      const notNull = /\bNOT\s+NULL\b/i.test(line);
      cols.set(col, { type, notNull });
      repoFacts.columns += 1;
      repoFacts.typeCounts[type] = (repoFacts.typeCounts[type] || 0) + 1;
      if (type === 'bigserial' || type === 'serial') {
        repoFacts.bigserialCols += 1;
        repoFacts.findingRepos.add('bigserial');
      }
      if (type === 'varchar') repoFacts.varcharCols += 1;
      if (col === 'tenant_id' && !notNull) repoFacts.nullableTenant += 1;
      if (col === 'organization_id' && !notNull) repoFacts.nullableOrg += 1;
      if (/primary key/i.test(line)) pkCols.push(col);
      if (/(^|\s)references\s+/i.test(line)) {
        const fm = line.match(/references\s+([a-z0-9_."]+)\s*(?:\(([^)]+)\))?/i);
        if (fm) {
          fks.push({
            cols: [col],
            refTable: fm[1].replace(/"/g, '').split('.').pop(),
            refCols: fm[2] ? columnList(fm[2]) : ['id'],
          });
        }
      }
      if (/primary key/i.test(line) || /\bunique\b/i.test(line)) {
        const arr = repoFacts.indexes.get(table) || [];
        arr.push({ cols: [col], unique: true, partial: false, inline: true });
        repoFacts.indexes.set(table, arr);
      }
    }
    for (const rawPart of splitTopLevel(match[2])) {
      const line = rawPart.replace(/\s+/g, ' ');
      const pm = line.match(
        /^(?:constraint\s+[a-z0-9_]+\s+)?(primary key|unique)\s*\(([^)]+)\)/i,
      );
      if (pm) {
        const arr = repoFacts.indexes.get(table) || [];
        arr.push({ cols: columnList(pm[2]), unique: true, partial: false, inline: true });
        repoFacts.indexes.set(table, arr);
      }
    }
    tables.set(table, { cols, pkCols, fks });
    repoFacts.tableCols.set(table, cols);
    repoFacts.foreignKeys.push(...fks.map((fk) => ({ table, ...fk })));
  }

  const indexRe =
    /create\s+(unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?([a-z0-9_"]+)\s+on\s+([a-z0-9_."]+)\s*(?:using\s+([a-z]+)\s*)?\(([\s\S]*?)\)(?:\s*include\s*\(([^)]*)\))?([^;]*);/gi;
  while ((match = indexRe.exec(sqlClean))) {
    const table = match[3].replace(/"/g, '').split('.').pop();
    if (droppedTables.has(table.toLowerCase())) continue;
    const cols = splitTopLevel(match[5]).map((part) =>
      part
        .replace(/\s+(asc|desc|nulls\s+(first|last))/gi, '')
        .replace(/"/g, '')
        .trim()
        .toLowerCase(),
    );
    const arr = repoFacts.indexes.get(table) || [];
    arr.push({
      name: match[2],
      cols,
      unique: Boolean(match[1]),
      method: (match[4] || 'btree').toLowerCase(),
      partial: /\bWHERE\b/i.test(match[7] || ''),
    });
    repoFacts.indexes.set(table, arr);
    repoFacts.indexCount += 1;
  }
  return tables;
}

function finalizeRepo(repoFacts) {
  for (const fk of repoFacts.foreignKeys) {
    repoFacts.fkTotal += 1;
    const indexes = repoFacts.indexes.get(fk.table) || [];
    const covered = indexes.some(
      (idx) =>
        idx.cols.length >= fk.cols.length && fk.cols.every((col, i) => idx.cols[i] === col),
    );
    if (!covered) {
      repoFacts.fkUnindexed += 1;
      repoFacts.unindexedFkSamples.push(
        `${fk.table}(${fk.cols.join(',')})->${fk.refTable}`,
      );
    }
    const refCols = repoFacts.tableCols.get(fk.refTable);
    if (refCols && refCols.size > 0) {
      const ref = fk.refCols;
      if (ref.length === fk.cols.length) {
        for (let i = 0; i < ref.length; i += 1) {
          const childType = repoFacts.currentTableType(fk.table, fk.cols[i]);
          const parentType = refCols.get(ref[i])?.type;
          if (
            childType &&
            parentType &&
            childType !== parentType &&
            !(childType === 'varchar' && parentType === 'text') &&
            !(childType === 'integer' && parentType === 'bigint')
          ) {
            repoFacts.fkTypeMismatch += 1;
            repoFacts.fkMismatchSamples.push(
              `${fk.table}.${fk.cols[i]}(${childType})->${fk.refTable}.${ref[i]}(${parentType})`,
            );
            break;
          }
        }
      }
    }
  }
  for (const [table, cols] of repoFacts.tableCols) {
    if (cols.has('tenant_id')) {
      repoFacts.tablesWithTenant += 1;
      const indexes = repoFacts.indexes.get(table) || [];
      const tenantLeading = indexes.some((idx) => idx.cols[0] === 'tenant_id');
      if (!tenantLeading) {
        repoFacts.tenantMissingIndex += 1;
        if (repoFacts.tenantMissingIndexSamples.length < 15) {
          repoFacts.tenantMissingIndexSamples.push(table);
        }
      }
    }
    if (cols.has('organization_id')) repoFacts.tablesWithOrg += 1;
    const indexes = repoFacts.indexes.get(table) || [];
    const leading = new Map();
    for (const idx of indexes) {
      if (!idx.cols.length || ['gin', 'gist', 'brin', 'hash'].includes(idx.method)) continue;
      const key = idx.cols.join(',');
      leading.set(key, (leading.get(key) || 0) + 1);
    }
    for (const count of leading.values()) {
      if (count > 1) repoFacts.duplicateLeadingGroups += 1;
    }
  }
}

export function auditWorkspace(workspaceRoot) {
  const repos = [];
  for (const entry of readdirSync(workspaceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('sdkwork-')) continue;
    const repoRoot = path.join(workspaceRoot, entry.name);
    const baselineFiles = walkFiles(
      repoRoot,
      (file) => /\/database\/(?:.*\/)?ddl\/baseline\/postgres\/[^/]+\.sql$/.test(file.replace(/\\/g, '/')),
    );
    const sourceFiles = walkFiles(
      repoRoot,
      (file) => {
        const norm = file.replace(/\\/g, '/');
        return /\.rs$/.test(norm) && /\/src\//.test(norm) && !/\/tests\//.test(norm);
      },
    );
    if (baselineFiles.length === 0 && sourceFiles.length === 0) continue;

    const repoFacts = {
      repo: entry.name,
      baselineFiles: baselineFiles.length,
      tables: 0,
      columns: 0,
      typeCounts: {},
      tableCols: new Map(),
      indexes: new Map(),
      foreignKeys: [],
      indexCount: 0,
      bigserialCols: 0,
      varcharCols: 0,
      nullableTenant: 0,
      nullableOrg: 0,
      tablesWithTenant: 0,
      tablesWithOrg: 0,
      tenantMissingIndex: 0,
      fkTotal: 0,
      fkUnindexed: 0,
      fkTypeMismatch: 0,
      duplicateLeadingGroups: 0,
      unindexedFkSamples: [],
      fkMismatchSamples: [],
      tenantMissingIndexSamples: [],
      findingRepos: new Set(),
      currentTableType(table, col) {
        return this.tableCols.get(table)?.get(col)?.type;
      },
      queryPatterns: {},
    };
    for (const file of baselineFiles) {
      parseBaseline(readFileSync(file, 'utf8'), repoFacts);
    }
    finalizeRepo(repoFacts);

    for (const pattern of QUERY_PATTERNS) {
      repoFacts.queryPatterns[pattern.key] = { files: 0, samples: [] };
    }
    for (const file of sourceFiles) {
      let text;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const pattern of QUERY_PATTERNS) {
        if (pattern.regex.test(text)) {
          const entry = repoFacts.queryPatterns[pattern.key];
          entry.files += 1;
          if (entry.samples.length < 4) {
            entry.samples.push(path.relative(workspaceRoot, file).replace(/\\/g, '/'));
          }
        }
      }
    }
    repos.push(repoFacts);
  }

  const total = {
    repos: repos.length,
    reposWithBaseline: repos.filter((r) => r.baselineFiles > 0).length,
    baselineFiles: repos.reduce((sum, r) => sum + r.baselineFiles, 0),
    tables: repos.reduce((sum, r) => sum + r.tables, 0),
    columns: repos.reduce((sum, r) => sum + r.columns, 0),
    indexes: repos.reduce((sum, r) => sum + r.indexCount, 0),
    typeCounts: {},
    queryPatterns: {},
    tenantMissingIndex: repos.reduce((sum, r) => sum + r.tenantMissingIndex, 0),
    fkTotal: repos.reduce((sum, r) => sum + r.fkTotal, 0),
    fkUnindexed: repos.reduce((sum, r) => sum + r.fkUnindexed, 0),
    fkTypeMismatch: repos.reduce((sum, r) => sum + r.fkTypeMismatch, 0),
    duplicateLeadingGroups: repos.reduce((sum, r) => sum + r.duplicateLeadingGroups, 0),
    nullableTenant: repos.reduce((sum, r) => sum + r.nullableTenant, 0),
    nullableOrg: repos.reduce((sum, r) => sum + r.nullableOrg, 0),
    bigserialCols: repos.reduce((sum, r) => sum + r.bigserialCols, 0),
    varcharCols: repos.reduce((sum, r) => sum + r.varcharCols, 0),
  };
  for (const repo of repos) {
    for (const [type, count] of Object.entries(repo.typeCounts)) {
      total.typeCounts[type] = (total.typeCounts[type] || 0) + count;
    }
    for (const pattern of QUERY_PATTERNS) {
      const current = total.queryPatterns[pattern.key] || { label: pattern.label, files: 0, repos: 0 };
      current.files += repo.queryPatterns[pattern.key].files;
      if (repo.queryPatterns[pattern.key].files > 0) current.repos += 1;
      total.queryPatterns[pattern.key] = current;
    }
  }
  return { workspace: workspaceRoot, generatedAt: new Date().toISOString(), total, repos };
}

function formatText(result) {
  const lines = [];
  const { total } = result;
  lines.push(`Workspace SQL/database performance audit: ${result.workspace}`);
  lines.push(
    `Repos=${total.repos} (baseline=${total.reposWithBaseline}, files=${total.baselineFiles}) tables=${total.tables} columns=${total.columns} explicitIndexes=${total.indexes}`,
  );
  lines.push(
    `Findings: tenantMissingIndex=${total.tenantMissingIndex} fkTotal=${total.fkTotal} fkUnindexed=${total.fkUnindexed} fkTypeMismatch=${total.fkTypeMismatch} duplicateLeadingIndexGroups=${total.duplicateLeadingGroups} nullableTenant=${total.nullableTenant} nullableOrg=${total.nullableOrg} bigserialCols=${total.bigserialCols} varcharCols=${total.varcharCols}`,
  );
  lines.push('Top physical types:');
  for (const [type, count] of Object.entries(total.typeCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)) {
    lines.push(`  ${type}: ${count}`);
  }
  lines.push('Query source patterns (Rust src files, heuristic):');
  for (const pattern of QUERY_PATTERNS) {
    const stat = total.queryPatterns[pattern.key];
    lines.push(`  ${pattern.label}: files=${stat.files} repos=${stat.repos}`);
  }
  lines.push('Top repos by structural findings:');
  const ranked = [...result.repos]
    .map((repo) => ({
      repo: repo.repo,
      score:
        repo.tenantMissingIndex +
        repo.fkUnindexed +
        repo.fkTypeMismatch +
        repo.duplicateLeadingGroups +
        repo.nullableTenant +
        repo.nullableOrg,
      tenantMissingIndex: repo.tenantMissingIndex,
      fkUnindexed: repo.fkUnindexed,
      fkTypeMismatch: repo.fkTypeMismatch,
      duplicateLeadingGroups: repo.duplicateLeadingGroups,
      nullableTenant: repo.nullableTenant,
      bigserialCols: repo.bigserialCols,
      countWindow: repo.queryPatterns.countWindow.files,
      offset: repo.queryPatterns.offset.files,
      leadingLike: repo.queryPatterns.leadingLike.files,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);
  for (const row of ranked) {
    lines.push(
      `  ${row.repo}: score=${row.score} tenantNoIdx=${row.tenantMissingIndex} fkUnidx=${row.fkUnindexed} fkMismatch=${row.fkTypeMismatch} dupIdx=${row.duplicateLeadingGroups} nullableTenant=${row.nullableTenant} bigserial=${row.bigserialCols} countOver=${row.countWindow} offset=${row.offset} leadingLike=${row.leadingLike}`,
    );
  }
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  let workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--workspace' && args[i + 1]) {
      workspace = path.resolve(args[i + 1]);
      i += 1;
    } else if (args[i] === '--json') {
      json = true;
    }
  }
  if (!existsSync(workspace)) {
    console.error(`workspace not found: ${workspace}`);
    process.exit(2);
  }
  const result = auditWorkspace(workspace);
  if (json) {
    process.stdout.write(
      `${JSON.stringify(result, (key, value) => (value instanceof Map ? Object.fromEntries(value) : value), 2)}\n`,
    );
  } else {
    process.stdout.write(`${formatText(result)}\n`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main();
}
