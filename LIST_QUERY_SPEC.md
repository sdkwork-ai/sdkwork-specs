# List Query Standard

- Version: 1.0
- Scope: every list/search read path across HTTP APIs, Rust/Java/Node services, SQL or in-memory repositories, projection/read models, generated SDKs, BFF/adapters, SSR/edge loaders, and interactive frontend/desktop/mobile lists
- Related: `PAGINATION_SPEC.md`, `API_SPEC.md` (§14.1, §16, §18), `DATABASE_SPEC.md` (§20.5), `WEB_BACKEND_SPEC.md` (§12), `RUST_CODE_SPEC.md`, `TYPESCRIPT_CODE_SPEC.md`, `FRONTEND_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md` (§9), `PERFORMANCE_SPEC.md`, `TEST_SPEC.md`, `CODE_REVIEW_SPEC.md`, `QUALITY_GATE_SPEC.md`

This standard is the canonical SDKWork rulebook for how a list is queried, hydrated, projected, returned, and consumed. It exists because an N+1 row fan-out (fetching each visible row's detail, members, count, status, usage, or other relation with a separate query or request) turns an O(1)-round-trip page load into O(rows) or O(total records) load, saturates connection pools under concurrency, and couples clients to another module's row-level endpoints. Per-row querying is **strictly forbidden**.

## 1. Normative Language

The words `MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` are used with RFC-style meaning.

## 2. Definitions

| Term | Meaning |
| --- | --- |
| List page | One response from a list/search operation containing `items` and `pageInfo` (or a documented bounded ≤ 100 collection). |
| Row / item | One element of the list result that is rendered or returned to a consumer. |
| Row fan-out / N+1 | Executing one query, repository call, external request, or SDK operation **per row/item** (or per distinct value discovered only from each row) while serving or rendering a list. |
| Batch hydration | Loading related data for the whole page in a bounded number of set-based queries keyed by the page's item ids. |
| List DTO / projection | The response schema of the list operation, including scalar summaries, precomputed counts, and explicitly bounded nested collections. |
| Owner module | The independent module that owns the domain data, authorization, tenant/organization scope, query contract, and generated SDK for the resource. |

## 3. Core Prohibition: No Per-Row Queries Or N+1 Fan-Out

**Row fan-out is forbidden everywhere in the list path**: repository, SQL, ORM, service, BFF/aggregator, runtime projection, generated SDK consumer, frontend page/hook/store/component, SSR loader, and worker triggered by a list read.

A list request for `N` rows `MUST NOT` issue `O(N)` database queries, index lookups, external HTTP calls, cache round trips, or SDK requests. The number of round trips and queries for one list page `MUST` be a documented constant independent of `items.length` and total dataset size.

### 3.1 Forbidden Patterns

The following patterns `MUST NOT` appear in production list code:

| Layer | Forbidden pattern | Example |
| --- | --- | --- |
| SQL / repository | One `SELECT` per row id after fetching the page | `for row in rows { query("SELECT * FROM detail WHERE id = $1", row.id) }` |
| SQL / ORM | Lazy/eager relation loader that emits one statement per parent row | `for row in page { row.members().await? }`; ORM N+1 lazy relations |
| SQL aggregate | Per-row `COUNT(*)`, `SUM`, status lookup, or existence probe | `rows.map(|r| count_members(r.id))` |
| Service / handler | Loop or async map calling a repository/service/get operation per item | `for item in items { service.get_detail(item.id).await? }` |
| BFF / aggregator | Composing a list by calling another module's detail/member/list operation for each row | `rows.map(async r => membersApi.list(r.groupId))` |
| External provider | One synchronous HTTP request per row from a list handler | `rows.map(|r| provider.fetch_balance(r.id))` |
| SDK / frontend service | `Promise.all(items.map(item => client.x.members.list(item.id)))` or chained per-row fetches in effects/hooks | A table mounts and fires one `GET /.../{id}/members` per row/group |
| Frontend render | Per-row component `useEffect`/fetch that triggers on render/bind | `<Row` loads its own count/detail on mount; a virtualized list triggers O(visible) requests |
| SSE / batch script | Collecting a list only to issue per-row writes/queries without bounded batching | `for id in all_ids { fetch_detail(id) }` on a list request |

Bounded concurrency wrappers (`Promise.all` with a concurrency cap, worker pools, semaphores) and cancellable legacy fallbacks **do not make N+1 compliant**. They are damage control for a migration window only; they do not replace batch hydration.

### 3.2 Required Assembly

Every list operation `MUST` assemble its page with bounded work:

1. Fetch the page rows once with store-level filtering, sorting, and pagination (`PAGINATION_SPEC.md` §2, §5, §6).
2. Hydrate related data for the whole page in **one set-based query per relation/aggregate type** or a fixed number of batched queries (constant independent of row count), for example:
   - `WHERE parent_id = ANY($1::bigint[])` with the page's ids;
   - a `JOIN`, `LEFT JOIN`, `GROUP BY`, window function, `FILTER`, CTE, or `jsonb_agg` that returns the page projection in one statement;
   - or one batched lookup by all page keys into a `HashMap`/`Map` keyed by parent id.
3. Preserve page ordering and attached order deterministically; a missing relation projects as an empty list/scalar default, never as a second per-row query.
4. Keep result size bounded by `page_size` and the documented nested collection bound (for example `maxItems: 100`), and document that bound in the API contract.
5. Return the hydrated projection directly in the list DTO. Do not return bare ids and ask the client to resolve them row by row.

For the canonical reference incident, a list of accounts with their group memberships MUST return `memberships` (including member-level settings) from `upstreamAccounts.list` via one batched page query; the page MUST NOT call `upstreamAccountGroups.members.list` once per group.

### 3.3 Unbounded Or Expensive Relations

If a relation can be large or its rows cannot be bounded per list row:

- include only a scalar summary (count, latest status, first N items with an explicit cap) in the list DTO; compute aggregates in the same page query with a grouped/CTE aggregate, never per row;
- expose a dedicated paginated endpoint for that relation's full list, filtered by parent id (for example `GET /posts/{id}/comments?page=1&page_size=20`), and call it only on explicit user expansion/detail navigation, one parent at a time;
- never auto-fetch the relation for every row of a list page on mount, filter, poll, or render.

## 4. Architecture: High Cohesion, Low Coupling, High Concurrency

### 4.1 High Cohesion: Owner Owns The Whole List Read

The owning independent module `MUST` own the list contract end to end: input validation, tenant/organization scope, authorization, set-based query, batch hydration, aggregation, projection, sorting, pagination, and error mapping.

- A list DTO `MUST` contain every field the standard list view needs to render its rows and common summaries. If the owner contract lacks a field, repair the owner module's API/backend/tests, regenerate its SDK, and then consume it.
- A consumer `MUST NOT` rebuild missing list data by orchestrating another module's row-level operations. That is a missing-owner-contract defect, not a frontend workaround.
- Authorized scope (tenant/organization/user membership) `MUST` be resolved and bound once in the owner service before the page query and applied to every batched query; never re-resolve scope per row.

### 4.2 Low Coupling: Stable List Boundary

- Consumers depend only on the owner's generated SDK list operation and its documented DTO. They `MUST NOT` import the owner's persistence layer, internal repositories, or another module's private endpoints.
- Cross-module data needed on a list row belongs in the row owner's list projection (or an explicitly declared owner-provided batch endpoint), not in per-row calls between modules.
- List DTO extensions `SHOULD` be additive and versioned through the owner's contract and generated SDK. Removing/renaming fields follows `MIGRATION_SPEC.md`.
- UI components receive hydrated row models; row components `MUST NOT` fetch their own row detail/count/relation independently.

### 4.3 High Concurrency And Performance

- **Constant work per page:** for a page of `N` rows, SQL statement count, repository call count, and external network call count `MUST` be `O(1)` with respect to `N` (a fixed `K` independent of page size and tenant size). Document the expected `K` for the operation in its contract or service test.
- **Database efficiency:** page/filter/sort/hydrate in SQL; use indexed keyset/offset predicates, `IN`/`ANY` batch predicates on the page ids, joins/aggregates/CTEs, and bounded result sets. Avoid `OFFSET` on high-volume tables (`PAGINATION_SPEC.md` §3, `DATABASE_SPEC.md` §20.5).
- **No request amplification:** list requests `MUST NOT` create per-row fetches, fan-out queues, unbounded `Promise.all`, unbounded goroutine/task/tokio spawns, or retry storms. Batched follow-up work, if any, has a fixed duplicate-safe idempotency/rate budget.
- **Concurrency controls:** every external/optional enrichment is batched; when a fixed set of independent batch calls is unavoidable, bound concurrency, apply timeouts, propagate cancellation (`AbortSignal`/drop-safe cancellation), and use single-flight/dedupe for identical list mounts.
- **Caching/read models:** cache hydrated page projections or batch-map results, never cache per-row lookups as the only path. Cache keys include tenant/organization scope and are invalidated on writes. Precomputed counters/materialized projections are preferred for frequent counts.
- **Performance evidence:** new/changed list operations record expected statement/request count and meet `PERFORMANCE_SPEC.md` latency budgets. Large or high-concurrency lists need load/query-plan evidence (steady state, ≥3× peak headroom where required, p95 within budget) instead of optimistic assumptions.

## 5. API Contract And DTO Rules

OpenAPI list/search operations `MUST`:

- define a single list response item schema with all list-visible fields, including nested collections that are bounded by `maxItems` and documented cardinality;
- include precomputed scalar counters/summaries (for example `memberCount`) in the list item or list response rather than asking clients to count per row;
- declare pagination/filter/sort per `PAGINATION_SPEC.md` and `API_SPEC.md` §14.1/§16;
- keep list response payload size within `O(page_size × documented nested bound)`, never proportional to total related rows;
- update generated SDKs through the canonical generator after any contract/field change; do not hand-edit generated output.

If a relation is fetched on demand, the contract `MUST` expose it as a separate paginated child list operation (with parent id in the path/query and standard pagination), not as an implicit requirement to call a members/detail endpoint per list row.

## 6. Backend Implementation Rules

- Repositories `MUST` expose batch/set-based read methods for list hydration (`list_for_accounts(&[ids])`, `load_counts_by_parent(&[ids])`, joined page query). A repository method for one id `MAY` exist for single-resource retrieve/update, but list code `MUST NOT` call it inside a row loop.
- Services assemble a page through a fixed hydration pipeline: page query → zero or more batch hydration queries by page ids → keyed in-memory projection. Keep these phases explicit and testable.
- Transactions/consistency: batch queries for one page `MUST` use the same consistent snapshot/transaction boundaries required by the domain, and must not upgrade to per-row transactions or row locks.
- Input bounds: validate `page_size`, nested collection bounds, and filter sizes before executing queries. Bound `ANY(array)` input by `page_size` (≤ 200) and validate documented nested collection caps.
- Errors: a failed batch lookup fails the page with a typed domain/API error; do not silently swallow per-row failures or retry per row.
- Tests `MUST` prove constant query/request count: with a fake store/query counter or instrumented client, serving a page with 1 row and a page with `page_size` rows (and multiple related rows) results in the same query/call count, batches lose no row, and missing relations project as empty. For frontends, a component/hook test proves a table with many rows makes only the list request(s), not one request per row.

## 7. SDK Generation And Consumption

- Generated SDK list methods `MUST` return the hydrated list item DTO directly. They `MUST NOT` synthesize per-row detail/member calls or expose a helper that expands a list into per-row operations.
- SDK consumers (frontend services, BFF adapters, other modules) `MUST` use the owning module's list operation and render/return its rows; if a needed field is absent, record the gap and fix the owning module contract, tests, and SDK regeneration.
- No raw HTTP fallback, local mock/seed data, browser join across per-row endpoints, or hidden local persistence may replace missing hydrated list fields.
- Client retry/timeout/cancellation policies apply to the single list request/page; never retry failed per-row calls in a list loop.

## 8. Frontend / Client List Consumption

- On mount, filter change, sort change, or page/cursor change, an interactive list requests **one page** (or one bounded count+reread pair if the contract specifies it) from the server. No row component may independently fetch its own detail, members, count, usage, or status on render/mount.
- Forbidden in pages/hooks/services: `Promise.all(rows.map(row => fetchSomething(row.id)))`, per-row `useEffect` fetches, per-row effect dependencies that refetch when row arrays change, expanded tree rows that request each child's relation automatically, or `mapWithConcurrency`/worker pools used as the normal hydration strategy for a list page.
- Render directly from the hydrated item. Keep row components pure presentational projections; any definition/closure creation inside list state must not cause per-row request loops.
- Lazy loading is allowed only for an explicit single-row user action (open detail drawer, click expand on one row) and uses the owning module's bounded paginated child endpoint; it is never prefetched per list row.
- Use `AbortController`/cancellation, deduplicated/single-flight requests, stable keys, and virtualization/skeleton loading for long lists (`FRONTEND_SPEC.md`, `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`). Client-side post-filtering over a downloaded page is allowed only when the contract declares the bounded page as the working set; filtering must not trigger per-row lookups.

## 9. Exceptions And Migration Debt

The following are the only bounded exceptions; they do not legalize per-row querying to render a list:

1. **Explicit single-item interaction:** opening one row's detail/members drawer after an operator click calls the single-item/child-list endpoint for that row. It must be cancellable and not repeated for other rows automatically.
2. **Explicit export/batch job:** a user-invoked export or background reconciliation may iterate bounded batches with progress, cancellation, pause/retry controls, rate limiting, and idempotency. It must not run on list page mount or inside the list HTTP handler.
3. **Time-boxed legacy fallback:** if an older backend response lacks a newly added hydrated field, a consumer may keep a bounded-concurrency fallback only with a recorded owner, migration window, removal milestone, risk note, and visible monitoring. The fallback is not the target design, must not be the default path for a new list, and must be removed once the owning module releases the hydrated contract.

Every exception `MUST` be recorded in the owning repository's module specs/review evidence and must never silently degrade to N+1 behavior.

## 10. Verification And Review Gates

### 10.1 Required Evidence

Before completing list/query work, record:

- API contract/openapi list item contains every field rendered by the list row (plus bounded nested collections with `maxItems`) and any counts are precomputed;
- service/store test or query counter proving a page load executes a fixed number of queries independent of row count, with batch hydration covering all page ids and missing relations returning empty;
- frontend/hook/page test with a fake generated-SDK client proving a multi-row page issues only the list request(s), never one request per row; include a regression test for any previously observed N+1 endpoint;
- excluded lazy paths tested only on explicit user action;
- pagination contract/test (`check-pagination.mjs`) and performance evidence per `PAGINATION_SPEC.md` §10 / `PERFORMANCE_SPEC.md`;
- for frontend page-load list behavior, the app-performance gates in the matching architecture spec pass.

### 10.2 Static Review Smells

Reviewers `MUST` block merges introducing or retaining in list paths:

- repository/service/SQL call inside `for`, `forEach`, `map`, `flatMap`, `Promise.all`, or equivalent over page rows/ids to load detail, members, counts, or status;
- ORM lazy relation access/`select_related` absence causing N+1 statements;
- per-row `COUNT(*)`, aggregate query, or external HTTP call in a list handler/BFF/cron-on-read;
- frontend `Promise.all`, `useEffect`, row component, or event handler issuing one API/SDK call per row/group on list mount/filter/render/poll;
- list DTO exposing only ids/handles and requiring consumers to resolve names/counts/members row by row;
- tests that assert only the happy-path single-row case and never assert page-level request/query count.

### 10.3 Automated Gates

```bash
node <sdkwork-specs>/tools/check-pagination.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/sync-agent-list-query-standard.mjs --workspace <workspace-root> --recursive --check
```

`check-pagination.mjs` verifies list/search pagination contracts and client slicing smells; the sync gate verifies every governed module `AGENTS.md` carries the anti-N+1 list-query block. Query-count assertions in repository/service/UI tests are mandatory because static heuristics cannot prove runtime query count.

### 10.4 Acceptance Checklist

- [ ] List page is assembled from the owning module's single list DTO; no missing display field is resolved row by row.
- [ ] Backend page read issues a constant number of SQL statements/calls independent of page rows; related data is batch-loaded/joined/aggregated.
- [ ] No `for`/`map`/`Promise.all` over rows calls a get/list/member/count/detail repository, service, external provider, or SDK operation.
- [ ] Nested collections in the list item are documented, bounded (`maxItems`), and return `[]`/default when absent.
- [ ] Frontend renders rows from list data only; row components/effects make zero list-driven per-row requests; explicit single-row detail loads on user action only.
- [ ] API/OpenAPI and generated SDK expose the hydrated field; contract changes regenerated through the canonical generator.
- [ ] Query-count/request-count regression tests cover 1-row and many-row pages plus a previously broken N+1 shape.
- [ ] `check-pagination.mjs` and `sync-agent-list-query-standard.mjs --check` pass for touched repos.
- [ ] Any migration fallback has owner, window, removal milestone, and monitoring; none is the default list path.

## 11. Cross-Reference Summary

| Topic | Authority |
| --- | --- |
| Pagination wire contract, modes, page sizes, in-process pagination ban, SDK/frontend list pagination | `PAGINATION_SPEC.md` |
| List row hydration, anti-N+1, batch queries, cohesion/coupling/concurrency, list DTO rules | this file |
| HTTP list/search input/output envelope | `API_SPEC.md` §14.1, §16 |
| SQL indexes, keyset pagination, aggregation plans | `DATABASE_SPEC.md` §20.5, DB026, DB027 |
| Backend layering and tenant/scope binding | `WEB_BACKEND_SPEC.md` §12, `API_SPEC.md` §10.4 |
| SDK generated contract and consumer boundary | `SDK_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md` (§9) |
| Frontend list behavior and page-load performance | `FRONTEND_SPEC.md` (§8, §9), `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `PERFORMANCE_SPEC.md` |
| Tests and review evidence | `TEST_SPEC.md`, `CODE_REVIEW_SPEC.md`, `QUALITY_GATE_SPEC.md` |
