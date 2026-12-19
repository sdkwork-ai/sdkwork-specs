#!/usr/bin/env node

/**
 * Render an OEM release runtime environment directly from one binding.
 *
 * Authority: `OEM_DEPLOYMENT_SPEC.md` §5 and
 * `OEM_SURFACE_CONFIG_SPEC.md` §5.
 *
 * The canonical checked-in topology profiles are developer/runtime carriers
 * for one selected OEM at a time. A release package must not switch OEM by
 * rewriting those tracked carriers. This tool therefore resolves the explicit
 * domain through the shared binding resolver and returns the binding-owned
 * values for each canonical profile without reading or writing a resolved
 * topology profile.
 */

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  oemBindingEnvironmentValues,
  readMaterialization,
  readTopologySpec,
  resolveReleaseOem,
} from './oem-binding.mjs';

export const OEM_RELEASE_ENVIRONMENTS = Object.freeze([
  'development',
  'test',
  'staging',
  'demo',
  'production',
]);

export const OEM_RELEASE_DEPLOYMENT_PROFILES = Object.freeze(['standalone', 'cloud']);

function trim(value) {
  return String(value ?? '').trim();
}

function sortedRecord(values) {
  return Object.fromEntries(
    Object.keys(values)
      .sort()
      .map((key) => [key, String(values[key] ?? '')]),
  );
}

/**
 * Resolve one explicit OEM domain and render binding-owned runtime values.
 *
 * @param {{ rootDir?: string, domain?: string, env?: NodeJS.ProcessEnv }} options
 * @returns {{
 *   schemaVersion: number,
 *   kind: string,
 *   oem: { key: string, domain: string, bindingPath: string, bindingSha256: string },
 *   profiles: Record<string, Record<string, string>>
 * }}
 */
export function renderOemReleaseEnvironment({
  rootDir = process.cwd(),
  domain = '',
  env = process.env,
} = {}) {
  const root = path.resolve(rootDir);
  const selected = resolveReleaseOem({
    rootDir: root,
    domain: trim(domain) || trim(env?.SDKWORK_OEM_DOMAIN),
    env: { ...env, SDKWORK_OEM: '', SDKWORK_OEM_DOMAIN: '' },
  });
  const topologySpec = readTopologySpec(root);
  const materialization = readMaterialization(root);
  const profiles = {};
  for (const deploymentProfile of OEM_RELEASE_DEPLOYMENT_PROFILES) {
    for (const environment of OEM_RELEASE_ENVIRONMENTS) {
      const profileId = `${deploymentProfile}.${environment}`;
      profiles[profileId] = sortedRecord(oemBindingEnvironmentValues(
        selected.binding,
        profileId,
        { topologySpec, materialization },
      ));
    }
  }
  return {
    schemaVersion: 1,
    kind: 'sdkwork.oem.release-environment',
    oem: {
      key: selected.key,
      domain: selected.binding.brand.primaryDomain,
      bindingPath: path.relative(root, selected.bindingPath).replaceAll('\\', '/'),
      bindingSha256: selected.digest,
    },
    profiles,
  };
}

function parseArgs(argv) {
  const options = { root: process.cwd(), oemDomain: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') continue;
    if (token === '--root' || token === '--oem-domain') {
      const value = trim(argv[index + 1]);
      if (!value) {
        throw new Error(`${token} requires a value.`);
      }
      options[token === '--oem-domain' ? 'oemDomain' : 'root'] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported OEM release-env option: ${token}`);
  }
  return options;
}

function runCli() {
  const options = parseArgs(process.argv.slice(2));
  const rendered = renderOemReleaseEnvironment({
    rootDir: options.root,
    domain: options.oemDomain,
  });
  process.stdout.write(`${JSON.stringify(rendered, null, 2)}\n`);
}

const entryPath = fileURLToPath(import.meta.url);
if (path.resolve(process.argv[1] ?? '') === entryPath) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
