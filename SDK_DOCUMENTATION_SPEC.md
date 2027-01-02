# SDK Documentation And Open-Source Integration Standard

- Version: 1.1
- Scope: per-family SDK documentation set, machine-readable capability index, agent integration guide, agent skills, language-workspace docs, deterministic documentation freshness, and open-source repository baseline for SDK-owning repositories
- Related: `SDK_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, `SDK_MANIFEST_SPEC.md`, `SDK_PACKAGE_NAMING_SPEC.md`, `RPC_SDK_WORKSPACE_SPEC.md`, `DOCUMENTATION_SPEC.md`, `AGENT_SKILLS_SPEC.md`, `AGENTS_SPEC.md`, `REPOSITORY_BASELINE_SPEC.md`, `RELEASE_SPEC.md`, `SUPPLY_CHAIN_SECURITY_SPEC.md`

This standard defines how SDKWork SDK families are documented so that a human developer, an AI agent, an open-platform integration assistant, or a large language model can discover, select, install, authenticate, and call an SDK without reading its generated transport internals or guessing its contract.

It is subordinate to `SDK_SPEC.md` for SDK semantics, naming, auth, and package boundaries, and to `SDK_MANIFEST_SPEC.md` for the family manifest single source of truth. It complements `DOCUMENTATION_SPEC.md`: repository-level documentation stays governed there; this document governs the documentation and open-source baseline of SDK families and SDK-owning repositories.

## 1. Documentation Set And Truth Order

Every SDK family under `sdks/<sdkFamily>/` `MUST` ship one documentation set. The set is a projection of authored contracts, never a second source of truth.

Truth order (highest first):

1. OpenAPI authority and derived generator inputs, proto contracts, and family-root `sdk-manifest.json`.
2. Family-root `specs/component.spec.json` and repository composition contracts.
3. Generated SDK control plane and generated language package READMEs under `generated/` (generator-owned).
4. `sdks/<sdkFamily>/sdk-capabilities.json` (machine-readable projection).
5. `sdks/<sdkFamily>/AGENTS.md` (agent integration projection).
6. `sdks/<sdkFamily>/README.md` (human entry with a generated capability block).
7. `<sdkFamily>-<language>/README.md` language-workspace docs and `skills/` integration skills.

Rules:

- Documentation `MUST NOT` contradict a higher layer. If documentation and a contract disagree, the contract wins and the documentation is stale.
- Documentation `MUST NOT` present operations, auth modes, prefixes, package names, or dependency SDKs that are absent from the contract.
- Generated transport output under `generated/` remains generator-owned per `SDK_SPEC.md`. Authored or synced documentation `MUST NOT` be written into `generated/`.
- Documentation `MUST NOT` contain machine-absolute paths, live credentials, tokens, API keys, tenant ids, or personal environment paths. Commands use repository-root relative paths such as `node ../sdkwork-specs/tools/...`.

### 1.1 Required Document Set

For a repository that owns at least one SDK family (`sdks/*/sdk-manifest.json`):

```text
<repo-root>/
  LICENSE                                  # required, SPDX-identifiable
  SECURITY.md                              # required (open-source baseline)
  CONTRIBUTING.md                          # required (open-source baseline)
  CODE_OF_CONDUCT.md                       # required (open-source baseline)
  README.md                                # must carry a license statement
  sdks/
    README.md                              # repository SDK index (managed block)
    <sdkFamily>/
      sdk-manifest.json                    # SSOT (SDK_MANIFEST_SPEC.md)
      README.md                            # human entry + managed capability block
      AGENTS.md                            # agent integration guide
      sdk-capabilities.json                # machine-readable capability index
      skills/
        README.md                          # skill index, cites AGENT_SKILLS_SPEC.md
        <skill-name>/SKILL.md              # integration skill (AGENT_SKILLS_SPEC.md)
      <sdkFamily>-<language>/
        README.md                          # language-workspace doc (when workspace exists)
```

Rules:

- Files listed as required `MUST` exist for every discovered SDK family even when the family has no materialized language package yet.
- RPC SDK families use the same document set; `sdk-capabilities.json` records `protocol: "rpc"` and the manifest/proto facts instead of HTTP operations.
- Manual/provider SDK families without an OpenAPI contract use the same set and record their capability surface as declared by the manifest or generated package docs. They `MUST NOT` invent HTTP operations.
- Repositories that own SDK families `MUST` satisfy the open-source baseline in section 8. When a repository already ships an equivalent file, the sync tool `MUST NOT` overwrite authored content outside managed markers.
- RPC-specific README content required by `DOCUMENTATION_SPEC.md` section 4.1 (`RPC_SDK_WORKSPACE_SPEC.md`) remains mandatory in the family README.

## 2. Managed Blocks And Documentation Fingerprint

Documentation is upgraded automatically as SDKs evolve. To make staleness machine-detectable, every synced document carries a deterministic documentation fingerprint.

### 2.1 Managed Markers

```md
<!-- sdkwork:sdk-docs:start -->
<!-- sdkwork-docs:hash=<sha256-hex> template=<template-version> -->
... generated content ...
<!-- sdkwork:sdk-docs:end -->
```

Rules:

- Content between `<!-- sdkwork:sdk-docs:start -->` and `<!-- sdkwork:sdk-docs:end -->` is tool-owned. Authors `MUST NOT` edit it by hand.
- Content outside the markers is authored and `MUST` be preserved by tooling across sync runs.
- Fully generated files (`AGENTS.md`, `sdk-capabilities.json`, language-workspace `README.md`, `skills/**`) carry the `<!-- sdkwork-docs:hash=... template=... -->` marker at their top (JSON files use a `sourceFingerprint` and `templateVersion` field).
- Markers `MUST` not be nested or duplicated inside one file. A file with broken markers is a standards violation.
- Repo-level open-source managed blocks use `<!-- sdkwork:open-source:start -->` / `<!-- sdkwork:open-source:end -->`.

### 2.2 Fingerprint Inputs

The fingerprint is `sha256` over the canonical JSON of the family source model:

- `sdk-manifest.json` contract fields (family, owner, authority, prefix, surface, protocol, dependencies, languages);
- family-root `specs/component.spec.json` client names and verification commands when present;
- the parsed HTTP OpenAPI contract selected for the family (authority or derived input);
- generated language quick-start excerpts read by the language docs;
- template version.

Rules:

- Any change to those inputs changes the fingerprint, so a stale document is detectable without reading prose.
- The sync tool is the only writer of managed blocks and fully generated docs.
- The validator fails when a required file is missing, a marker is missing, or the embedded fingerprint or managed block differs from what the current contracts produce.
- Fingerprint comparison `MUST` be deterministic across Windows and POSIX checkouts: no timestamps, absolute paths, or locale-dependent ordering in generated output.

### 2.3 Update Triggers

After any of the following, the documentation `MUST` be resynchronized before the change is considered complete:

- regenerating an SDK family (OpenAPI authority, derived `sdkgen` input, proto contract, generator output);
- editing `sdk-manifest.json`, language entries, or `sdkDependencies`;
- changing package names, install coordinates, or language workspaces;
- changing the SDK documentation template or standard.

The canonical generation orchestrator (`bin/generate-all-sdks.mjs`) `MUST` run `sync-sdk-docs.mjs --apply` after each repository's generation commands succeed. Publish and release workflows `MUST` run `check-sdk-docs-standard.mjs` before building any package; when it reports missing or stale documentation, the workflow `MUST` run `sync-sdk-docs.mjs --apply`, revalidate, and abort publication if errors remain. A stale managed block or generated doc `MUST` fail CI with the exact command that refreshes it.

## 3. Family README Contract

`sdks/<sdkFamily>/README.md` is the human and LLM entrypoint for the family.

Rules:

- It `MUST` contain exactly one managed capability block (`section 2.1`) with these subsections:
  - Contract facts table: SDK family, SDK owner, API authority, surface, API prefix, protocol, auth summary, languages.
  - Resource operations table: resource, action/method, HTTP method and path, auth, call path (tag-prefixed dotted operation path that equals the generated client call shape), one-line summary (or an explicit statement that the family has no OpenAPI operations).
  - Language packages table: language, package name, install command, workspace, materialization status.
  - Dependency SDKs table: workspace, role, authority, package names by language (or explicit `sdkDependencies: []` statement).
  - Agent and machine entrypoints links: `AGENTS.md`, `sdk-capabilities.json`, integration skill, generated README pointers.
  - Regenerate and verify commands.
  - License statement.
- Authored content outside the block `MUST NOT` duplicate the contract tables and `MUST` stay consistent with `SDK_SPEC.md` auth and envelope rules.
- Authored examples `MUST` use resource-style calls (`client.auth.sessions.create(body)`) and the generated README constructor, never flat aliases or raw HTTP.
- Multi-language families `MUST` state which languages are materialized in this checkout; declared-but-absent languages are marked as declared rather than materialized.
- A newly created family README (generated by the sync tool) `MUST` start with a level-1 title and a one-paragraph purpose statement derived from the manifest, followed by the managed block.
- README docs for RPC families `MUST` still document proto packages, service catalog, endpoint/TLS, metadata auth, deadline/cancellation, idempotency, status mapping, and verification commands per `RPC_SDK_WORKSPACE_SPEC.md`.

## 4. Agent Integration Guide (`AGENTS.md`)

Each SDK family root `MUST` own `AGENTS.md`. It is an SDK integration guide governed by this standard — not a repository-root `AGENTS.md` template (`AGENTS_SPEC.md` section 2 applies to repository/application roots).

Rules:

- It is fully generated from the source model and carries the documentation fingerprint marker.
- It `MUST` be concise, front-loaded, and actionable; target under 250 lines, hard maximum 20 KB.
- Required sections, in order:
  1. `## Fast Facts` — family, authority, prefix, surface, protocol, auth, owner, packages count, deps count.
  2. `## When To Use` — positive triggers for this surface and explicit non-goals.
  3. `## Install And Import` — language packages and install commands.
  4. `## Configure And Authenticate` — auth profile, credential channel rules, forbidden per-call credential/tenant parameters.
  5. `## Pick The Capability` — resource-grouped operation names in generated call style, pointing to `sdk-capabilities.json` for the full index.
  6. `## Integration Pattern` — ordered bootstrap steps and a call-shape example using documented resource calls.
  7. `## Never Do` — forbidden practices: raw HTTP for missing SDK methods, hand-editing `generated/`, local DTO forks, manual auth headers, tenant selectors, `X-Request-Id`/`traceId` generation, regenerating dependency APIs, importing backend SDKs outside `backend-admin`, hard-coded credentials.
  8. `## Dependencies` — dependency SDK families and packages (or explicit none).
  9. `## Regenerate And Verify` — existing generation wrapper command when present, docs sync, docs check, and verification commands.
  10. `## References` — relative links to the README, capability index, skill, generated READMEs, component spec, and governing specs.
- It `MUST NOT` invent constructors, factory names, or client classes absent from generated output; call shapes use the `operationId` resource path and direct the reader to the generated README for client construction.
- It `MUST NOT` embed the complete operation table; resource grouping plus the capability index is the division of labor.

## 5. Machine-Readable Capability Index (`sdk-capabilities.json`)

Every SDK family `MUST` have `sdk-capabilities.json` at the family root. It is the primary machine input for AI tools, open-platform catalogs, and agent skills.

Required top-level fields:

| Field | Description |
| --- | --- |
| `schemaVersion` | `1` |
| `kind` | `sdkwork.sdk.capabilities` |
| `templateVersion` | Documentation template version |
| `sourceFingerprint` | `sha256:<hex>` matching the embedded docs fingerprint |
| `generatedBy` | `sdkwork-specs/tools/sync-sdk-docs.mjs` |
| `sdkFamily`, `sdkName`, `title` | Family identity |
| `sdkOwner`, `apiAuthority`, `apiPrefix`, `surface`, `protocol` | Contract identity |
| `authModes` | Distinct auth modes found in the contract (or manifest-derived for non-HTTP SDKs) |
| `packageName`, `languages[]` | Consumer package and per-language entries: `language`, `packageName`, `transportPackageName`, `workspace`, `generatedOutput`, `generatedReadme`, `install`, `status` |
| `resources[]` | Grouped capabilities: `name` (e.g. `auth.sessions`), `operations[]` with `operationId` (raw contract id), `callPath` (tag-prefixed generated call path), `action`, `httpMethod`, `path`, `auth` (`dual-token`, `api-key`, `anonymous`, declared `x-sdkwork-auth-mode`, or other derived profile), `summary` |
| `dependencies[]` | `sdkDependencies` projection: `workspace`, `role`, `required`, `apiAuthority`, `apiPrefix`, `packageByLanguage` |
| `docs` | Relative paths to README, AGENTS, skill, repo index, generated READMEs |
| `regenerate` | Commands: generation wrapper when present, docs sync, docs check |
| `constraints` | Machine-checkable forbidden-practice codes for AI integrations |

Rules:

- The JSON `MUST` be valid UTF-8 JSON with deterministic key order and trailing newline.
- It `MUST NOT` contain secrets, absolute machine paths, or data absent from the manifest/OpenAPI.
- Consumers `MUST` treat `sdk-manifest.json` and OpenAPI as authorities when the index and contract disagree; disagreement is a sync failure.
- Large operation sets are listed in full; no silent truncation is allowed.

## 6. Language Workspace Documentation

For every materialized language workspace directory under a family (`<sdkFamily>-<language>/`):

```text
<sdkFamily>-<language>/
  README.md                  # language onboarding doc (synced)
  generated/server-openapi/  # generator-owned package (SDK_SPEC.md)
```

Rules:

- The language `README.md` `MUST` be written in the language's ecosystem terms and include: heading with family and language, package/install section with the ecosystem install command, generated package location, a Quick Start excerpt when the generated package README exists, authentication summary, agent entrypoint links, and license.
- It `MUST` distinguish the consumer package (`@sdkwork/<token>`, published) from the generator transport package (`<family>-generated-<language>`) per `SDK_PACKAGE_NAMING_SPEC.md`.
- It `MUST` not duplicate the full generated transport README; it embeds at most the Quick Start excerpt and links to `generated/server-openapi/README.md`.
- Language docs `MUST` cover every language listed in the manifest and present in the checkout, across the supported ecosystem matrix: TypeScript, Python, Go, Java, Kotlin, Rust, C#, Swift, Dart, Flutter, PHP, Ruby.
- Language READMEs `MUST NOT` be written inside `generated/`.
- When a language is declared in the manifest but its workspace is absent from the checkout, docs mark it as `declared` and `MUST NOT` fabricate a package directory or install claim. Language `status` is `materialized` when the workspace or generated package manifest exists, `workspace-only` when only the workspace directory exists, and `declared` otherwise.

## 7. Agent Skill Friendliness

SDK documentation is a first-class input for agent skills and open-platform AI integration.

Rules:

- Every SDK family `MUST` ship an integration skill at `skills/<skill-name>/SKILL.md` with `skills/README.md` declaring it per `AGENT_SKILLS_SPEC.md`.
- Skill name: `<family-stem-without-sdkwork-prefix>-integration` (lowercase kebab-case, unique within the repository, at most 64 characters), for example `iam-app-sdk-integration`.
- Frontmatter `MUST` be flat scalars: `name`, `description` (contains `Use when`), `license`, `allowed-tools`, `owner`, `module`, `standards` (`SDK_DOCUMENTATION_SPEC.md, SDK_SPEC.md, AGENT_SKILLS_SPEC.md`).
- Body `MUST` keep the six required sections in order: `When to use`, `Inputs`, `Workflow`, `Rules`, `Verification`, `Output`; and remain within 500 lines / 32 KB.
- The workflow `MUST` direct the agent to: read `sdk-capabilities.json` and `AGENTS.md`, choose the consumer package for the target language, wire credentials through the global TokenManager or the declared credential provider, call resource-style operation ids, handle `ProblemDetail` errors, and verify with the SDK docs check command.
- The skill `MUST NOT` copy the full operation table, secrets, machine-absolute paths, or contradict the specs; it points to the capability index and AGENTS guide.
- Repository-level skills remain owned by the repository root `skills/` container; family integration skills live in the family module container and `MUST NOT` duplicate a repo-root skill name.

## 8. Open-Source Repository And Package Baseline

SDK-owning repositories are published as open-source repositories. They `MUST` satisfy this baseline in addition to `REPOSITORY_BASELINE_SPEC.md`.

Repository requirements:

- `LICENSE` exists and is SPDX-identifiable. The workspace default is `AGPL-3.0-or-later`; commercial terms remain governed by `COMMERCIAL-LICENSE.md` when present. Existing MIT repositories keep their declared license and documents `MUST` report the detected license, never a hard-coded one.
- `SECURITY.md` documents vulnerability reporting (private advisory), supported versions, scope, and the prohibition on committing secrets.
- `CONTRIBUTING.md` documents the `main`-only workflow, standards pointer, verification commands, and docs sync/check commands.
- `CODE_OF_CONDUCT.md` exists and references Contributor Covenant 2.1 or an equivalent.
- Root `README.md` mentions the license and links `LICENSE` and `sdks/README.md` (managed open-source block when not already stated).
- `CHANGELOG.md` and release notes `SHOULD` follow `RELEASE_SPEC.md`; generated package `CHANGELOG.md` remains generator-owned.
- Repository visibility hygiene: no tracked secrets, local env files, or machine paths.

Package requirements (for release/publishing):

- Published language packages `MUST` carry a README and a LICENSE file and valid registry metadata. The package license `MUST` match the repository license for the release; generated package metadata is fixed through generator configuration (`--license` / manifest), never by hand-editing `generated/`.
- Package READMEs `MUST` include installation, quick start, authentication, and license sections; the family language README is the cross-language entry pointing at them.
- Release, provenance, checksum, and supply-chain evidence follow `SUPPLY_CHAIN_SECURITY_SPEC.md` and `RELEASE_SPEC.md`.

## 9. Tooling

The standards repository provides the canonical tooling:

```bash
# refresh documentation for every SDK repository in the workspace
node sdkwork-specs/tools/sync-sdk-docs.mjs --workspace <workspace-root> --apply

# refresh one repository
node sdkwork-specs/tools/sync-sdk-docs.mjs --repo <repo-root> --apply

# validate presence, structure, open-source baseline, and freshness
node sdkwork-specs/tools/check-sdk-docs-standard.mjs --workspace <workspace-root>

# pack/publish preflight: the publisher runs this gate automatically, refreshes stale docs once, and then revalidates
node sdkwork-specs/tools/publish-all-sdks.mjs --scope sdk --language typescript --allow-pre-release

# validate one repository
node sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo <repo-root>

# tooling tests
node --test sdkwork-specs/tools/sdk-docs.test.mjs
```

Rules:

- `sync-sdk-docs.mjs` is idempotent and deterministic: a second run with unchanged inputs writes nothing.
- Without `--apply` the sync tool is a dry run that lists planned file actions.
- The sync tool preserves authored README content outside managed blocks and never overwrites authored open-source documents that already satisfy the baseline.
- `check-sdk-docs-standard.mjs` supports `--json` for CI consumption and exits non-zero on violations.
- Validators in CI `MUST` include the SDK docs check for SDK-owning repositories.

### 9.1 Violation Kinds

| Kind | Meaning |
| --- | --- |
| `missing-sdk-doc` | Required family/repo/open-source document is absent |
| `missing-managed-block` | Managed markers absent in README or repo index |
| `broken-managed-block` | Duplicate, nested, or unterminated markers |
| `stale-managed-block` | Managed block content differs from current contract projection |
| `stale-generated-doc` | Fully generated doc differs from current contract projection |
| `invalid-capability-index` | `sdk-capabilities.json` missing fields or wrong fingerprint |
| `missing-required-section` | Required heading absent in a generated or language doc |
| `invalid-language-doc` | Language workspace has generated output but no synced language README |
| `invalid-skill` | Integration skill missing, misnamed, or non-compliant |
| `missing-oss-baseline` | LICENSE/SECURITY/CONTRIBUTING/CODE_OF_CONDUCT or README license statement missing |
| `manifest-language-warning` | Manifest language entry is malformed or declared workspace is absent from the checkout (warning) |
| `generated-package-doc-warning` | A materialized generated HTTP language package lacks generator-owned README.md or LICENSE; regenerate the package (warning) |

## 10. Acceptance Checklist

- [ ] Every SDK family has `README.md` with a managed capability block, `AGENTS.md`, `sdk-capabilities.json`, and `skills/` with an indexed integration skill.
- [ ] Every materialized language workspace has a synced `README.md` outside `generated/`.
- [ ] `sdks/README.md` exists and carries the managed family index.
- [ ] Docs embedded fingerprint equals the fingerprint computed from manifest, component spec, OpenAPI, quick starts, and template version.
- [ ] Re-running `sync-sdk-docs.mjs --apply` produces no changes.
- [ ] `check-sdk-docs-standard.mjs --workspace <root>` passes with zero errors.
- [ ] The package publish preflight refreshes stale SDK docs and revalidates before any build or upload.
- [ ] Open-source baseline files exist and root README states the detected license.
- [ ] Example commands and call shapes use repository-relative paths and resource-style SDK calls.
- [ ] No documentation contains secrets or machine-absolute paths.
