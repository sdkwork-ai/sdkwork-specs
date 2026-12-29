#!/usr/bin/env node
// Propagate the server-side IAM account/password-reset discovery contract.
//
// Usage:
//   node sync-agent-iam-account-operations-standard.mjs --root <repo> --apply
//   node sync-agent-iam-account-operations-standard.mjs --root <repo> --check
//   node sync-agent-iam-account-operations-standard.mjs --workspace <root> --apply

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';
import { DEFAULT_WORKSPACE_ROOT } from './lib/workspace-root.mjs';

const args = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const index = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (index < 0) return fallback;
  const hit = args[index];
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  const next = args[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
};

const workspace = getArg('workspace', DEFAULT_WORKSPACE_ROOT);
const root = getArg('root', null);
const apply = args.includes('--apply');
const check = args.includes('--check');
if (!apply && !check) {
  console.error('Pass --check or --apply.');
  process.exit(2);
}

const MARKER_START = '<!-- SDKWORK-IAM-ACCOUNT-OPERATIONS-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-IAM-ACCOUNT-OPERATIONS-STANDARD: v1 -->';

function posix(value) {
  return value.split(sep).join('/');
}

function specsRelative(agentsPath) {
  const directory = agentsPath.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
  const specs = join(workspace, 'sdkwork-specs').replace(/\\/g, '/');
  const relativePath = posix(relative(directory, specs));
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
}

function buildBlock(specsRel) {
  return `${MARKER_START}
## Server-Side IAM Accounts And Password Reset

Authority: \`${specsRel}/IAM_ACCOUNT_OPERATIONS_SPEC.md\` (also
\`IAM_SPEC.md\`, \`SECURITY_SPEC.md\`, \`APP_ACCESS_TOKEN_SPEC.md\`, and
\`OPERATIONS_SPEC.md\`).

Before registering \`admin\`, \`developer\`, \`ops\`, or any future account type,
resetting a password, or assigning account roles in a deployed backend:

- Use the server-only \`iam-account\` command supplied by the deployment bundle.
  It is owned by \`sdkwork-iam/tools/account-operations/iam-account/\`, has no listener,
  must not be exposed through HTTP/CGI/an agent tool, and reuses the deployed
  production configuration instead of a new database URL.
- \`register\` creates or idempotently resolves an account, expands declarative
  \`--account-type\` roles (\`admin\`, \`developer\`, \`ops\` built in, plus
  \`manager\`, \`open_developer\`, \`finance\`, \`content_operator\`, and
  \`publisher\`), applies any explicit \`--role\` additions, and verifies a real
  login. The retired \`operator\` type fails closed. Adding a future type is a
  catalog overlay, not a code branch or redeployment.
- Password reset is explicit:
  \`sudo ./iam-account reset-password --actor <admin> --user <account-or-email>\`.
  It uses the official IAM backend user update with Argon2 hashing and lockout
  clearing, then verifies the replacement password. Repeating \`register\` must
  never overwrite an existing password.
- Passwords and tokens must not enter argv, shell history, generated profiles,
  or output. Use a hidden interactive prompt, stdin, or a protected file
  descriptor/file whose mode is 0600.
- Never insert users, password hashes, credentials, memberships, or role
  bindings with raw SQL. Standalone and cloud backends both call their deployed
  IAM HTTP authority through a server-local/private endpoint.
- For the first missing administrator credential, use the shipped server-local
  deployment-account command (for the gateway,
  \`sdkwork-api-cloud-gateway --account-set-password admin\`) with its password
  supplied through a protected environment/file descriptor. Automatic
  super-admin password bootstrapping from normal service startup environment is
  forbidden outside explicit development IAM deployments.
- Verify the deployment environment/database evidence, active role resolution,
  tenant or organization scope, repeated-registration idempotency, and the
  resulting login/current-session roles before reporting success.

Verification (from the repository root):

\`\`\`bash
node ${specsRel}/tools/sync-agent-iam-account-operations-standard.mjs --root . --check
\`\`\`
${MARKER_END}`;
}

function applyBlock(text, block) {
  const start = text.indexOf(MARKER_START);
  if (start < 0) return `${text.replace(/\s+$/, '')}\n\n${block}\n`;
  const end = text.indexOf(MARKER_END, start);
  if (end < 0) return `${text.slice(0, start).replace(/\s+$/, '')}\n\n${block}\n`;
  const before = text.slice(0, start).replace(/\s+$/, '');
  const after = text.slice(end + MARKER_END.length).replace(/^\s+/, '');
  return after ? `${before}\n\n${block}\n\n${after}` : `${before}\n\n${block}\n`;
}

function targets() {
  if (root) return [join(root, 'AGENTS.md')];
  return [
    join(workspace, 'sdkwork-api-cloud-gateway', 'AGENTS.md'),
    join(workspace, 'sdkwork-cloudrouter', 'AGENTS.md'),
  ];
}

const outdated = [];
for (const target of targets()) {
  if (!existsSync(target)) {
    console.error(`Missing AGENTS.md: ${target}`);
    process.exitCode = 1;
    continue;
  }
  const current = readFileSync(target, 'utf8');
  const block = buildBlock(specsRelative(target));
  const next = applyBlock(current, block);
  if (next === current) continue;
  outdated.push(target);
  if (apply) writeFileSync(target, next);
}

if (check && outdated.length > 0) {
  console.error('IAM account-operations AGENTS block is out of date:');
  for (const file of outdated) console.error(`  ${file}`);
  process.exitCode = 1;
} else if (outdated.length === 0) {
  console.log('IAM account-operations AGENTS block is aligned.');
} else if (apply) {
  for (const file of outdated) console.log(`updated ${file}`);
}
