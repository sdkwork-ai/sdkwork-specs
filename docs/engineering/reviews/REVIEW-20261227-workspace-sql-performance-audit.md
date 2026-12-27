# REVIEW-20261227 Workspace SQL And Database Performance Audit

- Owner: sdkwork-platform
- Status: baseline audit completed; targeted search/image fixes landed; workspace debt tracked below (open)
- Scope: all top-level `sdkwork-*` repositories under `D:/sdkwork-space` (authoritative
  PostgreSQL baselines/migrations and Rust `src/` SQL), with targeted fixes in
  `sdkwork-search` and `sdkwork-image`
- Authority: `DATABASE_SPEC.md` v3.7 (`§8.4`, `§10`, `§10.6`), `PERFORMANCE_SPEC.md` v1.2
  (`§3.1`), `DATABASE_FRAMEWORK_SPEC.md` v2.2

## 1. Method

A read-only workspace audit tool was added at
`tools/audit-workspace-sql-performance.mjs` (tests:
`tools/audit-workspace-sql-performance.test.mjs`):

```bash
node tools/audit-workspace-sql-performance.mjs --workspace .. [--json]
```

It parses every `sdkwork-*/.../database/.../ddl/baseline/postgres/*.sql` file
(excluding `.tmp*`, `.local*`, `target`, `node_modules`, `vendor`, etc.) and scans Rust
`src/` files for SQL query-shape patterns. It is a heuristic static audit, not a
live PostgreSQL `EXPLAIN` run; table/index/FK counts are directional and must be
confirmed against per-repository contracts and plans.

## 2. Workspace Baseline (2026-12-27)

| Measure | Value |
| --- | ---: |
| Repositories with SQL/schema assets | 102 |
| Repositories with DDL baseline | 75 |
| Baseline files | 84 |
| Tables parsed | 1,912 |
| Columns parsed | 31,597 |
| Explicit `CREATE INDEX` statements parsed | 4,292 |
| Tables with `tenant_id` | 1,530 (1,113 also `organization_id`) |

Schema-design findings (heuristic):

| Finding | Count | Notes |
| --- | ---: | --- |
| Tenant-scoped tables with no tenant-leading index/constraint | 91 | Composite PK/unique/partial indexes counted where parsed. |
| Foreign-key constraints | 912 | Reference integrity/join paths. |
| FK constraints without a matching leading supporting index | 567 | Needs constraint-index/partial-intent confirmation; parser sees only baseline SQL. |
| FK source/target physical type mismatches | 2 | `CHAR` vs `TEXT` country-code references. |
| Duplicate leading-column index groups | 1,150 | Ignores partial predicates; candidate review for redundant/overlapping indexes. |
| Nullable `tenant_id` in baselines | 13 | Contract violations for ordinary tenant tables. |
| Nullable `organization_id` in baselines | 0 | Good; sentinel `0` default pattern holds. |
| `BIGSERIAL`/`SERIAL` columns | 19 | Forbidden auto-allocation pattern for runtime business ids. |
| `VARCHAR` columns | 6,128 | Many need declared business/wire max review; `TEXT` is the default. |

Physical type distribution (top): `TEXT` 10,768, `BIGINT` 6,289, `VARCHAR` 6,128,
`TIMESTAMPTZ` 3,980, `INTEGER` 1,975, `JSONB` 1,139, `BOOLEAN` 446, naive
`TIMESTAMP` 283, `NUMERIC` 208, `UUID` 162, `SMALLINT` 134, `DATE` 26. Core field
type variants (`id`/`tenant_id`/`organization_id`/instants/`status`) remain as
documented in `REVIEW-20261227-database-performance-standards.md` §2.3.

Query-shape findings in Rust `src` (files containing pattern, heuristic):

| Pattern | Files | Repositories |
| --- | ---: | ---: |
| `COUNT(*) OVER()` total windows | 71 | 16 |
| `OFFSET` pagination | 199 | 52 |
| `SELECT *` projection | 39 | 22 |
| Leading-wildcard `LIKE`/`ILIKE` | 28 | 17 |
| JSON extraction in SQL text (`->>`, `#>>`, `jsonb_extract_path_text`) | 78 | 23 |

Top repositories by structural finding score (tenant-missing + unindexed FK +
FK mismatch + duplicate leading + nullable scope):

| Repository | Score | Tenant no idx | FK unindexed | FK mismatch | Dup idx groups | Nullable tenant | Bigserial | `COUNT(*) OVER()` files | `OFFSET` files | Leading LIKE files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `sdkwork-deployments` | 233 | 26 | 93 | 0 | 114 | 0 | 0 | 0 | 22 | 3 |
| `sdkwork-cloudrouter` | 229 | 4 | 26 | 0 | 199 | 0 | 0 | 15 | 20 | 4 |
| `sdkwork-company` | 138 | 0 | 58 | 0 | 80 | 0 | 0 | 0 | 1 | 1 |
| `sdkwork-drive` | 82 | 3 | 54 | 0 | 24 | 1 | 0 | 0 | 27 | 0 |
| `sdkwork-knowledgebase` | 79 | 0 | 11 | 0 | 68 | 0 | 0 | 0 | 0 | 0 |
| `sdkwork-webserver` | 75 | 4 | 17 | 0 | 54 | 0 | 0 | 1 | 16 | 1 |
| `sdkwork-order` | 67 | 4 | 8 | 0 | 55 | 0 | 0 | 10 | 11 | 0 |
| `sdkwork-messaging` | 59 | 1 | 14 | 0 | 44 | 0 | 0 | 0 | 1 | 0 |
| `sdkwork-membership` | 57 | 0 | 1 | 0 | 56 | 0 | 0 | 0 | 1 | 0 |
| `sdkwork-cms` | 52 | 2 | 43 | 0 | 7 | 0 | 0 | 0 | 0 | 1 |
| `sdkwork-documents` | 50 | 0 | 16 | 0 | 34 | 0 | 0 | 0 | 1 | 0 |
| `sdkwork-appstore` | 49 | 0 | 0 | 0 | 48 | 1 | 0 | 0 | 0 | 1 |
| `sdkwork-payment` | 40 | 0 | 7 | 0 | 31 | 2 | 0 | 13 | 10 | 3 |
| `sdkwork-shop` | 39 | 0 | 0 | 0 | 39 | 0 | 0 | 0 | 2 | 0 |
| `sdkwork-agents` | 36 | 0 | 16 | 0 | 20 | 0 | 0 | 1 | 2 | 1 |

Additional repositories with significant query-shape totals include
`sdkwork-skills` (package/artifact list `COUNT(*) OVER()` windows and `ILIKE`
filters), `sdkwork-iam`, `sdkwork-account`, and admin surfaces in
`sdkwork-cloudrouter` (some stores already migrated to separate/keyset count
paths by concurrent fixes; current snapshot still shows debt).

## 3. High-Impact Findings Fixed In This Pass

### 3.1 `sdkwork-search` — restored full-text/trigram/payload indexes and removed full-set window ranking

Findings:

1. The authoritative baseline/migrations contained `search_vector` and a GIN
   index on it, but the trigger that populates `search_vector` existed only in
   the legacy crate migration `crates/sdkwork-search-indexing-repository-sqlx/migrations/0002_search_performance.sql`.
   Fresh databases using `database/` had `search_vector = NULL` on every insert:
   full-text predicates matched nothing and the GIN index was useless.
2. The baseline lacked `idx_search_document_body_trgm` (`body_text % $` cannot
   use any index on the current schema), lacked a payload GIN index, and lacked
   an index matching the default list order (`tenant_id, organization_id,
   index_key, updated_at DESC, id DESC`) without walking soft-deleted rows.
3. `PostgresqlSearchProvider::search` computed the page total with
   `COUNT(*) OVER() AS total_count` inside the ranked/highlighted page query:
   PostgreSQL evaluates the window over every matching row (including rank and
   highlight expressions) before `LIMIT`; pages past the end also lost the
   total.
4. `compute_facets` built facet SQL by string-replacing the query-text predicate
   but bound only tenant/org/index, dropping filter placeholders/values and
   producing wrong/failing facet queries when filters were present.
5. Filter key iteration over `HashMap` was non-deterministic between predicate
   construction and binding (unstable statement text/plan reuse).

Fixes landed (`sdkwork-search` commit `7615834`):

- Updated `database/ddl/baseline/postgres/0001_search_baseline.sql` to define
  `search_document_update_search_vector()` + trigger, `idx_search_document_payload_gin`
  (default `jsonb_ops`, required for `?` key-existence predicates used by facets),
  `idx_search_document_body_trgm`, and
  `idx_search_document_scope_updated_active ((tenant_id, organization_id,
  index_key, updated_at DESC, id DESC) WHERE deleted_at IS NULL)`.
- Added online migration `database/migrations/postgres/0002_search_document_performance_indexes.up.sql`
  (`transactional: false`; `CREATE INDEX CONCURRENTLY`; trigger creation; derived
  `search_vector` backfill for live rows where NULL; metadata header with
  lock/timeout/forward-fix strategy).
- Refactored `crates/sdkwork-search-provider-postgresql/src/provider.rs`:
  standalone indexed `SELECT COUNT(*) FROM search_document WHERE ...` for exact
  total; page query no longer contains `COUNT(*) OVER()`; default/sort query
  orders add `id DESC` tie-breaker; highlight requires a text query; filter keys
  sorted deterministically with a single bind-value list; `offset` uses
  saturating `i64` arithmetic.
- Rewrote `compute_facets` to build scoped filter predicates and bindings
  together, include the same filters, and order buckets deterministically
  (`count DESC, value ASC`).
- Added `tests/contract/search-document-performance.contract.test.mjs`; baseline
  and migration include trigger/index parity; `cargo check -p
  sdkwork-search-provider-postgresql --locked`, `check-database-framework-standard.mjs`,
  and both contract tests pass.

Residual `sdkwork-search` item (tracked, not fixed in this pass): the provider
`index_document`/`create_index` INSERTs omit `id` while the authoritative baseline
declares `id BIGINT PRIMARY KEY` without a default. Provider inserts need the
approved Snowflake ID provider (or host-injected ID generator) rather than a new
sequence; the provider also still constructs a private `PgPool` in `factory()`
instead of consuming the process-shared pool. These are design/identity items
separate from the query/index fixes.

### 3.2 `sdkwork-image` — global background queue indexes, catalog search indexes, and scoped gallery counts

Findings:

1. `SqlxImageGenerationBackgroundRepository::find_due_provider_tasks` and
   `find_pending_notifications` scan due work **across tenants** ordered by
   `next_poll_at NULLS FIRST, id` / `next_delivery_at NULLS FIRST, id`, while the
   only queue indexes lead with `(tenant_id, organization_id, ...)`. Workers
   therefore scan/sort the entire table on every poll.
2. Catalog `list_presets`/`list_assets`/`list_galleries` filter with leading-
   wildcard `ILIKE '%...%'` on title/prompt/key columns with no trigram indexes.
3. `list_galleries` correlated count (`SELECT COUNT(1) FROM image_gallery_item
   gi WHERE gi.gallery_id = g.id AND gi.deleted_at IS NULL`) omitted
   `tenant_id`/`organization_id`, so the tenant-leading gallery item index
   cannot serve the lookup (and scope isolation was only implicit through the
   join key).

Fixes landed (`sdkwork-image` commits `ee92ba7` + follow-up):

- Added partial global queue indexes to baseline and online migrations:
  - `idx_image_provider_task_due_poll ((next_poll_at ASC NULLS FIRST, id) WHERE
    deleted_at IS NULL AND provider_task_id IS NOT NULL AND dispatch_status IN
    ('submitted','rendering','pending'))`
  - `idx_image_notification_outbox_due_delivery ((next_delivery_at ASC NULLS
    FIRST, id) WHERE deleted_at IS NULL AND delivery_status = 'pending')`
  - migration `0002_image_background_worker_indexes.up.sql/.down.sql`
    (`CONCURRENTLY`, `transactional: false`).
- Added `pg_trgm` extension and GIN trigram indexes for catalog search columns
  (`image_preset.title/preset_key`, `image_asset.title/prompt`,
  `image_gallery.title/gallery_key`) in baseline and online migration
  `0003_image_catalog_search_trgm_indexes.up.sql/.down.sql`.
- Added tenant/organization predicates to the correlated `image_gallery_item`
  count in both gallery list branches.
- Added/extended `tests/contract/image-background-worker-indexes.contract.test.mjs`;
  `check-database-framework-standard.mjs`, contract tests, and
  `cargo check -p sdkwork-image-generation-repository-sqlx --locked` pass.

## 4. Prioritized Residual Remediation

P0 (correctness/perf hot paths, next sprints):

1. **Baseline ↔ migration parity audit** for every repository where Rust code
   references triggers/functions/indexes or relies on migration files outside
   `database/` (the `sdkwork-search` defect class). Add a contract test per
   module that asserts required trigger/index DDL exists in the authoritative
   baseline and upgrade path.
2. **Global worker/outbox queries vs indexes** across repositories (the
   `sdkwork-image` defect class): list every `WHERE status/delivery_status =
   'pending' ... ORDER BY due ... LIMIT` scan, verify it has a partial global
   index or explicit tenant-partition iteration; add online migrations with
   `CREATE INDEX CONCURRENTLY`.
3. **`COUNT(*) OVER()` full-set windows** on paged lists: replace with a
   separate indexed count query, bounded/rollup count, or keyset `limit + 1`
   (`has_more`) contract. Candidate hot spots: `sdkwork-skills` package/artifact
   lists, `sdkwork-payment`, `sdkwork-order`, `sdkwork-iam`, remaining
   `sdkwork-cloudrouter` admin stores.
4. **Search provider identity/DB wiring**: wire the shared process pool and
   approved Snowflake ID provider into `sdkwork-search` `PostgresqlSearchProvider`
   and remove inserted-row reliance on absent auto-id defaults.

P1 (query and schema design):

5. **Leading-wildcard `ILIKE`/`LIKE`** on user-facing lists: add `pg_trgm` GIN
   or full-text/prefix indexes with declared query contract; replace `%...%`
   where prefix/equality semantics suffice.
6. **JSON extraction predicates/sorts** (`payload_json->>'key'`, `->>`, `#>>`):
   promote filtered/sorted fields to typed columns/generated columns/rollups or
   add matched expression indexes; keep bounded JSON only for non-query data.
7. **`SELECT *` projections** (39 files): replace with explicit hot-column
   projections; verify row decoders in `sdkwork-settings`, `sdkwork-local-router`,
   and legacy contract SQL strings do not pull snapshot/payload columns on
   background/list paths.
8. **Deep `OFFSET`** (199 files): migrate high-growth lists to keyset/cursor
   pagination where API contracts allow; keep capped offset only for bounded
   admin pages.
9. **FK/reference and tenant-leading indexes**: confirm the 567 heuristic
   unindexed FK constraints and 91 tenant-missing-index tables; add composite
   supporting indexes (not blanket single-column indexes) with online migrations.
10. **Type/DDL normalization debt** from `REVIEW-20261227-database-performance-standards.md`
    (text ids/timestamps, nullable tenant 13, 19 `BIGSERIAL` columns, 1,150
    duplicate-leading index candidates): inventory per module, converge via
    staged migrations, and remove redundant indexes after observation windows.

## 5. Verification Commands

```bash
# Workspace audit (read-only)
node tools/audit-workspace-sql-performance.mjs --workspace ..
node --test tools/audit-workspace-sql-performance.test.mjs

# Fixed repositories
# sdkwork-search
node tests/contract/database-framework.contract.test.mjs
node tests/contract/search-document-performance.contract.test.mjs
node ../sdkwork-specs/tools/check-database-framework-standard.mjs --root .
wsl -e bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-search && cargo check -p sdkwork-search-provider-postgresql --locked'

# sdkwork-image
node tests/contract/database-framework.contract.test.mjs
node tests/contract/image-background-worker-indexes.contract.test.mjs
node ../sdkwork-specs/tools/check-database-framework-standard.mjs --root .
wsl -e bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-image && cargo check -p sdkwork-image-generation-repository-sqlx --locked'
```

Results: all commands above passed (Cargo `check` completed with pre-existing
warnings only). No live PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` run was executed
in this pass; production-like plan evidence remains required by
`DATABASE_SPEC.md` §10.4 for the changed search/image query paths.

## 6. Addendum — Continued Repair Pass (2026-12-27)

Additional defects found and fixed after the initial audit:

### 6.1 `sdkwork-settings` (commit `259fffa`)

- Replaced all `SELECT *` / `RETURNING *` projections in
  `crates/sdkwork-settings-service-host/src/lib.rs` with explicit column lists
  (prevents snapshot wide-row projection and aligns with explicit projection
  rules).
- Fixed the system-setting upsert contract: the service uses
  `ON CONFLICT (namespace, setting_key)`, but the baseline only had
  `UNIQUE (namespace, setting_key, scope, scope_value)`, which does not protect
  rows where nullable `scope_value IS NULL`. Added the effective unique index
  `uk_stg_system_setting_namespace_key (namespace, setting_key)` to the
  baseline and online migration
  `0005_settings_system_setting_uniqueness.up.sql/.down.sql`
  (`CONCURRENTLY`); duplicate existing rows fail closed for reconciliation.
- Contract test: `tests/contract/settings-system-setting-contract.test.mjs`;
  database framework validator passes (Cargo check unavailable because the
  repository's existing `Cargo.lock` requires regeneration before `--locked`).

### 6.2 `sdkwork-skills` (commit `43b69f1`)

- Existing trigram indexes covered `display_name`, `summary`, and `skill_key`,
  but list/search predicates also run `ILIKE '%...%'` on
  `skills_package.package_key`, `skills_package.code`, `skills_category.name`,
  `skills_category.code`, `skills_capability.capability_key`, and
  `skills_capability.display_name`; catalog sync also matches
  `skills_package.tags_json LIKE '%\"skillhub:%'`.
- Added baseline and online migration (`0017_skills_keyword_trgm_coverage`)
  with the seven missing `pg_trgm` GIN indexes (including `tags_json` text
  trigram index), concurrent build metadata and down migration.
- Contract test: `tests/contract/skills-keyword-trgm-coverage.contract.test.mjs`;
  framework validator passes. Note: the repository's pre-existing
  `tests/contract/database-framework.contract.test.mjs` fails on
  `lifecycle.seedOnBoot = true` (intentional earlier seed-on-bootstrap change);
  this finding is outside this performance pass and remains recorded.

### 6.3 `sdkwork-webserver` (commits `f599b99e`, `7af44d01`, `12df3b7f`)

- Added 14 composite FK/reference supporting indexes for tenant-scoped
  certificate/domain/site/host/policy relations (`0032_webserver_reference_index_hardening`),
  baseline parity included.
- Removed the dead `COUNT(*) OVER () AS page_total` window from
  `certificate_select` (single-row aggregate read), corrected stale comments,
  and added tenant-leading list indexes for `webserver_env_variable` and
  `webserver_health_check` (`0033_webserver_tenant_scope_indexes`).
- Contract test: `tests/contract/webserver-reference-indexes.contract.test.mjs`;
  framework validator passes.

### 6.4 `sdkwork-deployments` (commit `09737aa`)

- Fixed the hot app-token lookup (`crates/sdkwork-deploy-app-token/src/lookup.rs`):
  `deploy_app.tenant_id` and `deploy_app.id` are `BIGINT`, but the lookup
  compared `a.tenant_id::text = $1` and `a.id::text = $4`, defeating tenant/PK
  indexes on every token exchange. Tenant/selector values are now parsed to
  `i64` and compared as `a.tenant_id = $1` / `a.id = $4`; invalid/non-numeric
  selectors remain a no-match (same external behavior).
- Fixed the same column-side casts in the deploy repository
  (`apps.rs retrieve_app_repo`, `support.rs resolve_app_internal_id`, and
  `factory_reconcile.rs` installation-anchor ownership check): numeric id
  selectors are parsed and bound as `bigint`; reconcile checks guard the cast
  with a canonical decimal regex on the text side so `deploy_app.id` uses its
  PK index without failing on malformed anchors (`7f34c86`).
- Normalized metadata headers on pre-existing migrations 0030/0032–0036
  (rollback token, reversible flag, lock timeout) so
  `check-database-framework-standard.mjs` passes for the module.
- Added contract test `tests/contract/deploy-app-token-lookup-index.contract.test.mjs`;
  `cargo check -p sdkwork-deploy-app-token --locked` passes.

### 6.5 Updated Audit Snapshot

After the fixes above (and concurrent workspace fixes), the audit tool reports
(excluding `DROP TABLE`/retired tables now ignored by the audit parser):

| Measure | Initial | Latest |
| --- | ---: | ---: |
| Tables parsed | 1,912 | 1,911 |
| Columns | 31,597 | 31,437 |
| Explicit indexes | 4,292 | 4,651 |
| Tenant-missing-index tables | 91 | 35 |
| FK unindexed | 567 | 181 |
| `COUNT(*) OVER()` files / repos | 71 / 16 | 70 / 15 |
| `SELECT *` files / repos | 39 / 22 | 38 / 21 |
| `OFFSET` files / repos | 199 / 52 | 199 / 52 |
| Leading-wildcard `LIKE`/`ILIKE` files | 28 / 17 | 28 / 17 |
| JSON extraction files | 78 / 23 | 78 / 23 |
| `sdkwork-deployments` structural score | 233 | 114 (tenant 0, FK 0) |
| `sdkwork-webserver` structural score | 75 | 54 (tenant 0, FK 0, window 0) |

Recent fixes reflected in this snapshot:

- `sdkwork-deployments` (`7f34c86`, `b8a2db7`): removed column-side `::text`
  predicates on `deploy_app` lookups/joins, added 95 supporting indexes in
  `0043_deploy_reference_and_tenant_indexes` (71 FK/reference leading indexes
  across 69 tables + tenant-scope indexes for 26 tables; dropped/retired tables
  excluded), baseline parity and `deploy-reference-indexes.contract.test.mjs`
  added. Validator and `cargo check -p sdkwork-intelligence-deploy-repository-sqlx --locked`
  pass (pre-existing warnings only).
- `sdkwork-webserver` (`12df3b7f`): added tenant-leading env/health-check list
  indexes, removed last dead window-count text, tenant-missing and FK-unindexed
  now zero.
- Audit tool (`tools/audit-workspace-sql-performance.mjs`): ignores tables that
  are created and later `DROP TABLE`d in the consolidated baseline so retired
  compatibility tables no longer inflate findings; test covers the regression.

- `sdkwork-company` (`7476eab`), `sdkwork-knowledgebase` (`9cda739`),
  `sdkwork-cms` (`45d7f4e`), `sdkwork-drive` (`4478452`),
  `sdkwork-documents` (`3e6e975`), and `sdkwork-messaging` (`9c61569`):
  added online concurrent migrations plus baseline parity and contract tests for
  every remaining FK/reference supporting index (37 + 11 + 43 + 53 + 9 + 11
  indexes). Drive's pre-existing migration metadata headers (0008–0013) were
  normalized so the module validator passes.
- `sdkwork-deployments` (`b8a2db7`): added 95 reference/tenant-scope indexes in
  `0043_deploy_reference_and_tenant_indexes` with baseline parity; its
  `fkUnindexed` is now 0 and `tenantMissingIndex` is 0 (retired template tables
  are excluded).
- Another clean-repo cohort was fixed in the same pattern:
  `sdkwork-music` (`904d105`, 31 indexes), `sdkwork-generations`
  (`eb3c92c`, 6), `sdkwork-memory` (`f24aa00`, 33),
  `sdkwork-customerservice` (`3fa3e33`, 12), `sdkwork-course` (`8d11d46`, 1),
  `sdkwork-iam` (`d3043b15`, 18), and `sdkwork-account` (`6993567`, 2):
  103 reference/tenant supporting indexes with baseline parity, concurrent
  migrations, down migrations, and contract tests; module validators pass.

- Another 25 clean-repository cohort added 153 reference/tenant supporting
  indexes (`agents`, `aiot`, `appbase`, `audio`, `browser`, `canvas`, `cms`,
  `comments`, `community`, `compute`, `drama`, `drive`, `feeds`, `github`, `im`,
  `llm`, `mail`, `merchandise`, `missory`, `modelkit`, `news`, `notes`,
  `order`, `skills`, `stocks`), committed by module with baseline parity,
  concurrent up/down migrations, and contract tests. Based on the same parser,
  remaining tenant-missing / FK-unindexed structural debt is concentrated in
  actively-modified `sdkwork-cloudrouter` and `sdkwork-dsh-server`; rerun
  `node tools/audit-workspace-sql-performance.mjs --workspace ..` for the live
  totals.

### 6.6 Query-window remediation — `sdkwork-account` (commit `7129596`)

Replaced all four `COUNT(*) OVER()` list queries (`list_billing_history`,
`list_billing_policies`, `list_account_holds`, `list_wallet_transactions`, and
`list_points_lots`) with separate filtered `SELECT COUNT(*)` statements using the
same scope/filter binds, removed the unused `sdkwork_utils_rust` window-column
imports, added a stable `hold.id DESC` tie-breaker on the holds list, and added
`tests/contract/account-list-query-shape.contract.test.mjs`. The count now scans
only the count path without projecting/sorting page rows through a window.

Remaining structural leaders after this pass: `sdkwork-cloudrouter`
(tenant-missing 4, FK-unindexed 26, duplicate-leading 199), `sdkwork-order`
(4 / 8 / 55 at its prior snapshot; new reference migration landed), plus
duplicate-leading index cleanup candidates and nullable-scope type debt.
Query-pattern leaders remain `sdkwork-cloudrouter`, `sdkwork-payment`,
`sdkwork-order`, and `sdkwork-drive`; they remain in the §4 remediation ledger
for the next cohorts.
