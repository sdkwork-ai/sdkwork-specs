# Migration Standard

- Version: 1.1
- Scope: API migration, database migration, canonical field/type normalization, SDK migration, config migration, package migration, route migration, compatibility windows, rollback
- Related: `RPC_SPEC.md`, `RPC_SDK_WORKSPACE_SPEC.md`, `RPC_FRAMEWORK_SPEC.md`, `DISCOVERY_SPEC.md`, `SDK_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, `API_SPEC.md`, `PAGINATION_SPEC.md`, `DATABASE_SPEC.md`, `CONFIG_SPEC.md`, `ENVIRONMENT_SPEC.md`, `APPLICATION_SPEC.md`, `COMPONENT_SPEC.md`, `TEST_SPEC.md`, `DOCUMENTATION_SPEC.md`

This standard defines how SDKWork changes existing contracts without breaking consumers unexpectedly.

## 1. Migration Authority

Rules:

- API compatibility follows `API_SPEC.md`.
- RPC compatibility follows `RPC_SPEC.md`.
- RPC resolver migrations from static endpoints to `sdkwork-discovery` MUST record compatibility window, rollback, affected `service_name` values, and client resolver profile changes in the migration plan.
- Discovery storage or auth policy changes MUST follow `DISCOVERY_SPEC.md` and include rollback evidence.
- SDK compatibility follows `SDK_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, and `RPC_SDK_WORKSPACE_SPEC.md` when RPC SDKs are touched.
- Database compatibility follows `DATABASE_SPEC.md`.
- Runtime config compatibility follows `CONFIG_SPEC.md` and `ENVIRONMENT_SPEC.md`.
- Package/component ownership follows `APPLICATION_SPEC.md`, `MODULE_SPEC.md`, and `COMPONENT_SPEC.md`.
- Breaking migrations require `GOVERNANCE_SPEC.md` approval.

## 2. Migration Plan

Required for non-trivial migration:

```yaml
id: MIG-2026-0001
owner: team-or-person
status: proposed | active | blocked | completed | rolled-back
requirement: REQ-2026-0001
type: api | rpc | sdk | database | config | package | route | release | mixed
scope:
  producers:
    - package-or-service
  consumers:
    - app-or-sdk-or-service
compatibility_window:
  starts_at: YYYY-MM-DD
  ends_at: YYYY-MM-DD
strategy: expand-contract | parallel-run | dual-write | adapter | cutover | no-compatibility-approved
rollback:
  supported: true
  steps:
    - concrete rollback step
verification:
  - command or checklist
```

Rules:

- The plan must name producers and consumers.
- Compatibility windows must have dates or release versions.
- No-compatibility migrations require explicit governance approval.
- Migration plans must not rely on hidden local conventions.

## 3. Strategies

| Strategy | Use |
| --- | --- |
| expand-contract | add new field/table/API/SDK surface while old surface remains valid |
| parallel-run | old and new paths run side by side until evidence supports cutover |
| dual-write | writes populate old and new storage/contracts during transition |
| adapter | compatibility wrapper maps old consumers to new implementation |
| cutover | move consumers after readiness checks |
| no-compatibility-approved | explicitly approved break with clear release communication |

Rules:

- Prefer expand-contract for API, SDK, and database changes.
- Contracting old fields, operations, tables, package names, route ids, or config keys happens only after consumers are migrated and evidence exists.
- Dual-write requires idempotency, reconciliation, and rollback behavior.
- Adapters must have removal dates.

## 4. Contract Migration

Rules:

- Deprecated API/RPC operations must be marked by the owning contract and documented for generated SDKs.
- RPC SDK migrations MUST name proto package, service, method, message, field, generated language package versions, affected consumers, compatibility window, and rollback or forward-fix plan.
- SDK aliases or compatibility facades must be marked deprecated and tied to removal criteria.
- Generated SDK output must not be edited by hand to create compatibility.
- Route ids and i18n keys should remain stable across client migrations unless a route migration plan exists.
- Public naming migrations require `NAMING_SPEC.md` and governance review.

### 4.1 HTTP Framework Migration

Rules:

- Repositories migrating from `sdkwork-platform-http-context-service` or other appbase-local HTTP context frameworks to `sdkwork-web-framework` must follow `WEB_FRAMEWORK_SPEC.md` and the framework migration guide at `../sdkwork-web-framework/docs/10-migration-from-appbase.md`.
- During migration, `AppRequestContext` may remain as a type alias for `WebRequestContext`, but new handlers, OpenAPI extensions, and documentation must use `WebRequestContext`.
- Migration plans must name affected route crates, migration-only API servers, gateways, appbase adapters, and verification commands before removing legacy HTTP context crates.

### 4.2 HTTP Response Envelope Migration

Rules:

- L2+ `app-api`, `backend-api`, and SDKWork-owned business `open-api` contracts `MUST` migrate to `SdkWorkApiResponse` success bodies and section 14 input rules per `API_SPEC.md` section 4.5 and section 15.
- Vendor compatibility `open-api` operations that intentionally preserve upstream wire `MUST` declare `x-sdkwork-wire-protocol: external` and `x-sdkwork-external-protocol-id` per section 4.5.2 instead of being forced into `SdkWorkApiResponse`.
- Legacy envelopes `PlusApiResult`, `AppbaseApiResult`, `StoreApiResult`, interim `SdkWorkResponse`, and per-domain `*ApiResult` `MUST` be removed from OpenAPI authorities, handlers, generated SDK types, frontend service parsers, and documentation during migration.
- Wire field `requestId` `MUST` be renamed to `traceId` in success and error responses. New contracts `MUST NOT` declare `requestId`.
- Success envelopes `MUST` add required numeric `code` with value `0` per §15.3. Error responses `MUST` use numeric non-zero `ProblemDetail.code`.
- String wire codes such as `ok`, `validation_error`, or snake_case error names `MUST` be replaced with the numeric registry in §15.3 during migration.
- Bare domain DTO success bodies and top-level `{ items, pageInfo, traceId }` list bodies `MUST` be wrapped into `SdkWorkApiResponse.data`.
- HTTP 2xx responses that encode business failure through `success`, human `message`, or non-success `code` `MUST` be replaced with `ProblemDetail` and the correct HTTP error status.
- Migration steps for each owning repository: update OpenAPI schemas, regenerate SDKs with `--standard-profile sdkwork-v3`, update framework response mapping, update frontend/backend services to generated unwrap behavior and typed `ProblemDetail.code`/`traceId`, and run `node <sdkwork-specs>/tools/check-api-response-envelope.mjs --workspace <workspace-root>`.

### 4.3 Pagination Debt Migration

Pagination migrations follow `PAGINATION_SPEC.md`. For applications that have not shipped to production, pagination migration plans are forbidden: there are no consumers to protect, so the correct action is direct cleanup before release.

Rules:

- Pre-launch applications `MUST NOT` create migration exceptions for pagination query aliases (`pageSize`, `limit`, `page_no`, `pageNo`, `per_page`, `size`), numeric cursor offsets, in-process pagination, client-side `slice` pagination, missing `PageInfo.mode`, or default `listAll*` interactive helpers.
- Already-launched L0/L1 authorities may keep pagination compatibility only when the migration plan names affected consumers, owner, removal date, OpenAPI/SDK regeneration steps, frontend/backend call-site changes, and rollback or forward-fix behavior.
- Pagination compatibility aliases `MUST` fail new-authority and pre-launch quality gates. `page_size` is the only HTTP GET page-size wire name; `pageSize` is allowed only in JSON request/response models and language-level SDK option types.
- A pagination migration is not complete until OpenAPI authorities, handlers, services, repositories or maintained indexes, generated SDKs, frontend services, tests, and documentation all use the canonical contract and `node <sdkwork-specs>/tools/check-pagination.mjs --workspace <workspace-root>` passes without `--allow-known-debt`.

### 4.4 Operation Pattern Debt Migration

Operation pattern migrations follow `API_SPEC.md` section 15.4. For pre-launch applications, compatibility plans for non-standard create, update, delete, search, command, async, or bulk behavior are forbidden; fix the contract and generated SDKs directly before first release.

Rules:

- Pre-launch applications `MUST NOT` preserve create operations that return `200`, delete operations that return JSON success bodies, `batch_*` URL segments, flat SDK aliases, local frontend response parsers, or command responses that encode business failure inside HTTP `200`.
- Already-launched L0/L1 authorities may migrate operation patterns only with a plan naming affected consumers, old and new OpenAPI operations, SDK regeneration sequence, frontend/backend call-site changes, rollout window, and rollback or forward-fix behavior.
- Delete migrations `MUST` remove `{ success: true }`, `{ deleted: true }`, and command-style delete envelopes from OpenAPI, handlers, generated SDKs, frontend services, and docs.
- Create/update/command migrations `MUST` add `Idempotency-Key`, `If-Match`, version, or async operation status semantics where the operation requires retry safety or optimistic concurrency.
- Bulk operation migrations `MUST` replace ad hoc arrays, human summary strings, and `batch_*` aliases with `:bulk<Action>` paths, `bulk<Action>` operationIds, bounded item counts, and typed item-level results.
- An operation pattern migration is not complete until `node <sdkwork-specs>/tools/check-api-operation-patterns.mjs --workspace <workspace-root>` and `node <sdkwork-specs>/tools/check-api-response-envelope.mjs --workspace <workspace-root>` pass for the touched repository.

### 4.5 PostgreSQL-First Database Role Migration

Database engine-role migration follows `DATABASE_SPEC.md` and `DATABASE_FRAMEWORK_SPEC.md`.

Rules:

- Every existing database root `MUST` be classified as `authoritative-server`, `client-local`, or non-compliant mixed/ambiguous storage before files or data move.
- Server-side SQLite is an L0 migration input, not a supported target. Its migration plan `MUST` name the PostgreSQL target version, schema/extension prerequisites, type and collation mappings, identity preservation, constraint validation, data copy/CDC method, dual-write or maintenance window, checksum/count validation, cutover, rollback/forward-fix, backup/restore evidence, and owner.
- Mixed PostgreSQL/SQLite parity roots `MUST` split into a PostgreSQL authoritative server contract and a separately owned SQLite client-local contract. They `MUST NOT` preserve one shared migration tree or require physical schema equality.
- SQLite client-local data that is only a cache/projection `SHOULD` be rebuilt from the server authority instead of copied as authoritative data.
- SQLite local-only or offline-created data `MUST` have a versioned identity/sync mapping, idempotent import, conflict policy, rejection quarantine, reconciliation, and user recovery before PostgreSQL cutover.
- Automated PostgreSQL-to-SQLite or SQLite-to-PostgreSQL SQL transliteration is forbidden as migration evidence. Migration tools may parse structured contracts and generate a reviewed plan, but owners `MUST` validate types, defaults, constraints, collations, timestamps, decimals, JSON, generated values, indexes, transaction behavior, and query plans explicitly.
- Existing manifest schema version 1, `engines: ["postgres", "sqlite"]`, SQLite-only server roots, server SQLite commands, or SQLite server test gates require a dated migration record with owner and removal milestone. New/pre-launch modules `MUST` adopt manifest schema version 2 directly without a compatibility exception.
- A server / container / cloud / worker / gateway / application-standalone-gateway module `MUST NOT` introduce, re-enable, or retain a SQLite feature, driver, schema installer, migration tree, configuration example, or acceptance test once its PostgreSQL cutover has landed. Removal is part of the cutover, not a follow-up: a leftover SQLite code path is L0 technical debt that re-advertises an unsupported profile. SQLite support may be re-added only as a declared `client-local` module in a client repository (PC, tablet, mobile), never inside a server module.
- Release cutover `MUST` block when PostgreSQL migration/repository/concurrency/plan/recovery evidence is missing, when an authoritative writer still targets SQLite, or when a client can bypass the server with locally asserted tenant/permission/entitlement values.
- Rollback `MUST` preserve the authoritative write boundary. Once PostgreSQL accepts authoritative writes, rollback may restore a compatible application version, replay/reconcile captured writes, or restore/cut over PostgreSQL; it `MUST NOT` silently return authority to a stale SQLite file.

## 5. Data Migration

Rules:

- Database migrations must be forward-safe for the supported deployment profile
  and runtime target.
- Database migrations `MUST` follow `DATABASE_SPEC.md` section 13.1.6 (large payload/snapshot
  separation), section 22.1 (online production schema-change gates), and section 33.6
  (backup/PITR/restore and rehearsal evidence). Backfill/rehearsal evidence includes production-like
  counts/checksums/invariants/orphans, bounded resumable chunks, lock/timeout/rewrite/WAL impact,
  and post-migration drift/readiness/reconciliation.
- Database migrations and data repairs `MUST` follow `DATABASE_SPEC.md` section 19.2 for parameter binding, closed identifier allow-lists, hardened `SECURITY DEFINER` objects, and durable logged execution; untrusted values or identifiers are never interpolated into migration SQL.
- Backfills must be idempotent and resumable.
- Tenant isolation, indexing, query shape, and audit requirements must be tested when data moves.
- Destructive data migrations require explicit owner approval, consumer/dependency evidence, a verified pre-change backup/restore point, and rollback or forward-fix plan; unreviewed ad hoc data correction inside a schema migration is forbidden.

### 5.1 Field And Type Normalization Migration

Existing schema variants inventoried under `DATABASE_SPEC.md` section 8.4 (TEXT/VARCHAR/UUID internal ids or tenant/organization scope, TEXT/naive `TIMESTAMP`/epoch instants, integer/text booleans, mixed enum representations, floating-point money/rates, unbounded `JSON`, ambiguous text numerics, or mismatched FK/reference types) are L0 migration debt. They `MUST` converge on the canonical physical type by design, not accumulate per-module aliases.

Rules:

- Normalization `MUST` start with a schema-contract/registry inventory naming every affected table/column, current and target physical/logical type, semantic mapping, owner, compatibility window, and removal milestone (`DB171`, `DB181`).
- A physical type change `MUST` use the staged expand/add-column (or side-table), bounded resumable backfill, dual-write/compatibility-read, validated read cutover, and contract sequence of `DATABASE_SPEC.md` sections 13.1.6 and 22. Because PostgreSQL type rewriting locks and rewrites tables, in-place type casts on large/hot tables are forbidden; a new canonical column plus dual-write/backfill is the default.
- Backfill `MUST` convert values deterministically with declared timezone/scale/rounding/enum mapping, quarantine unparseable or ambiguous rows rather than defaulting them, verify counts/checksums/orphans, and run `ANALYZE` on affected tables before cutover.
- The compatibility window `MUST` keep old and new readers/writers/SDKs/CDC/search/export consumers working; query paths `MUST NOT` keep permanent implicit-cast shims or column-side casts to bridge old/new types. Cutover `MUST` require evidence that no writer, reader, index, constraint, or generated mapping still depends on the legacy physical type.
- Foreign-key/reference type normalization `MUST` migrate parent and child columns in lock-step: validate type equality, backfill both sides, recreate matching composite/leading indexes, validate the new constraint, and only then drop the old columns/indexes in a reviewed forward migration.
- Enum/status normalization `MUST` map each legacy code/value explicitly to the canonical representation, document retired/unknown-value handling, and keep API/SDK serialization compatible during the window. Boolean normalization `MUST` map only unambiguous stored values; tri-state or unknown flags require a declared state column before backfilling.
- Money/rate normalization `MUST` preserve exact value semantics (minor-unit exponent, precision/scale, rounding boundary) with before/after checksum and sampled reconciliation; never convert through binary floating point.
- Post-migration verification `MUST` run `db:validate` field/type consistency and query/index contract lint, `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` on affected P0/P1 paths, drift check, and readiness checks. A type normalization release `MUST` block when legacy variants still appear in new DDL or when cast-dependent queries remain on hot paths.
- New tables/columns and new consumers `MUST NOT` introduce additional type variants (`DATABASE_SPEC.md` section 8.4); a legacy variant that blocks join/index use must be normalized before a new module joins it.

## 6. Config And Release Migration

Rules:

- Config migrations must keep lifecycle environment, deployment profile, build
  mode, and runtime target separated.
- Old env/config keys must have compatibility aliases only when documented with removal dates.
- Release plans must describe when old and new contracts are accepted.
- Rollback must explain whether config, SDK, database, and artifacts roll back together or separately.
- Application command migration adds `dev:standalone` and `dev:cloud` before
  changing bare `dev` to delegate to standalone. The cloud entrypoint is not
  accepted until `cloud.development` uses explicit deployed URLs and local API,
  gateway, and database autostart is disabled.
- Release/deploy command migration adds phase-first profile variants before
  retiring profile-first or ambiguous aggregates. Side-effecting legacy
  commands remain blocked from production once the canonical publish/apply/
  rollback variants are available.
- Consumer migration records must inventory package targets, workflow inputs,
  deploy profiles, environment approvals, immutable artifact selection, and
  per-profile rollback before validator enforcement changes from audit to
  required.
- Topology profile migration removes application-owned cloud gateway identity,
  process, config, and packaging metadata. V4 and earlier cloud-ingress fields
  are read-only compatibility inputs; new v5 application topology emits only
  surface-oriented remote URLs. Protocol-specific edge ingress requires an ADR.
- Client manifest/workflow migration treats an existing package
  `deploymentProfile` as fixed. A client becomes runtime-configurable only
  after it declares both supported profiles, target platform, client
  architecture, isolated credential/data namespaces, and dual-topology tests.
- Deploy manifest migration removes development targets, converts retired
  profile ids to two segments, upgrades v1 to v2 typed dimensions, replaces
  production `source-tree` with immutable packages unless excepted, and
  removes apply/rollback reliance on `defaultProfile`.

### 6.1 Unified Workspace Database Configuration Migration

Migration from application- or module-prefixed database keys to the workspace
database authority follows `ENVIRONMENT_SPEC.md` section 7.1 and
`NAMING_SPEC.md` section 0.1.

Rules:

- The migration inventory `MUST` cover checked-in examples, ignored developer
  overrides, topology profiles, CI/test fixtures, installers, runtime parsers,
  service units, containers, deployment secret mappings, operator docs, and
  generated config inputs. A source scan limited to `.env` files is incomplete.
- Producers and consumers move atomically from
  `SDKWORK_<APPLICATION_CODE>_DATABASE_*` or module-prefixed equivalents to
  `SDKWORK_DATABASE_*`. Runtime dual-read aliases are forbidden because they
  allow two conflicting database identities to reach one process.
- Migration tooling `MAY` read retired keys only in an explicit dry-run or
  `--write` migration command. It `MUST` preserve secret values, redact them
  from output, detect duplicate canonical keys, and stop on conflicting values
  instead of choosing one.
- Database and schema values normalize by lifecycle environment to
  `sdkwork_ai_dev`, `sdkwork_ai_test[_<run_id>]`, `sdkwork_ai_staging`, or
  `sdkwork_ai_prod`. A migration `MUST NOT` map staging to production or embed
  an application code, module id, package name, or service name in the target.
- Application startup, installers, and tests switch to strict rejection only
  after their owned config, code, fixtures, and deployment mappings have been
  migrated in the same review unit. An actionable retired-key error replaces
  silent fallback.
- Database/schema unification does not transfer table ownership. Every module
  retains its table registry, forward migrations, migration history identity,
  seeds, and drift evidence inside the shared schema.
- Rollback restores a compatible application/config artifact while keeping one
  database identity. It `MUST NOT` reactivate an application-specific database
  or schema after writes have reached the shared authority.

### 6.2 Repository Generated-State Migration

Migration from repository/application `.runtime/` follows `RUNTIME_DIRECTORY_SPEC.md` section 5
and `SDKWORK_WORKSPACE_SPEC.md` section 1.1.

Rules:

- Inventory every `.runtime/` producer before deleting state. Classify each child as process
  coordination, native build/cache output, test scratch, generated config, release input, log,
  secret material, durable user data, or an invalid mixed owner.
- Process registries move to the private OS user/runner runtime root keyed by the canonical
  repository real-path hash. A consumer may reconstruct process ownership from declared topology
  when old state is absent; it `MUST NOT` continue writing the retired repository path.
- Build and dependency caches move directly to the owning tool-native directory. Isolation needed
  for executable locking or concurrent builds remains inside that tool's namespace and requires a
  test that proves the reason for isolation.
- Tests, generated one-process config, and fallback development assets move to unique OS/CI
  temporary directories and clean up through structured teardown.
- Decoded signing material moves to a protected runner/OS temporary directory before any
  repository `.runtime/` deletion. Residual secret scans and failure-path cleanup tests are blocking.
- Pre-launch repositories perform an atomic cutover with no compatibility write or permanent alias.
  A bounded read-only compatibility reader is allowed only for a released consumer with an approved
  migration record, removal date, and validator warning.
- After producers are migrated and owning processes stopped, remove physical `.runtime/` directories
  but retain root/nested `.gitignore` protection. Enable `check-workspace-layout.mjs` in the same
  review unit so recreation fails immediately without risking accidental commits.

### 6.3 Certificate Inventory Migration

The certificate layout migration from `/etc/sdkwork/certs/letsencrypt/<name>/`
to `/etc/sdkwork/certs/<coverage-key>/` follows `CERTIFICATE_SPEC.md`
section 10.

- **Owner:** platform edge maintainers.
- **Window:** two consecutive releases starting with the release that ships
  `CERTIFICATE_SPEC.md`.
- **Producers:** webserver TOML, rendered sidecars, deploy manifests
  (`expose.tls`), and certificate tooling.
- **Consumers:** `sdkwork-webserver`, container mounts, and operator runbooks.
- **Old path:** read-only compatibility reader with a validator warning; the
  retired `/opt/certs/letsencrypt/live/` root is an error from day one.
- **Cutover:** create the canonical generation, switch references, reload,
  verify with `sdkwork-webserver tls status`, then remove the legacy directory
  with explicitly enumerated paths.
- **Rollback:** restore the previous configuration revision and repoint
  `current`; a removed legacy directory is not restored.
- **After the window:** `check-certificate-standard.mjs --strict` errors on the
  legacy segment.

## 7. Acceptance Checklist

- [ ] Producers, consumers, strategy, compatibility window, and owner are named.
- [ ] Related specs and contracts are cited.
- [ ] Deprecated surfaces have removal criteria.
- [ ] Tests cover old path, new path, and cutover when applicable.
- [ ] Rollback or forward-fix plan is explicit.
- [ ] Database engine roles are explicit; authoritative server data ends on PostgreSQL and SQLite remains client-local only.
- [ ] Database migration plan includes online production gates, rehearsal evidence, verified backup/restore point for destructive changes, HA/DR/PITR readiness, and post-cutover drift/readiness/reconciliation evidence.
- [ ] Mixed or SQLite server roots have a dated PostgreSQL cutover plan, and rollback cannot return authority to stale SQLite state.
- [ ] Release notes and documentation explain user/operator impact.
- [ ] Repository-generated-state migrations remove all `.runtime/` producers, physical directories, and stale documentation while retaining defensive ignore rules.

## 8. Identity And Naming Terminology Migration

Public naming migrations for application identity and commerce capabilities follow `NAMING_SPEC.md` §0.

| Retired | Canonical replacement | Notes |
| --- | --- | --- |
| `<product>` placeholder | `<application-code>` (kebab-case) or `<application_code>` (Dart) | L2 application code from `RUNTIME_DIRECTORY_SPEC.md` |
| bare `<app>` path placeholder | `<application-code>` | `app` remains valid for `app-api`, `app.key`, app/user surface |
| `product-specific`, `product-local`, `product-owned` | `application-specific`, `application-local`, `application-owned` | customization of one application line |
| `product-prefix` / `product-prefixed` (pnpm) | `application-code-prefix` / `application-code-prefixed` | forbids `drive:dev`, not merchandise |
| `sdkwork-commerce (deleted)` monolith repository (T0 composition shell) | T1 capability repositories (`sdkwork-shop`, `sdkwork-order`, `sdkwork-payment`, `sdkwork-merchandise`, …) | migration-only; do not add route crates, `*-api-server` expansion, or `sdkwork-commerce (deleted)-pc` packages in the monolith |
| commerce capability `product` | `merchandise` | sibling of `catalog` and `shop`; see `DOMAIN_SPEC.md` §3.1 |
| `sdkwork-commerce (deleted)-product-service` | `sdkwork-merchandise-service` | domain service |
| `sdkwork-*-pc-product`, `sdkwork-*-h5-product` | `sdkwork-*-pc-merchandise`, etc. | client packages |
| `@sdkwork/react-backend-product` | `@sdkwork/react-backend-merchandise` | backend UI |
| `sdkwork-<application-code>-product` crate suffix | forbidden generic suffix | not a merchandise capability rename |
| `Product apps` / `product apps` | `consuming applications` or `application roots` | L1 product name |
| `product prefix` (pnpm) | `application-code prefix` | commerce merchandise |
| `product approval` | `governance approval` | L1 product name |
| `product adapter` | `application-line adapter` | not merchandise capability |
| `product same-origin` | `application same-origin` | runtime mount default |
| consumer `specs/dependency-api-surfaces.json` | resolver-generated `generated/composition.resolved.json` | transitional; new consumers must not add hand-maintained consumer copies |
| `product copy` (i18n/config) | `L1 brand/store copy` or `message-catalog content` | not merchandise |
| `product OpenAPI` | `application-owned OpenAPI` | authority ownership |
| `shared foundation gateway` (without plane) | `platform connectivity-plane gateway` | domain `platform` |
| `sdkwork-<application-code>-gateway` | `sdkwork-api-<application-code>-standalone-gateway` | application gateway crate; see `APPLICATION_GATEWAY_SPEC.md` and `NAMING_SPEC.md` section 4.3.1 |
| `sdkwork-<application-code>-gateway-assembly` | `sdkwork-api-<application-code>-assembly` | host-neutral application API composition |
| `sdkwork-<application-code>-standalone-gateway` | `sdkwork-api-<application-code>-standalone-gateway` | standalone application HTTP host |
| `sdkwork-<application-code>-cloud-gateway` | platform-hosted assembly or responsibility-specific edge ingress | generic application HTTP cloud gateway is retired |
| `gateway:assembly:*` | `api:assembly:*` | API composition is not gateway-owned |
| `external-via-platform-gateway` | `external-via-platform-surface` | clients resolve a surface URL, not a gateway implementation |
| `requiresPlatformGatewayProcess` | `requiresPlatformApiSurface` | composition output must not request a local platform gateway process |
| `integration.foundationApiGateway` | topology `platform.api-gateway` plus `sdkDependencies` and `dependencyApiSurfaces` | decompose URL provenance, SDK ownership, and runtime availability; do not introduce another gateway identity field |
| `sdkwork-api-cloud-gateway-api-server` listener crate | `sdkwork-api-cloud-gateway` | retired platform listener folds into the canonical platform gateway crate |
| bare `gateway` in crate/script names | `api-standalone-gateway`, platform `api-cloud-gateway`, or responsibility-specific edge ingress | name the owner and responsibility |
| bare `catalog` (i18n normative) | `message catalog` / `i18n catalog fragment` | commerce `catalog` capability |
| `identity` domain packages | `iam` | identity projection headers |
| `nativeSessionId` / `native_session_id` / native Session activity | `providerSessionId` / `provider_session_id` / provider Session activity | pre-launch breaking rename across kernel SPI, Agents persistence/API/SDK, and application consumers; no compatibility alias |
| `PRODUCT_OR_PLATFORM` env formula | `PLATFORM_OR_APPLICATION_CODE` or `SDKWORK_<APPLICATION_CODE>_` | — |

Rules:

- New standards and packages must use canonical terms only.
- Compatibility aliases may exist during the compatibility window but must record removal dates and fail verification after cutover.
- Verification uses `tools/check-identity-naming.mjs`, `tools/check-provider-session-identity.mjs`, plus existing Rust crate naming scans in `TEST_SPEC.md`.

## 9. Package Directory Migration

Domain, multi-surface, and single-surface application repositories `MUST` migrate repository-root package families into `apps/` application roots.

Repository kind during migration:

| Phase | `repository-kind` | Checker mode | Expected outcome |
| --- | --- | --- | --- |
| Legacy debt present | `legacy-application` | `migration` | warnings only |
| Canonical application layout | `application` | `enforce` | pass |
| Workspace audit / planning | any | `audit` | report only |

Run:

```bash
node ../sdkwork-specs/tools/check-workspace-packages-layout.mjs --workspace .. --mode audit
node ../sdkwork-specs/tools/check-workspace-packages-layout.mjs --root . --mode migration
node ../sdkwork-specs/tools/check-workspace-packages-layout.mjs --root . --mode enforce
```

| Retired repository-root path | Canonical replacement | Notes |
| --- | --- | --- |
| `packages/` at git repository root in an application repository | `apps/sdkwork-<application-code>-<client-arch>/packages/` or `apps/sdkwork-<application-code>-common/packages/` | applies to single-surface and multi-surface repositories |
| `packages/common/<domain>/sdkwork-<capability>` | `apps/sdkwork-<application-code>-common/packages/sdkwork-<capability>` | cross-architecture contracts, runtime, service, bootstrap, SDK ports |
| `packages/common/rpc/sdkwork-rpc-contracts` | `apps/sdkwork-<application-code>-common/packages/sdkwork-rpc-contracts` | shared RPC proto only |
| `packages/pc-react/<domain>/sdkwork-<capability>-pc-react` | `apps/sdkwork-<application-code>-pc/packages/sdkwork-<capability>-pc-react` or `apps/sdkwork-<domain>-pc/packages/...` in a domain repository | PC React UI modules |
| `packages/mobile-react/<domain>/...` | `apps/sdkwork-<application-code>-h5/packages/...` | H5/mobile React modules |
| `packages/mobile-flutter/<domain>/...` | `apps/sdkwork-<application-code>-flutter-mobile/packages/...` | Flutter modules |
| `packages/mini-program/<domain>/...` | `apps/sdkwork-<application-code>-mini-program/packages/...` | mini program modules |
| `packages/android-native/<domain>/...` | `apps/sdkwork-<application-code>-android-mobile/packages/...` | Android native modules |
| `packages/ios-native/<domain>/...` | `apps/sdkwork-<application-code>-ios-mobile/packages/...` | iOS native modules |
| `packages/harmony-native/<domain>/...` | `apps/sdkwork-<application-code>-harmony-mobile/packages/...` | Harmony native modules |

Rules:

- Migration plans `MUST` name producer paths, consumer workspace links, proto materialization targets, and verification commands.
- After cutover, `application` repositories `MUST` declare `repository-kind: application` and `MUST NOT` keep repository-root `packages/`.
- During migration, legacy application repositories `SHOULD` declare `repository-kind: legacy-application` until architecture-qualified `apps/sdkwork-<application-code>-*/packages/` cutover completes.
- Dedicated shared package-family repositories `MAY` keep repository-root `packages/` only when the root README declares `repository-kind: shared-package-family`.
- Foundation dependency repositories `MAY` keep repository-root `packages/` when the root README declares `repository-kind: foundation-dependency` or states the repository is not an independent SDKWork application root.
- Repath scripts and compatibility aliases may exist only during the documented compatibility window.
- New standards, templates, and authored documentation `MUST` cite canonical `apps/sdkwork-<application-code>-*/packages/` paths only.
- Verification `SHOULD` include `node ../sdkwork-specs/tools/check-workspace-packages-layout.mjs --root .`.
