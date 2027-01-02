/**
 * Materialize missing composed SDK facades for @sdkwork/* TypeScript SDK families.
 *
 * The generated transport is the source of truth for client and config class
 * names (e.g. SdkworkCustomClient, SdkworkLlmAppClient,
 * SdkworkDezhouBackendClient). A facade must alias those actual names to the
 * stable consumer names instead of hard-coding a name the generator may not
 * emit. Hard-coding produced facades that re-exported non-existent runtime
 * names and broke ESM imports from published packages.
 */
import fs from 'node:fs';
import path from 'node:path';

import { listWorkspaceRepos } from './app-sdk-consumer-import-patterns.mjs';

/**
 * Read the generated transport's exported client and config names.
 * @param {string} typescriptRoot
 * @returns {{ clientName: string | null, configName: string | null }}
 */
export function detectGeneratedContract(typescriptRoot) {
  const roots = [
    path.join(typescriptRoot, 'generated', 'server-openapi'),
    path.join(typescriptRoot, '..', 'generated', 'server-openapi'),
  ];
  let clientName = null;
  let configName = null;
  for (const root of roots) {
    if (!clientName) {
      for (const rel of ['src/index.ts', 'dist/index.d.ts']) {
        const file = path.join(root, ...rel.split('/'));
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const block = /export\s*\{([^}]+)\}\s*from\s*['"]\.\/sdk(?:\.js)?['"]/u.exec(text);
        if (!block) continue;
        const names = block[1].split(',').map((entry) => entry.trim().replace(/^type\s+/u, '').split(/\s+as\s+/u).pop().trim()).filter(Boolean);
        clientName = names.find((name) => name.endsWith('Client') && name !== 'createClient') ?? null;
        if (clientName) break;
      }
    }
    if (!configName) {
      for (const rel of ['src/types/common.ts', 'dist/types/common.d.ts']) {
        const file = path.join(root, ...rel.split('/'));
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const match = /export\s+(?:interface|type)\s+([A-Za-z0-9_]*Config)\b/u.exec(text);
        if (match) { configName = match[1]; break; }
      }
    }
  }
  return { clientName, configName };
}

function stableNames(packageName) {
  if (packageName.endsWith('-internal-sdk') || packageName.endsWith('-backend-sdk')) return { client: 'SdkworkBackendClient', config: 'SdkworkBackendConfig' };
  if (packageName.endsWith('-app-sdk')) return { client: 'SdkworkAppClient', config: 'SdkworkAppConfig' };
  return { client: 'SdkworkClient', config: 'SdkworkConfig' };
}

/**
 * @param {string} packageName
 * @param {{ clientName?: string | null, configName?: string | null }} [generated]
 * @returns {string}
 */
export function facadeBodyForConsumer(packageName, generated = {}) {
  const stable = stableNames(packageName);
  const client = generated?.clientName || stable.client;
  const config = generated?.configName || stable.config;
  const clientImport = client === stable.client ? stable.client : `${client} as ${stable.client}`;
  const configImport = config === stable.config ? stable.config : `${config} as ${stable.config}`;
  return `import {
  createClient as createGeneratedClient,
  ${clientImport},
} from '../generated/server-openapi/src/index';
import type { ${configImport} } from '../generated/server-openapi/src/types/common';

export { ${stable.client}, createGeneratedClient };
export type { ${stable.config} };
export * from '../generated/server-openapi/src/types';
export * from '../generated/server-openapi/src/api';
export * from '../generated/server-openapi/src/http';
export * from '../generated/server-openapi/src/auth';

export function createClient(config: ${stable.config}): ${stable.client} {
  return createGeneratedClient(config);
}
`;
}

function ensurePackageExports(packageJsonPath) {
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  let changed = false;
  if (!pkg.main) {
    pkg.main = './src/index.ts';
    changed = true;
  }
  if (!pkg.module) {
    pkg.module = './src/index.ts';
    changed = true;
  }
  if (!pkg.types) {
    pkg.types = './src/index.ts';
    changed = true;
  }
  if (!pkg.exports?.['.']) {
    pkg.exports = {
      ...(pkg.exports ?? {}),
      '.': {
        types: './src/index.ts',
        import: './src/index.ts',
        default: './src/index.ts',
      },
    };
    changed = true;
  }
  if (pkg.exports?.['./generated']) {
    delete pkg.exports['./generated'];
    changed = true;
  }
  if (changed) fs.writeFileSync(packageJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

export function materializeMissingComposedFacades(workspaceRoot) {
  const created = [];
  for (const repoRoot of listWorkspaceRepos(workspaceRoot)) {
    const sdksDir = path.join(repoRoot, 'sdks');
    if (!fs.existsSync(sdksDir)) continue;
    for (const family of fs.readdirSync(sdksDir, { withFileTypes: true })) {
      if (!family.isDirectory()) continue;
      const familyRoot = path.join(sdksDir, family.name);
      for (const entry of fs.readdirSync(familyRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.endsWith('-typescript')) continue;
        const typescriptRoot = path.join(familyRoot, entry.name);
        const packageJsonPath = path.join(typescriptRoot, 'package.json');
        const facadePath = path.join(typescriptRoot, 'src/index.ts');
        if (!fs.existsSync(packageJsonPath) || fs.existsSync(facadePath)) continue;
        const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        if (!String(pkg.name ?? '').startsWith('@sdkwork/')) continue;
        fs.mkdirSync(path.dirname(facadePath), { recursive: true });
        const generated = detectGeneratedContract(typescriptRoot);
        fs.writeFileSync(facadePath, facadeBodyForConsumer(String(pkg.name), generated), 'utf8');
        ensurePackageExports(packageJsonPath);
        created.push(facadePath);
      }
    }
  }
  return created;
}
