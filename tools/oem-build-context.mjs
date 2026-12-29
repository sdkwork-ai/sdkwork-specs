#!/usr/bin/env node

/**
 * Prepare or verify the complete OEM build context for one selected domain.
 *
 * Authority: `OEM_SURFACE_CONFIG_SPEC.md`.
 *
 * Sequence:
 *   1. resolve the release-enabled binding by explicit OEM domain;
 *   2. materialize the resolved topology profiles from the binding;
 *   3. materialize the canonical client-env carriers from those profiles;
 *   4. materialize the domain-named OEM surface-config set.
 *
 * `--check` performs the same three comparisons without rewriting any file.
 * A release lane must pass `--oem-domain` explicitly; the catalog default is
 * never consulted.
 */

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { materializeClientEnv } from './materialize-client-env.mjs';
import { materializeOemSurfaceConfigs } from './oem-surface-config.mjs';
import { materializeTopologyEnv } from './materialize-topology-env.mjs';
import { OEM_DOMAIN_ENV, resolveReleaseOem } from './oem-binding.mjs';

function trim(value) {
  return String(value ?? '').trim();
}

function parseArgs(argv) {
  const options = { root: process.cwd(), oemDomain: '', check: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') {
      continue;
    }
    if (token === '--check') {
      options.check = true;
      continue;
    }
    if (token === '--root' || token === '--oem-domain') {
      const value = trim(argv[index + 1]);
      if (!value) {
        throw new Error(`${token} requires a value.`);
      }
      options[token === '--oem-domain' ? 'oemDomain' : 'root'] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported OEM build-context option: ${token}`);
  }
  return options;
}

export function prepareOemBuildContext({
  rootDir = process.cwd(),
  oemDomain = '',
  surfaceIds = [],
  env = process.env,
  check = false,
} = {}) {
  const root = path.resolve(rootDir);
  const domain = trim(oemDomain) || trim(env?.[OEM_DOMAIN_ENV]);
  const selectedOem = resolveReleaseOem({ rootDir: root, domain, env });
  const surfaces = Array.isArray(surfaceIds)
    ? surfaceIds.map((value) => trim(value)).filter(Boolean)
    : [];
  const topology = materializeTopologyEnv({
    root,
    oemDomain: domain,
    check,
  });
  const carriers = materializeClientEnv({
    rootDir: root,
    oemDomain: domain,
    check,
    env,
    ...(surfaces.length > 0 ? { surfaces } : {}),
  });
  const surfaceConfigs = materializeOemSurfaceConfigs({
    rootDir: root,
    oemDomain: domain,
    env,
    check,
  });
  return {
    key: selectedOem.key,
    domain: selectedOem.binding.brand.primaryDomain,
    digest: selectedOem.digest,
    topologyFiles: topology.length,
    carrierFiles: carriers.length,
    ...(surfaces.length > 0 ? { surfaceIds: surfaces } : {}),
    surfaceConfig: surfaceConfigs,
  };
}

function runCli() {
  const options = parseArgs(process.argv.slice(2));
  const result = prepareOemBuildContext({
    rootDir: options.root,
    oemDomain: options.oemDomain,
    check: options.check,
  });
  console.log(
    `OEM build context ${options.check ? 'verified' : 'prepared'} for ${result.domain} (${result.key}): `
    + `${result.topologyFiles} topology profiles, ${result.carrierFiles} client carriers, `
    + `${result.surfaceConfig.fileCount} domain surface configs.`,
  );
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
