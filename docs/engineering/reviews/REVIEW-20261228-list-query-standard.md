# List Query Standard And Anti-N+1 Propagation (2026-12-28)

## Trigger

The `models` default vendor accounts page issued one `GET /backend/v3/api/ai/upstream_account_groups/{id}/members`
request per referenced group after loading the account page. That row fan-out (N+1) exhausted
request budgets as groups/rows grew and made one page load depend on O(rows) requests. The immediate
owner-module fix (CloudRouter returns batch-hydrated `memberships` on `UpstreamAccount`; enterprise-admin
consumes it) exposed a missing global rule: pagination was standardized, but per-row list hydration was not.

## Standards Changes

- Added `LIST_QUERY_SPEC.md` (v1.0): complete list query standard covering
  - strict prohibition of row fan-out / N+1 across SQL, repository, ORM, service, BFF/aggregator, external
    providers, SDK, SSR, and frontend render/effects;
  - mandatory batch hydration per page (`JOIN`, `WHERE parent_id = ANY($ids)`, `GROUP BY`/CTE aggregates,
    keyed batch maps) with constant query/request count independent of row count;
  - bounded nested DTO collections (`maxItems`), precomputed counters/summaries, and display fields owned
    by the list contract;
  - high-cohesion owner-module ownership, low-coupling generated-SDK list boundary, high-concurrency
    budgets (single-flight, cancellation, timeouts, bounded concurrency only for fixed independent work);
  - explicit exceptions (single-row user action, export/batch jobs, time-boxed legacy fallback with
    owner/window/removal/monitoring), verification gates, review smells, and acceptance checklist.
- Updated `PAGINATION_SPEC.md` to v1.4: scope and §2.1/§2.6 now explicitly forbid row fan-out/N+1,
  §10.2/§10.3/§13 reference `LIST_QUERY_SPEC.md`.
- Added cross-references in `API_SPEC.md` §16.7, `PERFORMANCE_SPEC.md`, `TEST_SPEC.md`,
  `FRONTEND_SPEC.md` §8.1, `APP_SDK_INTEGRATION_SPEC.md`, `AGENTS_SPEC.md`, `README.md`, and `tools/README.md`.
- Added `tools/sync-agent-list-query-standard.mjs` + test: propagates a managed
  `SDKWORK-LIST-QUERY-STANDARD: v1` block (`## List And Search Pagination`) to every independent module
  and nested app `AGENTS.md`; replaces the legacy unmanaged pagination section instead of duplicating it;
  supports `--workspace/--root`, `--recursive`, `--apply`, and `--check`.
- Updated `tools/align-agents-pagination-standard.mjs` to delegate to the same managed block builder.
- Added package scripts: `test:agent-list-query-standard`, `sync:agent-list-query`, `check:agent-list-query`.

## Workspace Propagation

Executed from `sdkwork-specs`:

```bash
node tools/sync-agent-list-query-standard.mjs --workspace .. --recursive --apply
node tools/sync-agent-list-query-standard.mjs --workspace .. --recursive --check
```

Result: 368 `AGENTS.md` files (128 independent `sdkwork-*` modules and their nested app/module entrypoints)
updated; follow-up check reports `aligned: 368`, `updated: 0`, `unreadable: 0`. Every governed `AGENTS.md`
now carries the anti-N+1, batch-hydration, owner-DTO, concurrency, exception, and verification rules with
relative authorities and `check-pagination.mjs` + `sync-agent-list-query-standard.mjs --root . --check`.

## Verification

```bash
node --test tools/sync-agent-list-query-standard.test.mjs
node --test tools/check-pagination.test.mjs
node tools/check-pagination.mjs --root .
node tools/sync-agent-list-query-standard.mjs --workspace .. --recursive --check
node tools/check-agent-workflow-standard.mjs --root .
```

- `sync-agent-list-query-standard.test.mjs`: 3 passed (block content, idempotent CLI update, legacy/marker replace).
- `check-pagination.test.mjs`: 20 passed.
- `check-pagination.mjs --root .` on `sdkwork-specs` and `sdkwork-enterprise-admin`: passed.
- `sync-agent-list-query-standard.mjs --workspace .. --recursive --check`: 368 aligned.
- `check-agent-workflow-standard.mjs --root .` on `sdkwork-specs`: ok.

## Residual Risk

- Static heuristics cannot reliably prove runtime query count; repository/service/UI regression tests that
  assert fixed query/request counts for 1-row vs many-row pages remain mandatory per spec §10.
- Existing legacy bounded-concurrency fallbacks (for example a consumer reading an older backend response
  without hydrated fields) must be recorded as migration debt with owner/window/removal milestone and removed
  once the owner contract ships.
