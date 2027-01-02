#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { alignInternalSdkDependencies, collectInternalSdkDependencyViolations } from './lib/align-sdk-internal-dependencies.mjs';
import { alignConsumerSdkAliasPaths } from './lib/align-consumer-sdk-alias-paths.mjs';
import { alignSdkStandard, collectSdkStandardViolations } from './lib/align-sdk-standard.mjs';
import { discoverAllSdkFamiliesIncludingApps } from './lib/sdk-family-discovery.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runConsumerImportCheck(workspace, fix, repos = []) {
  // The app-SDK consumer-import scan is the expensive half of this gate. A
  // targeted publish narrows it to the repositories actually being released,
  // while naming/layout validation above remains workspace-wide.
  const targets = repos.length > 0 ? repos : [null];
  let status = 0;
  for (const repo of targets) {
    const args = [
      path.join(SPECS_ROOT, 'tools', 'check-app-sdk-consumer-imports.mjs'),
      '--workspace',
      workspace,
    ];
    if (repo) args.push('--repo', repo);
    if (fix) {
      args.push('--materialize-facades', '--align-alias-paths');
    }
    const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
    const code = result.status ?? 1;
    if (code !== 0) status = code;
  }
  return status;
}

function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string', default: path.resolve(SPECS_ROOT, '..') },
      repo: { type: 'string', multiple: true, default: [] },
      fix: { type: 'boolean', default: false },
    },
  });

  const workspace = path.resolve(values.workspace);
  const families = discoverAllSdkFamiliesIncludingApps(workspace);
  console.log(`discovered ${families.length} TypeScript SDK familie(s)`);

  if (values.fix) {
    const depChanged = alignInternalSdkDependencies(workspace);
    for (const filePath of depChanged) console.log(`aligned dependency ${filePath}`);
    if (depChanged.length > 0) console.log(`aligned ${depChanged.length} dependency file(s)`);
    alignConsumerSdkAliasPaths(workspace);
    const changed = alignSdkStandard(workspace);
    for (const filePath of changed) console.log(`aligned ${filePath}`);
    console.log(`aligned ${changed.length} file(s)`);
  }

  const violations = [
    ...collectSdkStandardViolations(workspace),
    ...collectInternalSdkDependencyViolations(workspace),
  ];
  if (violations.length > 0) {
    console.error(`SDK standard checks failed (${violations.length} violation(s)):`);
    for (const violation of violations.slice(0, 100)) {
      console.error(`- ${violation.file}: [${violation.kind}] ${violation.message}`);
    }
    if (violations.length > 100) {
      console.error(`... and ${violations.length - 100} more`);
    }
    process.exit(1);
  }

  console.log('SDK package naming and layout checks passed');
  const consumerStatus = runConsumerImportCheck(workspace, values.fix, values.repo ?? []);
  process.exit(consumerStatus);
}

main();
