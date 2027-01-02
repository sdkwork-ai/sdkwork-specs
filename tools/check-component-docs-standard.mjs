#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { checkComponentDocs } from './lib/component-docs.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    workspace: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
if (values.help) {
  console.log('Usage: node sdkwork-specs/tools/check-component-docs-standard.mjs [--workspace <dir>] [--json]');
  process.exit(0);
}
const workspace = path.resolve(values.workspace || path.join(SPECS_ROOT, '..'));
const result = checkComponentDocs(workspace);
if (values.json) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`SDK component documentation check passed (${result.checked} component(s))`);
} else {
  console.error(`SDK component documentation check failed (${result.errors.length} error(s)):`);
  for (const error of result.errors) console.error(`- ${error}`);
  console.error('Run node sdkwork-specs/tools/sync-component-docs.mjs --apply and re-check.');
}
process.exit(result.ok ? 0 : 1);
