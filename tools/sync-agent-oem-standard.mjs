#!/usr/bin/env node
// sync-agent-oem-standard.mjs
//
// Propagates the progressive-loading OEM deployment/release discipline into
// every repository AGENTS.md. The managed block is a router: it does not copy
// the OEM specs, it tells an agent which authority sections to load only when
// the current task reaches that boundary.
//
// Usage:
//   node sync-agent-oem-standard.mjs --workspace <workspace-root> --apply
//   node sync-agent-oem-standard.mjs --workspace <workspace-root> --check
//   node sync-agent-oem-standard.mjs --root <repo> --check
//   node sync-agent-oem-standard.mjs --workspace <workspace-root> --recursive --apply

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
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

const WORKSPACE = getArg('workspace', DEFAULT_WORKSPACE_ROOT);
const ROOT = getArg('root', null);
const APPLY = args.includes('--apply');
const CHECK = args.includes('--check');
const RECURSIVE = args.includes('--recursive');

const MARKER_START = '<!-- SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->';
const MARKER_END = '<!-- /SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->';

const EXCLUDED_SEGMENTS = new Set([
  '.agents', '.cache', '.git', '.next', '.pnpm', '.turbo', '__fixtures__', '__tests__',
  'artifacts', 'build', 'coverage', 'dist', 'external', 'fixture', 'fixtures', 'gen',
  'generated', 'node_modules', 'out', 'snapshots', 'target', 'test', 'test-data', '.tmp',
  '.sdkwork', 'data',
  'testdata', 'tests', 'third-party', 'third_party', 'upstream', 'vendor',
]);

function buildBlock(specsRel) {
  return `${MARKER_START}
## OEM Deployment And Release (Progressive Loading)

An OEM/white-label build selects exactly one binding from \`etc/oem/oem.catalog.json\` and
\`etc/oem/<key>/oem.json\` by its registrable domain. \`--oem-domain <domain>\` and
\`SDKWORK_OEM_DOMAIN\` are the only OEM selection inputs on every user-facing entrypoint
(authoring, development, build, registration, gates, and deployment). The binding key and the
recorded \`SDKWORK_OEM\` value are provenance, never selectors; there is no \`--oem <key>\` alias.
Load the following authority sections only when the current task touches OEM binding, domain
selection, release/packaging, access-token generation, developer credentials, or deployment.
Do not eagerly load them for unrelated work.

1. \`${specsRel}/OEM_DEPLOYMENT_SPEC.md\` §2-§9 — catalog/binding, selection, lifecycle origins,
   surface anchors and set validation.
2. \`${specsRel}/OEM_SURFACE_CONFIG_SPEC.md\` §2-§7 — explicit \`--oem-domain\`, domain-named
   surface-config sets, build context and artifact readback.
3. \`${specsRel}/OEM_NATIVE_IDENTITY_SPEC.md\` §1, §2, §2.8 — the domain-derived native
   application id, the application and surface segment, and the module packaging projection.
4. \`${specsRel}/APP_ACCESS_TOKEN_SPEC.md\` §2.1, §8 — OEM token matrix and runtime API refresh.
5. \`${specsRel}/IAM_APPLICATION_BOOTSTRAP_SPEC.md\` §5.2 — domain-isolated local developer profile.
6. \`${specsRel}/PACKAGING_SPEC.md\` §4.0, \`${specsRel}/RELEASE_SPEC.md\` §4, and
   \`${specsRel}/GITHUB_WORKFLOW_SPEC.md\` §4 — access-token env hook, artifact identity, and
   release preflight.
7. \`${specsRel}/SDKWORK_DEPLOY_SPEC.md\` §16 — OEM deployment and remote access.
8. \`${specsRel}/OEM_BRANDING_SPEC.md\` — only when installed/desktop brand identity is touched.

Rules (the linked specs remain authoritative):

- Every OEM-resolving entrypoint MUST accept \`--oem-domain <domain>\` or
  \`SDKWORK_OEM_DOMAIN\` and MUST NOT accept a binding key as a selection (no \`--oem <key>\`
  compatibility alias and no selection from a recorded \`SDKWORK_OEM\` value). Release, package,
  and public-token generation MUST pass the domain explicitly; the catalog default is never a
  release input.
- The installed native application id MUST be derived from the selected domain by
  \`${specsRel}/tools/oem-native-identity.mjs\` (base plus application/surface segment:
  \`com.sdkwork.<application>[.<surface>]\` for the family, \`<oem-base>.<application>[.<surface>]\`
  for an OEM build, bare \`<oem-base>\` for the OEM primary product). Never hand-type an
  \`applicationId\`, \`bundleName\`, \`CFBundleIdentifier\`, Tauri \`identifier\`, electron-builder
  \`appId\`, Capacitor \`appId\`, or \`agent.app.config.json\` identifier; null identifiers are
  required for surfaces with no native identity (mini-program, browser-only, SDK). Check with
  \`node ${specsRel}/tools/audit-oem-native-identity.mjs --root . --strict\`.
- For a client architecture build, materialize/verify the selected domain's build context:
  \`node ${specsRel}/tools/oem-build-context.mjs --root . --oem-domain <domain>\`
  (add \`--check\` in a read-only gate). This writes the canonical carriers and the
  domain-named OEM env set \`etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<env|json>\`.
- For a server/container release, do not switch OEMs by rewriting tracked topology carriers. Use
  \`oem-release-env.mjs --root . --oem-domain <domain>\` to render binding-owned runtime env into
  isolated package inputs and run the binding gate with \`--release-context\`. The canonical
  container image is OEM-neutral; the domain-isolated install bundle carries and verifies the OEM
  identity.
- OEM-hosting container modules expose one idempotent release command:
  \`bin/docker-release.sh --environment <env> --oem-domain <domain> [--version <v>] --yes\`.
  The explicit domain selects one binding for preflight, image/package identity, backup, deploy,
  and health verification. Repeated execution for the same healthy identity reuses verified
  artifacts and is a no-op; mismatched source/OEM under an existing tag fails closed.
- OEM container pre-change backups contain Docker installer packages only, with no database dump
  or runtime volume archive, and retain the newest five verified packages.
- The OEM env file is the build input. It carries the selected binding's API base URL, application
  entry base URL, and public application token. Build, package, and deploy MUST use the file for
  the same domain; never build from the canonical default-brand env and rewrite its base URL or
  token after compilation. That pairs another brand's token with the customer IAM and fails with
  \`40103 invalid or expired IAM access token\`.
- Build and package wrappers MUST accept/forward \`--oem-domain <domain>\` (or export
  \`SDKWORK_OEM_DOMAIN\` to every child tool), including \`sdkwork-app build\`, browser/app builds,
  \`bin/apps-build.sh\`, \`bin/apps-package.sh\`, \`bin/apps-pkg-installer.sh\`, and
  \`bin/docker-image.sh build\`. A missing domain for an OEM-hosting module fails before output and
  names the OEM env path to use.
- The GitHub packaging entrypoint MUST pass the \`oem_domain\` input to the reusable
  \`sdkwork-package.yml\` workflow (falling back to the repository variable
  \`SDKWORK_OEM_DOMAIN\`). A reusable workflow run for a module with \`etc/oem/oem.catalog.json\`
  and no domain fails at the release-token preflight.
- Public application tokens are generated locally but require the OEM domain. A signed runtime
  token refresh MUST call the selected binding's \`environments.<environment>.iamBaseUrl\` at
  \`appAccessTokens.create\`; a missing local developer fails closed.
- Local developer profiles live only at \`~/.sdkwork/iam-bootstrap/<domain>/<profile>.json\`;
  issued credential bundles live only at
  \`~/.sdkwork/oem/<domain>/<application-code>/credentials/<profile-id>.json\`. Never read the
  flat/legacy profile or a sibling domain's credential.
- Packaging of every application architecture/OS runs \`${specsRel}/tools/release-access-token-hook.mjs\`
  (or the reusable workflow's release-token preflight) before build, with anchor enforcement;
  a missing, stale, foreign or placeholder token env file blocks the run.
- Remote deployment for a selected OEM domain uses key-based non-interactive
  \`ssh ubuntu@api.<brand.primaryDomain>\` (production API role host; tier hosts use
  \`api-<tier>.<brand.primaryDomain>\`). Never deploy to another OEM's host, prompt for a password,
  or fall back when the key/developer is missing.
- Deployment entrypoints (\`bin/apps-deploy.sh\`, \`bin/docker-deploy.sh\`, and the bundle
  \`deploy.sh\`) MUST require \`--oem-domain <domain>\` for an OEM-hosting module, verify the built
  artifact/runtime document records that OEM key, binding digest, API origin, and application
  origin (and, for browser artifacts, that the dist embeds the selected OEM env token), and print
  the OEM env configuration paths they verified. A deployment without a domain or with an
  artifact from a sibling/default OEM fails before SSH or mutation.
- The server's default invite-free login (\`login_required=false\`) never substitutes for the
  domain-local developer credential.

Do not hand-edit this block; edit the owning sync tool or authority spec and rerun:
\`node ${specsRel}/tools/sync-agent-oem-standard.mjs --root . --apply\`.
${MARKER_END}`;
}

function toPosix(value) {
  return value.split(sep).join('/');
}

function repoRoots() {
  if (ROOT) return [ROOT.replace(/\\/g, '/')];
  return readdirSync(WORKSPACE, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('sdkwork-'))
    .map((entry) => join(WORKSPACE, entry.name))
    .filter((repo) => existsSync(join(repo, '.git')) || existsSync(join(repo, 'AGENTS.md')))
    .sort();
}

function walkAgents(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (EXCLUDED_SEGMENTS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkAgents(full, out);
    } else if (entry.isFile() && entry.name === 'AGENTS.md') {
      out.push(full);
    }
  }
}

function targetFiles() {
  const files = [];
  for (const repo of repoRoots()) {
    const top = join(repo, 'AGENTS.md');
    if (existsSync(top)) files.push(top);
    // Application roots are agent entrypoints too (AGENTS_SPEC §4.1): every
    // apps/<app>/AGENTS.md carries the block even without --recursive.
    const appsDir = join(repo, 'apps');
    if (existsSync(appsDir)) {
      for (const entry of readdirSync(appsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const appAgents = join(appsDir, entry.name, 'AGENTS.md');
        if (existsSync(appAgents)) files.push(appAgents);
      }
    }
    if (RECURSIVE) {
      const nested = [];
      walkAgents(repo, nested);
      for (const file of nested) {
        if (toPosix(file) !== toPosix(top)) files.push(file);
      }
    }
  }
  return [...new Set(files.map((file) => file.replace(/\\/g, '/')))].sort();
}

function specsRelative(agentsPath) {
  const dir = agentsPath.split('/').slice(0, -1).join('/');
  const specs = join(WORKSPACE, 'sdkwork-specs').replace(/\\/g, '/');
  const rel = toPosix(relative(dir, specs));
  if (!rel || rel === '.') return '.';
  return rel.startsWith('.') ? rel : `./${rel}`;
}

function blockRegion(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  const start = normalized.indexOf(MARKER_START);
  if (start < 0) return null;
  const end = normalized.indexOf(MARKER_END, start);
  if (end < 0) return null;
  return normalized.slice(start, end + MARKER_END.length);
}

function applyBlock(text, block) {
  const start = text.indexOf(MARKER_START);
  if (start < 0) {
    return `${text.replace(/\s+$/, '')}\n\n${block}\n`;
  }
  const end = text.indexOf(MARKER_END, start);
  if (end < 0) {
    return `${text.slice(0, start).replace(/\s+$/, '')}\n\n${block}\n`;
  }
  const before = text.slice(0, start).replace(/\s+$/, '');
  const after = text.slice(end + MARKER_END.length).replace(/^\s+/, '');
  return after ? `${before}\n\n${block}\n\n${after}` : `${before}\n\n${block}\n`;
}

const files = targetFiles();
const missing = [];
const outdated = [];
let aligned = 0;
for (const agentsPath of files) {
  let current;
  try {
    if (!statSync(agentsPath).isFile()) continue;
    current = readFileSync(agentsPath, 'utf8');
  } catch {
    missing.push(agentsPath);
    continue;
  }
  const block = buildBlock(specsRelative(agentsPath));
  if (blockRegion(current) === block) {
    aligned += 1;
    continue;
  }
  const next = applyBlock(current, block);
  if (next === current) {
    aligned += 1;
    continue;
  }
  outdated.push(agentsPath);
  if (APPLY) writeFileSync(agentsPath, next);
}

const short = (file) => toPosix(relative(WORKSPACE, file));
console.log(`mode      : ${APPLY ? 'applied' : CHECK ? 'check' : 'dry-run'}`);
console.log(`recursive : ${RECURSIVE}`);
console.log(`targets   : ${files.length}`);
console.log(`aligned   : ${aligned}`);
console.log(`updated   : ${outdated.length}`);
console.log(`unreadable: ${missing.length}`);
if (outdated.length && !APPLY) console.log(`  needs update: ${outdated.map(short).join(', ')}`);
if (outdated.length && APPLY) console.log(`  updated: ${outdated.map(short).join(', ')}`);
if (missing.length) console.log(`  unreadable: ${missing.map(short).join(', ')}`);
process.exit(outdated.length > 0 || missing.length > 0 ? 1 : 0);
