# SDKWork Database Contract Standard

- Version: 3.7
- Scope: PostgreSQL-first authoritative server persistence, SQLite client-local persistence, relational database contracts, schema registry inputs, table naming, canonical field definitions and cross-schema type consistency, logical/physical data types, large payload/snapshot separation for high-volume list and statistics tables, tenant and subject isolation, multi-tenant organization data ownership and CRUD scope, sellable/product/goods ownership, tenant-shared assets, encryption/key protection, query construction and routine security, durable storage and change durability, data-integrity checks, sargable query and index access-path optimization, statistics/index maintenance and write-amplification control, query-plan budgets and regression evidence, graded 500 ms slow-query logging/database performance monitoring and log output contract, capacity/partitioning/retention/offboarding, reconciliation, HA/replication/failover, backup/PITR/restore, indexes, transactions, schema evolution, online production DDL, repository access, lifecycle orchestration, high availability, operational observability, and database readiness for commercially deliverable SDKWork-owned systems
- Related: `API_SPEC.md`, `PAGINATION_SPEC.md`, `SUBJECT_ID_SPEC.md`, `DATABASE_FRAMEWORK_SPEC.md`, `DATABASE_SPEC_PROCESS_SHARED_POOL.md`, `SCHEMA_REGISTRY_SPEC.md`, `PAYMENT_SCOPE_SPEC.md`, `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`, `MIGRATION_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `WEB_BACKEND_SPEC.md`, `RUST_CODE_SPEC.md`, `TEST_SPEC.md`
- Canonical location: `DATABASE_SPEC.md` in the `sdkwork-specs` standards root

This standard defines the database contract for SDKWork. It is independent of Java, Rust, TypeScript, Python, Go, PHP, C#, ORM choice, and migration tool, but it is intentionally not database-product neutral at the physical implementation boundary:

- PostgreSQL is the mandatory authoritative relational implementation for SDKWork services, server processes, containers, cloud workloads, shared business state, and system-of-record data.
- SQLite is the embedded client-local implementation for desktop, tablet, mobile, or other native client data that is device-scoped and non-authoritative outside its declared local boundary.

Portability means that logical identity, ownership, tenant isolation, API/SDK serialization, lineage, and lifecycle semantics remain explicit. It does not mean reducing PostgreSQL schema, transaction, indexing, integrity, observability, or migration design to the SQLite feature set.

This repository owns global standards only. Repository-specific table inventories, ORM scan results, migration evidence, and rename plans belong in the consuming repository `specs/`, migration plans, or generated audit evidence. They `MUST NOT` be embedded in this global standard.

## 1. Normative Language

The words `MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` are used with RFC-style meaning.

| Term | Meaning |
| --- | --- |
| `MUST` | Required. A contract that violates this rule is not SDKWork-standard. |
| `MUST NOT` | Forbidden. Do not bypass this with local convention. |
| `SHOULD` | Strong recommendation. Deviation requires a documented reason, risk, and exit path. |
| `SHOULD NOT` | Strong negative recommendation. Deviation requires documented justification. |
| `MAY` | Optional capability decided by product, compliance, or deployment needs. |

Standard levels:

| Level | Name | Minimum bar |
| --- | --- | --- |
| L0 | Legacy Compatible | Existing shipped systems with an owner, mapping, risk register, compatibility window, and migration or retirement plan. |
| L1 | Portable Core | Standard names, identity, audit fields, logical types, required constraints, and basic indexes. |
| L2 | Service Ready | Tenant/subject isolation, idempotency, API/SDK serialization, bounded pagination, schema evolution, and contract tests. |
| L3 | Enterprise Grade | Least privilege, privacy classification, audit and ledger evidence, retention, disaster recovery, drift controls, and formal release gates. |

New business tables `MUST` target L1 or higher. Tenant, IAM, permission, account, payment, billing, entitlement, file, message, AI execution, and cross-service write tables `MUST` target L2 or higher. Money, credentials, privacy-sensitive data, legal hold, and critical audit records `SHOULD` target L3. L1+ authoritative server tables `MUST` run on PostgreSQL.

## 2. Scope

This standard applies to:

- relational tables, schema registry fragments, DDL, migrations, seeds, drift reports, and database review evidence;
- SQL-backed services in Rust, Java/Kotlin, TypeScript/Node.js, Python, Go, PHP, C#, Ruby, and other SDKWork-owned runtimes;
- generated DTOs, OpenAPI schemas, SDK serialization, and repository contracts derived from database fields;
- database-backed read models, projections, indexes, search mirrors, data warehouse exports, and CDC/event materialization;
- database lifecycle bootstrap, migration, seed, health, readiness, and drift orchestration.

This standard does not require one ORM, one language, one schema migration tool, or database foreign keys on every table. It does require PostgreSQL for authoritative server persistence, SQLite only for declared client-local persistence, and a logical contract that the selected tools can validate.

## 3. Core Principles

1. PostgreSQL first: authoritative server behavior is designed, implemented, tested, tuned, migrated, and recovered on PostgreSQL before optional client-local work is considered complete.
2. Storage role before engine: every database contract declares whether it is `authoritative-server` or `client-local`; a connection string does not decide data authority.
3. Data contract first: field names, logical types, constraints, and semantics are more stable than ORM annotations or language class names.
4. Explicit ownership: every core table has a business domain, bounded context, system of record, and write owner.
5. Explicit subject scope: tenant, organization, user, owner, and data-scope predicates must be stored and indexed when they affect access control.
6. API/SDK-safe serialization: `int64`, decimal, timestamps, enum values, and JSON must have a cross-language representation.
7. Bounded query cost: list/search contracts define filters, sort, pagination, and indexes before implementation.
8. Evolution by expand and contract: breaking database changes require compatibility, backfill, validation, cutover, and cleanup.
9. Native capability without accidental coupling: PostgreSQL-native constraints, indexes, locking, JSONB, RLS, and operational features are allowed when they improve correctness or operability and are declared in the contract.
10. Tool-checkable rules: schema linters, repository tests, OpenAPI generation, SDK generation, CI, and drift checks should validate the standard.
11. Legacy is migration-only: L0 compatibility is not an alternate standard for new or pre-launch applications.
12. One workspace, one schema: every deployed SDKWork application has exactly one active authoritative schema, and compatibility is delivered by migrations rather than request-time schema branching.
13. Hot rows stay narrow: large request/response bodies, snapshots, metadata, and other wide values live in scoped detail tables; list and statistics queries read typed scalar columns and bounded page rows, never detoasting or parsing payloads.

### 3.1 Storage Authority And Engine Policy

| Database role | Required engine | Allowed responsibility | Forbidden responsibility |
| --- | --- | --- | --- |
| `authoritative-server` | PostgreSQL | Service and platform systems of record, shared tenant/business state, server-side transactions, ledgers, audit, jobs, integration state | SQLite fallback, SQLite-only release evidence, or lowest-common-denominator design |
| `client-local` | SQLite | Device/profile/account-scoped cache, offline projection, draft, local preference, local search index, resumable client queue, or explicitly local-only user data | Server authorization authority, shared multi-user truth, cross-device uniqueness authority, billing/ledger truth, tenant entitlement truth, or a substitute for the server system of record |
| `server-test` | PostgreSQL | Authoritative schema, repository, migration, concurrency, query-plan, backup, and recovery verification | Claiming server compatibility from SQLite tests |
| `client-local-test` | SQLite | Client schema migration, corruption recovery, profile isolation, purge, offline/sync, and concurrency verification | Replacing PostgreSQL integration coverage |

Rules:

- Every relational database manifest and schema contract `MUST` declare one database role.
- Every service, gateway, RPC host, worker, scheduled job, server CLI, server process started by a desktop host, standalone server/container, and cloud workload that owns relational state `MUST` use PostgreSQL for `authoritative-server` persistence.
- Server startup `MUST` fail closed when PostgreSQL configuration is absent or invalid. It `MUST NOT` silently or automatically fall back to SQLite.
- A server runtime `MUST` also reject an *explicitly supplied* SQLite configuration — a `sqlite:` URL, `SDKWORK_DATABASE_ENGINE=sqlite`, a runtime TOML `engine = "sqlite"`, or any equivalent alias — as a configuration error, not translate it into a file-backed database. Server crates `MUST NOT` expose a `sqlite` Cargo feature, a SQLite schema installer, or a test that asserts a server router accepts a SQLite config. "It is only used in tests" does not exempt the code path: such a test advertises a profile no deployment supports and hides the cutover that was supposed to remove it.
- A PostgreSQL-compatible managed service `MAY` be used only when an accepted ADR records the provider, supported PostgreSQL version and extensions, transaction and locking compatibility, collation behavior, backup/restore behavior, observability gaps, failover semantics, and conformance evidence. Marketing compatibility alone is not sufficient.
- SQLite `MUST` be embedded in a client/native persistence adapter and scoped to one installation plus the declared profile, environment, origin, and account boundary. It `MUST NOT` be exposed as a shared network database or used from a network filesystem.
- Client-local rows copied from a server remain projections of the PostgreSQL authority. A client-local table may be authoritative only for data whose business scope is explicitly device-local and never claims cross-device, cross-user, tenant, billing, entitlement, audit, or shared service authority.
- Offline mutation requires an explicit sync contract defining local identity, server identity mapping, idempotency key, ordering, tombstones, conflict detection, conflict resolution, retry, rejection handling, and user-visible recovery. A generic `updated_at` last-write-wins rule is not sufficient for money, permissions, ledgers, inventories, quotas, or collaborative edits.
- Server APIs `MUST` re-authenticate, re-authorize, revalidate, and reapply invariants for every client-local mutation. Local tenant, role, permission, price, quota, or entitlement values are untrusted inputs.
- PostgreSQL and SQLite physical schemas `MUST NOT` be treated as interchangeable mirrors. When both roles exist, each owns a separate contract and migration history, with an explicit projection/sync mapping where data crosses the boundary.

### 3.2 Implementation Priority And Completion Order

For any feature with persistent server data, the required completion order is:

1. Define the logical data ownership, invariants, PostgreSQL physical schema, transaction boundary, query contracts, indexes, migration, retention, backup/recovery, and observability.
2. Pass PostgreSQL contract, migration, repository, concurrency, isolation, query-plan, and recovery gates.
3. Add SQLite client-local storage only when the client has a concrete local-data or offline requirement.
4. Validate the client-local schema, security, lifecycle, and sync mapping independently.

Rules:

- A server feature `MUST NOT` be declared complete from SQLite unit or integration tests.
- Optional SQLite support `MUST NOT` delay, weaken, or remove a PostgreSQL constraint, index, transaction rule, data type, RLS policy, JSONB query, generated column, partitioning decision, or operational control required by the authoritative design.
- New server SQL `MUST` be authored and reviewed as PostgreSQL SQL. SQLite DDL or migrations `MUST NOT` be produced through regex replacement, type-name substitution, or other blind transliteration of PostgreSQL SQL.
- Cross-engine repository abstractions `MAY` share logical interfaces, but engine-specific implementations `MUST` remain explicit. An abstraction that hides locking, isolation, constraint, query-plan, or error-code differences is non-compliant.

### 3.3 Single Workspace Schema Invariant

An SDKWork deployment has one authoritative PostgreSQL database for its workspace and exactly one
active business schema inside that database. For authoritative server modules, the configured
database name and schema name `MUST` be identical (`SDKWORK_DATABASE_NAME ==
SDKWORK_DATABASE_SCHEMA`), such as `sdkwork_ai_prod` for production or `sdkwork_ai_test` for test.

Rules:

- All application-owned tables, indexes, views, sequences, functions, procedures, types, and
  extensions `MUST` belong to that one current schema. A second business schema, legacy schema,
  mirrored schema, or parallel "schema generation" is forbidden.
- SQL `MUST` address the current schema through the controlled connection `search_path` or an
  explicit reference to that same schema. `public` is reserved for framework/database fallback
  objects and `MUST NOT` become an alternate application schema. Production lifecycle execution
  keeps `SDKWORK_DATABASE_SCHEMA_FALLBACK_PUBLIC=false`.
- Cross-application data access `MUST` use the owning application's HTTP, SDK, RPC, or event
  contract. Joining another application's database or schema directly is forbidden; tables owned
  by multiple bundled modules in the same workspace still share the single workspace schema.
- Runtime repositories, services, handlers, and workers `MUST NOT` probe
  `pg_attribute`, `information_schema`, `to_regclass`, migration-version tables, or equivalent
  metadata to select between old and new schema shapes. Request-time compatibility branches such
  as "schema generation pending/enabled/program" are forbidden.
- Schema compatibility `MUST` be delivered by the ordered forward migration chain. A release that
  adds SQL referencing a new column, table, constraint, or index `MUST` include the reviewed
  forward migration in the same change; the baseline `MUST` express the same end state for fresh
  installs; and the manifest, schema contract, and table registry `MUST` be updated together.
- A missing or stale current-schema object is a deployment/migration defect. Startup and readiness
  `MUST` fail closed before serving business traffic. It `MUST NOT` be silently degraded or
  surfaced as a per-request `500`/`503`.
- Repository and migration tests `MUST` build their schema from the committed baseline and
  migrations. Manually adding and dropping columns in tests to emulate another schema generation
  is forbidden; such a patch hides the missing migration that production needs.
- Only the lifecycle migrator and explicitly authorized migration tests may perform DDL. Business
  request paths `MUST NOT` create, alter, adapt, or feature-detect schema objects.

## 4. Portable Data Contract

A database table contract `MUST` describe the table independently of any one ORM or database dialect.

| Contract element | Requirement |
| --- | --- |
| `table_name` | Standard physical table name, business domain, and owner. |
| `table_profile` | Primary table profile from section 5. |
| `columns` | Column names, logical types, nullability, defaults, constraints, and serialization. |
| `constraints` | Primary key, unique keys, check constraints, foreign keys, or application-level integrity rules. |
| `indexes` | Query purpose, ordered columns, uniqueness, partial predicates, and lifecycle ownership. |
| `ownership` | Tenant, organization, user, owner, shared-platform, or public-data scope. |
| `security` | Sensitivity, encryption, masking, retention, export, and access rules. |
| `evolution` | Contract version, compatibility window, migration state, rollback or forward-fix plan. |
| `lineage` | Upstream source, downstream consumers, CDC/topic/search/cache/export flows. |
| `quality` | Completeness, uniqueness, validity, consistency, freshness, and drift checks. |

Rules:

- `apis/`, OpenAPI, SDK DTOs, ORM entities, generated repositories, and migrations `SHOULD` be generated from or validated against the contract.
- A core business table `SHOULD` have a single write owner. Multi-writer tables require a command gateway, transactional boundary, or documented concurrency control.
- Shared tables `MUST` declare a system of record and downstream notification mechanism.
- Read models, search indexes, cache tables, and warehouse tables `MUST` declare source tables and rebuild strategy.
- Services `MUST NOT` write another service's owned table only because they can connect to the database.

## 5. Table Profiles

Each authored table `MUST` choose one primary profile and may add secondary profiles.

| Profile | Applies to | Required semantics |
| --- | --- | --- |
| `core_entity` | Stable business object | `id`, `uuid`, audit fields, lifecycle state, version. |
| `tenant_entity` | Tenant-scoped object | `tenant_id`, tenant-leading indexes, audit fields. |
| `user_entity` | User-owned object | `tenant_id`, `user_id`, subject-scope indexes. |
| `owner_entity` | Object owned by variable subject type | `owner_type`, `owner_id`, owner indexes. |
| `relation_entity` | Many-to-many or assignment table | source/target ids, uniqueness, optional audit fields. |
| `tree_entity` | Hierarchy | `parent_id`, path or closure strategy, depth/cycle constraints. |
| `ledger_event` | Financial or immutable ledger fact | append-only semantics, amount/currency, reversal/adjustment model. |
| `audit_event` | Audit or compliance record | actor, action, target, timestamp, trace id, retention. |
| `outbox_event` | Reliable event publication | idempotency, event version, payload hash, dispatch state. |
| `read_model` | Projection or list view | source lineage, rebuild strategy, freshness, query contract. |
| `search_index` | Search mirror | source lineage, analyzer/version, rebuild strategy. |
| `reference_data` | Seed, lookup, or stable dictionary | stable code, semantic version, idempotent seed. |
| `localized_reference_data` | Localized seed, lookup, label, template, or display dictionary | stable base code plus locale-specific translation rows. |
| `operational_state` | Runtime state, locks, jobs, cursors | owner, TTL, concurrency, cleanup. |

## 6. Standard Field Dictionary

### 6.1 `id`

Rules:

- Runtime business tables `MUST` use a stable `int64` logical primary identifier named `id` unless a documented external standard requires another shape.
- Runtime business table DDL `MUST` use `BIGINT NOT NULL PRIMARY KEY` or the database-equivalent non-auto-allocated `int64` primary key.
- The value of `id` `MUST` be generated by an approved SDKWork ID provider before insert. SQL fragments, repositories, mappers, jobs, event consumers, and migrations `MUST NOT` allocate ad hoc ids.
- SDKWork Rust implementations `MUST` reuse the approved SDKWork platform ID service when available instead of creating local snowflake variants.
- Runtime inserts `MUST` explicitly list and bind the `id` column. `RETURNING id` may return the already-bound id; it must not prove that the database allocated the id.
- Runtime business tables `MUST NOT` rely on `BIGSERIAL`, `SERIAL`, `AUTOINCREMENT`, `GENERATED ... AS IDENTITY`, `DEFAULT nextval(...)`, `last_insert_rowid()`, `MAX(id)+1`, random hashes, or database rowid allocation for primary key assignment.
- Snowflake or time-ordered id profiles `MUST` define node id source, clock rollback behavior, sequence overflow behavior, restart behavior, capacity, and monitoring.

### 6.2 `uuid`

Rules:

- Core business tables `SHOULD` expose a stable `uuid` or equivalent public identifier when resources are referenced outside one database boundary.
- `uuid` `SHOULD` be unique within the table and should not reveal creation volume or sequence.
- Public APIs `SHOULD` expose `uuid`, ULID, KSUID, slug, or domain number instead of exposing sequential internal `id` unless the API has an explicit reason.

### 6.3 SQL Primary Key And Insert Binding

Rules:

- Standard runtime tables `MUST` have a primary key.
- SQLite client-local business tables `MUST NOT` use `INTEGER PRIMARY KEY` for SDKWork business ids because that has rowid auto-allocation semantics.
- PostgreSQL authoritative DDL and SQLite client-local DDL examples `MUST` preserve explicit id binding semantics.
- Generated repositories `MUST` accept already-generated ids or inject the approved ID provider before insert.
- Bulk imports and backfills `MUST` preserve existing stable ids or use a documented deterministic remap table.

### 6.4 Reserved Seed IDs And Stable References

Rules:

- Official installation seeds, built-in directories, platform roles, standard configuration, and records referenced by stable `target_id` values `MUST` use reserved stable ids or stable UUIDs.
- Seed ids `MUST` be deterministic across installations, upgrades, and retries.
- Runtime snowflake ids `MUST NOT` replace reserved ids for built-in records when that would break upgrade idempotency or reference repair.

### 6.4.1 Localized Seed And Translation Tables

Persisted localized data `MUST` keep stable machine fields separate from translated display values.

Recommended shape:

```text
<module>_<resource>
  id
  code
  tenant_id / app_id when scoped
  status
  machine fields

<module>_<resource>_translation
  id
  resource_id or resource_code
  locale
  message_key or field_name
  value
  version
  created_at / updated_at
```

Rules:

- Base tables `MUST` store stable ids, codes, tenant/app scope, status, ordering, and other non-localized machine fields.
- Translation tables `SHOULD` store locale-specific display names, descriptions, labels, templates, and help text.
- Translation tables `MUST` use normalized BCP 47 locale tags according to `I18N_SPEC.md`.
- Translation table uniqueness `MUST` prevent duplicate effective translations, normally `(resource_id, locale, message_key)` or `(resource_code, locale, field_name)`.
- Locale seed scripts `MUST` upsert translations idempotently and record locale/version/checksum through `DATABASE_FRAMEWORK_SPEC.md` seed history.
- Business logic, permission checks, and API machine fields `MUST NOT` depend on localized values. Use stable ids, codes, enums, or translation keys.
- Adding a locale `SHOULD` add translation rows or locale seed files, not schema columns such as `name_en`, `name_zh`, `description_de`, or equivalent per-language column sprawl, unless an approved analytics or legacy compatibility exception exists.

### 6.5 Audit Fields

Standard audit fields:

| Field | Type | Rule |
| --- | --- | --- |
| `created_at` | `instant` | Required on L1+ business tables. |
| `updated_at` | `instant` | Required on mutable L1+ business tables. |
| `created_by` | `int64` | Required when actor audit is needed. |
| `updated_by` | `int64` | Required when mutable actor audit is needed. |
| `trace_id` | `string` | Server-owned request correlation id when persisted. |

Audit times `MUST` be UTC instants. Business code `MUST NOT` write local-time ambiguous values.

### 6.6 Lifecycle Fields

Common lifecycle fields:

| Field | Type | Rule |
| --- | --- | --- |
| `status` | enum/int/string | Required for stateful business resources. |
| `version` | `int64` | Required when optimistic concurrency is used. |
| `deleted_at` | `instant` | Soft delete timestamp. |
| `deleted_by` | `int64` | Soft delete actor. |
| `archived_at` | `instant` | Archive timestamp. |
| `retention_until` | `instant` | Legal, privacy, or lifecycle retention boundary. |

Soft-delete tables `MUST` define how uniqueness behaves for deleted rows.

### 6.7 Ownership Fields

Ownership is recorded through an explicit owner tuple; it `MUST NOT` be inferred from an actor,
route, creator, or default organization.

Canonical columns:

| Column | Requirement |
| --- | --- |
| `tenant_id` | `BIGINT NOT NULL`; the verified tenant boundary of the row. |
| `organization_id` | `BIGINT NOT NULL DEFAULT 0`; the owner and isolation partition inside the tenant. `0` is tenant-owned (tenant-global) data; a positive id is data owned by exactly that organization. |
| `owner_type` | Optional documented enum when the domain needs an explicit owner discriminator; `owner_id` is required when `owner_type` is present. When present it `MUST` agree with `organization_id`: `TENANT` requires `organization_id = 0`; `ORGANIZATION` requires `organization_id = <owner_id> > 0`. |
| `owner_id` | Optional `int64` subject id for a finer owner inside the isolation partition; required when `owner_type` is present. It `MUST` agree with `owner_type`: `TENANT` uses the verified tenant id, `ORGANIZATION` uses the owning organization id, and `USER` uses the owning user id without widening `organization_id`. |

Rules:

- `owner_type` values `MUST` come from a documented enum.
- `owner_id` `MUST` be an `int64` subject id when the owner is an SDKWork subject.
- The isolation partition is always `(tenant_id, organization_id)`. `owner_type`/`owner_id` may narrow ownership inside that partition; it `MUST NOT` override, contradict, or widen the partition.
- `created_by` and `updated_by` are actor audit fields. They are never used as ownership or authorization authority.
- Owner-based access control `MUST` have supporting indexes, normally `(tenant_id, organization_id, owner_type, owner_id, ...)` when finer ownership is queryable.
- Ownership `MUST` be assigned at creation from trusted request scope or an authorized provisioning operation, and `MUST` be immutable under ordinary update/delete/restore paths. Re-owning a row requires an explicit typed ownership-transfer operation with source owner, target owner, actor, permission, audit event, and idempotency boundary.
- A table that carries `organization_id` is classified as organization-scoped or tenant-global in its module contract (`section 26.1`). Carrying the column alone does not define its access rule.

### 6.8 Idempotency And External Event Fields

Common fields:

| Field | Rule |
| --- | --- |
| `idempotency_key` | Client or integration retry key scoped by tenant, actor, method, and resource. |
| `external_provider` | External source system id. |
| `external_id` | External id unique within provider and domain. |
| `external_event_id` | External event unique id for webhook/event dedupe. |
| `payload_hash` | Canonical hash used to detect conflicting duplicate retries. |

Rules:

- Retriable create/command/payment/webhook flows `MUST` have a uniqueness boundary that prevents duplicate side effects.
- Third-party ids `MUST` use provider plus external id boundaries; a bare `external_id` unique across all providers is not sufficient unless the provider is single-valued by contract.

### 6.9 Data Scope Fields

`data_scope` may encode standard visibility or ABAC scope, but it `MUST` be documented and indexed when used for access checks.

ABAC/RLS fields used in policies `MUST` be first-class columns. They `MUST NOT` live only inside JSON.

### 6.10 Tenant, User, And Organization Subject Scope

Runtime business tables follow `SUBJECT_ID_SPEC.md` for subject id semantics.

Rules:

- `tenant_id`, `organization_id`, `user_id`, `created_by`, `updated_by`, `deleted_by`, `owner_id`, and equivalent SDKWork subject references `MUST` be SQL `BIGINT` / logical `int64` when they reference SDKWork IAM, tenant, organization, app, or user subjects.
- These fields `MUST` store resolved numeric subject ids from the trusted request context, not client-provided opaque strings.
- Tenant-scoped tables `MUST` include `tenant_id BIGINT NOT NULL` and tenant-leading indexes for list/search paths. A nullable `tenant_id` is a contract violation for an ordinary tenant table; a platform-global catalog row uses the explicit value `0`.
- Organization-scoped tables `MUST` include both `tenant_id` and `organization_id`; organization isolation must never depend on an optional payload field, inferred join, process-global state, or post-query filtering.
- `organization_id` `MUST` be declared `NOT NULL` with the tenant-global sentinel default (`BIGINT ... DEFAULT 0`; `TEXT`/`VARCHAR`/`UUID` columns use the sentinel `'0'` / zero-UUID default). Nullable `organization_id` columns are a contract violation.
- The sentinel `organization_id = 0` (zero) has two explicitly distinct meanings that `MUST NOT` be conflated:
  - within a verified tenant, `(tenant_id = T, organization_id = 0)` is the **tenant-global** data owned by tenant `T` — the personal/tenant-level (`TENANT` login) scope, not a platform-wide row;
  - `(tenant_id = 0, organization_id = 0)` is a **platform-global** seed/catalog row, a separate final tier that only an explicitly declared platform catalog declaration may consult. `NULL` must never be used for either meaning.
- A positive `organization_id` `MUST` belong to the same `tenant_id` and an actual active organization. The id `0` is reserved for the tenant-global sentinel and `MUST NOT` be allocated to a real organization. Every organization belongs to exactly one tenant; a tenant has many organizations, and an organization tree or membership row never bridges two tenants.
- Runtime SQL that reads organization-scoped data `MUST` bind the resolved credential scope:
  `organization_id = 0` for a `TENANT` login and the verified positive organization id for an
  `ORGANIZATION` login. An `organization_id = $n OR organization_id = 0` or
  `organization_id IN ($n, 0)` predicate is permitted only for an explicitly declared,
  allowlisted tenant-global fallback under `API_SPEC.md` section 10.4.2, or a separately
  declared read-only tenant catalog or tenant-shared asset contract under section 16.4. Otherwise
  the organization scope is exact; a predicate that only matches `organization_id IS NULL` is a
  contract violation, and a missing IAM organization context is never a reason to widen to
  tenant-global rows.
- Migration of a legacy nullable `organization_id` column `MUST` classify the table, derive each row's owner from explicit evidence, and backfill the resolved sentinel (`UPDATE ... SET organization_id = 0 WHERE organization_id IS NULL`) only for rows proven tenant-global before `SET NOT NULL`; ambiguous rows enter a quarantine/review path rather than guessing `0`. The migration `MUST` be idempotent.
- Unique indexes and constraints on `organization_id` `MUST` reference the column directly; `COALESCE(organization_id, '0')` expressions are only tolerated as legacy migration facts, never in new DDL.
- User-owned tables `SHOULD` include `user_id` when user ownership affects authorization, listing, or audit.
- Cross-tenant platform tables `MUST` document why `tenant_id` is absent or nullable and how access is authorized. Platform-global seed tables that use `tenant_id = 0` `MUST` remain `NOT NULL` and be classified as platform-global in the module contract.

## 7. Naming Standard

Rules:

- Table and column names `MUST` use lowercase `snake_case`.
- New business table names `MUST` follow `<module_prefix>_<entity_name>`. The application-factory tables `deploy_app*`, `deploy_application_scaffold*`, `iam_application_installation*`, `appstore_application*`, and `webserver_application*` are named by this section; their concept ownership and one-to-one relations are defined by `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` section 2.
- `<module_prefix>` `MUST` be a registered business module or bounded-context prefix, not a product name, company name, deployment name, programming language, or legacy project prefix.
- A platform infrastructure layer that owns a bounded context `MAY` register a descriptive prefix naming that context (for example `framework_` for the web framework layer). Such a prefix `MUST` be registered in `tools/database-module-registry.json` before first use, and that registry entry is the sole authority for ownership. See `docs/architecture/decisions/ADR-20260917-web-framework-table-prefix.md`.
- Workspace, project, application, and template design-time assets use the source-of-record module prefix (DB065). A shared design-time prefix is permitted only when it is registered in `tools/database-module-registry.json` before first use (DB061, DB064, DB072); the retired `studio_` project prefix is an L0 migration fact and `MUST NOT` name a new table (DB066, DB068). See `docs/architecture/decisions/ADR-20261117-design-time-table-prefix.md`.
- Entity names `SHOULD` use singular nouns. Collection semantics should be represented by relation tables or child entities.
- Standard suffixes include `_history`, `_event`, `_snapshot`, `_detail`, `_item`, `_relation`, `_binding`, `_assignment`, `_outbox`, `_inbox`, `_read_model`, and `_audit`.
- Foreign key-like fields `SHOULD` use `<entity>_id` or a domain-specific subject field name such as `tenant_id` and `organization_id`.
- Index names `SHOULD` follow `idx_<table>_<purpose_or_columns>`, unique constraints `uk_<table>_<columns>`, and foreign keys `fk_<table>_<target>`.
- Existing project-level prefixes may be registered only as L0 migration facts. New/pre-launch tables `MUST NOT` keep them.

## 8. Logical Types

### 8.1 Type Mapping

| Logical type | PostgreSQL `authoritative-server` | SQLite `client-local` | API/SDK shape |
| --- | --- | --- | --- |
| `int64` | `BIGINT` | `BIGINT`/integer affinity with explicit application binding; not `INTEGER PRIMARY KEY` | string in JSON HTTP contracts when precision matters. |
| `uuid` | native `UUID` | canonical lowercase UUID text | UUID string. |
| `decimal` | `NUMERIC(p,s)` | canonical decimal text or documented scaled integer; never `REAL` for precise values | string or structured `{ units, nanos }`; never float/double for money. |
| `instant` | `TIMESTAMPTZ` | canonical ISO 8601 UTC text or integer epoch with declared unit | ISO 8601 UTC string. |
| `date` | `DATE` | ISO date text | ISO date string. |
| `boolean` | `BOOLEAN` | integer constrained to `0` or `1` | boolean. |
| `enum` | constrained short text or integer dictionary | constrained text or integer dictionary | typed enum, tolerant reader for unknown values. |
| `json` | `JSONB` by default | canonical JSON text validated before write | typed object or documented extension map. |
| `binary` | `BYTEA` | `BLOB` | base64 or object-storage reference. |

Rules:

- `int64` and decimal wire behavior must align with `API_SPEC.md` and SDK generation.
- Money, tax, exchange rate, balance, quota, credit, points, and usage-billing values `MUST NOT` use float/double.
- Enums `MUST` document values, meanings, lifecycle, compatibility behavior, and unknown-value handling.

### 8.1.1 TEXT-Stored `instant` Compatibility

Some L0/L1 SQLite or legacy tables store logical `instant` values as TEXT. This is allowed only when the format is canonical ISO 8601 UTC and lexical ordering matches chronological ordering.

Rules:

- TEXT-stored instants `MUST` use a single normalized UTC format.
- PostgreSQL queries comparing TEXT-stored logical instants `MUST` use explicit casts such as `expires_at::timestamptz > $1::timestamptz` when the physical column type is text.
- Rust sqlx queries `MUST NOT` bind `chrono::DateTime<Utc>` directly against TEXT instant columns without the required cast or adapter.
- New L2+ PostgreSQL tables `MUST` use `TIMESTAMPTZ` for instants instead of TEXT.

### 8.2 PostgreSQL Physical Type Profile

Rules:

- PostgreSQL authoritative schemas `MUST` use native `UUID`, `BOOLEAN`, `DATE`, `TIMESTAMPTZ`, `NUMERIC`, `JSONB`, and `BYTEA` where their logical types apply. Encoding these values as generic text for cross-engine convenience is non-compliant for new L2+ tables.
- `TIMESTAMP WITHOUT TIME ZONE` `MAY` represent an intentional local wall-clock value only when the contract also declares the business timezone/calendar semantics. It `MUST NOT` represent an instant.
- `VARCHAR(n)` `MUST` have a domain or wire-contract reason for the limit. Arbitrary storage-oriented lengths such as `VARCHAR(255)` `SHOULD NOT` be copied by habit; use `TEXT` plus a meaningful `CHECK` when a business maximum is required.
- `NUMERIC(p,s)` precision and scale `MUST` be derived from domain range, rounding, aggregation, and overflow requirements. Unlimited `NUMERIC` is not a substitute for a capacity decision on financial write paths.
- `JSONB` is the default PostgreSQL JSON storage type. Plain `JSON` requires a documented need to preserve input text, whitespace, or duplicate-key behavior.
- PostgreSQL arrays, range types, generated columns, domains, and extensions `MAY` be used when they simplify a declared invariant or query contract. Extension use `MUST` be versioned, schema-qualified, allow-listed, and verified in bootstrap, backup, restore, and managed-service profiles.
- Collation-sensitive equality, ordering, and uniqueness `MUST` declare normalization and collation behavior. Locale-dependent database defaults `MUST NOT` silently define public identifiers, email/domain uniqueness, cursor order, or signature inputs.

### 8.3 SQLite Client-Local Type Profile

Rules:

- SQLite affinity does not replace logical type validation. Client-local adapters `MUST` validate decimal, instant, UUID, boolean, enum, and JSON values before binding and `MUST` add `CHECK` constraints where SQLite can enforce the invariant.
- A client-local schema `MUST` choose one canonical representation per logical type and keep it stable across migrations. Mixed instant formats, mixed decimal encodings, and mixed boolean encodings in one column are forbidden.
- SQLite `STRICT` tables `SHOULD` be used when the supported SQLite runtime version and platform bindings provide consistent behavior.
- Client-local money, quota, permission, entitlement, and server-owned status values are cached/projection values only. The server `MUST` ignore them as authority when processing a mutation.

### 8.4 Field Definition And Type Consistency

A column's semantic role defines exactly one canonical logical type and one canonical PostgreSQL physical representation. Physical type is part of the shared data contract, not an ORM, module, or language preference. One field family with several physical types produces implicit casts that disable indexes, breaks cross-module joins and constraints, makes generated SDKs and CDC projections disagree, and turns statistics and migration estimates unreliable.

Canonical field-family map for new and migrated tables:

| Field family / column pattern | Logical type | PostgreSQL physical type | Forbidden variants or mixing |
| --- | --- | --- | --- |
| SDKWork identity `id` and internal subject/reference columns `*_id` (`tenant_id`, `organization_id`, `user_id`, `owner_id`, `created_by`, `updated_by`, `deleted_by`, `*_parent_id`, `*_ref_id`) | `int64` | `BIGINT` | `TEXT`, `VARCHAR`, `UUID`, `INTEGER`, `SMALLINT`, `BIGSERIAL`, `SERIAL`, auto-identity; any mismatch against the referenced primary/unique key |
| Declared opaque external/provider identifiers (`external_id`, `<provider>_*_id`) | `string` | `TEXT` or bounded `VARCHAR(n)` documented as opaque | Reusing the name of an internal SDKWork subject (`tenant_id`, `user_id`, `id`); serving as an internal join key to an `int64` table; mixing `UUID` and text for the same provider id |
| Native `uuid` public/external identifier where the contract declares `UUID` | `uuid` | `UUID` | `TEXT`/`VARCHAR` UUID strings on new L2+ tables; mixed `UUID` and text copies of the same identifier |
| Tenant/organization/owner scope and actor columns | `int64` | `BIGINT NOT NULL` (`organization_id` sentinel default `0`, section 6.10) | Nullable scope, `TEXT`/`VARCHAR`/`UUID` scope on new tables, numeric-string sentinels |
| Instant columns `created_at`, `updated_at`, `deleted_at`, `archived_at`, `*_at`, expiry/lease/retry instants | `instant` | `TIMESTAMPTZ` (UTC, declared microsecond/second precision) | `TIMESTAMP`/`TIMESTAMP WITHOUT TIME ZONE` for instants, `TEXT` ISO/storage strings, epoch `BIGINT` unless declared external protocol; mixed `TIMESTAMPTZ`/text columns in one table |
| Calendar date / business day columns (`*_date`, `*_day`) | `date` | `DATE` (plus declared timezone/calendar column when business-local) | Date strings stored as `TEXT` on new tables; casting timestamps with `::date` for range filters |
| Boolean flags (`is_*`, `has_*`, `can_*`, `enabled`, `disabled`, `verified`, `locked`) | `boolean` | `BOOLEAN NOT NULL` with explicit default | `SMALLINT`/`INTEGER` `0`/`1`, `CHAR(1)` `Y`/`N`/`T`/`F`, text booleans, nullable boolean used as tri-state (use enum/state column or state timestamp) |
| Enum/status/lifecycle state (`status`, `state`, `kind`, `type`, `*_mode`) | `enum` | One canonical representation per enum across the whole schema: constrained `TEXT`/`VARCHAR(n)` plus `CHECK`/dictionary, or integer code (`SMALLINT`/`INTEGER`) plus dictionary | Mixing `TEXT`, `VARCHAR(n)`, `SMALLINT`, `INTEGER`, or `BOOLEAN` for the same enum in different tables; reusing retired numeric/text values; unconstrained free text |
| Money amount in integer minor units | `int64` (or declared `decimal`) | `BIGINT` minor units (or documented `NUMERIC(p,0)` where range exceeds `int64`), always paired with an explicit currency column | `REAL`, `DOUBLE PRECISION`, `FLOAT`, `MONEY`, major units, bare numeric without declared scale/currency correlation |
| Rate, ratio, percentage, tax, score, exchange rate | `decimal` | `NUMERIC(p,s)` with declared precision, scale, rounding mode, and basis | Binary floating point, unbounded `NUMERIC`, mixed percent (`0-100`) and ratio (`0-1`) in the same column |
| Counts, counters, quantities, sort order (`*_count`, `*_total`, `*_seq`, `sort_order`) | `int64` / `int32` | `BIGINT` for open-ended/high-growth counters; `INTEGER` only with a declared upper bound | Numeric text, floating point, mixed `INTEGER`/`BIGINT` for the same semantic across modules; negative values without `CHECK` |
| Free-form text, names, labels, codes | `string` | `TEXT` by default; `VARCHAR(n)` only with a declared business/wire maximum enforced consistently; `CHAR(n)` only for fixed-width codes (for example ISO currency/country codes) | Habit `VARCHAR(255)` without declared limit, padded `CHAR(n)` for variable text, numeric/timestamp/boolean values stored as text for query/sort/join |
| JSON extension/metadata/snapshot | `json` | `JSONB` (schema-versioned, bounded byte budget) | Plain `JSON` without input-text-preservation need; text-stored JSON; JSON-only storage for queryable/owner/status/amount/idempotency fields; blanket GIN index |
| Binary content, key material, hash/digest | `binary` | `BYTEA` with declared byte budget, or object-storage key plus metadata columns | Base64 text without declared representation; mixed hex-text and `BYTEA` for the same digest field; unbounded inline binary on hot rows |
| Duration / TTL / interval | `interval` or declared integer unit | `INTERVAL` or `BIGINT` seconds/milliseconds with the unit in the column name (`*_seconds`, `*_ms`) and `CHECK >= 0` | Unit-less integers, mixed second/millisecond values in one column, text durations on new tables |

Rules:

- Every shared field family in the table above `MUST` have exactly one logical type and one physical type across all tables, modules, migrations, ORM entities, repositories, schema-registry entries, CDC/search projections, and API/SDK mappings in a workspace schema. A module-local variant is a contract violation unless a dated exception records owner, affected columns, compatibility window, and normalization migration (`DB171`).
- The schema contract (`contract/schema.yaml`, `table-registry.json`, or the composed schema registry) `MUST` declare each column's logical type, physical PostgreSQL type, nullability, default, and canonical field-family class. Schema lint compares baseline DDL, migrations, ORM/registry metadata, and generated SDK/OpenAPI mappings; a mismatch or new variant fails `db:validate` (`DB181`).
- Foreign key, join, and composite-scope columns `MUST` have the exact physical type of the referenced key; `BIGINT` referencing `INTEGER`/`TEXT` or `TIMESTAMPTZ` joining text is forbidden. Cross-module subject references (`tenant_id`, `organization_id`, `user_id`, `owner_id`) use the same canonical type everywhere (`DB172`, `DB180`).
- Query bind parameters and literals `MUST` carry the column's type (or an explicit server-side cast to the column type), not an implicit text/`bigint` mismatch. Casting the indexed column instead of the parameter (`CAST(tenant_id AS TEXT)`, `col::text`, `created_at::date`) is forbidden on hot paths; that predicate is not sargable (`section 10.2`, `DB182`).
- Instants `MUST` use `TIMESTAMPTZ` in UTC. `TIMESTAMP WITHOUT TIME ZONE` is permitted only for a declared local wall-clock business value with its calendar/timezone contract; `TEXT`, epoch `BIGINT`, and naive timestamps for `created_at`/`updated_at`/`deleted_at`/`*_at` are L0/migration debt and `MUST NOT` appear in new or expanded columns (`DB173`).
- Boolean flags `MUST` use `BOOLEAN NOT NULL` with an explicit default. Integer/text/char encodings and nullable booleans used as tri-state are forbidden; a tri-state needs a declared enum/status column, and deletion lifecycle uses `deleted_at` rather than a parallel `is_deleted` boolean (`DB174`).
- Each enum/status field `MUST` select one canonical physical representation across the schema and document its codes, labels, lifecycle, default, unknown-value handling, and compatibility. `TEXT`/`VARCHAR(n)`/`SMALLINT`/`INTEGER`/`BOOLEAN` variants for the same enum are forbidden (`DB175`).
- Money `MUST` use integer minor units (`BIGINT`) or a documented `NUMERIC(p,0)` with an explicit currency column; `REAL`, `DOUBLE PRECISION`, `FLOAT`, PostgreSQL `MONEY`, and major-unit storage are forbidden. Rates, percentages, tax, scores, and exchange rates `MUST` declare `NUMERIC(p,s)` precision, scale, rounding mode, and basis; binary floating point is forbidden for exact values (`DB176`).
- Free text `MUST` use `TEXT` unless a declared maximum requires `VARCHAR(n)` with the same limit enforced in validation/API; `VARCHAR(255)` is not a default. Numeric, timestamp, boolean, and enum values `MUST NOT` be stored as text for comparison, sorting, or joins (`DB177`).
- `JSONB` `MUST` remain bounded and schema-versioned. Plain `JSON` requires a documented reason to preserve input text; text-stored JSON on new tables, unbounded JSON, and JSON-only storage for filters, sorts, joins, owners, status, amounts, or idempotency keys are forbidden (`DB178`).
- Every column definition `MUST` declare nullability and default explicitly. Required columns are `NOT NULL` with a deterministic default or bound value; nullable columns carry explicit semantics; nullable unique columns use a partial unique index; empty-string, zero, and `NULL` sentinels `MUST NOT` be mixed for one field. Adding a required column to a populated table uses expand/backfill/validate (`DB179`).
- Normalizing an existing variant (for example `TEXT` id or timestamp to `BIGINT`/`TIMESTAMPTZ`) `MUST` follow the staged expand/add-column, bounded resumable backfill, dual-write/compatibility window, validated cutover, and contract sequence of `section 13.1.6` and `section 22`. In-place type rewrites on large hot tables, implicit cast shims left permanently in query paths, and type changes without consumer/backup evidence are forbidden. Legacy variant debt `MUST` be inventoried with owner, affected tables, and migration milestone; new tables and columns `MUST NOT` add more (`DB181`).
- Client-local SQLite tables keep the SQLite type profile of `section 8.3`, but the logical type of each column `MUST` match its API/SDK/PostgreSQL counterpart; SQLite storage classes and bind values are validated and constrained before write.

### 8.5 Field And Type Industry Alignment

| Industry practice | SDKWork rule |
| --- | --- |
| Single data dictionary / metadata-governed schema | One canonical field-family type map and schema-registry declaration checked by `db:validate` (`8.4`, `DB171`, `DB181`). |
| Foreign-key/join key type identity | Exact physical type equality for referenced keys and cross-module subject keys (`8.4`, `DB172`, `DB180`). |
| Avoid implicit type conversion and type-affinity drift | Bind parameters typed to the column; no column-side casts in predicates; domain/range checks explicit (`8.4`, `10.2`, `DB182`). |
| Exact numeric storage / avoiding binary floating point for money | Integer minor units or declared `NUMERIC(p,s)` with currency/scale contract (`8.4`, `section 14`, `DB176`). |
| UTC temporal normalization and explicit business calendar | `TIMESTAMPTZ` for instants, `DATE` plus timezone for business-local dates (`8.4`, `section 15`, `DB173`). |
| Explicit boolean/enum vocabularies with unknown-value compatibility | Native `BOOLEAN`; one canonical enum representation per enum with lifecycle/unknown handling (`8.4`, `section 12`, `DB174`, `DB175`). |
| Text normalization and declared collation for identity fields | `TEXT` default, declared limits only, normalization/collation explicit for case-insensitive uniqueness (`8.4`, `section 11`, section 8.2). |
| Bounded schema-versioned semi-structured data | `JSONB` bounded and versioned; queryable fields promoted to typed columns (`8.4`, `section 13`, `DB178`). |

## 9. Standard DDL Templates

A standard table DDL `SHOULD` include:

- explicit `id BIGINT NOT NULL PRIMARY KEY`;
- `uuid` when externally referenced;
- tenant/subject fields required by the profile;
- audit and lifecycle fields;
- unique constraints and supporting indexes;
- comments or schema registry metadata for non-obvious semantics;
- migration identity and contract version evidence.

DDL `MUST NOT` hide required columns behind ORM-only defaults that are absent from the actual database contract.

## 10. Index And Query Performance Standard

### 10.1 Index Design Rules

Rules:

- Every index `MUST` serve a named query, uniqueness, integrity, lifecycle, or migration purpose.
- Every `P0`/`P1` query contract `MUST` name the index access path for each declared filter, sort, join, and keyset predicate; a filter or join on a large or high-growth table without a supporting index is a contract violation (`DB185`).
- Tenant-scoped list indexes `MUST` lead with `tenant_id` unless a documented query plan proves a different order is required.
- Stable list ordering `SHOULD` include a unique tie-breaker such as `id`.
- PostgreSQL B-tree is the default for equality, range, and ordered access. GIN, GiST, SP-GiST, BRIN, hash, expression, partial, covering (`INCLUDE`), full-text, vector, or extension-owned indexes `MUST` name the operator/query they accelerate and why B-tree is insufficient.
- Composite index order `MUST` be derived from equality predicates, range predicates, sort order, selectivity, tenant isolation, and keyset pagination. Copying all filter fields into one wide index is not a design method. The default order is (1) equality/scope columns including `tenant_id`/`organization_id`, (2) one range column, (3) declared sort/keyset columns matching direction and `NULLS` ordering, (4) a unique tie-breaker such as `id`; columns after the first range column cannot serve a later sort (`DB183`).
- A composite foreign key or scope-bearing reference `MUST` have a supporting index whose leading columns match the reference/join column order (`section 8.4`, `DB180`). Indexing only the single target id while queries and the constraint use `(tenant_id, organization_id, target_id)` is insufficient.
- Partial indexes `MUST` use predicates that the query can prove, such as `deleted_at IS NULL` or a declared active-state set; parameterized or mutable predicates that PostgreSQL cannot match reliably are forbidden.
- Expression indexes `MUST` use immutable expressions that match the query expression textually or by an equivalent node; a predicate rewritten with a different function, cast, or casing does not use the index. Expression or partial indexes `SHOULD` lead with the scope columns when the query binds scope.
- Soft-delete uniqueness `MUST` use owner-inclusive unique indexes with the matching partial predicate, normally `(tenant_id, organization_id, <business key>) WHERE deleted_at IS NULL`; a non-partial unique index that blocks reuse of a deleted key is a defect unless the contract requires tombstone uniqueness.
- Index-only scan assumptions `MUST` account for visibility-map behavior, write amplification, and vacuum health. `INCLUDE` columns `MUST` be narrow, query-required columns justified by measured read benefit; never include payload, snapshot, or wide metadata columns (`DB183`).
- JSONB GIN indexes `MUST` select `jsonb_ops` or `jsonb_path_ops` from the actual containment/key query contract. A blanket GIN index on every JSONB column is forbidden.
- BRIN is for declared large append-only/time-correlated tables with measured block-range correlation and range-scan contracts; hash indexes only for declared equality-only access; GiST/SP-GiST for declared range/geometric/full-text needs. No index type is chosen from habit.
- Queue/outbox/worker claims `SHOULD` use a partial composite index on `(scope..., status, run_at, id)` (or the declared claim order) with `FOR UPDATE SKIP LOCKED`, bounded batch size, and completed/expired visibility filtering, not a separate index on every state column.
- Redundant indexes `MUST` be removed in the same reviewed change that adds a replacement when the leading column list/operator class is duplicated and neither uniqueness, partial predicate, direction, nor constraint ownership differs. An index whose leading columns are fully covered by another usable index `SHOULD` be treated as a removal candidate (`DB189`).
- Every index adds INSERT/UPDATE/DELETE, WAL, vacuum, and cache cost. New tables `SHOULD` stay within the declared index budget (normally at most the hot access paths plus uniqueness/FK support); a table exceeding the declared budget requires measured query benefit for each extra index and write-cost evidence (`DB189`).
- Large-table PostgreSQL indexes `MUST` document online creation, lock impact, statement/lock timeouts, invalid-index cleanup, rollback/forward-fix, and monitoring. Production creation `MUST` use `CREATE INDEX CONCURRENTLY` outside an explicit transaction when a blocking build exceeds the declared write-stall budget; failed concurrent builds leave an invalid index that `MUST` be detected and dropped/recreated.
- Index removal `MUST` account for constraint ownership, replica/query consumers, seasonal traffic, and observation-window length. A zero counter after restart is not sufficient removal evidence. Primary-key and unique-constraint indexes are owned by their constraint and are not dropped independently (`section 26`, `DB189`).

### 10.2 Sargable Predicates, Query Shape, And Batching

Rules:

- Predicates on indexed columns `MUST` be sargable: the indexed column appears bare on one side of `=`, `<`, `<=`, `>`, `>=`, `BETWEEN`, or an `IN`/`= ANY` list. Functions, casts, arithmetic, `COALESCE`/`CASE`, or concatenation around the column (`col::text`, `CAST(col AS TEXT)`, `LOWER(col)`, `col + 0`, `DATE(col)`) disable index access unless a matching expression index exists and is declared (`DB182`).
- Bind parameters and literals `MUST` be typed to the column so PostgreSQL does not cast the column. A `TEXT` parameter compared to a `BIGINT`/`TIMESTAMPTZ`/`UUID` column, or `CAST($n AS TEXT)` against a numeric column, is a type-mismatch defect (`section 8.4`, `DB182`).
- Leading-wildcard search (`LIKE '%term%'`, `ILIKE '%term%'`), regex evaluation, and text casts over large tables are forbidden on `P0`/`P1` paths unless backed by a declared full-text/trigram/prefix index and query contract. Use equality or prefix range for identifiers, and declared `tsvector`/GIN/full-text or trigram matching for search; `LIKE` is not equality.
- Timestamp range filters `MUST` use half-open typed bounds on the bare column: `created_at >= $1 AND created_at < $2`. `date_trunc`, `::date`, `EXTRACT`, string formatting, or timezone casts on the indexed timestamp column are forbidden on hot paths; use a maintained time-bucket rollup, a generated column, or a matched expression index (`DB182`).
- Tenant and organization scope predicates `MUST` stay bare and leading: `tenant_id = $1 AND organization_id = $2`. Wrapping scope columns in expressions, `COALESCE`, or string casts breaks scope-first indexes and isolation evidence.
- `IN` lists, `= ANY($1)` batches, and hydrations `MUST` be bounded by a declared maximum (default 200 identifiers per statement, 500 only with measured plan evidence) and use typed parameter arrays or chunked batches. Dynamic SQL interpolation of an unbounded `IN` list is forbidden (`section 19.2`, `DB187`).
- Lists/search/summaries `MUST` resolve the bounded page or keyset predicate first and join dimensions/rollups afterward for at most the page cardinality (`section 13.1.4`). Sorting, grouping, windowing, or scanning history before `LIMIT` is forbidden on `P0`/`P1` paths.
- Queries `MUST` project explicit columns from hot rows; `SELECT *` is forbidden on runtime, list, migration, and CDC paths (`section 34`). Unbounded `COUNT(*)`, `DISTINCT` used to mask duplicate fan-out, `DISTINCT ON` over unbounded sets, window functions over history, and `ORDER BY` on an unindexed large set are forbidden on `P0`/`P1` paths (`DB184`).
- Pagination `MUST` use keyset/seek predicates matching the declared composite index, for example `(updated_at, id) < ($cursor_updated_at, $cursor_id)` or an equivalent row-value comparison with matching direction and `NULLS` ordering. Deep `OFFSET` on high-growth tables is forbidden (`section 20.5`); `limit + 1` computes `has_more` without a full count, and total counts require a declared bounded, approximate, cached, or asynchronous rollup.
- N+1 per-row queries are forbidden. Hydrate related rows by bounded page IDs in one batch, use `EXISTS` or a bounded join instead of per-row correlated subqueries/`IN (SELECT ...)`, and avoid `OR` predicates spanning different columns/tables unless an index-backed bitmap/union plan is measured (`DB184`, `DB187`).
- Sorting and grouping on `P0`/`P1` paths `MUST` match a declared index order or a bounded in-memory set; `ORDER BY random()`/`RANDOM()` on large tables, unindexed `ORDER BY` on high-growth lists, and functions over partitioned/sorted columns are forbidden. Sorting by a payload/JSON field is forbidden (promote it to a typed column or rollup).
- Nullable columns used in predicates `SHOULD` have an explicit `NULL` semantics contract and matching partial index when `IS NULL`/`IS NOT NULL` is a hot path. `NOT IN` over nullable/large sets, `<>` over most rows, and unbounded negative predicates are forbidden on hot paths.
- Queues and outbox workers `MUST` claim bounded batches with a matching partial index and `FOR UPDATE SKIP LOCKED`, short transactions, idempotent state transition, and retry backoff; they `MUST NOT` scan all pending history or hold locks across remote work (`DB145`, `DB187`).
- Bulk inserts/updates/loads/backfills `MUST` use bounded multi-row batches or `COPY`, single-statement upserts (`INSERT ... ON CONFLICT` against a matching unique index/constraint), and keyset-bounded UPDATE/DELETE loops; per-row round trips, unbounded DELETE/UPDATE sweeps, and long-lived transactions are forbidden (`DB143`, `DB187`).
- JSON predicates over hot tables are forbidden (`section 13.1.3`). When a declared low-volume JSON query is required, it `MUST` match a declared expression or GIN index, be page-bounded, and avoid `CAST(jsonb_col AS TEXT) LIKE ...` full scans.
- Maintained rollups/materialized views `MUST` have a refresh strategy (`REFRESH MATERIALIZED VIEW CONCURRENTLY` with the required unique index, incremental rollup, or async rebuild), declared freshness, and stable scoped reads; rebuilding an unbounded aggregate per request is forbidden (`section 24`).

### 10.3 Statistics, Maintenance, Bloat, And Write Amplification

Rules:

- Every bulk load, backfill, large migration, or data redistribution `MUST` run `ANALYZE` (or `VACUUM (ANALYZE)`) on affected tables before query traffic depends on the new distribution, and `MUST` validate row counts/checksums (`DB188`).
- Planner statistics `MUST` stay fresh: production monitors `last_autoanalyze`/`last_autovacuum` and dead-tuple/insert-modify ratios; high-churn or large tables `MUST` have measured per-table autovacuum/analyze thresholds rather than relying only on scaled server defaults (`DB188`, `section 23`).
- Columns with skewed value distribution, correlated predicates, or high null fraction `SHOULD` use raised `ALTER COLUMN ... SET STATISTICS` and `CREATE STATISTICS` extended statistics when plans misestimate rows. Disabling the planner (`enable_seqscan = off`) or forcing a plan with query hints is not a substitute for statistics/index correctness unless a dated, bounded operational exception exists.
- Query-plan evidence `MUST` compare estimated versus actual rows and buffers; a large misestimate (default review threshold beyond 10x on representative parameters) requires statistics refresh, extended statistics, predicate/index rewrite, or a documented partition/rollup design (`DB186`).
- `fillfactor`, HOT update behavior, and per-table autovacuum settings `MUST` be justified by measured update churn, dead tuples, bloat, or HOT ratio. Keep frequently updated columns unindexed where possible so the update remains HOT; tuning without measured bloat/update evidence is forbidden (`section 13.1.5`, `DB189`).
- Production monitors dead tuples, table/index/TOAST bloat, `last_autovacuum`/`last_analyze`, oldest transaction/xmin age, freeze/wraparound proximity, and transaction-ID consumption. Remediation (`VACUUM (ANALYZE)`, `REINDEX ... CONCURRENTLY`, partition maintenance) `MUST` be bounded, scheduled, and evidenced (`DB161`, `DB189`).
- Index bloat, invalid indexes, duplicate/prefix-overlapping indexes, and unused indexes `MUST` be reviewed periodically and before adding new indexes; `REINDEX INDEX/TABLE CONCURRENTLY` is preferred over blocking rebuilds on hot tables (`DB189`).
- Partition pruning `MUST` be verified in plans for every declared partition access path: predicates bind the partition key with typed static/parameter bounds and no function around the key. Partition/shard pruning failure on `P0`/`P1` paths is a plan regression.
- Prepared statements/connection pooling `MUST` preserve the declared statement lifetime semantics: transaction-pooling proxies require declared unnamed/renamed prepared-statement handling, no session state dependence, and bounded session settings. `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`, and workload `work_mem`/temp limits `MUST` be set per role (`section 20.6`, `section 32`, `DB143`, `DB147`).

### 10.4 Query Plan Evidence, Budgets, And Regression Gates

Rules:

- Before release, `P0`/`P1` queries and every high-growth list, detail, aggregate, export, queue claim, or search query `MUST` have representative PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` evidence on production-like cardinality and data distribution. Evidence `MUST` cover empty/typical/skewed-heavy-tenant/max-page parameter sets and both `TENANT` (`organization_id = 0`) and `ORGANIZATION` (positive) scopes where applicable (`DB078`, `DB186`).
- Plan evidence `MUST` record chosen index/access path, estimated versus actual rows, loops, rows scanned versus returned, shared buffer hits/reads/dirtied, temp files/spill (sort/hash batches), execution time, and any sequential/full-index scan. The evidence is reviewed against declared query budgets; tests `MUST NOT` pin an exact planner node tree as a brittle assertion (`section 13.1.7`).
- Default budgets for a single repository statement on reference hardware (a stricter contract budget overrides them; a documented dated exception with measured data may widen one):
  - `P0`: p95 <= 50 ms; `P1`: p95 <= 200 ms; `P2`/`P3`: declared per operation (`PERFORMANCE_SPEC.md` section 3.1).
  - `P0`/`P1` queries `MUST NOT` use a sequential scan or full unindexed scan on a table/partition larger than the declared bounded-reference size (default 10,000 rows), nor scan rows proportional to table history to return one bounded page.
  - Rows examined per returned row `SHOULD` stay within 20x for indexed `P0`/`P1` page queries; exceeding it requires a declared explanation, rewrite, or narrower access path.
  - `P0`/`P1` default-page queries `MUST NOT` spill sort/hash or temp files beyond the declared `work_mem` budget (target zero spill); `P2`/`P3` spill `MUST` be bounded and alerted.
  - Planner actual/estimated row factor `SHOULD` stay within 10x on representative parameters; larger deviations trigger statistics/index/query review, not a silent waiver.
- Plan evidence `MUST` be re-run after an index/predicate/join/type/partition/statistics change, a PostgreSQL major-version upgrade, or a material data-distribution change; an old plan does not prove a new access path.
- Slow-query observability `MUST` use normalized, redacted fingerprints (`pg_stat_statements` or managed equivalent) reviewed for total execution time, mean/p90, calls, rows, and temp/buffer trends. Raw literals, secrets, tenant ids, and payloads `MUST NOT` become labels or logs (`DB142`, `DB147`, `section 35`).
- Repository SQL contract tests `MUST` assert: explicit column projection (no `SELECT *`), scope predicates, keyset/limit bounds, batch caps, no `OFFSET` on high-growth lists, no function/cast around indexed columns, no N+1 query count growth, and page-before-join shape. Where CI can provision representative seeded PostgreSQL data, a plan smoke test `MAY` fail on explicit red flags (sequential scan on a large table, external spill) without asserting exact node trees (`DB184`–`DB186`).
- Query/index performance exceptions `MUST` record query, table size distribution, measured plan/buffers, reason, mitigation, owner, expiry, and removal milestone. A permanent unexplained slow query or unbounded scan is non-compliant.

### 10.5 Query Performance Industry Alignment

| Industry practice | SDKWork rule |
| --- | --- |
| Sargable predicates and type-matched binds | Bare indexed columns; column-side function/cast/expression forbidden; bind parameters typed to the column (`10.2`, `DB182`). |
| Composite index column ordering (equality, range, sort, tie-breaker) | Scope/equality first, one range, sort/keyset order, `id` tie-breaker; no wide catch-all index (`10.1`, `DB183`). |
| Foreign-key/join-column indexing | Every reference/FK column set has a leading supporting index; scope-bearing references include the scope columns (`10.1`, `DB180`). |
| Partial/expression/covering index discipline | Predicate and expression must be provable by the query; `INCLUDE` is narrow and measured; no blanket GIN (`10.1`, `DB183`). |
| Keyset/seek pagination and page-before-join execution | Bounded page first, joins/hydration after; no deep `OFFSET`, unbounded `COUNT(*)`, sort/window over history (`10.2`, `DB184`). |
| N+1 elimination and bounded batching | Batch hydration by page IDs, capped `IN`/array lists, bounded `COPY`/upsert/batch loops (`10.2`, `DB187`). |
| Planner statistics, extended statistics, and `ANALYZE` after bulk load | Fresh statistics, raised targets/extended stats for skew/correlation, actual-vs-estimated review (`10.3`, `DB188`). |
| HOT updates, fillfactor, autovacuum, and bloat control | Measured per-table tuning; keep hot columns unindexed; monitor bloat/dead tuples/vacuum freshness (`10.3`, `DB189`). |
| `EXPLAIN (ANALYZE, BUFFERS)` and `pg_stat_statements` regression practice | Representative plan evidence and normalized redacted slow-query fingerprints as release evidence (`10.4`, `DB186`). |
| Write amplification and index footprint budgeting | Each index justified by a query/constraint; remove overlapping/unused indexes; include index growth in capacity (`10.1`, `10.3`, `DB189`). |
| Bounded resource settings and pool governance | Per-role timeouts, `work_mem`/temp limits, prepared-statement/pool semantics, noisy-neighbor isolation (`10.3`, `20.6`, `DB143`, `DB147`, `DB190`). |
| Partition pruning and maintenance | Typed partition-key bounds, no function on partition key, verified prune plans (`10.3`, `section 23.1`). |
| Slow-query logging and latency tiering | Every statement over the 500 ms default threshold emits a graded structured record; successful slow queries stay `WARN`, failed/timeout diagnostics correlate with the single outer `ERROR` (`10.6`, `LOG_SPEC.md` §11.1, `DB191`–`DB194`). |
| Database performance monitoring and redacted fingerprints | Duration histogram, slow-query/failure counters, p95/p99 and timeout/deadlock/spill/pool alerts; normalized fingerprint/template without raw SQL or bind values (`10.6`, `OBSERVABILITY_SPEC.md` §3, `DB194`–`DB196`). |

### 10.6 Slow Query Logging And Database Performance Monitoring

Every SQL statement executed through the approved database framework, process pool, repository
adapter, generated query layer, migration/seed runner, or database ops CLI is part of the
performance-monitoring contract. The default slow-query threshold is **500 ms**; a statement that
exceeds the threshold is recorded as a structured, graded slow-query log record and counted in
database performance metrics so tuning can locate the exact query shape, plan, access path,
workload class, and request trace.

Rules:

- **Instrumentation and timing.** The framework/pool wrapper `MUST` measure every executed SQL
  statement with a monotonic clock from statement dispatch to completion, cancellation, timeout, or
  full result-stream consumption. `durationMs` `MUST` include server execution and result
  transfer/consumption time; connection-pool acquire wait `MUST` be measured separately as
  `sdkwork.db.pool_acquire_wait_ms` (pool wait above the latency budget is its own saturation
  signal, not substituted into statement duration). Raw SQL, ORM/query-builder execution, batch
  loops, `COPY`, transaction control, DDL/migrations, seeds, backfills, workers, and client-local
  SQLite runtime adapters `MUST` use the same instrumentation surface (`DB191`, `DB197`).
- **Default threshold and configuration.** Slow-query logging `MUST` be enabled by default in
  every server profile (`test`, `staging`, `demo`, `production`); the default threshold is 500 ms.
  A workload may lower its threshold for a stricter latency class (`P0`/`P1`), but raising the
  threshold above 500 ms requires a dated, approved exception with owner and removal milestone.
  The effective configuration keys are
  `SDKWORK_DATABASE_SLOW_QUERY_LOG_ENABLED` (default `true`),
  `SDKWORK_DATABASE_SLOW_QUERY_THRESHOLD_MS` (default `500`),
  `SDKWORK_DATABASE_SLOW_QUERY_SEVERE_MS` (default `1000`), and
  `SDKWORK_DATABASE_SLOW_QUERY_CRITICAL_MS` (default `5000`). Values `MUST` be positive integer
  milliseconds ordered `threshold < severe < critical`; invalid configuration fails startup/validation
  rather than disabling observability silently.
- **Graded tiers.** Every statement with `durationMs > threshold` `MUST` emit one structured record
  in the tier below (using the configured values when stricter). Tiers never invent a new log level:
  `level` follows `LOG_SPEC.md` §4, and a successful slow query is `WARN` (degraded-but-serving),
  never `ERROR` merely for latency.

  | Tier | Default duration | `level` | `event` | Operational behavior |
  | --- | --- | --- | --- | --- |
  | `slow` | `> 500 ms` and `<= 1000 ms` | `WARN` | `db.query.slow` | One record per statement; counted in slow-query metric; dashboard/trend review. |
  | `severe` | `> 1000 ms` and `<= 5000 ms` | `WARN` | `db.query.slow` | One record per statement; metric + alert evaluation against query latency budget. |
  | `critical` | `> 5000 ms` | `WARN` | `db.query.slow` | One record per statement; metric + pageable alert; plan/index investigation required. |

  A failed, timed-out, or cancelled statement `MUST` emit a `db.query.failed` diagnostic record
  carrying the `error` object, `durationMs`, and slow-tier/threshold attributes when it exceeded the
  threshold (`WARN` in a request/job where an outer boundary owns the single authoritative `ERROR`
  per `LOG_SPEC.md` §4; `ERROR` only when the database call is itself the failure boundary, such as
  a CLI, migration, or standalone worker). The outer boundary `MUST` still emit its one
  authoritative `ERROR` with the same `traceId`; the records correlate rather than duplicate stacks.
- **Required slow-query record contract.** Every `db.query.slow` record `MUST` follow
  `LOG_SPEC.md` §2–§5 and §11.1: NDJSON `sdkwork.log.v1` envelope, required service/environment/
  instance/logger/timestamp fields, stable `event`, `durationMs`, `message` without SQL/row data,
  `traceId`/`operationId` where available, and `attributes` containing `db.system`,
  `db.namespace` (bounded allowlisted logical database/schema, never a DSN/host/credential),
  `db.operation.name`, optional single `db.collection.name` (normalized schema identifier),
  `sdkwork.db.query_fingerprint` (`sha256:<64 hex>` of the normalized parameterized SQL),
  optional bounded `sdkwork.db.query_template` (normalized SQL with literals replaced by `$n`
  placeholders, comments/whitespace/literals stripped, `<= 1024` UTF-8 bytes),
  `sdkwork.db.workload_class` (`interactive`/`batch`/`migration`/`maintenance`/`health`),
  `sdkwork.db.slow_query.tier`, `sdkwork.db.slow_query.threshold_ms`, optional
  `sdkwork.db.rows_returned`, optional `sdkwork.db.pool_acquire_wait_ms`, optional
  `sdkwork.db.plan_fingerprint`/bounded redacted `sdkwork.db.plan_summary` when plan capture is
  declared. `tenantId`/`organizationId` may appear only as safe server-resolved opaque ids where
  privacy policy permits (`LOG_SPEC.md` §3, §10), never as metric labels.
- **Redaction and output safety.** Slow-query logs `MUST NOT` contain raw SQL text, bind values,
  literals, comments, DSNs, usernames/passwords, tokens, payloads, result rows, PII, or
  parameterized values embedded in template text. Normalization and redaction `MUST` happen at
  emission through the shared logger/redactor allowlist (`LOG_SPEC.md` §10–§11); writing a separate
  file, custom stream, or private JSON format bypassing the host logger is forbidden. `WARN`/`ERROR`
  records go to stderr as single-line UTF-8 JSONL per `LOG_SPEC.md` §2, bounded to the record cap,
  with no ANSI/multiline content. A logger/redactor/shipper failure `MUST NOT` change the query
  result or crash the request, `MUST` be observable, and `MUST NOT` emit unredacted fallback text;
  the slow-query instrumentation `MUST NOT` log its own diagnostic queries recursively (`DB192`,
  `DB193`).
- **Volume control without silent loss.** Every statement exceeding the threshold `MUST` increment
  a metric; slow-query records `MUST NOT` be silently sampled away. If log-pipeline protection
  requires rate limiting, it `MUST` preserve the first occurrence per
  `(fingerprint, tier, workload_class)` per window, emit a counted summary record (`db.query.slow`
  with `attributes.suppressedCount` and `attributes.suppressionWindowMs`) and a suppression metric,
  and `critical` records `MUST NOT` be suppressed without that counted summary and alert. Default
  framework configuration does not sample slow-query records (`DB194`).
- **Performance monitoring metrics.** The database framework/adapter `MUST` export (in addition to
  logs) a low-cardinality database performance metric set following `OBSERVABILITY_SPEC.md` §3:
  - `sdkwork_db_query_execution_duration_seconds` histogram with buckets covering 50 ms through
    60 s (at least `0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60`);
  - `sdkwork_db_slow_query_total` counter by bounded labels (`outcome`, `tier`,
    `workload_class`); and `sdkwork_db_query_failure_total` counter by bounded labels
    (`workload_class`, `reason` such as timeout/cancelled/deadlock/error);
  - existing pool saturation/acquire-wait/health metrics (`DATABASE_SPEC_PROCESS_SHARED_POOL.md`,
    `OBSERVABILITY_SPEC.md`).
  Metric labels `MUST NOT` contain SQL text, query fingerprints/templates, table/column names,
  tenant/user ids, or unbounded values; logs carry fingerprint/trace detail. Alerts `MUST` cover
  sustained slow-query rate, `critical`-tier occurrence, p95/p99 above the query budget, timeouts/
  deadlocks, temp spill, and pool saturation/acquire wait (`DB195`).
- **Tuning and investigation workflow.** Slow-query records and metrics `MUST` provide the fields
  needed to locate and tune the statement: timestamp/level/event, `traceId`/`operationId`,
  workload class, `durationMs`, tier/threshold, normalized fingerprint/template, operation name,
  optional table/collection, rows returned, pool acquire wait, and optional plan fingerprint/summary.
  Performance reviews/runbooks `MUST` use top-N slow-query fingerprints/tiers alongside
  `pg_stat_statements` (or managed equivalent) normalized statistics and representative
  `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` evidence (`section 10.4`), leading to an index,
  predicate, partition, query-shape, statistics, pool, or capacity remediation with verification.
  Server-side PostgreSQL `log_min_duration_statement`, `log_statement`, and `auto_explain` `MAY` be
  used as supplementary diagnostics only when access/redaction/retention are approved and raw SQL/
  bind values are not exported to shared logs; they `MUST NOT` replace the framework's normalized
  slow-query records or leak credentials/parameters (`DB196`, `DB197`).
- **Verification.** Framework contract tests `MUST` prove: a statement exceeding 500 ms emits one
  structured `db.query.slow` record with the right tier/level and required attributes; thresholds/
  tiers honor stricter configured values and reject invalid ordering; failed/timeout/cancelled
  statements carry `db.query.failed`, `error`, and slow attributes without duplicating the outer
  `ERROR`; query templates are normalized with literals/binds/DSNs/secrets absent; metrics histogram/
  counters increment; rate-limit summary is counted; logger failure does not alter query results;
  and the framework never recursively logs its own writer. Non-production/demo/test profiles exercise
  the same output shape, and release evidence includes slow-query monitoring verification and a
  runbook/dashboard entry (`DB198`).

## 11. Constraints And Referential Integrity

Rules:

- Business uniqueness `MUST` be enforced by a database unique constraint, partial unique constraint, or documented serializing write boundary.
- Foreign key columns `SHOULD` be indexed.
- Database foreign keys are recommended when they match ownership and lifecycle boundaries; cross-service ownership may use application-level integrity with audit and repair jobs.
- Case-insensitive unique fields such as email or domain names `MUST` define normalization, collation, and uniqueness strategy.
- Required values `MUST` use `NOT NULL`; application-language non-null types are not database evidence.
- Defaults `MUST` be deterministic and semantically owned by either the database or application. A default `MUST NOT` conceal a missing tenant, actor, currency, status transition, or externally supplied business value.
- PostgreSQL `CHECK` constraints `SHOULD` enforce row-local invariants such as non-negative amounts, range ordering, state-dependent nullability, and bounded enum values.
- New foreign keys and checks on large PostgreSQL tables `SHOULD` use a staged `NOT VALID` plus `VALIDATE CONSTRAINT` flow when immediate validation would exceed the lock or availability budget.
- Deferrable constraints `MAY` be used only when the transaction contract requires end-of-transaction validation. They `MUST NOT` hide routine write-order bugs.

## 12. Enum Standard

Rules:

- Enums `MUST` document code, label, meaning, lifecycle, default, unknown-value handling, and compatibility behavior.
- Persisted enum values `SHOULD` avoid reusing retired values for new meanings.
- API and SDK enum representations `MUST` stay compatible with persisted values.

## 13. JSON And Semi-Structured Data

Rules:

- JSON fields `MAY` store extensions, provider payloads, sparse metadata, or low-frequency attributes.
- JSON fields `MUST` have a schema, version, validation strategy, and migration policy when used by production code.
- JSON `MUST NOT` be the only storage for tenant, owner, permission, amount, status, idempotency, lifecycle, or high-frequency filter/sort fields.
- Generated DTOs and OpenAPI schemas `SHOULD` represent stable JSON shapes.
- PostgreSQL production JSON uses `JSONB` by default and `MUST` be bound as a typed parameter. Dynamic JSON-path fragments, operators, or keys derived from user input require an allow-list and parameterized values.
- Frequently filtered or joined JSON properties `MUST` graduate to first-class columns or generated columns when query plans, integrity, or statistics require it.
- Large JSONB/TEXT/BYTEA request, response, snapshot, or metadata values on high-volume fact, log, trace, usage, event, or runtime tables `MUST` follow section 13.1 large-payload separation; TOAST storage is an engine implementation detail, not permission to leave payload columns on the hot list/statistics row.

### 13.1 Large Payload, Snapshot, And High-Volume Detail Separation

PostgreSQL stores variable-length values inline until they cross the TOAST threshold and may
compress or move them out of line. TOAST protects ordinary row width, but it does not prevent a
query from detoasting, decompressing, transferring, or parsing a payload; nor does it remove wide
rows from heap, WAL, autovacuum, or cache pressure. High-volume product tables therefore `MUST`
separate large payloads and snapshots from hot rows by design, not rely on TOAST as the schema
architecture.

#### 13.1.1 Classification And Trigger

A column is a **large payload/snapshot column** when one or more apply:

- it is logical `json`, `text`, `binary`, or an unbounded array/object that can exceed
  approximately 2 KiB in normal production rows;
- it stores request input, response output, provider payload, prompt/message/transcript content,
  rendering/export document, tool payload, error body, or attachment content;
- it stores an immutable policy, pricing, tax, attribution, routing, permission, or provider
  snapshot;
- it stores free-form metadata used as an extension bag rather than a small bounded envelope; or
- it is not required by the primary list projection, list filter, sort key, join key, aggregate,
  or integrity check of the owning table.

Every L2/L3 high-volume fact, event, usage, request-trace, request-log, runtime-invocation, chat,
message, notification, job, audit, and webhook table `MUST` classify its columns against these
triggers in the module contract/schema registry. A table containing a large payload column `MUST`
either isolate it as described below or document the resolved row-width/payload bound and measured
query-plan evidence proving the hot path never detoasts or parses it. Tables with no such column are
unaffected.

#### 13.1.2 Physical Model

Rules:

- The **hot row** keeps identity, tenant/organization/subject scope, lifecycle status, timestamps,
  idempotency/fingerprint fields, constraints, and every **typed scalar** needed by list, search,
  sort, join, aggregation, statistics, or integrity checks.
- Large payload/snapshot columns `MUST` live in a dedicated **detail side table** (for example
  `<hot>_detail` or `<hot>_payload`) or a normalized child table when multiple rows naturally
  exist. One aggregate `MUST` use one cohesive side row; splitting each JSON key into its own
  table or EAV column table is forbidden unless a separate multi-row domain relationship requires
  it.
- A 1:1 side table `MUST` key on the parent identity (`<parent>_id` primary key, or the parent's
  composite scoped key) and carry `tenant_id` and `organization_id` (`NOT NULL`, sentinel `0`),
  plus `user_id`/owner scope when the parent is user-scoped. It `MUST` enforce the same scope
  `CHECK` and tenant/organization isolation rules as the parent (`section 16`).
- The side table and hot row `MUST` share one lifecycle. A local same-module aggregate `SHOULD`
  declare a foreign key with `ON DELETE CASCADE`; where cross-module or table-ownership rules
  prevent a foreign key, deletion and retention `MUST` remove both rows in one atomic statement or
  one transaction and `MUST` not leave orphan detail rows.
- Detail tables `SHOULD` define only the primary-key lookup plus declared scope/list access
  indexes. They `MUST NOT` index the whole payload with a blanket GIN/B-tree index; a JSONB GIN or
  expression index is allowed only for a named query contract with measured selectivity and
  bounded query cost (`section 10`).
- List and statistics queries `MUST NOT` join the 1:1 detail table. Only the single-record detail
  endpoint, exact audit/export path, or a page-bounded explicit detail read may join it by parent
  key and scope.
- Detail payloads carry schema/version and bounded-size rules. A payload column `MUST` have a
  declared maximum UTF-8 byte budget enforced before JSON parsing on the write boundary; invalid
  or oversized payloads fail closed rather than being parsed, truncated silently, or stored as
  unbounded poison data.

#### 13.1.3 Scalar Promotion And Snapshot Discipline

A snapshot is an audit/evidence copy, not a query index. Rules:

- Every field used by list filtering, search, sorting, joining, grouping, aggregation, statistics,
  or reporting `MUST` be a first-class typed scalar column (or a maintained rollup/read model with
  declared freshness/rebuild). Extracting it from JSON in ordinary runtime SQL — for example
  `snapshot #>> '{...}'`, `metadata ->> 'key'`, or `jsonb_extract_path_text(...)` in a hot
  `SELECT`, `WHERE`, `JOIN`, `GROUP BY`, or `ORDER BY` — is forbidden on list and statistics paths.
- When a snapshot already exists and its fields are needed, add typed scalar columns to the hot
  row and populate them at write time from the same validated domain value as the snapshot.
  `MUST` backfill existing rows from the snapshot in a deterministic migration, validate parsed
  values, and quarantine or fail closed on unparseable historical values instead of silently
  defaulting.
- Scalar projections `MUST` remain consistent with the snapshot on insert and idempotent replay.
  A replay or conflict check that compares a snapshot `MUST` also validate derived scalar
  columns or prove they are deterministically derived from the same immutable command.
- A snapshot column remains bounded and schema-versioned in the detail table; it `MUST NOT` be
  used as the sole storage for identity, tenant/owner, status, money, idempotency, lifecycle, or
  high-frequency query fields (`section 13`, `DB040`).

#### 13.1.4 Read-Path Rules

Rules:

- List, search, summary, reporting, and statistics queries `MUST` project explicit columns from
  hot rows (or an approved maintained read model). `SELECT *` on a payload-bearing table is
  forbidden.
- Resolve the bounded keyset/page before joins. The page query `MUST` join parent rows and only
  then join dimensions/usage/rollups for at most the page cardinality; it `MUST NOT` sort,
  aggregate, or scan the history of wide rows before `LIMIT`.
- The list SQL `MUST NOT` select, filter, sort, group, aggregate, or compute `length()`/hash/JSON
  extraction over a large payload column. It `MUST NOT` depend on TOAST out-of-line storage to
  hide the cost. If a legacy API requires a payload preview in a list, the contract `MUST` declare
  it explicitly, bound its byte length, and provide measured query-plan evidence; the default
  optimization is a separate detail/subresource read.
- A detail endpoint `MUST` fetch one record by primary key plus resolved tenant/organization (and
  user/owner) scope; it `MUST NOT` widen a detail lookup to a list scan. The detail join `MUST`
  carry the exact scope predicates, not only the parent id.
- Administration panels and dashboards share the same rule: summary cards, tables, and exports
  read scalar columns or maintained aggregates, never the payload side table.
- A read path `MUST` fail closed or expose an explicit unavailable state when a required side
  table or scalar projection is missing; it `MUST NOT` silently fall back to parsing a legacy main
  payload column after the compatibility window, because that fallback reintroduces the scan the
  separation was designed to remove.

#### 13.1.5 Write And Lifecycle Rules

Rules:

- Create/update/complete operations `MUST` write the hot row and its detail row in the same
  database transaction. Detail failure rolls back the main write; no operation leaves a main row
  without its required detail row.
- Status, settlement, counter, and other scalar-only transitions `MUST` update the hot row only.
  They `MUST NOT` rewrite the payload/detail row, which preserves HOT-update opportunity, avoids
  unnecessary TOAST rewrites, and keeps autovacuum/WAL cost proportional to the changed facts.
- Upserts and idempotent replay `MUST` use the same conflict identity for both rows, keep detail
  updates deterministic, and preserve the immutable snapshot/payload once the aggregate is
  settled or frozen unless an explicit audited adjustment path exists.
- Retention, soft-delete purge, and legal-hold cleanup `MUST` cover the hot row and side table
  atomically or through a verified same-transaction batch/Cascade. Batch deletion `SHOULD` use a
  single bounded CTE/statement per batch instead of scanning the same predicate twice.
- Column ordering, fillfactor, autovacuum thresholds, or partial indexes tuned for a hot table
  `SHOULD` be based on measured bloat/update evidence; they `MUST NOT` be added as undocumented
  defaults. Monitoring `MUST` track heap, TOAST, index bloat, dead tuples, and vacuum freshness
  for the hot and detail tables.

#### 13.1.6 Expand, Backfill, Read Cutover, And Contract

Payload separation is a schema evolution, not an in-place column shuffle. The required sequence:

1. **Expand**: create the scoped detail table and add nullable/default-safe scalar columns; keep
   legacy payload columns and existing readers working. Author the schema-registry, baseline, and
   migration metadata together.
2. **Backfill**: copy existing payloads/snapshots into detail rows and derive scalar projections in
   deterministic, resumable, bounded chunks; validate row counts, checksums, scope columns, and
   parse failures. Backfill must tolerate retries and must not use one unbounded transaction on
   large tables.
3. **Dual-write**: write hot row, scalar projections, and detail row in the same transaction during
   the compatibility window. Keep replay/idempotency tests proving both copies agree.
4. **Read cutover**: switch list/statistics projections to typed scalars and detail endpoints to
   the detail table; remove `SELECT *`, JSON extraction, and detail joins from hot list/stat SQL;
   readiness must fail closed when required tables/columns are absent.
5. **Contract**: after the declared compatibility window and verification that no writer, reader,
   CDC consumer, warehouse export, or index uses the legacy payload column, drop the legacy large
   columns and obsolete indexes in a reviewed forward migration. Never retain the legacy wide
   column on the hot table as a permanent runtime fallback.

Compatibility reads of legacy columns are allowed only in bounded migration/repair tooling or a
declared temporary rollout path with a removal milestone. A runtime read path that still parses
the legacy main-table payload after cutover is non-compliant.

#### 13.1.7 Performance Evidence And Tests

Rules:

- The design record `MUST` include expected row width, payload size distribution and hard byte
  budget, write/update rate, retention, and list/statistics p95 budget. High-volume tables `MUST`
  record heap/index/TOAST growth expectations and the expected impact of detail-row write
  amplification.
- Before release, representative PostgreSQL evidence `MUST` include `EXPLAIN (ANALYZE, BUFFERS,
  FORMAT JSON)` for default list, detail, summary, and statistics queries showing bounded rows
  scanned, no payload detoast/parse in list/stat plans, acceptable buffer reads, and no sort/hash
  spill beyond the declared budget. Record heap/TOAST/index sizes and vacuum freshness before and
  after the change; exact planner node shapes are not pinned as brittle tests.
- Repository SQL contract tests `MUST` assert the generated list/statistics SQL does not project
  or filter on payload/snapshot columns, does not `SELECT *` from payload-bearing tables, joins
  detail rows only for page-bounded detail reads with tenant/organization scope, and writes/updates
  detail rows transactionally. Tests `MUST` cover both `TENANT` (`organization_id = 0`) and
  `ORGANIZATION` (positive org) detail isolation, idempotent replay, and retention cleanup.
- Payload-size, missing-detail, and over-budget cases `MUST` have fail-closed tests. The threshold
  for moving a column is a design rule; measured evidence may justify a stricter bound but never a
  weaker one without an approved, dated exception.

#### 13.1.8 Industry Practice Alignment

The following established database-performance practices are normative in SDKWork form:

| Industry practice | SDKWork rule |
| --- | --- |
| PostgreSQL TOAST/out-of-line storage and wide-row pressure | TOAST is allocation behavior, not query isolation; hot rows keep typed scalars active, and large bodies/snapshots move to `*_detail`/`*_payload` rows (`13.1.2`). |
| Vertical partitioning / problem-oriented table splitting | One cohesive payload side row per aggregate, keyed by parent identity and scoped by tenant/organization; no per-key EAV fragmentation (`13.1.2`). |
| Projection pushdown / covering-read design | Lists and statistics project explicit narrow columns; no `SELECT *`, no payload columns, and no wide covering indexes (`13.1.4`, `20.5`). |
| Denormalized query columns over JSON extraction | Every filter/sort/join/aggregate/report field is a typed scalar column populated at write/backfill; runtime JSON extraction on the hot path is forbidden (`13.1.3`). |
| Keyset pagination and page-before-join execution | Resolve bounded page IDs first, then join dimensions/rollups for at most the page; never sort/aggregate history before `LIMIT` (`13.1.4`, `20.5`). |
| HOT updates, fillfactor, and autovacuum/WAL control | Scalar-only settlement/status transitions update only the hot row and never rewrite payload rows; tuning is measured and documented, not presumed (`13.1.5`, `13.1.7`). |
| Online expand/backfill/dual-write/read-cutover/contract migrations | Payload separation always follows the staged sequence; bounded resumable backfill; no permanent legacy-column read fallback (`13.1.6`). |
| Hot/cold lifecycle and retention isolation | Hot/list rows and payload detail rows share scope and atomic deletion; cold/archive retention keeps full payloads with explicit read paths (`23`). |
| Query-plan and storage observability | Representative PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, heap/TOAST/index size, bloat, vacuum freshness, and `pg_stat_statements` evidence back release claims (`13.1.7`, `35`). |
| Contract tests pinning SQL shape, not planner trees | Repository SQL contract tests assert projection exclusion, page-bounded join, scope binding, transactional detail writes, and retention cleanup; plan evidence is reviewed rather than pinned to exact node trees (`13.1.7`, `TEST_SPEC.md`). |

## 14. Money, Measurement, And Precision

Rules:

- Money fields `MUST` store amount and currency. Currency `SHOULD` follow ISO 4217 unless a domain-specific unit is documented.
- Money fields `MUST` store integer minor units (the currency's smallest indivisible unit, for example `fen` for `CNY` and `cent` for `USD`). They `MUST NOT` store major units, and `MUST NOT` store a floating-point amount in any unit.
- The minor-unit exponent is derived from a single registered currency table (`minorUnitExponent(currency)`), never from a per-table literal. A zero-decimal currency such as `JPY` or `KRW` makes any hardcoded `/ 100` conversion wrong.
- Decimal precision, scale, rounding mode, tax basis, discount basis, and exchange-rate source `MUST` be documented for financial tables.
- Usage, quota, token, point, and unit balances `MUST` document unit, precision, reset or settlement semantics, and overflow behavior.
- A balance or quota stored in a finer internal unit than its displayed unit `MUST` declare the scale relationship (for example `1 point = 1e6 micro`) in the schema, migration, or owning spec — not only in application code.
- How the stored unit reaches the API and the UI is governed by `API_SPEC.md` section 13.2. Storage and transport `MUST NOT` disagree on the unit: a column in minor units surfaced as major units, or a micro-unit balance surfaced as whole units, is a defect in one of the two layers and `MUST` be resolved rather than compensated for downstream.
- Rounding `MUST NOT` occur on write. Stored minor-unit values are exact; rounding belongs to the display boundary only.

## 15. Time Standard

Rules:

- Runtime timestamps `MUST` use UTC semantics.
- API/SDK timestamp values `MUST` serialize as ISO 8601 UTC strings unless a specific external protocol says otherwise.
- Timezone-specific business dates `MUST` store both the date and the timezone or business calendar when required.
- Expiration, TTL, and legal-retention logic `MUST` define clock source, grace period, and cleanup ownership.

## 16. Multi-Tenant And Permission Filtering

Rules:

- Access-control predicates `MUST` be derived from trusted request context, not client-writable table fields or request bodies.
- Ordinary runtime SQL that reads or mutates an organization-scoped table `MUST` bind both `tenant_id` and `organization_id` from typed trusted context. Inserts `MUST` bind both columns; reads, updates, and deletes `MUST` constrain both predicates in the database operation before rows are returned or changed.
- The bound `organization_id` is the access-token scope: `0` for a tenant-level access token and the extracted organization id for an organization-level access token (`API_SPEC.md` section 10.4). `organization_id = 0` is the tenant-global bucket of the verified tenant: it is the tenant-level scope for a `TENANT` login and is not a per-user private scope. It is not a default fallback for an `ORGANIZATION` login. A tenant-level request `MUST NOT` widen the predicate to match non-zero organization rows. An organization-level request `MUST NOT` treat the sentinel row as a fallback except through an explicitly declared, allowlisted fallback under `API_SPEC.md` section 10.4.2 (payment, storage, SMS, email, model pricing, base data, system role catalog). Routing resources such as account groups, upstream accounts, credentials, membership, quotas, and permission grants or role bindings are never allowlisted; the system role catalog exception covers only platform-defined role definitions and their own permission/menu mapping rows, read through an organization-scoped binding. A resolved tenant-level scope is not a missing IAM organization context; the tenant-level binding is `organization_id = 0` alone.
- Default SQL for an organization-scoped operation `MUST` use the exact organization scope
  (`organization_id = $n`) and `MUST NOT` use `organization_id IN ($n, 0)` or
  `organization_id = $n OR organization_id = 0`. An allowlisted fallback declaration in the
  owning module contract `MUST` name the operation/resource, the allowlist domain, the lookup
  direction (organization tier first, tenant-global tier only when no organization row
  applies), and read-only versus write behavior. A comment, helper name, or table name is not
  a declaration. Writes to tenant-global rows from an organization login require a separately
  declared tenant-global administration operation and permission. A declared read-only tenant
  catalog or tenant-shared asset contract follows section 16.4 with its own explicit tables and
  predicates; it is never an undeclared widening of an ordinary organization-scoped CRUD query.
- Payment, sellable-definition, settlement, refund, and purchased-asset persistence follows
  `PAYMENT_SCOPE_SPEC.md`. Sellable rows (products, SKUs, packages, plans, Token Plans, prices,
  fees, discounts, and entitlement definitions) declare tenant-global (`organization_id = 0`)
  or organization-owned (positive `organization_id`) data ownership. Payment records are
  partitioned by payment owner (`0` for a `TENANT` payment, the owning organization id for an
  `ORGANIZATION` payment), and every order/payment/refund/settlement snapshot records the
  payment owner, data owner, configuration owner (including fallback), settlement beneficiary,
  and asset owner. Purchased assets, entitlements, quotas, balances, and ledger entries bind
  the snapshot asset owner; no query, settlement posting, refund, ledger entry, worker claim,
  or reconciliation aggregate may mix tenant-global and organization payment/asset partitions.
- Open-api credential-record scope follows the same binding: for `api-key` and `oauth` profiles, bind `tenant_id` and `organization_id` from the validated `iam_api_key` or token/session record (`API_SPEC.md` section 10.5, `IAM_SPEC.md` section 5.3.1). A record `organization_id = 0` binds the sentinel; a non-zero record binds that organization; neither may be widened, defaulted, or re-derived from a request field.
- Credential lookup tables `MUST` support one indexed global lookup before tenant scoping: `iam_api_key` and equivalent tenant-local tables require a unique lookup handle index (`lookup_id`, an embedded key id, or a unique `key_hash`) plus a tenant-leading access index on `(tenant_id, organization_id, status)`. Lookup `MUST NOT` scan all tenants or probe tenant stores until one matches.
- Database initialization, migration seed, tenant provisioning, and development reset `MUST` write the same resolved scope: the sentinel `0` for tenant-level initialization and the extracted organization id for organization-level initialization (`DATABASE_FRAMEWORK_SPEC.md` section 6.2.1).
- Joins, CTEs, subqueries, aggregate replay, background workers, and batch paths do not weaken the scope rule. Every organization-scoped table reference that can expand the visible or mutable row set `MUST` remain tenant- and organization-bounded.
- Cross-organization system operations `MUST` be exposed as explicitly typed operations rather than generic repository methods. Each operation `MUST` have an independently authorized service or worker identity, a fixed and bounded SQL shape, an audit record or security-grade operational event, and repository-local machine-contract ownership. It `MUST NOT` be reachable from ordinary user/API query paths.
- Repository-local machine contracts `MUST` inventory organization-scoped tables and every approved cross-organization operation. An operation marker, SQL comment, method name, or static-check suppression is never authorization and `MUST NOT` create an open-ended allowlist.
- Static repository isolation gates `MUST` fail on every unscoped executable statement, unknown operation marker, or SQL shape outside the exact repository-local contract. The release threshold is zero unresolved violations; known-debt allowances are forbidden for pre-launch and commercial releases.
- Platform-level cross-tenant queries `MUST` require explicit admin/service authorization and audit evidence.
- Permission, role, and ABAC condition fields used by policies `MUST` be first-class indexed columns when they affect online access.
- Tests `MUST` cover cross-tenant and cross-user denial cases for security-sensitive repositories.
- PostgreSQL Row Level Security `SHOULD` be used as defense in depth for high-risk shared tables when request/session context can be set safely. RLS policy, `BYPASSRLS` ownership, connection-pool context reset, migrations, background jobs, and negative tests `MUST` be explicit.
- Runtime roles `MUST NOT` own application tables or have `BYPASSRLS`, superuser, database-create, role-create, or schema-create privileges unless a narrower capability is technically impossible and governed.
- Client-local SQLite filters are UX and data-minimization controls only; they are not a server authorization boundary.

### 16.1 Tenant-Organization Hierarchy And Login Scope

SDKWork implements multi-tenant data as one authoritative workspace schema (`section 3.3`) with a
strict tenant-to-organization hierarchy:

```text
platform
  └─ tenant (tenant_id = T, positive)
       ├─ tenant-global data (tenant_id = T, organization_id = 0)
       └─ organization O (organization_id > 0, belongs to exactly T)
            └─ organization-owned data (tenant_id = T, organization_id = O)
```

Rules:

- A tenant has many organizations. Every organization belongs to exactly one tenant; a
  membership, role binding, organization tree node, and all organization-owned business data
  carry that same `tenant_id`. An organization row or reference that crosses tenants is
  invalid and `MUST` fail closed.
- `organization_id = 0` is a reserved tenant-global sentinel and `MUST NOT` be allocated to, or
  stored as, a real organization. Real organizations use positive ids from the approved ID
  provider (`SUBJECT_ID_SPEC.md`).
- An IAM user may hold memberships in several organizations of a tenant and may still enter
  with a personal `TENANT` login. Login scope is a property of the session/token, not of the
  user profile:
  - `TENANT` login resolves `login_scope = TENANT`, `organization_id = 0`, and operates on
    tenant-global rows (`organization_id = 0`) plus user-private rows keyed by `user_id` inside
    the verified tenant. It is tenant-level isolation, not a platform administrator and not a
    view over all organizations.
  - `ORGANIZATION` login resolves `login_scope = ORGANIZATION`, `organization_id = O > 0`,
    verifies active membership of the user in organization `O` within tenant `T`, and operates
    on that organization's rows inside tenant `T`.
- Every protected operation works in both login scopes unless its contract is explicitly bound
  to one non-zero organization (for example organization directory/tree, organization
  membership, or an organization-targeted administration operation). A `TENANT` token calling
  an organization-bound operation `MUST` fail with `40304` rather than degrade to tenant data or
  select an organization.
- An `ORGANIZATION` login never gains another organization's rows, a tenant-global row outside
  a declared contract, or another tenant's rows. Missing organization context is never treated
  as `0` or "all organizations".
- Scope is derived once at the framework boundary from verified credentials, never from route,
  host, application mode, membership list, request body, query, header, cookie, cached UI
  state, or deployment default (`API_SPEC.md` sections 10.4-10.6, `IAM_SPEC.md` section 5.1,
  `SUBJECT_ID_SPEC.md` section 2).
- A login-context or organization switch issues new tokens with the new scope. Cached scope,
  owner, price, entitlement, and list state from the previous session `MUST` be discarded;
  requests cannot be replayed under the old scope.

### 16.2 CRUD Scope Matrix

The following matrix is normative for every business table that carries organization scope.
It applies to ordinary repositories, services, handlers, consumers, scheduled jobs, and
generated query code.

| Operation | `TENANT` login (`organization_id = 0`) | `ORGANIZATION` login (`organization_id = O > 0`) |
| --- | --- | --- |
| Create / INSERT | Use tenant-global owner `0`; bind `tenant_id = T`; never create a non-zero organization row except through a separately authorized administration operation. | Bind `tenant_id = T` and `organization_id = O`; reject or ignore client-supplied tenant/organization/owner; never create an `organization_id = 0` row. |
| Retrieve / GET | `WHERE tenant_id = T AND organization_id = 0 AND id = ...`; an organization-owned id is not readable and fails with the standard not-found/scope error. | `WHERE tenant_id = T AND organization_id = O AND id = ...`; another organization's or tenant-global row is denied unless the resource is governed by `section 16.4`. |
| List / search / count / aggregate / export | Bind `tenant_id = T` and `organization_id = 0`. Do not union organization rows. Only a registered, read-only cross-scope analytics read model (`API_SPEC.md` section 10.4.1) may aggregate the verified tenant's organizations. | Bind `tenant_id = T` and `organization_id = O`. No default union with `0` or another organization. A declared read-only fallback/catalog/shared contract may read the named tenant-global resource only; it never widens the default list. |
| Update / PATCH | Update only a row matching `id`, `tenant_id = T`, `organization_id = 0`; never update, re-own, or delete a non-zero organization row. | Update only a row matching `id`, `tenant_id = T`, `organization_id = O`; tenant-global rows are read-only, and ownership columns cannot be changed by ordinary update. |
| Delete / archive / restore | Only `(T, 0)` rows. Restore returns to `(T, 0)`. | Only `(T, O)` rows. Restore returns to `(T, O)`. Tenant-global deletion requires a separately declared tenant-global administration operation. |
| Command / bulk / import / async job | Command target, job record, idempotency key, and all written rows are scoped to `(T, 0)`. An import may not mix owner partitions. | Command target, job record, idempotency key, and all written rows are scoped to `(T, O)`. An import may not create or update `0` or another organization's rows. |
| Worker / retry / webhook / compensation | Worker claim carries explicit `(T, 0)` partition; it never treats `0` as "all partitions". | Worker claim carries explicit `(T, O)` partition from the persisted owner snapshot; it never re-derives owner from the current session or defaults an unset owner to `0`. |
| Cross-scope admin / platform operation | May address a target organization only through a separately declared, permission-checked, typed operation with audit; it is not ordinary CRUD. | May address another owner only through the same separately declared typed operation; ordinary organization CRUD never reaches it. |

Rules:

- Every INSERT `MUST` list and bind owner columns explicitly; defaults exist only as schema
  safety, never as a substitute for resolved scope. `organization_id` is always `NOT NULL`.
- Every `UPDATE` and `DELETE` `MUST` include the exact scope predicates in the same statement
  as `id` (or the declared unique key), use bounded row count, and map zero affected rows to
  not-found/denied without a post-fetch authorization check.
- Every read predicate is applied in SQL before rows are returned. Loading rows first and
  filtering in service memory is forbidden. Joins, CTEs, subqueries, and aggregates bind the
  matching `tenant_id` and owner for every organization-scoped table they reference.
- A client-supplied `tenant_id`, `organization_id`, `owner_type`, `owner_id`, or equivalent
  selector is never written as owner. It is either rejected or ignored as a request-context
  selector; a target resource id is authorized against resolved scope and mismatch fails with
  `40304` (`API_SPEC.md` section 10.4).
- An ordinary list or aggregate never mixes `organization_id = 0` and non-zero rows. The
  exceptions are only the registered analytics read models (`API_SPEC.md` section 10.4.1), a
  declared read-only tenant-global fallback/catalog read (`section 16.4`), and an explicitly
  declared typed tenant-shared asset contract.
- Soft-delete visibility, restore, and uniqueness `MUST` follow the same owner predicate.
  A deleted tenant-global row is not restorable by an organization login, and vice versa.
- Scope mismatch uses the standard API scope error (`40304`), or an honest not-found/unavailable
  state where the contract requires resource hiding; it never becomes an empty success that
  hides a widened or downgraded query.

Scope binding examples:

```sql
-- TENANT login: resolved organization scope = 0
INSERT INTO commerce_goods (id, tenant_id, organization_id, ...)
VALUES (:id, :tenant_id, 0, ...);

SELECT ... FROM commerce_goods
WHERE tenant_id = :tenant_id AND organization_id = 0 AND id = :id;

UPDATE commerce_goods SET title = :title, version = version + 1
WHERE id = :id AND tenant_id = :tenant_id AND organization_id = 0 AND version = :version;

-- ORGANIZATION login: resolved organization scope = O > 0
INSERT INTO commerce_goods (id, tenant_id, organization_id, ...)
VALUES (:id, :tenant_id, :organization_id, ...);

SELECT ... FROM commerce_goods
WHERE tenant_id = :tenant_id AND organization_id = :organization_id AND id = :id;

UPDATE commerce_goods SET title = :title, version = version + 1
WHERE id = :id AND tenant_id = :tenant_id AND organization_id = :organization_id
  AND version = :version;
```

### 16.3 Owner Attribution For Business Objects, Products, And Goods

Every owned business object — including products, merchandise/goods, SKUs, price books,
product media bindings, stock/inventory lots, campaigns, subscription definitions, Token Plan
definitions, and entitlement definitions — `MUST` declare its owner plane in first-class
columns:

- `tenant_id` is always the outer tenant boundary.
- `organization_id = 0` means **tenant-owned** (tenant-global) data owned by the verified tenant
  as a whole.
- A positive `organization_id = O` means **organization-owned** data owned exclusively by
  organization `O` inside the verified tenant.
- When a row also carries `owner_type`/`owner_id`, those columns `MUST` agree with
  `organization_id` (`TENANT` requires `0`; `ORGANIZATION` requires `owner_id = organization_id`),
  and `owner_id` for a user-owned row is the user id inside that tenant/organization partition.
  `created_by`/`updated_by` are audit only and never become owner.

Rules:

- Ownership is set at creation from verified scope (`TENANT` login -> `0`, `ORGANIZATION`
  login -> `O`) or by an authorized server-side provisioning operation. It `MUST NOT` be
  inferred from the creator's role, the current UI route, a request selector, a default or
  first organization, an existing row's copy, or an environment/seed default.
- Owner columns are immutable under ordinary CRUD. A PATCH/PUT cannot change `tenant_id`,
  `organization_id`, `owner_type`, or `owner_id`. Re-owning requires an explicit typed transfer
  operation recording source owner, target owner, actor, permission, reason, idempotency key,
  audit event, and a transaction that keeps child/related rows consistent; historical orders
  and payment snapshots keep the owner recorded at purchase time.
- Tenant-owned product/goods data is created, read, updated, and deleted by the `TENANT` login
  at `(T, 0)`. An `ORGANIZATION` login `MUST NOT` update, delete, re-own, or mutate it in
  place; it may read only published tenant-global sellable definitions through the declared
  read-only catalog contract in `section 16.4` and `PAYMENT_SCOPE_SPEC.md` section 3.
- Organization-owned product/goods data is visible and mutable only inside its owning
  organization `(T, O)`. A `TENANT` login and another organization `MUST NOT` read, list,
  search, update, delete, or purchase it unless a separately declared platform/cross-organization
  administration operation authorizes that exact target.
- Child and related rows — SKU, image/media binding, price, inventory lot, stock move, category
  binding, tag, attribute, revision — `MUST` carry the same `(tenant_id, organization_id)`
  owner (or be constrained by a composite ownership foreign key to the parent) so no child row
  can be attached across owners. Product/goods ownership is never reconstructed only by a
  join that could be widened.
- Business codes, slugs, and names that are unique per owner `MUST` use owner-inclusive unique
  constraints such as `(tenant_id, organization_id, code)` rather than a global uniqueness
  rule that lets one owner's value block or collide with another's. Platform-global seeds are
  the only rows allowed at `(tenant_id = 0, organization_id = 0)` and are never mixed with
  tenant product data.
- Establishing a listing, publishing a catalog entry, adding a product to a cart, creating a
  subscription, delivering an entitlement, or fulfilling an order `MUST NOT` transfer
  product/goods ownership. The order/payment snapshot records the product/data owner separately
  from the payment owner and delivered asset owner (`PAYMENT_SCOPE_SPEC.md`).
- A public or marketplace audience is an explicitly typed read projection over published rows
  only. It never turns a generic repository into a cross-owner query, never exposes drafts,
  internal prices, stock, credentials, or unpublished organization data, and never makes the
  projection the owner of the underlying row.
- Product/goods owner columns `MUST` be indexed for their list/search path, normally
  `(tenant_id, organization_id, status, updated_at, id)`, and `owner_type`/`owner_id` when
  used for catalog ownership queries.

### 16.4 Declared Tenant-Global Reads, Tenant-Shared Plans, And Assets

An `ORGANIZATION` login may legitimately need data owned by the current tenant. That need is
never satisfied by adding `OR organization_id = 0` to an ordinary query. It is satisfied by
exactly one of the following typed contracts:

1. **Declared read-only tenant-global fallback.** The closed allowlist in `API_SPEC.md` section
   10.4.2 (payment configuration/catalog, storage, SMS, email, model pricing, base data, system
   role catalog) may read a single tenant-global row `(tenant_id = T, organization_id = 0)` only
   when the organization tier has no applicable row, for the named operation/resource, under a
   machine declaration (`organization-global-fallback.json`), and only read-only. It never
   authorizes writes, ownership, asset spending, or a generic repository widen.
2. **Declared read-only tenant-global sellable catalog and purchase of a tenant plan.** A
   tenant owns product, package, plan, or Token Plan definitions at `(T, 0)`. An organization
   login may read published tenant-global sellable definitions through an explicitly declared
   read-only catalog contract (`API_SPEC.md` section 10.4.2.2, `PAYMENT_SCOPE_SPEC.md`)
   without mutating or re-owning them. When the organization login buys a tenant-global
   subscription or Token Plan, the purchase snapshot distinguishes:
   - **data owner** = tenant (`0`) for the definition;
   - **payment owner** = the buying organization (`O`) for order, payment, refund, and
     settlement records;
   - **configuration owner** = tenant-global payment configuration (`0`) because resolution
     starts from the data owner;
   - **asset owner** = the buying organization `O` only where the definition declares an
     organization beneficiary admitted by `PAYMENT_SCOPE_SPEC.md` section 2, never a client
     field. A tenant-global definition whose declared beneficiary is `TENANT` or `USER` is not
     purchased by an organization login as an organization asset.
   The resulting purchased subscription/entitlement/token balance is recorded at the declared
   asset owner. Buying a tenant plan does not turn the tenant's definition into an
   organization-owned row and does not credit the tenant-global asset partition unless the
   definition declares a tenant beneficiary.
3. **Typed tenant-shared asset allocation or usage grant.** A tenant-owned purchased asset,
   subscription, Token Plan, quota, or balance at `(T, 0)` is not implicitly visible or
   spendable by an organization login. To let an organization use it, create an explicit
   tenant-shared grant/allocation record (or typed transfer):
   - the source asset/subscription stays owned by the tenant at `(T, 0)` unless an explicit
     transfer moves ownership;
   - the grant row carries `tenant_id = T`, the source owner (`organization_id = 0` or the
     declared source owner), `consumer_organization_id = O > 0`, granted quota/limit, validity
     period, status, policy, grantor, idempotency key, and audit fields;
   - every consumption writes an owner-attributed usage/ledger record containing source owner,
     consumer organization, amount/unit, idempotency key, and time; source balance is decremented
     atomically with the usage record in one transaction using a conditional update or lock, so
     concurrent organizations cannot overspend a shared grant;
   - the organization login reads only grant rows for `consumer_organization_id = O` and
     consumes through the grant service; it never queries or updates the tenant asset,
     subscription, order, or ledger row directly and never runs `organization_id IN (O, 0)` on
     those tables;
   - revoking or expiring a grant stops new consumption immediately while historical usage and
     audit remain; an allocated grant never silently becomes organization-owned assets;
   - when ownership must actually move to the organization, use the explicit typed transfer
     operation with both owners, reversal/adjustment records for the source and destination
     ledgers, and an audit event. No request path rewrites `organization_id` on the source row.

Additional rules:

- Product/definition ownership, purchase/subscription ownership, payment ownership, and
  consumer organization are distinct facts. They `MUST` be stored separately in the schema and
  copied into immutable order/payment snapshots; one column never stands in for another.
- Tenant-shared grants, allocations, and usage ledgers are first-class tables with owner and
  consumer columns, not JSON blobs on the asset row. They are subject to the same `NOT NULL`
  and owner-inclusive key/index rules as other tenant/org data.
- A tenant-level configuration or catalog row read by an organization login under this section
  is read-only. Writing, deleting, activating, or re-owning it requires a separately declared
  tenant-global administration operation and permission; a read grant never grants write.
- The platform-global tier `(tenant_id = 0, organization_id = 0)` is separate from tenant-global
  `(T, 0)` and is never returned to an ordinary tenant or organization CRUD query.

### 16.5 Cross-Scope Integrity, Keys, And Scope Propagation

Rules:

- Every table carrying `tenant_id` and `organization_id` declares both columns `NOT NULL` and
  the module contract classifies the table (`section 26.1`). Nullable owner columns are a
  contract violation.
- Unique constraints, business keys, provider trade ids, external-event ids, idempotency
  circuits, webhook lookup keys, and soft-delete uniqueness `MUST` include the owning
  `(tenant_id, organization_id)` scope where the resource is tenant/org-scoped. A globally
  unique value is admitted only for a platform-global seed or an explicitly declared global
  external protocol, never to make cross-owner collisions silently prevent one owner's write.
- Parent-child references on owned aggregates `MUST` preserve the owner. Use composite
  uniqueness `(tenant_id, organization_id, id)` on the parent and composite ownership
  references (or equivalent enforced constraints) on the child. Cross-owner relations are
  explicit typed relation rows carrying both owners, permission checks, and audit; a bare
  foreign key or join by id alone is not allowed to bridge owners.
- Joins, CTEs, subqueries, upserts, conflict checks, counts, aggregates, and `RETURNING`
  clauses `MUST` filter every referenced tenant/org table with its tenant and owner scope. A
  join on `id` alone across owners is a leak even if the top-level result appears scoped.
- Scope `MUST` propagate into every derived and operational key: cache, rate-limit,
  idempotency, queue/stream partition, outbox/inbox event, webhook dedupe, search index,
  vector index, object-storage prefix, audit/security event, export, job claim, and lock key.
  A key that omits the owner can collide between tenant-global and organization data or between
  organizations.
- Workers, consumers, retries, compensation, and webhooks `MUST` persist and reuse the
  owner scope captured when work was created. They claim partitions explicitly (bounded
  enumeration of tenant and organization partitions where required); an unset, `None`, or
  default owner `MUST NOT` be translated to `0`, all organizations, or skipped silently.
- Search, cache, materialized views, and read models `MUST` preserve the same scope rules and
  be rebuildable from source rows without widening. A projection that drops owner columns or
  serves mixed-owner rows is a contract violation.
- One workspace schema (`section 3.3`) owns all owner partitions. A separate schema or
  database per organization inside one workspace deployment and request-time database switching
  are forbidden. Physical deployment isolation models `MUST` preserve the same predicates.
- PostgreSQL RLS `MAY` add defense in depth using both tenant and organization session
  settings, with per-transaction context reset on pooled connections, restricted bypass roles,
  migration/worker handling, and negative tests; RLS never replaces the explicit predicates.
- Indexes for organization-scoped queries normally lead with `(tenant_id, organization_id,
  ...)`; tenant-global tables lead with `tenant_id` and apply the declared owner/visibility
  gate. Query contracts, cursor fingerprints, and pagination tie-breakers include owner scope.

### 16.6 Scope Classification, Migration, And Verification

Rules:

- Every module contract and table registry entry `MUST` classify each table as
  **organization-scoped** or **tenant-global** (`section 26.1`), declare its owner columns and
  access gate, and list any declared fallback, catalog, or tenant-shared asset contract. A
  missing classification is treated as organization-scoped until the owner declares otherwise;
  silence never widens access.
- Legacy migration and backfill `MUST` classify tables and rows before changing constraints:
  - derive `tenant_id` and `organization_id` from explicit existing evidence or an approved
    ownership-transfer decision;
  - never guess `0`, a default organization, the first organization, the creator, or a
    template row; ambiguous rows fail closed into a quarantine/review path;
  - backfill in idempotent, resumable batches, validate counts/checksums, then add `NOT NULL`
    and composite constraints;
  - preserve historical order, payment, settlement, and entitlement snapshots from their
    recorded owner; later catalog/session changes do not rewrite them.
- Provisioning, seed, and initialization `MUST` write tenant-global rows at `(T, 0)` and
  organization rows at `(T, O)` from the resolved operation scope; platform-global seed rows
  use `(0, 0)` only from platform provisioning. Seed code never invents an owner from an
  environment default or an organization-independent template.
- Static gates `MUST` fail on undeclared `organization_id IN (:org, 0)`, `= :org OR = 0`,
  `tenant_id` widening to platform-global `0`, nullable/optional scope branches, missing
  `organization_id` columns on organization-scoped tables, nullable owner columns, or a
  tenant/org SQL shape outside a declared contract. The release threshold is zero unresolved
  violations (`tools/check-tenant-isolation-sql.mjs`, repository database contract checks).
- Tests `MUST` cover, for every scope-bearing resource: both `TENANT` and `ORGANIZATION` CRUD,
  positive own-scope access, negative cross-organization and cross-tenant access, tenant-global
  versus organization-owned visibility, product/goods owner attribution, tenant-global catalog
  purchase, tenant-shared asset allocation/consumption/revocation, worker/retry owner
  propagation, and migration/backfill classification. A repository that owns such tables `MUST`
  publish these cases or link to the shared conformance suite.

## 17. Idempotency And Consistency

Rules:

- Retriable create, payment, webhook, message delivery, outbox, and command operations `MUST` define idempotency behavior.
- A duplicate idempotency key with the same request fingerprint `SHOULD` return the original result or current operation state.
- A duplicate idempotency key with a different fingerprint `MUST` be rejected as a conflict.
- Outbox/inbox tables `SHOULD` include event version, aggregate id, payload hash, dispatch state, retry count, and next retry time.
- Cross-aggregate writes `SHOULD` use events, sagas, or explicit transaction boundaries with retry behavior.
- Every write workflow `MUST` declare its PostgreSQL transaction boundary and isolation expectation. `READ COMMITTED` is the default only when statement-level snapshots preserve the invariant; stronger isolation or explicit locking is required otherwise.
- Serializable transactions and deadlock victims `MUST` retry only the complete idempotent transaction on PostgreSQL SQLSTATE `40001` or `40P01`, with bounded jittered backoff and an attempt budget. Retrying an arbitrary failed statement inside an already-aborted transaction is forbidden.
- Lock acquisition order `MUST` be stable for multi-row/multi-table writes. A transaction `MUST NOT` hold database locks while performing remote HTTP/RPC calls, user interaction, long computation, or unbounded iteration.
- Optimistic writes `MUST` perform a conditional update such as `WHERE id = $id AND version = $expected`, increment the version atomically, and distinguish not-found from concurrency conflict without a race.
- Queue claimers `MAY` use `FOR UPDATE SKIP LOCKED` when at-least-once processing, lease expiry, retry, poison-message, fairness, and reconciliation semantics are declared. `SKIP LOCKED` is not a general consistency shortcut.
- PostgreSQL advisory locks `MAY` coordinate rare coarse-grained operations only when lock-key derivation, session/transaction scope, collision analysis, timeout, and crash release are documented. Durable business invariants still require durable state or constraints.
- Read-replica use `MUST` declare read-after-write behavior, acceptable lag, stale authorization risk, failover behavior, and primary-read escalation. Security, entitlement, and immediate post-write reads `MUST` use the primary unless the contract proves a safe alternative.
- Every application connection `MUST` apply bounded session guards: `statement_timeout`, `lock_timeout`, and `idle_in_transaction_session_timeout`. The values are workload-classified (interactive, batch, migration, maintenance) and `MUST NOT` be disabled for ordinary request paths.
- A transaction `MUST` be bounded in work and duration. Bulk updates/deletes `MUST` use deterministic batches (normally <= 1,000 rows or a measured equivalent), commit between batches, and remain idempotent/resumable; one transaction `MUST NOT` update or delete an unbounded tenant history.
- Cross-module or cross-service writes `MUST NOT` use distributed transactions/two-phase commit. Use a single-owner transaction plus an outbox/inbox, idempotent command, or saga with compensation and reconciliation (`EVENT_SPEC.md`).
- Lock acquisition order across tables and aggregate rows `MUST` be deterministic for multi-statement writes. `SELECT ... FOR UPDATE`/`SKIP LOCKED` is used only for a declared concurrency protocol, never as a substitute for constraints or idempotency.
- Long-running maintenance, backfill, vacuum, index build, or export work `MUST` run through an explicit job/worker with progress, cancellation, bounded resource settings, and alerting; it `MUST NOT` run inside a request transaction.
- A hopeless or stuck transaction `MUST` be terminated through the operational connection-control procedure, and the resulting retry `MUST` prove idempotency before resuming partial side effects.

## 18. Logs, Audit, And Ledger

Rules:

- Audit events `MUST` include actor, action, target, timestamp, trace id, and outcome when used for compliance or security.
- Ledger facts `MUST` be append-only or must use explicit reversal/adjustment records.
- Sensitive values such as passwords, tokens, private keys, verification codes, OAuth codes, and raw credentials `MUST NOT` be stored in logs, audit text, error messages, or unrestricted JSON blobs.
- Audit and ledger retention `MUST` align with privacy, legal hold, and regional requirements.

## 19. Security And Compliance

Rules:

- Sensitive columns `MUST` declare sensitivity, encryption, masking, retention, export, and access rules.
- High-sensitivity fields `SHOULD` use envelope encryption, tokenization, or an approved secret store when raw storage is not required.
- Data export paths `SHOULD` log actor, target, scope, reason, expiration, and destination.
- Data residency and cross-border synchronization `MUST` be reviewed for regulated data.
- Privacy deletion and retention workflows `MUST` document hard delete, anonymization, archive, and legal hold behavior.
- Database storage and backups `MUST` enforce encryption at rest (encrypted volume/managed encryption), TLS in transit for production connections, and encrypted backup artifacts whose keys are separated from the database credentials and access-controlled.
- Secret material — passwords, API keys, access/refresh tokens, private keys, verification codes, payment credentials, and provider secrets — `MUST NOT` be stored as recoverable plaintext in columns, JSON, indexes, audit rows, query hints, or backups. Store a salted modern password hash or encrypt/tokenize through the approved secret/crypto service with envelope encryption, authenticated encryption (AEAD), versioned key identifier, rotation, and revocation procedure.
- Searchable sensitive values `MUST` use a keyed HMAC/deterministic token or dedicated lookup column instead of reversible encryption or unsalted hashing; raw equality lookups on plaintext sensitive values are forbidden where the risk classification requires protection.
- Column-level encryption, tokenization, masking, or an approved secret store `MUST` be declared for `sensitive`/`regulated` columns where disk encryption alone does not meet the threat model (`SECURITY_SPEC.md`, `PRIVACY_SPEC.md`). Key rotation `MUST` be versioned and tested without exposing plaintext in logs or query text.
- Non-production databases, restore drills, analytics copies, and exported datasets `MUST NOT` receive raw production personal/sensitive data. Use synthetic or irreversibly masked/anonymized data; if a temporary break-glass production copy is unavoidable, record owner, purpose, scope minimization, encryption, access audit, expiry, and verified deletion.
- Privileged database access (DBA, support, break-glass, replication, backup) `MUST` be time-bound, least-privilege, audited, and separated from normal application credentials. Direct ad hoc PII queries or table dumps are forbidden outside an approved, audited operational procedure.
- Error messages, SQL logs, slow-query text, plan dumps, and observability labels `MUST` redact secrets, tokens, raw payloads, and personal data; normalized query fingerprints replace literal values where `pg_stat_statements` or equivalents are collected.

### 19.1 Commercial Data Protection And Privacy Operations

The following database-level controls close the commercial delivery gap in `PRIVACY_SPEC.md`
and `SECURITY_SPEC.md`:

- Data classification (`public`, `internal`, `tenant`, `personal`, `sensitive`, `regulated`) `MUST`
  be attached to L2/L3 tables/columns in the schema registry or data contract, and drives
  encryption, masking, export, retention, and non-production handling.
- Encryption/key inventory `MUST` name the key owner, algorithm/profile, key rotation period,
  envelope/key version column or metadata, KMS/HSM/secret-store integration, backup restoration
  path after key loss, and tenant crypto-shredding procedure when tenant-level cryptographic
  deletion is offered.
- Tenant export/offboarding/deletion `MUST` include a manifest of the tenant's rows across
  primary tables, search/cache/projection stores, object storage, events, backups, and legal-hold
  exceptions. Deletion is verifiable (counts/checksums/tombstones) and does not leave recoverable
  copies in backups beyond the declared backup retention boundary.
- Legal hold `MUST` override ordinary retention purge and deletion jobs while preserving audit
  and access restrictions; release of legal hold `MUST` be an audited operation with a re-run of
  the normal retention workflow.
- Every row-level security, column masking, encryption, or redaction control `MUST` have negative
  tests proving the protected data cannot be read through detail views, search projections,
  exports, SQL errors, or non-production copies.

### 19.2 Query Construction, Routine, Authentication, And Durability Hardening

Rules:

- Every SQL statement `MUST` pass all data values through driver/server bind parameters. String
  concatenation, interpolation, or formatting of request, client, tenant, path, file, provider,
  or other untrusted values into SQL text is forbidden. Dynamic identifiers and fragments
  (table, column, sort direction, JSON path/key, operator, function) `MUST` be selected from a
  closed server-side allow-list and quoted through the database identifier mechanism;
  user-controlled SQL fragments are forbidden. Raw SQL builders and ORM escape hatches `MUST`
  carry negative injection tests covering quotes/comments, stacked statements, `LIKE` wildcards,
  JSON path fragments, and `ORDER BY`/identifier injection.
- Production PostgreSQL `pg_hba.conf` or managed network policy `MUST` admit only approved
  application, migrator, backup, replication, and break-glass sources. Authentication uses
  `scram-sha-256` or certificate authentication; `trust`, cleartext `password`, legacy MD5
  authentication, and broad `0.0.0.0/0` superuser rules are forbidden.
- `SECURITY DEFINER` functions, procedures, triggers, and views `MUST` be owned by a dedicated
  least-privilege role, pin an explicit safe `search_path`, grant only required execute/select
  privileges (with default `PUBLIC` execute revoked where privileged), and have negative tests
  for privilege escalation and search-path hijack. `SECURITY INVOKER` is the default.
- Production authoritative PostgreSQL `MUST` keep durable write settings: `fsync=on`, logged
  tables, and a declared `synchronous_commit`/replication policy that meets the declared RPO.
  Disabling `fsync` or weakening commit durability requires dated risk acceptance and an
  operations recovery plan. `UNLOGGED` and `TEMPORARY` tables `MUST NOT` hold authoritative
  business, ledger, audit, outbox, idempotency, or security state and may hold only
  rebuildable/declared-loss staging data.
- Production clusters `MUST` enable data page checksums (or a documented managed equivalent),
  record the setting, verify it during restore drills, alert on checksum failures, and fail
  closed for affected relations pending repair or restore rather than serving corrupt business
  data.

## 20. API And SDK Contract

### 20.1 Field Naming

Database fields use `snake_case`. API/SDK fields follow `API_SPEC.md` and language-specific SDK conventions. Mapping must be deterministic and documented when names differ.

### 20.2 Serialization Rules

Rules:

- `int64` values that may exceed JavaScript safe integer range `MUST` serialize as strings in JSON HTTP APIs.
- Decimal values `MUST` serialize as strings or an approved structured decimal representation.
- Instants `MUST` serialize as ISO 8601 UTC strings.
- Enums `MUST` preserve unknown-value compatibility in generated SDKs.

### 20.3 Version And Concurrency

Rules:

- Mutable tables `SHOULD` use `version`, ETag, or equivalent revision fields when concurrent updates are possible.
- Failed optimistic concurrency checks `MUST` map to standard API precondition/conflict errors.

### 20.4 OpenAPI, GraphQL, gRPC

Rules:

- OpenAPI schemas `MUST` preserve database logical type semantics.
- gRPC/protobuf schemas `SHOULD` use `int64`, string decimal, and `google.protobuf.Timestamp` or equivalent safe representations.
- Generated SDKs `MUST` not hide precision, nullability, or enum compatibility problems.

### 20.5 Query, Sort, And Pagination Contract

Indexes must serve an explicit query contract before implementation.

Each list/search contract `MUST` declare:

| Field | Requirement |
| --- | --- |
| Filters | Allowed `WHERE` fields and their tenant/subject predicates. |
| Sort | Allowed sort fields, default sort, and unique tie-breaker. |
| Pagination | `cursor`/keyset or bounded `offset`. |
| Max page size | Public APIs `MUST` cap `page_size`; default `20`, max `200` unless a documented exception exists. |
| Scope | Tenant, organization, user, owner, or data-scope predicate. |
| Consistency | Primary/read-replica and freshness expectation. |

Rules:

- Large or fast-growing lists `MUST` use keyset/seek pagination on an indexed stable sort with a unique tie-breaker, for example `(updated_at, id)`.
- Offset pagination is allowed only for small tables, low-frequency admin lists, or capped page ranges.
- Persisted table lists `MUST` paginate in SQL with `LIMIT` or keyset predicates.
- Repository `find_all` followed by service `skip`/`take`/`slice` is forbidden.
- Projection/read-model lists `MUST` use incrementally maintained sorted indexes; rebuilding an unbounded collection per request and slicing it is forbidden.
- Query-shape changes require schema/index review because they affect API, SDK, and runtime cost.
- Default list/search responses `MUST NOT` embed large request/response bodies or snapshot JSON; full payloads require a declared detail/subresource read (`section 13.1`). List/statistics SQL `MUST` follow the narrow-projection and page-before-join rules of `section 13.1.4`.
- Cross-layer pagination authority is `PAGINATION_SPEC.md`.

### 20.6 Query Cost, Batch, And Resource Governance

Rules:

- Every user-facing query `MUST` be either a primary/unique-key lookup or an indexed bounded
  range/list query with `LIMIT`/keyset pagination. Full-table scans are allowed only for bounded
  reference tables or explicitly declared background analytics/export jobs with progress and
  cancellation.
- `OFFSET` `MUST NOT` be used for deep pagination on high-growth tables; `COUNT(*)`/window
  aggregates on unbounded historical sets are forbidden on P0/P1 request paths (`PERFORMANCE_SPEC.md`).
- N+1 per-row queries are forbidden; batch/hydrate related rows by bounded IDs/in lists with
  page-scoped queries. Result-set size, response bytes, export size, and streaming cursor counts
  `MUST` have explicit maxima.
- Bulk statements and migrations `MUST` cap rows per statement/transaction, avoid unbounded
  `DELETE ... WHERE` sweeps, and run with declared progress/rate limits.
- Workload resource settings (`statement_timeout`, `lock_timeout`, `work_mem`, temp-file limit,
  parallel workers) `MUST` be classified per role/workload so one report or batch job cannot
  consume the interactive pool or disk/WAL capacity. Spill to temporary disk is bounded and
  alerted.
- Slow-query/log sampling `MUST` use normalized fingerprints, redact literals/secrets, and retain
  no unbounded raw SQL text. Query-plan regression evidence is required when an index, join, or
  predicate change affects a P0/P1 plan.
- Bind parameter types `MUST` match column types and predicates `MUST` stay sargable (`section 8.4`,
  `section 10.2`); column-side casts/functions, leading-wildcard search on hot tables, unindexed
  filters/sorts, and page queries that scan/sort history before `LIMIT` are query-shape defects,
  not accepted tuning outcomes.
- Every executed statement exceeding 500 ms `MUST` emit the graded slow-query log and increment
  performance counters per `section 10.6` and `LOG_SPEC.md` §11.1; a workload may lower the
  threshold, but raising it above 500 ms requires a dated exception. Slow-query records carry
  normalized fingerprints/templates and trace correlation, never raw SQL or bind values.

## 21. Multi-Language Implementation Contract

Rules:

- Language models, ORM entities, SQL mappers, generated repositories, DTOs, and SDK schemas `MUST` preserve the portable contract.
- A language-specific default value or annotation `MUST NOT` replace a database constraint when the constraint is required for integrity.
- Rust sqlx, Java JPA, TypeScript query builders, Python ORMs, Go database access, and C# data layers `MUST` use parameter binding.
- Generated code `SHOULD` be regenerated from the contract rather than hand-edited.
- Language-specific packages `MUST` not fork ID generation, tenant filtering, pagination, or lifecycle behavior when a standard SDKWork utility exists.

## 22. Structure Evolution Standard

Rules:

- Schema changes `MUST` be versioned and reviewable.
- Breaking changes `MUST` use expand/backfill/compatible-read/cutover/contract flow.
- Field deletion `MUST` verify API, SDK, warehouse, search, cache, event, and consumer usage has migrated.
- Backfills `MUST` be resumable, observable, bounded, and safe to retry.
- Rollback or forward-fix strategy `MUST` be documented before release.
- Schema drift checks `SHOULD` compare contracts, migrations, live schema, ORM entities, and generated SDK/OpenAPI outputs.
- L0 compatibility windows `MUST` have owner, risk, and removal milestone.
- PostgreSQL production migrations are forward-first. A `.down.sql` file is optional and `MUST` exist only when reversal is demonstrably data-preserving, operationally bounded, and tested. Irreversible or lossy changes `MUST` declare `reversible: false` and a forward-fix plus restore/cutover strategy instead of a misleading down migration.
- Every PostgreSQL migration `MUST` declare transaction mode, expected lock level, lock timeout, statement timeout, estimated table/index size, write-traffic impact, replication impact, observability, cancellation behavior, and recovery action when any item is non-trivial.
- Metadata-only or fast-default assumptions `MUST` be validated against the minimum supported PostgreSQL version. A migration `MUST NOT` assume that adding a default, changing a type, or attaching a constraint is non-rewriting without version-specific evidence.
- Large backfills `MUST` run outside one unbounded schema transaction, process deterministic resumable chunks, rate-limit load, record progress, tolerate retries, and validate counts/checksums before cutover.
- Column renames and type changes on live contracts `MUST` use additive columns or compatibility views/adapters until all writers, readers, SDKs, CDC, reports, search, and exports migrate.
- PostgreSQL enum types `MAY` be used only when their evolution constraints fit the domain. Frequently changing public enums `SHOULD` use constrained text plus a registry/dictionary rather than requiring unsafe enum surgery.
- Large payload/snapshot separation `MUST` follow the staged expand, backfill, dual-write, read-cutover, and contract sequence of `section 13.1.6`; dropping the legacy wide column requires verified reader/writer/data-consumer migration evidence.
- SQLite client-local migrations own a separate history and may rebuild tables when SQLite requires it, but they `MUST` preserve user-local data atomically, verify free disk space, support interrupted-upgrade recovery, and never be derived blindly from PostgreSQL migrations.

### 22.1 Online Production Schema Change Gates

Rules:

- Production schema changes `MUST` be applied by the approved migration lifecycle as a singleton
  elected migrator (section 33 / `DATABASE_FRAMEWORK_SPEC.md`); checksum-immutable applied
  migrations, a deployed baseline, the schema registry, the table registry, and module manifests
  `MUST` describe the same end state. Startup/readiness `MUST` fail closed on pending migrations,
  checksum mismatch, drift, or a missing current-schema object.
- Application rollout order `MUST` be compatible with the old and new schema during the
  compatibility window: add nullable/default-safe columns and new tables before code requires
  them; deploy compatible writers/readers; backfill/validate; cut over reads; contract old columns
  only in a later reviewed release. A release `MUST NOT` depend on a migration that has not
  already been applied to its target environment.
- Every non-trivial migration `MUST` declare and test: transaction mode, lock mode, lock timeout,
  statement timeout, estimated table/index size, rewrite/backfill strategy, WAL/replication
  impact, progress/cancellation behavior, observability query/metric, and recovery or forward-fix
  steps (`DATABASE_FRAMEWORK_SPEC.md` section 7.2).
- Large-table index creation `MUST` use `CREATE INDEX CONCURRENTLY` (outside an explicit
  transaction when PostgreSQL requires it) when a blocking build exceeds the availability
  budget; the migration `MUST` define invalid-index detection/cleanup and verify `indisvalid`.
  Constraint additions on large tables `SHOULD` use `NOT VALID` followed by bounded `VALIDATE
  CONSTRAINT` with a timeout and progress evidence; type rewrites/column renames/drops require
  additive expand-contract columns and compatibility views/adapters, never an unbounded online
  rewrite.
- Destructive DDL — `DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, destructive type change, narrowing
  constraint, or bulk delete — `MUST` have explicit owner approval, consumer/dependency evidence,
  verified pre-change backup/restore point, and a forward-fix/recovery plan. A migration
  `MUST NOT` silently correct business rows while pretending to be a schema-only change; bounded
  data repairs require their own idempotent backfill migration, validation, and reconciliation.
- Pre-release verification `MUST` replay the exact up path (and down only when permitted) on a
  production-like schema and data volume, verify row counts/checksums/invariants/orphan checks,
  prove the previous compatible application can still read/write during the window, and capture
  the migration lock/timeout/WAL evidence. Post-migration `MUST` run drift check, health/readiness
  probe, and data-quality reconciliation before declaring success.

## 23. Data Lifecycle

Rules:

- Stateful resources `MUST` document state machine, valid transitions, terminal states, and audit behavior.
- Archive, TTL, purge, legal hold, anonymization, and export flows `MUST` document ownership and scheduling.
- Hot/detail payload tables `MUST` share retention and purge ownership; deletion removes both rows atomically or in a verified same-transaction batch, and retention jobs `MUST NOT` leave orphaned detail payloads.
- Cold/hot separation `MUST` define query entry points so applications do not assume the hot table contains full history. Hot rows keep narrow list/statistics projections; archive/cold stores retain full payload snapshots with declared restore/read paths.
- Backups and recovery objectives `SHOULD` be documented for L2 and `MUST` be documented for L3.
- PostgreSQL L2/L3 owners `MUST` define backup method, retention, encryption, restore target, point-in-time recovery coverage where required, RPO, RTO, and a scheduled restore exercise. A successful backup job without a verified restore is not recovery evidence.
- High-write or high-churn PostgreSQL tables `MUST` monitor dead tuples, autovacuum/analyze recency, transaction-id age, long-running transactions, bloat indicators, and replication/WAL pressure. Per-table autovacuum or fillfactor tuning requires measured evidence and rollback.
- Partitioning `MUST` solve a declared retention, pruning, maintenance, or size problem. It `MUST` define partition key, uniqueness implications, partition creation, default-partition handling, retention detach/drop, global query behavior, and recovery. Partitioning by tenant by default is forbidden.

### 23.1 Capacity, Partitioning, Archival, And Tenant Offboarding

Rules:

- Every L2/L3 data owner `MUST` maintain a capacity model with expected tenant/user count, rows
  per tenant, growth rate, row width, heap/index/TOAST sizes, WAL/temp-disk write rate, physical
  I/O, connection count, and growth horizon (at least 12 months or the next expansion lead time).
  Alert thresholds `MUST` fire before exhaustion: at minimum storage/WAL/temp/connection headroom
  follows the `OPERATIONS_SPEC.md` baseline (<20% warn / <10% page for disk) and the owner declares
  page thresholds for pool saturation, WAL retention, temp spill, and IO latency.
- Partitioning or a documented equivalent is required for a hot table when it exceeds roughly
  50 million rows or 100 GiB (heap + indexes + TOAST), or when retention deletion/autovacuum/WAL
  churn threatens the SLO. The partition key `MUST` come from the dominant time/tenant/scope query
  and retention predicate; every primary/unique key on a partitioned table `MUST` include the
  partition key or use an equivalent globally unique identity strategy; a default partition must
  be monitored/alarmed (sustained non-empty default partition is a defect); partition
  creation/detach/drop, replica/backup restoration, and query pruning `MUST` be tested. Partition
  by tenant is not a default and requires an approved isolation/capacity design.
- Hot/cold archival `MUST` be explicit: archive-before-delete, retention/legal-hold checks,
  count/checksum verification, bounded idempotent batches with dry-run and audit, active ingestion
  isolation, and a declared read/restore path for archived records. A purge job `MUST NOT` silently
  delete rows that are legal-hold protected or still referenced by active work, and it `MUST NOT`
  run one unbounded transaction over a large table.
- Tenant offboarding `MUST` provide an audited export and verified deletion/anonymization path
  covering the tenant's primary and detail rows, derived/read-model/search/cache/object data,
  events/outbox/inbox, and backup expiration. The contract `MUST` state legal-hold exceptions,
  retention boundary, hard-delete versus anonymization behavior, completion evidence (rows/bytes
  checks/tombstone), and residual backup expiry. A tenant delete `MUST` be bounded and unable to
  widen beyond the verified `tenant_id`.
- Noisy-neighbor controls `MUST` exist for multi-tenant production: per-tenant/per-org quotas,
  rate limits, statement/lock timeouts, connection-pool reservations, and batch job isolation so
  one tenant's scan, export, or backfill cannot starve other tenants' online traffic. Background
  work uses dedicated worker pool/connection budgets and bounded concurrency.

## 24. Derived Data And Read Models

Rules:

- Derived tables `MUST` declare source tables/events, transform version, rebuild procedure, freshness expectation, and drift detection.
- Read models `MUST` be rebuildable or have a documented recovery strategy.
- Search and cache mirrors `MUST` preserve permission and tenant filtering semantics.
- Data lineage `SHOULD` cover warehouse, lakehouse, CDC, topics, search indexes, caches, and reports.

### 24.1 Reconciliation And Data Quality Controls

Rules:

- Every owner of projections, outbox/inbox consumers, external-provider mirrors, derived aggregates,
  and read models `MUST` define reconciliation: source versus derived counts/checksums, orphan and
  duplicate checks, idempotency-key coverage, freshness/lag measurement, failure/backlog alerts,
  and a bounded idempotent repair procedure. Repair jobs `MUST` be dry-runnable, tenant/owner
  scoped, audited, and preserved as observable evidence.
- Cross-module or cross-service lineage without a database foreign key `MUST` have a periodic
  integrity reconciliation and repair path; financial ledger, usage, settlement, entitlement, and
  payment facts `MUST` never be silently rewritten by a repair job — corrections use explicit
  reversal/adjustment records and audit.
- Event/outbox delivery `MUST` define at-least-once dedupe/inbox behavior, poison-message/dead-letter
  handling, bounded retry/backoff, replay safety, and reconciliation for missing or duplicated
  deliveries. Derived data `MUST NOT` become authoritative because a rebuild or repair ran.

## 25. Non-Relational Database Adaptation

Rules:

- Document stores, search engines, column stores, object stores, and event streams `MUST` preserve identity, tenant scope, lifecycle, security, and lineage semantics from this standard.
- Non-relational systems `MUST` define the equivalent of primary identity, uniqueness, query shape, pagination, retention, and rebuild strategy.
- A non-relational optimization `MUST NOT` become the sole source of truth for fields whose authoritative contract is relational unless explicitly approved.

## 26. Automated Check Rules

CI, schema linters, migration tools, or repository audits `SHOULD` implement these rule identifiers.

| Rule | Level | Requirement |
| --- | --- | --- |
| DB001 | MUST | Table and column names use lowercase `snake_case`. |
| DB002 | MUST | Persistent business tables have primary keys. |
| DB003 | MUST | L1+ business tables have `id`, `created_at`, and `updated_at` where mutable. |
| DB004 | SHOULD | Core business tables have unique `uuid` or equivalent external id. |
| DB005 | MUST | Tenant-scoped tables have `tenant_id`. |
| DB006 | MUST | Tenant-scoped list indexes lead with `tenant_id` unless justified. |
| DB007 | MUST | Money and precise numeric fields do not use float/double. |
| DB008 | MUST | `int64` API serialization strategy is declared. |
| DB009 | SHOULD | Status fields have enum documentation or dictionary. |
| DB010 | MUST | Idempotent flows have a unique dedupe boundary. |
| DB011 | SHOULD | JSON fields have schema or typed DTO. |
| DB012 | MUST | Sensitive fields have classification and storage strategy. |
| DB013 | MUST | Breaking schema changes have expand/contract plan. |
| DB014 | SHOULD | Foreign-key-like columns have supporting indexes. |
| DB015 | SHOULD | Large-table index changes document online strategy. |
| DB016 | MUST | Time fields use UTC/ISO 8601 strategy. |
| DB017 | SHOULD | Soft-delete tables define uniqueness behavior. |
| DB018 | MUST | L3 tables have audit, retention, recovery, and validation plan. |
| DB019 | SHOULD | Derived tables declare source object and sync version. |
| DB020 | MUST | Platform cross-tenant queries are explicitly authorized. |
| DB021 | MUST | Shared tables have system of record and write owner. |
| DB022 | SHOULD | Contracts have version and compatibility window. |
| DB023 | MUST | Case-insensitive unique fields define normalization strategy. |
| DB024 | SHOULD | Large tables document partitioning, sharding, or growth plan. |
| DB025 | MUST | Critical concurrent writes have locks, versions, conditional updates, or unique constraints. |
| DB026 | SHOULD | List queries have sort and pagination contracts. |
| DB027 | MUST | Public APIs cap maximum `page_size`. |
| DB027A | MUST | Persistent lists paginate in SQL/keyset or maintained indexes; in-process full-load slicing is forbidden. |
| DB028 | SHOULD | L3 tables have RPO/RTO and recovery exercise evidence. |
| DB029 | SHOULD | CDC downstream compatibility is included in schema evolution. |
| DB030 | MUST | Field deletion verifies SDK, warehouse, search, cache, and consumers have migrated. |
| DB031 | SHOULD | Data quality covers completeness, uniqueness, validity, and consistency. |
| DB032 | SHOULD | Critical tables expose slow-query, lock-wait, CDC-delay, and data-quality metrics. |
| DB033 | MUST | Passwords, tokens, private keys, and verification codes never appear in logs/audit/error text. |
| DB034 | SHOULD | Object-storage resources have metadata table or manifest. |
| DB035 | MUST | Event schema has version and unknown-field compatibility policy. |
| DB036 | SHOULD | Text unique fields declare charset, collation, and normalization. |
| DB037 | MUST | Core tables declare business domain and write owner. |
| DB038 | SHOULD | Shared semantics declare bounded context. |
| DB039 | SHOULD | Snapshot and denormalized fields declare source and schema version. |
| DB040 | MUST | EAV/JSON does not carry amount, status, tenant, permission, idempotency, or lifecycle core fields. |
| DB041 | SHOULD | L2/L3 tables have capacity model and index forecast. |
| DB042 | SHOULD | Duplicate or queryless indexes enter cleanup review. |
| DB043 | MUST | High-sensitivity fields declare sensitivity and masking rule. |
| DB044 | SHOULD | Data export paths have audit and expiration strategy. |
| DB045 | SHOULD | Warehouse, search, cache, and topic fields have lineage. |
| DB046 | SHOULD | L3 critical fields declare freshness SLO. |
| DB047 | MUST | ABAC/RLS policy fields are not JSON-only. |
| DB048 | SHOULD | Policy-as-code has version, tests, and rollback plan. |
| DB049 | MUST | ID generation declares clock rollback, node conflict, and failure behavior. |
| DB050 | SHOULD | Public ids do not expose sequential internal ids by default. |
| DB051 | MUST | Third-party ids use provider plus external id uniqueness boundary. |
| DB052 | MUST | Money fields declare currency, precision, and rounding mode. |
| DB053 | SHOULD | Tax, discount, and exchange-rate fields declare calculation basis and source. |
| DB054 | MUST | L3 tables declare read consistency and replica-delay strategy. |
| DB055 | MUST | Data residency and cross-border sync enter security review. |
| DB056 | SHOULD | Reference/seed/lookup data is managed by idempotent scripts or controlled release. |
| DB057 | MUST | Published reference codes are not reused with new meanings. |
| DB058 | SHOULD | CI or scheduled audits execute schema drift checks. |
| DB059 | MUST | ORM, DDL, schema registry, API, and SDK contract changes stay synchronized. |
| DB060 | SHOULD | L3 tables have operational runbook and exercise record. |
| DB061 | MUST | New business table first segment is a registered business module prefix. |
| DB062 | MUST | Table prefixes do not use product, project, company, or technology names as default business prefix. |
| DB063 | SHOULD | Product/deployment namespace lives at schema/catalog/database layer, not table-name prefix. |
| DB064 | MUST | Module prefix registers owner, bounded context, and example tables. |
| DB065 | MUST | Cross-module shared tables use the source-of-record module prefix. |
| DB066 | SHOULD | Legacy project-level prefixes have target module prefix mapping and cleanup plan. |
| DB067 | MUST | Multiple entity contracts mapped to one physical table have shared-semantics proof or conflict remediation. |
| DB068 | MUST | Legacy table-prefix gaps are classified by priority and risk. |
| DB069 | MUST | Owner-review tables confirm system-of-record owner before target name approval. |
| DB070 | SHOULD | External channel, connector, and provider account tables use `integration_` or a more specific approved prefix. |
| DB071 | SHOULD | Workspace, project, application, and template design-time assets use the source-of-record module prefix; a shared design-time prefix requires registry registration and `MUST NOT` be a retired project prefix such as `studio_`. |
| DB072 | SHOULD | Entity annotations, DDL, migrations, audit files, and schema linter rules share the same prefix registry. |
| DB073 | MUST | Authoritative server relational persistence declares `databaseRole=authoritative-server` and uses PostgreSQL. |
| DB074 | MUST | SQLite declares `databaseRole=client-local` and is not used by a server, shared-state, or system-of-record runtime. |
| DB075 | MUST | PostgreSQL-native correctness and operability are not weakened to preserve SQLite physical parity. |
| DB076 | MUST | Server database release evidence includes real PostgreSQL migration and repository integration tests. |
| DB077 | MUST | SQLite DDL/migrations are not generated by blind transliteration of PostgreSQL SQL. |
| DB078 | MUST | P0/P1 or high-growth PostgreSQL queries have representative plan and buffer evidence. |
| DB079 | MUST | Non-trivial PostgreSQL migrations declare lock, timeout, rewrite, replication, backfill, observation, and recovery behavior. |
| DB080 | MUST | Offline mutation declares identity mapping, idempotency, ordering, tombstones, conflict resolution, retry, and rejection behavior. |
| DB081 | MUST | Client-local SQLite is isolated by profile/environment/origin/account and has logout/removal purge behavior. |
| DB082 | MUST | PostgreSQL owner, migrator, runtime, read-only/analytics, and backup roles follow least privilege with a fixed safe `search_path`. |
| DB083 | MUST | PostgreSQL serialization failures and deadlocks retry the complete idempotent transaction with a bounded budget. |
| DB084 | MUST | Lossy or irreversible migrations use forward-fix/restore strategy rather than an unsafe generic down migration. |
| DB085 | SHOULD | L2/L3 PostgreSQL recovery evidence includes a scheduled restore or point-in-time recovery exercise. |
| DB086 | MUST | Organization-scoped tables include both `tenant_id` and `organization_id`. |
| DB087 | MUST | Ordinary runtime SQL binds tenant and organization scope for every organization-scoped read or mutation. |
| DB088 | MUST | Cross-organization operations are typed, independently authorized, bounded, audited, machine-inventoried, and rejected when their exact SQL shape is not approved. |
| DB089 | MUST | `organization_id` columns are `NOT NULL` with the sentinel default (`0` / `'0'` / zero-UUID); nullable `organization_id` is a contract violation. |
| DB090 | MUST | Organization `0` is the reserved tenant-global sentinel (and `(tenant_id = 0, organization_id = 0)` is the separate platform-global tier); `NULL` is never a valid organization scope, and a real organization never uses id `0`. |
| DB091 | MUST | Runtime queries bind the resolved organization scope; an unbound/missing organization context is never widened to the sentinel, and predicates matching only `organization_id IS NULL` are contract violations. |
| DB092 | MUST | Legacy nullable `organization_id` migrations classify each row, backfill the sentinel only for rows proven tenant-global before `SET NOT NULL`, quarantine ambiguous rows, and are idempotent. |
| DB093 | MUST | New DDL references `organization_id` directly in unique indexes/constraints; `COALESCE(organization_id, '0')` is a legacy migration fact only. |
| DB094 | MUST | Money columns store the currency's integer minor unit; major units and floating-point amounts are contract violations. |
| DB095 | MUST | Money and unit columns declare their exponent or scale relationship rather than relying on a hardcoded divisor such as `/ 100`. |
| DB096 | MUST | Money columns declare a currency identity; a bare amount whose currency is implicit is incomplete. |
| DB097 | MUST | Balance and quota columns using a finer internal unit than the displayed unit declare the scale relationship (for example `1 point = 1e6 micro`). |
| DB098 | MUST | A money or unit column's stored unit agrees with the unit surfaced by `API_SPEC.md` section 13.2; the two layers never disagree. |
| DB099 | MUST | Stored money and unit values are exact; rounding happens only at the display boundary, never on write. |
| DB100 | MUST | Every table that carries `organization_id` is classified in its module contract as either **organization-scoped** (rows partitioned by organization) or **tenant-global** (rows partitioned by tenant, with `organization_id` as owner or attribution metadata). The presence of the column alone does not make a table organization-scoped. |
| DB101 | MUST | Every read or mutation of a tenant-global table binds `tenant_id`. When `organization_id` affects visibility or ownership, the same statement MUST also apply the declared owner/visibility gate; it MUST NOT silently widen to the whole tenant. |
| DB102 | MUST | Every read or mutation of an organization-scoped table binds both `tenant_id` and `organization_id`. The `0` sentinel means tenant-global rows shared by all users of the tenant and is admitted for an organization login only where the owning module explicitly declares an allowlisted fallback under `API_SPEC.md` section 10.4.2 in a `specs/organization-global-fallback.json` (payment, storage, SMS, email, model pricing, base data, system role catalog), a declared read-only tenant catalog contract, or a typed tenant-shared grant with a consumer organization under `DATABASE_SPEC.md` section 16.4; otherwise the organization scope is exact and `IN (:org, 0)` / `= :org OR = 0` is excluded. |
| DB103 | MUST | Every sellable commerce row (product, SKU, package, plan, Token Plan, price, fee, discount, entitlement definition, and sellable catalog configuration) declares tenant-global (`organization_id = 0`) or organization-owned (positive `organization_id`) data ownership with `NOT NULL` owner columns; ownership is set at creation from verified scope or an authorized server operation and is never inferred, nullable, or copied implicitly. |
| DB104 | MUST | Every order, payment intent, payment attempt, refund, receipt, and settlement record stores an immutable ownership snapshot: payment owner, data owner, configuration owner/fallback marker, settlement beneficiary, and asset owner, plus the verified `tenant_id`; client input never supplies or overrides these values. |
| DB105 | MUST | Payment records are partitioned by exact payment owner: a `TENANT` payment binds `organization_id = 0`; an `ORGANIZATION` payment binds its positive organization id. No query, join, aggregate, idempotency key, webhook lookup, worker claim, or replay mixes the tenant-global and organization payment partitions or translates an unset owner to `0`. |
| DB106 | MUST | Payment configuration resolution starts from the data owner. Tenant-global data uses only tenant-global configuration. Organization-owned data uses an applicable active organization configuration first, and reads tenant-global configuration only as a single declared read-only fallback when no applicable active organization configuration exists; a present but disabled/invalid/unavailable organization configuration fails closed without fallback. |
| DB107 | MUST | Every purchased asset account, balance, lot, hold, entitlement, quota, grant, settlement attribution, and ledger entry binds the exact snapshot asset owner and tenant. An organization-owned definition credits only its owning organization; tenant-global definitions credit only their declared `TENANT`/`USER`/`ORGANIZATION` beneficiary admitted by `PAYMENT_SCOPE_SPEC.md`; a mismatched target fails closed before posting. |
| DB108 | MUST | When an organization-owned payment collects through tenant-global fallback configuration, the settlement record carries both the tenant-global collection-account owner and the organization settlement beneficiary with explicit clearing attribution. Collected funds do not become tenant-global revenue or tenant-global asset balance, and refund/settlement posting follows the original snapshot. |
| DB109 | MUST | Refund, chargeback, reversal, replay, compensation worker, and reconciliation operations bind the original order/payment ownership and configuration snapshot; they never re-resolve ownership from current catalog rows, current session scope, or a different configuration. |
| DB110 | MUST | Migration/backfill of payment, sellable-definition, order, refund, settlement, asset, or ledger rows derives ownership from explicit existing evidence or quarantines the row for review; it never guesses `0` or a default organization, and ownership reclassification is an explicit audited transfer operation rather than an in-place request update. |
| DB111 | MUST | Every tenant-scoped business table declares `tenant_id BIGINT NOT NULL` and every table carrying `organization_id` is classified as organization-scoped or tenant-global; nullable tenant/organization/owner columns are contract violations. |
| DB112 | MUST | A `TENANT` login binds `organization_id = 0` on every ordinary create, read, list, aggregate, update, delete, command, export, worker claim, cache, and audit path; it never reads or writes non-zero organization rows (except a registered read-only cross-scope analytics read model) and an organization-bound operation rejects it with `40304`. |
| DB113 | MUST | An `ORGANIZATION` login binds its exact positive `organization_id` from the verified credential and membership inside the verified tenant on every ordinary CRUD, command, join, aggregate, export, worker, cache, and audit path; it never widens to `0` or another organization/tenant, and tenant-global/product/asset access requires a declared contract in section 16.4. |
| DB114 | MUST | Create/update/delete/restore scope and ownership are derived from trusted request context or an authorized provisioning operation; client-supplied owner/scope values are rejected or ignored, owner columns are not writable through ordinary CRUD, and re-ownership requires a typed audited transfer operation. |
| DB115 | MUST | An organization belongs to exactly one tenant; parent/child/related rows preserve the same owner or use an explicit typed cross-owner relation; composite key/foreign-key/join predicates include `(tenant_id, organization_id)` and never bridge tenants or owners by id alone. |
| DB116 | MUST | Every product, goods/merchandise, SKU, price book, product media, stock/inventory, subscription definition, Token Plan definition, and entitlement definition row declares its owner plane in `NOT NULL` `tenant_id` and `organization_id` (plus consistent `owner_type`/`owner_id` where present); `created_by` is not owner, owner is set at creation, immutable under CRUD, and child rows share the owner. |
| DB117 | MUST | An `ORGANIZATION` login reads tenant-owned sellable/product/goods definitions only through a declared read-only tenant catalog contract and never mutates or re-owns them; purchasing a tenant-global plan records the organization payment owner, tenant data owner, declared configuration owner, and declared asset owner without transferring definition ownership. |
| DB118 | MUST | A tenant-owned purchased asset, subscription, Token Plan, quota, or balance is not visible or spendable to an `ORGANIZATION` login except through an explicit tenant-shared grant/allocation record bound to a consumer organization with quota, validity, status, audit, and owner-attributed usage ledger; no direct asset/order/ledger query uses `organization_id IN (O, 0)`, and no grant silently transfers ownership. |
| DB119 | MUST | Scope propagates to uniqueness, idempotency, provider/webhook lookup, worker partition, cache, queue, search/vector index, object-storage, export, audit, and lock keys with both `tenant_id` and `organization_id`; an unset owner is never translated to `0` or all organizations. |
| DB120 | MUST | Each module contract/table registry classifies organization-scope tables and declares fallback, catalog, and tenant-shared contracts; static gates pass with zero unresolved violations and tests cover both login scopes, negative cross-scope CRUD, product/goods ownership, tenant plan purchase, tenant-shared grant consumption, and worker/retry propagation. |
| DB121 | MUST | Legacy migration/backfill classifies every scope-bearing table, derives owner from explicit evidence or quarantines ambiguous rows, never guesses `0`/default/first organization/creator, backfills idempotently before adding `NOT NULL`/composite constraints, and leaves historical order/payment/asset snapshots on their recorded owner. |
| DB128 | MUST | L2/L3 high-volume fact, log, trace, usage, event, request, runtime, message, or audit tables classify large JSONB/TEXT/BYTEA payload/snapshot columns by `DATABASE_SPEC.md` section 13.1.1 and separate them into scoped detail/payload tables; relying on TOAST to keep them on the hot row is non-compliant. |
| DB129 | MUST | Fields used in list search, filter, sort, join, group, aggregate, statistics, or integrity checks are typed scalar columns on the hot row (or a declared maintained read model); parsing snapshot/metadata JSON in ordinary hot-path SQL is forbidden. |
| DB130 | MUST | List, search, summary, reporting, and statistics queries project explicit hot-row columns, never `SELECT *` and never payload/detail columns or detail joins; only page-bounded single-record detail/subresource reads join the detail table. |
| DB131 | MUST | 1:1 payload/snapshot detail tables key on the parent identity and carry `NOT NULL` `tenant_id`, `organization_id` (plus owner/user scope where applicable), scope checks, and exact tenant/organization predicates on every detail read/write/delete. |
| DB132 | MUST | Create/update/complete writes hot row, scalar projections, and required detail row in one database transaction; replay/idempotency checks keep them consistent, and scalar-only transitions do not rewrite the payload detail row. |
| DB133 | MUST | Retention, purge, legal-hold, and delete operations cover both hot row and detail payload atomically or in a verified same-transaction bounded batch; orphan detail rows are a contract violation. |
| DB134 | MUST | Large-field refactors use expand (side table + scalar columns) -> bounded resumable validated backfill -> same-transaction dual-write -> read cutover -> reviewed contract drop; permanent runtime fallback to legacy payload columns after cutover is forbidden. |
| DB135 | MUST | Payload columns declare a maximum byte budget enforced before JSON parsing and fail closed when exceeded; missing required detail tables/scalars fail readiness or the detail read closed rather than falling back to an unbounded legacy scan. |
| DB136 | SHOULD | Payload detail tables keep minimal parent-key and declared scope indexes; no blanket GIN/expression index or full-payload index; fillfactor/autovacuum/TOAST tuning requires measured bloat and update evidence. |
| DB137 | MUST | High-volume list/detail/statistics query changes include representative PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` and heap/TOAST/index size evidence, plus repository SQL contract tests proving no payload projection, page-bounded joins, scope binding, transactional detail writes, and retention cleanup. |
| DB138 | MUST | Production database storage, transport, and backups are encrypted (volume/managed encryption at rest, TLS in transit, encrypted backup artifact with separated access-controlled keys); backup/key availability for restore is tested. |
| DB139 | MUST | Passwords, tokens, API keys, private keys, verification codes, and provider secrets are never recoverable plaintext in columns/JSON/indexes/audit/backups; use approved salted password hash or envelope-encrypted/tokenized storage with versioned key rotation; lookup uses keyed HMAC/token, not reversible plaintext/unsalted hash. |
| DB140 | MUST | L2/L3 tables/columns declare classification; sensitive/regulated fields have declared encryption/tokenization/masking or row/column access controls where disk encryption alone is insufficient, with negative tests across detail/view/search/export/error paths. |
| DB141 | MUST | Non-production, restore-drill, analytics, and exported copies never receive raw production personal/sensitive data; use synthetic or irreversibly masked data; exceptional break-glass copies require owner/purpose/encryption/access audit/expiry/deletion evidence. |
| DB142 | MUST | Database, backup, replication, support, and break-glass access is least-privilege, time-bound, and audited; error text, SQL logs, slow-query text, plan dumps, and observability labels redact secrets/tokens/payloads/personal data. |
| DB143 | MUST | Application sessions enforce bounded `statement_timeout`, `lock_timeout`, and `idle_in_transaction_session_timeout` by workload; transactions are bounded, do not hold locks across remote calls or unbounded loops, and bulk updates/deletes use bounded idempotent batches. |
| DB144 | MUST | Cross-module writes use single-owner transaction + outbox/inbox/saga with idempotent compensation; distributed 2PC and hidden cross-service transaction assumptions are forbidden. |
| DB145 | MUST | Multi-row/multi-table writes use deterministic lock ordering; `FOR UPDATE`/`SKIP LOCKED` only for declared protocols; stuck transactions have an operational cancellation and idempotent retry/recovery procedure. |
| DB146 | MUST | User-facing queries use PK/unique or bounded indexed access; unbounded scans, deep OFFSET on high-growth tables, unbounded COUNT/window aggregates, and N+1 queries are forbidden; response/export/cursor sizes have explicit maxima. |
| DB147 | MUST | Workload resource settings (`statement_timeout`, `lock_timeout`, `work_mem`, temp-file limits, parallel workers, pool budget) are classified per interactive/batch/migration/job role; spill is bounded and alerted; slow-query observability uses normalized redacted fingerprints. |
| DB148 | MUST | Production migrations run through the singleton elected migrator with checksum-immutable history and schema-registry/baseline/manifest synchronization; application rollout is compatible with old/new schema during the window and readiness fails closed on pending migration/checksum mismatch/drift. |
| DB149 | MUST | Large-table indexes/constraints/schema changes declare online strategy (CONCURRENTLY, NOT VALID + validated constraint, no unbounded rewrite), lock/statement budgets, invalid-index recovery, and progress/timeout evidence. |
| DB150 | MUST | Destructive DDL/bulk delete requires owner approval, consumer/dependency evidence, verified pre-change backup/restore point, and forward-fix recovery; schema migrations do not silently correct business rows, and bounded data repairs are separate idempotent reconciled migrations. |
| DB151 | MUST | Migration rehearsal on production-like schema/data volume proves row counts/checksums/invariants/orphans and previous compatible app read/write; post-migration drift, readiness, and reconciliation must pass before release completion. |
| DB152 | MUST | L2/L3 data owners maintain a 12-month capacity model for rows/entity growth, heap/index/TOAST size, WAL/temp/IO/connections, with alert thresholds before storage/pool/WAL/temp exhaustion per `OPERATIONS_SPEC.md` baseline. |
| DB153 | MUST | Hot tables exceeding roughly 50M rows or 100 GiB, or with retention/vacuum churn threatening SLO, are partitioned or have an approved capacity design: partition key aligned to queries/retention, unique keys include partition key, default partition monitored, partition maintenance/restore tested, tenant partitioning not a default. |
| DB154 | MUST | Archival/purge and tenant offboarding are archive-before-delete, legal-hold aware, checksum/count verified, bounded/idempotent/dry-runnable/audited, cover detail/derived/search/cache/object/events/backups, and provide a declared restore/read path and completion evidence; tenant delete cannot widen beyond verified tenant. |
| DB155 | MUST | Multi-tenant production enforces noisy-neighbor isolation: tenant/org quotas, rate limits, statement/lock timeouts, pool reservations, batch/worker budget, and bounded concurrency so one tenant cannot starve others. |
| DB156 | MUST | Derived projections, outbox/inbox consumers, external mirrors, and cross-module references define source-vs-derived count/checksum, orphan/duplicate, freshness/lag, backlog alerts, and bounded idempotent audited repair; financial facts are corrected only via reversal/adjustment. |
| DB157 | MUST | Production declares HA/DR topology and owner; L2 has tested backup/restore and L3 has HA or approved risk exception with PITR/WAL archiving; RPO/RTO are declared at least at `OPERATIONS_SPEC.md` baseline (tighter where contracted); backup scope includes schema/roles/extensions/sequences/seeds/data, encrypted checksummed access-audited, and periodic isolated restore drills verify duration/scope/keys. |
| DB158 | MUST | Read replicas serve only declared read-only paths with measured lag budget/alert; auth, authorization/entitlement, settlement, and read-after-write use primary; replica schema matches primary, DDL runs on primary only, and lag/drift fails closed. |
| DB159 | MUST | Failover/switchover fences the old primary, preserves ID provider, reconnects pools with bounded retry, validates schema/roles/sequences/WAL/archive state, reconciles post-failover, and is covered by runbook/drill; restore into production requires destructive-operation approval. |
| DB160 | MUST | Primary, replica, backup, WAL archive, and key regions satisfy declared residency; cross-region replication/access requires explicit approval, encryption transit, and key availability for DR restore. |
| DB161 | MUST | Production database observability covers availability, pool saturation, slow queries/temp spill, lock waits/deadlocks/timeouts, replication/WAL archive, backup age/verified restore, capacity, heap/TOAST/index bloat, autovacuum/ANALYZE freshness, oldest transaction/wraparound, and migration/drift with pageable alerts and redacted metrics. |
| DB162 | MUST | Executable runbooks exist for backup/restore/PITR, failover/switchover, migration failure, disk/pool exhaustion, lock storm/deadlock, wraparound, replication/WAL loss, bloat/autovacuum, tenant offboarding/legal hold, key rotation/compromise, and break-glass access with bounded diagnostics/commands and evidence capture. |
| DB163 | MUST | Production DDL/privilege/config changes follow approved migration/change control with review, pre-change evidence, drift check, and post-change reconciliation; ad hoc production SQL requires incident authorization, bounded command, audit, and post-incident reconciliation; break-glass credentials are time-bound, rotated, and audited. |
| DB164 | MUST | Commercial readiness evidence includes real PostgreSQL migration/repository/isolation/concurrency/recovery tests, P0/P1 `EXPLAIN (ANALYZE, BUFFERS)`, backup+restore drill with measured RPO/RTO, HA/failover evidence or risk exception, load/capacity/alert review, encryption/key-access review, retention/offboarding verification, and zero error-level production drift; missing/stale evidence blocks L2/L3/commercial claims. |
| DB165 | SHOULD | Capacity, bloat/autovacuum, index usefulness, slow-query trends (`pg_stat_statements` or equivalent), backup/restore drills, and security/privilege reviews are periodically reviewed with documented owner/cadence and remediation actions. |
| DB166 | MUST | SQL values are always bound as driver/server parameters; dynamic identifiers and fragments (table/column/sort/JSON path/key/operator) come from a closed server-side allow-list with database identifier quoting; untrusted interpolation is forbidden and SQL builders have negative injection tests. |
| DB167 | MUST | Production PostgreSQL admits only approved application/migrator/backup/replication/break-glass network sources and authenticates with `scram-sha-256` or certificates; `trust`, cleartext `password`, legacy MD5, and broad `0.0.0.0/0` superuser rules are forbidden. |
| DB168 | MUST | `SECURITY DEFINER` functions/procedures/triggers/views use a dedicated least-privilege owner, pinned safe `search_path`, minimal grants with default privileged `PUBLIC` execute revoked, and negative privilege-escalation/search-path-hijack tests; `SECURITY INVOKER` is the default. |
| DB169 | MUST | Production authoritative PostgreSQL keeps `fsync=on`, logged tables, and a declared `synchronous_commit`/replication policy meeting RPO; `UNLOGGED`/`TEMPORARY` tables are never authoritative business/ledger/audit/outbox/idempotency/security state; weakened durability has dated risk acceptance and recovery plan. |
| DB170 | MUST | Production clusters enable data page checksums or a documented managed equivalent, record and verify checksums in restore drills, alert on checksum failures, and fail closed for affected relations rather than serve corrupt business data. |
| DB171 | MUST | Every shared field family (`id`, internal `*_id` subjects/references, `tenant_id`, `organization_id`, `user_id`, `created_at`/`updated_at`/`*_at`, boolean flags, enum/status, money minor units, rates, counters, text, JSONB, binary) has exactly one declared logical and physical type across all tables, modules, migrations, registry/ORM, projections, and API/SDK mappings in the workspace schema; module-local variants are contract violations. |
| DB172 | MUST | SDKWork `id` and internal reference/subject `*_id` columns use `BIGINT` matching the referenced key exactly; `TEXT`/`VARCHAR`/`UUID`/`INTEGER`/`SMALLINT`/`BIGSERIAL` internal identifiers and opaque-external-id reuse of internal subject names are forbidden; new L2+ `uuid` fields use native `UUID`. |
| DB173 | MUST | Instants (`created_at`, `updated_at`, `deleted_at`, `archived_at`, `*_at`, expiry/lease) use `TIMESTAMPTZ` UTC; naive `TIMESTAMP`, TEXT, or epoch BIGINT instants are L0/migration debt and forbidden in new or expanded columns. |
| DB174 | MUST | Boolean flags use `BOOLEAN NOT NULL` with deterministic default; integer/text/char 0/1 or Y/N encodings, boolean-as-tri-state, and parallel `is_deleted` flags replacing `deleted_at` are forbidden. |
| DB175 | MUST | Each enum/status field uses one canonical physical representation (constrained text/dictionary or integer codes plus dictionary) across the schema with documented values, lifecycle, default, and unknown-value handling; mixed `TEXT`/`VARCHAR`/`INTEGER`/`SMALLINT`/`BOOLEAN` variants for the same enum are forbidden. |
| DB176 | MUST | Money uses integer minor units `BIGINT` (or documented `NUMERIC(p,0)`) with an explicit currency and documented scale; `REAL`/`DOUBLE PRECISION`/`FLOAT`/PostgreSQL `MONEY`, major-unit storage, bare unbounded numeric for financial writes, and binary floating point for rates/exchange/tax are forbidden; precise values declare `NUMERIC(p,s)`, rounding, and basis. |
| DB177 | MUST | Free text uses `TEXT`; `VARCHAR(n)` requires a declared business/wire maximum enforced consistently (no habit `VARCHAR(255)`); `CHAR(n)` is only for fixed-width codes; numeric/timestamp/boolean/enum values are not stored as text for query/sort/join. |
| DB178 | MUST | `JSONB` is bounded, schema-versioned, size-capped, and not the only storage for filter/sort/join/owner/status/amount/idempotency fields; plain `JSON` without text-preservation need, TEXT-stored JSON, and unbounded JSON on hot rows are forbidden. |
| DB179 | MUST | Every column declares nullability and default explicitly; required columns are `NOT NULL` with deterministic default/bind; nullable unique keys use partial unique indexes; `NULL`/empty-string/zero sentinels are not mixed; adding required columns uses expand/backfill/validate. |
| DB180 | MUST | Foreign-key and scope-bearing reference columns match the referenced key's exact physical type and have a supporting index whose leading columns match the reference/join column order; mismatched-type joins and unindexed FK/reference lookups are contract violations. |
| DB181 | SHOULD | Schema contracts, domain modules, and schema-registry entries declare each column's logical/physical type, nullability, default, sensitivity, and canonical field-family class; `db:validate`/schema lint compares baseline, migrations, ORM/registry, and generated API/SDK mappings and fails on new variants; legacy type variants have an inventory, owner, compatibility window, and migration milestone. |
| DB182 | MUST | Indexed-column predicates are sargable: no function/cast/arithmetic/expression around the column (unless a matched expression index is declared), no leading-wildcard LIKE/regex on hot tables, no column-side type cast, and bind parameters match the column type; timestamp ranges use typed half-open bounds on the bare column. |
| DB183 | MUST | Composite indexes follow scope/equality columns -> range column -> declared sort/keyset order -> unique tie-breaker; keyset predicates match an index; partial/expression/covering indexes match the exact query predicate/expression with measured benefit; redundant/prefixed/wide-covering indexes are removed rather than accumulated. |
| DB184 | MUST | `P0`/`P1` queries resolve the bounded page/keyset first before joins/aggregations, project explicit columns (no `SELECT *`), forbid N+1 and per-row queries, cap `IN`/batch lists, avoid unbounded `COUNT(*)`/window/`DISTINCT`/sort/hash over history, avoid `OR`/negative predicates without a measured index plan, and use `limit + 1`/bounded rollups for `has_more`/totals. |
| DB185 | MUST | `P0`/`P1` and high-growth filters, sorts, joins, and workers bind an index-backed access path; sequential/full-unindexed scans on tables/partitions above the declared bounded-reference size (default 10,000 rows), history-proportional page scans, unindexed sorts, and disk sort/hash spill beyond the declared budget are forbidden. |
| DB186 | MUST | `P0`/`P1` and high-growth query changes (index, predicate, join, type, partition, statistics, ORM/builder) carry representative production-like `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` evidence over empty/typical/skewed/max parameter sets and both login scopes, reviewed against declared rows/buffers/spill/latency budgets; exact planner node trees are not brittle test assertions, and evidence is re-run after major upgrades/material data changes. |
| DB187 | MUST | Bulk writes/loads/backfills/imports use bounded multi-row batches or `COPY`, `INSERT ... ON CONFLICT` against a matching unique constraint/index for idempotent upserts, keyset-bounded UPDATE/DELETE loops, and short transactions; per-row round trips and unbounded batch/sweep transactions are forbidden. |
| DB188 | MUST | Bulk load/backfill/migration runs `ANALYZE` on affected tables and validates counts/checksums; skewed or correlated predicates use raised column statistics and/or extended statistics (`CREATE STATISTICS`); actual/estimated plan deviation beyond the declared factor triggers statistics/index/query review. |
| DB189 | MUST | Fillfactor/autovacuum/HOT tuning, index creation/removal/reindex, and bloat/vacuum remediation are based on measured bloat/update/IO evidence; index footprint and write amplification are accounted for in capacity; invalid/duplicate/unused indexes and vacuum/analyze freshness are monitored and remediated; large-table maintenance uses online/concurrent strategies. |
| DB190 | SHOULD | Application queries run with bounded per-role pool size, `statement_timeout`/`lock_timeout`/`idle_in_transaction_session_timeout`, `work_mem`/temp limits, and declared prepared-statement/pooler semantics; `pg_stat_statements`/slow-query fingerprints are normalized and redacted, and regression trends are reviewed before release. |
| DB191 | MUST | Every SQL statement executed through the approved database framework/pool/repository adapter/migration/seed/ops path is timed with a monotonic clock from dispatch to completion/error/stream-close; slow-query logging is enabled by default in server profiles with a 500 ms default threshold (may be lowered; raising above 500 ms requires a dated exception); `durationMs` and pool acquire wait are measured separately. |
| DB192 | MUST | Successful statements exceeding the threshold emit one graded `WARN` `db.query.slow` record with a tier (`slow` default >500–1000 ms, `severe` >1000–5000 ms, `critical` >5000 ms or configured stricter boundaries); failed/timeout/cancelled statements emit `db.query.failed` with `error`/slow attributes (`WARN` diagnostic when an outer boundary owns the single `ERROR`, `ERROR` when the database call is the failure boundary); no sixth log level and no `ERROR` merely for successful-query latency. |
| DB193 | MUST | Slow-query records use the `LOG_SPEC.md` §2–§5/§11.1 NDJSON envelope and shared logger/redactor (stderr for WARN/ERROR, bounded single-line JSON, no private sink/format) with `db.system`, bounded `db.namespace`, `db.operation.name`, optional normalized `db.collection.name`, required `sdkwork.db.query_fingerprint`, optional bounded normalized `sdkwork.db.query_template` (`$n` placeholders, literals/comments removed, <=1024 bytes), workload class, tier, threshold, duration, rows/pool wait/plan attributes optional; validates/no DSN, credentials, tokens, payloads, PII, bind values, or raw SQL; logger failure never changes query results or emits unredacted fallback and never recursively logs itself. |
| DB194 | MUST | Every over-threshold statement increments a slow-query metric and is not silently sampled away; rate limiting preserves first occurrence per fingerprint/tier/workload window, emits a counted summary (`suppressedCount`/`suppressionWindowMs`) and suppression metric, and never suppresses `critical` records without counted summary/alert; fingerprint is a stable `sha256:` of normalized parameterized SQL; records/metrics correlate via traceId/operationId. |
| DB195 | MUST | Database framework/adapter exports low-cardinality performance metrics per `OBSERVABILITY_SPEC.md`: duration histogram buckets covering 50 ms–60 s including 0.5/1/2/5/10/30, slow-query counter by outcome/tier/workload class, query-failure counter by workload class/reason, plus pool saturation/acquire-wait metrics; metrics contain no SQL text, fingerprints/templates, table/column names, tenant/user ids, or unbounded labels; alerts cover slow-query rate, critical tier, p95/p99 budget breach, timeout/deadlock, temp spill, and pool saturation. |
| DB196 | MUST | Server-side PostgreSQL slow/log settings (`log_min_duration_statement`, `log_statement`, `auto_explain`) are supplementary only, disabled by default or restricted with approved redaction/access/retention; they never export raw SQL/bind values to shared logs and never replace framework normalized slow-query logging or `pg_stat_statements` trend review. |
| DB197 | MUST | Slow-query instrumentation covers repository/ORM/query-builder/batch/COPY/transaction/migration/seed/backfill/worker/ops-CLI paths and declared client-local SQLite runtime paths through one framework adapter surface; workload classes are declared (`interactive`/`batch`/`migration`/`maintenance`/`health`); tuning reviews use top-N slow fingerprints/tiers with `pg_stat_statements` and representative `EXPLAIN` evidence to drive index/predicate/partition/query/statistics/pool remediation. |
| DB198 | MUST | Framework contract tests cover 500 ms trigger, tier/level mapping, stricter configured thresholds and invalid-order rejection, required attributes, failed/timeout diagnostics without duplicate authoritative `ERROR`, normalized template/fingerprint redaction (no binds/DSN/secrets/raw SQL), metric increments, rate-limit counted summary, logger-failure isolation/no recursive logging, and both request and worker/migration paths; release evidence includes slow-query monitoring verification and a dashboard/runbook entry. |

### 26.1 Organization Scope Classification

Carrying `organization_id` is not proof that a table is organization-scoped. A
**tenant-global** table partitions rows by `tenant_id`, and uses
`organization_id` as an owner or attribution column: the deployment ledger
(`deploy_app.owner_type = ORGANIZATION`), website resources with
`resource_scope = TENANT`, and marketplace catalogs that publish across a whole
tenant are examples. Their access rules are owner gates (`actor_id`,
`owner_type`, `resource_scope`), and adding a bare `organization_id` predicate
would hide tenant-wide rows or break tenant administrators.

An **organization-scoped** table partitions rows by organization; IAM directory
tables, account balances, order and payment attempts, forum moderation, course
enrollments, CMS entries, product/goods master data, and appstore user-store rows
are examples. They MUST bind both predicates (DB102).

A **platform-global** catalog (`tenant_id = 0, organization_id = 0`) is neither
tenant-global nor organization-scoped tenant data. It is platform seed/reference
data and is read only through an explicitly declared platform-catalog or allowlisted
domain contract (`API_SPEC.md` section 10.4.2); it never appears as the `0` scope
of an ordinary tenant query.

The `organization_id = 0` rows of a verified tenant are its tenant-global bucket,
not a private per-user scope and not an implicit fallback for an `ORGANIZATION`
login. A `TENANT` login reads the `0` bucket as its ordinary scope; an organization
login's default query binds its own organization id exactly. Only the closed,
declared fallback domains in `API_SPEC.md` section 10.4.2 (payment, storage, SMS,
email, model pricing, base data, system role catalog) may include the `0` tier,
and only through a module-contract declaration that names the operation, the
resource, the allowlist domain, and the lookup direction. A declared read-only
tenant catalog or tenant-shared asset grant (`section 16.4`) is its own typed
contract, not a generic fallback widening. A routing resource (account group,
upstream account, credential, membership, permission, quota, product/order/asset
query) is never such a fallback domain.

The classification is declared in the module contract and table registry, reviewed
with the DDL, and consumed by the SQL regression scanner. A table whose
classification is missing is treated as organization-scoped until the owner
declares otherwise; silence never widens access.

### 26.2 Multi-Tenant Ownership And Payment Partitions

Every tenant-scoped table, every product/goods/sellable record, and every payment,
order, asset, subscription, Token Plan, and ledger record applies the multi-tenant
CRUD scope matrix (`section 16.1-16.6`) and `PAYMENT_SCOPE_SPEC.md`:

- **Two tenant/org ownership planes.** Tenant-global data (`organization_id = 0`) is
  owned by the verified tenant as a whole; organization-owned data (positive
  `organization_id`) belongs to exactly that organization inside the tenant. Every
  product, SKU, goods, package, plan, Token Plan, price, fee, discount, subscription
  definition, and entitlement definition declares one plane at creation; `created_by`
  never decides owner.
- **One CRUD scope rule.** `TENANT` login CRUD binds `organization_id = 0`; an
  `ORGANIZATION` login CRUD binds its positive organization id. Create derives owner
  server-side; read/list/aggregate/update/delete/command/worker use exact owner
  predicates; neither scope writes or sees the other's ordinary rows.
- **Tenant data for organization logins is explicit.** An organization login uses
  tenant-owned data only through (a) a declared read-only allowlisted configuration
  fallback, (b) a declared read-only tenant catalog purchase of a tenant-global
  product/plan/Token Plan per `PAYMENT_SCOPE_SPEC.md`, or (c) a typed tenant-shared
  asset grant/allocation with a consumer organization, quota, validity, audit, and
  usage ledger. None of these is implemented by widening ordinary SQL to
  `organization_id IN (O, 0)`.
- **Product/goods owner stays with the product.** Product/goods master data, media,
  SKU, price, stock, and related rows share their owner partition; purchase,
  distribution, or fulfillment never silently re-owns the product. Order snapshots
  record data owner, payment owner, configuration owner, and asset beneficiary
  separately.
- **Payment partition.** Payment records are owned by the payment transaction partition:
  `TENANT` payments bind `organization_id = 0`; `ORGANIZATION` payments bind the paying
  organization's id. Payment records, attempts, refunds, receipts, settlement rows, and
  workers bind the exact payment owner and never mix partitions in one statement or result.
- **Configuration owner is distinct.** Payment configuration rows are owned by their
  configuration owner (`0` or an organization). Configuration resolution starts from the
  data owner; tenant-global data uses only tenant-global configuration, while
  organization-owned data uses organization configuration first and may read tenant-global
  configuration only as a single read-only fallback when no applicable active organization
  configuration exists. Fallback reads never write or re-own rows.
- **Asset partition.** Purchased assets, entitlements, quotas, balances, lots, holds, and
  ledger entries bind the snapshot asset owner. A posting, entitlement, or ledger entry
  cannot cross owner partitions; inter-owner movement requires an explicit typed transfer
  contract with both owners, audit, and idempotency. Tenant-shared usage is a grant with
  a consumer-organization column and owner-attributed usage ledger, not a re-owned asset.
- **Disjoint constraints.** `tenant_id` and `organization_id` are `NOT NULL`; unique keys,
  idempotency keys, webhook/trade lookups, and worker claims include the exact owner scope.
  The single authoritative workspace schema still owns all partitions; dedicated
  deployment isolation must preserve the same predicates, and per-organization schemas or
  request-time database switching are forbidden.

## 27. Design Review Checklist

New table review:

- [ ] Business domain, bounded context, and write owner are declared.
- [ ] Database role is explicit: PostgreSQL `authoritative-server` or SQLite `client-local`.
- [ ] Table profile and standard fields are selected.
- [ ] Tenant, organization, user, owner, and data-scope semantics are correct.
- [ ] Organization-scoped tables and ordinary runtime SQL bind both tenant and organization scope; approved cross-organization operations are typed, bounded, authorized, audited, and machine-inventoried.
- [ ] Both `TENANT` (organization `0`) and `ORGANIZATION` (positive organization id) CRUD, list, aggregate, command, export, and worker paths are covered by the scope matrix in section 16.2 and deny cross-scope access.
- [ ] Product, goods/merchandise, SKU, price, media, stock, subscription definition, Token Plan definition, and entitlement definition rows declare their owner plane; ownership is set at creation, immutable under CRUD, and child rows share the owner per section 16.3.
- [ ] Any tenant-owned data used by an organization login is implemented through a declared read-only fallback, declared read-only catalog purchase, or typed tenant-shared grant with consumer organization and usage ledger per section 16.4; no undeclared `IN (org, 0)` widening exists.
- [ ] Composite ownership constraints/indexes/joins and scope propagation to cache, queue, search, object storage, idempotency, webhook, export, audit, and worker keys are verified per section 16.5.
- [ ] Commerce payment and sellable data declare tenant-global or organization ownership, snapshot the payment/data/configuration/asset owners and settlement beneficiary, and isolate payment, settlement, refund, and asset/ledger partitions per `PAYMENT_SCOPE_SPEC.md`.
- [ ] ID generation, UUID/public id, and seed id behavior are documented.
- [ ] Localized persisted values, when present, are modeled with stable base rows plus translation rows and deterministic locale seed history.
- [ ] Query shapes, indexes, sort, pagination, and page-size limits are documented; every filter/sort/join/reference column maps to a declared index access path, with FK/reference leading indexes and no redundant prefix indexes.
- [ ] Field definitions and types are consistent with section 8.4: canonical physical type per field family, exact FK/join type match, explicit nullability/default, `TIMESTAMPTZ` instants, `BOOLEAN` flags, one enum representation, exact numeric/money representation, bounded `JSONB`, and no legacy type variants in new DDL.
- [ ] Predicates are sargable (bare indexed columns, typed binds, half-open timestamp bounds, no leading-wildcard search on hot tables), lists resolve the page before joins, and query shapes avoid N+1, unbounded `COUNT(*)`, deep `OFFSET`, and sort/hash spill.
- [ ] P0/P1 and high-growth query evidence includes representative `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` across parameter skew and both login scopes, reviewed against section 10.4 budgets; bulk load/backfill runs `ANALYZE` and statistics/index maintenance evidence exists.
- [ ] Slow-query monitoring follows section 10.6 and `LOG_SPEC.md` §11.1: statements over the default 500 ms threshold emit graded `db.query.slow` records (`slow`/`severe`/`critical`) or `db.query.failed` diagnostics, normalized fingerprint/template with no raw SQL/binds, metrics histogram/counters and alerts, counted volume control, and framework contract tests/dashboard/runbook entries.
- [ ] Large JSONB/TEXT/BYTEA request/response bodies, snapshots, metadata, and provider payloads are classified per section 13.1.1; list/statistics rows keep only typed scalar projections and scoped detail rows hold the payload.
- [ ] List/search/summary/statistics SQL uses explicit columns, never `SELECT *`, never payload/detail reads or JSON extraction in hot filters/sorts/aggregates, and stays page-bounded before joins.
- [ ] Detail rows are keyed by parent id plus `tenant_id`/`organization_id` (and owner/user scope when applicable), written atomically with the hot row, retired atomically with retention, and fetched only by a scoped detail endpoint.
- [ ] Large-field refactors have expand/backfill/dual-write/read-cutover/contract evidence, bounded payload byte limits, fail-closed missing-detail behavior, and PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` plus heap/TOAST/index size evidence.
- [ ] API/SDK serialization for `int64`, decimal, instant, enum, and JSON is safe.
- [ ] Sensitive fields, retention, export, deletion, and audit behavior are documented.
- [ ] Migration, backfill, rollback/forward-fix, and drift checks are ready.
- [ ] PostgreSQL transaction isolation, locks, SQLSTATE retry behavior, query plans, role privileges, backup/restore, and operational budgets are reviewed.
- [ ] Encryption at rest/transit/backup, secret non-plaintext storage/key rotation, sensitive-data masking, non-production data safety, and privileged access audit are documented.
- [ ] SQL uses bind parameters and closed allow-lists for dynamic identifiers/fragments; PostgreSQL network authentication, `SECURITY DEFINER` hardening, durable write settings/logged tables, and page checksums meet section 19.2.
- [ ] Capacity model, partition/archive/retention/offboarding, noisy-neighbor budgets, reconciliation, HA/failover/replica lag, backup/PITR/restore drill, and production observability/runbooks/change control meet sections 19.1, 20.6, 22.1, 23.1, 24.1, 33.6, and 35.1.
- [ ] SQLite, when present, has a separate client-local contract, profile/account isolation, local security/purge policy, and sync/conflict evidence.
- [ ] Repository tests cover isolation, pagination, conflicts, and idempotency where relevant.

## 28. Anti-Patterns

Forbidden or migration-only patterns:

- New runtime tables using database auto-increment ids for SDKWork business identity.
- Project-level table prefixes for new business tables.
- Catch-all `common`, `system`, `data`, or `misc` tables without bounded context.
- JSON/EAV as the only storage for core query, permission, amount, status, lifecycle, or idempotency fields.
- Unbounded repository `find_all` followed by service/client pagination.
- Direct pool construction in handlers, services, repositories, or background jobs.
- Raw SQL string concatenation with user input.
- Interpolating request values or raw table/column/sort/JSON-path fragments into SQL without bind parameters and a closed server-side allow-list.
- Production PostgreSQL with `trust`/cleartext/MD5 authentication, broad superuser network rules, unprotected `SECURITY DEFINER` routines, disabled data checksums, or `UNLOGGED`/temporary tables holding authoritative state.
- Disabling `fsync` or weakening `synchronous_commit`/replication durability for authoritative writes without dated risk acceptance and a recovery plan.
- Generic or globally callable cross-organization repository methods, including unbounded journal replay, export, search, or mutation.
- SQL comments, markers, lint suppressions, or method names treated as authorization for an unscoped query.
- Manual production schema edits without reconciliation into migrations and schema registry.
- SQLite used by a service, server, container, cloud workload, platform cloud gateway, application standalone gateway, shared worker, or server-side system of record.
- Server completion or compatibility claims based only on SQLite tests.
- One physical DDL/migration tree copied between PostgreSQL and SQLite or converted with regex/type substitution.
- Avoiding PostgreSQL constraints, types, indexes, RLS, locks, or query features only to keep SQLite parity.
- SQLite files on shared/network filesystems or concurrently shared as a multi-user server database.
- Trusting client-local tenant, permission, price, quota, entitlement, ledger, or audit values as server authority.
- Treating `organization_id = 0` as "all organizations", `NULL`, or a platform-wide scope instead of the verified tenant's tenant-global bucket.
- Using `organization_id IN (:organization_id, 0)` or `OR organization_id = 0` on ordinary business reads, product/goods, orders, assets, subscriptions, or ledgers without a declared contract.
- Taking `tenant_id`, `organization_id`, `owner_type`, `owner_id`, or an owner selector from request body/query/header/cookie as ambient scope or written ownership.
- Using `created_by`, route ancestry, membership list, default/first organization, or copied rows to decide product/goods/resource ownership.
- Letting an organization login update, delete, re-own, or mutate tenant-owned product, plan, Token Plan, subscription, configuration, asset, or ledger rows; or letting a tenant login read/mutate organization-owned ordinary rows.
- Giving an organization login direct access to a tenant-owned purchased asset/subscription/Token Plan without a typed tenant-shared grant and usage ledger.
- Storing a tenant-shared asset grant or usage attribution only inside a JSON column, or omitting the consumer organization from a shared usage row.
- Unique, idempotency, webhook, cache, queue, search, object-storage, or worker keys that omit `tenant_id` or `organization_id` and therefore collide across scopes.
- Leaving request/response bodies, provider payloads, transcripts, or JSON snapshots on high-volume list/statistics rows and relying on TOAST to hide the cost.
- Parsing snapshot/metadata JSON (`#>>`, `->>`, `jsonb_extract_path_text`) in ordinary list filters, joins, sorts, groups, or aggregates instead of querying typed scalar columns.
- `SELECT *` or detail-table joins on a default list/summary/statistics query, or a list API that embeds full payloads by default.
- Splitting every JSON key into its own table/EAV row, or creating a detail table without tenant/organization scope, parent-key identity, atomic write/lifecycle, or scoped detail lookup.
- Keeping a permanent runtime fallback that reads the legacy wide column after read cutover, or dropping the legacy column without migration/consumer evidence.
- Indexing full payload JSONB with a blanket GIN/B-tree index or applying fillfactor/autovacuum/TOAST tuning without measured bloat and update evidence.
- Storing plaintext tokens/secrets/private keys in database columns, JSON, audit, or backups; using reversible encryption/unsalted hashes for searchable sensitive lookup; copying raw production PII into dev/test/drill/analytics environments.
- Disabling or omitting statement/lock/idle-in-transaction timeouts, using unbounded transactions/batch sweeps, or relying on cross-module two-phase commit instead of an idempotent outbox/saga.
- Running destructive DDL, bulk delete, or manual production SQL without approval, backup/restore evidence, bounded scope, audit, and post-change reconciliation.
- Operating L2/L3 production without capacity alerts, backup restore drill, composite HA/PITR decision, replication-lag/read replica contract, or executable incident runbooks.
- Letting one tenant's scan/export/backfill use the shared interactive pool or storage unbounded; purging/deleting tenant data without legal-hold, derived/backup coverage, and completion evidence.
- Blind `down.sql` execution for lossy migrations or production rollback without data-preservation evidence.
- Using TEXT/VARCHAR/UUID/INTEGER ids for internal SDKWork `id`/`*_id` columns, mixing `BIGINT` and string/UUID scope columns, storing instants as TEXT/naive `TIMESTAMP`/epoch integers, encoding booleans as 0/1 integer/text, or mixing enum representations across tables in one schema.
- Leaving `VARCHAR(255)` as a default text type without a declared business/wire maximum, storing numeric/boolean/timestamp/enum values as text for ordering/joins, using floating point for money/rates, or keeping JSON as the only storage for queryable fields.
- Mismatched FK/reference/join column types, unindexed foreign-key/reference columns, and joins that require casting an indexed column.
- Predicates with functions/casts/arithmetic around indexed columns (`col::text`, `CAST(col AS TEXT)`, `LOWER(col)`, `created_at::date`, `date_trunc(...)`), implicit text-vs-bigint/timestamptz parameter mismatches, or leading-wildcard `LIKE`/`ILIKE` on large tables without a declared search index.
- Wide catch-all indexes, redundant prefix/overlapping indexes, blanket GIN indexes, `INCLUDE` of payload/wide columns, expression/partial indexes whose predicate does not match the query, or unmeasured fillfactor/autovacuum tuning.
- Deep `OFFSET` on fast-growing lists, unbounded `COUNT(*)`/window/`DISTINCT` over history on `P0`/`P1` paths, sort/aggregate-before-`LIMIT`, per-row N+1 hydration, unbounded `IN` lists or batch sweeps, and per-row bulk writes.
- Claiming query performance from empty/small development data, pinning brittle planner node trees in tests, omitting `ANALYZE` after bulk loads, ignoring actual-vs-estimated plan drift, or keeping a permanent undated performance exception.
- Dropping a primary-key/unique-constraint index directly, ignoring failed `CONCURRENTLY` invalid indexes, or maintaining an unbounded index footprint without write-amplification and capacity evidence.
- Disabling or raising the 500 ms slow-query threshold without a dated exception, emitting raw SQL/bind values/DSN/credentials/payloads/PII in slow-query logs, or logging successful slow queries as `ERROR` merely for latency.
- Writing slow-query logs to a private file/format bypassing the host logger/redactor, silently sampling away slow-query records, suppressing `critical` records without a counted summary/metric, or allowing logger failure to change the query result or recursively log itself.
- Relying only on server-side `log_min_duration_statement`/`log_statement`/`auto_explain` raw dumps or `pg_stat_statements` without normalized framework slow-query records, low-cardinality metrics, and slow-query alerts/tuning workflow.

## 29. Adoption Route

New systems:

- Declare `databaseRole` before selecting assets or drivers.
- Define the PostgreSQL authoritative schema contract before DDL, ORM entities, repositories, and SDKs.
- Register module prefixes and ownership before creating tables.
- Wire schema validation, migration tests, repository tests, and API/SDK generation into CI.
- Add a separate SQLite client-local contract only when a client-local requirement exists.

Existing systems:

- Register L0 compatibility facts in the owning repository.
- Classify every existing database as PostgreSQL `authoritative-server`, SQLite `client-local`, or non-compliant mixed/ambiguous storage before changing DDL.
- Map legacy names, ids, timestamps, tenant fields, table prefixes, and engine roles to the standard.
- Classify gaps by risk and prioritize P0 conflict fixes before renames.
- Migrate through expand/backfill/validate/cutover/contract; do not rename physical tables without a separate plan.

## 30. Legacy Compatibility And Migration Boundaries

Legacy compatibility exists only to migrate already-launched systems. It is not an alternate design path for new or pre-launch applications.

Rules:

- New applications and new modules `MUST` implement this standard directly.
- Existing server-side SQLite implementations are L0 migration inputs only. They `MUST` migrate authoritative data and runtime behavior to PostgreSQL or be reclassified and isolated as client-local data with an accepted ADR and sync/ownership contract.
- Existing mixed PostgreSQL/SQLite service repositories `MUST` split authoritative server assets from client-local assets. Continuing to require feature-equivalent DDL on both engines is not an approved compatibility strategy.
- Legacy Java/JPA base classes, historical table prefixes, ORM filters, and old migration scripts `MAY` be mapped to this standard only as registered L0 compatibility inputs.
- An L0 database exception `MUST` record owner, affected tables, compatibility window, risk, target standard name, migration or retirement plan, and validation evidence.
- Global standard files `MUST NOT` hard-code consumer repository paths, one-off scan counts, physical table inventories, or consumer-specific rename backlogs.
- Physical table rename work `MUST` be handled by a separate migration plan with expand/backfill/validate/cutover/contract steps, rollback or forward-fix strategy, and release evidence.

Generic compatibility mapping examples:

| Legacy concept | Standard target |
| --- | --- |
| historical base entity with tenant fields | `tenant_entity` plus audit and lifecycle fields. |
| historical base entity without tenant fields | `core_entity` plus audit and lifecycle fields. |
| historical user-owned entity | `user_entity` with `tenant_id`, `user_id`, and subject-scope indexes. |
| historical tree entity | `tree_entity` with parent id, path, level, sort order, and cycle/depth constraints. |
| historical owner fields | `owner_scope` with `owner_type`, `owner_id`, and indexed ownership predicates. |
| historical short version field | `version` with optimistic concurrency semantics. |
| historical creation/update time fields | `created_at`, `updated_at` with UTC serialization. |
| ORM tenant filters | standard tenant, organization, user, owner, and data-scope predicates enforced before repository access. |

## 31. Minimum Compliance Example

An L2 multi-tenant business table `MUST` declare stable identity, tenant scope, audit fields, lifecycle fields, optimistic concurrency, and query-serving indexes.

```sql
CREATE TABLE content_document (
    id BIGINT NOT NULL,
    uuid UUID NOT NULL,
    tenant_id BIGINT NOT NULL,
    organization_id BIGINT NOT NULL DEFAULT 0,
    user_id BIGINT NOT NULL,
    data_scope INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    status INTEGER NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    deleted_at TIMESTAMPTZ,
    deleted_by BIGINT,
    PRIMARY KEY (id),
    CONSTRAINT uk_content_document_uuid UNIQUE (uuid),
    CONSTRAINT ck_content_document_title_length
        CHECK (char_length(title) BETWEEN 1 AND 200),
    CONSTRAINT ck_content_document_status
        CHECK (status IN (0, 1, 2, 3)),
    CONSTRAINT ck_content_document_organization_scope
        CHECK (organization_id >= 0)
);

CREATE INDEX idx_content_document_tenant_organization_user_status_updated
    ON content_document (tenant_id, organization_id, user_id, status, updated_at, id);
```

The table contract `MUST` classify this table as organization-scoped, state that a `TENANT`
login inserts and queries `organization_id = 0` while an `ORGANIZATION` login binds its positive
organization id, and state that the payload never supplies owner scope. The same ownership rule
applies to product/goods master data: product, SKU, price, media, and stock rows carry the owner
partition and child rows share it; an organization login may read a published tenant-global
catalog only through the declared read-only catalog contract, and a tenant-shared purchased plan
is consumed only through a typed grant/usage contract.

## 32. Database Connection Pool Standard

SDKWork-owned runtime services `MUST` create database pools through `sdkwork-database`, the approved database framework, or an approved adapter with equivalent configuration, telemetry, and lifecycle behavior.

Rules:

- Production runtime code `MUST NOT` call low-level pool constructors such as `SqlitePoolOptions::new()`, `PgPoolOptions::new()`, or equivalent constructors directly from handlers, services, repositories, background jobs, or migrations.
- Pool construction `MUST` be centralized in the database lifecycle layer, application bootstrap, or `sdkwork-database` adapter.
- A process that embeds two or more database-backed modules `MUST` follow `DATABASE_SPEC_PROCESS_SHARED_POOL.md`: enable or create one process pool before module bootstrap and inject/reuse cloned handles.
- `MAX_CONNECTIONS` is a process-level budget for an integrated database identity. It `MUST NOT` be multiplied by independently constructed module pools.
- Compatibility constructors such as `*_from_env()` `MUST` resolve the installed process pool before creating a new pool and `MUST` fail closed when the normalized identity differs.
- Pool configuration `MUST` be environment/profile driven and must not hard-code credentials, hostnames, pool sizes, or table prefixes in business code.
- Every production pool `MUST` expose health, readiness, latency, acquire timeout, active/idle connection, and migration/drift status metrics.
- Tests `MAY` use simplified in-memory or temporary database helpers, but those helpers must stay under test code.
- Authoritative server integration and release tests `MUST` use PostgreSQL. In-memory SQLite and temporary SQLite helpers are allowed only for a declared `client-local` adapter and do not satisfy server database evidence.
- Embedded client-local SQLite access `MUST` be owned by one native persistence adapter per local database identity. The adapter `MUST` serialize writes or otherwise prove safe concurrent access; it is not a server process-pool substitute.

## 33. Database Lifecycle Framework Integration

### 33.1 Overview

Database bootstrap, migration, seed data, drift observation, lifecycle SPI, and standard `db:*` commands follow `DATABASE_FRAMEWORK_SPEC.md` and `PNPM_SCRIPT_SPEC.md`.

### 33.2 Configuration

Database-owning processes `MUST` use the workspace-scoped pool and lifecycle keys:

```text
SDKWORK_DATABASE_SQLITE_URL
SDKWORK_DATABASE_MAX_CONNECTIONS
SDKWORK_DATABASE_MIN_CONNECTIONS
SDKWORK_DATABASE_ACQUIRE_TIMEOUT
SDKWORK_DATABASE_IDLE_TIMEOUT
SDKWORK_DATABASE_MAX_LIFETIME
SDKWORK_DATABASE_AUTO_MIGRATE
SDKWORK_DATABASE_AUTO_SEED
```

Client-local SQLite connection identity is owned by `SDKWORK_DATABASE_SQLITE_URL` alone (see `ENVIRONMENT_SPEC.md` §7.2). It is a `sqlite:` URL scoped to one installation plus its declared profile, environment, origin, and account boundary; it is not a PostgreSQL alias and `MUST NOT` be derived from or merged with the `SDKWORK_DATABASE_URL`/structured PostgreSQL fields. Desktop and native client processes resolve SQLite through this key; server/container processes resolve the authoritative PostgreSQL profile and `MUST NOT` set it.

Workspace PostgreSQL connection identity and process pool/lifecycle policy come from `SDKWORK_DATABASE_*` according to `ENVIRONMENT_SPEC.md` section 7.1. Service-scoped keys `MUST NOT` redefine or alias these fields. In particular, SDKWork workspace development uses database `sdkwork_ai_dev` and schema `sdkwork_ai_dev`, tests use `sdkwork_ai_test` or workspace-scoped ephemeral `sdkwork_ai_test_<run_id>`, staging uses `sdkwork_ai_staging`, and production uses `sdkwork_ai_prod`. Application-specific identities such as `sdkwork_<application-code>_dev`, `<application_code>_test_<run_id>`, or per-module schemas are forbidden.

The concrete manifest shape, directory layout, and lifecycle hooks are owned by `DATABASE_FRAMEWORK_SPEC.md`.

### 33.3 PostgreSQL Authoritative Server Profile

Rules:

- PostgreSQL profiles `MUST` configure `application_name`, TLS/SSL mode, connect/acquire timeout, statement timeout, lock timeout, idle-in-transaction timeout, idle timeout, maximum lifetime, minimum/maximum pool bounds, and a fixed safe `search_path` explicitly.
- Production PostgreSQL `sslmode=disable` is forbidden. `verify-full` is preferred; weaker modes require a documented network and certificate trust model.
- Production `pg_hba`/network ACL authentication, `SECURITY DEFINER` routine hardening, durable write settings (`fsync`, logged tables, `synchronous_commit`), and page checksums `MUST` follow `section 19.2`; checksum failure, weakened durability, or unexpected `UNLOGGED`/temporary authoritative tables block readiness.
- PostgreSQL versions `MUST` be within upstream or approved managed-provider support. The minimum/maximum supported major versions, required extensions, collation/locale, encoding, timezone, and upgrade path `MUST` be declared and tested.
- Database ownership and runtime access `MUST` be separated into least-privilege roles where supported: owner/bootstrap, migrator, application runtime, read-only/analytics, and backup/replication. Runtime credentials `MUST` not own schema objects.
- Connections `MUST` set UTC timezone and a controlled, canonical-only `search_path`; application schemas and extension schemas `MUST` be explicit. Writable fallback schemas such as `public` `MUST NOT` appear anywhere in the normal application or lifecycle search path. A temporary fallback requires a dated governance exception, collision tests, and a removal milestone; extension objects outside the canonical schema are schema-qualified.
- Poolers `MAY` be used only with a declared session/transaction pooling mode and compatibility evidence for prepared statements, session variables, advisory locks, RLS context, listen/notify, temp tables, and migration connections.
- Every database-owning process follows `DATABASE_SPEC_PROCESS_SHARED_POOL.md`; its IM section owns the migration from dual sqlx/r2d2 pools.

### 33.4 SQLite Client-Local Profile

Rules:

- SQLite profiles `MUST` declare `databaseRole=client-local` and apply `PRAGMA foreign_keys=ON`, WAL journal mode where the platform supports it safely, a bounded busy timeout, and an explicit synchronous policy through the approved adapter. Durability-critical local-only data should use `synchronous=FULL`; rebuildable caches may use `NORMAL` with a documented loss model.
- The adapter `SHOULD` configure and verify `journal_size_limit`, `wal_autocheckpoint` or explicit checkpoints, page/cache sizing, and `PRAGMA optimize` from measured workload needs. It `MUST` monitor or recover from unbounded WAL growth.
- One writer coordinator `SHOULD` own mutations. Transactions `MUST` be short, bounded, and free of remote calls. `SQLITE_BUSY` retry uses bounded backoff and must surface a recoverable error after the budget.
- SQLite files, WAL, shared-memory files, backups, and temporary copies `MUST` stay in the platform-approved user/app-private directory with restrictive permissions. They `MUST NOT` be placed beside the executable, in source trees, browser-public storage, shared/network storage, or server data directories.
- Sensitive local data `MUST` declare encryption-at-rest, key storage, lock-screen/background behavior, backup inclusion, export, logout/account-switch purge, uninstall behavior, and incident response. Access/refresh tokens, private keys, and raw credentials belong in OS secure storage or an approved secret store, not ordinary SQLite columns.
- Local databases `MUST` be isolated by lifecycle environment, deployment profile, API origin, tenant/account, and application profile. Switching any identity boundary `MUST NOT` reuse rows, WAL files, offline queues, or encryption keys implicitly.
- SQLite integrity recovery `MUST` define startup checks, migration backup or atomic replacement, corruption handling, disk-full behavior, schema-version compatibility, and a rebuild path for projections/caches.
- Client-local runtime business IDs `MUST` still use the approved SDKWork ID provider or a declared temporary local identifier with deterministic server-id mapping. SQLite rowid allocation is not SDKWork business identity.

### 33.5 Deployment Profiles

Rules:

- `standalone` workspace development: all application services use the shared `sdkwork_ai_dev` database and `sdkwork_ai_dev` schema. Each service or module owns only its declared tables, indexes, constraints, seeds, and migrations; it `MUST NOT` provision a per-application or per-module database or schema.
- `test` server profile: all server modules in one test run use one workspace-scoped PostgreSQL database and schema: `sdkwork_ai_test` or ephemeral `sdkwork_ai_test_<run_id>`. Test isolation `MUST NOT` be expressed as `<application_code>_test`, `<module_id>_test`, or a private schema per dependency module.
- `staging` and `production` profiles: all modules in the same deployed workspace use the deployment-managed workspace PostgreSQL identity (`sdkwork_ai_staging` or `sdkwork_ai_prod` by default) unless a governed multi-tenant or regional database split is approved in deployment architecture. Module boundaries remain table/registry/migration boundaries, not schema/database boundaries.
- `cloud` profile: database configuration comes from managed deployment configuration and must expose lifecycle/drift health.
- Embedded modules in the same OS process `MUST` share the approved process-level pool for the same normalized database identity and `MUST NOT` open independent pools against the same DSN/schema/driver.
- External upstream services and worker processes own their lifecycle bootstrap and must not assume local process sharing.
- `standalone` server/container, cloud server/container, worker, CLI host, and desktop-started backend service profiles `MUST` use PostgreSQL.
- `test` server profile `MUST` use an isolated PostgreSQL workspace database or schema for contract/integration evidence. SQLite test databases are allowed only for client-local contracts.
- Desktop/tablet/mobile client profiles `MAY` use SQLite only for their client-local database role; selecting a desktop runtime target does not authorize a colocated backend service to use SQLite.

### 33.6 High Availability, Replication, Failover, And Disaster Recovery

Rules:

- Production authoritative databases `MUST` declare their HA topology (single instance, managed
  HA, primary/standby, sync/async replication), failure domains, maintenance/upgrade procedure,
  and failover owner. L2 production `MUST` have an automated or runbook-tested restore path and a
  pre-release backup; L3 production `MUST` use HA or a managed equivalent with tested failover and
  continuous WAL archiving/point-in-time recovery unless a dated, signed risk exception is recorded.
- RPO and RTO `MUST` be declared per data class/environment at least at the `OPERATIONS_SPEC.md`
  baseline (production backup age <= 26 h alert, RTO <= 4 h and quarterly restore drill) and
  tighter where a customer/regulatory contract requires. Backup scope `MUST` include schema,
  roles/privileges, extensions, sequences, seed/version state, and data; backup artifacts `MUST` be
  encrypted, access-audited, checksummed, and retained per policy/legal hold. A successful dump
  without a verified restore is not recovery evidence.
- Point-in-time restore/backup restore `MUST` be rehearsed on a schedule (at least quarterly for
  L3, before major schema/platform upgrades, and after backup/HA configuration changes) into an
  isolated environment. The drill `MUST` verify restore duration/RPO/RTO, checksum/count and
  tenant/organization scope, roles/search_path/RLS/extensions, key availability, and redacted
  access. Restoration into production is a destructive operation requiring explicit approval.
- Read replicas `MAY` serve only declared read-only/analytics/traffic paths with a measured lag
  budget and lag alert. Authentication, authorization/permission, entitlement, settlement,
  read-after-write, and immediate post-mutation reads `MUST` use the primary or prove a safe
  contract. Replica schema must match the migrated primary; DDL/migrations run on the primary
  only; schema drift or replication break triggers fail-closed readiness for the replica path.
- Failover/switchover `MUST` fence or demote the old primary before a new primary accepts writes
  to prevent split-brain, preserve the approved ID provider (no sequence/rowid allocation),
  reconnect pools with bounded retry/backoff, fail in-flight transactions safely, and validate
  schema/extension/role/sequence/backup state before reopening traffic. The runbook `MUST` cover
  `pg_isready`/readiness, replication lag, WAL archive continuity, connection-pool recovery,
  rollback/protected-switchover, and post-failover data reconciliation.
- Replication and backup topology `MUST` respect data residency/region contracts (`PRIVACY_SPEC.md`,
  `REGION_SPEC.md`): primary, replica, backup, WAL archive, and support access regions `MUST` be
  documented; cross-region replication/access requires explicit approval, encryption in transit,
  and residency/legal review. Key management `MUST` remain available to restore encrypted backups
  in the disaster-recovery region.
- Monitoring `MUST` cover replication lag, WAL archive success/age, backup age/last verified
  restore, failover readiness, disk/IO/PITR retention, connection saturation, and database
  availability with pageable production alerts (`OPERATIONS_SPEC.md`). Failover and restore drills
  `MUST` record owner, date, RPO/RTO achieved, failures, and corrective actions.


## 34. Repository Standard

Repositories are the persistence boundary. They translate domain query contracts into bounded database operations and must not become business-service or API-controller substitutes.

Rules:

- Repository interfaces `SHOULD` be named by aggregate/domain intent, not by generic table CRUD alone.
- Repository methods `MUST` accept typed filters, typed sort options, pagination input, request scope, and transaction context where relevant.
- Repository methods `MUST` enforce tenant, organization, user, owner, and data-scope predicates before returning business data.
- Ordinary repository methods over organization-scoped data `MUST` require explicit tenant and organization inputs and bind both in the database statement. A cross-organization system operation belongs behind a separate typed port and `MUST NOT` reuse an unscoped ordinary repository method.
- Repository methods `MUST NOT` load unbounded rows and rely on service-layer `skip`/`take`/`slice` pagination.
- `find_all`, `list_all`, or equivalent helpers `MUST NOT` be used on P0/P1 interactive or public API paths unless the data set is statically bounded and documented.
- Entity/record structs `MUST` remain persistence data shapes; business workflows, authorization decisions, and API response assembly belong in service or handler layers.
- Raw SQL is allowed only when the query shape, indexes, pagination, tenant predicates, parameters, and result mapping remain explicit and reviewed.
- Repository code `MUST` use parameter binding and must not concatenate user input into SQL.
- PostgreSQL repositories `MUST` classify expected SQLSTATE outcomes such as unique violation, foreign-key violation, check violation, serialization failure, deadlock, lock timeout, statement timeout, and connection failure into stable domain/framework errors. Matching localized database message text is forbidden.
- Queries `SHOULD` select explicit columns. `SELECT *` is forbidden in stable production mappings, migrations/backfills, public projections, and CDC contracts where column addition or order can change behavior.

Repository tests `MUST` cover negative tenant and organization isolation for organization-scoped data. They `SHOULD` also cover sorting, pagination boundaries, optimistic concurrency conflicts, idempotency behavior, and L0 registered table compatibility.

## 35. Database Health, Migration, And Lifecycle

Database health checks and lifecycle operations are part of production readiness, not optional documentation.

Rules:

- Every database-owning service `SHOULD` expose database health and readiness signals through the standard application health surface.
- Readiness `MUST` fail when required migrations are missing, the pool cannot acquire a connection within the configured timeout, or the schema drift state blocks writes.
- Health signals `SHOULD` include latency, acquire timeout, pool size, active connections, idle connections, migration version, and drift status.
- PostgreSQL health and operations `SHOULD` include server version, recovery/primary role, replica lag when used, transaction-id age, long transactions, blocked/locking sessions, deadlocks, statement/lock timeouts, temporary-file spill, WAL/replication pressure, autovacuum/analyze freshness, and backup/restore evidence without exposing SQL text or secrets.
- `pg_stat_statements` or an approved managed equivalent `SHOULD` support normalized query performance analysis. Raw SQL, bind values, tenant ids, tokens, secrets, and sensitive payloads `MUST NOT` become unbounded metric labels or logs.
- Every database-owning runtime `MUST` expose the slow-query logging and performance-monitoring contract of section 10.6 and `LOG_SPEC.md` §11.1: timed statement execution, 500 ms default threshold with graded tiers, redacted fingerprint/template slow logs, histogram/counters, and tuning alerts. Production dashboards/runbooks `MUST` surface slow-query top-N fingerprints, tiers, and plan-remediation workflow.
- Schema changes `MUST` use managed migrations or an approved lifecycle framework; ad hoc manual SQL is allowed only as a documented incident action with post-incident reconciliation.
- Application roots with relational databases `MUST` provide the standard `database/` asset structure required by `DATABASE_FRAMEWORK_SPEC.md`.
- Lifecycle orchestration `MUST` use `sdkwork-database` or an approved compatible adapter; applications must not maintain a competing lifecycle engine.
- The executable L1 framework profile is defined by `../sdkwork-database/specs/DATABASE_FRAMEWORK_STANDARD.md`.

### 35.1 Commercial Database Operations: Monitoring, Alerts, Runbooks, And Change Control

Rules:

- Every production PostgreSQL deployment `MUST` expose and alert on: database availability and
  readiness, connection pool active/idle/saturation and acquire timeout, transaction/statement
  rate and rollback/error rate, slow queries and temporary-file spill, lock waits/deadlocks/lock
  timeouts, replication lag and WAL archive failure/age, backup age and last successful verified
  restore, failover readiness, disk/WAL/temp/log capacity, heap/index/TOAST bloat, autovacuum/
  `ANALYZE` freshness, oldest transaction/transaction-ID wraparound age, and migration/drift/
  schema-error status. Metrics and log labels `MUST NOT` contain raw SQL, secrets, tenant
  identifiers beyond approved policy, or personal payloads.
- Production `MUST` have executable runbooks covering: backup/restore/PITR and restore drill,
  primary failover/switchover, migration failure/checksum mismatch/partial backfill, disk or
  connection-pool exhaustion, long transaction/lock storm/deadlock, transaction-ID wraparound,
  replication lag/WAL archive loss, compulsory bloat/autovacuum remediation, tenant
  export/offboarding/legal hold, encryption-key rotation/compromise, and break-glass access.
  Runbooks `MUST` state authorization, exact diagnostics, bounded commands, rollback/forward-fix
  boundaries, and evidence capture.
- Production schema/privilege/configuration changes `MUST` go through the approved migration and
  change-control path with owner review, backup/pre-change evidence, drift check, and post-change
  reconciliation. Ad hoc direct DDL, privilege grants, `DELETE`, `UPDATE`, or manual backup/restore
  commands are forbidden outside an incident with incident ID, authorized operator, bounded command,
  audit, and post-incident reconciliation into migrations/contracts. Break-glass credentials are
  time-bound, audited, rotated after use, and never shared as ordinary service credentials.
- Pre-release commercial readiness `MUST` produce evidence for: real PostgreSQL migration/
  repository/isolation/concurrency/recovery tests, `EXPLAIN (ANALYZE, BUFFERS)` for P0/P1 query
  paths, backup + verified restore drill with measured RPO/RTO, failover or declared HA risk
  exception, load/capacity forecast with alert thresholds, security/encryption/key-access review,
  retention/legal-hold/tenant-offboarding verification, and zero error-level production drift.
  Missing or stale evidence blocks claim of L2/L3/commercial readiness.
- Commercial operations `MUST` periodically review capacity, bloat/autovacuum health, index
  usefulness (duplicate/unused/index-only-scan evidence), slow-query trends from
  `pg_stat_statements` or managed equivalent, backup/restore drills, and security/privilege
  reviews; review cadence and owners `MUST` be documented in the repository/operations plan.

## 36. Summary

This standard keeps logical data semantics portable while making the physical implementation boundary unambiguous: PostgreSQL is the authoritative server database, and SQLite is a client-local embedded database.

A compliant SDKWork database design keeps these contracts stable:

- `id` and `uuid` define internal identity, external references, and cross-store synchronization.
- `created_at`, `updated_at`, and `version` define audit and concurrency semantics.
- `tenant_id`, `organization_id`, `user_id`, `owner_type`, `owner_id`, and `data_scope` define isolation and ownership: a `TENANT` login writes and queries `organization_id = 0`, an `ORGANIZATION` login writes and queries its positive organization id, and only declared read-only fallback/catalog or tenant-shared grant contracts cross the boundary.
- Products, goods, sellable definitions, subscriptions, Token Plans, purchased assets, and ledgers keep data owner, payment owner, configuration owner, asset owner, and consumer organization as distinct, immutable facts.
- `status`, `deleted_at`, `archived_at`, and `retention_until` define lifecycle state.
- `idempotency_key`, `external_event_id`, and `payload_hash` define retry and event consistency.
- Query contracts, indexes, and pagination prevent unbounded runtime scans.
- One canonical logical/physical type per shared field family, exact FK/join type equality, sargable predicates, bounded index access paths, fresh statistics, measured maintenance/bloat tuning, and representative query-plan budgets keep performance predictable rather than depending on empty-dataset plans or implicit casts.
- Every statement exceeding 500 ms is recorded as a graded, redacted `db.query.slow`/`db.query.failed` record with normalized fingerprint/template and correlated to metrics and request trace, so tuning starts from exact query-shape evidence rather than raw SQL dumps or guesswork.
- PostgreSQL-native constraints, transactions, plans, roles, migrations, backup/restore, and observability protect authoritative data.
- SQLite profile isolation, local security, short transactions, corruption recovery, and explicit sync contracts protect client-local data without pretending it is server authority.
- Structure evolution, schema registry, drift checks, and review evidence keep the standard enforceable over time.
- Hot rows stay narrow: large request/response bodies, snapshots, and metadata move to scoped detail rows; lists and statistics read typed scalars and page-bounded rows; expand/backfill/dual-write/read-cutover/contract evidence proves the old wide columns are no longer on any runtime path.
- Commercial operations are explicit: bind-parameter SQL and dynamic-identifier allow-lists, hardened network authentication/routines, durable logged storage and page checksums, encryption/key rotation, secret non-plaintext storage, masked non-production data, bounded resources/locks, online migration gates, capacity/partition/archive/offboarding, reconciliation, HA/failover/read-replica/backup-PITR restore drills, redacted observability, runbooks, and approved production change control are release evidence rather than assumptions.
