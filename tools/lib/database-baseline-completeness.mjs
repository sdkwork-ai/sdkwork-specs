import fs from 'node:fs';
import path from 'node:path';

const ALLOWLIST_FILE = 'baseline-completeness-exceptions.json';
const ALLOWED_KINDS = new Set([
  'column',
  'domain',
  'function',
  'index',
  'sequence',
  'table',
  'trigger',
  'type',
  'view',
]);

function normalizeIdentifier(value) {
  const compact = String(value)
    .trim()
    .replace(/\s+/g, '')
    .replaceAll('"', '')
    .toLowerCase();
  const dot = compact.lastIndexOf('.');
  return dot >= 0 ? compact.slice(dot + 1) : compact;
}

/**
 * Removes comments, string literals, and dollar-quoted bodies so object names
 * inside prose or procedural bodies are never mistaken for top-level DDL.
 * Quoted identifiers keep their text (without the quotes) so reserved-word
 * identifiers still compare by their real name.
 */
export function stripSqlNoise(sql) {
  const source = sql.replace(/\r\n/gu, '\n');
  let output = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === '-' && next === '-') {
      index += 2;
      while (index < source.length && source[index] !== '\n') index += 1;
      output += ' ';
      continue;
    }
    if (char === '/' && next === '*') {
      let depth = 1;
      index += 2;
      while (index < source.length && depth > 0) {
        if (source[index] === '/' && source[index + 1] === '*') {
          depth += 1;
          index += 2;
        } else if (source[index] === '*' && source[index + 1] === '/') {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      output += ' ';
      continue;
    }
    if (char === '\'') {
      index += 1;
      while (index < source.length) {
        if (source[index] === '\'' && source[index + 1] === '\'') {
          index += 2;
        } else if (source[index] === '\'') {
          index += 1;
          break;
        } else {
          index += 1;
        }
      }
      output += ' ';
      continue;
    }
    if (char === '"') {
      index += 1;
      while (index < source.length) {
        if (source[index] === '"' && source[index + 1] === '"') {
          index += 2;
        } else if (source[index] === '"') {
          index += 1;
          break;
        } else {
          output += source[index];
          index += 1;
        }
      }
      continue;
    }
    if (char === '$') {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/u.exec(source.slice(index));
      if (tag) {
        const delimiter = tag[0];
        const close = source.indexOf(delimiter, index + delimiter.length);
        index = close >= 0 ? close + delimiter.length : source.length;
        output += ' ';
        continue;
      }
    }
    output += char;
    index += 1;
  }
  return output;
}

function splitTopLevel(text, separator = ',') {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function findCreateTableBlocks(sql) {
  const pattern = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:ONLY\s+)?([A-Za-z_][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_][A-Za-z0-9_$]*)?)\s*/giu;
  const blocks = [];
  for (const match of sql.matchAll(pattern)) {
    const afterName = match.index + match[0].length;
    let cursor = afterName;
    while (cursor < sql.length && /\s/u.test(sql[cursor])) cursor += 1;
    if (sql[cursor] !== '(') {
      blocks.push({
        name: normalizeIdentifier(match[1]),
        body: '',
        start: match.index,
      });
      continue;
    }
    let depth = 0;
    let end = cursor;
    for (; end < sql.length; end += 1) {
      if (sql[end] === '(') depth += 1;
      else if (sql[end] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    blocks.push({
      name: normalizeIdentifier(match[1]),
      body: sql.slice(cursor + 1, end),
      start: match.index,
    });
  }
  return blocks;
}

const COLUMN_CONSTRAINT_KEYWORDS = new Set([
  'check',
  'constraint',
  'exclude',
  'foreign',
  'like',
  'primary',
  'unique',
]);

function parseTableColumns(body) {
  const columns = [];
  const constraintIndexes = [];
  for (const rawPart of splitTopLevel(body)) {
    const part = rawPart.trim();
    if (!part) continue;
    for (const constraint of part.matchAll(
      /\bCONSTRAINT\s+([A-Za-z_][A-Za-z0-9_$]*)\s+(?:UNIQUE|PRIMARY\s+KEY|EXCLUDE)\b/giu,
    )) {
      constraintIndexes.push(normalizeIdentifier(constraint[1]));
    }
    const first = /^([A-Za-z_][A-Za-z0-9_$]*)/u.exec(part);
    if (!first) continue;
    const name = normalizeIdentifier(first[1]);
    if (COLUMN_CONSTRAINT_KEYWORDS.has(name)) continue;
    columns.push(name);
  }
  return { columns, constraintIndexes };
}

const IDENT = String.raw`[A-Za-z_][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_][A-Za-z0-9_$]*)?`;
const IDENT_LIST = String.raw`${IDENT}(?:\s*,\s*${IDENT})*`;

function collectSqlEvents(sql) {
  const events = [];
  const push = (position, order, event) => events.push({ position, order, ...event });
  let order = 0;
  const nextOrder = () => {
    order += 1;
    return order;
  };

  const tableBlocks = findCreateTableBlocks(sql);
  const tableBlockStarts = new Set();
  for (const block of tableBlocks) {
    const { columns, constraintIndexes } = parseTableColumns(block.body);
    push(block.start, nextOrder(), {
      type: 'create-table',
      name: block.name,
      columns,
      constraintIndexes,
    });
    tableBlockStarts.add(block.start);
  }

  for (const match of sql.matchAll(
    /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\s+("?[A-Za-z_][A-Za-z0-9_$]*"?)(?:\s*\.\s*("?[A-Za-z_][A-Za-z0-9_$]*"?))?/giu,
  )) {
    push(match.index, nextOrder(), {
      type: 'create-function',
      name: normalizeIdentifier(match[2] ?? match[1]),
    });
  }
  for (const match of sql.matchAll(
    new RegExp(`\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:(?:TEMP|TEMPORARY)\\s+)?(?:MATERIALIZED\\s+)?VIEW\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT})`, 'giu'),
  )) {
    push(match.index, nextOrder(), { type: 'create-view', name: normalizeIdentifier(match[1]) });
  }
  for (const match of sql.matchAll(
    /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+("?[A-Za-z_][A-Za-z0-9_$]*"?)/giu,
  )) {
    push(match.index, nextOrder(), { type: 'create-trigger', name: normalizeIdentifier(match[1]) });
  }
  for (const match of sql.matchAll(
    new RegExp(`\\bCREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT})\\s+ON\\s+(?:ONLY\\s+)?(${IDENT})`, 'giu'),
  )) {
    push(match.index, nextOrder(), {
      type: 'create-index',
      name: normalizeIdentifier(match[1]),
      table: normalizeIdentifier(match[2]),
    });
  }
  for (const match of sql.matchAll(new RegExp(`\\bCREATE\\s+TYPE\\s+(${IDENT})`, 'giu'))) {
    push(match.index, nextOrder(), { type: 'create-type', name: normalizeIdentifier(match[1]) });
  }
  for (const match of sql.matchAll(new RegExp(`\\bCREATE\\s+DOMAIN\\s+(${IDENT})`, 'giu'))) {
    push(match.index, nextOrder(), { type: 'create-domain', name: normalizeIdentifier(match[1]) });
  }
  for (const match of sql.matchAll(new RegExp(`\\bCREATE\\s+SEQUENCE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT})`, 'giu'))) {
    push(match.index, nextOrder(), { type: 'create-sequence', name: normalizeIdentifier(match[1]) });
  }

  for (const match of sql.matchAll(new RegExp(`\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(${IDENT_LIST})`, 'giu'))) {
    for (const name of splitTopLevel(match[1])) {
      push(match.index, nextOrder(), { type: 'drop-table', name: normalizeIdentifier(name) });
    }
  }
  for (const match of sql.matchAll(
    new RegExp(`\\bDROP\\s+INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+EXISTS\\s+)?(${IDENT_LIST})`, 'giu'),
  )) {
    for (const name of splitTopLevel(match[1])) {
      push(match.index, nextOrder(), { type: 'drop-index', name: normalizeIdentifier(name) });
    }
  }
  for (const match of sql.matchAll(
    /\bDROP\s+(?:FUNCTION|PROCEDURE)\s+(?:IF\s+EXISTS\s+)?("?[A-Za-z_][A-Za-z0-9_$]*"?)(?:\s*\.\s*("?[A-Za-z_][A-Za-z0-9_$]*"?))?\s*\(/giu,
  )) {
    push(match.index, nextOrder(), {
      type: 'drop-function',
      name: normalizeIdentifier(match[2] ?? match[1]),
    });
  }
  for (const match of sql.matchAll(
    new RegExp(`\\bDROP\\s+(?:MATERIALIZED\\s+)?VIEW\\s+(?:IF\\s+EXISTS\\s+)?(${IDENT_LIST})`, 'giu'),
  )) {
    for (const name of splitTopLevel(match[1])) {
      push(match.index, nextOrder(), { type: 'drop-view', name: normalizeIdentifier(name) });
    }
  }
  for (const match of sql.matchAll(
    /\bDROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?("?[A-Za-z_][A-Za-z0-9_$]*"?)/giu,
  )) {
    push(match.index, nextOrder(), { type: 'drop-trigger', name: normalizeIdentifier(match[1]) });
  }
  for (const match of sql.matchAll(new RegExp(`\\bDROP\\s+TYPE\\s+(?:IF\\s+EXISTS\\s+)?(${IDENT_LIST})`, 'giu'))) {
    for (const name of splitTopLevel(match[1])) {
      push(match.index, nextOrder(), { type: 'drop-type', name: normalizeIdentifier(name) });
    }
  }
  for (const match of sql.matchAll(new RegExp(`\\bDROP\\s+DOMAIN\\s+(?:IF\\s+EXISTS\\s+)?(${IDENT_LIST})`, 'giu'))) {
    for (const name of splitTopLevel(match[1])) {
      push(match.index, nextOrder(), { type: 'drop-domain', name: normalizeIdentifier(name) });
    }
  }
  for (const match of sql.matchAll(
    new RegExp(`\\bDROP\\s+SEQUENCE\\s+(?:IF\\s+EXISTS\\s+)?(${IDENT_LIST})`, 'giu'),
  )) {
    for (const name of splitTopLevel(match[1])) {
      push(match.index, nextOrder(), { type: 'drop-sequence', name: normalizeIdentifier(name) });
    }
  }

  // Top-level named constraints outside CREATE TABLE (ALTER TABLE ... ADD CONSTRAINT ... UNIQUE).
  for (const match of sql.matchAll(
    /\bADD\s+CONSTRAINT\s+("?[A-Za-z_][A-Za-z0-9_$]*"?)\s+(?:UNIQUE|PRIMARY\s+KEY|EXCLUDE)\b/giu,
  )) {
    push(match.index, nextOrder(), { type: 'create-index', name: normalizeIdentifier(match[1]), table: null });
  }
  for (const match of sql.matchAll(
    /\bDROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?("?[A-Za-z_][A-Za-z0-9_$]*"?)/giu,
  )) {
    push(match.index, nextOrder(), { type: 'drop-index', name: normalizeIdentifier(match[1]) });
  }

  for (const match of sql.matchAll(
    new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(${IDENT})\\s+(?:RENAME\\s+TO\\s+(${IDENT}))`, 'giu'),
  )) {
    push(match.index, nextOrder(), {
      type: 'rename-table',
      from: normalizeIdentifier(match[1]),
      to: normalizeIdentifier(match[2]),
    });
  }
  for (const match of sql.matchAll(
    new RegExp(`\\bALTER\\s+INDEX\\s+(?:IF\\s+EXISTS\\s+)?(${IDENT})\\s+RENAME\\s+TO\\s+(${IDENT})`, 'giu'),
  )) {
    push(match.index, nextOrder(), {
      type: 'rename-index',
      from: normalizeIdentifier(match[1]),
      to: normalizeIdentifier(match[2]),
    });
  }

  const alterTablePattern = new RegExp(
    `\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(${IDENT})\\s+([\\s\\S]*?);`,
    'giu',
  );
  for (const match of sql.matchAll(alterTablePattern)) {
    const table = normalizeIdentifier(match[1]);
    const body = match[2];
    const basePosition = match.index;
    let actionOffset = 0;
    for (const rawAction of splitTopLevel(body)) {
      const action = rawAction.trim();
      const actionPosition = basePosition + body.indexOf(rawAction, actionOffset);
      actionOffset += rawAction.length + 1;
      if (!action) continue;

      const renameTable = /^RENAME\s+TO\s+([A-Za-z_][A-Za-z0-9_$]*)\b/iu.exec(action);
      if (renameTable) {
        push(actionPosition, nextOrder(), {
          type: 'rename-table',
          from: table,
          to: normalizeIdentifier(renameTable[1]),
        });
        continue;
      }
      const renameColumn = /^RENAME\s+(?:COLUMN\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s+TO\s+([A-Za-z_][A-Za-z0-9_$]*)\b/iu.exec(action);
      if (renameColumn && !/^RENAME\s+CONSTRAINT\b/iu.test(action)) {
        push(actionPosition, nextOrder(), {
          type: 'rename-column',
          table,
          from: normalizeIdentifier(renameColumn[1]),
          to: normalizeIdentifier(renameColumn[2]),
        });
        continue;
      }
      const renameConstraint = /^RENAME\s+CONSTRAINT\s+([A-Za-z_][A-Za-z0-9_$]*)\s+TO\s+([A-Za-z_][A-Za-z0-9_$]*)\b/iu.exec(action);
      if (renameConstraint) {
        push(actionPosition, nextOrder(), {
          type: 'rename-index',
          from: normalizeIdentifier(renameConstraint[1]),
          to: normalizeIdentifier(renameConstraint[2]),
        });
        continue;
      }
      const addConstraint = /^ADD\s+CONSTRAINT\s+([A-Za-z_][A-Za-z0-9_$]*)\s+(?:UNIQUE|PRIMARY\s+KEY|EXCLUDE)\b/iu.exec(action);
      if (addConstraint) {
        push(actionPosition, nextOrder(), {
          type: 'create-index',
          name: normalizeIdentifier(addConstraint[1]),
          table,
        });
        continue;
      }
      const dropConstraint = /^DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_$]*)\b/iu.exec(action);
      if (dropConstraint) {
        push(actionPosition, nextOrder(), {
          type: 'drop-index',
          name: normalizeIdentifier(dropConstraint[1]),
        });
        continue;
      }
      const addColumn = /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_$]*)\b/iu.exec(action);
      if (addColumn && !COLUMN_CONSTRAINT_KEYWORDS.has(addColumn[1].toLowerCase())) {
        push(actionPosition, nextOrder(), {
          type: 'add-column',
          table,
          name: normalizeIdentifier(addColumn[1]),
        });
        continue;
      }
      const dropColumn = /^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_$]*)\b/iu.exec(action);
      if (dropColumn && dropColumn[1].toLowerCase() !== 'constraint') {
        push(actionPosition, nextOrder(), {
          type: 'drop-column',
          table,
          name: normalizeIdentifier(dropColumn[1]),
        });
      }
    }
  }

  return events.sort((left, right) => left.position - right.position || left.order - right.order);
}

function createState() {
  return {
    domains: new Set(),
    functions: new Set(),
    indexes: new Map(),
    sequences: new Set(),
    tables: new Map(),
    triggers: new Set(),
    types: new Set(),
    views: new Set(),
  };
}

function applyEvents(events, state) {
  for (const event of events) {
    switch (event.type) {
      case 'create-table': {
        state.tables.set(event.name, new Set(event.columns));
        for (const indexName of event.constraintIndexes) {
          state.indexes.set(indexName, event.name);
        }
        break;
      }
      case 'drop-table': {
        state.tables.delete(event.name);
        for (const [indexName, table] of state.indexes) {
          if (table === event.name) state.indexes.delete(indexName);
        }
        break;
      }
      case 'rename-table': {
        if (state.tables.has(event.from)) {
          state.tables.set(event.to, state.tables.get(event.from));
          state.tables.delete(event.from);
        }
        for (const entry of state.indexes.entries()) {
          if (entry[1] === event.from) state.indexes.set(entry[0], event.to);
        }
        break;
      }
      case 'create-index':
        state.indexes.set(event.name, event.table ?? null);
        break;
      case 'drop-index':
        state.indexes.delete(event.name);
        break;
      case 'rename-index': {
        if (state.indexes.has(event.from)) {
          state.indexes.set(event.to, state.indexes.get(event.from));
          state.indexes.delete(event.from);
        }
        break;
      }
      case 'add-column': {
        // A migration often adds a column to a base table that was created before
        // migration 0001 and therefore only exists in the consolidated baseline.
        // Seed the table entry with the added column so the comparison still runs
        // against the baseline table definition.
        if (!state.tables.has(event.table)) state.tables.set(event.table, new Set());
        state.tables.get(event.table).add(event.name);
        break;
      }
      case 'drop-column': {
        state.tables.get(event.table)?.delete(event.name);
        break;
      }
      case 'rename-column': {
        const columns = state.tables.get(event.table);
        if (columns?.has(event.from)) {
          columns.add(event.to);
          columns.delete(event.from);
        }
        break;
      }
      case 'create-function':
        state.functions.add(event.name);
        break;
      case 'drop-function':
        state.functions.delete(event.name);
        break;
      case 'create-view':
        state.views.add(event.name);
        break;
      case 'drop-view':
        state.views.delete(event.name);
        break;
      case 'create-trigger':
        state.triggers.add(event.name);
        break;
      case 'drop-trigger':
        state.triggers.delete(event.name);
        break;
      case 'create-type':
        state.types.add(event.name);
        break;
      case 'drop-type':
        state.types.delete(event.name);
        break;
      case 'create-domain':
        state.domains.add(event.name);
        break;
      case 'drop-domain':
        state.domains.delete(event.name);
        break;
      case 'create-sequence':
        state.sequences.add(event.name);
        break;
      case 'drop-sequence':
        state.sequences.delete(event.name);
        break;
      default:
        break;
    }
  }
  return state;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function readExceptionEntries(moduleRootDir, fail) {
  const manifestPath = path.join(moduleRootDir, ALLOWLIST_FILE);
  if (!fs.existsSync(manifestPath)) return [];
  let document;
  try {
    document = readJson(manifestPath);
  } catch (error) {
    fail(`${ALLOWLIST_FILE} must be valid JSON (${error.message})`);
    return [];
  }
  if (!Array.isArray(document.exceptions)) {
    fail(`${ALLOWLIST_FILE} must declare an exceptions array`);
    return [];
  }
  const entries = [];
  const seen = new Set();
  for (const [index, entry] of document.exceptions.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(`${ALLOWLIST_FILE} exceptions[${index}] must be an object`);
      continue;
    }
    const kind = String(entry.kind ?? '').toLowerCase();
    const name = normalizeIdentifier(entry.name ?? '');
    if (!ALLOWED_KINDS.has(kind)) {
      fail(`${ALLOWLIST_FILE} exceptions[${index}].kind must be one of ${[...ALLOWED_KINDS].sort().join(', ')}`);
      continue;
    }
    if (!name) {
      fail(`${ALLOWLIST_FILE} exceptions[${index}].name must be a non-empty object name`);
      continue;
    }
    if (typeof entry.owner !== 'string' || !entry.owner.trim()) {
      fail(`${ALLOWLIST_FILE} exceptions[${index}].owner must name the owning module or module surface`);
      continue;
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) {
      fail(`${ALLOWLIST_FILE} exceptions[${index}].reason must explain the cross-module ownership`);
      continue;
    }
    const key = `${kind}:${name}`;
    if (seen.has(key)) {
      fail(`${ALLOWLIST_FILE} declares duplicate exception ${key}`);
      continue;
    }
    seen.add(key);
    entries.push({ key, kind, name, used: false });
  }
  return entries;
}

function sortedSetDiff(required, present) {
  return [...required].filter((name) => !present.has(name)).sort();
}

function formatNames(names, limit = 20) {
  const shown = names.slice(0, limit).join(', ');
  return names.length > limit ? `${shown} (+${names.length - limit})` : shown;
}

function listSqlFiles(directory, suffix) {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory)
    .filter((name) => name.endsWith(suffix))
    .sort();
}

function isRetiredBaselineStub(sql) {
  const withoutComments = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return !/CREATE\s+TABLE/iu.test(withoutComments);
}

/**
 * Validates that a `baseline-plus-migrations` (or `baseline-only-dev`) baseline
 * expresses the end state of its ordered migration chain.
 *
 * DATABASE_FRAMEWORK_SPEC.md section 7.5 defines a baseline that does not
 * express a migration's effect as a baseline-completeness defect. Baseline
 * coverage records every migration as applied on a fresh install, so an omitted
 * migration object is silently absent from every new deployment until a request
 * path fails with "column/function does not exist". This static gate catches the
 * defect before deployment without requiring a database connection.
 *
 * It replays top-level CREATE/DROP/ALTER/RENAME events for tables, columns,
 * functions, views, triggers, indexes (including named UNIQUE/PRIMARY/EXCLUDE
 * constraints), types, domains, and sequences. Cross-module handoffs are
 * declared explicitly in `baseline-completeness-exceptions.json`; every
 * exception must name an owner and reason, and a stale exception fails the gate.
 */
export function validateBaselineCompleteness(moduleRootDir, manifest = null) {
  const failures = [];
  const fail = (message) => failures.push(message);

  let resolvedManifest = manifest;
  if (!resolvedManifest) {
    const manifestPath = path.join(moduleRootDir, 'database.manifest.json');
    if (!fs.existsSync(manifestPath)) return { ok: true, failures, skipped: true };
    try {
      resolvedManifest = readJson(manifestPath);
    } catch (error) {
      return { ok: false, failures: [`database.manifest.json must be valid JSON (${error.message})`] };
    }
  }

  if (resolvedManifest.databaseRole !== 'authoritative-server') {
    return { ok: true, failures, skipped: true };
  }
  const strategy = resolvedManifest.baselineStrategy ?? 'migrations-only';
  if (strategy !== 'baseline-plus-migrations' && strategy !== 'baseline-only-dev') {
    return { ok: true, failures, skipped: true };
  }

  const baselineDir = path.join(moduleRootDir, 'ddl/baseline/postgres');
  const migrationDir = path.join(moduleRootDir, resolvedManifest.paths?.migrations ?? 'migrations', 'postgres');
  if (!fs.existsSync(baselineDir)) return { ok: true, failures, skipped: true };

  const baselineFiles = listSqlFiles(baselineDir, '.sql');
  const primaryBaselines = baselineFiles.filter((name) => /^0001_.*_baseline\.sql$/iu.test(name));
  if (primaryBaselines.length !== 1) {
    // Competing or missing baseline is already reported by the framework validator.
    return { ok: true, failures, skipped: true };
  }

  const baselineSql = fs.readFileSync(path.join(baselineDir, primaryBaselines[0]), 'utf8');
  if (isRetiredBaselineStub(baselineSql)) return { ok: true, failures, skipped: true };

  const migrationFiles = listSqlFiles(migrationDir, '.up.sql');
  if (migrationFiles.length === 0) return { ok: true, failures, skipped: true };

  for (const marker of baselineSql.replace(/\r\n/gu, '\n').matchAll(/^-- folded migration: (\S+)$/gmu)) {
    const relativeSource = marker[1];
    if (!fs.existsSync(path.join(moduleRootDir, relativeSource))) {
      fail(
        `${primaryBaselines[0]} has dangling folded migration marker without a committed source migration: ` +
          `${relativeSource}; relabel the block as "-- baseline legacy block: ${relativeSource}"`,
      );
    }
  }

  const exceptions = readExceptionEntries(moduleRootDir, fail);
  const exceptionByKey = new Map(exceptions.map((entry) => [entry.key, entry]));
  const baselineState = applyEvents(collectSqlEvents(stripSqlNoise(baselineSql)), createState());
  const migrationState = createState();
  for (const fileName of migrationFiles) {
    const migrationSql = fs.readFileSync(path.join(migrationDir, fileName), 'utf8');
    applyEvents(collectSqlEvents(stripSqlNoise(migrationSql)), migrationState);
  }

  const findings = [];
  const addFinding = (kind, name) => findings.push({ kind, name });

  for (const name of sortedSetDiff(migrationState.tables.keys(), new Set(baselineState.tables.keys()))) {
    addFinding('table', name);
  }
  for (const name of sortedSetDiff(migrationState.functions, baselineState.functions)) {
    addFinding('function', name);
  }
  for (const name of sortedSetDiff(migrationState.views, baselineState.views)) {
    addFinding('view', name);
  }
  for (const name of sortedSetDiff(migrationState.triggers, baselineState.triggers)) {
    addFinding('trigger', name);
  }
  for (const name of sortedSetDiff(migrationState.indexes.keys(), new Set(baselineState.indexes.keys()))) {
    addFinding('index', name);
  }
  for (const name of sortedSetDiff(migrationState.types, baselineState.types)) {
    addFinding('type', name);
  }
  for (const name of sortedSetDiff(migrationState.domains, baselineState.domains)) {
    addFinding('domain', name);
  }
  for (const name of sortedSetDiff(migrationState.sequences, baselineState.sequences)) {
    addFinding('sequence', name);
  }
  for (const [table, migrationColumns] of migrationState.tables) {
    const baselineColumns = baselineState.tables.get(table);
    if (!baselineColumns) continue;
    for (const column of sortedSetDiff(migrationColumns, baselineColumns)) {
      addFinding('column', `${table}.${column}`);
    }
  }

  const unresolved = { column: [], domain: [], function: [], index: [], sequence: [], table: [], trigger: [], type: [], view: [] };
  for (const finding of findings) {
    const exception = exceptionByKey.get(`${finding.kind}:${finding.name}`);
    if (exception) {
      exception.used = true;
      continue;
    }
    unresolved[finding.kind].push(finding.name);
  }

  for (const kind of Object.keys(unresolved)) {
    const names = unresolved[kind];
    if (names.length > 0) {
      fail(
        `${primaryBaselines[0]} is missing ${kind} object(s) created by the migration chain: ${formatNames(names)}`,
      );
    }
  }
  for (const exception of exceptions) {
    if (!exception.used) {
      fail(`${ALLOWLIST_FILE} exception ${exception.key} no longer matches a missing baseline object`);
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    skipped: false,
    checkedMigrations: migrationFiles.length,
  };
}

export { ALLOWLIST_FILE };
