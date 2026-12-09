#!/usr/bin/env node

// Application identity + settings composition gate.
//
// Authority: APP_IDENTITY_SETTINGS_COMPOSITION_SPEC.md sections 2, 3, 4 and 5.
//
//   R1 (matrix)      Every declared client root names the architecture-mandated
//                    IAM identity package and appbase settings package.
//   R2 (declared)    A `compliant` entry's platform package is actually declared
//                    by that client root (package.json / pubspec.yaml /
//                    oh-package.json5), so the block is wired, not only written.
//   R3 (gap fields)  `in-progress` needs gap + owner + targetMilestone;
//                    `platform-gap` needs gap + owner + expiry.
//   R4 (no local)    A `compliant` React root must not re-implement an identity
//                    credential form (password / verification-code inputs inside
//                    a login/register flow) outside the platform auth package.
//
// Usage:
//   node tools/check-app-platform-composition.mjs --root <application-root>
//   node tools/check-app-platform-composition.mjs --workspace <workspace-root>
//
// Exit: 0 = no findings, 1 = findings present, 2 = usage error.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { listWorkspaceRepositoryRoots } from './lib/workspace-check-runner.mjs';

export const DECLARATION_RELATIVE_PATH = path.join('specs', 'app-capabilities.spec.json');
export const CLIENT_STATUSES = Object.freeze(['compliant', 'in-progress', 'platform-gap']);

/** Architecture matrix from the standard, section 2.1 and 3.1. */
export const ARCHITECTURE_MATRIX = Object.freeze({
  pc: { identity: '@sdkwork/auth-pc-react', runtime: '@sdkwork/auth-runtime-pc-react', settings: '@sdkwork/settings-pc-react', settingsCore: '@sdkwork/settings-core', kind: 'js' },
  h5: { identity: '@sdkwork/iam-h5-auth', runtime: '@sdkwork/iam-runtime', settings: '@sdkwork/settings-mobile-react', settingsCore: '@sdkwork/settings-core', kind: 'js' },
  miniProgram: { identity: '@sdkwork/iam-mp-auth', runtime: null, settings: '@sdkwork/settings-mini-program', settingsCore: '@sdkwork/settings-core', kind: 'js' },
  flutter: { identity: 'sdkwork_iam_flutter_mobile_auth', runtime: null, settings: 'sdkwork_settings_flutter', settingsCore: null, kind: 'pubspec' },
  harmony: { identity: 'sdkwork-iam-harmony-mobile-auth', runtime: null, settings: null, settingsCore: null, kind: 'harmony' },
  uniappx: { identity: 'sdkwork-iam-uniappx-auth', runtime: null, settings: null, settingsCore: null, kind: 'pubspec' },
});

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.dart_tool', 'target', 'coverage']);
const SKIP_DIR_PATTERNS = [/^dist[-.]/, /^\.tmp/, /^node_modules/];
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.vue', '.nvue'];
// A credential form is a password field inside an identity flow. A secret input
// for provider keys, proxy passwords, or connection strings is not identity and
// must not be reported as an application-local login (source-configuration work
// owns those surfaces).
const CREDENTIAL_FORM_PATTERN = /type\s*=\s*["']password["']|<Sdkwork[A-Za-z]*Password/gu;
const IDENTITY_CONTEXT_PATTERN = /(login|sign-?in|sign-?up|register|verification|验证码|登录|注册|auth)/iu;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function walkSourceFiles(root, files = []) {
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name) || SKIP_DIR_PATTERNS.some((pattern) => pattern.test(entry.name))) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) walkSourceFiles(full, files);
    else if (SOURCE_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) files.push(full);
  }
  return files;
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readManifestDependencyNames(root) {
  const names = new Set();
  const manifest = readJson(path.join(root, 'package.json'));
  for (const group of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const name of Object.keys(manifest?.[group] ?? {})) names.add(name);
  }
  const pubspec = path.join(root, 'pubspec.yaml');
  if (fs.existsSync(pubspec)) {
    for (const match of fs.readFileSync(pubspec, 'utf8').matchAll(/^\s{2}([a-z0-9_]+):/gmu)) names.add(match[1]);
  }
  for (const harmonyManifest of ['oh-package.json5', 'oh-package.json']) {
    const candidate = path.join(root, harmonyManifest);
    if (!fs.existsSync(candidate)) continue;
    const text = fs.readFileSync(candidate, 'utf8');
    for (const match of text.matchAll(/"([^"]+)"\s*:/gu)) names.add(match[1]);
  }
  return names;
}

function validateCapabilityEntry(clientKey, entry) {
  const issues = [];
  const matrix = ARCHITECTURE_MATRIX[clientKey];
  if (!matrix) {
    return [`unknown client architecture "${clientKey}"`];
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return [`${clientKey} entry must be an object`];
  }
  if (!isNonEmptyString(entry.root)) issues.push(`${clientKey} must declare its application root`);

  for (const kind of ['identity', 'settings']) {
    const block = entry[kind];
    if (!block || typeof block !== 'object' || Array.isArray(block)) {
      issues.push(`${clientKey}.${kind} must declare a platform package and status`);
      continue;
    }
    if (!CLIENT_STATUSES.includes(block.status)) {
      issues.push(`${clientKey}.${kind}.status must be one of ${CLIENT_STATUSES.join(', ')}`);
      continue;
    }
    if (block.status === 'platform-gap' && matrix[kind]) {
      issues.push(`${clientKey}.${kind} declares platform-gap but the architecture has a platform package (${matrix[kind]})`);
    }
    if (block.status === 'compliant') {
      const expectedPackage = kind === 'identity' ? matrix.identity : matrix.settings;
      if (!expectedPackage) {
        issues.push(`${clientKey}.${kind} cannot be compliant: no platform package exists for this architecture`);
      } else if (block.package !== expectedPackage) {
        issues.push(`${clientKey}.${kind}.package must be ${expectedPackage}, received ${block.package ?? '<missing>'}`);
      }
    }
    if (block.status === 'in-progress') {
      for (const field of ['gap', 'owner', 'targetMilestone']) {
        if (!isNonEmptyString(block[field])) {
          issues.push(`${clientKey}.${kind}.${field} is required while status is in-progress`);
        }
      }
    }
    if (block.status === 'platform-gap') {
      for (const field of ['gap', 'owner', 'expiry']) {
        if (!isNonEmptyString(block[field])) {
          issues.push(`${clientKey}.${kind}.${field} is required while status is platform-gap`);
        }
      }
    }
  }
  return issues;
}

function validateClientWiring(applicationRoot, clientKey, entry) {
  const issues = [];
  const matrix = ARCHITECTURE_MATRIX[clientKey];
  if (!matrix || !isNonEmptyString(entry?.root)) return issues;
  const clientRoot = path.resolve(applicationRoot, entry.root);
  if (!fs.existsSync(clientRoot)) {
    return [`${clientKey} root does not exist: ${entry.root}`];
  }
  const dependencies = readManifestDependencyNames(clientRoot);

  for (const kind of ['identity', 'settings']) {
    const block = entry[kind];
    if (!block || block.status !== 'compliant') continue;
    const expectedPackage = kind === 'identity' ? matrix.identity : matrix.settings;
    if (!expectedPackage) continue;
    if (!dependencies.has(expectedPackage)) {
      issues.push(`${clientKey}.${kind} is compliant but ${expectedPackage} is not declared by ${entry.root}`);
    }
    const runtimePackage = kind === 'identity' ? matrix.runtime : matrix.settingsCore;
    if (runtimePackage && !dependencies.has(runtimePackage)) {
      issues.push(`${clientKey}.${kind} is compliant but its companion package ${runtimePackage} is not declared`);
    }
  }

  if (entry.identity?.status === 'compliant' && matrix.kind === 'js') {
    const offenders = [];
    for (const file of walkSourceFiles(clientRoot)) {
      const text = fs.readFileSync(file, 'utf8');
      if (!IDENTITY_CONTEXT_PATTERN.test(text)) continue;
      CREDENTIAL_FORM_PATTERN.lastIndex = 0;
      if (CREDENTIAL_FORM_PATTERN.test(text)) offenders.push(path.relative(applicationRoot, file));
    }
    if (offenders.length > 0) {
      issues.push(
        `${clientKey}.identity is compliant but the root still defines an application-local identity credential form: ${offenders.slice(0, 5).join(', ')}`,
      );
    }
  }
  return issues;
}

/**
 * Validates one application declaration.
 *
 * @param {string} applicationRoot absolute application root
 * @returns {string[]} findings (empty when compliant)
 */
export function validateApplicationCapabilities(applicationRoot) {
  const declarationPath = path.join(applicationRoot, DECLARATION_RELATIVE_PATH);
  if (!fs.existsSync(declarationPath)) {
    return [`missing ${DECLARATION_RELATIVE_PATH}`];
  }
  const declaration = readJson(declarationPath);
  if (!declaration) {
    return [`${DECLARATION_RELATIVE_PATH} is not valid JSON`];
  }
  const issues = [];
  if (declaration.kind !== 'sdkwork.app-capabilities') {
    issues.push(`kind must be "sdkwork.app-capabilities"`);
  }
  if (!isNonEmptyString(declaration.application)) {
    issues.push('application must be declared');
  }
  const clients = declaration.clients;
  if (!clients || typeof clients !== 'object' || Object.keys(clients).length === 0) {
    return [...issues, 'clients must declare at least one client root'];
  }
  for (const [clientKey, entry] of Object.entries(clients)) {
    issues.push(...validateCapabilityEntry(clientKey, entry));
    issues.push(...validateClientWiring(applicationRoot, clientKey, entry));
  }
  return issues;
}

function main(argv) {
  let root = null;
  let workspaceRoot = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--root') root = argv[index + 1];
    else if (argv[index] === '--workspace') workspaceRoot = argv[index + 1];
  }
  if (!root && !workspaceRoot) {
    console.error('usage: node tools/check-app-platform-composition.mjs --root <application-root>');
    console.error('       node tools/check-app-platform-composition.mjs --workspace <workspace-root>');
    return 2;
  }

  const applicationRoots = workspaceRoot
    ? listWorkspaceRepositoryRoots(path.resolve(workspaceRoot))
    : [path.resolve(root)];

  const findings = [];
  let checked = 0;
  for (const applicationRoot of applicationRoots) {
    const declarationPath = path.join(applicationRoot, DECLARATION_RELATIVE_PATH);
    if (!fs.existsSync(declarationPath)) continue;
    checked += 1;
    for (const issue of validateApplicationCapabilities(applicationRoot)) {
      findings.push(`${path.relative(process.cwd(), declarationPath) || declarationPath}: ${issue}`);
    }
  }

  if (findings.length > 0) {
    for (const finding of findings) console.error(`[app-platform-composition] ${finding}`);
    console.error(`[app-platform-composition] ${findings.length} finding(s) across ${checked} declaration(s)`);
    return 1;
  }
  console.log(`[app-platform-composition] ok (${checked} declaration(s))`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
