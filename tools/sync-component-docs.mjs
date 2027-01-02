#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { syncComponentDocs } from './lib/component-docs.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function usage() {
  return [
    'Usage:',
    '  node sdkwork-specs/tools/sync-component-docs.mjs [--workspace <dir>] [--package <name[,name...]>] [--apply] [--json]',
    '',
    'Synchronizes publishable React component README metadata blocks and component.spec.json name/version fields.',
    'Without --apply it prints planned changes; --apply writes them.',
  ].join('\n');
}

const { values } = parseArgs({
  options: {
    workspace: { type: 'string' },
    package: { type: 'string', multiple: true, default: [] },
    apply: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (values.help) {
  console.log(usage());
  process.exit(0);
}
const workspace = path.resolve(values.workspace || path.join(SPECS_ROOT, '..'));
const packageNames = values.package.flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean);
const result = syncComponentDocs(workspace, { apply: values.apply, packageNames: packageNames.length > 0 ? packageNames : null });
if (values.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  for (const change of result.changed) {
    console.log(`${values.apply ? 'updated' : 'planned'} ${change.path} (${change.kind})`);
  }
  for (const error of result.errors) console.error(`error: ${error}`);
  console.log(`${values.apply ? 'Updated' : 'Planned'} ${result.changed.length} component documentation file(s) across ${result.components} component(s); ${result.errors.length} error(s).`);
  if (!values.apply && result.changed.length > 0) console.log('Re-run with --apply to write changes.');
}
process.exit(result.ok ? 0 : 1);
