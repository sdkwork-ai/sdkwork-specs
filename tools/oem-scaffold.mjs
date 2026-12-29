#!/usr/bin/env node
/**
 * Scaffold a new white-label (OEM) brand in one command.
 *
 *   node tools/oem-scaffold.mjs --root . --key birdcoder --label BirdCoder \
 *     --primary-domain birdcoder.com --brand-en "BirdCoder" --brand-zh "鸟码" \
 *     --vendor BirdCoder
 *
 * It writes a *staged* binding (`release.enabled=false`, no deploy-application
 * anchors) to `etc/oem/<key>/oem.json`, registers the key in
 * `etc/oem/oem.catalog.json`, and then validates the whole binding set. The
 * generated binding carries both capability families a brand needs:
 *
 *   - i18n: single-line `displayName`/`vendorName` plus optional per-locale
 *     `displayNames`/`vendorNames` (en-US / zh-CN) that the client materializer
 *     turns into `VITE_SDKWORK_BRAND_NAME_<LOCALE>` for the active locale.
 *   - IAM: the independent token issuer, tenant, organization, permission scope,
 *     and ownership scope, so the brand authenticates and authorizes on its own
 *     servers with its own tenant.
 *
 * The brand is not releasable until its deploy applications are registered with
 * that brand's own developer credential and the returned anchors are written into
 * the binding. See OEM_DEPLOYMENT_SPEC.md §10.3.
 *
 * Options:
 *   --root <dir>              repository root (default: cwd)
 *   --key <kebab>             OEM key, lowercase kebab-case (required)
 *   --label <text>            catalog label and default brand name (required)
 *   --primary-domain <host>   two-label registrable base domain (required)
 *   --brand-en / --brand-zh   localized display names (en-US / zh-CN)
 *   --vendor <text>           vendor name (default: label)
 *   --vendor-en / --vendor-zh localized vendor names
 *   --tenant <decimal>        tenant id (default: 100001)
 *   --org <decimal>           organization id (default: 0)
 *   --cluster <id>            cluster id (default: <key>-cloud-production)
 *   --database-profile-ref <r> database profile ref (default: <key>_prod)
 *   --surfaces <id,id>        override surface ids (default: from client-env materialization)
 *   --print                   print the binding and catalog diff; write nothing
 *   --force                   overwrite an existing binding file
 *   --no-check                skip the post-write binding-set validation
 *
 * Exit code is non-zero on any invalid argument, existing key, or failed check.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  OEM_BINDING_KIND,
  OEM_CATALOG_KIND,
  OEM_ENVIRONMENTS,
  OEM_KEY_PATTERN,
  oemCatalogPath,
  validateOemBinding,
} from './oem-binding.mjs';

const ENVIRONMENT_SUFFIX = Object.freeze({
  development: '-dev',
  test: '-test',
  staging: '-staging',
  demo: '-demo',
  production: '',
});

const DEFAULT_SURFACES = [
  'sdkwork-enterprise-admin-pc',
  'sdkwork-enterprise-admin-h5',
  'sdkwork-enterprise-admin-mini-program',
  'sdkwork-enterprise-admin-flutter-mobile',
];

function parseArgs(argv) {
  const options = { root: process.cwd(), print: false, force: false, check: true };
  const take = (index, flag) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${flag} requires a value.`);
    }
    return value;
  };
  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--root': options.root = path.resolve(take(index, arg)); index += 1; break;
      case '--key': options.key = take(index, arg); index += 1; break;
      case '--label': options.label = take(index, arg); index += 1; break;
      case '--primary-domain': options.primaryDomain = take(index, arg); index += 1; break;
      case '--brand-en': options.brandEn = take(index, arg); index += 1; break;
      case '--brand-zh': options.brandZh = take(index, arg); index += 1; break;
      case '--vendor': options.vendor = take(index, arg); index += 1; break;
      case '--vendor-en': options.vendorEn = take(index, arg); index += 1; break;
      case '--vendor-zh': options.vendorZh = take(index, arg); index += 1; break;
      case '--tenant': options.tenant = take(index, arg); index += 1; break;
      case '--org': options.org = take(index, arg); index += 1; break;
      case '--cluster': options.cluster = take(index, arg); index += 1; break;
      case '--database-profile-ref': options.databaseProfileRef = take(index, arg); index += 1; break;
      case '--surfaces': options.surfaces = take(index, arg); index += 1; break;
      case '--print': options.print = true; break;
      case '--force': options.force = true; break;
      case '--no-check': options.check = false; break;
      case '-h':
      case '--help': options.help = true; break;
      default: throw new Error(`Unknown argument ${arg}.`);
    }
  }
  return options;
}

function usage() {
  return [
    'Usage: node tools/oem-scaffold.mjs --root <repo> --key <kebab> --label <text> --primary-domain <base>',
    '  [--brand-en <en>] [--brand-zh <zh>] [--vendor <v>] [--vendor-en <en>] [--vendor-zh <zh>]',
    '  [--tenant <id>] [--org <id>] [--cluster <id>] [--database-profile-ref <ref>]',
    '  [--surfaces <id,id>] [--print] [--force] [--no-check]',
  ].join('\n');
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function surfacePrefix(surfaceId) {
  if (/(?:^|-)pc$/u.test(surfaceId)) return 'admin';
  if (/(?:^|-)h5$/u.test(surfaceId)) return 'h5';
  if (/(?:^|-)mini-program$/u.test(surfaceId)) return 'mp';
  if (/(?:^|-)flutter(?:-mobile)?$/u.test(surfaceId)) return 'app';
  return null;
}

function resolveSurfaceIds(options) {
  if (options.surfaces) {
    return options.surfaces.split(',').map((id) => id.trim()).filter(Boolean);
  }
  const materializationPath = path.join(options.root, 'etc', 'client-env.materialization.json');
  if (existsSync(materializationPath)) {
    const declared = (readJson(materializationPath).surfaces ?? [])
      .map((surface) => String(surface?.id ?? '').trim())
      .filter(Boolean);
    if (declared.length > 0) return declared;
  }
  return [...DEFAULT_SURFACES];
}

function localizedNames(en, zh) {
  const map = {};
  if (en) map['en-US'] = en;
  if (zh) map['zh-CN'] = zh;
  return Object.keys(map).length > 0 ? map : undefined;
}

function buildBinding(options) {
  const key = options.key.trim();
  if (!OEM_KEY_PATTERN.test(key)) {
    throw new Error(`--key must be lowercase kebab-case (^[a-z][a-z0-9-]{0,63}$), got ${JSON.stringify(key)}.`);
  }
  const label = options.label?.trim();
  if (!label) throw new Error('--label is required.');
  const primaryDomain = options.primaryDomain?.trim()?.toLowerCase();
  if (!primaryDomain || primaryDomain.split('.').length !== 2) {
    throw new Error(`--primary-domain must be a two-label registrable domain such as brand.com, got ${JSON.stringify(options.primaryDomain)}.`);
  }
  const tenantId = (options.tenant ?? '100001').trim();
  const organizationId = (options.org ?? '0').trim();
  if (!/^\d+$/u.test(tenantId)) throw new Error('--tenant must be decimal.');
  if (!/^\d+$/u.test(organizationId)) throw new Error('--org must be decimal.');

  const vendor = options.vendor?.trim() || label;
  const brandEn = options.brandEn?.trim();
  const brandZh = options.brandZh?.trim();
  const displayNames = localizedNames(brandEn, brandZh);
  const vendorNames = localizedNames(options.vendorEn?.trim(), options.vendorZh?.trim());

  const environments = Object.fromEntries(OEM_ENVIRONMENTS.map((environment) => {
    const suffix = ENVIRONMENT_SUFFIX[environment];
    return [environment, {
      // The SDKWork OEM deployment colocated its API, Deploy and IAM roles on
      // the platform gateway role host; remote developer access is key-based
      // `ssh ubuntu@api[-tier].<domain>` (SDKWORK_DEPLOY_SPEC §16). Keep the
      // three origins on that same role host unless a developer explicitly
      // splits the roles after scaffolding (the binding schema allows it).
      apiBaseUrl: `https://api${suffix}.${primaryDomain}`,
      deployBaseUrl: `https://api${suffix}.${primaryDomain}`,
      iamBaseUrl: `https://api${suffix}.${primaryDomain}`,
      tenantId,
      organizationId,
      publicHosts: [primaryDomain],
    }];
  }));

  const surfaces = Object.fromEntries(resolveSurfaceIds(options).map((surfaceId) => {
    const prefix = surfacePrefix(surfaceId);
    const pattern = prefix ? `${prefix}{envSuffix}.{suffix}` : '{slug}{envSuffix}.{suffix}';
    return [surfaceId, { primaryDomain: pattern }];
  }));

  return {
    schemaVersion: 1,
    kind: OEM_BINDING_KIND,
    key,
    release: { enabled: false },
    brand: {
      displayName: brandEn || label,
      vendorName: vendor,
      ...(displayNames ? { displayNames } : {}),
      ...(vendorNames ? { vendorNames } : {}),
      primaryDomain,
      domainSuffix: primaryDomain,
      domainPattern: '{slug}.{env}.{suffix}',
    },
    cluster: {
      id: options.cluster?.trim() || `${key}-cloud-production`,
      databaseProfileRef: options.databaseProfileRef?.trim() || `${key.replace(/-/gu, '_')}_prod`,
      tokenIssuer: {
        kind: 'sdkwork-iam',
        service: 'sdkwork-iam',
        appAccessTokenPath: '/app/v3/api/iam/app_access_tokens',
      },
    },
    environments,
    surfaces,
    tokens: { permissionScope: ['iam:self'], ownershipScope: 'TENANT' },
  };
}

function buildCatalog(catalog, key, label) {
  const next = catalog ?? { schemaVersion: 1, kind: OEM_CATALOG_KIND, default: key, oems: {} };
  if (!next.oems || typeof next.oems !== 'object') {
    throw new Error('Existing oem.catalog.json has no oems object.');
  }
  if (Object.hasOwn(next.oems, key)) {
    throw new Error(`OEM key ${key} already exists in the catalog; choose a new key or edit the binding directly.`);
  }
  next.oems[key] = { label, binding: `${key}/oem.json` };
  return next;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(usage());
    process.exit(2);
  }
  if (options.help) {
    console.log(usage());
    return;
  }
  if (!options.key || !options.label || !options.primaryDomain) {
    console.error('--key, --label, and --primary-domain are required.');
    console.error(usage());
    process.exit(2);
  }

  const binding = buildBinding(options);
  const catalogFile = oemCatalogPath(options.root);
  const existingCatalog = existsSync(catalogFile) ? readJson(catalogFile) : null;
  if (existingCatalog && Object.hasOwn(existingCatalog.oems ?? {}, binding.key) && !options.force) {
    throw new Error(`etc/oem/${binding.key}/oem.json already registered; pass --force to overwrite the binding file.`);
  }
  const catalog = buildCatalog(existingCatalog, binding.key, options.label.trim());

  // Validate before writing so a scaffold never lands an invalid binding.
  validateOemBinding(binding, { key: binding.key, rootDir: options.root, bindingPath: `etc/oem/${binding.key}/oem.json` });

  const bindingFile = path.join(options.root, 'etc', 'oem', binding.key, 'oem.json');
  const bindingJson = `${JSON.stringify(binding, null, 2)}\n`;
  const catalogJson = `${JSON.stringify(catalog, null, 2)}\n`;

  if (options.print) {
    console.log(`# etc/oem/${binding.key}/oem.json`);
    process.stdout.write(bindingJson);
    console.log(`# ${path.relative(options.root, catalogFile).replaceAll('\\', '/')}`);
    process.stdout.write(catalogJson);
    return;
  }

  if (existsSync(bindingFile) && !options.force) {
    throw new Error(`Refusing to overwrite ${path.relative(options.root, bindingFile)}; pass --force.`);
  }
  mkdirSync(path.dirname(bindingFile), { recursive: true });
  writeFileSync(bindingFile, bindingJson, 'utf8');
  mkdirSync(path.dirname(catalogFile), { recursive: true });
  writeFileSync(catalogFile, catalogJson, 'utf8');
  console.log(`Scaffolded staged OEM ${binding.key} -> ${path.relative(options.root, bindingFile).replaceAll('\\', '/')}`);

  if (options.check) {
    const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-oem-binding-standard.mjs');
    const result = spawnSync(process.execPath, [tool, '--root', options.root, '--all'], {
      stdio: 'inherit',
      shell: false,
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}

main();
