# Performance And Scalability Standard

- Version: 1.2
- Scope: API latency, frontend responsiveness, database query budgets, database slow-query logging/monitoring thresholds, canonical field/type query impact, SDK behavior, rate limits, capacity planning
- Related: `API_SPEC.md`, `PAGINATION_SPEC.md`, `WEB_BACKEND_SPEC.md`, `DATABASE_SPEC.md`, `FRONTEND_SPEC.md`, `OBSERVABILITY_SPEC.md`, `TEST_SPEC.md`

This standard defines minimum performance discipline for reusable modules and shared APIs. Performance requirements must be explicit enough to test, monitor, and preserve across Java/Rust implementations, standalone/cloud deployment profiles, and supported runtime targets.

## 1. Performance Classes

| Class | Examples | Requirement |
| --- | --- | --- |
| P0 | Auth/session, tenant selection, current user, permission hints | Must be fast, cached safely, and monitored |
| P1 | Interactive CRUD and lists | Must have pagination, bounded filters, and predictable latency |
| P2 | Background jobs, reports, exports, AI generation | Must be asynchronous or explicitly long-running |
| P3 | Admin diagnostics, maintenance, migration | May be slower but must be bounded and observable |

Rules:

- Every reusable API resource `SHOULD` declare a performance class.
- P0/P1 APIs `MUST` avoid unbounded scans, unbounded response bodies, hidden N+1 calls, and in-process pagination (`PAGINATION_SPEC.md` §2).
- P2/P3 operations `SHOULD` use job resources, progress APIs, events, or callbacks instead of blocking interactive requests.
- Import, export, report generation, AI execution, media processing, provider synchronization, and other long-running operations that cannot meet the declared synchronous latency budget `MUST` use `API_SPEC.md` section 15.4 async command semantics instead of holding a normal HTTP request open.
- Web backend services and repositories `MUST` implement the declared performance class from the API contract. A fast OpenAPI contract with an unbounded repository query is not standards-compliant.

## 2. API Budgets

Default targets for production-like environments:

| Metric | P0 | P1 | P2/P3 |
| --- | --- | --- | --- |
| p95 latency | <= 300 ms | <= 800 ms | documented per operation |
| max page size | 100 | 200 | documented |
| default page size | 20-50 | 20-100 | documented |
| request timeout | <= 10 s | <= 30 s | documented |

Rules:

- List APIs `MUST` have pagination or explicit bounded cardinality.
- Search/filter APIs `MUST` document supported filters and sort keys.
- Expensive commands `SHOULD` support idempotency keys.
- API responses `SHOULD` avoid embedding large related collections; use subresources or explicit expansion.
- Handler/controller code `MUST NOT` hide extra backend calls that materially change the operation budget, such as per-row provider calls or per-row SDK calls in a list response.
- Service/use-case code `SHOULD` make expansion and hydration behavior explicit in request parameters, operation documentation, or a separate subresource.

### 2.1 High-Concurrency List Budget

Rules:

- P0/P1 list memory `MUST` be proportional to `page_size`, not total matched rows.
- Inbox, messages, feeds, notifications, logs, and other fast-growing interactive lists `MUST` default to cursor/keyset pagination.
- Deep `OFFSET` on fast-growing tables is forbidden unless an approved bounded admin use case caps the page range.
- List metrics `MUST` expose latency, slow-query count, rows scanned or index-step cost where available, error rate, rate-limit hits, and saturation.

## 3. Database Budgets

Rules:

- High-frequency list queries `MUST` map to indexed access paths.
- Multi-tenant queries `MUST` include tenant isolation keys in query predicates and index design.
- Query plans for L2/L3 tables `SHOULD` be reviewed when new filters or sort orders are added.
- Large table migrations `MUST` have an online/expand-contract plan.
- Denormalized read models `SHOULD` declare source, freshness, rebuild, and drift detection.
- Repository methods used by P0/P1 operations `MUST` have bounded query shapes: explicit limit, indexed filter/sort path, and tenant/data-scope predicates where applicable.
- Repository methods `MUST NOT` perform authorization-blind broad reads and rely on service code to filter large result sets in memory.
- Repository list methods `MUST NOT` load unbounded result sets and paginate with `skip`/`take`/`slice` in service code; see `PAGINATION_SPEC.md`.
- High-volume list and statistics queries `MUST` follow `DATABASE_SPEC.md` section 13.1: hot rows keep typed scalar projections; large request/response bodies, snapshots, and metadata live in scoped detail tables; list/statistics SQL `MUST NOT` select, detoast, parse, join, filter, sort, or aggregate payload columns.
- Production database resource governance `MUST` follow `DATABASE_SPEC.md` sections 17, 20.6, 23.1, and 33.6: bounded session `statement_timeout`/`lock_timeout`/`idle_in_transaction_session_timeout`, workload-specific `work_mem`/temp/parallel/pool budgets, capped batch/export/cursor sizes, per-tenant noisy-neighbor quotas, and pageable alerts before storage/WAL/temp/connection exhaustion.
- List/detail workloads `MUST` resolve the bounded page before joining dimensions/rollups and `MUST` expose full payloads only through a page-bounded scoped detail read, not inside the default list response.
- Payload-bearing table performance evidence `MUST` include PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` plus heap/TOAST/index size and vacuum-freshness observations before and after the change (`DATABASE_SPEC.md` section 13.1.7).
- Provider adapter calls inside P0/P1 service paths `MUST` be bounded, cached safely, batched, or moved to asynchronous workflows when they cannot meet the operation budget.

### 3.1 Database Query Performance And Type Budgets

These defaults govern a single repository statement on reference production-like hardware; a stricter query contract or measured service SLO overrides them, and any wider budget requires a dated exception with plan evidence and a removal milestone (`DATABASE_SPEC.md` section 10.4).

| Budget dimension | P0 | P1 | P2/P3 |
| --- | --- | --- | --- |
| Single statement p95 | <= 50 ms | <= 200 ms | Declared per operation |
| Access path | PK/unique or covering indexed lookup; no sequential/full unindexed scan | Indexed access for every filter/sort/join; no scan on tables/partitions above declared bounded-reference size (default 10,000 rows) | Declared; bounded batch/progress and cancellation |
| Rows examined per returned row | Indexed page/shape; default review threshold <= 20x | Default review threshold <= 20x | Declared; analytics/export jobs bounded and monitored |
| Sort/hash/temp spill | None beyond declared `work_mem` (target zero) | None on default page; declared/alerted if bounded | Bounded, alerted, and justified |
| Planner estimate vs actual rows | Within default 10x review factor | Within default 10x review factor | Declared; misestimate remediation planned |
| Bind/query shape | Typed binds matching column type; bare indexed columns; no column-side cast/function; no leading-wildcard search | Same | Same; declared search index for text search |
| Pagination | Keyset matching an index; `limit + 1` for `has_more`; no `COUNT(*)` history scan; no deep `OFFSET` | Keyset/indexed page; bounded count or rollup; no deep `OFFSET` | Bounded batch/cursor with progress |

Rules:

- Query budgets `MUST` be backed by representative `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` evidence over empty/typical/skewed/max parameter sets and both login scopes, reviewed against `DATABASE_SPEC.md` section 10.4; evidence `MUST` be refreshed after index, predicate, join, type, partition, statistics, or PostgreSQL major-version changes.
- Every `P0`/`P1` filter, sort, join, and FK/reference lookup `MUST` map to a declared index access path. Composite index order follows scope/equality -> range -> sort/keyset -> unique tie-breaker; foreign-key/reference columns carry a leading supporting index; partial/expression/covering indexes must match the query predicate/expression and measured benefit (`DATABASE_SPEC.md` sections 10.1, 10.2, `DB180`, `DB183`).
- Query predicates `MUST` be sargable: no function/cast/arithmetic around indexed columns unless a matching expression index is declared; bind parameter types match column types; timestamp ranges use typed half-open bounds; leading-wildcard `LIKE`/`ILIKE` and regex on large tables require a declared full-text/trigram/prefix index (`DATABASE_SPEC.md` section 10.2, `DB182`).
- Lists, details, summaries, and exports `MUST` resolve the bounded page/keyset first, then join/hydrate only page-scoped rows; N+1 hydration, per-row remote calls, unbounded `COUNT(*)`, window/`DISTINCT` over history, sort/aggregate-before-`LIMIT`, and unbounded `IN`/batch lists are forbidden (`DATABASE_SPEC.md` sections 10.2, 13.1.4, 20.5, `DB184`, `DB185`).
- Shared field families `MUST` use one canonical logical/physical type across tables/modules, exact FK/join type equality, `TIMESTAMPTZ` instants, native `BOOLEAN` flags, one enum representation per enum, exact numeric/money representation, and bounded `JSONB`; implicit casts between text/numeric/timestamp identifiers are performance and contract defects (`DATABASE_SPEC.md` section 8.4, `DB171`–`DB180`).
- Bulk loads/backfills/imports `MUST` use bounded batches or `COPY`, matching `ON CONFLICT` upserts, and run `ANALYZE` on affected tables; skewed/correlated predicates use raised statistics or extended statistics; autovacuum/fillfactor/index-maintenance tuning requires measured bloat/update evidence (`DATABASE_SPEC.md` section 10.3, `DB187`–`DB189`).
- Production slow-query observability `MUST` track normalized, redacted fingerprints (`pg_stat_statements` or managed equivalent), per-role `statement_timeout`/`lock_timeout`/`idle_in_transaction_session_timeout`, `work_mem`/temp limits, and pool saturation; raw literals, tenant identifiers, secrets, and payloads `MUST NOT` appear in metrics or logs (`DATABASE_SPEC.md` sections 10.4, 20.6, `DB142`, `DB147`, `DB190`).
- Repository SQL contract tests `MUST` assert explicit projections, scope predicates, keyset/limit bounds, batch caps, no `OFFSET` on high-growth lists, no function/cast around indexed columns, no N+1 call growth, and page-before-join shape; representative seeded PostgreSQL plan smoke tests `MAY` assert explicit red flags (sequential scan on a large table, external spill) without pinning exact planner node trees (`DATABASE_SPEC.md` section 10.4).
- Every database statement exceeding the default **500 ms** slow-query threshold `MUST` emit a graded slow-query record and increment database performance metrics per `DATABASE_SPEC.md` section 10.6 and `LOG_SPEC.md` §11.1. Workloads may lower the threshold; raising it above 500 ms requires a dated exception. Successful slow statements are `WARN` `db.query.slow` with tier `slow` (>500–1000 ms), `severe` (>1000–5000 ms), or `critical` (>5000 ms); failed/timed-out/cancelled slow statements emit `db.query.failed` with error/tier attributes without duplicating the outer authoritative `ERROR`.
- Slow-query records `MUST` carry `durationMs`, normalized `sdkwork.db.query_fingerprint`, optional bounded `sdkwork.db.query_template` with `$n` placeholders, workload class, tier/threshold, trace/operation correlation, optional rows/pool-wait/plan fingerprint, and never raw SQL/bind values/DSN/secrets/PII. They are emitted through the host logger/redactor as NDJSON (stderr for WARN/ERROR), bounded against record size, not silently sampled away, and counted in metrics even if the log sink fails.
- Database performance monitoring `MUST` export `sdkwork_db_query_execution_duration_seconds` (buckets covering 50 ms–60 s including 0.5/1/2/5/10/30), `sdkwork_db_slow_query_total`, `sdkwork_db_query_failure_total`, and pool saturation/acquire-wait metrics with low-cardinality labels only (no SQL/fingerprint/table/tenant ids). Alerts `MUST` cover sustained slow-query rate, critical-tier records, P95/P99 breaches against section 3.1 budgets, timeouts/deadlocks, temp spill, and pool saturation; tuning reviews pair top-N slow fingerprints with `pg_stat_statements` and representative `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` evidence.

## 4. Frontend Budgets

Rules:

- Initial route render `SHOULD` avoid loading unrelated feature modules.
- Shared modules `SHOULD` be code-splittable when they include route-sized UI.
- P0 session/current-user calls `SHOULD` be cached with clear invalidation on logout, tenant switch, and permission change.
- UI lists `MUST` handle pagination or virtualization when item count can grow.
- Interactive UI lists `MUST` request server pages via SDK `cursor`/`page` parameters and `MUST NOT` use client-side `slice` over fully downloaded arrays (`PAGINATION_SPEC.md` §8).
- Desktop/native modules `SHOULD` avoid blocking the main UI thread for file, process, or local backend calls.

## 5. SDK Behavior

Rules:

- SDKs `SHOULD` expose timeout, retry, abort/cancel, and request-id options when the language supports them.
- SDK retries `MUST` be disabled or conservative for non-idempotent operations unless idempotency keys are used.
- SDK pagination helpers `SHOULD` preserve page boundaries and must not auto-fetch unbounded datasets by default.
- SDK error types `SHOULD` expose status, problem type, error code, traceId, and retryability.

## 6. Capacity And Quotas

Rules:

- Tenant-level quotas `SHOULD` be explicit for storage, API rate, concurrent jobs, integrations, and AI workloads.
- Rate limits `MUST` protect login, verification, password reset, token refresh, expensive search, exports, and provider callbacks.
- Quota/rate-limit responses `MUST` use standard problem details and safe retry metadata.
- Capacity assumptions for L3 domains `SHOULD` be recorded with expected tenant count, users per tenant, rows per tenant, and growth rate.

### 6.1 Large-Scale Concurrency Baseline

Production applications MUST declare a concurrency baseline (in the
application topology spec or an explicit performance annex) with the following
metrics:

| Metric | Baseline target | Notes |
| --- | --- | --- |
| Steady-state throughput (p95, one replica) | >= 50 req/s | Mixed list/CRUD workload |
| Sustained peak throughput (30 min) | >= 3x steady-state | Autoscaling headroom |
| Interactive list/inbox concurrency | >= 10,000 tenants or a documented per-tier bound | Backed by indexed access paths, never full scans |
| Concurrent streaming AI turns per gateway | >= 100 | Bounded provider worker pool with rejection metrics |
| p95 latency at peak | P0 <= 300 ms, P1 <= 800 ms | Unchanged from section 2 |
| Request timeout under load | P0 <= 10 s, P1 <= 30 s | Unchanged from section 2 |
| Offset list page number | <= 10,000 | Beyond this, cursor pagination is required (PAGINATION_SPEC section 3) |

Rules:

- The declared baseline MUST be demonstrated with load tests and production
  query plans before launch (bounded indexed projections plus query-plan
  evidence; in-memory indexes or source-level assertions are not sufficient).
- Capacity documentation MUST record expected tenant count, users per tenant,
  rows per tenant, and growth rate (section 6).
- A service that cannot meet the baseline MUST declare a lower documented
  tier instead of claiming large-scale readiness.
- Streaming AI execution MUST NOT hold interactive HTTP requests open beyond
  the declared timeout; durable turn persistence and async completion are
  required (section 1 P2/P3 rules).

## 7. Acceptance Checklist

- [ ] API has pagination/bounded response design.
- [ ] High-volume list/statistics queries read narrow hot-row scalar columns; large request/response/snapshot/metadata payloads are isolated in scoped detail tables and fetched only through bounded detail reads (`DATABASE_SPEC.md` section 13.1).
- [ ] Expected latency and timeout behavior are documented.
- [ ] Database access path and tenant index strategy are clear.
- [ ] Field definitions follow the canonical field-family type map (`DATABASE_SPEC.md` section 8.4): one physical type per shared field family, exact FK/join type match, `TIMESTAMPTZ` instants, `BOOLEAN` flags, one enum representation, exact money/rate numeric types, `TEXT`/bounded `VARCHAR`, bounded `JSONB`.
- [ ] P0/P1 queries are sargable (bare indexed columns, typed binds, half-open timestamp bounds, no leading-wildcard search without a declared index), page-bounded before joins, free of N+1/deep `OFFSET`/unbounded `COUNT(*)`, and backed by declared composite/FK/partial/covering index access paths.
- [ ] Representative `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` evidence covers empty/typical/skewed/max parameters and both login scopes, satisfies section 3.1 budgets, and is refreshed after schema/statistics/data-distribution/PostgreSQL-major changes.
- [ ] Bulk loads/backfills run `ANALYZE`, use bounded batches/`COPY`/matching `ON CONFLICT` upserts, and autovacuum/fillfactor/index-maintenance tuning has measured bloat/update evidence.
- [ ] Slow-query logging/monitoring is active with the 500 ms default threshold and graded tiers, structured redacted `db.query.slow`/`db.query.failed` records through the host logger, duration histogram/slow/failure/pool metrics, alerts, counted volume control, and a documented top-N slow-query tuning workflow.
- [ ] Web backend service/repository implementation enforces the same performance class, pagination, query bounds, and tenant/data-scope predicates as the API contract.
- [ ] No list/search path performs in-process full collect + slice (`PAGINATION_SPEC.md`).
- [ ] Frontend handles large lists and does not block the main thread.
- [ ] SDK retry/pagination behavior is safe.
- [ ] Metrics exist for latency, errors, rate limits, and saturation.
