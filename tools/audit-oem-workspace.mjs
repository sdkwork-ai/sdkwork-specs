#!/usr/bin/env node

/**
 * Workspace-wide OEM readiness audit (OEM_DEPLOYMENT_SPEC.md §2.2, §9).
 *
 * Every checkout under the workspace root is classified and checked:
 *
 *   - `oem-hosting`    — carries `etc/oem/oem.catalog.json`; the catalog, every
 *                        binding, the brand-domain family and the customer-
 *                        managed domains are validated as one set.
 *   - `application`    — deployable application root without an OEM catalog; it
 *                        is a single-identity installation today, so the report
 *                        states that OEM support is absent and flags a
 *                        multi-brand family that has not been onboarded.
 *   - `infrastructure` — platform module (gateway, webserver, IAM, framework...);
 *                        it consumes the selected OEM from the deployment, so it
 *                        MUST NOT carry a per-customer catalog.
 *
 * The audit is advisory by default: findings are reported, and `--strict` makes
 * errors fail the command so a release pipeline can gate on them. Per-module
 * authorities stay `check-oem-binding-standard.mjs`, `check-brand-domains.mjs`
 * and `audit-browser-workspace.mjs`.
 *
 * Usage:
 *   node <sdkwork-specs>/tools/audit-oem-workspace.mjs --workspace <root>
 *   node <sdkwork-specs>/tools/audit-oem-workspace.mjs --root <module>
 *   node <sdkwork-specs>/tools/audit-oem-workspace.mjs --workspace <root> --json
 *   node <sdkwork-specs>/tools/audit-oem-workspace.mjs --workspace <root> --strict
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  BRAND_DOMAINS_RELATIVE_PATH,
  customerManagedBaseDomains,
  loadBrandDomains,
  validateBrandDomains,
} from './brand-domains.mjs';
import {
  OEM_CATALOG_RELATIVE_PATH,
  OEM_ENVIRONMENTS,
  loadOemBinding,
  loadOemCatalog,
  validateOemCatalogSet,
} from './oem-binding.mjs';
import { verifyOemSurfaceConfigSetIntegrity } from './oem-surface-config.mjs';
import { DEFAULT_PRODUCT_BASE_DOMAINS } from './webserver/host-registry.mjs';

const DEPLOYMENT_INDEX = path.join('etc', 'sdkwork.deployment.config.json');
const MANIFEST = 'agent.app.config.json';
const BROWSER_ENV_DIRS = ['etc/browser', 'config/browser'];
const APP_DIR = 'apps';

function parseArgs(argv) {
  const options = { workspace: '', root: '', json: false, strict: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--json') {
      options.json = true;
      continue;
    }
    if (token === '--strict') {
      options.strict = true;
      continue;
    }
    if (token === '--workspace' || token === '--root') {
      const value = String(argv[index + 1] ?? '').trim();
      if (!value) throw new Error(`${token} requires a value.`);
      options[token.slice(2)] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported OEM audit option: ${token}`);
  }
  if (!options.workspace && !options.root) {
    throw new Error('declare --workspace <root> or --root <module>.');
  }
  return options;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

function moduleDirs(options) {
  if (options.root) {
    return [path.resolve(options.root)];
  }
  const workspace = path.resolve(options.workspace);
  return readdirSync(workspace, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('sdkwork-'))
    .map((entry) => path.join(workspace, entry.name))
    .sort();
}

function browserEnvDir(moduleDir) {
  for (const relative of BROWSER_ENV_DIRS) {
    const candidate = path.join(moduleDir, relative);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function hasDirectory(moduleDir, relative) {
  return existsSync(path.join(moduleDir, relative));
}

function classify(moduleDir) {
  if (existsSync(path.join(moduleDir, OEM_CATALOG_RELATIVE_PATH))) return 'oem-hosting';
  const hasBrowserSurface = browserEnvDir(moduleDir) !== null;
  const deployable = existsSync(path.join(moduleDir, MANIFEST));
  if (deployable && (hasBrowserSurface || hasDirectory(moduleDir, APP_DIR))) return 'application';
  return 'infrastructure';
}

function findBrowserAppRoots(moduleDir) {
  const roots = [];
  const appsDir = path.join(moduleDir, APP_DIR);
  if (!existsSync(appsDir)) return roots;
  for (const entry of readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(appsDir, entry.name);
    if (browserEnvDir(candidate) !== null) roots.push(candidate);
  }
  return roots;
}

function runtimeEnvironments(appRoot) {
  const envDir = browserEnvDir(appRoot);
  if (!envDir) return [];
  return readdirSync(envDir)
    .filter((name) => /^runtime-env\.[a-z]+\.[a-z]+\.json$/u.test(name))
    .map((name) => name.replace(/^runtime-env\./u, '').replace(/\.json$/u, ''))
    .sort();
}

function finding(level, scope, message) {
  return { level, scope, message };
}

function auditOemHosting(moduleDir, findings) {
  const catalog = loadOemCatalog(moduleDir);
  let set;
  try {
    set = validateOemCatalogSet(moduleDir);
  } catch (error) {
    findings.push(finding('error', 'oem', error instanceof Error ? error.message : String(error)));
    return { oems: Object.keys(catalog.oems ?? {}) };
  }
  const registry = loadBrandDomains(moduleDir);
  let familyBases = new Set();
  if (registry) {
    try {
      familyBases = new Set(validateBrandDomains(registry).bases);
    } catch (error) {
      findings.push(finding('error', 'brand-domains', error instanceof Error ? error.message : String(error)));
    }
  }
  const customerManaged = new Set(customerManagedBaseDomains(moduleDir));
  const releaseEnabled = [];
  const staged = [];
  for (const [key, binding] of set.bindings) {
    const domainClass = String(binding.brand?.domainClass ?? 'family').trim() || 'family';
    const primaryDomain = String(binding.brand?.primaryDomain ?? '').trim();
    if (binding.release?.enabled === false) staged.push(key);
    else releaseEnabled.push(key);
    if (domainClass === 'customer-managed') {
      if (familyBases.has(primaryDomain)) {
        findings.push(finding(
          'error',
          key,
          `customer-managed ${primaryDomain} is listed in ${BRAND_DOMAINS_RELATIVE_PATH}; `
            + 'a customer-managed domain must stay out of the family registry',
        ));
      }
      if (!customerManaged.has(primaryDomain)) {
        findings.push(finding(
          'warning',
          key,
          `customer-managed ${primaryDomain} is not derived from the deployment host declaration; `
            + 'declaring it in the binding is the authority, but the deployment index should agree',
        ));
      }
    }
    if (domainClass === 'family' && registry && !familyBases.has(primaryDomain)) {
      findings.push(finding(
        'error',
        key,
        `family binding declares ${primaryDomain} outside ${BRAND_DOMAINS_RELATIVE_PATH}`,
      ));
    }
    const missingLifecycles = OEM_ENVIRONMENTS.filter((environment) => !binding.environments?.[environment]);
    if (missingLifecycles.length > 0) {
      findings.push(finding('error', key, `binding omits lifecycle(s) ${missingLifecycles.join(', ')}`));
    }
  }
  if (releaseEnabled.length === 0) {
    findings.push(finding('warning', 'oem', 'no release-enabled binding; the repository ships no OEM build yet'));
  }
  for (const key of releaseEnabled) {
    try {
      verifyOemSurfaceConfigSetIntegrity({
        rootDir: moduleDir,
        domain: set.bindings.get(key).brand.primaryDomain,
      });
    } catch (error) {
      findings.push(finding(
        'error',
        key,
        `OEM surface-config set is incomplete for release-enabled binding: `
          + `${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }
  const agentsPath = path.join(moduleDir, 'AGENTS.md');
  if (!existsSync(agentsPath)
    || !readFileSync(agentsPath, 'utf8').includes('SDKWORK-OEM-DEPLOYMENT-STANDARD')) {
    findings.push(finding(
      'error',
      'agents',
      'OEM-hosting module AGENTS.md must carry the SDKWORK-OEM-DEPLOYMENT-STANDARD block; '
        + 'run sdkwork-specs/tools/sync-agent-oem-standard.mjs --root . --apply.',
    ));
  }
  const packageWorkflow = path.join(moduleDir, '.github', 'workflows', 'package.yml');
  if (existsSync(packageWorkflow)
    && !readFileSync(packageWorkflow, 'utf8').includes('oem_domain')) {
    findings.push(finding(
      'error',
      'workflow',
      '.github/workflows/package.yml must declare and forward the oem_domain input for an '
        + 'OEM-hosting module (GITHUB_WORKFLOW_SPEC.md).',
    ));
  }
  if (releaseEnabled.length > 1) {
    findings.push(finding(
      'info',
      'oem',
      `${releaseEnabled.length} release-enabled bindings (${releaseEnabled.join(', ')}); `
        + 'each release build selects exactly one',
    ));
  }
  if (staged.length > 0) {
    findings.push(finding('info', 'oem', `staged binding(s) ${staged.join(', ')} are authored but not shippable`));
  }
  if (Object.prototype.hasOwnProperty.call(catalog.oems, catalog.default)
    && staged.includes(catalog.default)
    && releaseEnabled.length > 0) {
    findings.push(finding(
      'warning',
      'oem',
      `catalog default ${catalog.default} is staged; a build without --oem-domain/SDKWORK_OEM_DOMAIN cannot be released`,
    ));
  }
  return { default: catalog.default, oems: Object.keys(catalog.oems), releaseEnabled, staged };
}

function auditApplication(moduleDir, findings) {
  const registry = loadBrandDomains(moduleDir);
  let bases = [];
  if (registry) {
    try {
      const family = validateBrandDomains(registry);
      bases = family.bases;
      if (family.bases.length > 1) {
        findings.push(finding(
          'warning',
          'brand-domains',
          `single-identity application serves ${family.bases.length} brand bases; `
            + 'onboard an etc/oem catalog to make the brand selectable (OEM_DEPLOYMENT_SPEC.md §10.1)',
        ));
      }
    } catch (error) {
      findings.push(finding('error', 'brand-domains', error instanceof Error ? error.message : String(error)));
    }
  }
  const appRoots = findBrowserAppRoots(moduleDir);
  for (const appRoot of appRoots) {
    const profiles = runtimeEnvironments(appRoot);
    if (profiles.length === 0) {
      findings.push(finding(
        'warning',
        path.relative(moduleDir, appRoot).replaceAll('\\', '/'),
        'browser app declares no runtime-env profile; it cannot name the selected deployment origin',
      ));
      continue;
    }
    const names = new Set(profiles);
    const missing = [];
    for (const deploymentProfile of ['standalone', 'cloud']) {
      for (const environment of OEM_ENVIRONMENTS) {
        const profileId = `${deploymentProfile}.${environment}`;
        if (!names.has(profileId)) missing.push(profileId);
      }
    }
    if (missing.length > 0 && missing.length < 10) {
      findings.push(finding(
        'info',
        path.relative(moduleDir, appRoot).replaceAll('\\', '/'),
        `declares ${profiles.length}/10 runtime-env profiles; a reduced matrix must be declared in ${DEPLOYMENT_INDEX}`,
      ));
    }
  }
  if (existsSync(path.join(moduleDir, DEPLOYMENT_INDEX))) {
    try {
      readJson(path.join(moduleDir, DEPLOYMENT_INDEX));
    } catch (error) {
      findings.push(finding('error', DEPLOYMENT_INDEX, `not valid JSON: ${error.message}`));
    }
  } else if (appRoots.length > 0) {
    findings.push(finding('error', DEPLOYMENT_INDEX, 'missing; browser app roots need a deployment index'));
  }
  return { bases, browserApps: appRoots.length };
}

function auditInfrastructure(moduleDir, findings) {
  if (existsSync(path.join(moduleDir, OEM_CATALOG_RELATIVE_PATH))) {
    findings.push(finding(
      'warning',
      'oem',
      'an infrastructure module carries a per-customer OEM catalog; the platform consumes the '
        + 'selected binding from the deployment instead (OEM_DEPLOYMENT_SPEC.md §4)',
    ));
  }
  return {};
}

function auditModule(moduleDir) {
  const name = path.basename(moduleDir);
  const kind = classify(moduleDir);
  const findings = [];
  let details = {};
  if (kind === 'oem-hosting') {
    details = auditOemHosting(moduleDir, findings);
  } else if (kind === 'application') {
    details = auditApplication(moduleDir, findings);
    findings.push(finding(
      'info',
      'oem',
      'single-identity installation: no etc/oem catalog, so the selected OEM comes from the '
        + 'deployment environment',
    ));
  } else {
    details = auditInfrastructure(moduleDir, findings);
  }
  return { name, kind, details, findings };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const modules = moduleDirs(options).map(auditModule);
  const errors = modules.flatMap((module) => module.findings.filter((entry) => entry.level === 'error'));
  const warnings = modules.flatMap((module) => module.findings.filter((entry) => entry.level === 'warning'));
  const counts = { 'oem-hosting': 0, application: 0, infrastructure: 0 };
  for (const module of modules) counts[module.kind] += 1;
  const report = {
    modules,
    summary: {
      modules: modules.length,
      kinds: counts,
      oemHosting: counts['oem-hosting'],
      errors: errors.length,
      warnings: warnings.length,
    },
  };
  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const module of modules) {
      const findings = module.findings.filter((entry) => entry.level !== 'info');
      const marker = module.findings.some((entry) => entry.level === 'error') ? 'FAIL' : 'OK  ';
      process.stdout.write(`${marker} ${module.name} (${module.kind})\n`);
      for (const entry of findings) {
        process.stdout.write(`     [${entry.level}] ${entry.scope}: ${entry.message}\n`);
      }
    }
    process.stdout.write(
      `\nOEM workspace audit: ${modules.length} module(s) — ${counts['oem-hosting']} oem-hosting, `
        + `${counts.application} application, ${counts.infrastructure} infrastructure; `
        + `${errors.length} error(s), ${warnings.length} warning(s)\n`,
    );
  }
  if (options.strict && errors.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`audit-oem-workspace: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
