#!/usr/bin/env node
/**
 * Synchronize npm SDK consumer versions before release.
 *
 * Uses the shared automatic version policy: keep an unpublished local version
 * that is ahead of the registry; otherwise advance to the next unpublished patch
 * version derived from the highest local/registry version. Registry versions
 * are immutable and are never reused.
 *
 * This is the generation-side counterpart of the publish-sdk `--bump auto`
 * policy. `generate-all-sdks` runs it after successful generation; release
 * validation remains in publish-sdk.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { discoverPublishableSdks, filterPublishable } from './lib/sdk-publish/discover-publishable-sdks.mjs';
import { getPublisher } from './lib/sdk-publish/publisher-registry.mjs';
import { publishedVersionInfo } from './lib/sdk-publish/registry.mjs';
import { resolveAutomaticVersion } from './lib/sdk-publish/auto-version.mjs';
import { toDisplayPath } from './lib/sdk-publish/util.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WORKSPACE = path.resolve(SPECS_ROOT, '..');

function parseArgs(argv) {
  const options = {
    workspace: DEFAULT_WORKSPACE,
    repos: [],
    filter: null,
    family: null,
    apply: false,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      console.log([
        'Usage: node tools/sync-sdk-versions.mjs [options]',
        '',
        'Options:',
        '  --workspace <path>       Workspace root (default: parent of sdkwork-specs)',
        '  --repo <name[,name...]>  Limit to one or more repositories',
        '  --filter <prefix>        Limit repositories whose name starts with prefix',
        '  --family <stem|pkg>      Limit to one SDK family',
        '  --apply                  Write package.json versions (default: dry-run)',
        '  --json                   Emit machine-readable JSON',
        '  --help, -h               Show this help',
        '',
        'Only public TypeScript SDK consumer packages are considered. A local version',
        'that is unpublished and newer than every npm version is kept; otherwise the',
        'next unpublished patch version above the highest known version is selected.',
      ].join('\n'));
      process.exit(0);
    }
    if (arg === '--apply') { options.apply = true; continue; }
    if (arg === '--dry-run' || arg === '-n') { options.apply = false; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--workspace') { options.workspace = path.resolve(argv[index + 1] ?? DEFAULT_WORKSPACE); index += 1; continue; }
    if (arg === '--repo') {
      options.repos.push(...String(argv[index + 1] ?? '').split(',').map((value) => value.trim()).filter(Boolean));
      index += 1;
      continue;
    }
    if (arg === '--filter') { options.filter = argv[index + 1] ?? null; index += 1; continue; }
    if (arg === '--family') { options.family = argv[index + 1] ?? null; index += 1; continue; }
    if (arg.startsWith('-')) { console.error(`unknown option: ${arg}`); process.exit(2); }
    options.repos.push(arg);
  }
  return options;
}

export async function syncSdkVersions(options) {
  const publisher = getPublisher('typescript');
  if (!publisher || typeof publisher.bumpPackageVersion !== 'function') {
    throw new Error('TypeScript publisher with bump support is required');
  }

  const allSdks = discoverPublishableSdks(options.workspace);
  const targets = filterPublishable(allSdks, {
    repos: options.repos ?? [],
    filter: options.filter ?? null,
    family: options.family ?? undefined,
    language: 'typescript',
  });
  const results = [];
  for (const item of targets) {
    const detected = publisher.detect(item.familyRoot, item.manifest);
    if (!detected) continue;
    const result = {
      repo: item.repoName,
      family: item.sdkFamily,
      packageName: detected.packageName,
      previousVersion: detected.version,
      version: detected.version,
      bumped: false,
      status: 'unchanged',
      reason: '',
      packageJson: toDisplayPath(detected.packageJsonPath),
    };
    try {
      const info = await publishedVersionInfo(detected.packageName);
      const next = resolveAutomaticVersion({
        currentVersion: detected.version,
        latestVersion: info.latest,
        publishedVersions: info.versions,
      });
      result.version = next.version;
      result.bumped = next.bumped;
      if (next.bumped) {
        if (options.apply) {
          let current = detected.version;
          let bumpResult = { ok: true };
          while (current !== next.version) {
            bumpResult = publisher.bumpPackageVersion(detected.packagePath, 'patch');
            if (!bumpResult.ok) break;
            if (!bumpResult.version || bumpResult.version === current) {
              bumpResult = { ok: false, detail: 'version bump did not advance package.json' };
              break;
            }
            current = bumpResult.version;
          }
          if (!bumpResult.ok) throw new Error(bumpResult.detail);
          result.status = 'bumped';
          result.reason = 'written to package.json';
        } else {
          result.status = 'would-bump';
          result.reason = 'dry-run; pass --apply to write package.json';
        }
      } else {
        result.reason = info.versions.length === 0
          ? 'package is not on npm yet; keep the generated initial version'
          : 'local version is unpublished and ahead of npm';
      }
    } catch (err) {
      result.status = 'failed';
      result.reason = String(err?.message || err);
    }
    results.push(result);
  }

  const totals = {
    discovered: targets.length,
    bumped: results.filter((entry) => entry.status === 'bumped').length,
    wouldBump: results.filter((entry) => entry.status === 'would-bump').length,
    unchanged: results.filter((entry) => entry.status === 'unchanged').length,
    failed: results.filter((entry) => entry.status === 'failed').length,
  };
  return { mode: options.apply ? 'apply' : 'dry-run', workspace: options.workspace, totals, results };
}

function printResult(report) {
  console.log(`sdkwork version sync (${report.mode})`);
  console.log(`  workspace: ${toDisplayPath(report.workspace)}`);
  for (const result of report.results) {
    console.log('');
    console.log(`• ${result.repo}/${result.family}`);
    console.log(`  package: ${result.packageName}@${result.previousVersion}`);
    if (result.bumped) console.log(`  version: ${result.previousVersion} → ${result.version} (auto)`);
    if (result.reason) console.log(`  ${result.status}: ${result.reason}`);
  }
  console.log('');
  console.log(`version sync summary: total=${report.totals.discovered} bumped=${report.totals.bumped} wouldBump=${report.totals.wouldBump} unchanged=${report.totals.unchanged} failed=${report.totals.failed}`);
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
}

if (isMainModule()) {
  const options = parseArgs(process.argv.slice(2));
  try {
    const report = await syncSdkVersions(options);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else printResult(report);
    process.exit(report.totals.failed > 0 ? 1 : 0);
  } catch (err) {
    console.error(`sdkwork version sync fatal: ${err?.message || err}`);
    process.exit(1);
  }
}
