#!/usr/bin/env node
/**
 * Inserts or refreshes the managed anti-N+1 list query and pagination block in
 * AGENTS.md files. See LIST_QUERY_SPEC.md, PAGINATION_SPEC.md, and AGENTS_SPEC.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { walkAgentsFiles } from './lib/pagination-patterns.mjs';
import { applyListQueryBlock, buildListQueryBlock } from './sync-agent-list-query-standard.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = path.resolve(SPECS_ROOT, '..');

function specsRelative(agentsPath, workspace) {
  const dir = path.dirname(agentsPath).replace(/\\/g, '/');
  const specs = path.join(workspace, 'sdkwork-specs').replace(/\\/g, '/');
  const rel = path.relative(dir, specs).replace(/\\/g, '/');
  if (!rel || rel === '.') return '.';
  return rel.startsWith('.') ? rel : `./${rel}`;
}

function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string', default: WORKSPACE },
      dryRun: { type: 'boolean', default: false },
    },
  });

  const workspace = path.resolve(values.workspace);
  const agentsFiles = walkAgentsFiles(workspace).filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`));
  let updated = 0;
  for (const file of agentsFiles) {
    const before = fs.readFileSync(file, 'utf8');
    if (!before.includes('# Repository Guidelines') && !before.includes('## SDKWORK')) continue;
    const block = buildListQueryBlock(specsRelative(path.resolve(file), workspace));
    const after = applyListQueryBlock(before, block);
    if (after === before) continue;
    if (!values.dryRun) fs.writeFileSync(file, after.endsWith('\n') ? after : `${after}\n`, 'utf8');
    updated += 1;
    console.log(values.dryRun ? `would update ${file}` : `updated ${file}`);
  }
  console.log(`${values.dryRun ? 'would update' : 'updated'} ${updated} AGENTS.md file(s)`);
}

main();
