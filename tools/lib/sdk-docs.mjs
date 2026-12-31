/**
 * SDK documentation model, deterministic doc generator, and freshness validator.
 * Governed by SDK_DOCUMENTATION_SPEC.md.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';

export const SDK_DOCS_TEMPLATE_VERSION = '1';
export const DOCS_BLOCK_START = '<!-- sdkwork:sdk-docs:start -->';
export const DOCS_BLOCK_END = '<!-- sdkwork:sdk-docs:end -->';
export const OSS_BLOCK_START = '<!-- sdkwork:open-source:start -->';
export const OSS_BLOCK_END = '<!-- sdkwork:open-source:end -->';
export const CAPABILITIES_KIND = 'sdkwork.sdk.capabilities';
export const DEFAULT_LICENSE_ID = 'AGPL-3.0-or-later';

export const SUPPORTED_LANGUAGES = [
  'typescript',
  'python',
  'go',
  'java',
  'kotlin',
  'rust',
  'csharp',
  'swift',
  'dart',
  'flutter',
  'php',
  'ruby',
];

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

const LANGUAGE_META = {
  typescript: { label: 'TypeScript', install: (p) => `npm install ${p}` },
  python: { label: 'Python', install: (p) => `pip install ${p}` },
  go: { label: 'Go', install: (p) => `go get ${p}` },
  java: {
    label: 'Java',
    install: (p) => {
      if (!String(p).includes(':')) return `# add ${p} with Maven/Gradle (coordinates in generated README)`;
      const [groupId, artifactId] = String(p).split(':');
      return `mvn dependency:get -Dartifact=${groupId}:${artifactId}:LATEST`;
    },
  },
  kotlin: {
    label: 'Kotlin',
    install: (p) => {
      if (!String(p).includes(':')) return `// add ${p} with Gradle (coordinates in generated README)`;
      const [groupId, artifactId] = String(p).split(':');
      return `implementation("${groupId}:${artifactId}:LATEST")`;
    },
  },
  rust: { label: 'Rust', install: (p) => `cargo add ${p}` },
  csharp: { label: 'C#', install: (p) => `dotnet add package ${p}` },
  swift: { label: 'Swift', install: (p) => `# Add package dependency: ${p}` },
  dart: { label: 'Dart', install: (p) => `dart pub add ${p}` },
  flutter: { label: 'Flutter', install: (p) => `flutter pub add ${p}` },
  php: { label: 'PHP', install: (p) => `composer require ${p}` },
  ruby: { label: 'Ruby', install: (p) => `gem install ${p}` },
};

const GENERATED_MANIFEST_FILES = [
  'package.json',
  'pyproject.toml',
  'go.mod',
  'pom.xml',
  'build.gradle.kts',
  'Cargo.toml',
  'composer.json',
  'Package.swift',
  'pubspec.yaml',
  'doc.go',
];

const OSS_MARKER = '<!-- sdkwork-open-source-doc: v1 -->';
const GENERATED_DOC_MARKER = `<!-- sdkwork-docs:hash=`;

const LICENSE_FALLBACK = [
  'SPDX-License-Identifier: AGPL-3.0-or-later',
  '',
  'Copyright (C) 2026 SDKWork',
  '',
  'This program is free software: you can redistribute it and/or modify',
  'it under the terms of the GNU Affero General Public License as published',
  'by the Free Software Foundation, either version 3 of the License, or',
  '(at your option) any later version.',
  '',
  'This program is distributed in the hope that it will be useful,',
  'but WITHOUT ANY WARRANTY; without even the implied warranty of',
  'MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the',
  'GNU Affero General Public License for more details.',
  '',
  'You should have received a copy of the GNU Affero General Public License',
  'along with this program.  If not, see <https://www.gnu.org/licenses/>.',
  '',
  'Commercial use of this software requires a separate written commercial',
  'license from SDKWork. When a COMMERCIAL-LICENSE.md file is present in',
  'this repository, that file governs the commercial licensing terms.',
  '',
].join('\n');

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

function canonicalStringify(value) {
  return JSON.stringify(canonicalize(value));
}

function readTextIfFile(filePath) {
  try {
    if (!fs.statSync(filePath).isFile()) return null;
    return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, '');
  } catch {
    return null;
  }
}

function readJsonIfFile(filePath) {
  const text = readTextIfFile(filePath);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function existsFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function existsDir(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function escapeCell(value) {
  const text = String(value ?? '')
    .replace(/\r?\n/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/\|/gu, '\\|')
    .trim();
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

function codeCell(value) {
  const text = String(value ?? '').replace(/`/gu, "'").trim();
  return text ? `\`${escapeCell(text)}\`` : '-';
}

function humanizeSdkFamily(sdkFamily) {
  const stem = sdkFamily.replace(/^sdkwork-/u, '');
  return stem
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function deriveSkillName(sdkFamily) {
  const stem = sdkFamily.replace(/^sdkwork-/u, '');
  return `${stem}-integration`;
}

function normalizeSchemeName(name) {
  const lower = String(name).toLowerCase().replace(/[^a-z0-9]/gu, '');
  if (lower === 'accesstoken') return 'Access-Token';
  if (lower === 'authtoken' || lower === 'bearer' || lower === 'bearerauth') return 'Authorization:Bearer';
  if (lower === 'apikey' || lower === 'xapikey') return 'X-API-Key';
  if (lower === 'oauth' || lower === 'oauth2') return 'OAuthBearer';
  return String(name);
}

function resolveOperationAuth(operation, globalSecurity) {
  const mode = operation && operation['x-sdkwork-auth-mode'];
  if (typeof mode === 'string' && mode.trim() !== '') return mode.trim();
  const security = operation && Object.prototype.hasOwnProperty.call(operation, 'security')
    ? operation.security
    : globalSecurity;
  if (security === undefined) return 'unspecified';
  if (!Array.isArray(security) || security.length === 0) return 'anonymous';
  const schemes = new Set();
  for (const requirement of security) {
    if (!requirement || typeof requirement !== 'object') continue;
    for (const schemeName of Object.keys(requirement)) schemes.add(normalizeSchemeName(schemeName));
  }
  if (schemes.size === 0) return 'anonymous';
  if (schemes.has('Access-Token') && schemes.has('Authorization:Bearer')) return 'dual-token';
  if (schemes.has('Access-Token')) return 'access-token';
  if (schemes.has('Authorization:Bearer') && schemes.has('OAuthBearer')) return 'oauth-bearer';
  if (schemes.has('Authorization:Bearer')) return 'bearer-token';
  if (schemes.has('X-API-Key')) return 'api-key';
  return [...schemes].sort().join('+');
}

function extractOperations(spec) {
  const operations = [];
  if (!spec || typeof spec !== 'object' || !spec.paths || typeof spec.paths !== 'object') return operations;
  const globalSecurity = spec.security;
  for (const [pathKey, pathItem] of Object.entries(spec.paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation || typeof operation !== 'object') continue;
      const operationId = typeof operation.operationId === 'string' && operation.operationId.trim() !== ''
        ? operation.operationId.trim()
        : `${method}:${pathKey}`;
      const segments = operationId.split('.').filter(Boolean);
      const declaredTag = Array.isArray(operation.tags) && operation.tags[0] ? String(operation.tags[0]).trim() : '';
      const tag = declaredTag || segments[0] || 'default';
      const callPath = segments[0] === tag ? operationId : `${tag}.${operationId}`;
      const callSegments = callPath.split('.').filter(Boolean);
      const action = callSegments.length >= 2 ? callSegments[callSegments.length - 1] : (callSegments[0] || method);
      const resourceKey = callSegments.length >= 2 ? callSegments.slice(0, -1).join('.') : tag;
      const summarySource = operation.summary || operation.description || '';
      const summary = String(summarySource).split(/\r?\n/u)[0];
      operations.push({
        operationId,
        callPath,
        tag,
        resourceKey,
        action,
        httpMethod: method.toUpperCase(),
        path: pathKey,
        auth: resolveOperationAuth(operation, globalSecurity),
        summary,
      });
    }
  }
  return operations;
}

function resolveOpenApiCandidate(familyRoot, repoRoot, candidate) {
  if (!candidate || typeof candidate !== 'string') return null;
  const normalized = candidate.replace(/\\/gu, '/');
  const attempts = [
    path.join(familyRoot, normalized),
    path.join(repoRoot, normalized),
  ];
  for (const attempt of attempts) {
    if (!existsFile(attempt)) continue;
    const ext = path.extname(attempt).toLowerCase();
    if (!['.json', '.yaml', '.yml'].includes(ext)) continue;
    return attempt;
  }
  return null;
}

function resolveOpenApiContract(familyRoot, repoRoot, manifest, protocol) {
  if (protocol === 'rpc') return null;
  const candidates = [];
  if (manifest.authoritySpec) candidates.push(manifest.authoritySpec);
  if (manifest.generationInputSpec) candidates.push(manifest.generationInputSpec);
  if (manifest.derivedSpecs && typeof manifest.derivedSpecs === 'object') {
    for (const key of Object.keys(manifest.derivedSpecs).sort()) {
      if (typeof manifest.derivedSpecs[key] === 'string') candidates.push(manifest.derivedSpecs[key]);
    }
  }
  const openapiDir = path.join(familyRoot, 'openapi');
  if (existsDir(openapiDir)) {
    const files = fs.readdirSync(openapiDir).sort();
    for (const prefix of ['.openapi.', '.sdkgen.']) {
      for (const file of files) {
        if (!file.includes(prefix)) continue;
        if (!/\.(json|ya?ml)$/iu.test(file)) continue;
        candidates.push(`openapi/${file}`);
      }
    }
  }
  const seen = new Set();
  for (const candidate of candidates) {
    const resolved = resolveOpenApiCandidate(familyRoot, repoRoot, candidate);
    if (!resolved) continue;
    const key = path.resolve(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    return resolved;
  }
  return null;
}

function loadOpenApiDocument(filePath) {
  const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, '');
  if (filePath.toLowerCase().endsWith('.json')) return JSON.parse(text);
  return yaml.load(text);
}

function inferSurface(manifest, sdkFamily, componentSpec, apiPrefix) {
  const explicit = componentSpec?.component?.surface
    || componentSpec?.sdk?.sdkSurface
    || manifest.surface
    || (manifest.discoverySurface && manifest.discoverySurface.sdkTarget)
    || '';
  const normalizedPrefix = String(apiPrefix || '').toLowerCase();
  const haystack = `${explicit} ${sdkFamily} ${normalizedPrefix}`.toLowerCase();
  if (sdkFamily.endsWith('-rpc-sdk') || manifest.protocol === 'rpc') return 'rpc';
  if (sdkFamily.endsWith('-backend-sdk') || haystack.includes('backend')) return 'backend-api';
  if (sdkFamily.endsWith('-internal-sdk') || haystack.includes('internal')) return 'internal-api';
  if (sdkFamily.endsWith('-app-sdk') || haystack.includes('app')) return 'app-api';
  if (normalizedPrefix.startsWith('/app/')) return 'app-api';
  if (normalizedPrefix.startsWith('/backend/')) return 'backend-api';
  if (normalizedPrefix.startsWith('/internal/')) return 'internal-api';
  return 'open-api';
}

function inferProtocol(manifest, familyRoot, sdkFamily, languages) {
  if (manifest.protocol === 'rpc') return 'rpc';
  if (manifest.protocol && typeof manifest.protocol === 'string') return manifest.protocol;
  if (sdkFamily.endsWith('-rpc-sdk')) return 'rpc';
  if (existsDir(path.join(familyRoot, 'rpc'))) return 'rpc';
  for (const entry of languages) {
    if (String(entry.generatedOutput || '').includes('/generated/proto')) return 'rpc';
  }
  if (languages.some((entry) => String(entry.generatedOutput || '').includes('generated/server-openapi'))) {
    return 'http-openapi';
  }
  return 'http-openapi';
}

function inferredLanguagePackageName(language, sdkFamily) {
  const token = sdkFamily.replace(/^sdkwork-/u, '');
  if (language === 'typescript') return `@sdkwork/${token}`;
  if (language === 'dart' || language === 'flutter') return sdkFamily.replace(/-/gu, '_');
  if (language === 'java' || language === 'kotlin') return `com.sdkwork:${sdkFamily}`;
  if (language === 'go') return `github.com/sdkwork/${sdkFamily}`;
  if (language === 'csharp') return sdkFamily.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('.');
  return sdkFamily;
}

function looksLikeTransportPackageName(name, manifestTransportName) {
  const value = String(name || '').trim();
  if (!value) return true;
  if (manifestTransportName && value === manifestTransportName) return true;
  return /(?:^|[-_/])generated(?:[-_]|$)/u.test(value) && !value.startsWith('@sdkwork/');
}

function detectLicenseIdentifier(repoRoot) {
  const text = readTextIfFile(path.join(repoRoot, 'LICENSE'));
  if (text === null) return null;
  const head = text.slice(0, 4096);
  const spdx = head.match(/SPDX-License-Identifier:\s*([A-Za-z0-9.+-]+)/u);
  if (spdx) return spdx[1];
  if (/MIT License/iu.test(head)) return 'MIT';
  if (/Apache License/iu.test(head)) return 'Apache-2.0';
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/iu.test(head)) return 'AGPL-3.0-or-later';
  if (/GNU GENERAL PUBLIC LICENSE/iu.test(head)) return 'GPL-3.0-or-later';
  if (/BSD 3-Clause/iu.test(head)) return 'BSD-3-Clause';
  return 'see LICENSE';
}

function extractQuickStart(readmeText) {
  if (!readmeText) return '';
  const lines = readmeText.split(/\r?\n/u);
  const startIndex = lines.findIndex((line) => /^##\s+Quick Start\s*$/u.test(line.trim()));
  if (startIndex === -1) return '';
  const collected = [];
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^##\s+/u.test(line.trim())) break;
    collected.push(line);
    if (collected.length >= 45) break;
  }
  const text = collected.join('\n').trim();
  return text.length > 3500 ? `${text.slice(0, 3500)}\n...` : text;
}

function resolveLanguages(familyRoot, manifest, sdkFamily) {
  const entries = new Map();
  const upsert = (raw, source) => {
    if (!raw || typeof raw !== 'object') return;
    const language = typeof raw.language === 'string' ? raw.language.trim().toLowerCase() : '';
    if (!language || !SUPPORTED_LANGUAGES.includes(language)) return;
    const workspace = typeof raw.workspace === 'string' && raw.workspace.trim() !== ''
      ? raw.workspace.trim()
      : `${sdkFamily}-${language}`;
    const key = `${language}:${workspace}`;
    const existing = entries.get(key) || {};
    entries.set(key, { ...existing, ...raw, language, workspace, source: source || existing.source || 'manifest' });
  };

  for (const entry of Array.isArray(manifest.languages) ? manifest.languages : []) {
    if (typeof entry === 'string') upsert({ language: entry, workspace: `${sdkFamily}-${entry}` }, 'manifest.languages');
    else upsert(entry, 'manifest.languages');
  }
  if (manifest.generatedPackages && typeof manifest.generatedPackages === 'object') {
    for (const [languageKey, raw] of Object.entries(manifest.generatedPackages)) {
      if (!raw || typeof raw !== 'object') continue;
      upsert({ language: languageKey, ...raw }, 'manifest.generatedPackages');
    }
  }

  const manifestsSdkFamily = manifest.sdkFamily || manifest.sdkName || manifest.workspace || sdkFamily;
  if (manifestsSdkFamily !== sdkFamily) {
    // Legacy manifests occasionally carry a different workspace stem; keep both directory probes.
  }

  for (const entry of fs.readdirSync(familyRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dirName = entry.name;
    for (const language of SUPPORTED_LANGUAGES) {
      if (dirName !== `${sdkFamily}-${language}`) continue;
      if (![...entries.values()].some((item) => item.language === language && item.workspace === dirName)) {
        upsert({ language, workspace: dirName }, 'directory');
      }
    }
  }

  const resolved = [];
  for (const raw of entries.values()) {
    const { language, workspace } = raw;
    const generatedOutput = String(
      raw.generatedPath
      || raw.packagePath
      || raw.generatedOutput
      || `${workspace}/generated/server-openapi`,
    ).replace(/\\/gu, '/');
    const generatedDirAbs = path.join(familyRoot, generatedOutput);
    const workspaceAbs = path.join(familyRoot, workspace);
    const workspaceDirExists = existsDir(workspaceAbs);
    const looksLikeManifest = (dirAbs) => {
      for (const probe of [dirAbs, path.join(dirAbs, 'src'), path.join(dirAbs, 'lib')]) {
        if (!existsDir(probe)) continue;
        if (GENERATED_MANIFEST_FILES.some((file) => existsFile(path.join(probe, file)))) return true;
        try {
          if (fs.readdirSync(probe).some((file) => file.endsWith('.csproj') || file.endsWith('.gemspec') || file.endsWith('.podspec'))) return true;
        } catch {
          // ignore unreadable directories
        }
      }
      return false;
    };
    let generatedManifestPresent = looksLikeManifest(generatedDirAbs);
    if (!generatedManifestPresent && typeof raw.manifestPath === 'string' && raw.manifestPath.trim() !== '') {
      const declaredManifest = path.join(familyRoot, raw.manifestPath.replace(/\\/gu, '/'));
      if (existsFile(declaredManifest)) generatedManifestPresent = true;
    }
    const workspaceManifestPresent = workspaceDirExists && (looksLikeManifest(workspaceAbs) || (typeof raw.publicPackage === 'string' && raw.publicPackage.trim() !== ''));
    const generatedReadmeAbs = path.join(generatedDirAbs, 'README.md');
    const generatedReadmePresent = existsFile(generatedReadmeAbs);
    const quickStart = generatedReadmePresent ? extractQuickStart(readTextIfFile(generatedReadmeAbs) || '') : '';
    const manifestTransportName = typeof manifest.transportPackageName === 'string' ? manifest.transportPackageName.trim() : '';

    let packageName = typeof raw.consumerPackageName === 'string' && raw.consumerPackageName.trim() !== ''
      ? raw.consumerPackageName.trim()
      : '';
    if (!packageName && typeof raw.publicPackage === 'string' && raw.publicPackage.trim() !== '') {
      packageName = raw.publicPackage.trim();
    }
    if (!packageName && language === 'typescript' && typeof manifest.packageName === 'string' && manifest.packageName.startsWith('@sdkwork/')) {
      packageName = manifest.packageName;
    }
    if (!packageName) {
      for (const candidate of [raw.name, raw.packageName]) {
        if (typeof candidate === 'string' && candidate.trim() !== '' && !looksLikeTransportPackageName(candidate, manifestTransportName)) {
          packageName = candidate.trim();
          break;
        }
      }
    }
    if (!packageName) packageName = inferredLanguagePackageName(language, sdkFamily);

    const transportPackageName = typeof raw.transportPackageName === 'string' && raw.transportPackageName.trim() !== ''
      ? raw.transportPackageName.trim()
      : manifestTransportName || `${sdkFamily}-generated-${language}`;

    const meta = LANGUAGE_META[language] || { label: language, install: (p) => p };
    const status = (generatedManifestPresent || workspaceManifestPresent)
      ? 'materialized'
      : (workspaceDirExists ? 'workspace-only' : 'declared');

    resolved.push({
      language,
      label: meta.label,
      workspace,
      workspaceDirExists,
      generatedOutput,
      generatedDirExists: existsDir(generatedDirAbs),
      generatedManifestPresent,
      generatedReadmePath: generatedReadmePresent ? `${generatedOutput}/README.md` : null,
      generatedReadmePresent,
      quickStart,
      packageName,
      transportPackageName,
      install: meta.install(packageName),
      version: raw.version || null,
      status,
      rawLanguageEntryValid: true,
    });
  }

  const order = new Map(SUPPORTED_LANGUAGES.map((language, index) => [language, index]));
  resolved.sort((a, b) => (order.get(a.language) ?? 99) - (order.get(b.language) ?? 99) || a.workspace.localeCompare(b.workspace));
  return resolved;
}

function buildFamilyModel(repoRoot, repoName, familyDirName, workspaceRoot) {
  const familyRoot = path.join(repoRoot, 'sdks', familyDirName);
  const manifestPath = path.join(familyRoot, 'sdk-manifest.json');
  const manifest = readJsonIfFile(manifestPath);
  if (!manifest) return null;
  const componentSpec = readJsonIfFile(path.join(familyRoot, 'specs', 'component.spec.json')) || {};
  const sdkFamily = manifest.sdkFamily || manifest.sdkName || manifest.workspace || familyDirName;
  const apiAuthority = manifest.apiAuthority || componentSpec?.sdk?.authority || '';
  const apiPrefix = manifest.discoverySurface?.apiPrefix || manifest.apiPrefix || componentSpec?.sdk?.apiPrefix || '';
  const languages = resolveLanguages(familyRoot, manifest, sdkFamily);
  const protocol = inferProtocol(manifest, familyRoot, sdkFamily, languages);
  const surface = inferSurface(manifest, sdkFamily, componentSpec, apiPrefix);
  const title = manifest.title || componentSpec?.component?.displayName || humanizeSdkFamily(sdkFamily);
  const description = manifest.description || componentSpec?.component?.description || '';
  const license = detectLicenseIdentifier(repoRoot) || DEFAULT_LICENSE_ID;
  const sdkOwner = manifest.sdkOwner || componentSpec?.component?.managedBy || repoName;

  let operationWarnings = [];
  const operations = [];
  if (protocol !== 'rpc') {
    const openapiPath = resolveOpenApiContract(familyRoot, repoRoot, manifest, protocol);
    if (openapiPath) {
      try {
        const doc = loadOpenApiDocument(openapiPath);
        operations.push(...extractOperations(doc));
      } catch (error) {
        operationWarnings.push(`failed to parse OpenAPI document ${toPosix(path.relative(familyRoot, openapiPath))}: ${error.message}`);
      }
    }
  }

  const authModes = [...new Set(operations.map((operation) => operation.auth))].sort();
  const dependencies = (Array.isArray(manifest.sdkDependencies) ? manifest.sdkDependencies : []).map((dep) => ({
    workspace: dep.workspace || '',
    role: dep.role || '',
    required: dep.required !== false,
    apiAuthority: dep.apiAuthority || dep.authoritySpec || '',
    apiPrefix: dep.apiPrefix ?? null,
    packageByLanguage: dep.packageByLanguage && typeof dep.packageByLanguage === 'object' ? dep.packageByLanguage : {},
  }));

  const skillName = deriveSkillName(sdkFamily);
  const generateCommand = existsFile(path.join(familyRoot, 'bin', 'generate-sdk.mjs'))
    ? `node sdks/${sdkFamily}/bin/generate-sdk.mjs`
    : null;

  const specsRelative = toPosix(path.relative(familyRoot, path.join(workspaceRoot, 'sdkwork-specs', 'SDK_DOCUMENTATION_SPEC.md')));
  const docsCheckCommandFromRepo = 'node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .';
  const docsSyncCommandFromRepo = 'node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .';

  const primaryClient = componentSpec?.contracts?.sdkClients?.[0]
    || manifest.languages?.find?.((entry) => entry?.consumerSurface?.primaryClient)?.consumerSurface?.primaryClient
    || null;

  const model = {
    repoRoot,
    repoName,
    workspaceRoot,
    familyDirName,
    familyRoot,
    sdkFamily,
    manifest,
    componentSpec,
    title,
    description,
    sdkOwner,
    apiAuthority,
    apiPrefix: apiPrefix || '',
    surface,
    protocol,
    authModes,
    languages,
    operations,
    dependencies,
    license,
    skillName,
    skillPathInRepo: `sdks/${sdkFamily}/skills/${skillName}/SKILL.md`,
    generateCommand,
    primaryClient,
    verificationCommands: Array.isArray(componentSpec?.verification?.commands)
      ? componentSpec.verification.commands.filter((command) => typeof command === 'string')
      : [],
    specsRelative,
    docsCheckCommandFromRepo,
    docsSyncCommandFromRepo,
    warnings: operationWarnings,
  };
  model.fingerprint = computeFamilyFingerprint(model);
  return model;
}

function computeFamilyFingerprint(model) {
  const payload = {
    templateVersion: SDK_DOCS_TEMPLATE_VERSION,
    sdkFamily: model.sdkFamily,
    sdkName: model.manifest.sdkName || model.sdkFamily,
    title: model.title,
    sdkOwner: model.sdkOwner,
    apiAuthority: model.apiAuthority,
    apiPrefix: model.apiPrefix,
    surface: model.surface,
    protocol: model.protocol,
    authModes: model.authModes,
    operations: model.operations.map((operation) => [
      operation.operationId,
      operation.callPath,
      operation.httpMethod,
      operation.path,
      operation.auth,
      operation.summary,
    ]),
    languages: model.languages.map((entry) => [
      entry.language,
      entry.workspace,
      entry.packageName,
      entry.transportPackageName,
      entry.generatedOutput,
      entry.status,
      entry.generatedReadmePath,
      entry.quickStart ? sha256(entry.quickStart) : null,
    ]),
    dependencies: model.dependencies,
    sdkClients: model.componentSpec?.contracts?.sdkClients || [],
    verificationCommands: model.verificationCommands,
    license: model.license,
    skillName: model.skillName,
    generateCommand: model.generateCommand,
  };
  return sha256(canonicalStringify(payload));
}

function docsMarkerLine(fingerprint) {
  return `<!-- sdkwork-docs:hash=${fingerprint} template=${SDK_DOCS_TEMPLATE_VERSION} -->`;
}

function formatAuthSummary(authModes) {
  if (authModes.length === 0) return 'not declared in OpenAPI contract (see generated package README)';
  return authModes.join(', ');
}

function renderLanguageTable(languages) {
  if (languages.length === 0) return 'No language package is declared in `sdk-manifest.json`.';
  const rows = [
    '| Language | Package | Install | Workspace | Status |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const entry of languages) {
    rows.push(`| ${entry.label} | ${codeCell(entry.packageName)} | ${codeCell(entry.install)} | ${codeCell(entry.workspace)} | ${entry.status} |`);
  }
  return rows.join('\n');
}

function renderDependencyTable(dependencies) {
  if (dependencies.length === 0) return 'No dependency SDKs declared (`sdkDependencies: []`).';
  const rows = [
    '| Dependency workspace | Role | API authority | API prefix | Packages |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const dep of dependencies) {
    const packages = Object.entries(dep.packageByLanguage || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([language, pkg]) => `${language}: ${pkg}`)
      .join('; ');
    rows.push(`| ${codeCell(dep.workspace)} | ${escapeCell(dep.role || '-')} | ${codeCell(dep.apiAuthority || '-')} | ${codeCell(dep.apiPrefix ?? 'null')} | ${escapeCell(packages || '-')} |`);
  }
  return rows.join('\n');
}

function renderOperationTable(operations) {
  if (operations.length === 0) {
    return 'No HTTP operations are declared in this family\'s OpenAPI contract (RPC or manual-provider SDK). See the generated language READMEs and dependency SDKs for the callable surface.';
  }
  const rows = [
    '| Resource | Action | HTTP | Auth | Call path | Summary |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const operation of operations) {
    rows.push(`| ${codeCell(operation.resourceKey)} | ${codeCell(operation.action)} | ${codeCell(`${operation.httpMethod} ${operation.path}`)} | ${escapeCell(operation.auth)} | ${codeCell(operation.callPath)} | ${escapeCell(operation.summary || '-')} |`);
  }
  return rows.join('\n');
}

function renderRegenerateCommands(model) {
  const lines = [];
  if (model.generateCommand) lines.push(`node sdks/${model.sdkFamily}/bin/generate-sdk.mjs`);
  lines.push('node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .');
  lines.push('node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .');
  const cmds = [...new Set(lines)];
  return [
    'Run from the repository root:',
    '',
    '```bash',
    ...cmds,
    '```',
  ].join('\n');
}

export function renderFamilyBlock(model) {
  const entrypoints = [
    '- [AGENTS.md](AGENTS.md) — agent integration guide',
    '- [sdk-capabilities.json](sdk-capabilities.json) — machine-readable capability index',
    `- [${model.skillName}/SKILL.md](skills/${model.skillName}/SKILL.md) — integration skill (declared in [skills/README.md](skills/README.md))`,
  ];
  const generatedReadmes = model.languages.filter((entry) => entry.generatedReadmePath);
  if (generatedReadmes.length > 0) {
    entrypoints.push(
      `- Generated language READMEs: ${generatedReadmes.map((entry) => `\`${entry.generatedReadmePath}\``).join(', ')}`,
    );
  }
  const lines = [
    DOCS_BLOCK_START,
    docsMarkerLine(model.fingerprint),
    '## SDK Capability Reference (Generated)',
    '',
    '> Generated from `sdk-manifest.json`, `specs/component.spec.json`, and the family OpenAPI contract by `sdkwork-specs/tools/sync-sdk-docs.mjs`. Do not edit this block by hand; run the sync command after regenerating the SDK.',
    '',
    '### Contract',
    '',
    '| Fact | Value |',
    '| --- | --- |',
    `| Title | ${escapeCell(model.title)} |`,
    `| SDK family | ${codeCell(model.sdkFamily)} |`,
    `| SDK owner | ${codeCell(model.sdkOwner)} |`,
    `| API authority | ${codeCell(model.apiAuthority || '-')} |`,
    `| Surface | ${codeCell(model.surface)} |`,
    `| API prefix | ${codeCell(model.apiPrefix || '-')} |`,
    `| Protocol | ${codeCell(model.protocol)} |`,
    `| Auth | ${escapeCell(formatAuthSummary(model.authModes))} |`,
    `| Primary client | ${codeCell(model.primaryClient || 'see generated README')} |`,
    `| License | ${codeCell(model.license)} |`,
    '',
    '### Resource Operations',
    '',
    renderOperationTable(model.operations),
    '',
    '### Language Packages',
    '',
    renderLanguageTable(model.languages),
    '',
    '### Dependency SDKs',
    '',
    renderDependencyTable(model.dependencies),
    '',
    '### Agent And Machine Entrypoints',
    '',
    ...entrypoints,
    '',
    '### Regenerate And Verify',
    '',
    renderRegenerateCommands(model),
    '',
    '### License',
    '',
    `\`${model.license}\` — see repository [LICENSE](../../LICENSE).`,
    DOCS_BLOCK_END,
  ];
  return lines.join('\n');
}

export function renderFamilyReadmeNew(model) {
  const purpose = model.description
    ? model.description.trim()
    : `Client SDK family for \`${model.sdkFamily}\` (\`${model.apiAuthority || 'no HTTP authority'}\`).`;
  return [
    `# ${model.title}`,
    '',
    purpose,
    '',
    'This README is the human and LLM entrypoint for the SDK family. Authored notes belong outside the managed block; the block is regenerated by the SDK documentation sync tool.',
    '',
    renderFamilyBlock(model),
    '',
  ].join('\n');
}

export function renderFamilyAgents(model) {
  const resourceGroups = new Map();
  for (const operation of model.operations) {
    if (!resourceGroups.has(operation.resourceKey)) resourceGroups.set(operation.resourceKey, new Set());
    resourceGroups.get(operation.resourceKey).add(operation.callPath);
  }
  const capabilityRows = [
    '| Resource | Operations (generated call path) |',
    '| --- | --- |',
  ];
  for (const [resourceKey, operationIds] of [...resourceGroups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    capabilityRows.push(`| ${codeCell(resourceKey)} | ${[...operationIds].sort().map((id) => codeCell(id)).join(', ')} |`);
  }
  const firstOperation = model.operations[0];
  const callShape = firstOperation ? `client.${firstOperation.callPath}(...)` : 'client.<resource>.<action>(...)';

  const authRules = [];
  const hasDualToken = model.authModes.some((mode) => /dual-token|access-token|bearer-token|Access-Token|Authorization/iu.test(mode));
  if (hasDualToken) {
    authRules.push('- App/backend SDKs use the shared global `TokenManager` (or the generated `setTokenManager`/`tokenManager` hook). Construct one manager per authenticated session and pass the same instance to every SDK client.');
    authRules.push('- Send `Authorization: Bearer <auth_token>` and `Access-Token: <access_token>` only through the SDK transport; never set them manually per call.');
  }
  if (model.authModes.some((mode) => /api-key|oauth|open-api|flexible/iu.test(mode))) {
    authRules.push('- Open-api SDKs use the credential provider matching the declared auth mode (`api-key`, `oauth`, `open-api-flexible`, or `api-key-or-dual-token`); do not reuse the app login token manager unless a dual-token branch is declared.');
    authRules.push('- `api-key-or-dual-token` modes are mutually exclusive client state; never mix API key and token credentials.');
  }
  if (model.authModes.includes('anonymous')) {
    authRules.push('- Anonymous operations suppress all stored credentials and context headers; do not attach credentials to them.');
  }
  if (authRules.length === 0) {
    authRules.push('- Follow the auth mode declared in the generated package README; credentials are supplied through the SDK credential provider or TokenManager, never per-call manual headers.');
  }

  const languageRows = [
    '| Language | Package | Install | Workspace | Status |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const entry of model.languages) {
    languageRows.push(`| ${entry.label} | ${codeCell(entry.packageName)} | ${codeCell(entry.install)} | ${codeCell(entry.workspace)} | ${entry.status} |`);
  }
  if (model.languages.length === 0) {
    languageRows.push('| - | - | - | - | No language package declared |');
  }

  const dependencyLines = model.dependencies.length === 0
    ? ['No dependency SDKs declared (`sdkDependencies: []`).']
    : [
      '| Dependency workspace | Role | API authority | Packages by language |',
      '| --- | --- | --- | --- |',
      ...model.dependencies.map((dep) => {
        const packages = Object.entries(dep.packageByLanguage || {})
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([language, pkg]) => `${language}: ${pkg}`)
          .join('; ');
        return `| ${codeCell(dep.workspace)} | ${escapeCell(dep.role || '-')} | ${codeCell(dep.apiAuthority || '-')} | ${escapeCell(packages || '-')} |`;
      }),
    ];

  const verificationLines = [
    '- Sync docs: `node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .`',
    '- Check docs: `node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .`',
  ];
  if (model.generateCommand) verificationLines.unshift(`- Regenerate SDK: \`node sdks/${model.sdkFamily}/bin/generate-sdk.mjs\``);
  for (const command of model.verificationCommands) verificationLines.push(`- Contract verification: \`${command}\``);

  const generatedReadmes = model.languages
    .filter((entry) => entry.generatedReadmePath)
    .map((entry) => `- \`${entry.generatedReadmePath}\` (${entry.label})`);

  const lines = [
    docsMarkerLine(model.fingerprint),
    `# SDK Integration Guide: ${model.sdkFamily}`,
    '',
    '> Generated by `sdkwork-specs/tools/sync-sdk-docs.mjs` under `SDK_DOCUMENTATION_SPEC.md`. Do not edit by hand; refresh after SDK regeneration.',
    '',
    '## Fast Facts',
    '',
    '| Property | Value |',
    '| --- | --- |',
    `| SDK family | ${codeCell(model.sdkFamily)} |`,
    `| Title | ${escapeCell(model.title)} |`,
    `| Owner | ${codeCell(model.sdkOwner)} |`,
    `| API authority | ${codeCell(model.apiAuthority || '-')} |`,
    `| Surface | ${codeCell(model.surface)} |`,
    `| API prefix | ${codeCell(model.apiPrefix || '-')} |`,
    `| Protocol | ${codeCell(model.protocol)} |`,
    `| Auth modes | ${escapeCell(formatAuthSummary(model.authModes))} |`,
    `| Primary client | ${codeCell(model.primaryClient || 'see generated README')} |`,
    `| Operations | ${model.operations.length} |`,
    `| Languages | ${model.languages.length === 0 ? 'none declared' : model.languages.map((entry) => entry.language).join(', ')} |`,
    `| Dependency SDKs | ${model.dependencies.length} |`,
    '',
    '## When To Use',
    '',
    `- Use this SDK when integrating the \`${model.apiAuthority || model.sdkFamily}\` capability on the \`${model.surface}\` surface${model.apiPrefix ? ` (\`${model.apiPrefix}\`)` : ''}.`,
    `- Use the consumer package for the target language listed below; never import the generated transport package from application code.`,
    '- Use this SDK for typed resource calls and standard SDKWork envelope unwrap/error semantics.',
    '- Do not use it for dependency-owned capabilities; consume the dependency SDK declared in `sdkDependencies`.',
    model.surface === 'backend-api'
      ? '- Backend SDKs are `backend-admin` surfaces; do not expose them from user-facing app packages.'
      : '- Do not construct backend SDK clients outside `backend-admin` package boundaries.',
    '- Do not replace a missing SDK method with raw HTTP, a local DTO fork, or an edit inside `generated/`.',
    '',
    '## Install And Import',
    '',
    ...languageRows,
    '',
    'Install the consumer package for the target language. Generated transport output under `generated/` is generator-owned and must not be imported directly by application code.',
    '',
    '## Configure And Authenticate',
    '',
    `Declared auth modes: ${escapeCell(formatAuthSummary(model.authModes))}.`,
    '',
    ...authRules,
    '- Current tenant/organization context comes from the shared credential provider or `TokenManager`; generated operation methods never accept tenant selectors.',
    '- Locale is negotiated through `Accept-Language` via the bootstrap locale provider; features do not assemble locale headers.',
    '',
    '## Pick The Capability',
    '',
    model.operations.length === 0
      ? 'This family exposes no HTTP OpenAPI operations (RPC or manual-provider SDK). Read the generated language READMEs listed under References for the callable surface.'
      : capabilityRows.join('\n'),
    '',
    'Full operation index (method, path, auth, summary): `sdk-capabilities.json` and the generated block in `README.md`.',
    '',
    '## Integration Pattern',
    '',
    '1. Install the consumer package for the target language.',
    '2. Construct the client once during application bootstrap using the constructor documented in the generated package README; never construct it per call.',
    '3. Bind the shared `TokenManager` (app/backend SDKs) or the declared credential provider (open-api SDKs); wire `baseUrl` and `localeProvider` at bootstrap.',
    `4. Call typed resource operations, for example \`${callShape}\`.`,
    '5. Read errors as `ProblemDetail` (`code`, `traceId`, optional `i18nKey`/`locale`); read `traceId` from the response or error when correlation is needed.',
    '6. Use `.raw` (or language equivalent) only when status, headers, or the full envelope are required.',
    '',
    '## Never Do',
    '',
    '- Do not edit files under `generated/server-openapi` or generated language packages; fix the OpenAPI contract or generator and regenerate.',
    '- Do not add raw HTTP calls, manual auth headers, local DTO forks, or per-call `tenantId`/`X-Request-Id`/`traceId` parameters.',
    '- Do not copy dependency-owned operations into this SDK family; use `sdkDependencies` packages instead.',
    '- Do not expose backend-admin SDK clients from app or user-facing packages.',
    '- Do not hard-code tokens, API keys, or environment-specific base URLs in source.',
    '',
    '## Dependencies',
    '',
    ...dependencyLines,
    '',
    '## Regenerate And Verify',
    '',
    ...verificationLines,
    '',
    '## References',
    '',
    '- `README.md` — family entrypoint and managed capability block',
    '- `sdk-capabilities.json` — machine-readable capability index',
    `- \`skills/${model.skillName}/SKILL.md\` — integration skill`,
    '- `specs/component.spec.json` — module contract',
    ...generatedReadmes,
    `- \`${model.specsRelative}\` — governing SDK documentation standard`,
    '',
  ];
  return lines.join('\n');
}

export function renderCapabilitiesIndex(model) {
  const resourcesMap = new Map();
  for (const operation of model.operations) {
    if (!resourcesMap.has(operation.resourceKey)) {
      resourcesMap.set(operation.resourceKey, {
        name: operation.resourceKey,
        tag: operation.tag,
        operations: [],
      });
    }
    resourcesMap.get(operation.resourceKey).operations.push({
      operationId: operation.operationId,
      callPath: operation.callPath,
      action: operation.action,
      httpMethod: operation.httpMethod,
      path: operation.path,
      auth: operation.auth,
      summary: operation.summary,
    });
  }
  const resources = [...resourcesMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const constraints = [
    'no-raw-http-for-missing-methods',
    'no-generated-output-edits',
    'no-local-dto-forks',
    'no-manual-auth-headers',
    'no-tenant-selector-parameters',
    'no-client-generated-trace-id',
    'no-dependency-api-regeneration',
    'no-backend-sdk-outside-backend-admin',
    'no-hardcoded-credentials',
  ];
  const languages = model.languages.map((entry) => ({
    language: entry.language,
    packageName: entry.packageName,
    transportPackageName: entry.transportPackageName,
    workspace: entry.workspace,
    generatedOutput: entry.generatedOutput,
    generatedReadme: entry.generatedReadmePath,
    install: entry.install,
    status: entry.status,
    version: entry.version,
  }));
  const payload = {
    schemaVersion: 1,
    kind: CAPABILITIES_KIND,
    templateVersion: SDK_DOCS_TEMPLATE_VERSION,
    sourceFingerprint: `sha256:${model.fingerprint}`,
    generatedBy: 'sdkwork-specs/tools/sync-sdk-docs.mjs',
    sdkFamily: model.sdkFamily,
    sdkName: model.manifest.sdkName || model.sdkFamily,
    title: model.title,
    sdkOwner: model.sdkOwner,
    apiAuthority: model.apiAuthority || null,
    apiPrefix: model.apiPrefix || null,
    surface: model.surface,
    protocol: model.protocol,
    authModes: model.authModes,
    primaryClient: model.primaryClient,
    packageName: model.languages.find((entry) => entry.language === 'typescript')?.packageName
      || model.manifest.packageName
      || null,
    languages,
    resources,
    dependencies: model.dependencies.map((dep) => ({
      workspace: dep.workspace,
      role: dep.role,
      required: dep.required,
      apiAuthority: dep.apiAuthority || null,
      apiPrefix: dep.apiPrefix,
      packageByLanguage: dep.packageByLanguage,
    })),
    docs: {
      readme: 'README.md',
      agents: 'AGENTS.md',
      capabilities: 'sdk-capabilities.json',
      skill: `skills/${model.skillName}/SKILL.md`,
      repoIndex: 'sdks/README.md',
      generatedReadmes: model.languages.filter((entry) => entry.generatedReadmePath).map((entry) => entry.generatedReadmePath),
    },
    regenerate: {
      generate: model.generateCommand,
      syncDocs: 'node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .',
      checkDocs: 'node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .',
      verify: model.verificationCommands,
    },
    constraints,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function renderLanguageReadme(model, entry) {
  const generatedReadmeRelative = `generated/server-openapi/README.md`;
  const lines = [
    docsMarkerLine(model.fingerprint),
    `# ${model.sdkFamily} — ${entry.label}`,
    '',
    '> Generated by `sdkwork-specs/tools/sync-sdk-docs.mjs` from `sdk-manifest.json` and the generated language package. Do not edit by hand.',
    '',
    '## Package',
    '',
    '| Fact | Value |',
    '| --- | --- |',
    `| SDK family | ${codeCell(model.sdkFamily)} |`,
    `| Language | ${entry.label} (${codeCell(entry.language)}) |`,
    `| Consumer package | ${codeCell(entry.packageName)} |`,
    `| Transport package | ${codeCell(entry.transportPackageName)} |`,
    `| Workspace | ${codeCell(entry.workspace)} |`,
    `| Generated output | ${codeCell(entry.generatedOutput)} |`,
    `| Materialization | ${entry.status} |`,
    `| API authority | ${codeCell(model.apiAuthority || '-')} |`,
    `| API prefix | ${codeCell(model.apiPrefix || '-')} |`,
    `| Auth modes | ${escapeCell(formatAuthSummary(model.authModes))} |`,
    '',
    '## Install',
    '',
    '```bash',
    entry.install,
    '```',
    '',
    '## Quick Start',
    '',
  ];
  if (entry.quickStart) {
    lines.push(
      `Excerpt from the generated package README (\`${entry.generatedOutput}/README.md\`):`,
      '',
      entry.quickStart,
      '',
    );
  } else {
    lines.push(
      `The generated package README is not present in this checkout${entry.generatedReadmePath ? '' : ` at \`${generatedReadmeRelative}\``}. Generate the SDK with the family generation wrapper, then read \`${generatedReadmeRelative}\` for the ${entry.label} constructor and call examples.`,
      '',
    );
  }
  lines.push(
    '## Authentication',
    '',
    `Declared auth modes: ${escapeCell(formatAuthSummary(model.authModes))}.`,
    '',
    '- Credentials are bound once at bootstrap through the generated token manager hook or credential provider; never pass raw auth headers per call.',
    '- Tenant/organization context is derived by the server from verified tokens; do not send tenant selector parameters.',
    '- Errors follow the SDKWork `ProblemDetail` shape (`code`, `traceId`, optional `i18nKey`/`locale`).',
    '',
    '## Agent And Machine Entrypoints',
    '',
    `- Family agent guide: [AGENTS.md](../AGENTS.md)`,
    `- Capability index: [sdk-capabilities.json](../sdk-capabilities.json)`,
    `- Integration skill: [${model.skillName}/SKILL.md](../skills/${model.skillName}/SKILL.md)`,
    `- Generated package README: ${entry.generatedReadmePath ? `\`${entry.generatedOutput}/README.md\`` : 'not present in this checkout'}`,
    '',
    '## License',
    '',
    `\`${model.license}\` — see repository [LICENSE](../../../LICENSE).`,
    '',
  );
  return lines.join('\n');
}

export function isGeneratedDocsText(text) {
  const normalized = String(text || '').replace(/\r\n/gu, '\n');
  const firstLine = normalized.split('\n', 1)[0].trim();
  if (/^<!-- sdkwork-docs:hash=[0-9a-f]{64} template=\d+ -->$/u.test(firstLine)) return true;
  // Authored documents that already embed a managed block stay authored (block mode).
  if (normalized.includes(DOCS_BLOCK_START)) return false;
  return /<!-- sdkwork-docs:hash=[0-9a-f]{64} template=\d+ -->/u.test(normalized);
}

function demoteMarkdownHeadings(markdown) {
  let inFence = false;
  return markdown.split('\n').map((line) => {
    if (/^\s*(```|~~~)/u.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    return /^#{1,5} /u.test(line) ? `#${line}` : line;
  }).join('\n');
}

/**
 * Language workspace README managed block for workspaces whose README.md already
 * carries authored content. Keeps the authored document and appends/updates the
 * generated contract block instead of replacing the file.
 */
export function renderLanguageReadmeBlock(model, entry) {
  const full = renderLanguageReadme(model, entry).replace(/\n+$/u, '');
  const firstBreak = full.indexOf('\n');
  const marker = firstBreak === -1 ? full : full.slice(0, firstBreak);
  const body = firstBreak === -1 ? '' : demoteMarkdownHeadings(full.slice(firstBreak + 1));
  return `${DOCS_BLOCK_START}\n${marker}\n${body}\n${DOCS_BLOCK_END}`;
}

export function renderSkill(model) {
  const gated = model.surface === 'backend-api';
  const packageLines = model.languages.length === 0
    ? ['- No language package is declared yet; check `sdk-manifest.json` before installing.']
    : model.languages.slice(0, 8).map((entry) => `- ${entry.label}: \`${entry.packageName}\` — \`${entry.install}\` (${entry.status})`);
  const lines = [
    '---',
    `name: ${model.skillName}`,
    `description: Use when integrating, calling, or reviewing the ${model.sdkFamily} SDK for the ${model.surface} surface so that an agent installs the right language package, wires authentication, and calls generated resource operations correctly.`,
    `license: ${model.license}`,
    'allowed-tools: Read, Grep, Glob, Bash',
    `owner: ${model.sdkOwner}`,
    `module: ${model.sdkFamily}`,
    'standards: SDK_DOCUMENTATION_SPEC.md, SDK_SPEC.md, AGENT_SKILLS_SPEC.md',
    '---',
    '',
    `# ${model.sdkFamily} Integration`,
    '',
    '## When to use',
    '',
    `Use this skill when a task installs, configures, calls, reviews, or troubleshoots the \`${model.sdkFamily}\` SDK (\`${model.apiAuthority || 'no HTTP authority'}\`${model.apiPrefix ? `, \`${model.apiPrefix}\`` : ''}) from application, service, or tooling code.`,
    '',
    'Do not use this skill for dependency-owned capabilities, for regenerating OpenAPI contracts, or for replacing missing methods with raw HTTP.',
    '',
    '## Inputs',
    '',
    `- \`sdks/${model.sdkFamily}/sdk-capabilities.json\` — machine-readable operations, languages, dependencies, constraints`,
    `- \`sdks/${model.sdkFamily}/AGENTS.md\` — integration rules and call pattern`,
    `- \`sdks/${model.sdkFamily}/README.md\` — contract table and generated operation index`,
    '- Target repository bootstrap and credential wiring code',
    '',
    '## Workflow',
    '',
    `1. Read \`sdks/${model.sdkFamily}/sdk-capabilities.json\` to confirm the authority, surface, auth modes, and target language package.`,
    `2. Pick the consumer package for the target language from the list below. Never import the \`-generated-\` transport package from application code.`,
    ...packageLines.map((line) => `   ${line}`),
    gated
      ? '3. Confirm the caller lives in a `backend-admin` package or trusted backend service before constructing this backend SDK client.'
      : '3. Construct the client once during application bootstrap using the constructor in the generated package README, and bind the shared `TokenManager` or declared credential provider.',
    '4. Call resource-style operation ids from the capability index (for example `client.<resource>.<action>(...)`); use `.raw` only when status, headers, or the full envelope are needed.',
    '5. Map failures through `ProblemDetail` (`code`, `traceId`); never parse legacy string result codes or synthesize `traceId`/`X-Request-Id`.',
    '6. If a capability is missing, extend the owning OpenAPI contract and regenerate; never patch `generated/`.',
    '',
    '## Rules',
    '',
    '- Follow `SDK_DOCUMENTATION_SPEC.md`, `SDK_SPEC.md`, and `AGENT_SKILLS_SPEC.md`.',
    '- Do not edit generated transport output under `generated/` by hand.',
    '- Do not send tenant selectors, manual auth headers, `X-Request-Id`, or client-generated trace ids.',
    '- Do not copy dependency-owned operations into this SDK; use packages from `sdkDependencies`.',
    gated ? '- This is a backend-admin SDK: never expose it from app or user-facing packages.' : '- Do not expose backend SDK clients outside `backend-admin` package boundaries.',
    '- Do not hard-code credentials, tokens, or environment-specific base URLs.',
    '',
    '## Verification',
    '',
    'Run from the repository root:',
    '',
    '```bash',
    'node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .',
    '```',
    '',
    '## Output',
    '',
    `Report the chosen language package, the wired credential mechanism, the resource operations used, and the verification result for \`${model.sdkFamily}\`. Leave generated code untouched and no new artifacts beyond the requested integration change.`,
    '',
  ];
  return lines.join('\n');
}

export function renderSkillsReadme(model) {
  return [
    `# ${model.sdkFamily} Agent Skills`,
    '',
    `Agent skills owned by \`sdks/${model.sdkFamily}/\`. Contract: \`AGENT_SKILLS_SPEC.md\` (\`${model.specsRelative.replace(/SDK_DOCUMENTATION_SPEC\.md$/u, 'AGENT_SKILLS_SPEC.md')}\`).`,
    '',
    '| Skill | Use when | Path |',
    '| --- | --- | --- |',
    `| \`${model.skillName}\` | Use when integrating, calling, or reviewing the \`${model.sdkFamily}\` SDK. | \`skills/${model.skillName}/\` |`,
    '',
    'Each skill directory has a `SKILL.md` entrypoint. This file indexes skills and does not copy their bodies.',
    '',
  ].join('\n');
}

function buildRepoModel(repoRoot, workspaceRoot) {
  const repoName = path.basename(repoRoot);
  const sdksDir = path.join(repoRoot, 'sdks');
  const families = [];
  const warnings = [];
  if (existsDir(sdksDir)) {
    for (const entry of fs.readdirSync(sdksDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(sdksDir, entry.name, 'sdk-manifest.json');
      if (!existsFile(manifestPath)) continue;
      const model = buildFamilyModel(repoRoot, repoName, entry.name, workspaceRoot);
      if (!model) continue;
      families.push(model);
      const manifest = readJsonIfFile(manifestPath) || {};
      if (Array.isArray(manifest.languages)) {
        for (const languageEntry of manifest.languages) {
          if (typeof languageEntry === 'string') continue;
          if (!languageEntry || typeof languageEntry !== 'object' || typeof languageEntry.language !== 'string' || !languageEntry.language.trim()) {
            warnings.push({
              severity: 'warning',
              repository: repoName,
              family: model.sdkFamily,
              path: `sdks/${model.sdkFamily}/sdk-manifest.json`,
              kind: 'manifest-language-warning',
              message: 'manifest languages[] contains an entry without a valid language field',
            });
          }
        }
      }
      for (const warning of model.warnings) {
        warnings.push({
          severity: 'warning',
          repository: repoName,
          family: model.sdkFamily,
          path: `sdks/${model.sdkFamily}`,
          kind: 'manifest-language-warning',
          message: warning,
        });
      }
    }
  }
  const license = detectLicenseIdentifier(repoRoot) || DEFAULT_LICENSE_ID;
  const fingerprint = sha256(canonicalStringify({
    templateVersion: SDK_DOCS_TEMPLATE_VERSION,
    repoName,
    license,
    families: families.map((family) => [family.sdkFamily, family.fingerprint]),
  }));
  return { repoRoot, repoName, workspaceRoot, families, license, fingerprint, warnings };
}

function renderRepoIndexBlock(repoModel) {
  const rows = [
    '| Family | Surface | API authority | API prefix | Languages | Packages | Docs | Agent |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const family of repoModel.families) {
    const packages = family.languages.map((entry) => `${entry.language}: ${entry.packageName}`).join('; ') || '-';
    rows.push(
      `| ${codeCell(family.sdkFamily)} | ${family.surface} | ${codeCell(family.apiAuthority || '-')} | ${codeCell(family.apiPrefix || '-')} | ${escapeCell(family.languages.map((entry) => entry.language).join(', ') || '-')} | ${escapeCell(packages)} | [README](${family.sdkFamily}/README.md) | [AGENTS](${family.sdkFamily}/AGENTS.md) |`,
    );
  }
  const lines = [
    DOCS_BLOCK_START,
    docsMarkerLine(repoModel.fingerprint),
    '## SDK Families And Agent Entrypoints (Generated)',
    '',
    '> Generated by `sdkwork-specs/tools/sync-sdk-docs.mjs` from the family manifests and contracts. Do not edit this block by hand.',
    '',
    ...rows,
    '',
    'For each family:',
    '',
    '- `sdks/<family>/README.md` — contract table, operation index, language packages, dependencies, regenerate/verify commands.',
    '- `sdks/<family>/AGENTS.md` — agent integration guide (when to use, install, auth, capability map, never-do rules).',
    '- `sdks/<family>/sdk-capabilities.json` — machine-readable capability index for AI tools and open-platform catalogs.',
    '- `sdks/<family>/skills/<skill>/SKILL.md` — agent integration skill declared in `sdks/<family>/skills/README.md`.',
    '',
    'Regenerate and verify documentation from the repository root:',
    '',
    '```bash',
    'node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .',
    'node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .',
    '```',
    '',
    '### License',
    '',
    `\`${repoModel.license}\` — see repository [LICENSE](../LICENSE).`,
    DOCS_BLOCK_END,
  ];
  return lines.join('\n');
}

function renderRepoIndexNew(repoModel) {
  return [
    `# ${repoModel.repoName} SDK Workspace`,
    '',
    `SDK family workspaces, contracts, generated language packages, and agent documentation for \`${repoModel.repoName}\`.`,
    '',
    renderRepoIndexBlock(repoModel),
    '',
  ].join('\n');
}

function renderOssLicenseBlock(license) {
  return [
    OSS_BLOCK_START,
    '## License',
    '',
    `This repository is licensed under \`${license}\`; see [LICENSE](LICENSE). When a \`COMMERCIAL-LICENSE.md\` file is present, it governs commercial licensing terms.`,
    '',
    'SDK integration documentation starts at [sdks/README.md](sdks/README.md). Family-level agent guides live at `sdks/<family>/AGENTS.md` with machine-readable capability indexes at `sdks/<family>/sdk-capabilities.json`.',
    OSS_BLOCK_END,
  ].join('\n');
}

function renderSecurityDoc(repoModel) {
  return [
    OSS_MARKER,
    `# Security Policy — ${repoModel.repoName}`,
    '',
    '## Supported Versions',
    '',
    'Security fixes are published for the `main` branch and the latest released version of each published package or SDK.',
    '',
    '## Reporting a Vulnerability',
    '',
    `Report vulnerabilities privately through GitHub Security Advisories for this repository: https://github.com/sdkwork-ai/${repoModel.repoName}/security/advisories/new`,
    '',
    'Do not open a public issue for a vulnerability. Include affected version or commit, a reproduction, impact, and any suggested mitigation. Maintainers acknowledge reports within five business days and coordinate disclosure after a fix is available.',
    '',
    '## Scope',
    '',
    '- SDK generators, SDK runtime transports, authentication and token handling, credential storage, and release workflows in this repository.',
    '- Generated SDK packages published from this repository.',
    '',
    '## Handling Secrets',
    '',
    '- Never commit access tokens, API keys, refresh tokens, private keys, local `.env` files, or machine-specific paths.',
    '- Report leaked credentials immediately so they can be rotated and removed from history.',
    '',
  ].join('\n');
}

function renderContributingDoc(repoModel) {
  const familyNames = repoModel.families.map((family) => `\`${family.sdkFamily}\``).join(', ') || 'none';
  return [
    OSS_MARKER,
    `# Contributing to ${repoModel.repoName}`,
    '',
    '## Development Workflow',
    '',
    '- Development happens on `main`. Do not use a detached HEAD or a side branch as a development venue.',
    '- Follow the workspace standards entrypoint at `../sdkwork-specs/README.md` (or the repository standards path documented in `AGENTS.md`) and the agent workflow in `AGENTS.md`.',
    '- Keep generated SDK output reproducible: fix the OpenAPI contract, generator, or generation wrapper and regenerate; never hand-edit `generated/`.',
    '- Read `AGENTS.md`, `sdks/README.md`, and the relevant `sdks/<family>/AGENTS.md` before changing SDK contracts or consumers.',
    '',
    `## SDK Families`,
    '',
    `This repository owns: ${familyNames}.`,
    '',
    '## Before Opening A Pull Request',
    '',
    '```bash',
    'pnpm install',
    'pnpm verify',
    'node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .',
    '```',
    '',
    'Use the repository `package.json` scripts and Rust crate checks that apply to the changed area when they differ from the commands above.',
    '',
    '## Documentation Updates',
    '',
    'After regenerating an SDK or editing `sdk-manifest.json`, refresh and validate SDK documentation:',
    '',
    '```bash',
    'node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .',
    'node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .',
    '```',
    '',
    '## License',
    '',
    `By contributing you agree that your contributions are licensed under \`${repoModel.license}\` as described in [LICENSE](LICENSE).`,
    '',
  ].join('\n');
}

function renderCodeOfConductDoc(repoModel) {
  return [
    OSS_MARKER,
    `# Code of Conduct — ${repoModel.repoName}`,
    '',
    '## Our Pledge',
    '',
    'We as members, contributors, and leaders pledge to make participation in our community a harassment-free experience for everyone, regardless of age, body size, visible or invisible disability, ethnicity, sex characteristics, gender identity and expression, level of experience, education, socio-economic status, nationality, personal appearance, race, religion, or sexual identity and orientation.',
    '',
    '## Our Standards',
    '',
    'Examples of behavior that contributes to a positive environment include empathy and kindness, constructive feedback, respect for differing opinions, and focusing on what is best for the community.',
    '',
    'Examples of unacceptable behavior include harassment, trolling, insulting or derogatory comments, publishing private information without permission, and other conduct inappropriate in a professional setting.',
    '',
    '## Enforcement Responsibilities',
    '',
    `Repository maintainers are responsible for clarifying and enforcing acceptable behavior and may take appropriate corrective action. Report incidents privately through the repository security advisory channel or the maintainers contact listed in repository metadata.`,
    '',
    '## Enforcement Guidelines',
    '',
    '1. Correction — written warning for inappropriate language or behavior.',
    '2. Warning — warning with consequences for continued behavior.',
    '3. Temporary ban — temporary prohibition from interaction with the community.',
    '4. Permanent ban — permanent prohibition from public interaction with the community.',
    '',
    '## Attribution',
    '',
    'This Code of Conduct is adapted from the Contributor Covenant, version 2.1, available at https://www.contributor-covenant.org/version/2/1/code_of_conduct.html.',
    '',
  ].join('\n');
}

function readStandardLicenseText(workspaceRoot) {
  const candidate = path.join(workspaceRoot, 'sdkwork-account', 'LICENSE');
  const text = readTextIfFile(candidate);
  if (text && /SPDX-License-Identifier:\s*AGPL-3\.0-or-later/u.test(text)) return `${text.replace(/\s+$/u, '')}\n`;
  return LICENSE_FALLBACK;
}

function replaceOrAppendBlock(existing, block, startMarker, endMarker) {
  const startIndex = existing.indexOf(startMarker);
  if (startIndex !== -1) {
    const endIndex = existing.indexOf(endMarker, startIndex + startMarker.length);
    if (endIndex !== -1 && existing.indexOf(startMarker, startIndex + startMarker.length) === -1) {
      return `${existing.slice(0, startIndex)}${block}${existing.slice(endIndex + endMarker.length)}`;
    }
    // Broken markers: drop the damaged tail from the first start marker and append a clean block.
    const trimmedHead = existing.slice(0, startIndex).replace(/\s+$/u, '');
    return `${trimmedHead}${trimmedHead ? '\n\n' : ''}${block}\n`;
  }
  const trimmed = existing.replace(/\s+$/u, '');
  return `${trimmed}${trimmed ? '\n\n' : ''}${block}\n`;
}

function extractBlock(content, startMarker, endMarker) {
  const startIndex = content.indexOf(startMarker);
  if (startIndex === -1) return { status: 'missing' };
  const secondStart = content.indexOf(startMarker, startIndex + startMarker.length);
  if (secondStart !== -1) return { status: 'broken', detail: 'duplicate start marker' };
  const endIndex = content.indexOf(endMarker, startIndex + startMarker.length);
  if (endIndex === -1) return { status: 'broken', detail: 'start marker without end marker' };
  const secondEnd = content.indexOf(endMarker, endIndex + endMarker.length);
  if (secondEnd !== -1) return { status: 'broken', detail: 'duplicate end marker' };
  return { status: 'ok', block: content.slice(startIndex, endIndex + endMarker.length) };
}

/**
 * Build the desired documentation plan for one repository.
 * Returns { repoModel, entries, warnings } where each entry is
 * { path, absolutePath, kind, mode: 'replace'|'block'|'oss-presence', expected, block?, startMarker?, endMarker? }.
 */
export function buildRepositoryPlan(repoRoot, workspaceRoot, options = {}) {
  const repoModel = buildRepoModel(path.resolve(repoRoot), path.resolve(workspaceRoot));
  const entries = [];
  const rootRelative = (absPath) => toPosix(path.relative(repoModel.repoRoot, absPath));

  const addReplace = (absolutePath, kind, expected) => {
    entries.push({
      path: rootRelative(absolutePath),
      absolutePath,
      kind,
      mode: 'replace',
      expected: expected.replace(/\r\n/gu, '\n'),
    });
  };
  const addBlock = (absolutePath, kind, block, optionsForBlock = {}) => {
    entries.push({
      path: rootRelative(absolutePath),
      absolutePath,
      kind,
      mode: 'block',
      block,
      startMarker: optionsForBlock.startMarker || DOCS_BLOCK_START,
      endMarker: optionsForBlock.endMarker || DOCS_BLOCK_END,
      newFileContent: optionsForBlock.newFileContent || null,
    });
  };

  for (const family of repoModel.families) {
    const familyRoot = family.familyRoot;
    const readmePath = path.join(familyRoot, 'README.md');
    const block = renderFamilyBlock(family);
    if (!existsFile(readmePath)) {
      addReplace(readmePath, 'family-readme', renderFamilyReadmeNew(family));
    } else {
      addBlock(readmePath, 'family-readme', block);
    }
    addReplace(path.join(familyRoot, 'AGENTS.md'), 'family-agents', renderFamilyAgents(family));
    addReplace(path.join(familyRoot, 'sdk-capabilities.json'), 'capability-index', renderCapabilitiesIndex(family));
    addReplace(path.join(familyRoot, 'skills', 'README.md'), 'skills-index', renderSkillsReadme(family));
    addReplace(path.join(familyRoot, 'skills', family.skillName, 'SKILL.md'), 'skill', renderSkill(family));

    for (const entry of family.languages) {
      if (!entry.workspaceDirExists) continue;
      const languageReadmePath = path.join(familyRoot, entry.workspace, 'README.md');
      const existingLanguageReadme = readTextIfFile(languageReadmePath);
      if (existingLanguageReadme === null || isGeneratedDocsText(existingLanguageReadme)) {
        addReplace(languageReadmePath, 'language-readme', renderLanguageReadme(family, entry));
      } else {
        addBlock(languageReadmePath, 'language-readme', renderLanguageReadmeBlock(family, entry));
      }
    }
  }

  if (repoModel.families.length > 0) {
    const repoIndexPath = path.join(repoModel.repoRoot, 'sdks', 'README.md');
    const repoIndexBlock = renderRepoIndexBlock(repoModel);
    if (!existsFile(repoIndexPath)) {
      addReplace(repoIndexPath, 'repo-index', renderRepoIndexNew(repoModel));
    } else {
      addBlock(repoIndexPath, 'repo-index', repoIndexBlock);
    }
  }

  // Open-source baseline.
  const licensePath = path.join(repoModel.repoRoot, 'LICENSE');
  entries.push({
    path: 'LICENSE',
    absolutePath: licensePath,
    kind: 'oss-license',
    mode: 'oss-license',
    expected: existsFile(licensePath) ? null : readStandardLicenseText(repoModel.workspaceRoot),
  });

  for (const [fileName, kind, renderer] of [
    ['SECURITY.md', 'oss-security', renderSecurityDoc],
    ['CONTRIBUTING.md', 'oss-contributing', renderContributingDoc],
    ['CODE_OF_CONDUCT.md', 'oss-code-of-conduct', renderCodeOfConductDoc],
  ]) {
    const absolutePath = path.join(repoModel.repoRoot, fileName);
    const existing = readTextIfFile(absolutePath);
    if (existing === null) {
      addReplace(absolutePath, kind, renderer(repoModel));
    } else if (existing.includes(OSS_MARKER)) {
      addReplace(absolutePath, kind, renderer(repoModel));
    } else {
      entries.push({
        path: fileName,
        absolutePath,
        kind,
        mode: 'oss-presence',
        expected: null,
      });
    }
  }

  const rootReadmePath = path.join(repoModel.repoRoot, 'README.md');
  const rootReadme = readTextIfFile(rootReadmePath);
  if (rootReadme === null) {
    addReplace(rootReadmePath, 'root-readme', [
      `# ${repoModel.repoName}`,
      '',
      `SDKWork repository \`${repoModel.repoName}\`.`,
      '',
      renderOssLicenseBlock(repoModel.license),
      '',
    ].join('\n'));
  } else if (!/license/iu.test(rootReadme)) {
    addBlock(rootReadmePath, 'root-readme', renderOssLicenseBlock(repoModel.license), {
      startMarker: OSS_BLOCK_START,
      endMarker: OSS_BLOCK_END,
    });
  } else {
    entries.push({
      path: 'README.md',
      absolutePath: rootReadmePath,
      kind: 'root-readme',
      mode: 'root-readme-license',
      expected: null,
    });
  }

  return { repoModel, entries, warnings: repoModel.warnings, options };
}

export function listSdkRepositories(workspaceRoot) {
  const root = path.resolve(workspaceRoot);
  if (!existsDir(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name.startsWith('sdkwork-'))
    .sort()
    .map((name) => ({ repoName: name, repoRoot: path.join(root, name) }))
    .filter(({ repoRoot }) => existsDir(path.join(repoRoot, 'sdks')));
}

function writeIfChanged(absolutePath, content) {
  const existing = readTextIfFile(absolutePath);
  if (existing === content) return false;
  ensureDir(path.dirname(absolutePath));
  fs.writeFileSync(absolutePath, content, 'utf8');
  return true;
}

export function applyRepositoryPlan(plan, options = {}) {
  if (options.dryRun) return planRepositoryChanges(plan);
  const applied = [];
  for (const entry of plan.entries) {
    let nextContent = null;
    if (entry.mode === 'replace') {
      nextContent = entry.expected;
    } else if (entry.mode === 'block') {
      const existing = readTextIfFile(entry.absolutePath);
      if (existing === null) {
        if (entry.newFileContent) nextContent = entry.newFileContent;
        else nextContent = `${entry.block}\n`;
      } else {
        nextContent = replaceOrAppendBlock(existing, entry.block, entry.startMarker, entry.endMarker);
      }
    } else if (entry.mode === 'oss-license') {
      if (entry.expected && readTextIfFile(entry.absolutePath) === null) {
        ensureDir(path.dirname(entry.absolutePath));
        fs.writeFileSync(entry.absolutePath, entry.expected, 'utf8');
        applied.push({ path: entry.path, kind: entry.kind, action: 'created' });
      }
      continue;
    } else {
      continue;
    }
  const existed = existsFile(entry.absolutePath);
  const wrote = writeIfChanged(entry.absolutePath, nextContent);
  if (wrote) {
    applied.push({ path: entry.path, kind: entry.kind, action: existed ? 'updated' : 'created' });
  }
  }
  return applied;
}

export function collectRepositoryViolations(repoRoot, workspaceRoot) {
  const plan = buildRepositoryPlan(repoRoot, workspaceRoot);
  const violations = [];
  const push = (entry, kind, message, severity = 'error') => {
    violations.push({
      severity,
      repository: plan.repoModel.repoName,
      family: entry.family || plan.repoModel.families.find((family) => entry.path.startsWith(`sdks/${family.sdkFamily}/`))?.sdkFamily || null,
      path: entry.path,
      kind,
      message,
    });
  };

  for (const entry of plan.entries) {
    const existing = readTextIfFile(entry.absolutePath);
    if (entry.mode === 'replace') {
      if (existing === null) {
        let kind = 'missing-sdk-doc';
        if (entry.kind === 'capability-index') kind = 'invalid-capability-index';
        else if (String(entry.kind).startsWith('oss-')) kind = 'missing-oss-baseline';
        push(entry, kind, `required generated document is missing; run node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .`);
        continue;
      }
      if (existing.replace(/\r\n/gu, '\n') !== entry.expected.replace(/\r\n/gu, '\n')) {
        const kind = entry.kind === 'skill' ? 'invalid-skill' : (entry.kind === 'capability-index' ? 'invalid-capability-index' : 'stale-generated-doc');
        push(entry, kind, `generated document is stale; run node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .`);
      }
      if (entry.kind === 'capability-index' && existing !== null) {
        validateCapabilityIndex(entry, existing, push);
      }
      if (entry.kind === 'skill') {
        validateSkillText(entry, existing, push);
      }
      continue;
    }
    if (entry.mode === 'block') {
      if (existing === null) {
        push(entry, entry.kind === 'language-readme' ? 'invalid-language-doc' : 'missing-sdk-doc', 'required document with managed block is missing');
        continue;
      }
      const extracted = extractBlock(existing, entry.startMarker, entry.endMarker);
      if (extracted.status === 'missing') {
        push(entry, 'missing-managed-block', `managed block ${entry.startMarker} ... ${entry.endMarker} is missing`);
      } else if (extracted.status === 'broken') {
        push(entry, 'broken-managed-block', `managed block is malformed: ${extracted.detail}`);
      } else if (extracted.block.replace(/\r\n/gu, '\n') !== entry.block.replace(/\r\n/gu, '\n')) {
        push(entry, 'stale-managed-block', `managed block is stale; run node ../sdkwork-specs/tools/sync-sdk-docs.mjs --repo .`);
      }
      continue;
    }
    if (entry.mode === 'oss-license') {
      if (existing === null) {
        push(entry, 'missing-oss-baseline', 'LICENSE is missing');
      } else if (!/SPDX-License-Identifier|MIT License|Apache License|GNU (AFFERO )?GENERAL PUBLIC LICENSE/iu.test(existing.slice(0, 4096))) {
        push(entry, 'missing-oss-baseline', 'LICENSE is not SPDX-identifiable or a recognized license text', 'warning');
      }
      continue;
    }
    if (entry.mode === 'oss-presence') {
      if (existing === null || existing.trim() === '') {
        push(entry, 'missing-oss-baseline', `${entry.path} is missing or empty`);
      } else if (entry.kind === 'oss-security' && !/report|advisory|vulnerab/iu.test(existing)) {
        push(entry, 'missing-oss-baseline', `${entry.path} must document vulnerability reporting`, 'warning');
      }
      continue;
    }
    if (entry.mode === 'root-readme-license') {
      if (existing === null || !/license/iu.test(existing)) {
        push(entry, 'missing-oss-baseline', 'root README.md must mention the repository license');
      }
    }
  }

  for (const family of plan.repoModel.families) {
    for (const language of family.languages) {
      if (family.protocol === 'rpc') continue;
      if (!language.generatedDirExists || language.status !== 'materialized') continue;
      if (!language.generatedReadmePresent) {
        violations.push({
          severity: 'warning',
          repository: plan.repoModel.repoName,
          family: family.sdkFamily,
          path: `sdks/${family.sdkFamily}/${language.generatedOutput}/README.md`,
          kind: 'generated-package-doc-warning',
          message: `generated ${language.label} package has no README.md; regenerate the SDK to restore generator-owned package docs`,
        });
      }
      if (!existsFile(path.join(family.familyRoot, language.generatedOutput, 'LICENSE'))) {
        violations.push({
          severity: 'warning',
          repository: plan.repoModel.repoName,
          family: family.sdkFamily,
          path: `sdks/${family.sdkFamily}/${language.generatedOutput}/LICENSE`,
          kind: 'generated-package-doc-warning',
          message: `generated ${language.label} package has no LICENSE file; regenerate the SDK to restore generator-owned package metadata`,
        });
      }
    }
  }

  for (const warning of plan.warnings) violations.push(warning);
  return violations;
}

function validateCapabilityIndex(entry, content, push) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    push(entry, 'invalid-capability-index', `sdk-capabilities.json is not valid JSON: ${error.message}`);
    return;
  }
  if (parsed.schemaVersion !== 1 || parsed.kind !== CAPABILITIES_KIND) {
    push(entry, 'invalid-capability-index', 'sdk-capabilities.json must declare schemaVersion 1 and kind sdkwork.sdk.capabilities');
  }
  for (const field of ['templateVersion', 'sourceFingerprint', 'generatedBy', 'sdkFamily', 'surface', 'protocol', 'languages', 'resources', 'dependencies', 'docs', 'regenerate', 'constraints']) {
    if (!(field in parsed)) {
      push(entry, 'invalid-capability-index', `sdk-capabilities.json is missing required field ${field}`);
    }
  }
  if (typeof parsed.sourceFingerprint !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(parsed.sourceFingerprint)) {
    push(entry, 'invalid-capability-index', 'sdk-capabilities.json sourceFingerprint must be sha256:<64 hex>');
  }
  if (!Array.isArray(parsed.resources) || !Array.isArray(parsed.languages) || !Array.isArray(parsed.dependencies)) {
    push(entry, 'invalid-capability-index', 'sdk-capabilities.json resources, languages, and dependencies must be arrays');
  }
}

function validateSkillText(entry, content, push) {
  const lines = content.split(/\r?\n/u);
  if (lines.length > 500) push(entry, 'invalid-skill', 'SKILL.md exceeds 500 lines', 'warning');
  if (Buffer.byteLength(content, 'utf8') > 32 * 1024) push(entry, 'invalid-skill', 'SKILL.md exceeds 32 KB');
  const requiredSections = ['When to use', 'Inputs', 'Workflow', 'Rules', 'Verification', 'Output'];
  for (const section of requiredSections) {
    if (!new RegExp(`^##\\s+${section}\\s*$`, 'mu').test(content)) {
      push(entry, 'missing-required-section', `SKILL.md missing "## ${section}"`);
    }
  }
  const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/u);
  if (!frontmatterMatch) {
    push(entry, 'invalid-skill', 'SKILL.md is missing YAML frontmatter');
    return;
  }
  const nameMatch = frontmatterMatch[1].match(/^name:\s*(.+)$/mu);
  if (!nameMatch || nameMatch[1].trim() !== path.basename(path.dirname(entry.path))) {
    push(entry, 'invalid-skill', 'SKILL.md frontmatter name must equal its directory name');
  }
  const descriptionMatch = frontmatterMatch[1].match(/^description:\s*(.+)$/mu);
  if (!descriptionMatch || !/use when/iu.test(descriptionMatch[1])) {
    push(entry, 'invalid-skill', 'SKILL.md description must contain a "Use when" trigger');
  }
  if (/(?:^|[\s`'"(\[])([A-Za-z]:\\|\/(?:Users|home|root|opt|var|tmp|mnt)\/)/u.test(content)) {
    push(entry, 'invalid-skill', 'SKILL.md must not contain machine-absolute paths');
  }
}

export function syncSdkDocs(workspaceRoot, options = {}) {
  const workspace = path.resolve(workspaceRoot);
  const repositories = options.repoRoot
    ? [{ repoName: path.basename(path.resolve(options.repoRoot)), repoRoot: path.resolve(options.repoRoot) }]
    : listSdkRepositories(workspace).filter(({ repoName }) => !options.repository || repoName === options.repository);
  const results = [];
  for (const { repoRoot, repoName } of repositories) {
    const plan = buildRepositoryPlan(repoRoot, workspace);
    const applied = options.apply
      ? applyRepositoryPlan(plan, { dryRun: false })
      : planRepositoryChanges(plan);
    results.push({
      repository: repoName,
      families: plan.repoModel.families.length,
      planned: plan.entries.length,
      changed: applied,
      warnings: plan.warnings,
    });
  }
  return results;
}

function planRepositoryChanges(plan) {
  const planned = [];
  for (const entry of plan.entries) {
    const existing = readTextIfFile(entry.absolutePath);
    if (entry.mode === 'replace') {
      if (existing === null || existing.replace(/\r\n/gu, '\n') !== entry.expected.replace(/\r\n/gu, '\n')) {
        planned.push({ path: entry.path, kind: entry.kind, action: existing === null ? 'create' : 'update' });
      }
    } else if (entry.mode === 'block') {
      if (existing === null) {
        planned.push({ path: entry.path, kind: entry.kind, action: entry.newFileContent ? 'create' : 'append-block' });
        continue;
      }
      const next = replaceOrAppendBlock(existing, entry.block, entry.startMarker, entry.endMarker);
      if (next !== existing) planned.push({ path: entry.path, kind: entry.kind, action: 'sync-block' });
    } else if (entry.mode === 'oss-license') {
      if (entry.expected && existing === null) planned.push({ path: entry.path, kind: entry.kind, action: 'create' });
    } else if (entry.mode === 'oss-presence') {
      if (existing === null) planned.push({ path: entry.path, kind: entry.kind, action: 'create' });
    } else if (entry.mode === 'root-readme-license') {
      if (existing === null || !/license/iu.test(existing)) planned.push({ path: entry.path, kind: entry.kind, action: 'append-block' });
    }
  }
  return planned;
}

export function collectSdkDocsViolations(workspaceRoot, options = {}) {
  const workspace = path.resolve(workspaceRoot);
  const repositories = options.repoRoot
    ? [{ repoRoot: path.resolve(options.repoRoot) }]
    : listSdkRepositories(workspace).filter(({ repoName }) => !options.repository || repoName === options.repository);
  const violations = [];
  for (const { repoRoot } of repositories) {
    violations.push(...collectRepositoryViolations(repoRoot, workspace));
  }
  return violations;
}
