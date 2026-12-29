#!/usr/bin/env node

/**
 * Workspace-wide OEM access-token generation and fast application discovery.
 *
 * Authority: `APP_ACCESS_TOKEN_SPEC.md` §9, `OEM_DEPLOYMENT_SPEC.md` §7,
 * `OEM_SURFACE_CONFIG_SPEC.md`, and `IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2.
 *
 * One invocation discovers every `sdkwork-*` module's application roots and
 * per-module `etc/oem` catalog, builds the `(module, OEM binding)` task graph
 * for the explicitly selected OEM domains, and runs the standard artifact
 * generators in-process:
 *
 * - `public`: `oem-build-context.mjs` materializes topology/client carriers and
 *   the domain-named surface-config set (deterministic `alg:none` public tokens;
 *   no developer required);
 * - `runtime`: `oem-access-token-refresh.mjs` exchanges a domain-local developer
 *   session for signed runtime tokens and writes them to a private directory
 *   outside every checkout (never replaces the public matrix);
 * - `check`: read-only verification of the same build context.
 *
 * Discovery is a single pass over workspace module directories and the two
 * declared manifest locations (`agent.app.config.json`, `apps/*\/agent.app.config.json`);
 * it never walks source trees or `node_modules`. Modules are processed with
 * bounded concurrency; different OEM domains of one module run sequentially so
 * the canonical single-OEM runtime carrier never races. A domain's developer
 * management session is minted once and reused across every module that shares
 * its endpoints and tenant.
 */

import {
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { prepareOemBuildContext } from './oem-build-context.mjs';
import {
  mintOemDeveloperManagementSession,
  refreshOemAccessTokens,
} from './oem-access-token-refresh.mjs';
import {
  loadOemBinding,
  loadOemCatalog,
  normalizeOemDomain,
  OEM_DOMAIN_ENV,
  OEM_ENVIRONMENTS,
  oemBindingDigest,
  oemBindingPath,
} from './oem-binding.mjs';
import { materializeClientEnv } from './materialize-client-env.mjs';
import { materializeTopologyEnv } from './materialize-topology-env.mjs';
import {
  oemSurfaceConfigDirectory,
  verifyOemSurfaceConfigSetIntegrity,
} from './oem-surface-config.mjs';
import { auditAppAccessTokenWorkspace } from './audit-app-access-token-workspace.mjs';
import {
  requireOemDeveloperProfile,
  requireSystemDeveloperIdentity,
} from './lib/oem-developer-profile.mjs';
import { recoverOemDeveloperProfile } from './oem-developer-recovery.mjs';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_WORKSPACE_ROOT = path.resolve(TOOLS_DIR, '..', '..');
export const APP_MANIFEST_FILE = 'agent.app.config.json';
export const CLIENT_ENV_MATERIALIZATION_FILE = path.join('etc', 'client-env.materialization.json');
export const WORKSPACE_TOKEN_STAGES = Object.freeze(['register', 'public', 'runtime', 'check']);
export const DEFAULT_STAGES = Object.freeze(['public']);
const STAGE_ALIASES = Object.freeze({
  all: ['register', 'public', 'runtime'],
  sync: ['register', 'public', 'runtime'],
  materialize: ['public'],
  verify: ['check'],
});
const MODULE_DIRECTORY_PATTERN = /^sdkwork-/u;
const CLIENT_APP_ROOT_PATTERN = /^apps\/[^/]+$/u;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 2;

function trim(value) {
  return String(value ?? '').trim();
}

function isFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirectory(filePath) {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function normalizeList(value) {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => normalizeList(entry));
  }
  return String(value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function normalizeModuleNames(value) {
  return normalizeList(value).map((entry) => path.basename(entry.replace(/[\\/]+$/u, '')));
}

function normalizeRelativeRoot(value) {
  const normalized = trim(value).replaceAll('\\', '/').replace(/^\.\//u, '');
  return normalized || '.';
}

function normalizeAppSelectors(value) {
  return normalizeList(value)
    .map((entry) => normalizeRelativeRoot(entry.replace(/\/+$/u, '')))
    .filter(Boolean);
}

/**
 * Resolve `--app` selectors to the application roots, registration ids, and
 * materialization surfaces of one module.
 *
 * Accepted selectors are a module-qualified application root
 * (`<module>/apps/<surface>`), a bare application root (`apps/<surface>` or
 * `.`), an app key/name, or a surface id. A selector that names another module
 * never matches the current module.
 * @param module - discovered module summary
 * @param selectors - normalized app selectors
 * @returns matched roots/ids/surfaces, or `null` when nothing matches
 */
function matchModuleApps(module, selectors) {
  if (!Array.isArray(selectors) || selectors.length === 0) {
    return null;
  }
  const surfacesByRoot = new Map();
  for (const surface of module.materializationSurfaces ?? []) {
    const root = normalizeRelativeRoot(surface.root);
    if (!surfacesByRoot.has(root)) surfacesByRoot.set(root, []);
    surfacesByRoot.get(root).push(surface);
  }
  const matchedRoots = new Map();
  const matchedSelectors = new Set();
  for (const selector of selectors) {
    const normalized = normalizeRelativeRoot(selector);
    const slash = normalized.indexOf('/');
    const modulePrefix = slash > 0 ? normalized.slice(0, slash) : '';
    if (modulePrefix && MODULE_DIRECTORY_PATTERN.test(modulePrefix) && modulePrefix !== module.name) {
      continue;
    }
    const rest = modulePrefix && modulePrefix === module.name
      ? normalized.slice(slash + 1)
      : normalized;
    const candidates = new Set([normalized, rest]);
    if (rest.startsWith('apps/')) candidates.add(rest.slice('apps/'.length));
    for (const app of module.apps ?? []) {
      const root = normalizeRelativeRoot(app.relativeRoot);
      const surfaces = surfacesByRoot.get(root) ?? [];
      const keys = new Set([
        root,
        normalizeRelativeRoot(app.relativeRoot),
        app.appKey,
        app.appName,
        `${module.name}/${root}`,
      ]);
      if (root === '.') {
        keys.add(module.name);
      } else {
        keys.add(root.slice('apps/'.length));
        keys.add(`${module.name}/${root.slice('apps/'.length)}`);
      }
      for (const surface of surfaces) {
        keys.add(surface.id);
        keys.add(`${module.name}/${surface.id}`);
        keys.add(`${module.name}/${root}`);
        // Surface ids are conventionally `<module>-<surface>`; accepting the
        // suffix matches the readable directory name without requiring the
        // full module prefix.
        if (root !== '.') keys.add(root.split('/').pop());
      }
      if ([...candidates].some((candidate) => candidate && keys.has(candidate))) {
        matchedRoots.set(root, app);
        matchedSelectors.add(selector);
      }
    }
  }
  if (matchedRoots.size === 0) return null;
  const roots = [...matchedRoots.keys()];
  const registrationIds = roots.map((root) => (root === '.' ? module.name : `${module.name}/${root}`));
  const surfaceIds = [];
  for (const root of roots) {
    for (const surface of surfacesByRoot.get(root) ?? []) {
      if (surface.id) surfaceIds.push(surface.id);
    }
  }
  const tokenSurfaceIds = [...new Set(surfaceIds)]
    .filter((id) => (module.tokenSurfaceIds ?? []).includes(id));
  return {
    roots,
    registrationIds,
    surfaceIds: [...new Set(surfaceIds)],
    tokenSurfaceIds,
    matchedSelectors: [...matchedSelectors],
  };
}

function readCanonicalTopologyDomain(moduleRoot) {
  for (const profileId of ['standalone.development.env', 'cloud.production.env']) {
    const filePath = path.join(moduleRoot, 'etc', 'topology', profileId);
    if (!isFile(filePath)) continue;
    try {
      const match = /^SDKWORK_OEM_DOMAIN=(.*)$/mu.exec(readFileSync(filePath, 'utf8'));
      const domain = trim(match?.[1] ?? '').replace(/^["']|["']$/gu, '');
      if (domain) {
        try {
          return normalizeOemDomain(domain);
        } catch {
          return '';
        }
      }
    } catch {
      // unreadable topology is reported by the canonical check when selected
    }
  }
  return '';
}

function readJsonCached(filePath, cache) {
  if (cache.has(filePath)) return cache.get(filePath);
  const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
  cache.set(filePath, parsed);
  return parsed;
}

function defaultConcurrency() {
  const cpus = typeof os.availableParallelism === 'function'
    ? os.availableParallelism()
    : os.cpus().length;
  return Math.min(8, Math.max(2, Math.floor((cpus || 2) / 2)));
}

function normalizeStageList(value) {
  const stages = [];
  for (const raw of normalizeList(value)) {
    const token = raw.toLowerCase();
    if (token === 'all' || token === 'sync' || token === 'materialize' || token === 'verify') {
      stages.push(...STAGE_ALIASES[token]);
      continue;
    }
    if (!WORKSPACE_TOKEN_STAGES.includes(token)) {
      throw new Error(
        `unsupported stage ${JSON.stringify(raw)}; expected one of `
        + `${WORKSPACE_TOKEN_STAGES.join(', ')}, all, sync`,
      );
    }
    stages.push(token);
  }
  return [...new Set(stages)];
}

function orderedStages(stages) {
  const wanted = new Set(stages);
  const ordered = [];
  for (const stage of ['register', 'public', 'check', 'runtime']) {
    if (wanted.has(stage)) ordered.push(stage);
  }
  return ordered;
}

export function parseWorkspaceOemTokenArgs(argv) {
  const options = {
    workspace: DEFAULT_WORKSPACE_ROOT,
    oemDomains: [],
    allOems: false,
    modules: [],
    apps: [],
    environment: 'production',
    deploymentProfile: 'cloud',
    stages: [],
    surfaceIds: [],
    developerProfile: '',
    developerAppId: '',
    outputDir: '',
    concurrency: defaultConcurrency(),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    dryRun: false,
    discover: false,
    coverage: false,
    coverageDeep: false,
    includeSingleIdentity: false,
    activateApps: true,
    developerRecovery: true,
    json: false,
    report: '',
    failFast: false,
    help: false,
  };
  const valueFor = (index, flag) => {
    const value = trim(argv[index + 1]);
    if (!value) throw new Error(`${flag} requires a value.`);
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') continue;
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--all-oems') { options.allOems = true; continue; }
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    if (arg === '--discover' || arg === '--list-apps') { options.discover = true; continue; }
    if (arg === '--coverage' || arg === '--audit-coverage') { options.coverage = true; continue; }
    if (arg === '--coverage-deep' || arg === '--deep') { options.coverage = true; options.coverageDeep = true; continue; }
    if (arg === '--include-single-identity') { options.includeSingleIdentity = true; continue; }
    if (arg === '--no-activate-apps') { options.activateApps = false; continue; }
    if (arg === '--activate-apps') { options.activateApps = true; continue; }
    if (arg === '--no-developer-recovery') { options.developerRecovery = false; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--fail-fast') { options.failFast = true; continue; }
    if (arg === '--sync') { options.stages.push('register', 'public', 'runtime'); continue; }
    if (arg === '--check') { options.stages.push('check'); continue; }
    if (arg === '--workspace') {
      options.workspace = path.resolve(valueFor(index, arg));
      index += 1;
      continue;
    }
    if (arg === '--oem-domain') {
      for (const domain of normalizeList(valueFor(index, arg))) {
        if (domain.toLowerCase() === 'all') {
          throw new Error('--oem-domain all is not a domain selector; use --all-oems to enumerate configured bindings.');
        }
        options.oemDomains.push(normalizeOemDomain(domain));
      }
      index += 1;
      continue;
    }
    if (arg === '--module' || arg === '--modules') {
      options.modules.push(...normalizeModuleNames(valueFor(index, arg)));
      index += 1;
      continue;
    }
    if (arg === '--app' || arg === '--apps' || arg === '--application' || arg === '--applications') {
      options.apps.push(...normalizeAppSelectors(valueFor(index, arg)));
      index += 1;
      continue;
    }
    if (arg === '--environment') {
      options.environment = valueFor(index, arg).toLowerCase();
      index += 1;
      continue;
    }
    if (arg === '--deployment-profile') {
      options.deploymentProfile = valueFor(index, arg).toLowerCase();
      index += 1;
      continue;
    }
    if (arg === '--stage' || arg === '--stages') {
      options.stages.push(...normalizeList(valueFor(index, arg)));
      index += 1;
      continue;
    }
    if (arg === '--surface') {
      options.surfaceIds.push(...normalizeList(valueFor(index, arg)));
      index += 1;
      continue;
    }
    if (arg === '--developer-profile') {
      options.developerProfile = valueFor(index, arg);
      index += 1;
      continue;
    }
    if (arg === '--developer-app-id') {
      options.developerAppId = valueFor(index, arg);
      index += 1;
      continue;
    }
    if (arg === '--output-dir') {
      options.outputDir = valueFor(index, arg);
      index += 1;
      continue;
    }
    if (arg === '--concurrency') {
      const parsed = Number(valueFor(index, arg));
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 64) {
        throw new Error('--concurrency must be an integer between 1 and 64.');
      }
      options.concurrency = parsed;
      index += 1;
      continue;
    }
    if (arg === '--timeout-ms') {
      const parsed = Number(valueFor(index, arg));
      if (!Number.isFinite(parsed) || parsed < 100 || parsed > 120_000) {
        throw new Error('--timeout-ms must be between 100 and 120000.');
      }
      options.timeoutMs = parsed;
      index += 1;
      continue;
    }
    if (arg === '--report') {
      options.report = path.resolve(valueFor(index, arg));
      index += 1;
      continue;
    }
    throw new Error(`Unsupported workspace OEM access-token option: ${arg}`);
  }
  options.oemDomains = [...new Set(options.oemDomains)];
  options.modules = [...new Set(options.modules)];
  options.apps = [...new Set(options.apps)];
  options.stages = options.stages.length > 0
    ? [...new Set(normalizeStageList(options.stages))]
    : [...DEFAULT_STAGES];
  if (!OEM_ENVIRONMENTS.includes(options.environment)) {
    throw new Error(
      `--environment ${JSON.stringify(options.environment)} is not a lifecycle `
      + `(expected one of ${OEM_ENVIRONMENTS.join(', ')})`,
    );
  }
  if (!['standalone', 'cloud'].includes(options.deploymentProfile)) {
    throw new Error('--deployment-profile must be standalone or cloud.');
  }
  return options;
}

/**
 * Fast application discovery for a whole workspace.
 *
 * Performs one directory read at the workspace root and one per module `apps`
 * directory, then reads only declared `agent.app.config.json` files and each
 * module's OEM catalog. Manifests are pre-parsed summaries; nested source trees
 * and dependency directories are never traversed.
 * @param options - workspace root, optional module filter, and shared JSON cache
 * @returns inventory with modules, app roots, and OEM catalog keys
 */
export function discoverWorkspaceApps({
  workspaceRoot = DEFAULT_WORKSPACE_ROOT,
  modules = [],
  jsonCache = new Map(),
} = {}) {
  const root = path.resolve(workspaceRoot);
  if (!isDirectory(root)) {
    throw new Error(`workspace root does not exist: ${root}`);
  }
  const wantedModules = new Set(normalizeModuleNames(modules));
  const entries = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && MODULE_DIRECTORY_PATTERN.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name));
  const discovered = [];
  let appCount = 0;
  let catalogCount = 0;
  const scannedDirectoryCount = entries.length;
  if (wantedModules.size > 0) {
    const found = new Set();
    for (const entry of entries) if (wantedModules.has(entry.name)) found.add(entry.name);
    const missing = [...wantedModules].filter((name) => !found.has(name));
    if (missing.length > 0) {
      throw new Error(`module(s) not found in workspace ${root}: ${missing.join(', ')}`);
    }
  }
  for (const entry of entries) {
    if (wantedModules.size > 0 && !wantedModules.has(entry.name)) continue;
    const moduleRoot = path.join(root, entry.name);
    const appRoots = [];
    const rootManifest = path.join(moduleRoot, APP_MANIFEST_FILE);
    if (isFile(rootManifest)) appRoots.push({ relativeRoot: '.', manifestPath: rootManifest });
    const appsDir = path.join(moduleRoot, 'apps');
    if (isDirectory(appsDir)) {
      const surfaceDirs = readdirSync(appsDir, { withFileTypes: true })
        .filter((surface) => surface.isDirectory())
        .sort((left, right) => left.name.localeCompare(right.name));
      for (const surface of surfaceDirs) {
        const manifestPath = path.join(appsDir, surface.name, APP_MANIFEST_FILE);
        if (isFile(manifestPath)) {
          appRoots.push({
            relativeRoot: `apps/${surface.name}`,
            manifestPath,
          });
        }
      }
    }
    const catalogPath = path.join(moduleRoot, 'etc', 'oem', 'oem.catalog.json');
    const hasCatalog = isFile(catalogPath);
    if (appRoots.length === 0 && !hasCatalog) continue;
    const apps = appRoots.map((candidate) => {
      let manifest = null;
      let error = '';
      try {
        manifest = readJsonCached(candidate.manifestPath, jsonCache);
      } catch (parseError) {
        error = parseError instanceof Error ? parseError.message : String(parseError);
      }
      const app = manifest?.app ?? {};
      const backend = manifest?.backend ?? {};
      const runtime = manifest?.runtime ?? {};
      const platforms = Array.isArray(manifest?.publish?.platforms)
        ? manifest.publish.platforms
        : [];
      return {
        relativeRoot: candidate.relativeRoot,
        manifestPath: candidate.manifestPath,
        appKey: trim(app.key),
        appName: trim(app.name ?? app.displayName),
        appType: trim(app.appType),
        backendAppId: trim(backend.appId),
        runtimeFamily: trim(runtime.family),
        runtimeFramework: trim(runtime.framework),
        publishPlatforms: platforms,
        ...(error ? { error } : {}),
      };
    });
    appCount += apps.length;
    let catalog = null;
    let catalogError = '';
    if (hasCatalog) {
      try {
        catalog = loadOemCatalog(moduleRoot);
      } catch (error) {
        catalogError = error instanceof Error ? error.message : String(error);
      }
      if (catalog) catalogCount += 1;
    }
    const clientEnvConfigPath = path.join(moduleRoot, CLIENT_ENV_MATERIALIZATION_FILE);
    let materializationSurfaces = [];
    let materializationError = '';
    if (isFile(clientEnvConfigPath)) {
      try {
        const materialization = readJsonCached(clientEnvConfigPath, jsonCache);
        const rawSurfaces = Array.isArray(materialization?.surfaces) ? materialization.surfaces : [];
        materializationSurfaces = rawSurfaces.map((surface) => ({
          id: trim(surface?.id),
          root: normalizeRelativeRoot(surface?.root),
          format: trim(surface?.format),
          hasAccessToken: Boolean(
            surface?.accessToken
            && typeof surface.accessToken === 'object'
            && Object.keys(surface.accessToken).length > 0,
          ),
        }));
      } catch (parseError) {
        materializationError = parseError instanceof Error ? parseError.message : String(parseError);
      }
    }
    const declaredSurfaceRoots = [...new Set(materializationSurfaces.map((surface) => surface.root))];
    const declaredRootSet = new Set(declaredSurfaceRoots);
    const tokenSurfaceIds = materializationSurfaces
      .filter((surface) => surface.format !== 'none' && surface.hasAccessToken)
      .map((surface) => surface.id)
      .filter(Boolean);
    const undeclaredAppRoots = apps
      .map((app) => normalizeRelativeRoot(app.relativeRoot))
      .filter((relativeRoot) => CLIENT_APP_ROOT_PATTERN.test(relativeRoot))
      .filter((relativeRoot) => !declaredRootSet.has(relativeRoot));
    discovered.push({
      name: entry.name,
      root: moduleRoot,
      apps,
      appCount: apps.length,
      clientAppCount: apps.filter((app) => CLIENT_APP_ROOT_PATTERN.test(normalizeRelativeRoot(app.relativeRoot))).length,
      oemCatalogPath: hasCatalog ? catalogPath : '',
      oemKeys: catalog ? Object.keys(catalog.oems) : [],
      oemDefaultKey: catalog ? trim(catalog.default) : '',
      catalogError,
      clientEnvConfigPath: isFile(clientEnvConfigPath) ? clientEnvConfigPath : '',
      materializationSurfaces,
      materializationError,
      declaredSurfaceRoots,
      undeclaredAppRoots,
      tokenSurfaceIds,
      hasTokenBearingSurfaces: tokenSurfaceIds.length > 0,
    });
  }
  const sorted = discovered.sort((left, right) => left.name.localeCompare(right.name));
  return {
    workspaceRoot: root,
    scannedDirectoryCount,
    moduleCount: sorted.length,
    moduleCountWithCatalog: catalogCount,
    appCount,
    modules: sorted,
  };
}

/**
 * Plan deterministic `(module, OEM domain)` tasks from discovered apps.
 *
 * Domain selection is explicit only: `--oem-domain`/`SDKWORK_OEM_DOMAIN` or
 * `allOems` enumeration of each module catalog's release-enabled bindings. The
 * catalog default is never used as an implicit generation selector.
 * @param options - workspace, domains, module filter, stages, and environment
 * @returns plan with ordered tasks, skipped modules, and binding summaries
 */
export function planWorkspaceOemTokenTasks({
  workspaceRoot = DEFAULT_WORKSPACE_ROOT,
  oemDomains = [],
  allOems = false,
  modules = [],
  apps = [],
  environment = 'production',
  deploymentProfile = 'cloud',
  stages = DEFAULT_STAGES,
  surfaceIds = [],
  includeSingleIdentity = false,
  env = process.env,
  inventory = null,
} = {}) {
  const root = path.resolve(workspaceRoot);
  const discovery = inventory ?? discoverWorkspaceApps({ workspaceRoot: root, modules });
  const normalizedApps = normalizeAppSelectors(apps);
  const matchedAppSelectors = new Set();
  const explicitDomains = [...new Set(
    normalizeList(oemDomains).map((domain) => normalizeOemDomain(domain)),
  )];
  if (allOems && explicitDomains.length > 0) {
    throw new Error('--all-oems cannot be combined with --oem-domain; choose one selection.');
  }
  if (explicitDomains.length === 0 && !allOems) {
    const envDomain = trim(env?.[OEM_DOMAIN_ENV]);
    if (envDomain) explicitDomains.push(normalizeOemDomain(envDomain));
  }
  if (explicitDomains.length === 0 && !allOems) {
    throw new Error(
      'an explicit OEM domain is required: pass --oem-domain <domain> or --all-oems '
      + '(the catalog default is never a token-generation selector).',
    );
  }
  const includeSingle = Boolean(includeSingleIdentity) || Boolean(allOems);
  const normalizedStages = orderedStages(normalizeStageList(stages.length > 0 ? stages : DEFAULT_STAGES));
  const tasks = [];
  const skipped = [];
  const moduleErrors = [];
  const matchedExplicitDomains = new Set();
  const developerAnchors = new Map();

  for (const module of discovery.modules) {
    const appSelection = matchModuleApps(module, normalizedApps);
    if (normalizedApps.length > 0 && !appSelection) {
      for (const domain of explicitDomains) {
        skipped.push({ module: module.name, domain, reason: 'app-not-selected' });
      }
      if (allOems) skipped.push({ module: module.name, domain: '', reason: 'app-not-selected' });
      continue;
    }
    if (appSelection) {
      for (const selector of appSelection.matchedSelectors) matchedAppSelectors.add(selector);
    }
    const explicitSurfaceIds = [...new Set(surfaceIds.map((id) => trim(id)).filter(Boolean))];
    const scopedSurfaceIds = appSelection
      ? (explicitSurfaceIds.length > 0
        ? appSelection.tokenSurfaceIds.filter((id) => explicitSurfaceIds.includes(id))
        : appSelection.tokenSurfaceIds)
      : explicitSurfaceIds;
    const registrationIds = appSelection?.registrationIds ?? [];
    if (!module.oemCatalogPath) {
      if (includeSingle && module.appCount > 0) {
        const tokenSurfaceCount = module.tokenSurfaceIds?.length ?? 0;
        if (tokenSurfaceCount > 0) {
          tasks.push(buildSingleIdentityTask(module, {
            environment,
            deploymentProfile,
            stages: normalizedStages,
            surfaceIds: scopedSurfaceIds,
            registrationIds,
          }));
        } else {
          skipped.push({ module: module.name, domain: '', reason: 'no-token-surfaces' });
        }
      } else {
        for (const domain of explicitDomains) {
          skipped.push({ module: module.name, domain, reason: 'no-oem-catalog' });
        }
        if (allOems) skipped.push({ module: module.name, domain: '', reason: 'no-oem-catalog' });
      }
      continue;
    }
    if (module.catalogError) {
      moduleErrors.push({ module: module.name, error: `invalid OEM catalog: ${module.catalogError}` });
      continue;
    }
    let catalog;
    try {
      catalog = loadOemCatalog(module.root);
    } catch (error) {
      moduleErrors.push({
        module: module.name,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (!catalog) {
      for (const domain of explicitDomains) {
        skipped.push({ module: module.name, domain, reason: 'no-oem-catalog' });
      }
      if (allOems) skipped.push({ module: module.name, domain: '', reason: 'no-oem-catalog' });
      continue;
    }
    const loadedBindings = new Map();
    const lenientBinding = normalizedStages.includes('register');
    const loadBinding = (key) => {
      if (!loadedBindings.has(key)) {
        const binding = loadOemBinding(module.root, key, {
          catalog,
          ...(lenientBinding ? { materialization: null } : {}),
        });
        loadedBindings.set(key, {
          key,
          binding,
          bindingPath: oemBindingPath(module.root, catalog.oems[key]),
          digest: oemBindingDigest(binding),
          domain: normalizeOemDomain(binding.brand.primaryDomain),
        });
      }
      return loadedBindings.get(key);
    };
    const candidates = [];
    if (allOems) {
      for (const key of Object.keys(catalog.oems)) {
        const loaded = loadBinding(key);
        if (loaded.binding.release?.enabled === false) {
          skipped.push({
            module: module.name,
            domain: loaded.domain,
            reason: 'binding-staged',
          });
          continue;
        }
        candidates.push(loaded);
      }
    } else {
      for (const domain of explicitDomains) {
        let matches = [];
        try {
          matches = Object.keys(catalog.oems)
            .map((key) => loadBinding(key))
            .filter((loaded) => loaded.domain === domain);
        } catch (error) {
          moduleErrors.push({
            module: module.name,
            error: error instanceof Error ? error.message : String(error),
          });
          continue;
        }
        if (matches.length === 0) {
          skipped.push({ module: module.name, domain, reason: 'binding-not-declared' });
          continue;
        }
        if (matches.length > 1) {
          moduleErrors.push({
            module: module.name,
            error: `OEM domain ${domain} is declared by more than one binding `
              + `(${matches.map((match) => match.key).join(', ')}).`,
          });
          continue;
        }
        matchedExplicitDomains.add(domain);
        candidates.push(matches[0]);
      }
    }
    for (const loaded of candidates) {
      if (module.name === 'sdkwork-api-cloud-gateway') {
        const anchor = trim(loaded.binding.repository?.deployApplicationId)
          || trim(loaded.binding.surfaces?.['sdkwork-api-cloud-gateway']?.deployApplicationId);
        if (anchor) developerAnchors.set(loaded.domain, anchor);
      }
      if (loaded.binding.release?.enabled === false) {
        tasks.push(buildTask(module, loaded, {
          environment,
          deploymentProfile,
          stages: normalizedStages,
          surfaceIds: scopedSurfaceIds,
          registrationIds,
          preflightError:
            `OEM binding ${loaded.key} is staged (release.enabled=false) and cannot generate tokens.`,
        }));
        continue;
      }
      const envBinding = loaded.binding.environments?.[environment];
      let preflightError = '';
      if (!envBinding) {
        preflightError = `OEM binding ${loaded.key} does not declare environment ${environment}.`;
      } else if (!trim(envBinding.iamBaseUrl)) {
        preflightError = `OEM binding ${loaded.key} environment ${environment} has no iamBaseUrl.`;
      } else if (normalizedStages.includes('runtime')) {
        const declaredSurfaces = Object.keys(loaded.binding.surfaces ?? {})
          .filter((surfaceId) => trim(loaded.binding.surfaces[surfaceId]?.deployApplicationId))
          .filter((surfaceId) => scopedSurfaceIds.length === 0 || scopedSurfaceIds.includes(surfaceId));
        if (declaredSurfaces.length === 0) {
          preflightError = `OEM binding ${loaded.key} has no token-bearing surfaces for ${environment}.`;
        }
      }
      tasks.push(buildTask(module, loaded, {
        environment,
        deploymentProfile,
        stages: normalizedStages,
        surfaceIds: scopedSurfaceIds,
        registrationIds,
        preflightError,
      }));
    }
  }
  // The developer bootstrap anchor belongs to the workspace gateway even when
  // --module narrows the task scan to another module.
  const gatewayRoot = path.join(root, 'sdkwork-api-cloud-gateway');
  if (isDirectory(gatewayRoot)) {
    try {
      const gatewayCatalog = loadOemCatalog(gatewayRoot);
      if (gatewayCatalog) {
        for (const key of Object.keys(gatewayCatalog.oems)) {
          try {
            const loaded = loadOemBinding(gatewayRoot, key, {
              catalog: gatewayCatalog,
              ...(normalizedStages.includes('register') ? { materialization: null } : {}),
            });
            const domain = normalizeOemDomain(loaded.brand.primaryDomain);
            if (developerAnchors.has(domain)) continue;
            const anchor = trim(loaded.repository?.deployApplicationId)
              || trim(loaded.surfaces?.['sdkwork-api-cloud-gateway']?.deployApplicationId);
            if (anchor) developerAnchors.set(domain, anchor);
          } catch {
            // The gateway binding is optional context; task planning reports
            // its own binding errors when the gateway module is selected.
          }
        }
      }
    } catch {
      // ignore invalid gateway catalog for developer-anchor context
    }
  }
  if (!allOems) {
    const unmatched = explicitDomains.filter((domain) => !matchedExplicitDomains.has(domain));
    if (unmatched.length > 0) {
      const declaredDomains = new Set();
      for (const module of discovery.modules) {
        if (!module.oemCatalogPath || module.catalogError) continue;
        try {
          const catalog = loadOemCatalog(module.root);
          for (const key of Object.keys(catalog?.oems ?? {})) {
            const binding = loadOemBinding(module.root, key, { catalog });
            declaredDomains.add(normalizeOemDomain(binding.brand.primaryDomain));
          }
        } catch {
          // reported through moduleErrors or the unmatched-domain diagnostic
        }
      }
      throw new Error(
        `OEM domain(s) not declared by any discovered workspace module: ${unmatched.join(', ')}. `
        + `Declared domains: ${[...declaredDomains].sort().join(', ') || '(none)'}.`,
      );
    }
  }
  if (normalizedApps.length > 0) {
    const unmatchedApps = normalizedApps.filter((selector) => !matchedAppSelectors.has(selector));
    if (unmatchedApps.length > 0) {
      throw new Error(
        `app selector(s) not found in the discovered workspace modules: ${unmatchedApps.join(', ')}. `
        + 'Use an app root, app key, module-qualified app root, or surface id.',
      );
    }
  }
  if (tasks.length === 0 && moduleErrors.length === 0) {
    throw new Error(
      `no workspace module matches the selected OEM domain(s): `
      + `${explicitDomains.join(', ') || '(none)'} `
      + (normalizedApps.length > 0 ? `and app selector(s) ${normalizedApps.join(', ')}` : ''),
    );
  }
  const orderedTasks = tasks.sort((left, right) => (
    left.moduleName.localeCompare(right.moduleName) || left.domain.localeCompare(right.domain)
  ));
  orderedTasks.forEach((task, index) => { task.index = index; });
  return {
    workspaceRoot: root,
    domains: allOems
      ? [...new Set(orderedTasks.map((task) => task.domain))].sort()
      : explicitDomains,
    allOems: Boolean(allOems),
    environment,
    deploymentProfile,
    stages: normalizedStages,
    moduleFilter: normalizeModuleNames(modules),
    appFilter: normalizedApps,
    developerAnchors: Object.fromEntries(developerAnchors),
    discovery,
    tasks: orderedTasks,
    skipped,
    moduleErrors,
  };
}

function buildTask(module, loaded, {
  environment,
  deploymentProfile,
  stages,
  surfaceIds,
  registrationIds = [],
  preflightError,
}) {
  const binding = loaded.binding;
  const envBinding = binding.environments?.[environment] ?? {};
  const declaredSurfaces = Object.entries(binding.surfaces ?? {})
    .filter(([, surface]) => trim(surface?.deployApplicationId))
    .map(([surfaceId, surface]) => ({
      surfaceId,
      anchor: trim(surface.deployApplicationId),
      runtimeTarget: trim(surface.runtimeTarget),
    }));
  return {
    kind: 'oem',
    moduleName: module.name,
    moduleRoot: module.root,
    domain: loaded.domain,
    oemKey: loaded.key,
    bindingPath: loaded.bindingPath,
    bindingDigest: loaded.digest,
    environment,
    deploymentProfile,
    stages,
    surfaceIds: [...surfaceIds],
    registrationIds: [...registrationIds],
    preflightError,
    appCount: module.appCount,
    appRelativeRoots: module.apps.map((app) => app.relativeRoot),
    bindingSummary: {
      iamBaseUrl: trim(envBinding.iamBaseUrl),
      deployBaseUrl: trim(envBinding.deployBaseUrl),
      tenantId: trim(envBinding.tenantId),
      organizationId: trim(envBinding.organizationId),
      tokenPath: trim(binding.cluster?.tokenIssuer?.appAccessTokenPath)
        || '/app/v3/api/iam/app_access_tokens',
      repositoryAnchor: trim(binding.repository?.deployApplicationId),
      surfaces: declaredSurfaces,
    },
  };
}

function buildSingleIdentityTask(module, {
  environment,
  deploymentProfile,
  stages,
  surfaceIds,
  registrationIds = [],
}) {
  return {
    kind: 'single-identity',
    moduleName: module.name,
    moduleRoot: module.root,
    domain: '',
    oemKey: 'single-identity',
    bindingPath: '',
    bindingDigest: '',
    environment,
    deploymentProfile,
    stages,
    surfaceIds: [...surfaceIds],
    registrationIds: [...registrationIds],
    preflightError: '',
    appCount: module.appCount,
    appRelativeRoots: module.apps.map((app) => app.relativeRoot),
    bindingSummary: {
      iamBaseUrl: '',
      deployBaseUrl: '',
      tenantId: '',
      organizationId: '',
      tokenPath: '',
      repositoryAnchor: '',
      surfaces: [],
    },
  };
}

function resolveDeveloperAppId(task, options, env, developerAnchors = {}) {
  return trim(options.developerAppId)
    || trim(env?.SDKWORK_IAM_BOOTSTRAP_APP_ID)
    || trim(developerAnchors?.[task.domain])
    || task.bindingSummary.repositoryAnchor
    || task.bindingSummary.surfaces[0]?.anchor
    || 'sdkwork-iam';
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

function errorMessage(error) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2000);
}

/**
 * Execute the workspace-wide OEM token plan.
 *
 * @param options - plan inputs or a precomputed `plan`; plus stage/dry-run flags
 * @param deps - injectable generators, fetch, environment, and logger for tests
 * @returns sanitized report (never contains token values or developer passwords)
 */
export async function generateWorkspaceOemAccessTokens(options = {}, deps = {}) {
  const startedAt = performance.now();
  const env = deps.env ?? options.env ?? process.env;
  const concurrency = Number.isInteger(options.concurrency) && options.concurrency > 0
    ? options.concurrency
    : defaultConcurrency();
  const stages = orderedStages(normalizeStageList(
    options.stages && options.stages.length > 0 ? options.stages : DEFAULT_STAGES,
  ));
  const dryRun = Boolean(options.dryRun);
  const failFast = Boolean(options.failFast);
  const plan = options.plan ?? planWorkspaceOemTokenTasks({
    workspaceRoot: options.workspace ?? DEFAULT_WORKSPACE_ROOT,
    oemDomains: options.oemDomains ?? options.oemDomain ?? [],
    allOems: Boolean(options.allOems),
    modules: options.modules ?? [],
    apps: options.apps ?? options.app ?? [],
    environment: options.environment ?? 'production',
    deploymentProfile: options.deploymentProfile ?? 'cloud',
    stages,
    surfaceIds: options.surfaceIds ?? [],
    includeSingleIdentity: Boolean(options.includeSingleIdentity),
    env,
    inventory: deps.inventory ?? null,
  });
  const prepareBuildContext = deps.prepareBuildContext ?? prepareOemBuildContext;
  const refreshRuntimeTokens = deps.refreshRuntimeTokens ?? refreshOemAccessTokens;
  const mintManagementSession = deps.mintManagementSession ?? mintOemDeveloperManagementSession;
  const registerModuleFn = deps.registerModule
    ?? (stages.includes('register')
      ? (await import('./app-registration/module-registration.mjs')).registerModule
      : null);
  const loadDeveloper = deps.loadDeveloper ?? requireOemDeveloperProfile;
  // Automatic recovery is the default for a real run using the canonical
  // loader. Injected loaders (tests) and dry runs never open an SSH session.
  const recoverDeveloper = deps.recoverDeveloper
    ?? (deps.loadDeveloper || dryRun || options.developerRecovery === false
      ? null
      : recoverOemDeveloperProfile);
  const recoveryEnabled = Boolean(recoverDeveloper);
  const fetchImpl = deps.fetchImpl ?? null;
  const logger = deps.logger ?? null;
  const developerCache = new Map();
  const sessionCache = new Map();
  const recoveryCache = new Map();

  function loadDeveloperEntry(task) {
    const key = [
      task.domain,
      task.environment,
      task.deploymentProfile,
      trim(options.developerProfile),
    ].join('|');
    if (!developerCache.has(key)) {
      try {
        const value = loadDeveloper({
          domain: task.domain,
          env,
          environment: task.environment,
          deploymentProfile: task.deploymentProfile,
          profileId: `${task.deploymentProfile}.${task.environment}`,
          profileName: trim(options.developerProfile),
        });
        const identity = requireSystemDeveloperIdentity({
          username: value?.username,
          accountKind: value?.accountKind,
          developerType: value?.developerType,
          source: `OEM developer profile ${value?.path ?? task.domain}`,
        });
        developerCache.set(key, {
          value: {
            ...value,
            developerType: identity.developerType,
            accountKind: identity.accountKind,
          },
        });
      } catch (error) {
        developerCache.set(key, { error });
      }
    }
    return developerCache.get(key);
  }

  async function recoverDeveloperForTask(task, cause) {
    if (!recoveryEnabled || !recoverDeveloper) throw cause;
    const key = [
      task.domain,
      task.environment,
      task.deploymentProfile,
      trim(options.developerProfile),
    ].join('|');
    if (!recoveryCache.has(key)) {
      const promise = Promise.resolve()
        .then(() => recoverDeveloper({
          workspace: plan.workspaceRoot,
          oemDomain: task.domain,
          environment: task.environment,
          deploymentProfile: task.deploymentProfile,
          profileName: trim(options.developerProfile),
          env,
        }))
        .then(() => {
          // The recovered 0600 profile replaces the rejected credential; every
          // cached login/session derived from the old password is stale.
          developerCache.clear();
          sessionCache.clear();
          if (logger?.warn) {
            logger.warn(`[oem-tokens] recovered domain developer for ${task.domain}`);
          }
        });
      recoveryCache.set(key, promise);
      promise.catch(() => {
        if (recoveryCache.get(key) === promise) recoveryCache.delete(key);
      });
    }
    try {
      await recoveryCache.get(key);
    } catch (recoveryError) {
      throw new Error(
        `${errorMessage(cause)}; domain developer recovery failed: ${errorMessage(recoveryError)}`,
      );
    }
  }

  async function developerForTask(task) {
    let entry = loadDeveloperEntry(task);
    if (entry.error) {
      await recoverDeveloperForTask(task, entry.error);
      entry = loadDeveloperEntry(task);
    }
    if (entry.error) throw entry.error;
    return entry.value;
  }

  async function managementSessionForTask(task, developer) {
    const binding = task.bindingSummary;
    const developerAppId = resolveDeveloperAppId(task, options, env, plan.developerAnchors);
    // One management session per domain/server/tenant/developer is reusable for
    // every module served by the same OEM cluster: the session is authorized
    // by the developer's tenant role, not by any one module's installation.
    const key = [
      task.domain,
      task.environment,
      binding.iamBaseUrl,
      binding.deployBaseUrl,
      binding.tenantId,
      binding.organizationId,
      developer.username,
      developer.password,
      developer.authToken,
    ].join('|');
    if (!sessionCache.has(key)) {
      const promise = mintManagementSession({
        iamBaseUrl: binding.iamBaseUrl,
        deployBaseUrl: binding.deployBaseUrl,
        username: developer.username,
        password: developer.password,
        authToken: developer.authToken || '',
        developerAppId,
        tenantId: binding.tenantId,
        organizationId: binding.organizationId,
        deviceId: `sdkwork-oem-workspace-tokens-${task.domain}-${process.pid}`,
        timeoutMs: Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS,
        maxAttempts: DEFAULT_MAX_ATTEMPTS,
        fetchImpl,
      });
      sessionCache.set(key, promise);
    }
    return sessionCache.get(key);
  }

  async function managementSessionWithRecovery(task, developer) {
    try {
      return await managementSessionForTask(task, developer);
    } catch (error) {
      if (!recoveryEnabled) throw error;
      await recoverDeveloperForTask(task, error);
      const refreshed = await developerForTask(task);
      return managementSessionForTask(task, refreshed);
    }
  }

  let stopRequested = false;

  async function executeTask(task) {
    const report = {
      kind: task.kind || 'oem',
      module: task.moduleName,
      domain: task.domain,
      oemKey: task.oemKey,
      bindingDigest: task.bindingDigest,
      environment: task.environment,
      deploymentProfile: task.deploymentProfile,
      appCount: task.appCount,
      stages: {},
      status: 'completed',
    };
    if (stopRequested) {
      report.status = 'skipped';
      report.reason = 'fail-fast';
      return report;
    }
    if (task.preflightError) {
      report.status = 'failed';
      report.error = task.preflightError;
      if (failFast) stopRequested = true;
      return report;
    }
    let developer = null;
    const needsDeveloper = task.kind !== 'single-identity' && (
      stages.includes('runtime') || (stages.includes('register') && !dryRun)
    );
    if (needsDeveloper) {
      try {
        developer = await developerForTask(task);
        report.developerProfilePath = developer.path;
      } catch (error) {
        report.status = 'failed';
        report.error = errorMessage(error);
        if (failFast) stopRequested = true;
        return report;
      }
    }
    for (const stage of stages) {
      const stageStartedAt = performance.now();
      try {
        if (stage === 'register') {
          const binding = task.bindingSummary;
          let registrationEnv = { ...env };
          for (const key of Object.keys(registrationEnv)) {
            if (/^SDKWORK_(?:DEPLOY_BACKEND|IAM_(?:BACKEND|MANAGEMENT|BOOTSTRAP))_/u.test(key)) {
              delete registrationEnv[key];
            }
          }
          delete registrationEnv.SDKWORK_DEPLOY_APPLICATION_ID;
          delete registrationEnv.SDKWORK_OEM_DOMAIN;
          registrationEnv.SDKWORK_TENANT_ID = binding.tenantId;
          registrationEnv.SDKWORK_ORGANIZATION_ID = binding.organizationId;
          let session = null;
          if (!dryRun) {
            session = await managementSessionWithRecovery(task, developer);
            if (!session?.deployAccessToken || !session?.deployAuthToken
              || !session?.accessToken || !session?.authToken) {
              throw new Error(
                'developer session did not provide both Deploy and IAM management credential pairs',
              );
            }
            developer = await developerForTask(task);
            registrationEnv = {
              ...registrationEnv,
              SDKWORK_DEPLOY_BACKEND_API_BASE_URL: binding.deployBaseUrl,
              SDKWORK_DEPLOY_BACKEND_ACCESS_TOKEN: session.deployAccessToken,
              SDKWORK_DEPLOY_BACKEND_AUTH_TOKEN: session.deployAuthToken,
              SDKWORK_IAM_BACKEND_API_BASE_URL: binding.iamBaseUrl,
              SDKWORK_IAM_MANAGEMENT_ACCESS_TOKEN: session.accessToken,
              SDKWORK_IAM_MANAGEMENT_AUTH_TOKEN: session.authToken,
              SDKWORK_IAM_BOOTSTRAP_DEVELOPER_USERNAME: developer.username,
              SDKWORK_IAM_BOOTSTRAP_DEVELOPER_PASSWORD: developer.password,
              ...(developer.authToken
                ? { SDKWORK_IAM_BOOTSTRAP_DEVELOPER_AUTH_TOKEN: developer.authToken }
                : {}),
            };
          }
          const registerResult = await registerModuleFn({
            moduleRoot: task.moduleRoot,
            workspaceRoot: plan.workspaceRoot,
            environment: task.environment,
            oemDomain: task.domain,
            deploymentProfile: task.deploymentProfile,
            ...(Array.isArray(task.registrationIds) && task.registrationIds.length > 0
              ? { only: task.registrationIds }
              : {}),
            auth: 'developer',
            dryRun,
            ...(dryRun ? {} : {
            username: developer.username,
            password: developer.password,
            developerType: developer.developerType,
          }),
            includeServersOnly: options.includeServersOnly !== false,
            defaultPermissionScope: Array.isArray(options.defaultPermissionScope)
              && options.defaultPermissionScope.length > 0
              ? options.defaultPermissionScope
              : ['iam:self'],
            fixAppTypes: options.fixAppTypes !== false,
            repairAppKind: options.repairAppKind !== false,
            activateApps: options.activateApps !== false,
            writeAnchor: false,
            materialize: false,
            // A workspace registration creates installations in bursts and the
            // OEM IAM authority rate-limits them (HTTP 429 / 42901). The
            // default 5 attempts x 500 ms backoff gives up inside one rate
            // window, so the workspace lane waits through the full window
            // (2 s doubling, 8 attempts) before reporting a task as failed.
            maxAttempts: 8,
            retryDelayMs: 2000,
          }, { env: registrationEnv, fetchImpl });
          const registrationReport = registerResult?.report ?? registerResult ?? {};
          const counts = registrationReport.counts ?? {};
          const entries = Array.isArray(registrationReport.entries)
            ? registrationReport.entries.map((entry) => ({
              id: entry.id,
              status: entry.status,
              ...(trim(entry.deployApplicationId)
                ? { deployApplicationId: trim(entry.deployApplicationId) }
                : {}),
              ...(entry.status === 'failed' || entry.status === 'invalid'
                ? { error: trim(entry.error ?? entry.messages ?? 'failed').slice(0, 500) }
                : {}),
            }))
            : [];
          if (Number(counts.failed ?? 0) > 0 || Number(counts.invalid ?? 0) > 0) {
            const failedDetails = (registrationReport.entries ?? [])
              .filter((entry) => entry.status === 'failed' || entry.status === 'invalid')
              .slice(0, 5)
              .map((entry) => `${entry.id}: ${trim(entry.error ?? entry.messages ?? 'failed')}`)
              .join(' | ');
            throw new Error(
              `module registration reported ${counts.failed ?? 0} failed and `
              + `${counts.invalid ?? 0} invalid item(s)`
              + (failedDetails ? ` (${failedDetails.slice(0, 1000)})` : ''),
            );
          }
          report.stages.register = {
            ok: true,
            dryRun,
            counts,
            entries: entries.slice(0, 50),
            durationMs: Math.round(performance.now() - stageStartedAt),
          };
          continue;
        }
        if (stage === 'register' && task.kind === 'single-identity') {
          report.stages.register = {
            skipped: true,
            reason: 'single-identity-no-oem-binding',
          };
          continue;
        }
        if (stage === 'runtime' && task.kind === 'single-identity') {
          report.stages.runtime = {
            skipped: true,
            reason: 'single-identity-no-oem-binding',
          };
          continue;
        }
        if (stage === 'public' || stage === 'check') {
          if (dryRun) {
            report.stages[stage] = {
              planned: true,
              check: stage === 'check',
              durationMs: Math.round(performance.now() - stageStartedAt),
            };
            continue;
          }
          if (task.kind === 'single-identity') {
            const topology = materializeTopologyEnv({
              root: task.moduleRoot,
              check: stage === 'check',
              oemDomain: '',
            });
            const carriers = materializeClientEnv({
              rootDir: task.moduleRoot,
              check: stage === 'check',
              oemDomain: '',
              env,
              ...(task.surfaceIds.length > 0 ? { surfaces: task.surfaceIds } : {}),
            });
            report.stages[stage] = {
              ok: true,
              singleIdentity: true,
              check: stage === 'check',
              topologyFiles: Array.isArray(topology) ? topology.length : 0,
              carrierFiles: Array.isArray(carriers) ? carriers.length : 0,
              surfaceConfigFiles: 0,
              durationMs: Math.round(performance.now() - stageStartedAt),
            };
            continue;
          }
          if (stage === 'public') {
            const result = prepareBuildContext({
              rootDir: task.moduleRoot,
              oemDomain: task.domain,
              check: false,
              env,
              ...(task.surfaceIds.length > 0 ? { surfaceIds: task.surfaceIds } : {}),
            });
            report.stages.public = {
              ok: true,
              key: result.key,
              domain: result.domain,
              bindingDigest: result.digest,
              topologyFiles: result.topologyFiles,
              carrierFiles: result.carrierFiles,
              surfaceConfigFiles: result.surfaceConfig?.fileCount ?? 0,
              surfaceConfigDirectory: result.surfaceConfig?.directory ?? '',
              durationMs: Math.round(performance.now() - stageStartedAt),
            };
            continue;
          }
          // Check: the canonical topology/client carrier can record only one
          // OEM at a time. When it records this selected OEM, verify the full
          // build context; otherwise verify the selected domain's complete
          // domain-named surface-config set independently.
          const canonicalDomain = readCanonicalTopologyDomain(task.moduleRoot);
          if (canonicalDomain === task.domain) {
            const result = prepareBuildContext({
              rootDir: task.moduleRoot,
              oemDomain: task.domain,
              check: true,
              env,
              ...(task.surfaceIds.length > 0 ? { surfaceIds: task.surfaceIds } : {}),
            });
            report.stages.check = {
              ok: true,
              key: result.key,
              domain: result.domain,
              bindingDigest: result.digest,
              topologyFiles: result.topologyFiles,
              carrierFiles: result.carrierFiles,
              canonicalCarrier: 'verified',
              surfaceConfigFiles: result.surfaceConfig?.fileCount ?? 0,
              surfaceConfigDirectory: result.surfaceConfig?.directory ?? '',
              durationMs: Math.round(performance.now() - stageStartedAt),
            };
            continue;
          }
          const surfaceSet = verifyOemSurfaceConfigSetIntegrity({
            rootDir: task.moduleRoot,
            domain: task.domain,
            verifyHashes: true,
          });
          report.stages.check = {
            ok: true,
            key: surfaceSet.key,
            domain: surfaceSet.domain,
            bindingDigest: task.bindingDigest,
            topologyFiles: 0,
            carrierFiles: 0,
            canonicalCarrier: canonicalDomain
              ? 'materialized-for-another-oem'
              : 'not-recorded',
            surfaceConfigFiles: surfaceSet.fileCount ?? 0,
            surfaceConfigDirectory: oemSurfaceConfigDirectory(surfaceSet.key, task.domain),
            durationMs: Math.round(performance.now() - stageStartedAt),
          };
          continue;
        }
        if (stage === 'runtime') {
          let managementSession = null;
          if (!dryRun) {
            managementSession = await managementSessionWithRecovery(task, developer);
            developer = await developerForTask(task);
          }
          const result = await refreshRuntimeTokens({
            rootDir: task.moduleRoot,
            oemDomain: task.domain,
            environment: task.environment,
            deploymentProfile: task.deploymentProfile,
            surfaceIds: task.surfaceIds,
            developerProfile: trim(options.developerProfile),
            username: developer.username,
            password: developer.password,
            authToken: developer.authToken || '',
            developerType: developer.developerType,
            accountKind: developer.accountKind,
            developerAppId: resolveDeveloperAppId(task, options, env, plan.developerAnchors),
            managementSession,
            outputDir: trim(options.outputDir) || '',
            dryRun,
            env,
            fetchImpl,
          });
          report.stages.runtime = {
            ok: true,
            dryRun: Boolean(result.plan?.dryRun),
            surfaceCount: result.plan?.surfaces?.length ?? 0,
            writtenFiles: result.written?.length ?? 0,
            outputDir: result.plan?.outputDir ?? '',
            tokenPath: result.plan?.tokenPath ?? '',
            surfaces: (result.plan?.surfaces ?? []).map((surface) => surface.surfaceId),
            durationMs: Math.round(performance.now() - stageStartedAt),
          };
          continue;
        }
      } catch (error) {
        report.status = 'failed';
        report.failedStage = stage;
        report.error = errorMessage(error);
        report.stages[stage] = {
          ok: false,
          error: report.error,
          durationMs: Math.round(performance.now() - stageStartedAt),
        };
        break;
      }
    }
    if (report.status === 'failed') {
      if (failFast) stopRequested = true;
      if (logger?.warn) logger.warn(`[oem-tokens] ${task.moduleName} ${task.domain}: ${report.error}`);
    }
    return report;
  }

  const groups = new Map();
  plan.tasks.forEach((task, index) => {
    if (!groups.has(task.moduleName)) groups.set(task.moduleName, []);
    groups.get(task.moduleName).push({ index, task });
  });
  const groupEntries = [...groups.entries()];
  const taskResults = new Array(plan.tasks.length);
  await runWithConcurrency(groupEntries, concurrency, async ([, group]) => {
    for (const { index, task } of group) {
      const result = await executeTask(task);
      taskResults[index] = result;
      if (logger?.info) {
        logger.info(`[oem-tokens] ${result.module} ${result.domain}: ${result.status}`);
      }
    }
  });
  const failed = taskResults.filter((result) => result.status === 'failed');
  const skippedTaskCount = taskResults.filter((result) => result.status === 'skipped').length;
  const report = {
    ok: failed.length === 0 && plan.moduleErrors.length === 0,
    workspaceRoot: plan.workspaceRoot,
    oemDomains: plan.domains,
    allOems: plan.allOems,
    environment: plan.environment,
    deploymentProfile: plan.deploymentProfile,
    stages,
    dryRun,
    concurrency,
    counts: {
      modules: plan.discovery.moduleCount,
      apps: plan.discovery.appCount,
      appsWithOemCatalog: plan.discovery.moduleCountWithCatalog,
      tasks: plan.tasks.length,
      completed: taskResults.filter((result) => result.status === 'completed').length,
      failed: failed.length,
      skippedTasks: skippedTaskCount,
      skippedModuleDomains: plan.skipped.length,
    },
    tasks: taskResults,
    skipped: plan.skipped,
    moduleErrors: plan.moduleErrors,
    durationMs: Math.round(performance.now() - startedAt),
  };
  if (options.report) {
    writeFileSync(path.resolve(options.report), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  if (logger?.info) {
    logger.info(
      `[oem-tokens] ${report.ok ? 'done' : 'completed with failures'}: `
      + `${report.counts.completed}/${report.counts.tasks} task(s), ${failed.length} failed, `
      + `${report.durationMs} ms.`,
    );
  }
  return report;
}

/** Fast read-only inventory used by `--discover`. */
export function buildWorkspaceDiscoveryReport(options = {}) {
  const startedAt = performance.now();
  const inventory = discoverWorkspaceApps({
    workspaceRoot: options.workspace ?? DEFAULT_WORKSPACE_ROOT,
    modules: options.modules ?? [],
  });
  return {
    workspaceRoot: inventory.workspaceRoot,
    scannedDirectoryCount: inventory.scannedDirectoryCount,
    moduleCount: inventory.moduleCount,
    moduleCountWithCatalog: inventory.moduleCountWithCatalog,
    appCount: inventory.appCount,
    undeclaredAppRootCount: inventory.modules.reduce(
      (sum, module) => sum + module.undeclaredAppRoots.length,
      0,
    ),
    modules: inventory.modules,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

/**
 * Read-only coverage audit for every discovered module and app root.
 *
 * Verifies that every manifest-bearing `apps/*` root is declared in
 * `etc/client-env.materialization.json`, every token-bearing surface is bound
 * in every release-enabled OEM binding, every domain-named surface-config set
 * matches its binding and file hashes, and the public token matrix is complete.
 * Single-identity modules with token-bearing surfaces are covered by the
 * single-identity materializer path (no OEM binding required).
 * @param options - workspace, optional module filter, shared inventory
 * @returns deterministic coverage report with errors and per-module counts
 */
export function auditWorkspaceOemTokenCoverage({
  workspaceRoot = DEFAULT_WORKSPACE_ROOT,
  modules = [],
  inventory = null,
  verifyHashes = false,
  verifySurfaceConfigs = true,
} = {}) {
  const startedAt = performance.now();
  const discovery = inventory ?? discoverWorkspaceApps({ workspaceRoot, modules });
  const errors = [];
  const warnings = [];
  const moduleReports = [];
  let clientAppCount = 0;
  let oemModuleCount = 0;
  let singleIdentityModuleCount = 0;
  let releaseBindings = 0;
  let tokenSurfaceCount = 0;
  for (const module of discovery.modules) {
    const clientAppCountForModule = module.apps
      .map((app) => normalizeRelativeRoot(app.relativeRoot))
      .filter((relativeRoot) => CLIENT_APP_ROOT_PATTERN.test(relativeRoot)).length;
    clientAppCount += clientAppCountForModule;
    tokenSurfaceCount += module.tokenSurfaceIds.length;
    const moduleErrors = [];
    const moduleWarnings = [];
    const domains = [];
    if (module.materializationError) {
      moduleErrors.push({
        module: module.name,
        code: 'materialization-invalid',
        message: `etc/client-env.materialization.json is invalid: ${module.materializationError}`,
      });
    }
    if (module.catalogError) {
      moduleErrors.push({
        module: module.name,
        code: 'oem-catalog-invalid',
        message: `etc/oem/oem.catalog.json is invalid: ${module.catalogError}`,
      });
    }
    for (const relativeRoot of module.undeclaredAppRoots) {
      moduleErrors.push({
        module: module.name,
        app: relativeRoot,
        code: 'undeclared-app-surface',
        message:
          `${relativeRoot} carries agent.app.config.json but is not declared as a surface in `
          + 'etc/client-env.materialization.json; add a surface declaration and OEM binding '
          + 'anchors before generating its access token.',
      });
    }
    if (module.oemCatalogPath) {
      oemModuleCount += 1;
      let catalog = null;
      try {
        catalog = loadOemCatalog(module.root);
      } catch (error) {
        moduleErrors.push({
          module: module.name,
          code: 'oem-catalog-invalid',
          message: error instanceof Error ? error.message : String(error),
        });
      }
      if (catalog) {
        for (const key of Object.keys(catalog.oems)) {
          let binding;
          try {
            binding = loadOemBinding(module.root, key, { catalog });
          } catch (error) {
            moduleErrors.push({
              module: module.name,
              oem: key,
              code: 'oem-binding-invalid',
              message: error instanceof Error ? error.message : String(error),
            });
            continue;
          }
          if (binding.release?.enabled === false) continue;
          releaseBindings += 1;
          const domain = normalizeOemDomain(binding.brand.primaryDomain);
          const declaredAnchor = new Map(
            Object.entries(binding.surfaces ?? {}).map(([surfaceId, surface]) => [
              surfaceId,
              trim(surface?.deployApplicationId),
            ]),
          );
          for (const surfaceId of module.tokenSurfaceIds) {
            if (!declaredAnchor.get(surfaceId)) {
              moduleErrors.push({
                module: module.name,
                oem: key,
                domain,
                surfaceId,
                code: 'binding-missing-token-surface',
                message:
                  `OEM binding ${key} (${domain}) has no deployApplicationId for token-bearing ` 
                  + `surface ${surfaceId}.`,
              });
            }
          }
          if (verifySurfaceConfigs) {
            try {
              const verified = verifyOemSurfaceConfigSetIntegrity({
                rootDir: module.root,
                domain,
                verifyHashes,
              });
              domains.push({
                key,
                domain,
                fileCount: verified.fileCount,
                status: 'verified',
              });
            } catch (error) {
              moduleErrors.push({
                module: module.name,
                oem: key,
                domain,
                code: 'surface-config-set-invalid',
                message: error instanceof Error ? error.message : String(error),
              });
              domains.push({ key, domain, status: 'invalid' });
            }
          } else {
            domains.push({ key, domain, status: 'not-verified' });
          }
        }
      }
    } else {
      singleIdentityModuleCount += 1;
      if (module.apps.length > 0 && module.tokenSurfaceIds.length === 0) {
        moduleWarnings.push({
          module: module.name,
          code: 'no-token-surfaces',
          message: 'single-identity module has no token-bearing client-env surface.',
        });
      }
    }
    errors.push(...moduleErrors);
    warnings.push(...moduleWarnings);
    moduleReports.push({
      name: module.name,
      kind: module.oemCatalogPath ? 'oem-hosting' : 'single-identity',
      appCount: module.appCount,
      clientAppCount: clientAppCountForModule,
      tokenSurfaceCount: module.tokenSurfaceIds.length,
      undeclaredAppRoots: module.undeclaredAppRoots,
      domains,
      errors: moduleErrors,
    });
  }
  let tokenMatrix = null;
  try {
    const matrix = auditAppAccessTokenWorkspace(discovery.workspaceRoot);
    tokenMatrix = {
      complete: matrix.complete,
      partial: matrix.partial,
      missing: matrix.missing,
      notApplicable: matrix.notApplicable,
      issues: matrix.apps
        .filter((app) => ['partial', 'missing', 'invalid'].includes(app.status))
        .map((app) => ({
          module: app.repo,
          app: app.app,
          status: app.status,
          ...(app.missing?.length ? { missing: app.missing } : {}),
          ...(app.empty?.length ? { empty: app.empty } : {}),
          ...(app.reason ? { reason: app.reason } : {}),
        })),
    };
    for (const issue of tokenMatrix.issues) {
      errors.push({
        module: issue.module,
        app: `apps/${issue.app}`,
        code: `token-matrix-${issue.status}`,
        message:
          `public access-token matrix is ${issue.status} for ${issue.module}/${issue.app}`
          + (issue.empty?.length ? ` (${issue.empty.length} empty profile(s))` : '')
          + (issue.missing?.length ? ` (${issue.missing.length} missing profile(s))` : ''),
      });
    }
  } catch (error) {
    errors.push({
      module: '*',
      code: 'token-matrix-audit-failed',
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return {
    ok: errors.length === 0,
    workspaceRoot: discovery.workspaceRoot,
    counts: {
      modules: discovery.moduleCount,
      appRoots: discovery.appCount,
      clientApps: clientAppCount,
      oemModules: oemModuleCount,
      singleIdentityModules: singleIdentityModuleCount,
      releaseBindings,
      tokenSurfaces: tokenSurfaceCount,
      errors: errors.length,
      warnings: warnings.length,
    },
    modules: moduleReports,
    errors,
    warnings,
    tokenMatrix,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

function printHelp() {
  console.log(`Usage: node tools/oem-workspace-access-tokens.mjs --workspace <dir> [options]

Workspace-wide OEM access-token generation for every selected OEM domain x
module binding. Discovery is a single fast pass over sdkwork-* modules and their
root/apps manifests; the tool never traverses node_modules or source trees.

OEM selection (explicit domain required; catalog default is never used):
  --oem-domain <domain[,domain]>  OEM domain(s) to select; repeatable
  --all-oems                      Enumerate every release-enabled binding domain
                                  declared by each module's etc/oem catalog
                                  (also includes token-bearing single-identity modules)
  --include-single-identity       Include modules without an etc/oem catalog that
                                  declare token-bearing client-env surfaces
  (or set ${OEM_DOMAIN_ENV} for a single-domain run)

Scope and stages:
  --module <name[,name]>          Limit discovery to module(s)
  --app <selector[,selector]>     Limit to specific application(s): module-qualified
                                  root (module/apps/app), app root (apps/app), app
                                  key/name, or surface id. Repeatable.
  --environment <name>            Lifecycle environment (default production)
  --deployment-profile <p>        Developer profile context: cloud|standalone
                                  (default cloud)
  --stage <register|public|runtime|check>
                                  Repeatable/comma; default public
                                  all|sync = register,public,runtime;
                                  verify|check = check
  --sync                          Shorthand for --stage register,public,runtime
                                  (uses the domain-local developer profile)
  --check                         Shorthand for --stage check
  --surface <id[,id]>             Restrict runtime surfaces
  --developer-profile <stem>       Profile stem inside each domain directory
  --developer-app-id <anchor>      Installation anchor issuing developer session
  --output-dir <dir>              Override private signed-token root directory
  --concurrency <n>               Module concurrency (default bounded CPU/2)
  --timeout-ms <n>                HTTP timeout per request (default ${DEFAULT_TIMEOUT_MS})
  --dry-run                       Validate and print plan; no writes or HTTP
  --discover                      Fast app/module/OEM inventory (read-only)
  --coverage                      Audit that every module/app is covered by
                                  materialization surfaces, OEM bindings, and
                                  domain-named surface-config sets (read-only)
  --coverage-deep                 Coverage audit plus SHA-256 verification of
                                  every domain-named surface-config file
  --no-activate-apps              Leave registered applications in DRAFT instead of
                                  activating them (default: activate for authentication)
  --no-developer-recovery         Disable automatic passwordless-SSH recovery of the
                                  domain system developer when the local profile is
                                  missing or its login is rejected (default: recover)
  --fail-fast                     Stop scheduling after the first failed task
  --json                          Machine-readable output (never token values)
  --report <file>                 Write sanitized JSON report
  --help

Stages:
  register  Sync Deploy/IAM applications and anchors for the selected OEM module
            (system-developer profile; reuses one pre-minted Deploy+IAM credential pair;
            open-platform developer profiles are rejected for tenant/OEM surfaces);
  public    Materialize topology, client carriers, and domain surface configs;
  check     Verify materialized build context without writes;
  runtime   Issue signed runtime tokens through the OEM IAM API into a private dir.

Developer profiles are domain-isolated: ~/.sdkwork/iam-bootstrap/<domain>/<profile>.json.
register (non-dry-run) and runtime fail closed when the selected domain profile is missing.
`);
}

async function main() {
  const options = parseWorkspaceOemTokenArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return 0;
  }
  if (options.coverage) {
    const report = auditWorkspaceOemTokenCoverage({
      workspaceRoot: options.workspace,
      modules: options.modules,
      verifyHashes: options.coverageDeep,
    });
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `OEM access-token coverage: ${report.ok ? 'ok' : 'issues found'} — `
        + `${report.counts.modules} module(s) (${report.counts.oemModules} OEM-hosting, `
        + `${report.counts.singleIdentityModules} single-identity), ${report.counts.appRoots} app manifest root(s), `
        + `${report.counts.clientApps} client app(s), ${report.counts.tokenSurfaces} token surface(s), `
        + `${report.counts.releaseBindings} release-enabled binding(s), ${report.counts.errors} error(s) `
        + `in ${report.durationMs} ms.`,
      );
      for (const issue of report.errors) {
        console.error(
          `[coverage-error] ${issue.module}${issue.app ? `/${issue.app}` : ''}`
          + `${issue.domain ? ` @${issue.domain}` : ''}${issue.surfaceId ? ` ${issue.surfaceId}` : ''} `
          + `(${issue.code}): ${issue.message}`,
        );
      }
    }
    if (options.report) {
      writeFileSync(options.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }
    return report.ok ? 0 : 1;
  }
  if (options.discover) {
    const report = buildWorkspaceDiscoveryReport(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `Discovered ${report.moduleCount} module(s), ${report.appCount} app root(s), `
        + `${report.moduleCountWithCatalog} OEM catalog(s), `
        + `${report.undeclaredAppRootCount} undeclared app-root(s) in ${report.durationMs} ms `
        + `(workspace ${report.workspaceRoot}).`,
      );
      for (const module of report.modules) {
        const apps = module.apps.map((app) => `${app.relativeRoot}:${app.appKey || app.appName || '?'}`).join(', ');
        const oems = module.oemKeys.length > 0 ? ` oems=[${module.oemKeys.join(',')}]` : '';
        const catalogError = module.catalogError ? ` catalogError=${module.catalogError}` : '';
        const undeclared = module.undeclaredAppRoots.length > 0
          ? ` undeclared=[${module.undeclaredAppRoots.join(',')}]`
          : '';
        console.log(
          `- ${module.name}: ${module.appCount} app(s)${apps ? ` [${apps}]` : ''}${oems}${undeclared}${catalogError}`,
        );
      }
    }
    if (options.report) {
      writeFileSync(options.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }
    return 0;
  }
  const report = await generateWorkspaceOemAccessTokens(options);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const moduleError of report.moduleErrors) {
      console.error(`[module-error] ${moduleError.module}: ${moduleError.error}`);
    }
    const failures = report.tasks.filter((task) => task.status === 'failed');
    for (const failure of failures) {
      console.error(`[failed] ${failure.module} ${failure.domain}${failure.failedStage ? ` (${failure.failedStage})` : ''}: ${failure.error}`);
    }
    console.log(
      `OEM access tokens ${report.dryRun ? '(dry-run) ' : ''}${report.ok ? 'generated' : 'completed with failures'} `
      + `for ${report.oemDomains.join(', ') || '(none)'} [${report.stages.join(', ')}]: `
      + `${report.counts.completed}/${report.counts.tasks} task(s), ${report.counts.failed} failed, `
      + `${report.counts.skippedTasks} skipped, ${report.durationMs} ms.`,
    );
    if (options.report) console.log(`Report written: ${options.report}`);
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
