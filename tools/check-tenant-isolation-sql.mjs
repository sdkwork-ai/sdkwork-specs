#!/usr/bin/env node
/**
 * Tenant and organization isolation SQL gate (`DATABASE_SPEC.md` §16, DB087–DB091).
 *
 * `DATABASE_SPEC.md` §16 requires a static repository isolation gate that fails on
 * executable SQL whose tenant or organization scope is not bound to exactly one
 * resolved value. The DDL half of the contract (DB086/DB089 — `tenant_id` present,
 * `organization_id NOT NULL DEFAULT '0'`) is enforced by
 * `check-database-framework-standard.mjs`; this tool covers the runtime half.
 *
 * The resolved scope has exactly one representation after `API_SPEC.md` §10.4:
 * `tenant_id` from the verified credential, and the organization sentinel `0` for
 * a tenant-level credential or the verified organization id otherwise. A predicate
 * that also admits `NULL`, or that switches scope with a nullable/empty parameter
 * branch, therefore admits a third, unauthorised state:
 *
 *   DB090  `tenant_id IS NULL` / `organization_id IS NULL` is never a valid scope.
 *          A statement that matches `NULL` rows treats "no scope" as a real scope,
 *          so legacy `NULL` rows leak into a scoped result set.
 *   DB091  A nullable/empty parameter branch (`$n IS NULL` / `$n = ''`) used as
 *          the scope switch means the bound scope is not the credential scope; it
 *          is an inference from the *absence* of a value.
 *   DB102  An organization login must bind its own organization id exactly. A
 *          predicate that also admits the tenant-global sentinel `0`
 *          (`organization_id IN (:org, 0)`, `= :org OR = 0`, ...) is an undeclared
 *          tenant-global fallback. The only accepted authority is a valid
 *          `organization-global-fallback.json` under a package `specs/` directory
 *          declaring the source file in a closed-allowlist domain read-only
 *          (`API_SPEC.md` §10.4.2). The same applies to a `tenant_id` widening to
 *          the platform-global catalog tier `tenant_id = 0`.
 *
 * The DDL half of DB093 (`COALESCE(organization_id, '0')` in indexes and
 * constraints) is owned by `check-database-framework-standard.mjs`; a
 * `COALESCE` in an insert projection is not a scope predicate and is allowed.
 *
 * Scope: statements that already reference the scope column. Statements that omit
 * it entirely are owned by the repository-local machine contract
 * (`DATABASE_SPEC.md` §16, DB102) because deciding whether a table is
 * organization-scoped requires its declared classification; this gate never
 * guesses.
 *
 * Usage:
 *   node check-tenant-isolation-sql.mjs [--workspace <dir>] [--root <repo>] [--json]
 *
 * `--workspace` names the directory that holds the `sdkwork-*` repositories.
 * `--root` narrows the scan to one repository (default: the workspace).
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));
const SPECS_ROOT = path.resolve(TOOL_DIR, '..');

const SKIP_DIR_NAMES = new Set([
  'node_modules',
  'target',
  'dist',
  '.git',
  'external',
  'artifacts',
  'backups',
  '.sdkwork',
  '.tmp',
  '.artifacts',
  'var',
]);

const SQL_VERB = /\b(SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/u;

const FALLBACK_DECLARATION_FILE = 'organization-global-fallback.json';
const FALLBACK_DECLARATION_KIND = 'sdkwork.organization-global-fallback';
const ALLOWLIST_FALLBACK_DOMAINS = new Set([
  'payment',
  'storage',
  'sms',
  'email',
  'model-pricing',
  'base-data',
  'system-role-catalog',
]);

/**
 * Migration and baseline DDL deliberately mention `organization_id IS NULL`:
 * DB092 requires backfilling the sentinel and asserting `NOT NULL`, and DB089
 * validates the resulting column contract. Those are schema-change statements,
 * not runtime scope predicates, so the runtime gate excludes them.
 */
const NON_RUNTIME_PATH_MARKERS = [
  '/migrations/',
  '/ddl/',
  '/database/contract/',
  '/database/seeds/',
  '/.sdkwork/',
  '/backups/',
  '/tmp/',
];


/** Rust string literals: `r#"..."#` raw strings and ordinary `"..."` strings. */
// Ordinary Rust strings may contain literal newlines as well as a
// backslash-newline line continuation. The previous pattern excluded raw
// newlines, so multi-line SQL constants escaped the tenant/organization gates
// entirely. Raw strings keep their `r#"... "#` form.
const RUST_STRING_LITERAL = /\br(#*)?"([\s\S]*?)"\1|"(?:[^"\\]|\\[\s\S])*"/gu;

const RULES = [
  {
    id: 'DB090',
    reason:
      'organization_id IS NULL is never a valid scope; bind the resolved scope (sentinel 0 or the claim value)',
    pattern: /\borganization_id\s+is\s+null\b/iu,
  },
  {
    id: 'DB090',
    reason:
      'tenant_id IS NULL is never a valid scope; bind the verified tenant instead',
    pattern: /\btenant_id\s+is\s+null\b/iu,
  },
  {
    id: 'DB091',
    reason:
      'a nullable/empty parameter makes the organization predicate optional, so an absent value reads every organization; bind the resolved scope instead',
    pattern:
      /\$\d+(?:\s*::\s*\w+)?\s+is\s+null\s+or\s+(?:\w+\.)?organization_id\s*=\s*\$\d+/iu,
  },
  {
    id: 'DB091',
    reason:
      'a nullable/empty parameter makes the tenant predicate optional, so an absent value reads every tenant; bind the verified tenant instead',
    pattern:
      /\$\d+(?:\s*::\s*\w+)?\s+is\s+null\s+or\s+(?:\w+\.)?tenant_id\s*=\s*\$\d+/iu,
  },
  {
    id: 'DB091',
    reason:
      'an empty-value parameter makes the organization predicate optional, so an absent value reads every organization; bind the resolved scope instead',
    pattern: /\$\d+\s*(?:::?\s*\w+)?\s*=\s*''\s+or\s+(?:\w+\.)?organization_id\s*=\s*\$\d+/iu,
  },
  {
    id: 'DB091',
    reason:
      'an empty-value parameter makes the tenant predicate optional, so an absent value reads every tenant; bind the verified tenant instead',
    pattern: /\$\d+\s*(?:::?\s*\w+)?\s*=\s*''\s+or\s+(?:\w+\.)?tenant_id\s*=\s*\$\d+/iu,
  },
  {
    id: 'DB091',
    reason:
      'a nullable parameter combined with the tenant-global sentinel row makes the scope optional; bind the concrete resolved scope instead',
    pattern:
      /\b(?:\w+\.)?(?:organization_id|tenant_id)\s*=\s*'0'\s+and\s+\(?\s*\$\d+(?:\s*::\s*\w+)?\s+is\s+null|\(?\s*\$\d+(?:\s*::\s*\w+)?\s+is\s+null\s*\)?\s+and\s+(?:\w+\.)?(?:organization_id|tenant_id)\s*=\s*'0'/iu,
  },
  {
    id: 'DB091',
    reason:
      'a parameter-conditional branch on a bound scope column makes the predicate optional; bind the concrete resolved scope instead',
    pattern:
      /\b(?:\w+\.)?(?:organization_id|tenant_id)\s*=\s*\$\d+\s+or\s+\$\d+(?:\s*::\s*\w+)?\s+is\s+null/iu,
  },
  {
    id: 'DB091',
    reason:
      'a reversed empty-value parameter branch makes the scope predicate optional; bind the concrete resolved scope instead',
    pattern:
      /\b(?:\w+\.)?(?:organization_id|tenant_id)\s*=\s*\$\d+\s+or\s+\$\d+\s*(?:::?\s*\w+)?\s*=\s*''/iu,
  },
];

function usage() {
  process.stdout.write(
    [
      'Usage: node check-tenant-isolation-sql.mjs [--workspace <dir>] [--root <repo>] [--json]',
      '',
      'Fails when executable SQL binds a tenant or organization scope through a NULL',
      'or empty-value branch instead of the resolved scope (DATABASE_SPEC §16).',
      '',
    ].join('\n'),
  );
}

function walk(dir, files = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (SKIP_DIR_NAMES.has(entry.name)) {
      continue;
    }
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(absolute, files);
      continue;
    }
    if (/\.(rs|sql)$/u.test(entry.name)) {
      files.push(absolute);
    }
  }
  return files;
}

function lineOf(text, index) {
  let line = 1;
  for (let cursor = 0; cursor < index && cursor < text.length; cursor += 1) {
    if (text[cursor] === '\n') {
      line += 1;
    }
  }
  return line;
}

/** Returns `{ start, sql }` fragments for one file. */
function sqlFragments(file, text) {
  const fragments = [];
  if (file.endsWith('.sql')) {
    fragments.push({ start: 0, sql: text });
    return fragments;
  }
  RUST_STRING_LITERAL.lastIndex = 0;
  let match;
  while ((match = RUST_STRING_LITERAL.exec(text)) !== null) {
    const literal = match[0];
    const body = match[2] ?? literal.slice(1, -1);
    if (!SQL_VERB.test(body)) {
      continue;
    }
    fragments.push({ start: match.index, sql: body });
  }
  return fragments;
}

function walkFallbackDeclarations(dir, files = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (SKIP_DIR_NAMES.has(entry.name)) {
      continue;
    }
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFallbackDeclarations(absolute, files);
      continue;
    }
    if (entry.name === FALLBACK_DECLARATION_FILE) {
      files.push(absolute);
    }
  }
  return files;
}

function isTestSource(relative) {
  return (
    /(?:^|\/)(?:tests?|__tests__)\//u.test(relative) ||
    /(?:^|\/)[^/]*(?:_tests?|\.test)\.[cm]?[jt]sx?$/u.test(relative) ||
    /_tests?\.rs$/u.test(relative)
  );
}

/** Operand of `x = <operand>`: zero when it is the sentinel literal only. */
function isZeroOperand(operand) {
  const value = operand.trim();
  return value === '0' || value === "'0'";
}

/**
 * Returns true when one SQL fragment contains a predicate that admits the
 * tenant-global sentinel `0` alongside a non-sentinel scope value.
 */
function widensToTenantGlobal(sql) {
  const pair = /\b(organization_id|tenant_id)\s*=\s*([^\s)]+)\s+OR\s+(?:\w+\.)?\1\s*=\s*([^\s)]+)/giu;
  let match;
  while ((match = pair.exec(sql)) !== null) {
    const one = isZeroOperand(match[2]);
    const other = isZeroOperand(match[3]);
    if (one !== other) {
      return { column: match[1] };
    }
  }
  const list = /\b(organization_id|tenant_id)\s+IN\s*\(([^)]*)\)/giu;
  while ((match = list.exec(sql)) !== null) {
    const operands = match[2].split(',').map((item) => item.trim()).filter(Boolean);
    const zero = operands.filter(isZeroOperand).length;
    if (zero > 0 && operands.length > zero) {
      return { column: match[1] };
    }
  }
  return null;
}

/**
 * `organization_id = $n OR $n = '0'` (in either order) turns a TENANT login's
 * sentinel scope into "every organization". It is never an allowlisted
 * organization-login fallback, so no declaration can admit it.
 */
function tenantScopeEscapesToEveryOrganization(sql) {
  const params = new Set();
  for (const match of sql.matchAll(/\$(\d+)/gu)) {
    params.add(match[1]);
  }
  for (const index of params) {
    const columnBound = new RegExp(
      `(?:\\w+\\.)?organization_id\\s*=\\s*(?:CAST\\()?\\$${index}\\b`,
      'iu',
    );
    const sentinelBranch = new RegExp(
      `\\$${index}\\s*(?:::\\s*\\w+)?\\s*=\\s*'?0'?(?![0-9])`,
      'iu',
    );
    if (columnBound.test(sql) && sentinelBranch.test(sql)) {
      return { column: 'organization_id', param: `$${index}` };
    }
  }
  return null;
}

function loadFallbackDeclarations(scanRoot, workspaceRoot, failures) {
  const declaredSources = new Map();
  const declarationFiles = walkFallbackDeclarations(scanRoot);
  for (const declarationFile of declarationFiles) {
    const relative = path.relative(workspaceRoot, declarationFile).replaceAll('\\', '/');
    let document;
    try {
      document = JSON.parse(fs.readFileSync(declarationFile, 'utf8'));
    } catch {
      failures.push({
        rule: 'DB102',
        file: relative,
        line: 1,
        reason:
          'organization-global-fallback.json is not valid JSON; the fallback declaration is rejected (API_SPEC §10.4.2)',
      });
      continue;
    }
    const packageRoot = path.dirname(path.dirname(declarationFile));
    const invalid = (reason) => {
      failures.push({ rule: 'DB102', file: relative, line: 1, reason });
    };
    if (document?.schemaVersion !== 1) {
      invalid('fallback declaration requires schemaVersion 1 (API_SPEC §10.4.2)');
      continue;
    }
    if (document?.kind !== FALLBACK_DECLARATION_KIND) {
      invalid(`fallback declaration kind must be ${FALLBACK_DECLARATION_KIND} (API_SPEC §10.4.2)`);
      continue;
    }
    if (!Array.isArray(document.declarations) || document.declarations.length === 0) {
      invalid('fallback declaration requires a non-empty declarations array (API_SPEC §10.4.2)');
      continue;
    }
    let fileValid = true;
    for (const declaration of document.declarations) {
      const problems = [];
      if (!ALLOWLIST_FALLBACK_DOMAINS.has(declaration?.domain)) {
        problems.push(`domain must be one of ${[...ALLOWLIST_FALLBACK_DOMAINS].join(', ')}`);
      }
      if (declaration?.readOnly !== true) {
        problems.push('readOnly must be true: tenant-global fallback reads are read-only');
      }
      for (const field of ['operations', 'resources', 'sources']) {
        if (
          !Array.isArray(declaration?.[field]) ||
          declaration[field].length === 0 ||
          declaration[field].some((item) => typeof item !== 'string' || item.trim() === '')
        ) {
          problems.push(`${field} must be a non-empty array of strings`);
        }
      }
      if (typeof declaration?.fallbackRule !== 'string' || declaration.fallbackRule.trim() === '') {
        problems.push('fallbackRule must describe the lookup direction');
      }
      if (problems.length > 0) {
        fileValid = false;
        invalid(`invalid fallback declaration: ${problems.join('; ')} (API_SPEC §10.4.2)`);
        continue;
      }
      for (const source of declaration.sources) {
        const absolute = path.resolve(packageRoot, source);
        const inside = absolute === packageRoot || absolute.startsWith(`${packageRoot}${path.sep}`);
        if (!inside) {
          fileValid = false;
          invalid(`fallback source ${source} escapes the package directory (API_SPEC §10.4.2)`);
          continue;
        }
        if (!fs.existsSync(absolute)) {
          fileValid = false;
          invalid(`fallback source ${source} does not exist (API_SPEC §10.4.2)`);
          continue;
        }
        const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
        const entries = declaredSources.get(key) ?? [];
        entries.push({ declaration: relative, domain: declaration.domain });
        declaredSources.set(key, entries);
      }
    }
    void fileValid;
  }
  return declaredSources;
}

function scanFile(file, relative, failures, declaredSources) {
  const text = fs.readFileSync(file, 'utf8');
  const fileKey = process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
  const declared = declaredSources.has(fileKey) && !isTestSource(relative);
  for (const fragment of sqlFragments(file, text)) {
    if (!/\b(?:organization_id|tenant_id)\b/iu.test(fragment.sql)) {
      continue;
    }
    const line = lineOf(text, fragment.start);
    if (!isTestSource(relative)) {
      const escape = tenantScopeEscapesToEveryOrganization(fragment.sql);
      if (escape) {
        failures.push({
          rule: 'DB102',
          file: relative,
          line,
          reason: `a scope parameter branch (${escape.param} = '0') makes a TENANT login read every organization; bind the resolved scope exactly (API_SPEC §10.4)`,
        });
      }
    }
    if (!declared && !isTestSource(relative)) {
      const widening = widensToTenantGlobal(fragment.sql);
      if (widening) {
        failures.push({
          rule: 'DB102',
          file: relative,
          line,
          reason:
            widening.column === 'tenant_id'
              ? 'a tenant-global platform catalog tier (tenant_id = 0) is queried as a fallback without an allowlisted organization-global-fallback.json declaration (API_SPEC §10.4.2)'
              : 'an organization login widens organization_id to the tenant-global sentinel 0 without an allowlisted organization-global-fallback.json declaration (API_SPEC §10.4.2)',
        });
      }
    }
    for (const rule of RULES) {
      if (!rule.pattern.test(fragment.sql)) {
        continue;
      }
      failures.push({
        rule: rule.id,
        file: relative,
        line,
        reason: rule.reason,
      });
      break;
    }
  }
}

export function runTenantIsolationSqlCheck(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      workspace: { type: 'string' },
      root: { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    usage();
    return 0;
  }

  const workspaceRoot = path.resolve(values.workspace ?? path.resolve(SPECS_ROOT, '..'));
  if (!fs.existsSync(workspaceRoot)) {
    console.error(`tenant isolation SQL check: workspace not found: ${workspaceRoot}`);
    return 2;
  }

  const scanRoots = values.root
    ? [path.resolve(values.root)]
    : fs
        .readdirSync(workspaceRoot, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            entry.name.startsWith('sdkwork-') &&
            !SKIP_DIR_NAMES.has(entry.name),
        )
        .map((entry) => path.join(workspaceRoot, entry.name));

  const failures = [];
  for (const scanRoot of scanRoots) {
    if (!fs.existsSync(scanRoot)) {
      console.error(`tenant isolation SQL check: root not found: ${scanRoot}`);
      return 2;
    }
    const declaredSources = loadFallbackDeclarations(scanRoot, workspaceRoot, failures);
    for (const file of walk(scanRoot)) {
      if (path.basename(file).startsWith('check-tenant-isolation-sql')) {
        continue;
      }
      const relative = path.relative(workspaceRoot, file).replaceAll('\\', '/');
      if (NON_RUNTIME_PATH_MARKERS.some((marker) => `/${relative}`.includes(marker))) {
        continue;
      }
      scanFile(file, relative, failures, declaredSources);
    }
  }

  if (values.json) {
    process.stdout.write(`${JSON.stringify({ failures }, null, 2)}\n`);
  }

  if (failures.length > 0) {
    console.error(`tenant isolation SQL failures: ${failures.length}`);
    for (const failure of failures.slice(0, 200)) {
      console.error(
        `- ${failure.file}:${failure.line}: ${failure.rule} ${failure.reason}`,
      );
    }
    if (failures.length > 200) {
      console.error(`... and ${failures.length - 200} more`);
    }
    return 1;
  }

  if (!values.json) {
    console.log(
      `tenant isolation SQL standard ok (${scanRoots.length} root(s) scanned)`,
    );
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runTenantIsolationSqlCheck());
}
