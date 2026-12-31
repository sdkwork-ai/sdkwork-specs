#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { syncSdkDocs } from './lib/sdk-docs.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function usage() {
  return [
    'Usage:',
    '  node sdkwork-specs/tools/sync-sdk-docs.mjs --workspace <workspace-root> [--apply] [--json]',
    '  node sdkwork-specs/tools/sync-sdk-docs.mjs --repo <repo-root> [--apply] [--json]',
    '',
    'Options:',
    '  --workspace <dir>     workspace root containing sdkwork-* repositories (default: parent of sdkwork-specs)',
    '  --repo <dir>          sync a single repository',
    '  --repository <name>   limit workspace sync to one repository name',
    '  --apply               write changes; without it the run is a dry-run listing planned actions',
    '  --json                print machine-readable JSON summary',
    '',
    'Generates and refreshes the SDK documentation set defined by SDK_DOCUMENTATION_SPEC.md:',
    'family README managed blocks, AGENTS.md, sdk-capabilities.json, language workspace READMEs,',
    'integration skills, sdks/README.md indexes, and the open-source repository baseline.',
  ].join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string' },
      repo: { type: 'string' },
      repository: { type: 'string' },
      apply: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(usage());
    return;
  }
  const workspace = path.resolve(values.workspace || path.join(SPECS_ROOT, '..'));
  const repoRoot = values.repo ? path.resolve(values.repo) : undefined;
  const results = syncSdkDocs(workspace, {
    apply: values.apply,
    repoRoot,
    repository: values.repository,
  });

  const totals = results.reduce((acc, result) => {
    acc.repositories += 1;
    acc.families += result.families;
    acc.changed += values.apply ? result.changed.length : result.changed.length;
    acc.warnings += result.warnings.length;
    return acc;
  }, { repositories: 0, families: 0, changed: 0, warnings: 0 });

  if (values.json) {
    console.log(JSON.stringify({ mode: values.apply ? 'apply' : 'dry-run', totals, results }, null, 2));
  } else {
    for (const result of results) {
      if (result.changed.length === 0) continue;
      console.log(`[${result.repository}] ${values.apply ? 'updated' : 'planned'} ${result.changed.length} file(s) across ${result.families} family(ies):`);
      for (const change of result.changed) {
        console.log(`  ${values.apply ? change.action : change.action.padEnd(11)} ${change.path} (${change.kind})`);
      }
    }
    for (const result of results) {
      for (const warning of result.warnings) {
        console.warn(`warning [${warning.repository}] ${warning.kind}: ${warning.path} - ${warning.message}`);
      }
    }
    console.log(
      `${values.apply ? 'Applied' : 'Planned'} ${totals.changed} change(s) across ${totals.repositories} repository(ies) and ${totals.families} SDK family(ies); ${totals.warnings} warning(s).`,
    );
    if (!values.apply && totals.changed > 0) console.log('Re-run with --apply to write changes.');
  }
}

main();
