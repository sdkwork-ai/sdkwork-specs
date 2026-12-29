# Performance And Scalability Standard

- Version: 2.0
- Scope: API latency, client page-load and interaction budgets, code splitting and entry graph budgets, static asset delivery/compression/caching, frontend responsiveness, database query budgets, database slow-query logging/monitoring thresholds, canonical field/type query impact, SDK behavior, rate limits, capacity planning, high-concurrency web delivery, and performance-security delivery boundaries
- Related: `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `LIST_QUERY_SPEC.md`, `API_SPEC.md`, `PAGINATION_SPEC.md`, `WEB_BACKEND_SPEC.md`, `DATABASE_SPEC.md`, `FRONTEND_SPEC.md`, `FRONTEND_CODE_SPEC.md`, `SECURITY_SPEC.md`, `CACHE_SPEC.md`, `SDKWORK_WEBSERVER_SPEC.md`, `OBSERVABILITY_SPEC.md`, `TEST_SPEC.md`

This standard defines minimum performance discipline for reusable modules, shared APIs, and every client application surface. Performance requirements must be explicit enough to test, monitor, and preserve across Java/Rust implementations, standalone/cloud deployment profiles, and supported runtime targets.

`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` is the architecture authority for page-level loading: route splitting, entry graph budgets, bundle gates, HTML boot shaping, asset delivery, SSR, and cross-architecture (PC, H5, Flutter, mini program, native, desktop, Unity) first-screen rules. This standard owns the measurable budgets and acceptance criteria; both documents are normative together.

- Changelog v2.0: section 4 expanded into page-class load budgets, route splitting, static delivery/caching, data/render runtime, high-concurrency delivery, security boundary, and measurement gates, aligned with `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`.

## 1. Performance Classes

| Class | Examples | Requirement |
| --- | --- | --- |
| P0 | Auth/session, tenant selection, current user, permission hints | Must be fast, cached safely, and monitored |
| P1 | Interactive CRUD and lists | Must have pagination, bounded filters, and predictable latency |
| P2 | Background jobs, reports, exports, AI generation | Must be asynchronous or explicitly long-running |
| P3 | Admin diagnostics, maintenance, migration | May be slower but must be bounded and observable |

Rules:

- Every reusable API resource `SHOULD` declare a performance class.
- P0/P1 APIs `MUST` avoid unbounded scans, unbounded response bodies, hidden N+1 calls, per-row queries/requests, and in-process pagination (`LIST_QUERY_SPEC.md` §3, `PAGINATION_SPEC.md` §2).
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

## 4. Client Page-Load And Frontend Budgets

Architecture rules for these budgets live in `APP_PERFORMANCE_ARCHITECTURE_SPEC.md` (route splitting, entry graph, HTML boot, asset delivery, cross-architecture matrix). The measurable budgets below are mandatory for every client root.

### 4.1 Page Classes And Hard Load Budgets

Every client route `MUST` be classified and measured against its class budget. The initial graph is measured from the built HTML entry (entry script + module preloads + CSS + static import closure); unrelated lazy route chunks are excluded.

| Page class | Initial JS (gzip) | Initial CSS (gzip) | Initial total (gzip) | Largest initial chunk | Initial assets |
| --- | --- | --- | --- | --- | --- |
| `web-desktop` (PC, desktop shell renderer, pad) | <= 400 KiB | <= 48 KiB | <= 448 KiB | <= 160 KiB | <= 96 |
| `web-mobile` (H5 shell, mobile web) | <= 260 KiB | <= 40 KiB | <= 300 KiB | <= 150 KiB | <= 64 |
| `transactional` (dedicated cashier/auth/reset/callback entry) | <= 120 KiB | <= 10 KiB | <= 130 KiB | <= 32 KiB | <= 32 |
| `static-web` (content/landing/help) | JS <= 50 KiB when used; content readable without JS | <= 60 KiB | <= 110 KiB | <= 50 KiB | <= 24 |
| `admin-dense` | inherits `web-desktop`, all admin routes lazy | inherits `web-desktop` | inherits `web-desktop` | inherits `web-desktop` | inherits `web-desktop` |
| `native-mobile` (Flutter mobile, native Android/iOS/HarmonyOS) | n/a | n/a | n/a | n/a | n/a (`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §2 non-browser table) |
| `mini-program` (mini program, uni-app `MP_*`) | n/a | n/a | n/a | n/a | n/a (root package target <= 1.5 MiB under 2 MiB platform limit) |
| `desktop` (Tauri/Electron/Capacitor desktop renderer) | inherits `web-desktop` where web renderer | inherits `web-desktop` | inherits `web-desktop` | inherits `web-desktop` | inherits `web-desktop` (cold start <= 3 s) |
| `unity` | n/a | n/a | n/a | n/a | n/a (minimal boot scene, Addressables per feature) |

Rules:

- The first screen `MUST NOT` download unrelated feature modules, admin/console bundles, editors, charts, PDF/office engines, 3D/maps/media players, WASM runtimes, or generated SDKs of other routes (`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §1, §3).
- Every PC/pad/H5/web route `MUST` be a dynamic-import/lazy route boundary. Static imports of route implementations in a router or shell are forbidden. Auth/sign-in/OAuth pages are their own lazy boundary separate from the authenticated shell.
- Route/capability feature services and generated SDK clients are also on-demand boundaries: no shell-wide eager service composition or boot-time `Promise.all` of all SDK imports; client getters are memoized per session/auth scope, optional aggregate ports load on invocation, and route load has localized loading plus retryable error state (`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §1, §3, §9).
- A normal lazy route chunk `SHOULD` be <= 300 KiB gzip; a single lazy chunk > 500 KiB gzip `MUST` be split or carry a registered exception. Heavy capability chunks are always on-demand.
- Dedicated transaction pages `MUST` use their own HTML/CSS entry and `MUST NOT` preload framework/console chunks; framework-free entry is preferred where the page does not need the SPA shell.
- Core Web Vitals targets (field p75 or declared lab baseline): LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1, TTFB <= 0.8 s, FCP <= 1.8 s. Long main-thread tasks `SHOULD` be <= 50 ms.
- Every web build `MUST` enforce its budgets in a CI/release gate (`node <sdkwork-specs>/tools/audit-web-app-bundle-budget.mjs --dist <dir> --html <entry> --class <page-class>`, or a repository-local gate that enforces the same or stricter limits and the same initial-graph definition). A build that exceeds the budget or lacks lazy route chunks fails.
- Static architecture evidence `MUST` pass `node <sdkwork-specs>/tools/check-app-performance-standard.mjs --root <repo-root>`. Every client application root (browser and non-browser) `MUST` declare `specs/performance.spec.json` with an architecture-matching entry `kind`, page class, budget fields, non-empty `lazyBoundaries`, `gateCommand`, and `evidence`; declared budgets `MUST` be at or below the page-class/startup caps in this section, browser entries `MUST` declare `html`, and lazy-route SPA entries `MUST` require at least one lazy route chunk. The static gate fails on a missing contract, architecture mismatch, missing entry HTML, or a declared budget looser than the standard caps (`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §9, §11, §14).
- Non-browser startup defaults (`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §2, §9): native/Flutter/mini-program first interactive content p75 <= 2.0 s on the declared mid-tier baseline, desktop cold start <= 3 s, page/route transition <= 300 ms, 60 fps frame budget (16.7 ms) with jank frames < 5%, no first-screen bundle of unopened feature assets; mini-program root package target <= 1.5 MiB under the platform 2 MiB limit with non-startup capabilities in subpackages; Unity minimal boot scene with Addressables per feature/scene and platform stripping/compression.
- Every repository and nested app/module `AGENTS.md` `MUST` carry the current `SDKWORK-APP-PERFORMANCE-STANDARD` managed block (refresh with `node <sdkwork-specs>/tools/sync-agent-app-performance-standard.mjs --workspace <workspace-root> --recursive --apply`; verify with `--recursive --check`).

### 4.2 Static Delivery, Compression, And Caching

Rules:

- Production JS/CSS/font/media assets `MUST` carry content hashes. Emitted static payloads >= 1 KiB (`js`, `css`, `html`, `json`, `svg`, `wasm`) `MUST` have `.gz` and `.br` sidecars (verified byte-identical) or the edge `MUST` compress dynamically with equivalent settings.
- Cache policy: content-hashed `/assets/*` `public, max-age=31536000, immutable`; HTML entries `no-cache` (revalidate); `/runtime-env.json` and runtime env scripts `no-store`/`no-cache`; API and uploaded media follow `API_SPEC.md`, `CACHE_SPEC.md`, and `DRIVE_SPEC.md`.
- Public origins `MUST` serve HTTP/2+ with TLS, `gzip_static`/Brotli static serving where supported, and preconnect only to the required API origin(s). Static artifacts `MUST` be served by the webserver edge/CDN, not streamed by the application server.
- Production public output `MUST NOT` include source maps or sourceMappingURL references; secrets and private endpoints are forbidden in static output (`SECURITY_SPEC.md` §4).

### 4.3 Images, Fonts, And Runtime

Rules:

- Images `MUST` reserve dimensions/aspect ratio (CLS), lazy-load below the fold, avoid lazy-loading the LCP image, and use modern responsive formats/sized thumbnails. At most one image per screen may use `fetchpriority="high"`.
- Fonts `SHOULD` use system stacks or self-hosted WOFF2 subsets with `font-display: swap`; at most critical fonts are preloaded and remote fonts must not block first paint.
- P0 session/current-user/runtime/branding calls `SHOULD` be cached with clear invalidation on logout, tenant/organisation switch, and permission change. First-screen fetches are bounded, deduplicated/single-flight, cancellable, and timeout-bounded; retries are bounded and jittered; token refresh is single-flight.
- UI lists `MUST` handle pagination or virtualization when item count can grow; interactive lists request server pages via SDK `cursor`/`page` parameters and `MUST NOT` use client-side `slice` over fully downloaded arrays (`PAGINATION_SPEC.md` §8). Lists beyond ~100 rows virtualise.
- Every list/search path `MUST` follow `LIST_QUERY_SPEC.md`: per-row queries, related lookups, counts, or SDK calls (N+1 fan-out) are forbidden; a page's query/request count is a documented constant independent of row count, related fields are batch-hydrated by the owner module, and row components render hydrated rows without mount-time per-row fetching. Verify with `tools/check-pagination.mjs --workspace <workspace-root>` and `tools/sync-agent-list-query-standard.mjs --root . --check`.
- Main-thread work `MUST NOT` block on file/process/local or heavy compute; offload to Worker/idle/native background. Use transitions/coalescing for non-urgent updates and pause offscreen/hidden work.
- SSR/SSG `MUST` be bounded in time/concurrency with a static/CSR fallback; personalised SSR stays uncached; hydration is route/island-bounded where supported.

### 4.4 High-Concurrency Client Delivery And Security Boundary

Rules:

- Public pages and immutable artifacts are static-first and edge-cached so browser traffic does not scale origin application replicas. SSR/edge compute has concurrency caps, timeouts, bounded upstream calls, and no per-asset DB/transaction work.
- Client traffic amplification (retry/likes) `MUST` be bounded: bounded retries with backoff+jitter, single-flight token refresh/session load, deduplicated mount fetches, `429`/`Retry-After` respect, and no unbounded polling. Rate limits follow `SECURITY_SPEC.md` §5.
- Performance delivery `MUST` preserve security: production CSP (at least `default-src 'self'`, `script-src 'self'` without `unsafe-inline`/`eval`, `object-src 'none'`, `base-uri 'self'`, bounded `connect-src`), HSTS, `nosniff`, referrer/permissions policy, SRI for declared third-party resources, no undeclared third-party scripts, and no secrets/tokens/source maps in public artifacts (`SECURITY_SPEC.md` §4, `APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §10).
- Capacity claims require load-test evidence (`section 6.1`) plus cache-cold client load evidence on the declared device/network baseline; a warm-cache developer-machine measurement does not satisfy the standard.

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
- [ ] The home/first route and dedicated transactional entries meet their page-class entry budgets from the built HTML graph (JS/CSS/total/largest chunk/asset count), with route-level dynamic imports and no forbidden heavy library/admin bundle in the entry graph.
- [ ] Production static output is content-hashed, precompressed (`.gz`/`.br` or declared edge compression), immutable-cached for assets, no-cache for HTML/runtime env, source-map-free, and served static-first by the edge/CDN.
- [ ] Images/fonts/media follow sizing, lazy-loading, subsetting, and CLS rules; first-screen data fetching is bounded and single-flight.
- [ ] Performance budgets run in a CI/release gate (`check-app-performance-standard.mjs` and `audit-web-app-bundle-budget.mjs` or an equivalent stricter repository gate) with recorded Core Web Vitals/startup evidence; exceptions are registered with owner and removal milestone.
- [ ] Security headers/CSP/SRI/no-secret rules are verified for the built and deployed output.
- [ ] Frontend handles large lists and does not block the main thread.
- [ ] SDK retry/pagination behavior is safe.
- [ ] Metrics exist for latency, errors, rate limits, and saturation.
