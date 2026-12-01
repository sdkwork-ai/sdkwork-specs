#!/usr/bin/env node

/**
 * Align the repository's derived domain surfaces to `etc/brand-domains.json`
 * (OEM_DEPLOYMENT_SPEC.md §2.1).
 *
 * The registry is the ordering authority. This tool rewrites, for every
 * lifecycle, the deployment index's `cloudApiBaseUrl` family and the topology
 * `cloudPublicHosts` host families so the application's own brand is first.
 * Membership is never changed: a host that is not a registered base domain is
 * left where it is.
 *
 * Usage:
 *   node <sdkwork-specs>/tools/align-brand-domains.mjs --root <repository>
 *   node <sdkwork-specs>/tools/align-brand-domains.mjs --root <repository> --write
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  BRAND_DOMAINS_RELATIVE_PATH,
  cloudApiOriginsForEnvironment,
  loadBrandDomains,
  orderedBasesForEnvironment,
  validateBrandDomains,
} from './brand-domains.mjs';
import { baseDomainFromHost } from './webserver/host-registry.mjs';

function parseArgs(argv) {
  const options = { root: process.cwd(), write: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--write') {
      options.write = true;
      continue;
    }
    if (token === '--json') {
      options.json = true;
      continue;
    }
    if (token === '--root') {
      const value = String(argv[index + 1] ?? '').trim();
      if (!value) throw new Error('--root requires a value');
      options.root = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported brand domain alignment option: ${token}`);
  }
  options.root = path.resolve(options.root);
  return options;
}

function readText(filePath) {
  return readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, '');
}

function writeJsonIfChanged(filePath, before, value) {
  const after = `${JSON.stringify(value, null, 2)}\n`;
  if (after === before) return false;
  writeFileSync(filePath, after, 'utf8');
  return true;
}

function reorderHostsByBases(hosts, orderedBases) {
  if (!Array.isArray(hosts) || hosts.length < 2) return hosts;
  const rank = new Map(orderedBases.map((base, index) => [base, index]));
  return hosts
    .map((host, index) => ({ host, index, rank: rank.get(baseDomainFromHost(host)) ?? Number.MAX_SAFE_INTEGER }))
    .sort((left, right) => (left.rank - right.rank) || (left.index - right.index))
    .map((entry) => entry.host);
}

function alignTopologyFamilies(spec, registry) {
  const changed = [];
  const productionOrder = orderedBasesForEnvironment(registry, 'production');
  const envOrders = new Map(
    ['development', 'test', 'staging', 'demo', 'production']
      .map((environment) => [environment, orderedBasesForEnvironment(registry, environment)]),
  );
  for (const [surfaceId, surface] of Object.entries(spec?.cloudPublicHosts ?? {})) {
    if (!surface || typeof surface !== 'object') continue;
    const baseline = surface.httpHosts;
    if (Array.isArray(baseline)) {
      const ordered = reorderHostsByBases(baseline, productionOrder);
      if (ordered.some((host, index) => host !== baseline[index])) {
        surface.httpHosts = ordered;
        changed.push({ surface: surfaceId, key: 'httpHosts' });
      }
    }
    for (const [environment, entry] of Object.entries(surface.environments ?? {})) {
      if (!Array.isArray(entry?.httpHosts) || entry.httpHosts.length < 2) continue;
      const order = envOrders.get(environment);
      if (!order) continue;
      const ordered = reorderHostsByBases(entry.httpHosts, order);
      if (ordered.some((host, index) => host !== entry.httpHosts[index])) {
        entry.httpHosts = ordered;
        changed.push({ surface: surfaceId, key: `environments.${environment}.httpHosts` });
      }
    }
  }
  return changed;
}

/**
 * Compute (and optionally write) the aligned domain surfaces.
 * @param options - repository root and write flag
 * @returns what changed
 */
export function alignBrandDomains({ root = process.cwd(), write = false } = {}) {
  const rootDir = path.resolve(root);
  const registry = loadBrandDomains(rootDir);
  if (!registry) {
    return {
      status: 'skipped',
      root: rootDir,
      reason: `${BRAND_DOMAINS_RELATIVE_PATH} is absent; the repository declares no brand domain order`,
      changed: [],
    };
  }
  const normalized = validateBrandDomains(registry);

  const deploymentPath = path.join(rootDir, 'etc', 'sdkwork.deployment.config.json');
  if (!existsSync(deploymentPath)) {
    throw new Error(`repository deployment config is missing: ${deploymentPath}`);
  }
  const deploymentBefore = readText(deploymentPath);
  const deployment = JSON.parse(deploymentBefore);
  const changed = [];
  for (const environment of Object.keys(deployment.environments ?? {})) {
    const entry = deployment.environments[environment];
    if (!entry || typeof entry.cloudApiBaseUrl !== 'string' || entry.cloudApiBaseUrl.trim() === '') continue;
    const current = entry.cloudApiBaseUrl.split(';').map((value) => value.trim()).filter(Boolean);
    const expected = cloudApiOriginsForEnvironment(normalized, environment);
    if (current.length === expected.length && current.every((value, index) => value === expected[index])) {
      continue;
    }
    entry.cloudApiBaseUrl = expected.join(';');
    changed.push({ file: path.relative(rootDir, deploymentPath), key: `environments.${environment}.cloudApiBaseUrl` });
  }

  const topologyRelative = String(deployment.topology ?? '../specs/topology.spec.json').trim();
  const topologyPath = path.resolve(path.dirname(deploymentPath), topologyRelative);
  let topologyBefore = null;
  let topologyChanges = [];
  if (existsSync(topologyPath)) {
    topologyBefore = readText(topologyPath);
    const topology = JSON.parse(topologyBefore);
    topologyChanges = alignTopologyFamilies(topology, normalized);
    for (const change of topologyChanges) {
      changed.push({
        file: path.relative(rootDir, topologyPath),
        key: `cloudPublicHosts["${change.surface}"].${change.key}`,
      });
    }
  }

  if (write) {
    writeJsonIfChanged(deploymentPath, deploymentBefore, deployment);
    if (topologyBefore !== null) {
      const topology = JSON.parse(topologyBefore);
      alignTopologyFamilies(topology, normalized);
      writeJsonIfChanged(topologyPath, topologyBefore, topology);
    }
  }

  return {
    status: changed.length === 0 ? 'aligned' : write ? 'written' : 'pending',
    root: rootDir,
    registry: BRAND_DOMAINS_RELATIVE_PATH,
    primary: normalized.primary,
    changed,
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = alignBrandDomains({ root: options.root, write: options.write });
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.status === 'skipped') {
    process.stdout.write(`align-brand-domains: skipped (${result.reason})\n`);
  } else {
    const verb = options.write ? 'written' : 'pending (--write to apply)';
    process.stdout.write(
      `align-brand-domains: primary ${result.primary}, ${result.changed.length} ${verb}\n`,
    );
    for (const change of result.changed) {
      process.stdout.write(`  ${change.file} ${change.key}\n`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
