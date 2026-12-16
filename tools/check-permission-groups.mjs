#!/usr/bin/env node
/**
 * Validates SDKWork permission group declarations and references.
 * See PERMISSION_GROUP_SPEC.md, IAM_MODULE_MANIFEST_SPEC.md, and PERMISSION_STANDARD_SPEC.md.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { checkPermissionGroups } from './lib/permission-groups.mjs';

function usage() {
  return [
    'Usage:',
    '  node tools/check-permission-groups.mjs --root <repo-root>',
    '  node tools/check-permission-groups.mjs --workspace <sdkwork-space-root>',
    '  node tools/check-permission-groups.mjs --workspace <root> --require-groups',
    '',
    'Validates iam.module.manifest.json permission groups, role group references, and',
    'agent.app.config.json backend.accessPermissionGroups.',
    'Use --workspace when a manifest references groups owned by dependency modules.',
  ].join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      workspace: { type: 'string' },
      'require-groups': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(usage());
    process.exit(0);
  }
  if (!values.root && !values.workspace) {
    console.error(usage());
    process.exit(2);
  }

  const issues = checkPermissionGroups(
    values.workspace
      ? { workspace: path.resolve(values.workspace), requireGroups: values['require-groups'] }
      : { root: path.resolve(values.root), requireGroups: values['require-groups'] },
  );
  if (issues.length > 0) {
    console.error('permission group check failed');
    for (const issue of issues.slice(0, 200)) console.error(`- ${issue}`);
    if (issues.length > 200) console.error(`- ... and ${issues.length - 200} more`);
    process.exit(1);
  }
  console.log('permission group check passed');
}

main();
