#!/usr/bin/env node

/**
 * Per-module audit for the standalone/cloud browser build system
 * (ENVIRONMENT_SPEC.md §5.1.0.1, PNPM_SCRIPT_SPEC.md §4.2,
 * SDKWORK_WEBSERVER_SPEC.md §17.4).
 *
 * Checks per module (sdkwork-* with pc/h5 apps):
 *   A. manifest runtime.supportedDeploymentProfiles declaration
 *   B. repo deployment config environments.*.cloudApiBaseUrl
 *   C. app deployment config: profile matrix + materialization
 *   D. runtime-env sources: canonical names + value rules
 *   E. legacy runtime-env filenames (historical baggage)
 *   F. legacy dist layout dirs (dist/{dev,test,staging,prod})
 *   G. legacy .env.cloud.* off-edge API hosts
 *
 * Usage:
 *   node tools/audit-browser-workspace.mjs --workspace <sdkwork-space-root>
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  deriveCloudApiOriginsFromTopology,
  expectedPlatformGatewayHost,
  readRepositoryTopology,
  validateCloudApiOriginListForEnvironment,
} from './browser-cloud-api-base.mjs';
import { discoverBrowserAppRoots, materializeBrowserRuntimeEnv } from './build-browser-client.mjs';
import { DEFAULT_PRODUCT_BASE_DOMAINS } from './webserver/host-registry.mjs';

const ENVIRONMENTS = ['development', 'test', 'staging', 'demo', 'production'];
const PROFILES = ['standalone', 'cloud'];
const LEGACY_DIST_ALIASES = ['dev', 'test', 'staging', 'prod'];
const SDK_URL_KEY = /API_BASE_URL|API_GATEWAY|API_EDGE|_API_URL/;

function isAllowedCloudApiHost(hostname, environment) {
  return expectedEdgeHosts(environment).includes(String(hostname ?? '').trim().toLowerCase());
}

function cloudApiUrlUsesAllowedHosts(value, environment) {
  const segments = String(value ?? '').split(/[,;]+/u);
  for (const segment of segments) {
    const token = segment.trim();
    if (!token) continue;
    let url;
    try {
      url = new URL(token);
    } catch {
      return false;
    }
    if (!isAllowedCloudApiHost(url.hostname, environment)) {
      return false;
    }
  }
  return segments.some((segment) => segment.trim().length > 0);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function findBrowserRuntimeEnvDir(appRoot) {
  for (const relative of ['etc/browser', 'config/browser']) {
    const candidate = path.join(appRoot, relative);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  return path.join(appRoot, 'etc', 'browser');
}

function expectedEdgeHosts(environment) {
  return DEFAULT_PRODUCT_BASE_DOMAINS.map((baseDomain) => expectedPlatformGatewayHost(environment, baseDomain));
}

function auditRepo(repositoryRoot, repoName) {
  const issues = [];
  const apps = discoverBrowserAppRoots(repositoryRoot);
  if (apps.length === 0) {
    return { apps: 0, issues: [] };
  }

  // A. manifest
  const manifestPath = path.join(repositoryRoot, 'agent.app.config.json');
  let declaredProfiles = null;
  if (fs.existsSync(manifestPath)) {
    try {
      declaredProfiles = readJson(manifestPath).runtime?.supportedDeploymentProfiles;
    } catch {
      issues.push('A: manifest is not valid JSON');
    }
  } else {
    issues.push('A: agent.app.config.json missing');
  }
  const isStandaloneOnly = repoName === 'sdkwork-webserver';
  if (isStandaloneOnly) {
    if (JSON.stringify(declaredProfiles) !== JSON.stringify(['standalone'])) {
      issues.push(`A: webserver must declare ["standalone"], got ${JSON.stringify(declaredProfiles)}`);
    }
  } else if (!Array.isArray(declaredProfiles)
    || !declaredProfiles.includes('standalone')
    || !declaredProfiles.includes('cloud')) {
    issues.push(`A: must declare both standalone and cloud, got ${JSON.stringify(declaredProfiles)}`);
  }

  // B. repo deployment config cloudApiBaseUrl (+ topology parity)
  const repoDeployPath = path.join(repositoryRoot, 'etc', 'sdkwork.deployment.config.json');
  let deployment = null;
  let topology = null;
  if (fs.existsSync(repoDeployPath)) {
    deployment = readJson(repoDeployPath);
    const envs = deployment.environments ?? {};
    try {
      topology = readRepositoryTopology(repositoryRoot, deployment);
    } catch {
      topology = null;
    }
    for (const environment of ENVIRONMENTS) {
      const value = envs[environment]?.cloudApiBaseUrl;
      if (typeof value !== 'string' || value.length === 0) {
        issues.push(`B: environments.${environment}.cloudApiBaseUrl missing`);
        continue;
      }
      try {
        validateCloudApiOriginListForEnvironment(value, environment);
      } catch (error) {
        issues.push(`B: environments.${environment}.cloudApiBaseUrl invalid (${error instanceof Error ? error.message : String(error)})`);
        continue;
      }
      if (topology && !isStandaloneOnly) {
        try {
          const expected = deriveCloudApiOriginsFromTopology(topology, environment);
          const actual = validateCloudApiOriginListForEnvironment(value, environment);
          if (actual.length < expected.length) {
            issues.push(
              `B: environments.${environment}.cloudApiBaseUrl covers ${actual.length}/${expected.length} topology gateway base domains`,
            );
          }
        } catch (error) {
          issues.push(`B: topology gateway hosts unavailable (${error instanceof Error ? error.message : String(error)})`);
        }
      }
    }
  } else {
    issues.push('B: repo deployment config missing');
  }

  for (const app of apps) {
    const appName = app.name;
    const prefix = `${appName}`;

    // C. app deployment config
    const depCfgPath = path.join(app.root, 'etc', 'sdkwork.deployment.config.json');
    if (!fs.existsSync(depCfgPath)) {
      issues.push(`C: ${prefix}: app deployment config missing`);
      continue;
    }
    let depCfg;
    try {
      depCfg = readJson(depCfgPath);
    } catch {
      issues.push(`C: ${prefix}: app deployment config invalid JSON`);
      continue;
    }
    const profiles = depCfg.profiles ?? {};
    const expectedProfiles = isStandaloneOnly
      ? PROFILES.slice(0, 1).flatMap((p) => ENVIRONMENTS.map((e) => `${p}.${e}`))
      : PROFILES.flatMap((p) => ENVIRONMENTS.map((e) => `${p}.${e}`));
    for (const profileId of expectedProfiles) {
      if (typeof profiles[profileId]?.source !== 'string') {
        issues.push(`C: ${prefix}: missing profile ${profileId}`);
      }
    }
    if (isStandaloneOnly && Object.keys(profiles).some((k) => k.startsWith('cloud.'))) {
      issues.push(`C: ${prefix}: webserver must not declare cloud profiles`);
    }
    const materialization = depCfg.materialization;
    const hasJsonOutput = typeof materialization?.output === 'string';
    const isDotenv = materialization?.format === 'dotenv' || typeof materialization?.outputPattern === 'string';
    if (!hasJsonOutput && !isDotenv) {
      issues.push(`C: ${prefix}: materialization.output (json) or dotenv format required`);
    }

    // D. runtime-env sources canonical + value rules
    const browserDir = findBrowserRuntimeEnvDir(app.root);
    for (const profileId of expectedProfiles) {
      const [deploymentProfile, environment] = profileId.split('.');
      const fileName = `runtime-env.${profileId}.json`;
      if (!fs.existsSync(path.join(browserDir, fileName))) {
        issues.push(`D: ${prefix}: missing ${fileName}`);
        continue;
      }
      try {
        materializeBrowserRuntimeEnv({
          appRoot: app.root,
          deploymentProfile,
          environment,
          repositoryRoot,
        });
      } catch (error) {
        issues.push(`D: ${prefix}: ${profileId} -> ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    // E. legacy runtime-env filenames. A documented local OEM developer profile
    // (`runtime-env.cloud.oem-<key>.json`, OEM_DEPLOYMENT_SPEC.md section 2.4)
    // is not deployment baggage: it is never selected by a release build and
    // only exists to preview one customer binding on a developer machine.
    if (fs.existsSync(browserDir)) {
      const canonical = new Set(expectedProfiles.map((p) => `runtime-env.${p}.json`));
      for (const name of fs.readdirSync(browserDir)) {
        if (name.startsWith('runtime-env.') && name.endsWith('.json') && !canonical.has(name)
          && !/^runtime-env\.cloud\.oem-[a-z][a-z0-9-]*\.json$/u.test(name)) {
          issues.push(`E: ${prefix}: legacy runtime-env file ${name}`);
        }
      }
    }

    // F. legacy dist layout dirs
    const distRoot = path.join(app.root, 'dist');
    if (fs.existsSync(distRoot)) {
      for (const alias of LEGACY_DIST_ALIASES) {
        if (fs.existsSync(path.join(distRoot, alias))) {
          issues.push(`F: ${prefix}: legacy dist/${alias} directory present`);
        }
      }
    }
  }

  // G. legacy .env.cloud.* off-edge API hosts
  for (const app of apps) {
    for (const environment of ENVIRONMENTS) {
      const envFile = path.join(app.root, `.env.cloud.${environment}`);
      if (!fs.existsSync(envFile)) continue;
      const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        const value = line.slice(eq + 1).trim();
        if (!SDK_URL_KEY.test(key) || !/^https?:\/\//.test(value)) continue;
        if (!cloudApiUrlUsesAllowedHosts(value, environment)) {
          issues.push(`G: ${app.name}: ${envFile} ${key} -> ${value} (must use registered api-* hosts for ${environment})`);
        }
      }
    }
  }

  return { apps: apps.length, issues };
}

function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      help: { type: 'boolean', short: 'h' },
      workspace: { type: 'string', required: true },
    },
  });
  if (values.help) {
    console.log('Usage: node tools/audit-browser-workspace.mjs --workspace <sdkwork-space-root>');
    return;
  }
  const workspaceRoot = path.resolve(values.workspace);
  let totalIssues = 0;
  let moduleCount = 0;
  for (const repo of fs.readdirSync(workspaceRoot).filter((n) => n.startsWith('sdkwork-')).sort()) {
    const result = auditRepo(path.join(workspaceRoot, repo), repo);
    if (result.apps === 0) continue;
    moduleCount += 1;
    const status = result.issues.length === 0 ? 'PASS' : 'FAIL';
    console.log(`${status} ${repo} (${result.apps} apps, ${result.issues.length} issue(s))`);
    for (const issue of result.issues.slice(0, 12)) {
      console.log(`    - ${issue}`);
    }
    if (result.issues.length > 12) {
      console.log(`    ... and ${result.issues.length - 12} more`);
    }
    totalIssues += result.issues.length;
  }
  console.log(`\nmodules audited: ${moduleCount}, total issues: ${totalIssues}`);
  process.exitCode = totalIssues > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
