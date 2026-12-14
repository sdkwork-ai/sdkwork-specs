#!/usr/bin/env node

/**
 * Validate the brand domain family registry and prove every derived surface
 * follows it (OEM_DEPLOYMENT_SPEC.md §2.1, §9).
 *
 * Checks:
 *   - `etc/brand-domains.json` matches its schema and the framework registry;
 *   - the deployment index's `cloudApiBaseUrl` family and the topology
 *     `cloudPublicHosts` families are aligned to the declared order;
 *   - the topology declares no base domain outside the registry;
 *   - when `etc/oem/` exists, the selected binding's primary domain is the
 *     registry's primary and every binding stays inside the family.
 *
 * Usage:
 *   node <sdkwork-specs>/tools/check-brand-domains.mjs --root <repository>
 *   node <sdkwork-specs>/tools/check-brand-domains.mjs --root <repository> --json
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  BRAND_DOMAINS_RELATIVE_PATH,
  customerManagedBaseDomains,
  loadBrandDomains,
  validateBrandDomains,
} from './brand-domains.mjs';
import { alignBrandDomains } from './align-brand-domains.mjs';
import { baseDomainFromHost } from './webserver/host-registry.mjs';

function parseArgs(argv) {
  const options = { root: process.cwd(), json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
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
    throw new Error(`Unsupported brand domain check option: ${token}`);
  }
  options.root = path.resolve(options.root);
  return options;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function topologyPathFor(root, deployment) {
  const relative = String(deployment?.topology ?? '../specs/topology.spec.json').trim();
  return path.resolve(root, 'etc', relative);
}

function checkTopologyBaseCoverage(root, deployment, registry, failures) {
  const topologyPath = topologyPathFor(root, deployment);
  if (!existsSync(topologyPath)) return;
  const topology = readJson(topologyPath);
  const registered = new Set(registry.bases);
  // Customer-managed OEM domains are declared by the deployment/binding, not by
  // the family registry; a topology host on one of them is legal (§2.1).
  const customerManaged = new Set(customerManagedBaseDomains(root));
  for (const [surfaceId, surface] of Object.entries(topology.cloudPublicHosts ?? {})) {
    const hosts = [
      ...(Array.isArray(surface?.httpHosts) ? surface.httpHosts : []),
      ...(typeof surface?.httpHost === 'string' && surface.httpHost ? [surface.httpHost] : []),
    ];
    for (const host of hosts) {
      const base = baseDomainFromHost(host);
      if (!base || (!registered.has(base) && !customerManaged.has(base))) {
        failures.push({
          scope: 'topology',
          file: path.relative(root, topologyPath).replaceAll('\\', '/'),
          key: `cloudPublicHosts["${surfaceId}"]`,
          reason: `host ${host} uses base domain ${base ?? '<none>'} outside ${BRAND_DOMAINS_RELATIVE_PATH} `
            + 'and outside the declared customer-managed domains',
        });
      }
    }
  }
}

function checkOemBindings(root, registry, failures) {
  const catalogPath = path.join(root, 'etc', 'oem', 'oem.catalog.json');
  if (!existsSync(catalogPath)) return;
  const catalog = readJson(catalogPath);
  const registered = new Set(registry.bases);
  for (const [key, entry] of Object.entries(catalog.oems ?? {})) {
    const bindingPath = path.join(root, 'etc', 'oem', String(entry?.binding ?? ''));
    if (!existsSync(bindingPath)) continue;
    const binding = readJson(bindingPath);
    const primaryDomain = String(binding?.brand?.primaryDomain ?? '').trim();
    const domainClass = String(binding?.brand?.domainClass ?? 'family').trim() || 'family';
    if (domainClass === 'customer-managed') {
      // The customer's own registrable domain is not a family member: it stays
      // out of the family registry and is validated as a customer-managed host
      // alias instead (`OEM_DEPLOYMENT_SPEC.md` §2.1, `CORS_SPEC.md` §5.2).
      if (primaryDomain && registered.has(primaryDomain)) {
        failures.push({
          scope: 'oem',
          file: path.relative(root, bindingPath).replaceAll('\\', '/'),
          key: 'brand.primaryDomain',
          reason: `customer-managed ${primaryDomain} must not be listed in ${BRAND_DOMAINS_RELATIVE_PATH}`,
        });
      }
      // A repository that declares its customer-managed bases locally is the
      // complete onboarding declaration (`OEM_DEPLOYMENT_SPEC.md` §2.5); a
      // binding outside that declaration is drift.
      if (primaryDomain && registry.customerManaged.length > 0 && !registry.customerManaged.includes(primaryDomain)) {
        failures.push({
          scope: 'oem',
          file: path.relative(root, bindingPath).replaceAll('\\', '/'),
          key: 'brand.primaryDomain',
          reason: `customer-managed ${primaryDomain} is not declared in ${BRAND_DOMAINS_RELATIVE_PATH} customerManaged`,
        });
      }
      continue;
    }
    if (primaryDomain && !registered.has(primaryDomain)) {
      failures.push({
        scope: 'oem',
        file: path.relative(root, bindingPath).replaceAll('\\', '/'),
        key: 'brand.primaryDomain',
        reason: `${primaryDomain} is outside ${BRAND_DOMAINS_RELATIVE_PATH}`,
      });
    }
    if (key === catalog.default && primaryDomain && primaryDomain !== registry.primary) {
      failures.push({
        scope: 'oem',
        file: path.relative(root, bindingPath).replaceAll('\\', '/'),
        key: 'brand.primaryDomain',
        reason: `default binding declares ${primaryDomain} but ${BRAND_DOMAINS_RELATIVE_PATH} declares ${registry.primary}`,
      });
    }
    for (const [environment, environments] of Object.entries(binding?.environments ?? {})) {
      const origin = String(environments?.apiBaseUrl ?? '').trim();
      if (!origin) continue;
      let base = null;
      try {
        base = baseDomainFromHost(new URL(origin).hostname);
      } catch {
        base = null;
      }
      if (!base || !registered.has(base)) {
        failures.push({
          scope: 'oem',
          file: path.relative(root, bindingPath).replaceAll('\\', '/'),
          key: `environments.${environment}.apiBaseUrl`,
          reason: `${origin} is outside ${BRAND_DOMAINS_RELATIVE_PATH}`,
        });
      }
    }
  }
}

/**
 * Check the registry and its derived surfaces.
 * @param options - repository root
 * @returns the report; `failures` empty means conformant
 */
export function checkBrandDomains({ root = process.cwd() } = {}) {
  const rootDir = path.resolve(root);
  const failures = [];
  const registry = loadBrandDomains(rootDir);
  if (!registry) {
    return {
      root: rootDir,
      skipped: true,
      reason: `${BRAND_DOMAINS_RELATIVE_PATH} is absent; the repository declares no brand domain order`,
      failures,
    };
  }

  let normalized;
  try {
    normalized = validateBrandDomains(registry);
  } catch (error) {
    failures.push({ scope: 'registry', file: BRAND_DOMAINS_RELATIVE_PATH, reason: error instanceof Error ? error.message : String(error) });
    return { root: rootDir, skipped: false, primary: null, failures };
  }

  const drift = alignBrandDomains({ root: rootDir, write: false });
  for (const change of drift.changed ?? []) {
    failures.push({
      scope: 'alignment',
      file: change.file,
      key: change.key,
      reason: `does not follow ${BRAND_DOMAINS_RELATIVE_PATH} (primary ${normalized.primary}); run align-brand-domains.mjs --write`,
    });
  }

  const deploymentPath = path.join(rootDir, 'etc', 'sdkwork.deployment.config.json');
  if (existsSync(deploymentPath)) {
    checkTopologyBaseCoverage(rootDir, readJson(deploymentPath), normalized, failures);
  }
  checkOemBindings(rootDir, normalized, failures);

  return {
    root: rootDir,
    skipped: false,
    primary: normalized.primary,
    bases: normalized.bases,
    failures,
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = checkBrandDomains({ root: options.root });
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.skipped) {
    process.stdout.write(`check-brand-domains: skipped (${result.reason})\n`);
  } else if (result.failures.length === 0) {
    process.stdout.write(
      `check-brand-domains: ${result.primary} first across ${result.bases.length} base domain(s)\n`,
    );
  } else {
    process.stdout.write(`check-brand-domains: ${result.failures.length} finding(s)\n`);
    for (const failure of result.failures) {
      const location = [failure.file, failure.key].filter(Boolean).join(' ');
      process.stdout.write(`  [${failure.scope}] ${location}${location ? ': ' : ''}${failure.reason}\n`);
    }
  }
  process.exitCode = result.failures.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
