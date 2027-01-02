#!/usr/bin/env node
/**
 * SDKWork package publish orchestrator.
 *
 * Discovers publishable packages across the workspace — multi-language SDK
 * consumer packages, React component libraries, and the workspace dependency
 * closure they need — runs build + tarball validation + publish for each, and
 * emits a JSON report as release evidence (RELEASE_SPEC.md §4,
 * PACKAGE_PUBLISH_SPEC.md).
 *
 * Authority:
 *  - PACKAGE_PUBLISH_SPEC.md (discovery, dependency closure, validation, publish)
 *  - SDK_SPEC.md §1 (owner-first, generated-only)
 *  - SDK_MANIFEST_SPEC.md §3 (family-root manifest SSOT)
 *  - SDK_PACKAGE_NAMING_SPEC.md §1.1 (consumer-only publish; transport forbidden)
 *  - RELEASE_SPEC.md §2 (SDK release type) §4 (release evidence)
 *
 * Usage:
 *   node bin/publish-all-sdks.mjs --list
 *   node bin/publish-all-sdks.mjs --scope all --allow-pre-release
 *   node bin/publish-all-sdks.mjs --scope component --language typescript
 *   node bin/publish-all-sdks.mjs --scope sdk --repo sdkwork-iam --language typescript
 *
 * Credentials are read from the environment, never from manifest or config:
 *   NPM_TOKEN, CARGO_REGISTRY_TOKEN, MAVEN_USERNAME, MAVEN_PASSWORD,
 *   MAVEN_GPG_PASSPHRASE, PUB_DEV_TOKEN, PYPI_TOKEN, GITHUB_TOKEN
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  discoverPublishableSdks,
  filterPublishable,
  describePublishable,
  SUPPORTED_LANGUAGES,
} from './lib/sdk-publish/discover-publishable-sdks.mjs';
import {
  discoverPublishableComponents,
  describePublishableComponent,
} from './lib/sdk-publish/discover-publishable-components.mjs';
import { matchesRepoSelection } from './lib/repo-selection.mjs';
import { buildPublishPlan, resolveItemPackage } from './lib/sdk-publish/publish-plan.mjs';
import { getPublisher } from './lib/sdk-publish/publisher-registry.mjs';
import { checkRemoteVersion } from './lib/sdk-publish/version-check.mjs';
import { publishedVersionInfo } from './lib/sdk-publish/registry.mjs';
import { resolveAutomaticVersion } from './lib/sdk-publish/auto-version.mjs';
import { ReportBuilder } from './lib/sdk-publish/report.mjs';
import { normalizeDtsSpecifiersInTarball } from './lib/sdk-publish/dts-normalize.mjs';
import { isPreRelease, toDisplayPath } from './lib/sdk-publish/util.mjs';
import { syncComponentDocs } from './lib/component-docs.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WORKSPACE = path.resolve(SPECS_ROOT, '..');

export const PUBLISH_SCOPES = ['all', 'sdk', 'component'];

/**
 * @param {string[]} argv
 */
export function parseCli(argv) {
  /** @type {{
   *   workspace: string,
   *   repos: string[],
   *   filter: string | null,
   *   families: string[],
   *   packages: string[],
   *   language: string,
   *   scope: string,
   *   dryRun: boolean,
   *   list: boolean,
   *   tag: string,
   *   access: string,
   *   skipBuild: boolean,
   *   allowPreRelease: boolean,
   *   skipStandardCheck: boolean,
   *   skipFacadeContract: boolean,
   *   verifyInstall: boolean,
   *   deferVerification: boolean,
   *   bumpDependencies: boolean,
   *   bump: string | null,
   *   report: string | null,
   *   help: boolean,
   * }} */
  const options = {
    workspace: DEFAULT_WORKSPACE,
    repos: [],
    filter: null,
    families: [],
    packages: [],
    language: 'all',
    scope: 'all',
    dryRun: false,
    list: false,
    tag: 'latest',
    access: 'public',
    skipBuild: false,
    allowPreRelease: false,
    skipStandardCheck: false,
    skipFacadeContract: false,
    verifyInstall: false,
    deferVerification: false,
    bumpDependencies: false,
    bump: 'auto',
    report: null,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--dry-run' || arg === '-n') {
      options.dryRun = true;
      continue;
    }
    if (arg === '--list') {
      options.list = true;
      continue;
    }
    if (arg === '--skip-build') {
      options.skipBuild = true;
      continue;
    }
    if (arg === '--allow-pre-release') {
      options.allowPreRelease = true;
      continue;
    }
    if (arg === '--no-bump') {
      options.bump = 'none';
      continue;
    }
    if (arg === '--skip-standard-check') {
      options.skipStandardCheck = true;
      continue;
    }
    if (arg === '--skip-facade-contract') {
      options.skipFacadeContract = true;
      continue;
    }
    if (arg === '--verify-install') {
      options.verifyInstall = true;
      continue;
    }
    if (arg === '--defer-verification') {
      options.deferVerification = true;
      continue;
    }
    if (arg === '--bump-dependencies') {
      options.bumpDependencies = true;
      continue;
    }
    if (arg === '--workspace') {
      options.workspace = path.resolve(argv[index + 1] ?? DEFAULT_WORKSPACE);
      index += 1;
      continue;
    }
    if (arg === '--repo') {
      const value = argv[index + 1] ?? '';
      options.repos.push(...value.split(',').map((entry) => entry.trim()).filter(Boolean));
      index += 1;
      continue;
    }
    if (arg === '--filter') {
      options.filter = argv[index + 1] ?? null;
      index += 1;
      continue;
    }
    if (arg === '--family') {
      const value = argv[index + 1] ?? '';
      options.families.push(...value.split(',').map((entry) => entry.trim()).filter(Boolean));
      index += 1;
      continue;
    }
    if (arg === '--package' || arg === '--packages') {
      const value = argv[index + 1] ?? '';
      options.packages.push(...value.split(',').map((entry) => entry.trim()).filter(Boolean));
      index += 1;
      continue;
    }
    if (arg === '--language') {
      options.language = argv[index + 1] ?? 'all';
      index += 1;
      continue;
    }
    if (arg === '--scope') {
      options.scope = argv[index + 1] ?? 'all';
      index += 1;
      continue;
    }
    if (arg === '--tag') {
      options.tag = argv[index + 1] ?? 'latest';
      index += 1;
      continue;
    }
    if (arg === '--access') {
      options.access = argv[index + 1] ?? 'public';
      index += 1;
      continue;
    }
    if (arg === '--bump') {
      options.bump = argv[index + 1] ?? null;
      index += 1;
      continue;
    }
    if (arg === '--report') {
      options.report = argv[index + 1] ?? null;
      index += 1;
      continue;
    }
    if (arg.startsWith('-')) {
      console.error(`unknown option: ${arg}`);
      printHelp();
      process.exit(2);
    }
    options.repos.push(arg);
  }

  return options;
}

function printHelp() {
  console.log(`sdkwork publish — package publish orchestrator (SDKs + React components)

Usage:
  node tools/publish-sdk.mjs [options] [repo...]
  node bin/publish-all-packages.mjs [options] [repo...]
  node bin/publish-all-sdks.mjs [options] [repo...]      # defaults to --scope sdk
  pnpm release:package:publish -- [options]              # all SDKs + React components

Options:
  --workspace <path>            workspace root (default: parent of sdkwork-specs)
  --scope <all|sdk|component>   what to publish (default: all)
                                  all       = SDK consumer packages + React component libraries
                                  sdk       = SDK consumer packages only
                                  component = React component libraries only
  --repo <name[,name...]>       limit to one or more repositories
  --filter <prefix>             limit to repositories whose name starts with <prefix>
  --family <stem|pkg>[,...]     limit to SDK families or component packages; repeatable,
                                  comma-separated values form a union (one or many)
  --package <name[,name...]>    publish exact npm package name(s); repeatable and
                                  comma-separated (alias: --packages). Intersects with
                                  repo/family/scope filters, so one package can be
                                  selected across every repository.
  --language <lang|all>         one of: ${SUPPORTED_LANGUAGES.join(', ')}, or all (default)
  --list                        list discovered packages (SDKs + components + closure) and exit
  --dry-run, -n                 discover + version-check, skip build/publish
  --tag <npm-dist-tag>          npm dist-tag (default: latest)
  --access <public|restricted>  npm scoped package access (default: public)
  --skip-build                  skip per-package build step
  --allow-pre-release           allow publishing 0.x / -rc / -beta versions
  --skip-standard-check         skip pre-publish check-sdk-standard gate
  --skip-facade-contract        skip pre-publish check-sdk-facade-contract gate
  --verify-install              after publish, run a fresh npm install smoke test
  --defer-verification          upload all packages first, then verify registry visibility and
                                  fresh installs concurrently after the batch finishes
  --bump-dependencies           apply --bump to closure dependencies too; without it closure
                                  dependencies keep their local version and publish only if
                                  that version is not already on the registry
  --bump <mode>                 version policy before publishing:
                                  auto (default): for selected npm TypeScript SDK/component
                                  packages, keep an
                                  unpublished local version when it is newer than the
                                  registry, otherwise bump patch until the version is
                                  unpublished; closure dependencies keep their version
                                  unless they are not yet published (or --bump-dependencies)
                                  patch|minor|major: bump every selected SDK/component once
                                  none: never bump; skip versions already on the registry
  --no-bump                     alias for --bump none
  --report <path>               write JSON report to this path
  --help, -h                    show usage

Discovery is filesystem-driven: a new repository/package appears automatically,
a deleted repository/package disappears. Workspace runtime dependencies of
published packages are added to the plan automatically and published first.

Credentials (env):
  NPM_TOKEN                     TypeScript / React (npmjs.com)
  CARGO_REGISTRY_TOKEN          Rust (crates.io)
  MAVEN_USERNAME                Java (Maven Central)
  MAVEN_PASSWORD                Java (Maven Central)
  MAVEN_GPG_PASSPHRASE          Java (Maven Central signing)
  PUB_DEV_TOKEN                 Flutter/Dart (pub.dev)
  PYPI_TOKEN                    Python (PyPI)
  GITHUB_TOKEN                  Go (GitHub Release, optional)

Examples:
  node bin/publish-all-packages.mjs --language typescript --list
  node bin/publish-all-packages.mjs --language typescript --allow-pre-release --verify-install
  node bin/publish-all-sdks.mjs --scope component --repo sdkwork-ui --dry-run
  node bin/publish-all-packages.mjs --language typescript --package @sdkwork/ui-pc-react --dry-run
  node bin/publish-all-packages.mjs --language typescript --package @sdkwork/core-pc-react,@sdkwork/ui-pc-react --dry-run
  node bin/publish-all-sdks.mjs --scope sdk --family sdkwork-iam-app-sdk,sdkwork-news-sdk --dry-run
  node bin/publish-all-packages.mjs --language typescript --bump-dependencies --allow-pre-release
`);
}

/**
 * @param {string} workspace
 * @param {string[]} [repos]
 * @returns {boolean}
 */
function runStandardCheck(workspace, repos = []) {
  console.log('Running check-sdk-standard...');
  const script = path.join(SPECS_ROOT, 'tools', 'check-sdk-standard.mjs');
  const args = [script, '--workspace', workspace];
  for (const repo of repos) args.push('--repo', repo);
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) {
    console.error(`check-sdk-standard failed to start: ${result.error.message}`);
    return false;
  }
  return result.status === 0;
}

/**
 * Ensure the SDK documentation set is complete and synchronized before any
 * package is built or published. A stale generated guide or capability index
 * must not ship beside a new package version.
 *
 * @param {string} workspace
 * @returns {boolean}
 */
function runDocsGate(workspace) {
  const checkScript = path.join(SPECS_ROOT, 'tools', 'check-sdk-docs-standard.mjs');
  const syncScript = path.join(SPECS_ROOT, 'tools', 'sync-sdk-docs.mjs');
  const check = () => spawnSync(process.execPath, [checkScript, '--workspace', workspace], {
    stdio: 'inherit',
    env: process.env,
  });

  console.log('Checking SDK documentation...');
  let result = check();
  if (result.error) {
    console.error(`SDK documentation check failed to start: ${result.error.message}`);
    return false;
  }
  if (result.status === 0) return true;

  console.log('SDK documentation is stale or incomplete; syncing before publish...');
  const sync = spawnSync(process.execPath, [syncScript, '--workspace', workspace, '--apply'], {
    stdio: 'inherit',
    env: process.env,
  });
  if (sync.error || sync.status !== 0) {
    console.error(`SDK documentation sync failed${sync.error ? `: ${sync.error.message}` : ''}.`);
    return false;
  }

  console.log('Re-checking SDK documentation...');
  result = check();
  if (result.error) {
    console.error(`SDK documentation re-check failed to start: ${result.error.message}`);
    return false;
  }
  return result.status === 0;
}

/**
 * React component libraries have human-facing README guides plus generated
 * release metadata. A stale README block or stale component.spec.json version
 * must not ship in a published tarball, so check, auto-sync, and re-check before
 * any component build.
 *
 * @param {string} workspace
 * @returns {boolean}
 */
function runComponentDocsGate(workspace) {
  const checkScript = path.join(SPECS_ROOT, 'tools', 'check-component-docs-standard.mjs');
  const syncScript = path.join(SPECS_ROOT, 'tools', 'sync-component-docs.mjs');
  const check = () => spawnSync(process.execPath, [checkScript, '--workspace', workspace], {
    stdio: 'inherit',
    env: process.env,
  });

  console.log('Checking React component documentation...');
  let result = check();
  if (result.error) {
    console.error(`React component documentation check failed to start: ${result.error.message}`);
    return false;
  }
  if (result.status === 0) return true;

  console.log('React component documentation is stale or incomplete; syncing before publish...');
  const sync = spawnSync(process.execPath, [syncScript, '--workspace', workspace, '--apply'], {
    stdio: 'inherit',
    env: process.env,
  });
  if (sync.error || sync.status !== 0) {
    console.error(`React component documentation sync failed${sync.error ? `: ${sync.error.message}` : ''}.`);
    return false;
  }

  console.log('Re-checking React component documentation...');
  result = check();
  if (result.error) {
    console.error(`React component documentation re-check failed to start: ${result.error.message}`);
    return false;
  }
  return result.status === 0;
}

/**
 * Verify that local development entrypoints and the release dist-entrypoint
 * projection both describe an installable package. This catches packages that
 * only work through workspace aliases or only work after a partial build.
 *
 * @param {string} workspace
 * @returns {boolean}
 */
function runDualModeGate(workspace) {
  console.log('Checking SDK dual-mode contract...');
  const script = path.join(SPECS_ROOT, 'tools', 'check-sdk-dual-mode.mjs');
  const result = spawnSync(process.execPath, [script, '--workspace', workspace], {
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) {
    console.error(`SDK dual-mode check failed to start: ${result.error.message}`);
    return false;
  }
  return result.status === 0;
}

/**
 * A composed facade must only re-export names the generated transport actually
 * emits. Stale hard-coded names (for example SdkworkClient when the generator
 * emits SdkworkCustomClient) pass install and declaration checks but fail at
 * ESM import time in a third-party consumer.
 *
 * @param {string} workspace
 * @returns {boolean}
 */
function runFacadeContractGate(workspace) {
  console.log('Checking SDK facade export contract...');
  const script = path.join(SPECS_ROOT, 'tools', 'check-sdk-facade-contract.mjs');
  const result = spawnSync(process.execPath, [script, '--workspace', workspace], {
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) {
    console.error(`check-sdk-facade-contract failed to start: ${result.error.message}`);
    return false;
  }
  return result.status === 0;
}

/**
 * Resolve the package name a publishable item registers in its package registry.
 * SDK items use their family stem for selection; the published package name is
 * the consumer package declared by the SDK publisher (for example
 * @sdkwork/iam-app-sdk rather than the family stem sdkwork-iam-app-sdk).
 *
 * @param {object} item
 * @returns {string}
 */
export function itemPackageName(item) {
  if (!item) return '';
  if (item.kind === 'component' || item.kind === 'dependency') return item.sdkFamily ?? '';
  const resolved = resolveItemPackage(item);
  if (resolved?.pkg?.name) return resolved.pkg.name;
  const publisher = getPublisher(item.language);
  if (publisher && typeof publisher.detect === 'function') {
    try {
      const detected = publisher.detect(item.familyRoot, item.manifest);
      if (detected?.packageName) return detected.packageName;
    } catch { /* fall back to the family stem */ }
  }
  return item.sdkFamily ?? '';
}

/**
 * A family selector may name an SDK stem, a package name, a component package,
 * or a component directory stem. Multiple families combine as a union.
 *
 * @param {object} item
 * @param {string[]} families
 * @returns {boolean}
 */
export function matchesFamilySelection(item, families) {
  if (!families || families.length === 0) return true;
  const names = new Set([item.sdkFamily, item.familyStem, itemPackageName(item)].filter(Boolean));
  return families.some((family) => names.has(family) || names.has(`@sdkwork/${family}`));
}

/**
 * @param {object} item
 * @param {string[]} packages
 * @returns {boolean}
 */
export function matchesPackageSelection(item, packages) {
  if (!packages || packages.length === 0) return true;
  return packages.includes(itemPackageName(item));
}

/**
 * Auto/explicit bump policy applies to selected SDK/component targets only
 * unless the caller explicitly opts into releasing closure dependencies too.
 * @param {string} kind
 * @param {object} opts
 * @returns {boolean}
 */
export function bumpAppliesToItem(kind, opts) {
  return kind !== 'dependency' || Boolean(opts.bumpDependencies);
}

function baseMatchesComponent(item, opts) {
  if (!matchesRepoSelection(item.repoName, opts.repos, opts.filter)) return false;
  if (opts.language !== 'all' && opts.language !== 'typescript') return false;
  return true;
}

/**
 * Resolve scope, repository, family and exact-package selectors for a publish
 * run. Selectors are a union inside their category and an intersection across
 * categories: `--repo sdkwork-ui --package @sdkwork/ui-pc-react` selects that
 * one package, while repeated `--package` flags select every named package.
 *
 * @param {string} workspace
 * @param {object} [options]
 */
export function selectPublishTargets(workspace, options = {}) {
  const opts = {
    scope: 'all',
    language: 'all',
    repos: [],
    filter: null,
    families: [],
    packages: [],
    ...options,
  };
  const allSdks = discoverPublishableSdks(workspace);
  const allComponents = opts.scope === 'sdk' ? [] : discoverPublishableComponents(workspace);
  const baseSdks = opts.scope === 'component'
    ? []
    : filterPublishable(allSdks, { repos: opts.repos, filter: opts.filter, language: opts.language });
  const baseComponents = allComponents.filter((item) => baseMatchesComponent(item, opts));
  const candidates = [...baseSdks, ...baseComponents];
  const families = opts.families ?? [];
  const packages = opts.packages ?? [];
  const matchedFamilies = new Set();
  for (const item of candidates) {
    for (const family of families) {
      if (matchesFamilySelection(item, [family])) matchedFamilies.add(family);
    }
  }
  const familyMatched = candidates.filter((item) => matchesFamilySelection(item, families));
  const availablePackages = new Set(familyMatched.map((item) => itemPackageName(item)).filter(Boolean));
  const matchedPackages = new Set(packages.filter((name) => availablePackages.has(name)));
  const unmatchedPackages = packages.filter((name) => !matchedPackages.has(name));
  const unmatchedFamilies = families.filter((family) => !matchedFamilies.has(family));
  const selected = familyMatched.filter((item) => packages.length === 0 || matchedPackages.has(itemPackageName(item)));
  return {
    allSdks,
    allComponents,
    sdkTargets: selected.filter((item) => (item.kind ?? 'sdk') === 'sdk'),
    componentTargets: selected.filter((item) => item.kind === 'component'),
    targets: selected,
    unmatchedFamilies,
    unmatchedPackages,
  };
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseCli(argv);
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (opts.language !== 'all' && !SUPPORTED_LANGUAGES.includes(opts.language)) {
    console.error(`unknown language: ${opts.language}`);
    console.error(`supported: ${SUPPORTED_LANGUAGES.join(', ')}`);
    process.exit(2);
  }
  if (!PUBLISH_SCOPES.includes(opts.scope)) {
    console.error(`unknown scope: ${opts.scope}`);
    console.error(`supported: ${PUBLISH_SCOPES.join(', ')}`);
    process.exit(2);
  }
  if (opts.bump && !['auto', 'none', 'patch', 'minor', 'major'].includes(opts.bump)) {
    console.error(`invalid --bump value: ${opts.bump} (must be auto|none|patch|minor|major)`);
    process.exit(2);
  }

  const workspace = path.resolve(opts.workspace);
  const mode = opts.list ? 'list' : (opts.dryRun ? 'dry-run' : 'publish');
  const startedAt = new Date().toISOString();
  const report = new ReportBuilder({ mode, workspace, startedAt });
  const hasExplicitRepoSelection = opts.repos.length > 0 || opts.filter !== null;
  const hasExplicitSelection = hasExplicitRepoSelection || opts.families.length > 0 || opts.packages.length > 0;
  /** @type {Array<{ item: object, packageName: string, version: string, publisher: object, pubResult: object, pubMs: number }>} */
  const pendingVerifications = [];

  console.log(`sdkwork publish (${mode})`);
  console.log(`  workspace: ${toDisplayPath(workspace)}`);
  const repoLabel = opts.repos.length > 0 ? opts.repos.join(',') : (opts.filter ?? '*');
  console.log(`  filters:   scope=${opts.scope} repo=${repoLabel} family=${opts.families.length ? opts.families.join(',') : '*'} package=${opts.packages.length ? opts.packages.join(',') : '*'} language=${opts.language}`);

  const selection = selectPublishTargets(workspace, opts);
  const { allSdks, allComponents } = selection;
  let targets = selection.targets;

  console.log(`  discovered: ${allSdks.length} sdk package(s), ${allComponents.length} react component package(s), ${targets.length} after filters`);

  if (selection.unmatchedFamilies.length > 0) {
    console.error(`No publishable packages matched families: ${selection.unmatchedFamilies.join(', ')}`);
    process.exit(1);
  }

  if (selection.unmatchedPackages.length > 0) {
    console.error(`No publishable packages matched packages: ${selection.unmatchedPackages.join(', ')}`);
    process.exit(1);
  }

  if (hasExplicitRepoSelection && targets.length === 0) {
    const repoHasSdks = filterPublishable(allSdks, { repos: opts.repos, filter: opts.filter }).length > 0;
    const repoHasComponents = allComponents.some((item) => matchesRepoSelection(item.repoName, opts.repos, opts.filter));
    if (!repoHasSdks && !repoHasComponents) {
      console.error('No repositories matched the requested selection.');
      process.exit(1);
    }
    console.error('Matched repositories declare no publishable packages for the current filters.');
    process.exit(1);
  }

  // Expand runtime workspace dependencies and order by dependency direction.
  let plan = { items: targets, additions: [], errors: [] };
  let plannedVersions = new Map();
  if (targets.length > 0) {
    plan = buildPublishPlan({ workspaceRoot: workspace, items: targets });
    if (plan.additions.length > 0) {
      console.log(`  dependency closure added ${plan.additions.length} package(s):`);
      for (const addition of plan.additions) {
        const info = resolveItemPackage(addition);
        console.log(`    + ${addition.sdkFamily}@${info?.pkg?.version ?? '?'} @ ${toDisplayPath(addition.languageRoot)}`);
      }
    }
    if (plan.errors.length > 0) {
      console.error('');
      console.error('publish plan failed:');
      for (const error of plan.errors) console.error(`  - ${error}`);
      process.exit(1);
    }
    targets = plan.items;
    for (const item of targets) {
      const info = resolveItemPackage(item);
      if (info?.pkg?.name && info.pkg.version) plannedVersions.set(info.pkg.name, info.pkg.version);
    }
  }

  if (opts.list) {
    if (targets.length === 0) {
      console.log('No publishable packages discovered for the selected filters.');
      process.exit(0);
    }
    for (const item of targets) {
      if (item.kind === 'component') console.log(describePublishableComponent(item));
      else if (item.kind === 'dependency') console.log(`${item.repoName}/${item.sdkFamily} [dependency] @ ${toDisplayPath(item.languageRoot)}`);
      else console.log(describePublishable(item));
    }
    console.log(`\n${targets.length} package(s)`);
    process.exit(0);
  }

  if (targets.length === 0) {
    console.log('nothing to publish');
    report.printConsole();
    if (opts.report) report.write(path.resolve(opts.report));
    process.exit(0);
  }

  if (!opts.dryRun && !runDocsGate(workspace)) {
    console.error('Aborting publish: SDK documentation is incomplete or stale.');
    process.exit(1);
  }

  if (!opts.dryRun && !runComponentDocsGate(workspace)) {
    console.error('Aborting publish: React component documentation is incomplete or stale.');
    process.exit(1);
  }

  if (!opts.dryRun && !runDualModeGate(workspace)) {
    console.error('Aborting publish: SDK dual-mode packaging contract failed.');
    process.exit(1);
  }

  if (!opts.skipFacadeContract && !opts.dryRun && !runFacadeContractGate(workspace)) {
    console.error('Aborting publish: SDK facade export contract failed.');
    process.exit(1);
  }

  if (!opts.skipStandardCheck && !opts.dryRun) {
    const standardRepos = hasExplicitSelection
      ? [...new Set(targets.map((item) => item.repoName).filter(Boolean))]
      : [];
    if (!runStandardCheck(workspace, standardRepos)) {
      console.error('Aborting publish: check-sdk-standard failed.');
      process.exit(1);
    }
  }

  for (const item of targets) {
    console.log('');
    console.log(`• ${describeItem(item)}`);
    try {
      await processOne(item, opts, report, plannedVersions, pendingVerifications);
    } catch (err) {
      // One package's unexpected failure (e.g. transient network error during
      // preflight) must not abort the remaining publish run.
      const detail = `unexpected error while publishing: ${err?.message || err}`;
      report.add(makeItem(item, '', '', 'failed', detail, 0));
      console.log(`  failed: ${detail}`);
    }
  }

  await verifyPendingPackages(pendingVerifications, opts, report);

  report.printConsole();
  if (opts.report) {
    const reportPath = path.resolve(opts.report);
    report.write(reportPath);
    console.log(`\nreport written: ${toDisplayPath(reportPath)}`);
  }

  const s = report.summary();
  process.exit(s.failed > 0 ? 1 : 0);
}

function describeItem(item) {
  if (item.kind === 'component') return describePublishableComponent(item);
  if (item.kind === 'dependency') return `${item.repoName}/${item.sdkFamily} [workspace dependency] @ ${toDisplayPath(item.languageRoot)}`;
  return describePublishable(item);
}

async function processOne(item, opts, report, plannedVersions, pendingVerifications) {
  const kind = item.kind ?? 'sdk';
  const publisher = getPublisher(item.language);
  if (!publisher) {
    report.add(makeItem(item, '', '', 'failed', 'no publisher registered', 0));
    console.log('  failed: no publisher registered');
    return;
  }

  const detected = kind === 'sdk'
    ? publisher.detect(item.familyRoot, item.manifest)
    : (typeof publisher.detectPackage === 'function' ? publisher.detectPackage(item.languageRoot) : null);
  if (!detected) {
    report.add(makeItem(item, '', '', 'skipped', 'no publishable package detected', 0));
    console.log('  skipped: no publishable package detected');
    return;
  }

  const { packageName, version: detectedVersion, packagePath } = detected;
  console.log(`  package: ${packageName}@${detectedVersion} (${kind})`);

  let version = detectedVersion;
  let remoteProbe = null;
  const supportsBump = typeof publisher.bumpPackageVersion === 'function';
  const bumpApplies = bumpAppliesToItem(kind, opts);

  // Validate credentials before changing any manifest. A failed or unauthenticated
  // run must not leave a version bump behind without a published package.
  if (!publisher.hasCredentials(process.env) && !opts.dryRun) {
    report.add(makeItem(item, packageName, version, 'skipped', `missing credential: ${publisher.credentialName()}`, 0));
    console.log(`  skipped: missing credential (${publisher.credentialName()})`);
    return;
  }

  if (opts.bump === 'auto') {
    // Automatic bumping applies to the npm TypeScript publisher. Other registries
    // keep the idempotent "skip an existing version" behavior unless the caller
    // selects an explicit bump level.
    if (item.language === 'typescript' && supportsBump && bumpApplies) {
      let remoteInfo;
      try {
        remoteInfo = await publishedVersionInfo(packageName);
      } catch (err) {
        const reason = `automatic version resolution failed: ${err?.message || err}`;
        report.add(makeItem(item, packageName, version, 'failed', reason, 0));
        console.log(`  failed: ${reason}`);
        return;
      }

      const next = resolveAutomaticVersion({
        currentVersion: version,
        latestVersion: remoteInfo.latest,
        publishedVersions: remoteInfo.versions,
      });
      if (next.bumped) {
        if (opts.dryRun) {
          version = next.version;
          console.log(`  bump:    ${detectedVersion} → ${version} (auto; dry-run)`);
        } else {
          let bumpResult = { ok: true };
          while (version !== next.version) {
            bumpResult = publisher.bumpPackageVersion(packagePath, 'patch');
            if (!bumpResult.ok) break;
            if (!bumpResult.version || bumpResult.version === version) {
              bumpResult = { ok: false, detail: 'version bump did not advance package.json' };
              break;
            }
            version = bumpResult.version;
          }
          if (!bumpResult.ok) {
            report.add(makeItem(item, packageName, version, 'failed', bumpResult.detail, 0));
            console.log(`  failed: bump failed: ${bumpResult.detail}`);
            return;
          }
          console.log(`  bumped:  ${detectedVersion} → ${version} (auto)`);
        }
      }
      // The resolver selected a version that is not present in the registry.
      remoteProbe = { exists: false };
    }
  } else if (['patch', 'minor', 'major'].includes(opts.bump) && bumpApplies) {
    if (!supportsBump) {
      report.add(makeItem(item, packageName, version, 'failed', `publisher does not support --bump (${item.language})`, 0));
      console.log(`  failed: --bump not supported for ${item.language}`);
      return;
    }
    const bumpResult = publisher.bumpPackageVersion(packagePath, opts.bump);
    if (!bumpResult.ok) {
      report.add(makeItem(item, packageName, version, 'failed', bumpResult.detail, 0));
      console.log(`  failed: bump failed: ${bumpResult.detail}`);
      return;
    }
    version = bumpResult.version;
    console.log(`  bumped:  ${detectedVersion} → ${version}`);
  }

  if (kind === 'dependency' && !bumpApplies && ['auto', 'patch', 'minor', 'major'].includes(opts.bump)) {
    console.log('  version: closure dependency keeps its local version (use --bump-dependencies to bump it)');
  }

  if (kind === 'component' && version !== detectedVersion && !opts.dryRun) {
    const synced = syncComponentDocs(opts.workspace, { apply: true, packageNames: [packageName] });
    if (!synced.ok) {
      const reason = `component documentation sync failed: ${synced.errors.join('; ')}`;
      report.add(makeItem(item, packageName, version, 'failed', reason, 0));
      console.log(`  failed: ${reason}`);
      return;
    }
    console.log('  docs:    refreshed component README metadata and component.spec.json');
  }

  // Later packages in the same plan resolve workspace dependencies against this
  // map. It must track a version bumped earlier in this run.
  if (plannedVersions.has(packageName)) plannedVersions.set(packageName, version);

  if (!opts.allowPreRelease && isPreRelease(version)) {
    report.add(makeItem(item, packageName, version, 'skipped', 'pre-release version (use --allow-pre-release)', 0));
    console.log('  skipped: pre-release version');
    return;
  }

  const probe = remoteProbe ?? await checkRemoteVersion(item.language, packageName, version, {
    repoUrl: detected.repoUrl,
  });
  if (probe.exists === true) {
    report.add(makeItem(item, packageName, version, 'skipped', `already published on ${publisher.registry}`, 0));
    console.log(`  skipped: ${version} already published on ${publisher.registry}`);
    return;
  }
  if (probe.exists === null) {
    console.log(`  warn: version probe inconclusive (${probe.detail ?? 'unknown'})`);
  }

  if (opts.dryRun) {
    report.add(makeItem(item, packageName, version, 'dry-run', `${publisher.registry} publish (dry-run)`, 0));
    console.log(`  dry-run: would publish to ${publisher.registry}`);
    return;
  }

  const buildStart = Date.now();
  const buildResult = publisher.build(packagePath, { skipBuild: opts.skipBuild });
  const buildMs = Date.now() - buildStart;
  if (!buildResult.ok) {
    report.add(makeItem(item, packageName, version, 'failed', buildResult.detail, buildMs));
    console.log(`  failed: ${buildResult.detail}`);
    return;
  }
  console.log(`  build:   ${buildResult.detail} (${buildMs}ms)`);

  // TypeScript / npm packages go through pack + tarball validation before publish.
  if (typeof publisher.pack === 'function' && typeof publisher.validateArtifact === 'function') {
    const packed = publisher.pack(packagePath);
    if (!packed.ok) {
      report.add(makeItem(item, packageName, version, 'failed', packed.detail, 0));
      console.log(`  failed: ${packed.detail}`);
      return;
    }
    try {
      // PACKAGE_PUBLISH_SPEC.md §3.1: tsc writes extensionless relative
      // specifiers into .d.ts; rewrite them to explicit .js before validation
      // so nodenext/node16 consumers can resolve every declaration file.
      const dtsNormalized = normalizeDtsSpecifiersInTarball(packed.tarballPath);
      if (dtsNormalized.changed > 0) {
        console.log(`  dts:     normalized ${dtsNormalized.changed} relative specifier(s) to explicit .js`);
      }
      const validation = await publisher.validateArtifact({
        tarballPath: packed.tarballPath,
        packageName,
        version,
        plannedVersions,
      });
      for (const warning of validation.warnings) console.log(`  warn:   ${warning}`);
      if (!validation.ok) {
        const reason = `publish preflight failed: ${validation.errors.join('; ')}`;
        report.add(makeItem(item, packageName, version, 'failed', reason, 0));
        console.log(`  failed: ${reason}`);
        return;
      }
      console.log(`  packed:  validated ${validation.files.length} file(s)`);

      const pubStart = Date.now();
      const pubResult = publisher.publish(packagePath, {
        tag: opts.tag,
        access: opts.access,
        version,
        env: process.env,
        tarballPath: packed.tarballPath,
      });
      const pubMs = Date.now() - pubStart;
      if (!pubResult.ok) {
        report.add(makeItem(item, packageName, version, 'failed', pubResult.detail, pubMs));
        console.log(`  failed: ${pubResult.detail}`);
        return;
      }

      if (opts.deferVerification) {
        pendingVerifications.push({ item, packageName, version, publisher, pubResult, pubMs });
        console.log(`  uploaded: ${pubResult.detail} (registry verification deferred)`);
        return;
      }

      let detail = `${pubResult.detail}; verified on registry`;
      if (typeof publisher.verifyPublishedVersion === 'function') {
        const verified = await publisher.verifyPublishedVersion(packageName, version);
        if (!verified.ok) {
          const reason = `published but registry verification failed: ${verified.detail}`;
          report.add(makeItem(item, packageName, version, 'failed', reason, pubMs, publisher.registry));
          console.log(`  failed: ${reason}`);
          return;
        }
      }

      if (opts.verifyInstall && typeof publisher.verifyInstall === 'function') {
        console.log('  verify:  running fresh npm install + consumer verification...');
        const install = await publisher.verifyInstall(packageName, version, { typecheck: kind === 'component' });
        if (!install.ok) {
          const reason = `published but install verification failed: ${install.detail}`;
          report.add(makeItem(item, packageName, version, 'failed', reason, pubMs, publisher.registry));
          console.log(`  failed: ${reason}`);
          return;
        }
        detail += `; ${install.detail}`;
        console.log(`  verify:  ${install.detail}`);
      }

      report.add(makeItem(item, packageName, version, 'success', detail, pubMs, publisher.registry));
      console.log(`  ok:      ${pubResult.detail} (${pubMs}ms)`);
    } finally {
      if (typeof publisher.cleanupPackDir === 'function') publisher.cleanupPackDir(packed.packDir);
    }
    return;
  }

  const pubStart = Date.now();
  const pubResult = publisher.publish(packagePath, {
    tag: opts.tag,
    access: opts.access,
    version,
    env: process.env,
  });
  const pubMs = Date.now() - pubStart;
  if (!pubResult.ok) {
    report.add(makeItem(item, packageName, version, 'failed', pubResult.detail, pubMs));
    console.log(`  failed: ${pubResult.detail}`);
    return;
  }
  report.add(makeItem(item, packageName, version, 'success', pubResult.detail, pubMs, publisher.registry));
  console.log(`  ok:      ${pubResult.detail} (${pubMs}ms)`);
}

/**
 * Verify uploaded packages after the whole batch has been sent to npm. Public
 * registry replication is eventually consistent; running these checks after
 * all uploads (with bounded concurrency) avoids serializing minutes of CDN lag
 * while still refusing to report success until visibility and install prove it.
 *
 * @param {Array<{ item: object, packageName: string, version: string, publisher: object, pubResult: object, pubMs: number }>} pending
 * @param {object} opts
 * @param {ReportBuilder} report
 */
async function verifyPendingPackages(pending, opts, report) {
  if (pending.length === 0) return;
  console.log(`\nVerifying ${pending.length} published package(s)...`);
  let cursor = 0;
  const worker = async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      const entry = pending[index];
      if (!entry) return;
      const { item, packageName, version, publisher, pubResult, pubMs } = entry;
      let detail = `${pubResult.detail}; verified on registry`;
      try {
        if (typeof publisher.verifyPublishedVersion === 'function') {
          const verified = await publisher.verifyPublishedVersion(packageName, version);
          if (!verified.ok) {
            const reason = `published but registry verification failed: ${verified.detail}`;
            report.add(makeItem(item, packageName, version, 'failed', reason, pubMs, publisher.registry));
            console.log(`  failed: ${packageName}@${version}: ${reason}`);
            continue;
          }
        }
        if (opts.verifyInstall && typeof publisher.verifyInstall === 'function') {
          const install = await publisher.verifyInstall(packageName, version, { typecheck: item.kind === 'component' });
          if (!install.ok) {
            const reason = `published but install verification failed: ${install.detail}`;
            report.add(makeItem(item, packageName, version, 'failed', reason, pubMs, publisher.registry));
            console.log(`  failed: ${packageName}@${version}: ${reason}`);
            continue;
          }
          detail += `; ${install.detail}`;
        }
        report.add(makeItem(item, packageName, version, 'success', detail, pubMs, publisher.registry));
        console.log(`  ok:      ${packageName}@${version} verified`);
      } catch (err) {
        const reason = `published but verification errored: ${err?.message || err}`;
        report.add(makeItem(item, packageName, version, 'failed', reason, pubMs, publisher.registry));
        console.log(`  failed: ${packageName}@${version}: ${reason}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, pending.length) }, () => worker()));
}

function makeItem(item, packageName, version, status, reason, durationMs, registry) {
  return {
    repo: item.repoName,
    family: item.sdkFamily,
    kind: item.kind ?? 'sdk',
    language: item.language,
    packageName,
    version,
    status,
    registry,
    durationMs,
    reason,
    languageRoot: toDisplayPath(item.languageRoot),
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
}

if (isMainModule()) {
  main().catch((err) => {
    console.error('publish-sdk fatal:', err);
    process.exit(1);
  });
}
