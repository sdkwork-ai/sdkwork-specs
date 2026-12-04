#!/usr/bin/env node

// Enforces the host-SDK prohibition from SDK_WORKSPACE_GENERATION_SPEC.md.
//
// A host is a process that composes and serves APIs other applications own.
// It owns no business API authority, so it must not carry an `sdks/` workspace,
// publish an SDK family, or author `apis/<surface>-api/` authorities of its own.
// This gate exists because a host that grows a family invites the failure mode
// it prevents: "the host implements the endpoint, so generate a gateway SDK so
// the console can call it".
//
// Usage:
//   node tools/check-host-sdk-boundary.mjs --root <module-root>
//   node tools/check-host-sdk-boundary.mjs --workspace <workspace-root>
//   node tools/check-host-sdk-boundary.mjs --workspace <root> --json
//
// Exit codes: 0 = clean, 1 = violations found.

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = { root: null, workspace: null, json: false, quiet: false };
  for (let i = 2; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--root') args.root = argv[i + 1];
    else if (flag === '--workspace') args.workspace = argv[i + 1];
    else if (flag === '--json') args.json = true;
    else if (flag === '--quiet') args.quiet = true;
  }
  return args;
}

// Identity comes from the manifest `app.key`, with the directory name only as a
// fallback: a checkout may be cloned into any path, and a gate that keys off the
// folder name silently stops protecting renamed or temporary workspaces.
const HOST_NAME_PATTERN = /^sdkwork-api-.*(?:-gateway|-standalone-gateway)$/;
// A host publishes no user-facing business surface of its own: `NONE` is the
// identity the platform cloud gateway declares, and `server` covers the
// standalone assembly hosts. Anything that declares a UI-bearing type
// (`pc`, `h5`, `mobile`) owns a business surface and keeps its own family.
const NON_HOST_APP_TYPES = new Set(['pc', 'h5', 'mobile', 'harmony']);
const SDK_FAMILY_SUFFIXES = ['-app-sdk', '-backend-sdk', '-open-sdk', '-rpc-sdk', '-internal-sdk'];

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** A repository is a host when its identity says so and it declares no owned authority. */
function classifyHost(root) {
  const appConfig = readJson(path.join(root, 'agent.app.config.json'));
  const componentSpec = readJson(path.join(root, 'specs', 'component.spec.json'));

  const identity = typeof appConfig?.app?.key === 'string' ? appConfig.app.key : path.basename(root);

  // `agent.app.config.json` declares the identity under `app.appType`; some
  // repositories also carry an explicit type list, so honour both shapes.
  const declaredTypes = [
    appConfig?.app?.appType,
    ...((appConfig?.application?.types ?? appConfig?.types ?? []) || []),
  ].filter((value) => typeof value === 'string' && value.length > 0);
  const appTypes = new Set(declaredTypes.map((value) => value.toLowerCase()));
  const surfaces = Array.isArray(componentSpec?.apiSurfaces) ? componentSpec.apiSurfaces : [];
  const ownedSurfaces = surfaces.filter((surface) => (surface?.ownership ?? 'owned') === 'owned');

  const nameMatches = HOST_NAME_PATTERN.test(identity);
  const hostOnlyTypes = ![...appTypes].some((value) => NON_HOST_APP_TYPES.has(value));
  const ownsNoAuthority = ownedSurfaces.length === 0;

  return {
    name: identity,
    isHost: nameMatches && hostOnlyTypes && ownsNoAuthority,
    reason: {
      nameMatches,
      hostOnlyTypes,
      ownsNoAuthority,
      ownedSurfaceCount: ownedSurfaces.length,
      appTypes: [...appTypes],
    },
  };
}

function listSdkFamilies(root) {
  const sdksDir = path.join(root, 'sdks');
  if (!fs.existsSync(sdksDir)) return [];
  return fs
    .readdirSync(sdksDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name.startsWith('sdkwork-'));
}

// A host legitimately authors its own probe and discovery surface under
// `apis/gateway-api/`. What it must not author is a *business* surface that a
// UI would then consume through a generated family.
const HOST_OWN_PLATFORM_AUTHORITIES = new Set(['gateway-api']);

function listAuthoredAuthorities(root) {
  const apisDir = path.join(root, 'apis');
  if (!fs.existsSync(apisDir)) return [];
  return fs
    .readdirSync(apisDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !HOST_OWN_PLATFORM_AUTHORITIES.has(name));
}

function auditRoot(root) {
  const host = classifyHost(root);
  const findings = [];
  if (!host.isHost) {
    return { host, findings };
  }
  for (const family of listSdkFamilies(root)) {
    findings.push({
      code: 'host-sdk-family',
      path: `sdks/${family}`,
      message:
        'a host repository must not publish an SDK family (SDK_WORKSPACE_GENERATION_SPEC.md); ' +
        'the API belongs to an application that owns the authority, or the surface stays operator-only',
    });
  }
  for (const authority of listAuthoredAuthorities(root)) {
    findings.push({
      code: 'host-authored-authority',
      path: `apis/${authority}`,
      message:
        'a host repository declares no owned API authority, so it must not author one ' +
        'to serve its own UI (SDK_WORKSPACE_GENERATION_SPEC.md)',
    });
  }
  return { host, findings };
}

function candidateRoots(workspaceRoot) {
  return fs
    .readdirSync(workspaceRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('sdkwork-'))
    .map((entry) => path.join(workspaceRoot, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'agent.app.config.json')));
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.root && !args.workspace) {
    console.error('usage: check-host-sdk-boundary.mjs (--root <dir> | --workspace <dir>) [--json]');
    process.exit(2);
  }

  const roots = args.root
    ? [path.resolve(args.root)]
    : candidateRoots(path.resolve(args.workspace));

  let hosts = 0;
  const results = [];
  for (const root of roots) {
    const { host, findings } = auditRoot(root);
    if (host.isHost) hosts += 1;
    if (host.isHost || findings.length > 0) {
      results.push({ root, host, findings });
    }
  }

  const allFindings = results.flatMap((entry) => entry.findings);

  if (args.json) {
    console.log(JSON.stringify({ hosts, roots: results.length, findings: allFindings }, null, 2));
  } else if (!args.quiet) {
    for (const finding of allFindings) {
      console.log(`VIOLATION ${finding.code}: ${finding.path} — ${finding.message}`);
    }
    console.log(
      `check-host-sdk-boundary: ${roots.length} repositories, ${hosts} host(s), ` +
        `${allFindings.length} violation(s)`,
    );
  }

  process.exit(allFindings.length > 0 ? 1 : 0);
}

main();
