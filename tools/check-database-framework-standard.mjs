#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateBaselineCompleteness } from './lib/database-baseline-completeness.mjs';

const REQUIRED_LOCALES = ['zh-CN', 'en-US', 'ja-JP', 'de-DE', 'fr-FR', 'ru-RU', 'ko-KR'];
const REQUIRED_DB_SCRIPTS = [
  'db:validate',
  'db:plan',
  'db:init',
  'db:migrate',
  'db:seed',
  'db:status',
  'db:drift',
  'db:drift:check',
];
const AUTHORITATIVE_DB_SCRIPTS = ['db:materialize:contract', 'db:bootstrap'];
const MANIFEST_SCHEMA_VERSION = 2;
const AUTHORITATIVE_ROLE = 'authoritative-server';
const CLIENT_LOCAL_ROLE = 'client-local';
const CLIENT_LOCAL_MODES = new Set(['cache', 'offline-projection', 'local-only']);
const BASELINE_STRATEGIES = new Set([
  'migrations-only',
  'baseline-plus-migrations',
  'baseline-only-dev',
]);
const SEMVER_PATTERN = new RegExp(
  [
    '^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)',
    '(?:-(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)',
    '(?:\\.(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*))*)?',
    '(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$',
  ].join(''),
  'u',
);
const FORBIDDEN_APPLICATION_PROVISIONING_SQL = /\b(?:CREATE|DROP|ALTER)\s+(?:DATABASE|SCHEMA)\b/iu;

/**
 * DATABASE_FRAMEWORK_SPEC.md section 12: every standard `db:*` command MUST operate on the
 * application root that declares it. A directory change, workspace filter, or `--app-root`
 * pointing outside the repository runs the command against another module's database root,
 * which validates/migrates/seeds the wrong schema while still exiting successfully and leaves
 * the declaring root ungated. Cross-repository aliases named for another module (for example
 * `db:migrate:iam`) are permitted but MUST NOT occupy a standard `db:*` command name.
 */
function escapesRepositoryRoot(command) {
  return /--dir\s+\.\.[\\/]/u.test(command)
    || /--app-root\s+\.\.[\\/]/u.test(command)
    || /(?:^|[;&|]\s*)cd\s+\.\.[\\/]/u.test(command);
}

function readValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function parseArgs(argv) {
  const args = { root: process.cwd(), layout: 'application' };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--root') {
      args.root = path.resolve(readValue(argv, index, token));
      index += 1;
    } else if (token === '--layout') {
      args.layout = readValue(argv, index, token);
      index += 1;
    } else {
      // Silently skipping an unread flag let a typo such as `--module-root` fall back to the default
      // root, so the command validated a different target than its document prescribed and reported
      // failures belonging to another tree.
      throw new Error(`unsupported argument: ${token}`);
    }
  }
  return args;
}

function existsAt(baseDir, relativePath) {
  return fs.existsSync(path.join(baseDir, relativePath));
}

function directoryContainsFiles(directory) {
  if (!fs.existsSync(directory)) return false;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile()) return true;
    if (entry.isDirectory() && directoryContainsFiles(path.join(directory, entry.name))) return true;
  }
  return false;
}

function readJsonAt(baseDir, relativePath) {
  const absolutePath = path.join(baseDir, relativePath);
  return parseJsonFile(absolutePath);
}

function parseJsonFile(absolutePath) {
  return JSON.parse(fs.readFileSync(absolutePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function primaryManifestPrefix(manifest) {
  if (Array.isArray(manifest.tablePrefixes) && manifest.tablePrefixes.length > 0) {
    return manifest.tablePrefixes[0];
  }
  return manifest.tablePrefix ?? null;
}

/**
 * Section 6.1: a root declares its owned prefix families either as a single
 * `tablePrefix` or as a non-empty `tablePrefixes` array whose first entry is
 * primary. Every declared family must be registered in `prefix-registry.json`.
 */
function declaredManifestPrefixes(manifest) {
  if (Array.isArray(manifest.tablePrefixes) && manifest.tablePrefixes.length > 0) {
    return manifest.tablePrefixes.filter(isNonEmptyString);
  }
  return isNonEmptyString(manifest.tablePrefix) ? [manifest.tablePrefix] : [];
}

function isValidSemver(value) {
  return isNonEmptyString(value) && SEMVER_PATTERN.test(value);
}

function isExactArray(value, expected) {
  return Array.isArray(value)
    && value.length === expected.length
    && value.every((entry, index) => entry === expected[index]);
}

function expectedEngineForRole(role) {
  if (role === AUTHORITATIVE_ROLE) return 'postgres';
  if (role === CLIENT_LOCAL_ROLE) return 'sqlite';
  return null;
}

function readTopLevelYamlScalarAt(baseDir, relativePath, key) {
  const absolutePath = path.join(baseDir, relativePath);
  const text = fs.readFileSync(absolutePath, 'utf8');
  const pattern = new RegExp(
    `^${key}:\\s*(?:"([^"\\r\\n]+)"|'([^'\\r\\n]+)'|([^\\s#]+))\\s*(?:#.*)?$`,
    'mu',
  );
  const match = text.match(pattern);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}

function normalizeSimpleYamlScalar(value) {
  const withoutComment = value.trim().replace(/\s+#.*$/u, '').trim();
  if (/^(?:null|~)$/iu.test(withoutComment)) return null;
  const quoted = withoutComment.match(/^(?:"([^"]*)"|'([^']*)')$/u);
  return quoted ? quoted[1] ?? quoted[2] : withoutComment;
}

function readSimpleYamlAt(baseDir, relativePath) {
  const absolutePath = path.join(baseDir, relativePath);
  const scalars = new Map();
  const sequences = new Map();
  const stack = [];

  for (const rawLine of fs.readFileSync(absolutePath, 'utf8').split(/\r?\n/u)) {
    if (!rawLine.trim() || rawLine.trimStart().startsWith('#')) continue;
    const indent = rawLine.match(/^ */u)?.[0].length ?? 0;
    if (indent % 2 !== 0) continue;
    const level = indent / 2;
    const line = rawLine.trim();
    const sequenceMatch = line.match(/^-\s+(.+?)\s*$/u);
    if (sequenceMatch) {
      const sequencePath = stack.slice(0, level).join('.');
      if (sequencePath) {
        const values = sequences.get(sequencePath) ?? [];
        values.push(normalizeSimpleYamlScalar(sequenceMatch[1]));
        sequences.set(sequencePath, values);
      }
      continue;
    }

    const scalarMatch = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/u);
    if (!scalarMatch) continue;
    const [, key, rawValue = ''] = scalarMatch;
    stack.length = level;
    const keyPath = [...stack, key].join('.');
    if (rawValue.trim()) {
      scalars.set(keyPath, normalizeSimpleYamlScalar(rawValue));
    } else {
      stack[level] = key;
      stack.length = level + 1;
    }
  }

  return { scalars, sequences };
}

function validateClientLocalPolicy(moduleRootDir, manifest, fail) {
  let policy;
  try {
    policy = readSimpleYamlAt(moduleRootDir, 'local-data-policy.yaml');
  } catch (error) {
    fail(`local-data-policy.yaml must be readable (${error.message})`);
    return;
  }

  const scalar = (key) => policy.scalars.get(key);
  if (scalar('kind') !== 'sdkwork.database.client-local-policy') {
    fail('local-data-policy.yaml kind must be sdkwork.database.client-local-policy');
  }
  if (scalar('mode') !== manifest.clientLocal?.mode) {
    fail('local-data-policy.yaml mode must match database.manifest.json clientLocal.mode');
  }
  if (scalar('scope') !== manifest.clientLocal?.scope) {
    fail('local-data-policy.yaml scope must match database.manifest.json clientLocal.scope');
  }
  if (scalar('authoritative_source') !== manifest.clientLocal?.authoritativeSource) {
    fail(
      'local-data-policy.yaml authoritative_source must match database.manifest.json clientLocal.authoritativeSource',
    );
  }
  if (
    manifest.clientLocal?.mode === 'offline-projection'
    && scalar('sync_contract') !== manifest.clientLocal.syncContract
  ) {
    fail('local-data-policy.yaml sync_contract must match the offline-projection sync contract');
  }

  for (const key of [
    'security.encryption_at_rest',
    'security.key_store',
    'security.backup',
    'security.export',
    'security.lock_state',
    'retention.policy',
    'retention.max_age_or_event',
    'lifecycle.logout',
    'lifecycle.account_switch',
    'lifecycle.uninstall',
    'recovery.migration_interruption',
    'recovery.disk_full',
    'recovery.corruption',
    'recovery.projection_rebuild',
  ]) {
    if (!isNonEmptyString(scalar(key))) {
      fail(`local-data-policy.yaml ${key} must be defined`);
    }
  }
}

const OEM_SEED_KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const OEM_SEED_REQUIREMENT_PATTERN = /^(?:module:[a-z][a-z0-9-]{0,63}|feature:[a-z][a-z0-9._-]{0,127})$/u;

function findRepoRootWithOemCatalog(moduleRootDir) {
  let cursor = path.resolve(moduleRootDir);
  for (let depth = 0; depth < 5; depth += 1) {
    if (fs.existsSync(path.join(cursor, 'etc/oem/oem.catalog.json'))) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return null;
}

function validateOemScriptList(entries, { key, label, locale, declaredFiles, fail }) {
  if (!Array.isArray(entries)) {
    fail(`seeds/seed.manifest.json ${label} must be an array`);
    return;
  }
  const expectedPrefix = locale
    ? `oems/${key}/locales/${locale}/`
    : `oems/${key}/`;
  for (const entry of entries) {
    const file = typeof entry === 'string' ? entry : entry?.file;
    if (!isNonEmptyString(file)) {
      fail(`seeds/seed.manifest.json ${label} entries must be a file string or { file, requires }`);
      continue;
    }
    if (file.includes('..') || !file.startsWith(expectedPrefix)) {
      fail(`seeds/seed.manifest.json ${label} entry ${file} must stay under ${expectedPrefix}`);
    }
    if (!locale && file.includes('/locales/')) {
      fail(`seeds/seed.manifest.json ${label} entry ${file} is locale-specific and belongs in an oems locale list`);
    }
    if (!declaredFiles.has(file)) {
      fail(`seeds/seed.manifest.json ${label} entry ${file} is not declared in oems.${key}.files`);
    }
    if (typeof entry === 'object') {
      if (entry.requires !== undefined) {
        if (!Array.isArray(entry.requires) || entry.requires.length === 0) {
          fail(`seeds/seed.manifest.json ${label} entry ${file} requires must be a non-empty array when declared`);
        } else {
          for (const requirement of entry.requires) {
            if (typeof requirement !== 'string' || !OEM_SEED_REQUIREMENT_PATTERN.test(requirement)) {
              fail(
                `seeds/seed.manifest.json ${label} entry ${file} has invalid capability requirement ${JSON.stringify(requirement)}`,
              );
            }
          }
        }
      }
    }
  }
}

function validateOemSeedManifest(moduleRootDir, seedManifest, fail) {
  const seedsDir = path.join(moduleRootDir, 'seeds');
  const oemSeedsDir = path.join(seedsDir, 'oems');
  const repoRoot = findRepoRootWithOemCatalog(moduleRootDir);
  const declaredOems = seedManifest.oems;
  if (declaredOems === undefined) {
    if (repoRoot) {
      fail('seeds/seed.manifest.json must declare oems for every etc/oem catalog binding');
    }
    if (fs.existsSync(oemSeedsDir)) {
      const stray = fs.readdirSync(oemSeedsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
      for (const entry of stray) {
        fail(`seeds/oems/${entry.name} exists but seeds/seed.manifest.json declares no oems`);
      }
    }
    return;
  }
  if (!declaredOems || typeof declaredOems !== 'object' || Array.isArray(declaredOems)) {
    fail('seeds/seed.manifest.json oems must be an object');
    return;
  }
  const declaredFilesByOem = new Map();
  for (const [key, oemSet] of Object.entries(declaredOems)) {
    if (!OEM_SEED_KEY_PATTERN.test(key)) {
      fail(`seeds/seed.manifest.json oems key ${key} must be lowercase kebab-case`);
    }
    if (!oemSet || typeof oemSet !== 'object' || Array.isArray(oemSet)) {
      fail(`seeds/seed.manifest.json oems.${key} must be an object`);
      continue;
    }
    if (!isNonEmptyString(oemSet.version) || !SEMVER_PATTERN.test(oemSet.version)) {
      fail(`seeds/seed.manifest.json oems.${key}.version must be semantic`);
    }
    if (!isNonEmptyString(oemSet.checksum) || !/^sha256:[0-9a-f]{64}$/u.test(oemSet.checksum)) {
      fail(`seeds/seed.manifest.json oems.${key}.checksum must be a sha256:<64 hex> digest`);
    }
    if (!Array.isArray(oemSet.files)) {
      fail(`seeds/seed.manifest.json oems.${key}.files must be an array`);
      continue;
    }
    const declaredFiles = new Set();
    const hash = createHash('sha256');
    for (const file of oemSet.files) {
      if (!isNonEmptyString(file)) {
        fail(`seeds/seed.manifest.json oems.${key}.files entries must be non-empty paths`);
        continue;
      }
      if (file.includes('..') || !file.startsWith(`oems/${key}/`)) {
        fail(`seeds/seed.manifest.json oems.${key} file ${file} must stay under oems/${key}/`);
        continue;
      }
      if (declaredFiles.has(file)) {
        fail(`seeds/seed.manifest.json oems.${key} declares duplicate file ${file}`);
        continue;
      }
      declaredFiles.add(file);
      const absolute = path.join(seedsDir, file);
      if (!fs.existsSync(absolute)) {
        fail(`seeds/seed.manifest.json oems.${key} references a missing seed file: ${file}`);
        continue;
      }
      hash.update(fs.readFileSync(absolute, 'utf8').replaceAll('\r\n', '\n'), 'utf8');
    }
    declaredFilesByOem.set(key, declaredFiles);
    if (isNonEmptyString(oemSet.checksum) && /^sha256:[0-9a-f]{64}$/u.test(oemSet.checksum)) {
      const actual = `sha256:${hash.digest('hex')}`;
      if (actual !== oemSet.checksum) {
        fail(`seeds/seed.manifest.json oems.${key}.checksum does not match its declared seed files`);
      }
    }
  }
  if (fs.existsSync(oemSeedsDir)) {
    for (const entry of fs.readdirSync(oemSeedsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !Object.hasOwn(declaredOems, entry.name)) {
        fail(`seeds/oems/${entry.name} is not declared in seeds/seed.manifest.json oems`);
      }
    }
  }
  if (repoRoot) {
    try {
      const catalog = JSON.parse(
        fs.readFileSync(path.join(repoRoot, 'etc/oem/oem.catalog.json'), 'utf8').replace(/^\uFEFF/u, ''),
      );
      for (const key of Object.keys(catalog.oems ?? {})) {
        if (!Object.hasOwn(declaredOems, key)) {
          fail(`seeds/seed.manifest.json oems must declare catalog OEM binding ${key}`);
        }
      }
    } catch (error) {
      fail(`etc/oem/oem.catalog.json must be valid JSON (${error.message})`);
    }
  }
  const executedFilesByOem = new Map();
  const rememberExecuted = (key, entries) => {
    if (!Array.isArray(entries)) return;
    let executed = executedFilesByOem.get(key);
    if (!executed) {
      executed = new Set();
      executedFilesByOem.set(key, executed);
    }
    for (const entry of entries) {
      const file = typeof entry === 'string' ? entry : entry?.file;
      if (isNonEmptyString(file)) executed.add(file);
    }
  };
  for (const [profileName, profile] of Object.entries(seedManifest.profiles ?? {})) {
    if (!profile || typeof profile !== 'object' || profile.oems === undefined) {
      continue;
    }
    if (!profile.oems || typeof profile.oems !== 'object' || Array.isArray(profile.oems)) {
      fail(`seeds/seed.manifest.json profiles.${profileName}.oems must be an object`);
      continue;
    }
    for (const [key, oemProfile] of Object.entries(profile.oems)) {
      if (!Object.hasOwn(declaredOems, key)) {
        fail(`seeds/seed.manifest.json profiles.${profileName}.oems.${key} is not declared in oems`);
        continue;
      }
      if (!oemProfile || typeof oemProfile !== 'object' || Array.isArray(oemProfile)) {
        fail(`seeds/seed.manifest.json profiles.${profileName}.oems.${key} must be an object`);
        continue;
      }
      const declaredFiles = declaredFilesByOem.get(key) ?? new Set();
      validateOemScriptList(oemProfile.common ?? [], {
        key,
        label: `profiles.${profileName}.oems.${key}.common`,
        locale: null,
        declaredFiles,
        fail,
      });
      rememberExecuted(key, oemProfile.common ?? []);
      if (
        oemProfile.locales !== undefined
        && (typeof oemProfile.locales !== 'object' || Array.isArray(oemProfile.locales))
      ) {
        fail(`seeds/seed.manifest.json profiles.${profileName}.oems.${key}.locales must be an object`);
        continue;
      }
      for (const [locale, files] of Object.entries(oemProfile.locales ?? {})) {
        validateOemScriptList(files, {
          key,
          label: `profiles.${profileName}.oems.${key}.locales.${locale}`,
          locale,
          declaredFiles,
          fail,
        });
        rememberExecuted(key, files);
      }
    }
  }
  for (const [key, declaredFiles] of declaredFilesByOem) {
    const executed = executedFilesByOem.get(key) ?? new Set();
    for (const file of declaredFiles) {
      if (!executed.has(file)) {
        fail(
          `seeds/seed.manifest.json oems.${key} file ${file} is not executed by any profile oems.${key} entry`,
        );
      }
    }
  }
}

function validateLocaleSetManifest(seedManifest, fail, moduleRootDir) {
  if (!isNonEmptyString(seedManifest.i18nVersion)) {
    fail('seeds/seed.manifest.json i18nVersion must be defined');
  }
  if (!isNonEmptyString(seedManifest.fallbackLocale)) {
    fail('seeds/seed.manifest.json fallbackLocale must be defined');
  }
  const supportedLocales = Array.isArray(seedManifest.supportedLocales) ? seedManifest.supportedLocales : [];
  const activeLocales = Array.isArray(seedManifest.activeLocales) ? seedManifest.activeLocales : [];
  if (supportedLocales.length === 0) {
    fail('seeds/seed.manifest.json supportedLocales must be non-empty');
  }
  if (activeLocales.length === 0) {
    fail('seeds/seed.manifest.json activeLocales must be non-empty');
  }
  for (const locale of [seedManifest.defaultLocale, seedManifest.fallbackLocale, ...activeLocales]) {
    if (locale && !supportedLocales.includes(locale)) {
      fail(`seeds/seed.manifest.json locale ${locale} must be listed in supportedLocales`);
    }
  }
  for (const [profileName, profile] of Object.entries(seedManifest.profiles ?? {})) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      fail(`seeds/seed.manifest.json profiles.${profileName} must be an object`);
      continue;
    }
    if (
      profile.locales !== undefined
      && (typeof profile.locales !== 'object' || Array.isArray(profile.locales))
    ) {
      fail(`seeds/seed.manifest.json profiles.${profileName}.locales must be an object`);
      continue;
    }
    const profileLocales = profile.locales ?? {};
    for (const locale of activeLocales) {
      if (!Object.hasOwn(profileLocales, locale)) {
        fail(
          `seeds/seed.manifest.json profiles.${profileName}.locales.${locale} must be declared for an active locale`,
        );
      }
    }
    for (const locale of Object.keys(profileLocales)) {
      if (!activeLocales.includes(locale)) {
        fail(
          `seeds/seed.manifest.json profiles.${profileName}.locales.${locale} must not declare an inactive locale`,
        );
      }
    }
    if (!Array.isArray(profile.common)) {
      fail(`seeds/seed.manifest.json profiles.${profileName}.common must be an array`);
    } else {
      for (const file of profile.common) {
        if (!isNonEmptyString(file)) {
          fail(`seeds/seed.manifest.json profiles.${profileName}.common entries must be non-empty paths`);
          continue;
        }
        const normalized = file.replaceAll('\\', '/').replace(/^\.\//u, '');
        if (normalized.includes('..') || normalized.includes('/locales/')) {
          fail(
            `seeds/seed.manifest.json profiles.${profileName}.common entry ${file} must stay under seeds/common/`,
          );
          continue;
        }
        const resolved = normalized.startsWith('common/') ? normalized : `common/${normalized}`;
        if (!fs.existsSync(path.join(moduleRootDir, 'seeds', resolved))) {
          fail(
            `seeds/seed.manifest.json profiles.${profileName}.common references a missing seed file: ${file}`,
          );
        }
      }
    }
    for (const [locale, files] of Object.entries(profileLocales)) {
      if (!Array.isArray(files)) {
        fail(`seeds/seed.manifest.json profiles.${profileName}.locales.${locale} must be an array`);
        continue;
      }
      for (const file of files) {
        if (!isNonEmptyString(file)) {
          fail(
            `seeds/seed.manifest.json profiles.${profileName}.locales.${locale} entries must be non-empty paths`,
          );
          continue;
        }
        const normalized = file.replaceAll('\\', '/').replace(/^\.\//u, '');
        const localePrefix = `locales/${locale}/`;
        if (
          normalized.includes('..')
          || (normalized.startsWith('locales/') && !normalized.startsWith(localePrefix))
        ) {
          fail(
            `seeds/seed.manifest.json profiles.${profileName}.locales.${locale} entry ${file} must stay under ${localePrefix}`,
          );
          continue;
        }
        const resolved = normalized.startsWith(localePrefix)
          ? normalized
          : `${localePrefix}${normalized}`;
        if (!fs.existsSync(path.join(moduleRootDir, 'seeds', resolved))) {
          fail(
            `seeds/seed.manifest.json profiles.${profileName}.locales.${locale} references a missing seed file: ${file}`,
          );
        }
      }
    }
  }
  if (fs.existsSync(path.join(moduleRootDir, 'database.manifest.json'))) {
    const databaseManifest = readJsonAt(moduleRootDir, 'database.manifest.json');
    const databaseActiveLocales = databaseManifest?.lifecycle?.activeSeedLocales;
    if (Array.isArray(databaseActiveLocales)) {
      const left = [...new Set(databaseActiveLocales)].sort();
      const right = [...new Set(activeLocales)].sort();
      if (JSON.stringify(left) !== JSON.stringify(right)) {
        fail(
          `database.manifest.json lifecycle.activeSeedLocales (${JSON.stringify(databaseActiveLocales)}) must match seeds/seed.manifest.json activeLocales (${JSON.stringify(activeLocales)})`,
        );
      }
    }
    const defaultSeedLocale = databaseManifest?.lifecycle?.defaultSeedLocale;
    if (isNonEmptyString(defaultSeedLocale) && defaultSeedLocale !== seedManifest.defaultLocale) {
      fail(
        `database.manifest.json lifecycle.defaultSeedLocale (${defaultSeedLocale}) must match seeds/seed.manifest.json defaultLocale (${seedManifest.defaultLocale})`,
      );
    }
  }
  if (!seedManifest.localeSets || typeof seedManifest.localeSets !== 'object' || Array.isArray(seedManifest.localeSets)) {
    fail('seeds/seed.manifest.json localeSets must be defined');
    return;
  }
  for (const locale of activeLocales) {
    const localeSet = seedManifest.localeSets[locale];
    if (!localeSet) {
      fail(`seeds/seed.manifest.json localeSets.${locale} must be defined for active locale`);
      continue;
    }
    if (!isNonEmptyString(localeSet.version)) {
      fail(`seeds/seed.manifest.json localeSets.${locale}.version must be defined`);
    }
    if (!isNonEmptyString(localeSet.checksum)) {
      fail(`seeds/seed.manifest.json localeSets.${locale}.checksum must be defined`);
    }
    if (!Array.isArray(localeSet.files)) {
      fail(`seeds/seed.manifest.json localeSets.${locale}.files must be an array`);
      continue;
    }
    const hash = createHash('sha256');
    let filesValid = true;
    for (const file of localeSet.files) {
      if (!isNonEmptyString(file)) {
        fail(`seeds/seed.manifest.json localeSets.${locale}.files entries must be non-empty paths`);
        filesValid = false;
        continue;
      }
      const normalized = file.replaceAll('\\', '/');
      if (normalized.includes('..') || !normalized.startsWith(`locales/${locale}/`)) {
        fail(`seeds/seed.manifest.json localeSets.${locale} file ${file} must stay under locales/${locale}/`);
        filesValid = false;
        continue;
      }
      const absolute = path.join(moduleRootDir, 'seeds', file);
      if (!fs.existsSync(absolute)) {
        fail(`seeds/seed.manifest.json localeSets.${locale} references a missing seed file: ${file}`);
        filesValid = false;
        continue;
      }
      hash.update(fs.readFileSync(absolute, 'utf8').replaceAll('\r\n', '\n'), 'utf8');
    }
    if (filesValid && isNonEmptyString(localeSet.checksum)) {
      const actual = `sha256:${hash.digest('hex')}`;
      if (localeSet.checksum !== actual) {
        fail(`seeds/seed.manifest.json localeSets.${locale}.checksum does not match its declared seed files`);
      }
    }
  }
  validateOemSeedManifest(moduleRootDir, seedManifest, fail);
}

function listBaselineSqlFiles(moduleRootDir, engine) {
  const baselineDir = path.join(moduleRootDir, 'ddl/baseline', engine);
  if (!fs.existsSync(baselineDir)) {
    return [];
  }
  return fs
    .readdirSync(baselineDir)
    .filter((entry) => entry.endsWith('.sql'))
    .sort();
}

function listMigrationUpSqlFiles(moduleRootDir, engine) {
  const migrationDir = path.join(moduleRootDir, 'migrations', engine);
  if (!fs.existsSync(migrationDir)) return [];
  return fs.readdirSync(migrationDir).filter((entry) => entry.endsWith('.up.sql')).sort();
}

function validateBaselineSourceEngines(moduleRootDir, engine, baselineFiles, fail) {
  const foreignEngine = engine === 'postgres' ? 'sqlite' : 'postgres';
  const foreignSource = new RegExp(
    `^--\\s*(?:baseline source|folded migration|source):\\s+.*(?:^|[/\\\\])${foreignEngine}(?:[/\\\\]|$)`,
    'imu',
  );
  for (const fileName of baselineFiles) {
    const sql = fs.readFileSync(path.join(moduleRootDir, 'ddl/baseline', engine, fileName), 'utf8');
    if (foreignSource.test(sql)) {
      fail(
        `ddl/baseline/${engine}/${fileName} must not contain ${foreignEngine} source provenance or DDL`,
      );
    }
    validateApplicationOwnedSql(
      sql,
      `ddl/baseline/${engine}/${fileName}`,
      fail,
    );
  }
}

function validateApplicationOwnedSql(sql, relativePath, fail) {
  const match = sql.match(FORBIDDEN_APPLICATION_PROVISIONING_SQL);
  if (match) {
    fail(
      `${relativePath} must not contain ${match[0].toUpperCase()}; application lifecycle assets manage only module-owned objects inside the shared schema`,
    );
  }
}

/**
 * Organization id column contract (DATABASE_SPEC.md DB089-DB093).
 *
 * Every `organization_id` column in baseline DDL must be NOT NULL with the
 * platform sentinel default:
 * - BIGINT/INTEGER -> NOT NULL DEFAULT 0
 * - TEXT/VARCHAR(n) -> NOT NULL DEFAULT '0'
 * - UUID -> NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000'
 *
 * Different fields (parent_/merchant_/definition_organization_id, ...) are
 * scoped by their own domain contract and are skipped.
 */
const ORGANIZATION_ID_COLUMN_PATTERN = /\borganization_id\s+(TEXT|VARCHAR\(\d+\)|BIGINT|UUID|INTEGER)/gmu;
const ORGANIZATION_ID_SENTINEL_BY_TYPE = {
  BIGINT: /\bNOT NULL\b[\s\S]*?\bDEFAULT\s+0\b/iu,
  INTEGER: /\bNOT NULL\b[\s\S]*?\bDEFAULT\s+0\b/iu,
  TEXT: /\bNOT NULL\b[\s\S]*?\bDEFAULT\s+'0'/iu,
  VARCHAR: /\bNOT NULL\b[\s\S]*?\bDEFAULT\s+'0'/iu,
  UUID: /\bNOT NULL\b[\s\S]*?\bDEFAULT\s+'00000000-0000-0000-0000-000000000000'/iu,
};

function validateOrganizationIdContract(moduleRootDir, engine, baselineFiles, fail) {
  for (const fileName of baselineFiles) {
    const sql = fs.readFileSync(path.join(moduleRootDir, 'ddl/baseline', engine, fileName), 'utf8');
    ORGANIZATION_ID_COLUMN_PATTERN.lastIndex = 0;
    for (const match of sql.matchAll(ORGANIZATION_ID_COLUMN_PATTERN)) {
      const type = match[1];
      // \b already excludes prefixed fields such as parent_organization_id.
      const lineEnd = sql.indexOf('\n', match.index);
      const declaration = sql.slice(
        match.index,
        lineEnd === -1 ? undefined : lineEnd + 1,
      );
      const baseType = type.split('(')[0];
      const sentinelPattern = ORGANIZATION_ID_SENTINEL_BY_TYPE[baseType];
      const sentinelOk = sentinelPattern ? sentinelPattern.test(declaration) : false;
      const notNull = /\bNOT NULL\b/iu.test(declaration);
      if (!notNull || !sentinelOk) {
        const expected = baseType === 'BIGINT' || baseType === 'INTEGER'
          ? 'NOT NULL DEFAULT 0'
          : baseType === 'UUID'
            ? "NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000'"
            : "NOT NULL DEFAULT '0'";
        fail(
          `ddl/baseline/${engine}/${fileName}: organization_id (${type}) must be ${expected} (DATABASE_SPEC DB089); found ${declaration.trim().replace(/\s+/g, ' ')}`,
        );
      }
    }
  }
}

export function validateDatabaseModuleContract(moduleRootDir) {
  const failures = [];

  function fail(message) {
    failures.push(message);
  }

  let manifest;
  try {
    manifest = readJsonAt(moduleRootDir, 'database.manifest.json');
  } catch (error) {
    fail(`database.manifest.json must be valid JSON (${error.message})`);
    return { ok: false, failures };
  }

  const manifestContractVersion = manifest.contractVersion;
  if (!isValidSemver(manifestContractVersion)) {
    fail(
      `database.manifest.json contractVersion must be valid SemVer (found ${manifestContractVersion ?? 'missing'})`,
    );
  }

  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    fail(
      `database.manifest.json schemaVersion must be ${MANIFEST_SCHEMA_VERSION} (found ${manifest.schemaVersion ?? 'missing'})`,
    );
  }

  const databaseRole = manifest.databaseRole;
  const expectedEngine = expectedEngineForRole(databaseRole);
  if (!expectedEngine) {
    fail(
      `database.manifest.json databaseRole must be ${AUTHORITATIVE_ROLE} or ${CLIENT_LOCAL_ROLE} (found ${databaseRole ?? 'missing'})`,
    );
  } else {
    if (!isExactArray(manifest.engines, [expectedEngine])) {
      fail(
        `database.manifest.json engines must be exactly ["${expectedEngine}"] for ${databaseRole}`,
      );
    }
    if (manifest.defaultEngine !== expectedEngine) {
      fail(
        `database.manifest.json defaultEngine must be ${expectedEngine} for ${databaseRole}`,
      );
    }
  }

  let schemaContractVersion = null;
  let schemaDatabaseRole = null;
  let schemaTablePrefix = null;
  let schemaEngines = [];
  try {
    schemaContractVersion = readTopLevelYamlScalarAt(moduleRootDir, 'contract/schema.yaml', 'contract_version');
    schemaDatabaseRole = readTopLevelYamlScalarAt(moduleRootDir, 'contract/schema.yaml', 'database_role');
    schemaTablePrefix = readTopLevelYamlScalarAt(moduleRootDir, 'contract/schema.yaml', 'table_prefix');
    schemaEngines = readSimpleYamlAt(moduleRootDir, 'contract/schema.yaml').sequences.get('engines') ?? [];
    if (!isValidSemver(schemaContractVersion)) {
      fail(
        `contract/schema.yaml contract_version must be valid SemVer (found ${schemaContractVersion ?? 'missing'})`,
      );
    }
    if (schemaDatabaseRole !== databaseRole) {
      fail(
        `contract/schema.yaml database_role must match manifest databaseRole (manifest=${databaseRole ?? 'missing'}, schema=${schemaDatabaseRole ?? 'missing'})`,
      );
    }
    if (expectedEngine && !isExactArray(schemaEngines, [expectedEngine])) {
      fail(`contract/schema.yaml engines must be exactly ["${expectedEngine}"] for ${databaseRole}`);
    }
    if (
      databaseRole === AUTHORITATIVE_ROLE
      && (!isNonEmptyString(schemaTablePrefix) || schemaTablePrefix !== primaryManifestPrefix(manifest))
    ) {
      fail(
        `contract/schema.yaml table_prefix must match database.manifest.json primary tablePrefix (manifest=${primaryManifestPrefix(manifest) ?? 'missing'}, schema=${schemaTablePrefix ?? 'missing'})`,
      );
    }
  } catch (error) {
    fail(`contract/schema.yaml must be readable (${error.message})`);
  }

  if (
    isNonEmptyString(manifestContractVersion)
    && isNonEmptyString(schemaContractVersion)
    && manifestContractVersion !== schemaContractVersion
  ) {
    fail(
      `database contract versions must match (manifest=${manifestContractVersion}, schema=${schemaContractVersion})`,
    );
  }
  if (typeof manifest.lifecycle?.autoMigrate !== 'boolean') {
    fail('database.manifest.json lifecycle.autoMigrate must be an explicit boolean');
  }
  if (databaseRole === AUTHORITATIVE_ROLE && manifest.lifecycle?.autoMigrate !== false) {
    fail(
      'database.manifest.json lifecycle.autoMigrate must be false for authoritative-server modules',
    );
  }
  // Section 6.1: an authoritative-server manifest must declare the active seed
  // locale set. The layout validator defaults a missing value to zh-CN, which would
  // otherwise let the field stay absent and make section 6.4's manifest/seed
  // equality rule vacuous.
  if (
    databaseRole === AUTHORITATIVE_ROLE
    && (!Array.isArray(manifest.lifecycle?.activeSeedLocales)
      || manifest.lifecycle.activeSeedLocales.length === 0)
  ) {
    fail(
      'database.manifest.json lifecycle.activeSeedLocales must be a non-empty array for authoritative-server modules',
    );
  }

  const baselineStrategy = manifest.baselineStrategy;
  if (!BASELINE_STRATEGIES.has(baselineStrategy)) {
    fail(
      'database.manifest.json baselineStrategy must be migrations-only, baseline-plus-migrations, or baseline-only-dev',
    );
  }

  if (expectedEngine && BASELINE_STRATEGIES.has(baselineStrategy)) {
    const baselineFiles = listBaselineSqlFiles(moduleRootDir, expectedEngine);
    const migrationFiles = listMigrationUpSqlFiles(moduleRootDir, expectedEngine);
    if (baselineStrategy === 'migrations-only' && migrationFiles.length === 0) {
      fail(`migrations/${expectedEngine} must contain at least one .up.sql for migrations-only`);
    }
    if (baselineStrategy !== 'migrations-only' && baselineFiles.length === 0) {
      fail(`ddl/baseline/${expectedEngine} must contain at least one .sql baseline file`);
    }
    validateBaselineSourceEngines(moduleRootDir, expectedEngine, baselineFiles, fail);
    validateOrganizationIdContract(moduleRootDir, expectedEngine, baselineFiles, fail);
    if (expectedEngine === 'postgres') {
      const completeness = validateBaselineCompleteness(moduleRootDir, manifest);
      for (const failure of completeness.failures) fail(failure);
    }
  }

  if (databaseRole === AUTHORITATIVE_ROLE) {
    for (const forbiddenPath of ['ddl/baseline/sqlite', 'migrations/sqlite']) {
      if (existsAt(moduleRootDir, forbiddenPath)) {
        fail(`${forbiddenPath} must not exist in an authoritative-server database root`);
      }
    }

    // Section 6.1: a root that declares neither tablePrefix nor tablePrefixes is
    // not an ownership-scoped database root.
    if (declaredManifestPrefixes(manifest).length === 0) {
      fail('database.manifest.json must declare a non-empty tablePrefix or tablePrefixes for an authoritative-server root');
    }
    if (Array.isArray(manifest.tablePrefixes) && manifest.tablePrefixes.length > 0 && manifest.tablePrefix !== undefined) {
      fail('database.manifest.json must not declare both tablePrefix and tablePrefixes');
    }

    try {
      const prefixRegistry = readJsonAt(moduleRootDir, 'contract/prefix-registry.json');
      if (!Array.isArray(prefixRegistry.prefixes) || prefixRegistry.prefixes.length === 0) {
        fail('contract/prefix-registry.json prefixes must be non-empty for an authoritative-server root');
      } else {
        const registeredPrefixes = new Set(
          prefixRegistry.prefixes.map((entry) => entry?.prefix).filter(isNonEmptyString),
        );
        const unregistered = declaredManifestPrefixes(manifest).filter(
          (prefix) => !registeredPrefixes.has(prefix),
        );
        if (unregistered.length > 0) {
          fail(
            `contract/prefix-registry.json must register every database.manifest.json tablePrefix (missing ${unregistered.join(', ')})`,
          );
        }
      }
    } catch (error) {
      fail(`contract/prefix-registry.json must be valid JSON (${error.message})`);
    }

    try {
      const tableRegistry = readJsonAt(moduleRootDir, 'contract/table-registry.json');
      if (!Array.isArray(tableRegistry.tables) || tableRegistry.tables.length === 0) {
        fail('contract/table-registry.json tables must be non-empty for an authoritative-server root');
      } else if (
        Array.isArray(manifest.tablePrefixes) && manifest.tablePrefixes.length > 0
        && tableRegistry.tables.some(
          (entry) =>
            !isNonEmptyString(entry?.table_name)
            || !manifest.tablePrefixes.some((prefix) => entry.table_name.startsWith(prefix)),
        )
      ) {
        fail(
          'contract/table-registry.json table names must use a database.manifest.json tablePrefixes prefix',
        );
      } else if (
        !Array.isArray(manifest.tablePrefixes)
        && isNonEmptyString(manifest.tablePrefix)
        && tableRegistry.tables.some(
          (entry) => !isNonEmptyString(entry?.table_name) || !entry.table_name.startsWith(manifest.tablePrefix),
        )
      ) {
        fail('contract/table-registry.json table names must use database.manifest.json tablePrefix');
      }
    } catch (error) {
      fail(`contract/table-registry.json must be valid JSON (${error.message})`);
    }
  }

  if (databaseRole === CLIENT_LOCAL_ROLE) {
    for (const forbiddenPath of ['ddl/baseline/postgres', 'migrations/postgres']) {
      if (existsAt(moduleRootDir, forbiddenPath)) {
        fail(`${forbiddenPath} must not exist in a client-local database root`);
      }
    }
    const clientLocal = manifest.clientLocal;
    if (!clientLocal || typeof clientLocal !== 'object' || Array.isArray(clientLocal)) {
      fail('database.manifest.json clientLocal must be defined for client-local modules');
    } else {
      if (!CLIENT_LOCAL_MODES.has(clientLocal.mode)) {
        fail('database.manifest.json clientLocal.mode must be cache, offline-projection, or local-only');
      }
      if (!isNonEmptyString(clientLocal.scope)) {
        fail('database.manifest.json clientLocal.scope must be defined');
      } else {
        const normalizedScope = clientLocal.scope.toLowerCase().split(/[^a-z0-9]+/u);
        for (const dimension of ['environment', 'profile', 'origin', 'account']) {
          if (!normalizedScope.includes(dimension)) {
            fail(`database.manifest.json clientLocal.scope must include ${dimension} isolation`);
          }
        }
      }
      if (!isNonEmptyString(clientLocal.authoritativeSource)) {
        fail('database.manifest.json clientLocal.authoritativeSource must be defined');
      }
      if (clientLocal.mode === 'offline-projection' && !isNonEmptyString(clientLocal.syncContract)) {
        fail('database.manifest.json clientLocal.syncContract must be defined for offline-projection');
      }
    }
  }

  return { ok: failures.length === 0, failures, databaseRole };
}

function migrationMetadata(sql) {
  const values = {};
  for (const match of sql.matchAll(/^--\s*([a-z_]+):\s*(.+?)\s*$/gmu)) {
    values[match[1]] = match[2];
  }
  return values;
}

/**
 * Section 7.2: `rollback` MUST begin with a strategy token; a parenthetical
 * explanation MAY follow, for example `forward-fix (sentinel backfill ...)`.
 */
const ROLLBACK_TOKENS = ['down-migration', 'forward-fix', 'restore-cutover'];

function rollbackToken(value) {
  if (!isNonEmptyString(value)) return null;
  const token = ROLLBACK_TOKENS.find((candidate) => value === candidate || value.startsWith(`${candidate} `));
  return token ?? null;
}

/**
 * Section 7.2: the metadata sidecar is the authoritative machine-readable record for a
 * history-immutable migration. It may correct a header value that is missing or invalid.
 */
function isValidHistoricalMetadataValue(key, value, engine) {
  if (!isNonEmptyString(value)) return false;
  if (key === 'engine') return value === engine;
  if (key === 'rollback') return rollbackToken(value) !== null;
  if (key === 'reversible' || key === 'transactional') return value === 'true' || value === 'false';
  return true;
}

function migrationMetadataSidecar(migrationDir, engine, fail) {
  const relativePath = `migrations/${engine}/metadata.json`;
  const sidecarPath = path.join(migrationDir, 'metadata.json');
  if (!fs.existsSync(sidecarPath)) return {};

  let sidecar;
  try {
    sidecar = parseJsonFile(sidecarPath);
  } catch (error) {
    fail(`${relativePath} must contain valid JSON: ${error.message}`);
    return {};
  }
  if (sidecar.schemaVersion !== 1) {
    fail(`${relativePath} schemaVersion must be 1`);
  }
  if (sidecar.kind !== 'sdkwork.database.migration-metadata') {
    fail(`${relativePath} kind must be sdkwork.database.migration-metadata`);
  }
  if (sidecar.engine !== engine) {
    fail(`${relativePath} engine must be ${engine}`);
  }
  if (sidecar.sourcePolicy !== 'historical-immutable') {
    fail(`${relativePath} sourcePolicy must be historical-immutable`);
  }
  if (!sidecar.migrations || typeof sidecar.migrations !== 'object' || Array.isArray(sidecar.migrations)) {
    fail(`${relativePath} migrations must be an object`);
    return {};
  }
  return sidecar.migrations;
}

function validateMigrationDirectory(moduleRootDir, engine, fail) {
  const migrationDir = path.join(moduleRootDir, 'migrations', engine);
  if (!fs.existsSync(migrationDir)) return;
  const supplementalMetadata = migrationMetadataSidecar(migrationDir, engine, fail);
  const migrationNames = new Set(
    fs.readdirSync(migrationDir).filter((entry) => entry.endsWith('.up.sql')),
  );

  for (const [entry, metadata] of Object.entries(supplementalMetadata)) {
    if (!migrationNames.has(entry)) {
      fail(`migrations/${engine}/metadata.json references missing migration ${entry}`);
    }
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      fail(`migrations/${engine}/metadata.json entry ${entry} must be an object`);
    }
  }

  for (const entry of fs.readdirSync(migrationDir)) {
    if (!entry.endsWith('.up.sql')) continue;
    if (!/^\d{4,}_[a-z0-9_]+\.up\.sql$/u.test(entry)) {
      fail(`migrations/${engine}/${entry} must use a sortable numeric version prefix`);
    }

    const upPath = path.join(migrationDir, entry);
    const upSql = fs.readFileSync(upPath, 'utf8');
    const headerMetadata = migrationMetadata(upSql);
    const { correctionReason, ...sidecarMetadata } = supplementalMetadata[entry] ?? {};
    // Section 7.2: the sidecar may record a value for any field, including one the
    // header already declares. Every override must be auditable and must itself be valid.
    const overrides = Object.keys(sidecarMetadata).filter(
      (key) => headerMetadata[key] !== undefined && headerMetadata[key] !== sidecarMetadata[key],
    );
    if (overrides.length > 0 && !isNonEmptyString(correctionReason)) {
      fail(
        `migrations/${engine}/metadata.json entry ${entry} must define correctionReason when overriding ${overrides.join(', ')}`,
      );
    }
    for (const key of overrides) {
      if (!isValidHistoricalMetadataValue(key, sidecarMetadata[key], engine)) {
        fail(
          `migrations/${engine}/metadata.json entry ${entry} correction ${key}=${sidecarMetadata[key]} is not a valid value`,
        );
      }
    }
    const metadata = { ...headerMetadata, ...sidecarMetadata };
    const downName = entry.replace(/\.up\.sql$/u, '.down.sql');
    const downPath = path.join(migrationDir, downName);
    const hasDown = fs.existsSync(downPath);

    validateApplicationOwnedSql(upSql, `migrations/${engine}/${entry}`, fail);
    if (hasDown) {
      validateApplicationOwnedSql(
        fs.readFileSync(downPath, 'utf8'),
        `migrations/${engine}/${downName}`,
        fail,
      );
    }

    if (metadata.engine !== engine) {
      fail(`migrations/${engine}/${entry} metadata engine must be ${engine}`);
    }
    for (const key of ['reversible', 'rollback', 'transactional']) {
      if (!isNonEmptyString(metadata[key])) {
        fail(`migrations/${engine}/${entry} metadata ${key} must be defined`);
      }
    }
    // Section 7.2: `rollback` MUST begin with a machine-readable strategy token.
    const effectiveRollbackToken = rollbackToken(metadata.rollback);
    if (isNonEmptyString(metadata.rollback) && effectiveRollbackToken === null) {
      fail(
        `migrations/${engine}/${entry} metadata rollback must begin with down-migration, forward-fix, or restore-cutover (found ${metadata.rollback})`,
      );
    }
    if (isNonEmptyString(metadata.reversible) && metadata.reversible !== 'true' && metadata.reversible !== 'false') {
      fail(`migrations/${engine}/${entry} metadata reversible must be true or false (found ${metadata.reversible})`);
    }
    if (engine === 'postgres') {
      for (const key of ['lock', 'lock_timeout', 'statement_timeout']) {
        if (!isNonEmptyString(metadata[key])) {
          fail(`migrations/${engine}/${entry} metadata ${key} must be defined`);
        }
      }
    }

    if (metadata.reversible === 'true' && effectiveRollbackToken === 'down-migration' && !hasDown) {
      fail(`migrations/${engine}/${downName} must exist when rollback is down-migration`);
    }
    if (hasDown && (metadata.reversible !== 'true' || effectiveRollbackToken !== 'down-migration')) {
      fail(
        `migrations/${engine}/${downName} requires reversible: true and rollback: down-migration`,
      );
    }
  }
}

export function validateDatabaseModuleLayout(moduleRootDir, requiredRole = null) {
  const failures = [];

  function fail(message) {
    failures.push(message);
  }

  let manifest = null;
  try {
    manifest = readJsonAt(moduleRootDir, 'database.manifest.json');
  } catch (error) {
    fail(`database.manifest.json must be valid JSON (${error.message})`);
  }

  const databaseRole = manifest?.databaseRole ?? null;
  const expectedEngine = expectedEngineForRole(databaseRole);
  if (requiredRole && databaseRole !== requiredRole) {
    fail(`database.manifest.json databaseRole must be ${requiredRole} for this layout`);
  }

  const requiredPaths = [
    'README.md',
    'database.manifest.json',
    'contract/schema.yaml',
    'fixtures',
  ];

  if (databaseRole === AUTHORITATIVE_ROLE) {
    requiredPaths.push(
      'contract/prefix-registry.json',
      'contract/table-registry.json',
      'seeds/seed.manifest.json',
      'drift/policy.yaml',
      'migrations/postgres',
      'seeds/common',
      'ddl/baseline/postgres',
      'ddl/generated',
    );
  } else if (databaseRole === CLIENT_LOCAL_ROLE) {
    requiredPaths.push(
      'local-data-policy.yaml',
      'migrations/sqlite',
      'ddl/baseline/sqlite',
    );
  }

  for (const relativePath of requiredPaths) {
    if (!existsAt(moduleRootDir, relativePath)) {
      fail(`${relativePath} must exist`);
    }
  }

  if (databaseRole === AUTHORITATIVE_ROLE) {
    for (const locale of REQUIRED_LOCALES) {
      const relativePath = `seeds/locales/${locale}`;
      if (!existsAt(moduleRootDir, relativePath)) {
        fail(`${relativePath} must exist`);
      }
    }
  }

  if (expectedEngine) validateMigrationDirectory(moduleRootDir, expectedEngine, fail);

  if (manifest) {
    if (manifest.kind !== 'sdkwork.database.module') {
      fail('database.manifest.json kind must be sdkwork.database.module');
    }
    if (!manifest.moduleId || !manifest.serviceCode) {
      fail('database.manifest.json must define moduleId and serviceCode');
    }
    const activeLocales = manifest.lifecycle?.activeSeedLocales ?? ['zh-CN'];
    if (databaseRole === AUTHORITATIVE_ROLE && !activeLocales.includes('zh-CN')) {
      fail('database.manifest.json lifecycle.activeSeedLocales must include zh-CN');
    }
  }

  if (databaseRole === AUTHORITATIVE_ROLE) {
    try {
      const seedManifest = readJsonAt(moduleRootDir, 'seeds/seed.manifest.json');
      if (seedManifest.kind !== 'sdkwork.database.seed') {
        fail('seeds/seed.manifest.json kind must be sdkwork.database.seed');
      }
      if (seedManifest.defaultLocale !== 'zh-CN') {
        fail('seeds/seed.manifest.json defaultLocale must be zh-CN');
      }
      validateLocaleSetManifest(seedManifest, fail, moduleRootDir);
    } catch (error) {
      fail(`seeds/seed.manifest.json must be valid JSON (${error.message})`);
    }
  } else if (databaseRole === CLIENT_LOCAL_ROLE && manifest) {
    validateClientLocalPolicy(moduleRootDir, manifest, fail);
    const seedManifestPath = path.join(moduleRootDir, 'seeds/seed.manifest.json');
    if (fs.existsSync(seedManifestPath)) {
      try {
        const seedManifest = readJsonAt(moduleRootDir, 'seeds/seed.manifest.json');
        if (seedManifest.kind !== 'sdkwork.database.seed') {
          fail('seeds/seed.manifest.json kind must be sdkwork.database.seed');
        }
        if (seedManifest.defaultLocale !== 'zh-CN') {
          fail('seeds/seed.manifest.json defaultLocale must be zh-CN');
        }
        validateLocaleSetManifest(seedManifest, fail, moduleRootDir);
      } catch (error) {
        fail(`seeds/seed.manifest.json must be valid JSON (${error.message})`);
      }
    }
  }

  return { ok: failures.length === 0, failures, databaseRole };
}

/**
 * Discovers the bounded module roots under `database/modules/` (section 5.3).
 *
 * DATABASE_FRAMEWORK_SPEC.md section 5.3 lets an application root carry additional
 * bounded database modules under `database/modules/{module-id}/`. Each one holds its
 * own `database.manifest.json`, so each one is a module root in its own right and
 * carries the required paths, engine directories, contract and seed manifest of its
 * role.
 *
 * A bounded module may itself carry bounded modules, so the walk recurses.
 */
export function discoverBoundedModuleRoots(moduleRootDir) {
  const modulesDir = path.join(moduleRootDir, 'modules');
  if (!fs.existsSync(modulesDir)) return [];
  const roots = [];
  for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(modulesDir, entry.name);
    if (!fs.existsSync(path.join(candidate, 'database.manifest.json'))) continue;
    roots.push(candidate, ...discoverBoundedModuleRoots(candidate));
  }
  return roots.sort();
}

export function validateDatabaseFramework(rootDir) {
  if (!directoryContainsFiles(path.join(rootDir, 'database'))) {
    return { ok: true, skipped: true, failures: [] };
  }

  const databaseRoot = path.join(rootDir, 'database');
  const moduleResult = validateDatabaseModuleLayout(databaseRoot);
  const contractResult = validateDatabaseModuleContract(databaseRoot);
  const failures = [...moduleResult.failures, ...contractResult.failures];

  // A bounded module is a module root, so it is validated as one. Checking only
  // `database/` reported the parent root as clean while every `database/modules/*`
  // root went unread: five of cloudrouter's seven bounded modules carried missing
  // paths, a missing contract registry and baseline columns that violate the
  // organization_id contract, and no gate ever said so.
  for (const boundedRoot of discoverBoundedModuleRoots(databaseRoot)) {
    const label = path.relative(rootDir, boundedRoot).split(path.sep).join('/');
    const boundedFailures = [
      ...validateDatabaseModuleLayout(boundedRoot).failures,
      ...validateDatabaseModuleContract(boundedRoot).failures,
    ];
    for (const failure of boundedFailures) {
      failures.push(`${label}: ${failure}`);
    }
  }
  const clientLocalRoot = path.join(rootDir, 'database-client-local');
  if (fs.existsSync(path.join(clientLocalRoot, 'database.manifest.json'))) {
    const label = path.relative(rootDir, clientLocalRoot).split(path.sep).join('/');
    const clientLocalFailures = [
      ...validateDatabaseModuleLayout(clientLocalRoot, CLIENT_LOCAL_ROLE).failures,
      ...validateDatabaseModuleContract(clientLocalRoot).failures,
    ];
    for (const failure of clientLocalFailures) {
      failures.push(`${label}: ${failure}`);
    }
  }
  const packageJsonPath = path.join(rootDir, 'package.json');
  if (fs.existsSync(packageJsonPath)) {
    const packageJson = parseJsonFile(packageJsonPath);
    const scripts = packageJson.scripts ?? {};
    const requiredScripts = contractResult.databaseRole === CLIENT_LOCAL_ROLE
      ? ['db:validate']
      : REQUIRED_DB_SCRIPTS;
    for (const scriptName of requiredScripts) {
      if (!scripts[scriptName]) {
        failures.push(`package.json scripts must define ${scriptName}`);
      }
    }
    if (contractResult.databaseRole === AUTHORITATIVE_ROLE) {
      for (const scriptName of AUTHORITATIVE_DB_SCRIPTS) {
        if (!scripts[scriptName]) {
          failures.push(`package.json scripts must define ${scriptName} for authoritative-server modules`);
        }
      }
    }
    for (const scriptName of [...REQUIRED_DB_SCRIPTS, ...AUTHORITATIVE_DB_SCRIPTS]) {
      const command = scripts[scriptName];
      if (typeof command === 'string' && escapesRepositoryRoot(command)) {
        failures.push(
          `package.json ${scriptName} must operate on this application root and must not delegate to another repository (section 12): ${command}`,
        );
      }
    }
  }

  return { ok: failures.length === 0, skipped: false, failures };
}

function main() {
  const { root, layout } = parseArgs(process.argv.slice(2));

  if (layout === 'module' || layout === 'client-local') {
    const requiredRole = layout === 'client-local' ? CLIENT_LOCAL_ROLE : null;
    const result = validateDatabaseModuleLayout(root, requiredRole);
    if (!result.ok) {
      process.stderr.write(
        `Database module layout failed:\n${result.failures.map((item) => `- ${item}`).join('\n')}\n`,
      );
      process.exit(1);
    }
    process.stdout.write('Database module layout passed\n');
    return;
  }

  const result = validateDatabaseFramework(root);

  if (result.skipped) {
    process.stdout.write('Database framework standard skipped (no database/ directory)\n');
    return;
  }

  if (!result.ok) {
    process.stderr.write(
      `Database framework standard failed:\n${result.failures.map((item) => `- ${item}`).join('\n')}\n`,
    );
    process.exit(1);
  }

  process.stdout.write('Database framework standard passed\n');
}

const entryUrl = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (import.meta.url === entryUrl) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
}
