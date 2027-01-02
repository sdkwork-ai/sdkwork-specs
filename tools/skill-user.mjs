#!/usr/bin/env node
/**
 * Maintenance CLI for SKILL_USER_SPEC.md. Host applications use
 * tools/lib/skill-user-runtime.mjs directly; this CLI configures profiles, records a session
 * produced by the host's OAuth exchange, and verifies authorization. It prints only safe
 * summaries: no token, authorization code, cookie, or other credential is ever written to
 * standard output.
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';

import {
  CAPABILITY_REF_PATTERN,
  SKILL_USER_ID_PATTERN,
  checkSkillUser,
  configFilePath,
  grantSkillUserCapability,
  isRecord,
  loginGuide,
  publicSkillUser,
  recordProfileSession,
  removeProfileSession,
  resolveHostHome,
  resolveSkillUsersRoot,
  skillUserStatus,
  upsertSkillUser,
} from './lib/skill-user-runtime.mjs';

function parseOptions(argv) {
  const options = { capability: [] };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const value = argv[index + 1];
    if (key === 'help') {
      options.help = true;
      continue;
    }
    if (value === undefined) throw new Error(`option --${key} requires a value`);
    index += 1;
    if (key === 'capability') options.capability.push(value);
    else options[key] = value;
  }
  return { options, positional };
}

function required(options, key) {
  const value = options[key];
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`--${key} is required`);
  return value.trim();
}

function printJson(value, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  process.exitCode = exitCode;
}

function usage() {
  return [
    'sdkwork-skill-user — configure and verify SKILL_USER_SPEC.md profiles',
    '',
    'Commands:',
    '  status',
    '  add-user --id <id> --role <role> --userId <iam-user-id> [--label <label>]',
    '           [--account <account>] [--email <email>] [--mode reuse-host|oauth]',
    '           [--application <application>] --capability <sdk#operationId> ...',
    '  grant --user <id> --capability <sdk#operationId>',
    '  bind-session --user <id> --file <session.json>',
    '  sign-out-local --user <id>',
    '  verify --user <id> --sdk <sdk> --operation <operationId>',
    '  login-guide --user <id>',
    '',
    'Environment: SDKWORK_SKILL_USERS_HOME overrides the skill-users root;',
    'DSH_HOME is the host user-private root (default ~/.dsh).',
  ].join('\n');
}

function safeVerifyResult(result) {
  if (result.status === 'ok') {
    return {
      status: 'ok',
      source: result.source,
      user: result.user,
      capability: result.capability,
    };
  }
  return { status: result.status, error: result.error };
}

function main() {
  const { options, positional } = parseOptions(process.argv.slice(2));
  const command = positional[0];
  if (command === undefined || options.help === true || command === 'help') {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const env = process.env;
  const hostHome = resolveHostHome({ env });
  const root = resolveSkillUsersRoot({ env, hostHome });

  if (command === 'status') {
    const status = skillUserStatus({ root, hostHome, env });
    printJson(status);
    return;
  }
  if (command === 'add-user') {
    const capabilities = options.capability.map((value) => String(value).trim()).filter(Boolean);
    if (capabilities.length === 0) {
      throw new Error('at least one --capability is required; grant least-privilege exact operation references');
    }
    for (const capability of capabilities) {
      if (!CAPABILITY_REF_PATTERN.test(capability)) throw new Error(`invalid capability reference: ${capability}`);
    }
    const userId = required(options, 'userId');
    if (!/^[0-9]+$/u.test(userId)) throw new Error('--userId must be the decimal IAM user id');
    const id = required(options, 'id');
    if (!SKILL_USER_ID_PATTERN.test(id)) throw new Error('--id must be lowercase kebab-case');
    const user = {
      id,
      ...(options.label === undefined ? {} : { label: String(options.label) }),
      role: required(options, 'role'),
      ...(options.application === undefined ? {} : { application: String(options.application) }),
      account: {
        userId,
        ...(options.account === undefined ? {} : { account: String(options.account) }),
        ...(options.email === undefined ? {} : { email: String(options.email) }),
      },
      session: { mode: options.mode === undefined ? 'reuse-host' : String(options.mode) },
      capabilities,
    };
    const saved = upsertSkillUser(root, user);
    printJson({ saved: true, configPath: configFilePath(root), user: publicSkillUser(saved) });
    return;
  }
  if (command === 'grant') {
    const user = grantSkillUserCapability(root, required(options, 'user'), required(options, 'capability'));
    printJson({ granted: true, user: publicSkillUser(user) });
    return;
  }
  if (command === 'bind-session') {
    const userId = required(options, 'user');
    const file = required(options, 'file');
    let session;
    try {
      session = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new Error('--file must contain one JSON session object exported by the host OAuth exchange');
    }
    if (!isRecord(session)) throw new Error('the session file must contain one JSON object');
    const recorded = recordProfileSession({ root, userId, session, env });
    printJson({ bound: true, skillUser: recorded.skillUser, accountUserId: recorded.accountUserId, path: recorded.path });
    return;
  }
  if (command === 'sign-out-local') {
    printJson(removeProfileSession({ root, userId: required(options, 'user'), env }));
    return;
  }
  if (command === 'verify') {
    const result = checkSkillUser({
      userId: required(options, 'user'),
      sdk: required(options, 'sdk'),
      operationId: required(options, 'operation'),
      root,
      hostHome,
      env,
    });
    printJson(safeVerifyResult(result), result.status === 'ok' ? 0 : 1);
    return;
  }
  if (command === 'login-guide') {
    printJson(loginGuide(required(options, 'user'), { root, hostHome, env }));
    return;
  }
  throw new Error(`unknown command: ${command}`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`sdkwork-skill-user: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
