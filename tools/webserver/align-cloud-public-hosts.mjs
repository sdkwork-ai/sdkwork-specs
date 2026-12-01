#!/usr/bin/env node
// Align specs/topology.spec.json cloudPublicHosts to APP_RUNTIME_TOPOLOGY_NAMING.md §9.
// A repository that declares `etc/brand-domains.json` (OEM_DEPLOYMENT_SPEC.md §2.1)
// orders the base domains with its own brand first; the framework order is the fallback.
import fs from 'node:fs';
import path from 'node:path';

import { alignCloudPublicHosts } from './host-registry.mjs';
import { productionHostsForSurface } from './build-from-topology.mjs';
import { DEFAULT_WORKSPACE_ROOT } from '../lib/workspace-root.mjs';
import {
  BRAND_DOMAINS_RELATIVE_PATH,
  loadBrandDomains,
  orderedBasesForEnvironment,
  validateBrandDomains,
} from '../brand-domains.mjs';
import { DEFAULT_PRODUCT_BASE_DOMAINS } from './host-registry.mjs';

const workspace = path.resolve(process.argv[2] ?? DEFAULT_WORKSPACE_ROOT);
const write = process.argv.includes('--write');

function orderedBasesForModule(moduleRoot) {
  const registry = loadBrandDomains(moduleRoot);
  if (!registry) return DEFAULT_PRODUCT_BASE_DOMAINS;
  try {
    return orderedBasesForEnvironment(validateBrandDomains(registry), 'production');
  } catch (error) {
    console.error(`${path.basename(moduleRoot)}: ${BRAND_DOMAINS_RELATIVE_PATH} is invalid: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return DEFAULT_PRODUCT_BASE_DOMAINS;
  }
}

let scanned = 0;
let changed = 0;

for (const name of fs.readdirSync(workspace)) {
  if (!name.startsWith('sdkwork-')) continue;
  const moduleRoot = path.join(workspace, name);
  const topologyPath = path.join(moduleRoot, 'specs', 'topology.spec.json');
  if (!fs.existsSync(topologyPath)) continue;
  scanned += 1;
  const before = fs.readFileSync(topologyPath, 'utf8');
  const spec = JSON.parse(before);
  alignCloudPublicHosts(spec, { baseDomains: orderedBasesForModule(moduleRoot) });
  const after = `${JSON.stringify(spec, null, 2)}\n`;
  if (after !== before) {
    changed += 1;
    if (write) fs.writeFileSync(topologyPath, after);
    else console.log(`would-update ${name}`);
  }
}

console.log(`align-cloud-public-hosts: ${scanned} topology file(s), ${changed} ${write ? 'updated' : 'pending (--write to apply)'}`);
