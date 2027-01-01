# AGENTS.md Standard

- Version: 1.7
- Scope: repository, application, and component-level `AGENTS.md` files used by SDKWork agents and AI-assisted development tools, plus tool compatibility shims such as `CLAUDE.md`, `GEMINI.md`, and `CODEX.md`
- Related: `SOUL.md`, `SDKWORK_WORKSPACE_SPEC.md`, `APP_MANIFEST_SPEC.md`, `COMPONENT_SPEC.md`, `DOCUMENTATION_SPEC.md`, `GOVERNANCE_SPEC.md`, `CODE_STYLE_SPEC.md`, `DESTRUCTIVE_OPERATION_SPEC.md`, `ROLLBACK_RESTRICTION_SPEC.md`, `NAMING_SPEC.md`, `TEST_SPEC.md`

This standard defines `AGENTS.md` as the execution entrypoint for SDKWork repositories and applications. `AGENTS.md` is the nearest human- and agent-readable index for the convention-based dictionary: local app identity, local specs, `.sdkwork/`, root `sdkwork-specs`, build commands, verification rules, and human review boundaries.

Tool-specific files such as `CLAUDE.md`, `GEMINI.md`, and `CODEX.md` exist only to route tools to `AGENTS.md`. They are compatibility shims, not independent standards.

## 1. File Naming And Placement

Rules:

- The authoritative file name is `AGENTS.md`.
- `agent.md`, `AGENT.md`, or `agents.md` may exist only as compatibility shims that point to `AGENTS.md`. They must not contain a second copy of the rules.
- `CLAUDE.md` `MUST` exist at SDKWork-managed repository and application roots when Claude Code compatibility is required.
- `GEMINI.md` `MUST` exist at SDKWork-managed repository and application roots when Gemini CLI compatibility is required.
- `CODEX.md` `MUST` exist at SDKWork-managed repository and application roots when Codex-specific compatibility is required.
- Tool compatibility shims `MUST` point to the nearest `AGENTS.md`, cite the relative `sdkwork-specs` path, and must not contain a divergent rule body.
- Every git repository root `MUST` have `AGENTS.md`.
- Every SDKWork application root `MUST` have `AGENTS.md`.
- Every independently built, distributed, generated, or long-lived component root `SHOULD` have `AGENTS.md` when its relative path to `sdkwork-specs` or local execution rules differ from the repository root.
- Generated SDK transport output must not own `AGENTS.md`; the SDK family root may own one when it has authored facade or generation rules.

## 2. Required Sections

Each authored `AGENTS.md` must include these sections, with local details filled in:

```md
# Repository Guidelines

## SDKWORK Soul
## SDKWORK Standards
## Application Identity
## Local Dictionary Structure
## Spec Resolution Order
## Required Specs By Task Type
## Code Style Rules
## Build, Test, and Verification
## Agent Execution Rules
## App SDK Consumer Imports
## HTTP API Response Envelope
## Human Review Rules
```

Sections may be brief, but they must be actionable and must use repository-relative paths.

`## HTTP API Response Envelope` is mandatory for every repository or application root that owns, serves, generates, or consumes SDKWork HTTP `app-api`, `backend-api`, or SDKWork-owned business `open-api` contracts. Omitted `x-sdkwork-wire-protocol` means SDKWork-owned custom API (`sdkwork-v3`); only operation-level `x-sdkwork-wire-protocol: external` plus `x-sdkwork-external-protocol-id` identifies a third-party compatibility `open-api` operation. The section must also reference the standard operation matrix for retrieve/list/search/create/update/delete/command/async/bulk patterns and the `check-api-operation-patterns.mjs` validator. Use `node ../sdkwork-specs/tools/align-agents-http-response-standard.mjs --workspace ..` to refresh the canonical section text from `API_SPEC.md` section 4.5 and sections 14-16. Do not paraphrase or weaken the input/output rules locally.

`## App SDK Consumer Imports` is mandatory for every repository or application root that owns or consumes generated HTTP SDK clients in `apps/`, `packages/`, bootstrap, services, UI, or integration contract tests. Copy the canonical section text from `APP_SDK_INTEGRATION_SPEC.md` section 9. Do not paraphrase or weaken the scoped `@sdkwork/*-app-sdk` / `@sdkwork/*-backend-sdk` rules locally. Verify with `node ../sdkwork-specs/tools/check-app-sdk-consumer-imports.mjs --workspace ..`.

Every repository and application root `AGENTS.md` `MUST` carry the `SDKWORK-OPEN-LIBS-STANDARD` managed sync block defined by `OPEN_LIBS_SPEC.md` section 10. It is a progressive-loading router for third-party open platform work (OAuth/OIDC login, mini program, payment, cloud, messaging, storage, webhooks, media) that names `OPEN_LIBS_SPEC.md` and the single-gateway rule without copying the standard body or provider endpoints. It is tool-owned on the same terms as the other managed blocks: do not hand-edit between markers; refresh with `node ../sdkwork-specs/tools/sync-agent-open-libs-standard.mjs --root . --apply` (recursive with `--recursive`) and verify with `--check`.

Every repository and application root `AGENTS.md` `MUST` carry the `SDKWORK-DESTRUCTIVE-OPERATION-STANDARD` managed sync block defined by `DESTRUCTIVE_OPERATION_SPEC.md`. The block is tool-owned; do not hand-edit it and do not restate its rules in an authored section. It is exempt from the "do not copy root spec content into `AGENTS.md`" rule because it is a managed block under section 4.1 of this standard, not an authored copy.

Every repository and application root `AGENTS.md` `MUST` carry the `SDKWORK-ROLLBACK-RESTRICTION-STANDARD` managed sync block defined by `ROLLBACK_RESTRICTION_SPEC.md`. It states the fix-forward rule, the prohibition on git-level rollback as a defect remedy, the additive-only recovery direction, the evidence and protection requirements that precede a restore, and the explicit human authorization a rollback requires. It is tool-owned on the same terms as the destructive-operation block: do not hand-edit it, do not restate its rules in an authored section, and re-run its sync tool to refresh it.

Every repository and application root `AGENTS.md` `MUST` carry the `SDKWORK-MAIN-BRANCH-STANDARD` managed sync block defined by `REPOSITORY_BASELINE_SPEC.md` section 1. It states that development happens on `main`, that a detached HEAD and a side branch are not development venues, and that a checkout off `main` stays read-only. It is tool-owned on the same terms as the destructive-operation block: do not hand-edit it, do not restate its rules in an authored section, and re-run its sync tool to refresh it.

## 3. Relative Path Rules

Rules:

- `AGENTS.md` must reference root standards by relative path.
- Do not copy root spec content into `AGENTS.md`.
- If `sdkwork-specs` moves or the relative path is broken, agents must stop and report the unresolved path.
- Top-level sibling repositories in the standard workspace use paths such as `../sdkwork-specs/README.md`.
- Nested components must use the accurate relative path from the component root, for example `../../../sdkwork-specs/README.md`.
- When a repository can be checked out alone, `AGENTS.md` should state the expected workspace layout and fallback instruction for locating `sdkwork-specs`.

Example:

```md
Canonical SDKWORK specs path from this repository:

- `../sdkwork-specs/README.md`
- `../sdkwork-specs/SOUL.md`
- `../sdkwork-specs/AGENTS_SPEC.md`
- `../sdkwork-specs/CODE_STYLE_SPEC.md`
- `../sdkwork-specs/NAMING_SPEC.md`
```

## 4. Spec Resolution Order

`AGENTS.md` must require agents to resolve standards in this order:

1. Current or nearest `AGENTS.md`.
2. `agent.app.config.json` when present.
3. Nearest module `specs/README.md` and `specs/component.spec.json` when the task touches an authored module.
4. Nearest module `skills/` when the task touches that module's agent workflow.
5. Repository/application root `specs/` when the task is repository-wide or application-wide.
6. Local `.sdkwork/README.md` and `.sdkwork/plugins/` when relevant.
7. Global `sdkwork-specs/README.md` through the declared relative path.
8. Task-specific global specs referenced by the task matrix, nearest `AGENTS.md`, or module `canonicalSpecs`.
9. Implementation files.

Local files may narrow the task, but global `sdkwork-specs` remain authoritative.

The three-layer spec system is defined in `SOUL.md` section 2:

- global standards in `sdkwork-specs/*_SPEC.md`
- repository/application contracts in `<repo-or-app-root>/specs/`
- module-local spec systems in `<module-root>/specs/` per `COMPONENT_SPEC.md`

Rules:

- Loading is dynamic and progressive. Agents `MUST` load the nearest
  `AGENTS.md` and dictionary entries first, then only the root specs required
  by the current task.
- Agents `MUST NOT` eagerly load all language, runtime, UI, deployment, or SDK
  specs for unrelated work.
- `agent.app.config.json`, local `specs/`, local `skills/`, and local `.sdkwork/` are loaded
  when the task touches the application identity, component contract, local skills/plugins, runtime,
  SDK wiring, release, or packaging behavior they govern. They are not a reason to scan the entire
  repository first.
- Durable local rules belong in module `specs/`, repository/application `specs/`, README/runbooks, manifests, or
  task-specific documentation. `AGENTS.md` `MUST NOT` keep an "Existing Local
  Guidance" block or preserved legacy command list that competes with global
  SDKWork standards.
- Every authored module `MUST` maintain its own `specs/` directory. Do not centralize module contracts in repository `AGENTS.md` or README prose when `COMPONENT_SPEC.md` applies.

### 4.1 Managed Sync Blocks

Some cross-repository disciplines are propagated into every repository `AGENTS.md` as managed sync blocks. A managed block:

- is wrapped in paired HTML-comment markers of the form `<!-- SDKWORK-<NAME>-STANDARD: vN -->` and `<!-- /SDKWORK-<NAME>-STANDARD: vN -->`,
- is written and refreshed only by its owning sync tool under `sdkwork-specs/tools/sync-agent-<name>-standard.mjs` with `--check` or `--apply`,
- is idempotent: re-running the sync tool replaces the previous copy instead of duplicating it,
- must not be hand-edited between markers; edit the owning sync tool (and its authority spec) and re-run the tool instead.

Existing managed blocks include `SDKWORK-OPEN-LIBS-STANDARD` (third-party open platform single gateway; router only; synced by `tools/sync-agent-open-libs-standard.mjs`), `SDKWORK-NAMING-STANDARD` (Rust naming and dependency declaration), `SDKWORK-SDK-GENERATION-STANDARD` (generated SDK output is generator-owned; never hand-edit `sdks/` generated output), `SDKWORK-DESTRUCTIVE-OPERATION-STANDARD` (deletion-by-explicit-path discipline; no `git rm -r`, no `git clean -f*`, no wildcard deletion in scripts or shell), `SDKWORK-LIST-QUERY-STANDARD` (strictly no per-row queries or N+1 fan-out; batch list hydration per `LIST_QUERY_SPEC.md` and `PAGINATION_SPEC.md`, synced by `tools/sync-agent-list-query-standard.mjs`), and `SDKWORK-ROLLBACK-RESTRICTION-STANDARD` (fix-forward discipline; no `git reset`, no `git checkout -f`/`git switch -f`, no reflex `git revert`, no stash discard, no ref deletion, no `git rebase`, no force push as a defect remedy; recovery is additive with an explicit enumerated pathspec). Validators and agents may rely on these markers to detect stale or missing disciplines.

Every repository and application root `AGENTS.md` `MUST` also carry the `SDKWORK-APP-PERFORMANCE-STANDARD` managed block defined by `APP_PERFORMANCE_ARCHITECTURE_SPEC.md` (with `PERFORMANCE_SPEC.md` §4 and the matching architecture root spec). It propagates the page-class entry budgets, route/service/generated-SDK lazy boundaries, auth-page separation, vendor/chunk discipline, per-architecture default loading rules (PC/H5/pad/static web/Flutter/mini program/uni-app/native/desktop/Unity), mandatory `specs/performance.spec.json` contract fields, `check-app-performance-standard.mjs`/`audit-web-app-bundle-budget.mjs` gates, and the AGENTS `--recursive --check` gate. It is tool-owned on the same terms as the other managed blocks: do not hand-edit between markers; refresh with `node ../sdkwork-specs/tools/sync-agent-app-performance-standard.mjs --workspace <workspace-root> --recursive --apply` (or `--root <repo-root> --recursive --apply` for one repository) and verify with `--recursive --check`.

Every repository and application root `AGENTS.md` `MUST` also carry the `SDKWORK-OEM-DEPLOYMENT-STANDARD` guided block produced by `tools/sync-agent-oem-standard.mjs`. The block is deliberately a **progressive-loading router**, not a copy of the OEM specs: it names the ordered authority sections (`OEM_DEPLOYMENT_SPEC.md`, `OEM_SURFACE_CONFIG_SPEC.md`, `APP_ACCESS_TOKEN_SPEC.md`, `IAM_APPLICATION_BOOTSTRAP_SPEC.md`, `PACKAGING_SPEC.md`, `RELEASE_SPEC.md`, `GITHUB_WORKFLOW_SPEC.md`, `SDKWORK_DEPLOY_SPEC.md` §16, and `OEM_BRANDING_SPEC.md`) and the key OEM rules — explicit `--oem-domain` for release/token generation, domain-named surface configs, domain-isolated developer profiles/bundles, the release access-token hook, and the `ssh ubuntu@api.<brand.primaryDomain>` key-based remote deployment target. An agent `MUST` load a listed authority section only when the current task reaches that boundary, and `MUST NOT` eagerly read every OEM spec for unrelated work. The block is tool-owned: do not hand-edit between its markers; refresh with `node ../sdkwork-specs/tools/sync-agent-oem-standard.mjs --root . --apply`.

Every repository and application root `AGENTS.md` `MUST` also carry the `SDKWORK-TENANT-IDENTITY-STANDARD` managed sync block defined by `API_SPEC.md` section 10.4 (including §10.4.1 and §10.4.2), `IAM_SPEC.md` section 5.1, `DATABASE_SPEC.md` section 16, and `FRONTEND_SPEC.md` section 6. The block is a progressive-loading router: it states the two login scopes (`TENANT` with the tenant-global sentinel `organization_id = 0`, and `ORGANIZATION` with the verified organization id), that `organization_id = 0` is the tenant-global bucket shared by every user of the verified tenant and is not a default fallback for an organization login, the bounded exceptions — a read-only analytics read model explicitly registered in `API_SPEC.md` §10.4.1 may aggregate every organization of the verified tenant for a `TENANT` login while an `ORGANIZATION` login still binds only its own organization, and an `ORGANIZATION` login may read tenant-global `0` rows only through an explicitly declared, allowlisted fallback in `API_SPEC.md` §10.4.2 (payment, storage, SMS, email, model pricing, base data, system role catalog; never routing resources) — that the verified `auth_token`/`access_token` claims decide the active scope, that the server resolves it once into request context and binds it into every read, write, aggregate, cache, audit, and seed, that an organization-login predicate is exact by default and `IN (:organization_id, 0)` requires a declared allowlisted fallback, and that the client never sends its own tenant or organization as ambient context. It also states the frontend counterpart — the same page works in both login scopes, a `40304` organization-required response renders an honest state rather than silently falling back, and scope switches clear caches — and requires the backends to enforce the same rule on app-api, backend-api, and open-api. The only permitted client-supplied tenant and organization ids are *target* ids of a `backend-admin` or platform-scoped administration operation verified server-side. This discipline is propagated mechanically because per-repository hand-written guidance repeatedly lost the distinction between a tenant-level login and an organization login. It is tool-owned on the same terms as the other managed blocks: do not hand-edit it, do not restate its rules in an authored section, and re-run `node ../sdkwork-specs/tools/sync-agent-tenant-identity-standard.mjs --root . --apply` to refresh it. When a task reaches tenant or organization isolation, load only the selected sections of those authorities and `DATABASE_SPEC.md` section 16; do not eagerly load unrelated specs.

Every classified independent module `AGENTS.md` — repository root name matching `^sdkwork-(?:.+-)?(admin|portal)$`, for example `sdkwork-enterprise-admin` or `sdkwork-birdcoder2-portal` — `MUST` additionally carry the conditional `SDKWORK-FRONTEND-ONLY-NO-RUST-BACKEND-STANDARD` managed sync block defined by `MODULE_SPEC.md` section 4.3. It states that the module is frontend-only, that it `MUST NOT` author a Rust backend (no Cargo workspace, no `crates/`/`services/` trees, no route/assembly/service/repository crates, no backend API owned here), that it consumes backend-api/app-api through generated SDKs with missing operations fixed in the owning domain repository, and that pre-existing Rust surface is lawful only through a written-reason entry in `specs/frontend-only-no-rust-backend.allow.json`. Unlike the unconditional blocks, this one is classification-conditional: the sync tool writes it **only** into classified `sdkwork-` modules and skips every other root untouched, because a domain repository that legitimately owns Rust crates must never carry a false frontend-only claim — and the standard applies only to `sdkwork-` projects, so a non-prefixed `foo-admin` root is never a target. It is tool-owned on the same terms: do not hand-edit it, do not restate its rules in an authored section, and re-run `node ../sdkwork-specs/tools/sync-agent-frontend-only-no-rust-backend-standard.mjs --root . --apply` to refresh it. Verify with `node ../sdkwork-specs/tools/check-frontend-only-no-rust-backend.mjs --root .`.

## 5. Required Specs By Task Type

`AGENTS.md` must map common task types to the minimum specs agents read before editing.

| Task | Required specs |
| --- | --- |
| Agent/workflow rules | `SOUL.md`, `AGENTS_SPEC.md`, `SDKWORK_WORKSPACE_SPEC.md` |
| Any code change | `CODE_STYLE_SPEC.md`, `NAMING_SPEC.md`, plus only the touched language/framework spec |
| Build scripts / dev runners / dependency preparation | `CODE_STYLE_SPEC.md` §7 (Build Source Integrity), `TYPESCRIPT_CODE_SPEC.md` §5 (Node Script Resilience), `PNPM_SCRIPT_SPEC.md` §11 (Clean Command Boundary) |
| Delete, move, overwrite, reset, or force-check-out files, version-control state, or deployed artifacts | `DESTRUCTIVE_OPERATION_SPEC.md`, `CODE_STYLE_SPEC.md` §8 |
| Repair a defect, restore content lost to a revert, or resolve a branch or remote divergence | `ROLLBACK_RESTRICTION_SPEC.md`, `SOUL.md` §5.1 | `DESTRUCTIVE_OPERATION_SPEC.md` when the recovery deletes or restores files, `CODE_REVIEW_SPEC.md`, `GOVERNANCE_SPEC.md` §3 when a rollback exception is requested |
| Operator-side shell/`bin/` script deletion behavior | `DESTRUCTIVE_OPERATION_SPEC.md`, `PORTABILITY_SPEC.md`, `MODULE_BIN_SPEC.md` |
| Rust code | `RUST_CODE_SPEC.md`, plus `RUST_RPC_SPEC.md`, `RPC_FRAMEWORK_SPEC.md`, `DISCOVERY_SPEC.md`, and `RPC_RESILIENCE_SPEC.md` when RPC is touched |
| Rust HTTP client to an SDKWork surface or internal open-api dependency | `RUST_CODE_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md` §5.2/§5.4, `DISCOVERY_SPEC.md` §12.1, `MODULE_SPEC.md` §4.2 when an in-process port exists |
| Java/Spring code | `JAVA_CODE_SPEC.md`, `WEB_BACKEND_SPEC.md` when HTTP backend code is touched, `RPC_FRAMEWORK_SPEC.md` when gRPC is touched |
| TypeScript/Node code | `TYPESCRIPT_CODE_SPEC.md` |
| Dart/Flutter code | `DART_CODE_SPEC.md`, plus `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` and `APP_FLUTTER_UI_SPEC.md` when Flutter packages or app roots are touched |
| Frontend/UI code | `COMPOSABLE_ARCHITECTURE_SPEC.md` when reusable package boundaries or SDK composition are touched, `FRONTEND_CODE_SPEC.md`, `FRONTEND_SPEC.md`, `UI_ARCHITECTURE_SPEC.md`, and exactly one detailed UI architecture spec |
| UI iconography, tab-bar icon, sidebar/navigation-rail icon, or icon-set change | `ICON_SPEC.md`, `UI_ARCHITECTURE_SPEC.md`, `THEME_DARKMODE_SPEC.md`, `FRONTEND_CODE_SPEC.md`, `FRONTEND_SPEC.md`, and the matching detailed UI architecture spec |
| API changes | `API_SPEC.md`, `LIST_QUERY_SPEC.md` and `PAGINATION_SPEC.md` when list/search query, read-model hydration, row assembly, or pagination is touched, `WEB_FRAMEWORK_SPEC.md` when Rust HTTP runtime is touched, `WEB_BACKEND_SPEC.md`, `SDK_SPEC.md`, `TEST_SPEC.md` |
| User-facing copy, locale negotiation, or i18n resources | `I18N_SPEC.md`, `FRONTEND_SPEC.md` for client copy, `WEB_FRAMEWORK_SPEC.md` for framework locale context, `SDK_SPEC.md` for SDK locale propagation, `API_SPEC.md` for problem-detail localization metadata, `TEST_SPEC.md` and `tools/check-i18n-standard.mjs` for layout, duplicate-key, missing-key, fallback, and retired-header validation |
| Rust HTTP route crates / gateways / migration-only API servers | `COMPOSABLE_ARCHITECTURE_SPEC.md`, `API_SPEC.md`, `SUBJECT_ID_SPEC.md` when SQL subject scope is involved, `WEB_FRAMEWORK_SPEC.md`, `WEB_BACKEND_SPEC.md`, `RUST_CODE_SPEC.md`, `SECURITY_SPEC.md`, `TEST_SPEC.md` |
| Database changes | `DATABASE_SPEC.md`, `SUBJECT_ID_SPEC.md` when tenant/user subject columns are involved, `PRIVACY_SPEC.md`, `TEST_SPEC.md` |
| SDK generation/consumption | `COMPOSABLE_ARCHITECTURE_SPEC.md` when dependency SDKs, runtime surfaces, or component ports are touched, `SDK_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, `RPC_SDK_WORKSPACE_SPEC.md` when RPC SDKs are touched, `API_SPEC.md`, `TEST_SPEC.md` |
| Read-only upstream source under `external/`, `third_party/`, or `vendor/` | `DEPENDENCY_MANAGEMENT_SPEC.md`, `INTEGRATION_SPEC.md`, `SUPPLY_CHAIN_SECURITY_SPEC.md`, `TEST_SPEC.md`, plus only the touched language/framework spec |
| Composable module or dependency integration | `COMPOSABLE_ARCHITECTURE_SPEC.md`, `COMPONENT_SPEC.md`, `MODULE_SPEC.md`, `APP_COMPOSITION_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md`, `APP_PERMISSION_COMPOSITION_SPEC.md`, `DEPENDENCY_MANAGEMENT_SPEC.md`, `TEST_SPEC.md`, plus the touched frontend/Rust/API specs |
| Independent `sdkwork-*-admin` / `sdkwork-*-portal` module (frontend-only), or any request for Rust backend work inside one | `MODULE_SPEC.md` §4.3 first, then `BACKEND_UI_SPEC.md` for the `backend-admin` surface or `APP_SDK_INTEGRATION_SPEC.md` for SDK consumption | Refuse the Rust backend work and redirect it to the owning domain repository (`SOUL.md` §7); verify with `tools/check-frontend-only-no-rust-backend.mjs` and `tools/sync-agent-frontend-only-no-rust-backend-standard.mjs --check`. Classification applies only to `sdkwork-` projects |
| RPC contracts / gRPC services | `RPC_SPEC.md`, `RPC_SDK_WORKSPACE_SPEC.md`, `RPC_FRAMEWORK_SPEC.md`, `DISCOVERY_SPEC.md`, `RPC_RESILIENCE_SPEC.md`, `SECURITY_SPEC.md`, `OBSERVABILITY_SPEC.md`, `TEST_SPEC.md` |
| Service discovery / dynamic RPC resolution | `DISCOVERY_SPEC.md`, `RPC_FRAMEWORK_SPEC.md`, `APP_RUNTIME_TOPOLOGY_SPEC.md`, `ENVIRONMENT_SPEC.md`, `DEPLOYMENT_SPEC.md`, `TEST_SPEC.md` |
| App identity/release | `APP_MANIFEST_SPEC.md`, `CONFIG_SPEC.md`, `DEPLOYMENT_SPEC.md` |
| Production release or deployment | `FAST_RELEASE_DEPLOYMENT_SPEC.md`, `RELEASE_SPEC.md`, `DEPLOYMENT_SPEC.md`, `OEM_DEPLOYMENT_SPEC.md`, `DOCKER_SPEC.md`, `MODULE_BIN_SPEC.md`, `MIGRATION_SPEC.md`, `DATABASE_SPEC.md`, `TEST_SPEC.md`; run `tools/check-fast-release-readiness.mjs` before packaging |
| Source config, environment profiles, or deployable-root `etc/` | `SOURCE_CONFIG_SPEC.md`, `CONFIG_SPEC.md`, `ENVIRONMENT_SPEC.md`, `DEPLOYMENT_SPEC.md`, `TEST_SPEC.md` |
| Security/auth | `IAM_SPEC.md`, `SUBJECT_ID_SPEC.md` when principal ids or SQL subject mapping is involved, `IAM_LOGIN_INTEGRATION_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md` |

Locale negotiation is standard-header only (`I18N_SPEC.md` §4): the request-side
signal is the standard `Accept-Language` header, responses carry `Content-Language`
and `Vary: Accept-Language`, and no SDKWork custom locale request header may be
defined, sent, parsed, or added to a CORS request-header allow-list. On the wire,
request headers carry credentials (`Authorization`, `Access-Token`) plus standard
HTTP headers only; do not invent repository-local protocol headers.

Language specs are on-demand. Do not require agents to load Rust, Java, TypeScript, and frontend specs for unrelated tasks.

## 6. Local Dictionary Structure

`AGENTS.md` must identify the local convention dictionary:

- `AGENTS.md`: agent execution rules and relative spec entrypoint.
- `agent.app.config.json`: application identity, app metadata, release surfaces, and owned capabilities.
- `etc/`: safe source-controlled deployment/runtime configuration for independently deployable roots; load it for environment, Base URL, bind, topology, or packaging-input work.
- `.sdkwork/`: local plugins, manifests, and repository/application AI workspace metadata. It does not store agent skills.
- `<module-root>/skills/`: agent skills owned by the module; the repository/application root module holds repository-wide skills. Loaded only when the task reaches that module, per `AGENT_SKILLS_SPEC.md`.
- `specs/`: module-local spec systems (`README.md`, `component.spec.json`, optional narrowing extensions) for authored apps, packages, crates, services, and SDK families; repository/application root `specs/` for cross-module machine contracts such as topology manifests.
- `docs/`: repository/application documentation layout; Canon entrypoints are `docs/product/prd/PRD.md` and `docs/architecture/tech/TECH_ARCHITECTURE.md`.
- `sdks/`: SDK families, family manifests, OpenAPI authorities, derived generator inputs, route manifests, and generated outputs. Generated SDK output is produced by `../sdkwork-sdk-generator/bin/sdkgen.js` (`@sdkwork/sdk-generator`) and `MUST NOT` be hand-edited; fix the generation chain and regenerate instead.
- `external/`, `third_party/`, `vendor/`: optional read-only upstream source dependencies; native build tools may consume them, but agents and SDKWork tooling must never modify them.
- language manifests such as `package.json`, `Cargo.toml`, `pom.xml`, `pyproject.toml`, or `pubspec.yaml`.

## 7. Template

Minimal repository template:

```md
# Repository Guidelines

## SDKWORK Soul

Read `../sdkwork-specs/SOUL.md` before executing repository tasks.

## SDKWORK Standards

This repository follows `../sdkwork-specs/README.md`. Do not copy root standards locally.

## Application Identity

Read `agent.app.config.json` for application identity, registration, SDK/API inventory, release metadata, or app-owned capabilities. Read `etc/` for concrete environment, runtime, Base URL, bind, topology, and deployment values. Do not treat the app manifest as runtime configuration authority.

## Local Dictionary Structure

- `AGENTS.md`: agent execution rules.
- `.sdkwork/`: local plugins and manifests; agent skills do not live here.
- `skills/`: agent skills for this module (repository-wide at the repository/application root); load only for work inside the owning module.
- `specs/`: module-local spec systems for authored packages, crates, services, and SDK families; repository/application root `specs/` for cross-module machine contracts.
- `docs/`: Canon documentation at `docs/product/prd/PRD.md` and `docs/architecture/tech/TECH_ARCHITECTURE.md`.
- `sdks/`: OpenAPI authorities and SDK generation artifacts. Generated output is generator-owned (`../sdkwork-sdk-generator`); never hand-edit it.
- `external/`, `third_party/`, `vendor/`: optional read-only upstream source dependencies; consume through native build tools and never modify their contents.
- `etc/`: deployable-root source configuration; required only for independently deployable applications and process hosts.

## Spec Resolution Order

Read local identity and specs first, then task-specific files from `../sdkwork-specs/`, then implementation files.

## Required Specs By Task Type

Code changes require `../sdkwork-specs/CODE_STYLE_SPEC.md`, `../sdkwork-specs/NAMING_SPEC.md`, and only the language/framework spec for the touched files.

## Build, Test, and Verification

Use this repository's package manifest scripts. Record commands and outputs. Deletion follows `../sdkwork-specs/DESTRUCTIVE_OPERATION_SPEC.md`: enumerate exact paths, never delete by wildcard, glob, or recursive walk, and never use `git rm -r` or `git clean -f*`. The canonical rules arrive as the tool-owned `SDKWORK-DESTRUCTIVE-OPERATION-STANDARD` managed block, so do not restate them here. Defects are fixed forward: never move version-control state — `git reset`, `git checkout -f`, `git switch -f`, `git restore` toward an earlier state, reflex `git revert`, stash discard, ref deletion, `git rebase`, or force push — to make a failure disappear, and restore lost content additively with an explicit enumerated pathspec. Those canonical rules arrive as the tool-owned `SDKWORK-ROLLBACK-RESTRICTION-STANDARD` managed block, so do not restate them here either.

## Task-Specific Standards

Keep task triggers concise. API work loads `API_SPEC.md`; list/search query, list read-model hydration, row assembly, or pagination work loads `LIST_QUERY_SPEC.md` and `PAGINATION_SPEC.md` and must never implement per-row queries or N+1 fan-out (no `for`/`map`/`Promise.all` over rows calling detail/member/count/relation operations; batch-hydrate and return a bounded owner DTO; verify with `sync-agent-list-query-standard.mjs --root . --check` and `check-pagination.mjs`); source config work loads `SOURCE_CONFIG_SPEC.md`. An independent `sdkwork-*-admin` / `sdkwork-*-portal` module is frontend-only (`MODULE_SPEC.md` §4.3): never author Rust backend work there — consume the owning domain backend through generated SDKs and verify with `check-frontend-only-no-rust-backend.mjs`. Client root work loads `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md` plus the matching root architecture standard, and `DESKTOP_APP_ARCHITECTURE_SPEC.md` for any Tauri, Electron, or Capacitor desktop host. Link the authority and validator instead of copying its normative body into `AGENTS.md`.
```

## 8. Compatibility Shim Templates

Recommended `CLAUDE.md` shape:

```md
# Claude Code Entry

This file is a compatibility shim for Claude Code. The authoritative SDKWork agent entrypoint is `AGENTS.md`.

Read in this order:

1. `AGENTS.md`
2. `../sdkwork-specs/SOUL.md`
3. `../sdkwork-specs/AGENTS_SPEC.md`
4. Task-specific files from `../sdkwork-specs/README.md`

Do not duplicate or override SDKWork rules here.
```

Recommended `GEMINI.md` and `CODEX.md` shape follows the same rule: change only the title and tool name, keep `AGENTS.md` as the authority, and keep relative `sdkwork-specs` references accurate from the shim location.

## 9. Verification

Validation should check:

- `AGENTS.md` exists at each repository root and application root.
- Compatibility shim files, including `CLAUDE.md`, `GEMINI.md`, and `CODEX.md`, point to `AGENTS.md` when present.
- Relative `sdkwork-specs` paths resolve.
- Required sections are present.
- Required task-to-spec mappings include language-on-demand behavior.
- `AGENTS.md` states dynamic progressive loading and does not require loading
  every language/framework spec for unrelated tasks.
- `AGENTS.md` references `PNPM_SCRIPT_SPEC.md` and `GITHUB_WORKFLOW_SPEC.md`
  when command or GitHub packaging workflows exist in the repository.
- `AGENTS.md` does not retain "Existing Local Guidance" or legacy preserved
  rule blocks; durable local rules are moved to local specs or linked docs.
- `AGENTS.md` does not duplicate root spec bodies or embed secrets.
- `AGENTS.md` references `CODE_STYLE_SPEC.md` §7 build source integrity rules
  when the repository owns build scripts, dev runners, or cross-repository
  dependency preparation tooling.
- `AGENTS.md` carries the current `SDKWORK-DESTRUCTIVE-OPERATION-STANDARD`
  managed block; verify with
  `node ../sdkwork-specs/tools/sync-agent-destructive-operation-standard.mjs --root . --check`.
- `AGENTS.md` carries the current `SDKWORK-ROLLBACK-RESTRICTION-STANDARD`
  managed block; verify with
  `node ../sdkwork-specs/tools/sync-agent-rollback-restriction-standard.mjs --root . --check`.
- `AGENTS.md` carries the current `SDKWORK-OPEN-LIBS-STANDARD` managed block and routes third-party open platform work through `OPEN_LIBS_SPEC.md`; verify with
  `node ../sdkwork-specs/tools/sync-agent-open-libs-standard.mjs --root . --check` (or workspace `--recursive --check`).
- `AGENTS.md` carries the current `SDKWORK-OEM-DEPLOYMENT-STANDARD` managed block and keeps its
  OEM authorities behind progressive loading; verify with
  `node ../sdkwork-specs/tools/sync-agent-oem-standard.mjs --root . --check`.
- A classified `sdkwork-*-admin` / `sdkwork-*-portal` independent module
  carries the current `SDKWORK-FRONTEND-ONLY-NO-RUST-BACKEND-STANDARD`
  managed block and contains no authored Rust backend surface outside a
  written-reason allowlist entry; verify with
  `node ../sdkwork-specs/tools/sync-agent-frontend-only-no-rust-backend-standard.mjs --root . --check`
  and `node ../sdkwork-specs/tools/check-frontend-only-no-rust-backend.mjs --root .`.
  Non-classified roots (including every non-`sdkwork-` project) must not
  carry the block.
- `AGENTS.md` and repository scripts contain no `git rm -r`, no `git rm` over a
  directory or pattern, no `git clean -f*`, and no wildcard in a mutating
  deletion argument position; audit with
  `node ../sdkwork-specs/tools/check-destructive-operation-patterns.mjs --workspace ..`.
- `AGENTS.md` uses a concise task-specific routing section and does not copy API,
  pagination, SDK integration, source config, or other global normative bodies.
- Deployable roots reference `SOURCE_CONFIG_SPEC.md` and identify `etc/` as the
  concrete environment/runtime configuration authority.
- When `docs/` is active, `AGENTS.md` and root `README.md` link to `docs/README.md`, `docs/product/prd/PRD.md`, and `docs/architecture/tech/TECH_ARCHITECTURE.md`.

Application repositories may call the canonical validators with:

```text
node ../sdkwork-specs/tools/check-agent-workflow-standard.mjs --root .
node ../sdkwork-specs/tools/check-repository-docs-standard.mjs --root .
```
