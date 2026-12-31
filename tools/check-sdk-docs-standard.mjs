#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { collectSdkDocsViolations, listSdkRepositories } from './lib/sdk-docs.mjs';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function usage() {
  return [
    'Usage:',
    '  node sdkwork-specs/tools/check-sdk-docs-standard.mjs --workspace <workspace-root> [--json] [--strict]',
    '  node sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo <repo-root> [--json] [--strict]',
    '',
    'Options:',
    '  --workspace <dir>     workspace root containing sdkwork-* repositories (default: parent of sdkwork-specs)',
    '  --repo <dir>          validate a single repository',
    '  --repository <name>   limit workspace validation to one repository name',
    '  --json                print machine-readable JSON',
    '  --strict              treat warnings as errors',
    '',
    'Validates SDK_DOCUMENTATION_SPEC.md: required document set, managed blocks, generated docs,',
    'capability indexes, language docs, integration skills, and open-source repository baseline.',
  ].join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string' },
      repo: { type: 'string' },
      repository: { type: 'string' },
      json: { type: 'boolean', default: false },
      strict: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(usage());
    return;
  }
  const workspace = path.resolve(values.workspace || path.join(SPECS_ROOT, '..'));
  const repoRoot = values.repo ? path.resolve(values.repo) : undefined;
  const targetName = repoRoot ? path.basename(repoRoot) : (values.repository || null);

  const violations = collectSdkDocsViolations(workspace, { repoRoot, repository: values.repository });
  let errors = violations.filter((violation) => violation.severity !== 'warning');
  let warnings = violations.filter((violation) => violation.severity === 'warning');
  if (values.strict && warnings.length > 0) {
    errors = [...errors, ...warnings];
    warnings = [];
  }
  const repositoriesChecked = repoRoot
    ? 1
    : listSdkRepositories(workspace).filter(({ repoName }) => !values.repository || repoName === values.repository).length;

  if (values.json) {
    console.log(JSON.stringify({ repositoriesChecked, target: targetName, errors, warnings }, null, 2));
  } else if (errors.length > 0) {
    console.error(`SDK documentation check failed (${errors.length} error(s), ${warnings.length} warning(s)) across ${repositoriesChecked} repository(ies):`);
    for (const violation of errors.slice(0, 200)) {
      const scope = violation.family ? `${violation.repository}/${violation.family}` : violation.repository;
      console.error(`- [${scope}] ${violation.kind}: ${violation.path} - ${violation.message}`);
    }
    if (errors.length > 200) console.error(`... and ${errors.length - 200} more`);
  } else {
    console.log(`SDK documentation check passed (${repositoriesChecked} repository(ies), ${warnings.length} warning(s)).`);
  }
  for (const warning of warnings.slice(0, 50)) {
    const scope = warning.family ? `${warning.repository}/${warning.family}` : warning.repository;
    console.warn(`warning [${scope}] ${warning.kind}: ${warning.path} - ${warning.message}`);
  }
  if (errors.length > 0) process.exit(1);
}

main();
