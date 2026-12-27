# REVIEW-20261227 Database Performance, Field Definition, And Type Consistency Standards

- Owner: sdkwork-platform
- Status: standards optimized and published (v3.6 database contract); workspace type/query debt remains tracked below (open)
- Scope: `DATABASE_SPEC.md` v3.6 (`§8.4`, `§8.5`, `§10.1`–`§10.5`, `DB171`–`DB190`), `PERFORMANCE_SPEC.md` v1.1 (`§3.1`), `DATABASE_FRAMEWORK_SPEC.md` v2.1 (`§6.2`, `§6.2.2`, `§13`, `§14`, `§17`), `SCHEMA_REGISTRY_SPEC.md` v1.1 (`§4.4`, `§8`, `§11`), `MIGRATION_SPEC.md` v1.1 (`§5.1`), `README.md` spec index and task matrix
- Workspace baseline: `D:/sdkwork-space` on 2026-12-27

## 1. Objective

Regression-check the database standards in `sdkwork-specs` for high-performance query
design, field definition discipline, and field type consistency; align them with established
industry database-performance practice; and make the performance constraints explicit,
measurable, and enforceable by the database framework and schema registry gates.

The review focuses on four questions:

1. Are field definitions and physical types canonical and consistent across tables/modules,
   and do they support index use and cross-module joins without implicit casts?
2. Do query rules cover sargability, composite index ordering, FK/reference index coverage,
   keyset pagination, page-before-join execution, bounded batching, and N+1/bulk-write
   behavior?
3. Are statistics, maintenance, bloat, write amplification, and resource settings governed
   with evidence?
4. Are query-plan budgets and regression evidence concrete, repeatable, and reviewed without
   brittle planner-node assertions?

## 2. Workspace Regression Evidence

### 2.1 Method

A deterministic, read-only baseline scan was run over the workspace on 2026-12-27:

- All `sdkwork-*/database/ddl/baseline/postgres/*.sql` files (excluding `vendor`,
  `node_modules`, `target`, `.local-*`, and `origin.git`). Result: **75 baseline files across
  75 repositories**, **1,849 `CREATE TABLE` definitions**, **30,285 column definitions**.
- `CREATE [UNIQUE] INDEX` definitions and table constraint definitions across the same
  baselines. Result: **4,087 explicit indexes**, of which **1,077** are unique.
- Rust source SQL in `sdkwork-*/crates/**/src/**/*.rs` scanned for common non-sargable and
  unbounded query shapes.

The scan is heuristic (SQL text parsing, not a PostgreSQL catalog). Numbers are directional
regression evidence and a seed for per-repository debt inventories; they are not a statement
that every variant is unintentional (for example declared opaque external identifiers can
legitimately be text). The core field families below are unambiguous per `DATABASE_SPEC.md`
sections 6–8.

### 2.2 Physical type distribution (30,285 baseline columns)

| Type | Columns | Observation |
| --- | ---: | --- |
| `TEXT` | 10,573 | Default text is common; also carries legacy timestamps/ids. |
| `BIGINT` | 5,976 | Canonical internal id/scope type, but less than half of id columns. |
| `VARCHAR` | 5,804 | Large `VARCHAR(n)` population; habit `VARCHAR(255)` needs declared maximum review. |
| `TIMESTAMPTZ` | 3,762 | Canonical instants, but many tables still use text/naive timestamps. |
| `INTEGER` | 1,856 | Mixed use for status/ids/counts; needs canonical family check. |
| `JSONB` | 1,063 | Canonical JSON default. No plain `JSON` columns found. |
| `BOOLEAN` | 430 | Canonical boolean flags, alongside integer/text encodings. |
| `TIMESTAMP` | 283 | Naive timestamp variants of instant fields. |
| `UUID` | 162 | Native UUID exists; many UUID public ids are still `VARCHAR`/`TEXT`. |
| `NUMERIC` | 159 | Exact numeric present; precision/scale governance still needed. |
| `SMALLINT` | 132 | Mixed with `INTEGER`/text for statuses/enums. |
| `BIGSERIAL` | 19 | Forbidden auto-allocated primary-key pattern for runtime business tables. |
| `DOUBLE PRECISION` / `REAL` / `FLOAT` | 19 / 2 / 1 | No money float columns detected, but floating types exist. |
| `BYTEA` / `DATE` / `CHAR` | 9 / 26 / 5 | `CHAR(2)` vs `TEXT` FK mismatch detected (see 2.4). |

### 2.3 Core field-family consistency findings

| Field family | Column definitions | Canonical physical type | Variant columns (repos) | Variant breakdown |
| --- | ---: | --- | ---: | --- |
| `id` | 1,638 | `BIGINT` (826) | 812 (39 repos) | `TEXT` 702, `VARCHAR` 49, `UUID` 41, `BIGSERIAL` 19, `SMALLINT` 1 |
| `tenant_id` | 1,704 | `BIGINT` (840) | 864 (39 repos) | `TEXT` 794, `VARCHAR` 52, `UUID` 18; 13 nullable in baselines |
| `organization_id` | 1,248 | `BIGINT` (684) | 564 (30 repos) | `TEXT` 551, `VARCHAR` 8, `UUID` 5; 0 nullable |
| `user_id` | 246 | `BIGINT` (124) | 122 (25 repos) | `TEXT` 116, `VARCHAR` 4, `UUID` 2 |
| `created_at` | 1,752 | `TIMESTAMPTZ` (1,178) | 574 (32 repos) | `TEXT` 473, naive `TIMESTAMP` 94, `BIGINT` 7 |
| `updated_at` | 1,496 | `TIMESTAMPTZ` (1,019) | 477 (32 repos) | `TEXT` 390, naive `TIMESTAMP` 85, `BIGINT` 2 |
| `deleted_at` | 505 | `TIMESTAMPTZ` (436) | 69 (15 repos) | `TEXT` 53, naive `TIMESTAMP` 16 |
| `status` | 936 | One enum representation | 936 across four types | 37 repos `TEXT`, 24 `VARCHAR`, 15 `INTEGER`, 5 `SMALLINT` (repos overlap) |
| `*_at` / `expires_at` | — | `TIMESTAMPTZ` | 1,539 columns use `TEXT` or naive `TIMESTAMP` (282 naive) | Includes `created_at`/`updated_at`/`deleted_at` above |

`id`, `tenant_id`, `organization_id`, `user_id`, `created_at`, `updated_at`, and `deleted_at`
are all mixed across physical types in one workspace schema. That is the central field/type
consistency regression this pass addresses.

### 2.4 Index, reference, and access-path findings

| Measure | Value | Consequence |
| --- | ---: | --- |
| Tables carrying `tenant_id` | 1,518 (1,101 also carry `organization_id`) | Scope-first index rule applies broadly. |
| Tenant-scoped tables with no tenant-leading index or PK/unique constraint | 93 | Scope-filter lists can fall back to scans or later-column filtering. |
| Foreign-key constraints | 879 | Reference integrity and join paths need supporting indexes. |
| FK constraints without a leading supporting index (heuristic) | 549 | Parent update/delete checks and child joins can scan; legacy constraint-index equivalence must be triaged. |
| FK target/source physical type mismatches | 2 | `CHAR` vs `TEXT` country-code references; confirms type-consistency need. |
| Duplicate leading-column index groups (same leading columns, partial predicates ignored) | 941 groups | Candidate redundant/overlapping index review; partial unique + full index may be intentional and needs plan evidence. |
| Tables with more than 8 explicit indexes | 418 | Index footprint/write amplification needs a declared budget. |
| Explicit indexes created with `CONCURRENTLY` in baselines | 0 | Baselines create on an empty schema; migrations own the online strategy for large-table changes. |

### 2.5 Query-source shape findings (Rust `src` SQL scan)

| Pattern | Files in `sdkwork-*/crates/**/src` | Example evidence |
| --- | ---: | --- |
| `OFFSET $n` / `OFFSET n` | 214 | Deep offset pagination remains widespread despite `PAGINATION_SPEC.md`. |
| `SELECT *` | 40 | Projection not explicit; payload/coupling risk. |
| `COUNT(*)` | 463 | Total-count query per list; must be bounded/rollup/async. |
| Leading-wildcard `LIKE '%` / `ILIKE '%` | 31 | Non-sargable search on hot paths. |

Representative findings:

- `sdkwork-agents/crates/sdkwork-intelligence-agents-service/src/persistence/sql.rs`:
  `s.title ILIKE '%' || $9 || '%'`, `COUNT(*) OVER()`, plus `created_at::text` projections;
  the same file contains a correct scope/keyset predicate shape, showing mixed maturity.
- `sdkwork-payment/crates/sdkwork-routes-payment-backend-api/src/backend_payment_integration_router.rs`:
  `tenant_id = CAST($1 AS TEXT)`, `COUNT(*) OVER() AS total_count ... LIMIT $7 OFFSET $8`,
  and `ILIKE '%' || ... || '%'` combinations.
- `sdkwork-skills/crates/sdkwork-skills-catalog-sync/src/main.rs`:
  `tags_json LIKE '%"skillhub:%'` (JSON text leading wildcard).

These are baseline findings, not changed in this standards-only pass. Some are legacy or
migration-only code and require triage under the new rules.

### 2.6 Per-repository type-debt inventory seed (top baseline findings)

| Repository | Baseline tables | `*_at` text/naive columns | String `id`/`*_id` columns | String tenant/org columns | `VARCHAR` columns |
| --- | ---: | ---: | ---: | ---: | ---: |
| `sdkwork-iam` | 103 | 172 | 452 | 135 | 0 |
| `sdkwork-news` | 78 | 193 | 267 | 87 | 0 |
| `sdkwork-order` | 71 | 77 | 347 | 127 | 5 |
| `sdkwork-appstore` | 97 | 18 | 389 | 141 | 53 |
| `sdkwork-company` | 63 | 131 | 267 | 117 | 0 |
| `sdkwork-im` | 74 | 0 | 344 | 142 | 29 |
| `sdkwork-cloudrouter` | 106 | 0 | 172 | 16 | 824 |
| `sdkwork-aiot` | 36 | 89 (all naive) | 77 | 0 | 195 |
| `sdkwork-drive` | 54 | 0 | 208 | 50 | 460 |
| `sdkwork-rtc` | 18 | 70 (all naive) | 57 | 0 | 147 |

This table seeds per-repository normalization plans required by `MIGRATION_SPEC.md` §5.1; it
does not authorize ad hoc in-place casts.

## 3. Standards Gaps Found

| Gap | Consequence | Remediation landed |
| --- | --- | --- |
| No canonical field-family type map or cross-schema consistency rule | Same column name has 3–6 physical types; implicit casts disable indexes; cross-module joins/FKs break | `DATABASE_SPEC.md` §8.4, §8.5, `DB171`–`DB181` |
| Type/nullability/default/enum/boolean/money/text/JSON families were described as logical maps only | No enforcement point for variants, habit `VARCHAR(255)`, naive timestamps, mixed enums | §8.4 canonical table + rules; §26 rules `DB171`–`DB180` |
| §10 Index Standard was a flat list with no sargability, composite-order formula, FK index coverage, partial/expression matching, or redundancy rules | Wide/wrong-order indexes, unindexed FK columns, column-side casts, leading wildcards | §10.1 Index Design; §10.2 Sargable Predicates, Query Shape, Batching; `DB180`, `DB182`–`DB187` |
| No statistics/maintenance/bloat/write-amplification rule set | Stale stats, misestimates, unmeasured fillfactor/autovacuum, unbounded index growth | §10.3; `DB188`–`DB190` |
| No concrete query-plan budget table or repeated-evidence requirement | Plans accepted from empty dev data or pinned node trees; no actual-vs-estimated/spill budgets | §10.4; `PERFORMANCE_SPEC.md` §3.1 |
| Industry-practice alignment was only documented for payload separation | Field/type/query/index expectations were not compared to industry practice | §8.5 and §10.5 alignment tables |
| Database framework `db:validate` and schema registry had no field/type/access-path gate | Contract, baseline, migrations, ORM, registry, and API/SDK types could drift | `DATABASE_FRAMEWORK_SPEC.md` §6.2.2/§13/§14/§17; `SCHEMA_REGISTRY_SPEC.md` §4.4/§8/§11 |
| Migration standard lacked a type-normalization path for legacy variants | In-place casts or permanent compatibility shims would be improvised | `MIGRATION_SPEC.md` §5.1 |
| Performance spec database budgets only referenced payload separation and generic bounds | No per-statement latency/spill/scan-ratio/plan-evidence default | `PERFORMANCE_SPEC.md` §3.1 and acceptance checklist |

## 4. Normative Changes Landed

1. **`DATABASE_SPEC.md` v3.6**
   - New §8.4 **Field Definition And Type Consistency**: canonical field-family map
     (identity, scope, UUID, instant, date, boolean, enum/status, money, rate, count, text,
     JSON, binary, interval), rules for exact FK/join type equality, typed binds, nullability
     and defaults, explicit enum representation, exact numeric/money representation,
     `TEXT`/`VARCHAR(n)` discipline, bounded `JSONB`, binary/digest representation, and
     staged legacy type normalization.
   - New §8.5 **Field And Type Industry Alignment**.
   - Expanded §10 into **Index And Query Performance Standard**:
     - §10.1 Index Design Rules (existing rules retained; added access-path declaration,
       FK/reference leading indexes, composite order formula, partial/expression match,
       soft-delete uniqueness, queue claim index, redundancy/index budget, invalid-index and
       online maintenance).
     - §10.2 Sargable Predicates, Query Shape, And Batching (typed binds, no column-side
       cast/function, half-open timestamp bounds, bounded `IN`/batch, page-before-join,
       explicit projection, keyset ordering, no deep `OFFSET`, no unbounded `COUNT`/window,
       no sort/aggregate-before-`LIMIT`, N+1 and correlated-scan prohibitions, bulk
       `COPY`/`ON CONFLICT`/batch loops, maintained rollups).
     - §10.3 Statistics, Maintenance, Bloat, And Write Amplification (`ANALYZE` after bulk
       load/backfill, autovacuum/analyze freshness, extended statistics, fillfactor/HOT
       evidence, bloat/dead-tuple/wraparound monitoring, index reindex/removal evidence,
       partition-pruning verification, prepared-statement/pool semantics and resource
       settings).
     - §10.4 Query Plan Evidence, Budgets, And Regression Gates (representative
       `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` over empty/typical/skewed/max parameters
       and both login scopes; default P0 <= 50 ms / P1 <= 200 ms statement p95, scan/size
       bounds, <= 20x rows-examined review threshold, zero default spill, <= 10x
       estimate factor, re-run/evidence refresh rules, redacted `pg_stat_statements`,
       repository SQL contract tests, dated exception discipline).
     - §10.5 Query Performance Industry Alignment.
   - Added automated check rules `DB171`–`DB190`; updated §20.6, §27 design-review
     checklist, §28 anti-patterns, and §36 summary.
   - Updated scope header and version to 3.6.

2. **`PERFORMANCE_SPEC.md` v1.1**
   - New §3.1 **Database Query Performance And Type Budgets** with the concrete per-statement
     budget table (P0/P1/P2-P3) and rules for plan evidence, access paths, sargable predicates,
     page-before-join, canonical field types, bulk maintenance, redacted slow-query
     observability, and SQL contract tests.
   - Updated §7 acceptance checklist.

3. **`DATABASE_FRAMEWORK_SPEC.md` v2.1**
   - §6.2 requires schema contracts to declare logical/physical type, nullability, default,
     and field-family class per column.
   - New §6.2.2 **Field Type, Reference, And Query Access-Path Contract** for `db:validate`:
     canonical field-family types, exact reference/join type/index integrity, query/index
     access-path declaration, plan and maintenance evidence, L0 exception discipline.
   - §13.1 required tests and §13.2 gate matrix now include field/type consistency lint,
     query/index contract lint, plan budgets, and statistics/maintenance evidence; §14 and
     §17 compliance checklist updated.

4. **`SCHEMA_REGISTRY_SPEC.md` v1.1**
   - New §4.4 field/type and access-path metadata example and rules (canonical types across
     registries, projection type preservation, reference/FK access paths, P0/P1 access paths,
     payload exclusion, effective-snapshot retention).
   - §8 quality gates and §11 checklist add field/type consistency and query access-path
     guardians.

5. **`MIGRATION_SPEC.md` v1.1**
   - New §5.1 **Field And Type Normalization Migration**: inventory, staged expand/backfill/
     dual-write/cutover, deterministic conversion and quarantine, compatibility without
     permanent cast shims, parent/child FK lock-step normalization, enum/boolean/money
     mapping, post-migration validation and plan evidence.

6. **`README.md`**
   - Updated `DATABASE_SPEC.md` and `PERFORMANCE_SPEC.md` descriptions; task-matrix row for
     database changes now routes to `§8.4`, `§10`, `§8.5`, `PERFORMANCE_SPEC.md` §3.1,
     `DATABASE_FRAMEWORK_SPEC.md` §6.2.2, and `SCHEMA_REGISTRY_SPEC.md` §4.4/§8.

## 5. Industry Alignment Summary

The added rules mirror widely used relational performance practice in PostgreSQL and
general database engineering:

- canonical data-dictionary/type governance and exact FK/join type identity;
- exact numeric representation (minor-unit integers or declared `NUMERIC(p,s)`), no binary
  floating point for money/rates;
- UTC `TIMESTAMPTZ` instants and explicit business calendar dates;
- explicit boolean/enum vocabularies with unknown-value compatibility;
- sargable predicates and type-matched binds (`use-the-index-luke` / PostgreSQL planner
  behavior: functions, casts, leading-wildcard LIKE, and mismatched parameter types disable
  index access);
- composite index order equality/scope -> range -> sort/keyset -> tie-breaker, partial and
  expression index matching, FK/reference leading indexes, narrow `INCLUDE`, measured
  redundancy removal and write-amplification budgeting;
- keyset pagination, page-before-join execution, bounded `IN` lists/batches, `COPY`/bounded
  `ON CONFLICT` bulk paths, N+1 elimination;
- `ANALYZE` after bulk load, extended statistics for skew/correlation, actual-vs-estimated
  plan review, measured autovacuum/fillfactor/HOT/bloat tuning;
- `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` and redacted `pg_stat_statements` evidence;
- bounded per-role timeouts/`work_mem`, prepared-statement/pooler semantics, and
  noisy-neighbor resource governance.

## 6. Open Remediation Ledger (Workspace)

Standards are published; repositories still need to converge. Suggested order:

1. Seed per-repository type-debt inventory from §2.3/§2.6 and register L0 exceptions only with
   owner, compatibility window, and migration milestone.
2. Implement the field/type and access-path checks in `db:validate`/schema-registry guardians
   (the new rules name the required checks; tooling enforcement is a follow-up).
3. Normalize highest-impact families first: internal `id`/`tenant_id`/`organization_id`/
   `user_id` to `BIGINT`, `created_at`/`updated_at`/`deleted_at` to `TIMESTAMPTZ`, `status`
   enum representation per enum, nullable `tenant_id` (13 baseline columns), and `BIGSERIAL`
   primary keys (19 columns).
4. Close FK/reference index gaps (549 heuristic unindexed FK constraints), tenant-leading
   index gaps (93 tables), and FK type mismatches (2 `CHAR`/`TEXT` cases), after confirming
   constraint-index equivalence and partial-index intent.
5. Rewrite query-shape debt in `P0`/`P1` paths: 214 files with `OFFSET`, 463 files with
   `COUNT(*)`, 40 with `SELECT *`, 31 with leading-wildcard `LIKE`/`ILIKE`, plus column-side
   `CAST(... AS TEXT)` predicates; capture representative plan evidence against
   `PERFORMANCE_SPEC.md` §3.1 budgets.
6. Add measured maintenance evidence (`ANALYZE`/statistics freshness, autovacuum/fillfactor/
   bloat, index footprint) for high-churn and high-growth tables.
7. Implement runtime slow-query instrumentation and config parsing in `sdkwork-database`
   (`sdkwork-database-sqlx`, `sdkwork-database-config`, lifecycle/CLI paths) per the addendum
   below; framework contract tests must pass before the slow-query standard can be claimed as
   implemented at runtime.

## 7. Verification

Run from the `sdkwork-specs` repository root:

```bash
git diff --check
node tools/check-repository-docs-standard.mjs --root .
node tools/check-doc-tool-invocation-contract.mjs --workspace ..
```

Results on 2026-12-27:

- `git diff --check`: passed.
- `check-repository-docs-standard.mjs --root .`: passed (`repository docs standard ok`, profile=standards).
- `check-doc-tool-invocation-contract.mjs --workspace ..`: one pre-existing, unrelated workspace finding outside this standards change (`sdkwork-sandbox/docs/architecture/tech/TECH-e2b-capability-parity.md:403` names `tools/bench-sandbox-pool-claim.mjs`, which exists in no `tools/` directory). No finding resolves to the changed `sdkwork-specs` files.

Manual review checks:

- `DB171`–`DB190` rule IDs are contiguous after `DB170` and referenced sections exist.
- Cross-references (`DATABASE_SPEC.md` §8.4/§10/§10.4, `PERFORMANCE_SPEC.md` §3.1,
  `DATABASE_FRAMEWORK_SPEC.md` §6.2.2, `SCHEMA_REGISTRY_SPEC.md` §4.4, `MIGRATION_SPEC.md`
  §5.1) resolve and match heading text.
- No generated SDK, application code, or workspace data was modified by this standards pass.

## 8. Addendum 2026-12-27 — Database Performance Logging And Slow-Query Monitoring Standard

### 8.1 Added Standard

The database framework standard now requires a database performance logging/monitoring
subsystem instead of ad hoc per-service timing:

- **Default threshold 500 ms:** every SQL statement executed through the approved database
  framework/pool/repository/migration/seed/ops path is timed with a monotonic clock; statements
  above 500 ms emit structured slow-query records and increment metrics. Server profiles enable
  it by default; lowering is allowed, raising above 500 ms needs a dated exception.
- **Graded output:** default tiers `slow` (>500–1000 ms), `severe` (>1000–5000 ms),
  `critical` (>5000 ms); successful slow queries are `WARN` `db.query.slow` (never `ERROR` for
  latency alone); failed/timeout/cancelled slow queries emit `db.query.failed` with `error` and
  slow attributes, using `WARN` diagnostic when an outer boundary owns the single authoritative
  `ERROR` and `ERROR` only when the database call is the failure boundary.
- **Output format:** `LOG_SPEC.md` §11.1 fixes the NDJSON `sdkwork.log.v1` record contract:
  required base fields, `durationMs`, `db.system`, bounded `db.namespace`,
  `db.operation.name`, optional normalized `db.collection.name`, required
  `sdkwork.db.query_fingerprint` (`sha256:` of normalized parameterized SQL), optional bounded
  `sdkwork.db.query_template` (`$n` placeholders, no literals/binds/raw SQL), workload class,
  tier/threshold, rows/pool-wait/plan attributes, host logger/redactor only, stderr NDJSON,
  bounded line size, no private sink/format, no raw SQL/bind values/DSN/secrets/PII, no recursive
  logging, logger failure non-fatal and observable, counted rate-limit summaries instead of
  silent sampling.
- **Monitoring/metrics:** `sdkwork_db_query_execution_duration_seconds` histogram (50 ms–60 s
  with 0.5/1/2/5/10/30 buckets), `sdkwork_db_slow_query_total`, `sdkwork_db_query_failure_total`,
  and pool acquire-wait/saturation metrics with bounded labels only; alerts on slow-query rate,
  `critical` tier, P95/P99 budget breach, timeout/deadlock, temp spill, pool saturation, and
  missing telemetry.
- **Tuning workflow:** top-N slow fingerprints/tiers correlate via `traceId`/`operationId` with
  `pg_stat_statements` and representative `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`; server-side
  `log_min_duration_statement`/`log_statement`/`auto_explain` are supplementary only under
  approved redaction/access/retention and never replace framework-normalized records.

### 8.2 Files And Rules Updated

- `DATABASE_SPEC.md` v3.7: new §10.6 slow-query logging/monitoring, rules `DB191`–`DB198`,
  §10.5 alignment rows, §20.6/§27/§28/§35/§36 updates.
- `LOG_SPEC.md` v1.2: new §11.1 database slow-query records (levels, tiers, event names,
  required/optional attributes, redaction/transport/rate-limit rules, example JSON), §12
  alignment, §14 checklist.
- `DATABASE_FRAMEWORK_SPEC.md` v2.2: new §10.5 query performance monitoring/slow-query logging
  SPI and configuration metrics, §13 required tests/gates, §14, §17.
- `DATABASE_SPEC_PROCESS_SHARED_POOL.md` v3.1: shared pool wrapper is the single instrumentation
  point; pool acquire wait separate; no competing loggers/sinks.
- `PERFORMANCE_SPEC.md` v1.2: §3.1 slow-query thresholds/tiers/records/metrics/alerts and
  checklist.
- `OBSERVABILITY_SPEC.md` v1.1: §2 logging and §3 core database slow-query metrics/alerts, §6
  checklist.
- `ENVIRONMENT_SPEC.md` v1.7: `SDKWORK_DATABASE_SLOW_QUERY_LOG_ENABLED`,
  `SDKWORK_DATABASE_SLOW_QUERY_THRESHOLD_MS` (500), `SDKWORK_DATABASE_SLOW_QUERY_SEVERE_MS`
  (1000), `SDKWORK_DATABASE_SLOW_QUERY_CRITICAL_MS` (5000).
- `README.md`: spec index descriptions and database task-matrix routing for slow-query logging.
- Sibling L1 profile `sdkwork-database/specs/DATABASE_FRAMEWORK_STANDARD.md` v1.1: §6 runtime
  slow-query logging/metrics requirement and implementation roadmap item (runtime crate
  instrumentation remains open, tracked in §6 item 7).

### 8.3 Verification Results

- `git diff --check` (both `sdkwork-specs` and `sdkwork-database`): passed.
- `node tools/check-repository-docs-standard.mjs --root .`: passed on both repositories (where
  applicable; `sdkwork-database` profile checked separately if present).
- Rule check: `DB191`–`DB198` present and contiguous after `DB190`; cross-references to
  §10.6 / `LOG_SPEC.md` §11.1 / `DATABASE_FRAMEWORK_SPEC.md` §10.5 resolve.
- No runtime code, generated SDK, or schema contract was modified by this addendum; framework
  implementation and its contract tests remain the tracked follow-up.
