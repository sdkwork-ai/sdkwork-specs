#!/usr/bin/env node

// Validates the unified asset standard per ASSET_SPEC.md.
// Usage:
//   node tools/check-asset-standard.mjs --workspace <workspace-root>
//   node tools/check-asset-standard.mjs --root <module-root> --json
//
// The checks span two repositories because the standard binds an authority
// (`sdkwork-assets`) and its consumers (`sdkwork-voice`, `sdkwork-agents`).
// A missing sibling checkout fails closed instead of reporting a green scan
// that read nothing (QUALITY_GATE_SPEC.md).

import fs from 'node:fs';
import path from 'node:path';

const ASSET_TYPES = ['media', 'voice', 'character', 'prop', 'scene'];
const SLOT_ROLES = [
  'cover',
  'face',
  'three_view_front',
  'three_view_side',
  'three_view_back',
  'costume',
  'reference',
  'scene_image',
  'sample',
  'preview',
];
const LIBRARY_URL_PATTERNS = [/blob:/u, /data:audio/u, /URL\.createObjectURL/u];

function parseArgs(argv) {
  const args = { root: null, workspace: null, json: false };
  for (let i = 2; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--root') args.root = argv[i + 1];
    else if (flag === '--workspace') args.workspace = argv[i + 1];
    else if (flag === '--json') args.json = true;
  }
  return args;
}

const args = parseArgs(process.argv);
const target = path.resolve(args.workspace ?? args.root ?? process.cwd());
const repos = {
  assets: path.join(target, 'sdkwork-assets'),
  voice: path.join(target, 'sdkwork-voice'),
  agents: path.join(target, 'sdkwork-agents'),
};

if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
  console.error(`check-asset-standard: refusing to report success: not a directory: ${target}`);
  process.exit(2);
}

const findings = [];
const checked = [];

function fail(message) {
  findings.push(message);
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function readJson(file) {
  return JSON.parse(read(file));
}

function exists(file) {
  return fs.existsSync(file);
}

/** Collects a set of quoted identifiers from a source slice. */
function quotedSet(source, pattern) {
  return new Set([...source.matchAll(pattern)].map((match) => match[1]));
}

// ---------------------------------------------------------------------------
// 1. The closed vocabularies agree between the Rust contract and OpenAPI.
// ---------------------------------------------------------------------------
function checkVocabulary() {
  const contractFile = path.join(repos.assets, 'crates/sdkwork-assets-contract/src/asset_type.rs');
  const openapiFile = path.join(repos.assets, 'apis/app-api/assets/assets-app-api.openapi.json');
  checked.push('asset-type-and-slot-role-vocabulary');
  if (!exists(contractFile) || !exists(openapiFile)) {
    fail(`missing authority file: ${contractFile} or ${openapiFile}`);
    return;
  }
  const contract = read(contractFile);
  const assetTypeArmSource = contract.slice(
    contract.indexOf('impl AssetType {'),
    contract.indexOf('impl std::fmt::Display for AssetType'),
  );
  const rustAssetTypes = quotedSet(assetTypeArmSource, /=> "([a-z_]+)"/gu);
  const slotRoleArmSource = contract.slice(
    contract.indexOf('impl AssetSlotRole {'),
    contract.indexOf('impl std::fmt::Display for AssetSlotRole'),
  );
  const rustSlotRoles = quotedSet(slotRoleArmSource, /=> "([a-z_]+)"/gu);

  const openapi = readJson(openapiFile);
  const schemas = openapi.components?.schemas ?? {};
  const openapiAssetTypes = new Set(schemas.AssetType?.enum ?? []);
  const openapiSlotRoles = new Set(schemas.AssetSlotRole?.enum ?? []);

  for (const [label, expected, rustSet, wireSet] of [
    ['asset type', ASSET_TYPES, rustAssetTypes, openapiAssetTypes],
    ['slot role', SLOT_ROLES, rustSlotRoles, openapiSlotRoles],
  ]) {
    for (const value of expected) {
      if (!rustSet.has(value)) fail(`${label} '${value}' is missing from the Rust contract vocabulary`);
      if (!wireSet.has(value)) fail(`${label} '${value}' is missing from the OpenAPI ${label} enum`);
    }
    for (const value of rustSet) {
      if (!expected.includes(value)) fail(`Rust contract publishes undeclared ${label} '${value}'`);
    }
  }
  if (schemas.AssetType?.enum?.length !== ASSET_TYPES.length) {
    fail('OpenAPI AssetType enum does not carry exactly the documented type set');
  }
  if (schemas.AssetSlotRole?.enum?.length !== SLOT_ROLES.length) {
    fail('OpenAPI AssetSlotRole enum does not carry exactly the documented slot set');
  }
}

// ---------------------------------------------------------------------------
// 2. Property keys stay the documented three, with no per-type key families.
// ---------------------------------------------------------------------------
function checkPropertyKeys() {
  checked.push('catalog-property-keys');
  const contractFile = path.join(repos.assets, 'crates/sdkwork-assets-contract/src/asset_type.rs');
  if (!exists(contractFile)) {
    fail(`missing authority file: ${contractFile}`);
    return;
  }
  const contract = read(contractFile);
  for (const key of ['global.asset.type', 'global.asset.profile', 'global.asset.slots']) {
    if (!contract.includes(`"${key}"`)) fail(`asset contract does not declare property key '${key}'`);
  }
  const crateRoot = path.join(repos.assets, 'crates');
  for (const crate of fs.readdirSync(crateRoot)) {
    const sourceDir = path.join(crateRoot, crate, 'src');
    if (!exists(sourceDir)) continue;
    for (const name of fs.readdirSync(sourceDir)) {
      if (!name.endsWith('.rs')) continue;
      const source = read(path.join(sourceDir, name));
      const perType = source.match(/global\.asset\.(?:voice|character|prop|scene)\b/gu);
      if (perType !== null) {
        fail(`${crate}/src/${name} declares a per-type property family (${perType[0]}); per-type fields belong in global.asset.profile`);
      }
    }
  }
  for (const [name, bound] of [
    ['ASSET_PROFILE_MAX_BYTES', '16 * 1024'],
    ['ASSET_SLOTS_MAX', '32'],
    ['ASSET_SLOT_LABEL_MAX_CHARS', '64'],
  ]) {
    if (!contract.includes(`pub const ${name}`)) fail(`asset contract does not declare ${name}`);
    if (!contract.includes(bound)) fail(`asset contract does not bound ${name} at ${bound}`);
  }
}

// ---------------------------------------------------------------------------
// 3. The catalog refuses bytes and declares the library wire fields.
// ---------------------------------------------------------------------------
function checkCatalogWireContract() {
  checked.push('catalog-wire-contract');
  const routesFile = path.join(repos.assets, 'crates/sdkwork-routes-assets-app-api/src/routes.rs');
  const openapiFile = path.join(repos.assets, 'apis/app-api/assets/assets-app-api.openapi.json');
  if (!exists(routesFile) || !exists(openapiFile)) {
    fail(`missing authority file: ${routesFile} or ${openapiFile}`);
    return;
  }
  const routes = read(routesFile);
  if (!routes.includes('legacy_asset_upload_route_gone')) {
    fail('assets routes no longer retire the legacy byte-upload endpoints');
  }
  const openapi = readJson(openapiFile);
  const schemas = openapi.components?.schemas ?? {};
  for (const field of ['assetType', 'profile', 'slots']) {
    if (!schemas.AssetItem?.properties?.[field]) fail(`AssetItem does not declare '${field}'`);
    if (!schemas.CreateAssetRequest?.properties?.[field]) {
      fail(`CreateAssetRequest does not declare '${field}'`);
    }
    if (!schemas.UpdateAssetRequest?.properties?.[field]) {
      fail(`UpdateAssetRequest does not declare '${field}'`);
    }
  }
  const listParams = openapi.paths?.['/app/v3/api/assets']?.get?.parameters ?? [];
  if (!listParams.some((parameter) => parameter.name === 'assetType')) {
    fail('GET /app/v3/api/assets does not accept the assetType filter');
  }
}

// ---------------------------------------------------------------------------
// 4. The speaker clone contract carries samples and consent.
// ---------------------------------------------------------------------------
function checkVoiceCloneContract() {
  checked.push('speaker-clone-contract');
  const openapiFile = path.join(
    repos.voice,
    'sdks/sdkwork-voice-app-sdk/openapi/sdkwork-voice-app-api.openapi.yaml',
  );
  if (!exists(openapiFile)) {
    fail(`missing voice contract: ${openapiFile}`);
    return;
  }
  const openapi = read(openapiFile);
  if (!openapi.includes('VoiceCloneConsent')) fail('voice contract has no VoiceCloneConsent schema');
  if (!/VoiceCloneConsent[\s\S]{0,1200}?"accepted"/u.test(openapi)) {
    fail('VoiceCloneConsent does not require an accepted flag');
  }
  if (!/"samples":\s*\{/u.test(openapi)) {
    fail('voice profile create command does not accept reference samples');
  }
  if (!/\/app\/v3\/api\/voice\/voice_profiles/u.test(openapi)) {
    fail('voice contract does not expose /app/v3/api/voice/voice_profiles');
  }
}

// ---------------------------------------------------------------------------
// 5. The consuming library surface exposes the documented tab order.
// ---------------------------------------------------------------------------
function checkLibrarySurface() {
  checked.push('asset-library-surface');
  const packageRoot = path.join(
    repos.agents,
    'apps/sdkwork-agents-pc/packages/sdkwork-agents-pc-assets/src',
  );
  if (!exists(packageRoot)) {
    fail(`missing asset library package: ${packageRoot}`);
    return;
  }
  const headerFile = path.join(packageRoot, 'components/AssetsHeader.tsx');
  if (!exists(headerFile)) {
    fail('asset library header is missing');
    return;
  }
  const header = read(headerFile);
  // The tab order may live in the header or in a shared tab descriptor module;
  // accept either owner as long as one file declares the whole documented order.
  const order = ['生成历史', '我的发音人', '我的角色', '道具', '场景'];
  const tabModuleFile = path.join(packageRoot, 'types.ts');
  const tabModule = exists(tabModuleFile) ? read(tabModuleFile) : '';
  const declaringSource = order.every((label) => header.includes(label))
    ? header
    : order.every((label) => tabModule.includes(label)) ? tabModule : null;
  if (declaringSource === null) {
    fail('no asset library source declares the full documented tab order');
  } else {
    let cursor = -1;
    for (const label of order) {
      const index = declaringSource.indexOf(label);
      if (index < cursor) fail(`asset library tab '${label}' is out of the documented order`);
      else cursor = index;
    }
  }
  for (const file of listSourceFiles(packageRoot)) {
    const source = read(file);
    for (const pattern of LIBRARY_URL_PATTERNS) {
      if (pattern.test(source)) {
        fail(`asset library source ${path.relative(packageRoot, file)} creates a non-Drive media URL (${pattern})`);
      }
    }
  }
}

function listSourceFiles(root) {
  const files = [];
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (/\.(?:ts|tsx)$/u.test(entry.name)) files.push(full);
    }
  }
  return files;
}

for (const [label, repo] of Object.entries(repos)) {
  if (!exists(repo)) {
    console.error(
      `check-asset-standard: refusing to report success: missing sibling checkout '${label}' at ${repo}`,
    );
    process.exit(2);
  }
}

checkVocabulary();
checkPropertyKeys();
checkCatalogWireContract();
checkVoiceCloneContract();
checkLibrarySurface();

const payload = {
  spec: 'ASSET_SPEC.md',
  scope: target,
  checked,
  findings,
  ok: findings.length === 0,
};

if (args.json) {
  console.log(JSON.stringify(payload, null, 2));
} else if (findings.length === 0) {
  console.log(
    `check-asset-standard: OK (${checked.length} checks: ${checked.join(', ')})`,
  );
} else {
  console.error(`check-asset-standard: ${findings.length} finding(s)`);
  for (const finding of findings) console.error(`  - ${finding}`);
}

process.exit(findings.length === 0 ? 0 : 1);
