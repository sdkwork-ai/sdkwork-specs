#!/usr/bin/env node

/**
 * CLI: register every application of this workspace into Deploy and IAM.
 *
 * Usage:
 *   node sdkwork-specs/tools/register-applications.mjs --inventory out.json
 *   node sdkwork-specs/tools/register-applications.mjs --environment development --dry-run
 *   node sdkwork-specs/tools/register-applications.mjs --environment production --report out.json
 *
 * Exit codes:
 *   0  every selected item is created or reused, and the hand-off succeeded
 *   1  at least one item failed (count is reported; failures are never skipped)
 *   2  configuration is unusable (missing variables are named)
 *   3  no application matched the selection
 *
 * @module app-registration/cli
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  DEPLOY_APPLICATION_ID_ENV,
  IAM_MANAGEMENT_SETTINGS_ENV,
  NEW_REGISTRATION_DEPLOY_APP_KINDS,
  REGISTRATION_ENVIRONMENTS,
  REGISTRATION_SETTINGS_ENV,
  RegistrationConfigurationError,
  normalizeEnvironment,
  resolveRegistrationSettings,
} from './contract.mjs';
import { buildRegistrationInventory } from './inventory.mjs';
import { RegistrationAbortedError, registerApplications } from './register.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE_ROOT = path.resolve(__dirname, '..', '..', '..');

const HELP = `register-applications — register every app into Deploy and IAM

Usage:
  register-applications [options]

Selection:
  --workspace <dir>          Workspace root that contains the sdkwork-* repositories
                             (default: ${DEFAULT_WORKSPACE_ROOT})
  --environment <name>       ${REGISTRATION_ENVIRONMENTS.join('|')} (aliases: dev, local, prod)
  --scope repository|all|repo-root|surfaces
                             repository (default): one deploy application and one anchor
                             per repository — the root manifest, else the first surface
                             manifest — materialized into every declared surface.
                             all: every manifest root is its own deploy application, so
                             each surface gets its own anchor and only its own profile
                             files are materialized (--surface); surfaces: the same
                             surface-scoped registration, surface manifests only.
  --filter <regex>           Restrict by app id, app key, app name, or slug
  --only <id>                Register one application root (repeatable)
  --deployment-profile <p>   standalone|cloud override for env-file selection
                             (default: standalone for development/test, cloud otherwise)
  --primary-domain <pattern> IAM installation domain; supports {env} and {slug}
                             placeholders, e.g. "app.{env}.sdkwork.com". Falls back to
                             environments.<env>.accessUrl|deployUrl, then
                             backend.primaryDomain|domain. No source fails the plan.
  --deploy-app-kind <kind>   Explicit deploy application kind for a root that genuinely serves
                             several endpoint surfaces. The kind is otherwise derived from
                             runtime.family/framework, clientArchitectures, and
                             publish.platforms; a root whose facts cannot name one surface fails
                             closed instead of defaulting to API_SERVICE.
                             Values: ${NEW_REGISTRATION_DEPLOY_APP_KINDS.join('|')}
  --fix-app-types            Write a derived app.appType back into agent.app.config.json when the
                             declared value contradicts the proven surface (e.g. APP_HTML on a
                             Flutter root). Without it the contradiction fails the item.
  --repair-app-kind          Correct a draft deploy application found under the wrong appKind via
                             apps.update (the API refuses once it has platform targets or
                             releases), then re-provision its IAM applicationType. Without it a
                             mismatched row fails closed with the corrective action.

Execution:
  --dry-run                  Print the plan; no request, no file write
  --report <path>            Write the JSON report
  --json                     Print the whole report as JSON
  --inventory <path>         Write the registration inventory and exit
  --retries <n>              Attempts per item for retryable failures (default: 5;
                             429 waits at least Retry-After, then exponential backoff)
  --retry-delay <ms>         Base backoff between attempts (default: 500)
  --concurrency <n>          Applications registered in parallel, 1..8 (default: 2)
  --anchor-kind <kind>       deploy-application-id (default) | deploy-application-uuid
  --anchor-map <path>        JSON map of "<app-id>@<environment>" -> decimal deploy application id
  --allow-unverified-iam-binding  Accept an IAM response that does not echo deployApplicationId
  --no-register-environments Do not upsert the installation environment row (downgrade path;
                             the installation is then still enabled, which token issuance
                             rejects for this lifecycle)
  --no-write-anchor          Do not write ${DEPLOY_APPLICATION_ID_ENV} into the env configuration
  --no-record-deploy-uuid    Do not write SDKWORK_DEPLOY_APPLICATION_UUID bookkeeping
  --no-regenerate-topology   Do not re-run materialize-topology-env.mjs after writing the anchor
  --no-materialize           Do not re-run materialize-client-env.mjs (no profile token update)
  --include-servers-only     Also register roots classified as server-only. Such a root mints no
                             public client token (no accessToken carrier, no client application
                             directories, no declared scope), so by default it is skipped with the
                             reason recorded in the report instead of being failed for a missing
                             backend.accessTokenPermissionScope.
  --help                     Show this help

Environment (required unless --dry-run / --inventory):
  ${REGISTRATION_SETTINGS_ENV.deploy.baseUrl}    Deploy app-api origin
  ${REGISTRATION_SETTINGS_ENV.deploy.accessToken}       Deploy Access-Token
  ${REGISTRATION_SETTINGS_ENV.deploy.authToken}         Deploy Bearer auth token
  ${REGISTRATION_SETTINGS_ENV.iam.baseUrlCandidates[0]}   IAM backend origin
  ${REGISTRATION_SETTINGS_ENV.iam.authTokenCandidates[0]} or
  ${REGISTRATION_SETTINGS_ENV.iam.usernameCandidates[0]} +
  ${REGISTRATION_SETTINGS_ENV.iam.passwordCandidates[0]}
  ${REGISTRATION_SETTINGS_ENV.tenantId} / ${REGISTRATION_SETTINGS_ENV.organizationId}
                             Optional tenant scope (manifest values otherwise)
  ${IAM_MANAGEMENT_SETTINGS_ENV.accessTokenCandidates[0]} + ${IAM_MANAGEMENT_SETTINGS_ENV.authTokenCandidates[0]}
                             Optional dual-token session for the installation-environment
                             route; without it the session is minted from the developer
                             username + password.
`;

function readJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, ''));
}

/**
 * Parse command-line arguments.
 * @param argv - arguments without the node/script prefix
 * @returns the options
 */
export function parseArgs(argv) {
  const options = {
    workspaceRoot: DEFAULT_WORKSPACE_ROOT,
    environment: '',
    scope: 'repository',
    filterPattern: '',
    only: [],
    deploymentProfile: '',
    dryRun: false,
    reportPath: '',
    inventoryPath: '',
    json: false,
    maxAttempts: 5,
    retryDelayMs: 500,
    concurrency: 2,
    primaryDomainPattern: '',
    anchorKind: 'deploy-application-id',
    anchorMapPath: '',
    allowUnverifiedIamBinding: false,
    registerEnvironments: true,
    writeAnchor: true,
    recordDeployUuid: true,
    regenerateTopologyEnv: true,
    materialize: true,
    includeServersOnly: false,
    deployAppKind: '',
    fixAppTypes: false,
    repairAppKind: false,
    help: false,
  };
  const valueOf = (index, name) => {
    const value = String(argv[index + 1] ?? '').trim();
    if (!value) {
      throw new RegistrationConfigurationError(`${name} requires a value`);
    }
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--workspace':
        options.workspaceRoot = path.resolve(valueOf(index, arg));
        index += 1;
        break;
      case '--environment':
        options.environment = valueOf(index, arg);
        index += 1;
        break;
      case '--scope':
        options.scope = valueOf(index, arg);
        index += 1;
        break;
      case '--filter':
        options.filterPattern = valueOf(index, arg);
        index += 1;
        break;
      case '--only':
        options.only.push(valueOf(index, arg));
        index += 1;
        break;
      case '--deployment-profile':
        options.deploymentProfile = valueOf(index, arg);
        index += 1;
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--report':
        options.reportPath = path.resolve(valueOf(index, arg));
        index += 1;
        break;
      case '--inventory':
        options.inventoryPath = path.resolve(valueOf(index, arg));
        index += 1;
        break;
      case '--json':
        options.json = true;
        break;
      case '--retries':
        options.maxAttempts = Number(valueOf(index, arg));
        index += 1;
        break;
      case '--retry-delay':
        options.retryDelayMs = Number(valueOf(index, arg));
        index += 1;
        break;
      case '--concurrency':
        options.concurrency = Number(valueOf(index, arg));
        index += 1;
        break;
      case '--primary-domain':
        options.primaryDomainPattern = valueOf(index, arg);
        index += 1;
        break;
      case '--anchor-kind':
        options.anchorKind = valueOf(index, arg);
        index += 1;
        break;
      case '--deploy-app-kind':
        options.deployAppKind = valueOf(index, arg);
        index += 1;
        break;
      case '--fix-app-types':
        options.fixAppTypes = true;
        break;
      case '--repair-app-kind':
        options.repairAppKind = true;
        break;
      case '--anchor-map':
        options.anchorMapPath = path.resolve(valueOf(index, arg));
        index += 1;
        break;
      case '--allow-unverified-iam-binding':
        options.allowUnverifiedIamBinding = true;
        break;
      case '--no-register-environments':
        options.registerEnvironments = false;
        break;
      case '--no-write-anchor':
        options.writeAnchor = false;
        break;
      case '--no-record-deploy-uuid':
        options.recordDeployUuid = false;
        break;
      case '--no-regenerate-topology':
        options.regenerateTopologyEnv = false;
        break;
      case '--no-materialize':
        options.materialize = false;
        break;
      case '--include-servers-only':
        options.includeServersOnly = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new RegistrationConfigurationError(`unsupported option: ${arg}`);
    }
  }
  if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {
    throw new RegistrationConfigurationError('--retries must be a positive integer');
  }
  if (!Number.isInteger(options.retryDelayMs) || options.retryDelayMs < 0) {
    throw new RegistrationConfigurationError('--retry-delay must be a non-negative integer');
  }
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 8) {
    throw new RegistrationConfigurationError('--concurrency must be an integer in 1..8');
  }
  return options;
}

/**
 * Load an explicit anchor map.
 *
 * Accepted shapes:
 * - `{ "<app-id>@<environment>": "1234" }`
 * - `{ "anchors": [{ "app": "...", "environment": "...", "deployApplicationId": "1234" }] }`
 * @param filePath - absolute path
 * @returns flat `app@environment` map
 */
export function loadAnchorMap(filePath) {
  const document = readJsonFile(filePath);
  const map = {};
  const records = Array.isArray(document?.anchors) ? document.anchors : [];
  for (const record of records) {
    const app = String(record?.app ?? '').trim();
    const environment = String(record?.environment ?? '').trim();
    const anchor = String(record?.deployApplicationId ?? record?.anchor ?? '').trim();
    if (!app || !environment || !anchor) {
      continue;
    }
    map[`${app}@${environment}`] = anchor;
  }
  for (const [key, value] of Object.entries(document ?? {})) {
    if (key === 'anchors' || key === 'schemaVersion' || key === 'kind') {
      continue;
    }
    if (typeof value === 'string' || typeof value === 'number') {
      map[key] = String(value).trim();
    }
  }
  return map;
}

function writeReport(filePath, report) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

function printItemLines(report) {
  for (const entry of report.entries) {
    if (entry.status === 'skipped') {
      console.log(`[skipped] ${entry.label} (${entry.skipKind ?? 'serversOnly'}) ${entry.skipReason ?? ''}`.trim());
      continue;
    }
    if (entry.status === 'planned' || entry.status === 'invalid') {
      const defects = entry.defects?.length ? `  defects=${entry.defects.length}` : '';
      const domain = entry.primaryDomain ? ` domain=${entry.primaryDomain}` : '';
      const kind = entry.deployAppKind ? ` kind=${entry.deployAppKind}` : ' kind=-';
      const type = entry.applicationType ? ` type=${entry.applicationType}` : ' type=-';
      const repaired = entry.appTypeRepair ? ` appTypeFixed=${entry.appTypeRepair.appType}` : '';
      console.log(`[${entry.status}] ${entry.label}${kind}${type} slug=${entry.slug}${domain}${repaired}${defects}`);
      continue;
    }
    const anchor = entry.deployApplicationId || '-';
    const iam = entry.iam?.status ? `iam=${entry.iam.status}` : 'iam=-';
    const envRow = entry.installationEnvironment ?? {};
    const envKey = envRow.envKey ?? entry.environment ?? '';
    const envStatus = envRow.status ?? '-';
    const env = envKey ? ` env=${envKey}:${envStatus}` : '';
    const written = (entry.anchor?.written ?? []).length;
    const materialized = entry.materialize?.status ?? '-';
    const surfaceScoped = entry.materialize?.mode === 'surface'
      && (entry.materialize?.surfaces ?? []).length > 0
      ? ` surfaces=${entry.materialize.surfaces.join(',')}`
      : '';
    const line = `[${entry.status}] ${entry.label} group=${entry.anchorGroup ?? 'repository'} anchor=${
      anchor
    } uuid=${
      entry.deployApplicationUuid || '-'
    } ${iam}${env} anchorFiles=${written} materialize=${materialized}${surfaceScoped}`;
    console.log(entry.status === 'failed' ? `${line}\n    error: ${entry.error}` : line);
  }
}

function printDeforests(report) {
  const blocking = report.entries.filter((entry) => entry.status === 'invalid');
  for (const entry of blocking) {
    for (const defect of entry.defects ?? []) {
      console.error(`  invalid: ${defect}`);
    }
  }
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(HELP);
    return 0;
  }

  if (options.inventoryPath) {
    const inventory = buildRegistrationInventory({ workspaceRoot: options.workspaceRoot });
    writeReport(options.inventoryPath, inventory);
    console.log(
      `inventory: ${inventory.counts.applicationRoots} application root(s) in `
      + `${inventory.counts.repositories} repository(ies); `
      + `${inventory.counts.withPublicTokenCarrier} mints a public client token; `
      + `${inventory.counts.duplicateSlugs} slug collision group(s)`,
    );
    console.log(
      `scope requirement: materialized=${inventory.counts.scopeRequirement.materialized} `
      + `declared=${inventory.counts.scopeRequirement.declared} `
      + `missingClientEnvConfiguration=${inventory.counts.missingClientEnvConfiguration} `
      + `notApplicable=${inventory.counts.scopeRequirement.notApplicable}`
      + ` (${inventory.counts.missingPermissionScopeRequired} required scope(s) still empty)`,
    );
    console.log(`inventory written: ${options.inventoryPath}`);
    return 0;
  }

  if (!options.environment) {
    throw new RegistrationConfigurationError(
      `--environment is required (one of ${REGISTRATION_ENVIRONMENTS.join(', ')}); `
      + 'a registration run always targets exactly one lifecycle',
    );
  }
  const environment = normalizeEnvironment(options.environment);
  const anchorOverrides = options.anchorMapPath ? loadAnchorMap(options.anchorMapPath) : {};

  let settings;
  let settingsError;
  try {
    settings = resolveRegistrationSettings(process.env);
  } catch (error) {
    settingsError = error;
  }
  if (settingsError && !options.dryRun) {
    throw settingsError;
  }
  if (settingsError && options.dryRun) {
    console.error(`[register-applications] dry-run without credentials: ${settingsError.message}`);
  }

  const report = await registerApplications({
    ...options,
    workspaceRoot: options.workspaceRoot,
    environment,
    settings: settings ?? {
      deploy: { baseUrl: '', accessToken: '', authToken: '', timeoutMs: 10_000 },
      iam: { baseUrl: '', auth: {}, timeoutMs: 10_000 },
      tenantId: '',
      organizationId: '',
    },
    anchorOverrides,
  });

  if (options.reportPath) {
    writeReport(options.reportPath, report);
  }
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printItemLines(report);
    printDeforests(report);
    const counts = report.counts;
    console.log(
      `\nregister-applications ${environment}: planned=${counts.planned} created=${counts.created} `
      + `reused=${counts.reused} failed=${counts.failed}${counts.invalid ? ` invalid=${counts.invalid}` : ''}`
      + `${counts.skipped ? ` skipped=${counts.skipped}` : ''} `
      + `environmentsActive=${counts.environmentsActive}`
      + `${counts.environmentsSkipped ? ` environmentsSkipped=${counts.environmentsSkipped}` : ''}`
      + `${counts.environmentsDeduplicated ? ` environmentsDeduplicated=${counts.environmentsDeduplicated}` : ''} `
      + `anchorWritten=${counts.anchorWritten} materialized=${counts.materialized}`
      + `${counts.materializeFailed ? ` materializeFailed=${counts.materializeFailed}` : ''}`
      + `${counts.materializeConflict ? ` materializeConflict=${counts.materializeConflict}` : ''}`
      + ` surfaceScoped=${counts.surfaceScoped} surfaceMaterialized=${counts.surfaceMaterialized}`,
    );
    console.log(
      `selection: scope=${report.scope} deploymentProfile=${report.deploymentProfile} `
      + `anchorKind=${report.anchorKind} concurrency=${report.concurrency} dryRun=${report.dryRun}`
      + `${report.primaryDomainPattern ? ` primaryDomainPattern=${report.primaryDomainPattern}` : ''}`,
    );
    if (options.reportPath) {
      console.log(`report written: ${options.reportPath}`);
    }
  }

  if (!options.dryRun) {
    if (report.counts.failed > 0) {
      return 1;
    }
    if (report.counts.materializeFailed > 0 || report.counts.materializeConflict > 0) {
      return 1;
    }
  }
  return 0;
}

/**
 * Run the CLI and map failures onto the documented exit codes.
 *
 * Both entrypoints (`tools/register-applications.mjs` and this module) share
 * this mapping so the canonical invocation keeps exit code `2` for unusable
 * configuration and `3` for an empty selection instead of collapsing every
 * failure into `1`.
 * @param argv - arguments without the node/script prefix
 * @returns the process exit code
 */
export async function runMain(argv) {
  try {
    return await main(argv);
  } catch (error) {
    if (error instanceof RegistrationAbortedError) {
      console.error(`[register-applications] ${error.message}`);
      return 3;
    }
    if (error instanceof RegistrationConfigurationError) {
      console.error(`[register-applications] ${error.message}`);
      return 2;
    }
    console.error(
      `[register-applications] ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
    );
    return 1;
  }
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  runMain(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    });
}

export { main, HELP };
