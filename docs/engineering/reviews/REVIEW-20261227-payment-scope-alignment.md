# REVIEW-20261227 Payment Scope, Ownership, And Settlement Alignment

- Owner: sdkwork-platform
- Status: in progress — standards published (v1.1); two alignment passes landed; payment configuration fail-closed and payment/repository exact-owner SQL expanded; critical schema/shared-grant/order/promotion/console gaps remain open
- Scope: `PAYMENT_SCOPE_SPEC.md` v1.1, `API_SPEC.md` §10.4.2/§10.4.2.1/§10.4.2.2, `DATABASE_SPEC.md` §16.1–§16.6 and §26.2, and the commerce modules that implement payment, order, account, membership, product/goods, promotion, and console surfaces
- Audited modules: `sdkwork-payment`, `sdkwork-order`, `sdkwork-account`, `sdkwork-membership`, `sdkwork-merchandise`, `sdkwork-promotion`, `sdkwork-cloudrouter`

## 1. Objective

Align every commerce module with the payment ownership standard:

- two payment planes (`TENANT` global `organization_id = 0` and `ORGANIZATION` positive id);
- explicit sellable-data ownership, data-owner-first payment configuration resolution, and read-only tenant-global fallback only when no applicable active organization configuration exists;
- immutable payment/data/config/settlement/asset ownership snapshots;
- exact owner attribution on transactions, refunds, settlements, assets, entitlements, quotas, and ledgers;
- explicit tenant-shared asset grants with consumer-organization usage ledgers when an organization consumes a tenant-owned purchased asset;
- owner-inclusive uniqueness, idempotency, worker partition, and migration/backfill rules.

## 2. Fixes Landed In This Pass

### 2.1 `sdkwork-payment`

- `crates/sdkwork-payment-repository-sqlx/src/payment_channel.rs`
  - Channel selection now selects the organization method/channel tier when that organization has a configured method/channel, and does not fall through to tenant-global configuration when the organization configuration is inactive or its provider account is inactive.
  - Added PostgreSQL regression tests for inactive organization channel and inactive organization provider-account fail-closed behavior.
- `crates/sdkwork-payment-repository-sqlx/src/payment_method.rs`
  - Method listing and provider eligibility now treat any configured (non-deleted) organization channel as the organization tier, preventing an inactive organization channel from falling back to tenant-global scene/provider eligibility.
- `crates/sdkwork-payment-repository-sqlx/src/provider_account.rs`
  - `load_active_provider_account_postgres` now resolves the exact organization tier first; a present-but-inactive/disabled organization provider account fails closed; tenant-global `0` is read only when the organization has no configured account row for that provider.
  - Added regression test in `tests/payment_configuration_scope_postgres.rs`.
- `crates/sdkwork-payment-repository-sqlx/src/notify_domain.rs`
  - `load_default_notify_domain_postgres` now fails closed when the organization has any non-deleted notify-domain row but none is an active default; tenant-global `'0'` fallback is used only when the organization has no notify-domain configuration row at all. Existing fallback test updated to assert the fail-closed conflict.
- `specs/PAYMENT_EXECUTOR_SPEC.md`
  - Updated the provider/method/channel resolution section to reference `PAYMENT_SCOPE_SPEC.md` v1.1 data-owner-first semantics and present-but-invalid fail-closed behavior.

### 2.2 `sdkwork-order`

- `crates/sdkwork-order-repository-sqlx/src/postgres_membership_order.rs`
  - Membership package lookup now joins package groups only with the same `(tenant_id, organization_id)` owner and blocks fallback to a tenant-global package when the organization has any non-deleted package with the same external id.
  - Added package audience ownership validation: organization scope may purchase only `team`-audience packages; tenant scope may not purchase `team`-audience packages. Added unit tests for both the beneficiary scope rule and query shape.
  - Recharge package lookup applies the same owner-consistent group join and inactive-organization fail-closed rule.

### 2.4 `sdkwork-payment` compensation partition claims

- `compensation_claim.rs`: added `list_due_compensation_partitions_postgres` returning bounded `(tenant_id, organization_id)` partitions; all attempt/refund claim queries and status flips now require and bind an exact non-optional organization scope instead of treating `organization_id = None` as a cross-organization wildcard.
- `load_claim_attempt_provider_context_postgres` now takes verified tenant/organization scope and filters the attempt context by both.
- `sdkwork-payment-compensation-worker` iterates explicit owner partitions; a missing claimed owner fails closed.
- `sdkwork-order` compensation pass enumerates explicit due partitions when no scope is configured, validates tenant/org configuration, and passes exact owner scope into every claim and provider-context lookup.

### 2.5 `sdkwork-account` ledger replay isolation

- `postgres_account.rs`: ledger idempotency replay lookup and replayed account load bind exact `(tenant_id, organization_id, owner_type, owner_id)` instead of tenant + owner id only.

### 2.6 `sdkwork-merchandise` web scope resolution

- `sdkwork-merchandise-web-support/src/subject.rs`: `TENANT` logins now resolve to the tenant-global sentinel `0`; organization logins must carry a positive canonical organization scope and fail closed when absent or unusable.

### 2.3 `sdkwork-account`

- `crates/sdkwork-routes-account-backend-api/src/subject.rs`
  - Added `resolved_backend_organization_scope`: organization logins require a resolved positive organization scope; missing organization scope fails closed instead of collapsing to `0`. Added unit tests.
  - `ensure_backend_organization_allowed` now uses the resolved scope.
- `crates/sdkwork-routes-account-backend-api/src/wallet_router.rs`
  - Ledger adjustment, point-lot expiration, and point-lot reconciliation bind the organization scope from the verified IAM context instead of trusting a request body organization id. Mismatched requested organization/owner targets are rejected.
- `crates/sdkwork-routes-account-backend-api/src/wallet_read_router.rs`
  - Backend wallet account/transaction/lot/hold lists resolve organization and owner from the verified IAM context; client-supplied organization/owner selectors are validated or rejected. Added shared scope resolver.
- `crates/sdkwork-account-repository-sqlx/src/postgres_account.rs`
  - A supplied `account_id` must exist under the resolved `(tenant_id, organization_id, owner_id)`; missing accounts no longer fall through to creating/crediting the owner's account.
  - A supplied account must match the command's owner type, asset type, and currency; ledger entries now take owner/asset/currency/organization attribution from the locked account row rather than the command.

### 2.7 Second pass: payment configuration fail-closed and exact-owner SQL

- `sdkwork-payment` configuration resolution
  - `payment_domain_setting.rs`: exact organization row is primary; tenant-global `'0'` setting is read only when the organization has no configured row at all; a present-but-inactive organization setting fails closed. Removed the table-missing silent fallback.
  - `checkout_scene_policy.rs`: removed the blanket `organization = O OR '0'` active-row merge; organization rules resolve first and a configured-but-inactive/non-applicable organization row fails closed instead of falling through to the platform row.
  - `payment_channel.rs`: added fail-closed route-rule guard so a channel with configured organization route rules but no active applicable organization rule is excluded instead of silently using platform routing/default priority; added PostgreSQL regression test.
  - `postgres_payment_intent.rs`: intent method resolution blocks tenant-global fallback when the organization has any configured method with the same `method_key` (even inactive); intent/attempt/replay queries use exact concrete scope.
  - Existing `payment_method.rs`, `payment_channel.rs`, `provider_account.rs`, and `notify_domain.rs` fail-closed guards from pass one remain in place.
- Exact non-null organization scope / owner-inclusive SQL
  - Added `shared::concrete_organization_scope` and migrated payment repository SQL off `$n IS NULL` sentinel predicates in `postgres_refund.rs`, `postgres_refund_webhook_ingestion.rs`, `postgres_webhook_ingestion.rs`, `webhook_replay.rs`, `reconciliation.rs`, `payment_event.rs`, `payment_attempt_context.rs`, `order_reference.rs`, `owner_order_provider_close.rs`, `owner_order_checkout.rs`, `postgres_payment.rs`, `postgres_payment_intent.rs`, and `postgres_owner_order_payment.rs`.
  - Refund terminal/processing updates, webhook event updates/replay, and refund webhook status updates now include exact `organization_id` predicates; refund/webhook/reconciliation joins now include organization equality where child/parent ownership is joined.
  - Refund events/payment events/admin audit records receive concrete `Some("0" | positive-id)` scope rather than nullable None.
  - Removed the unused `organization_scope_bind` helper; added `tests/payment_scope_sql_standard.rs` source guard rejecting reintroduction of nullable organization sentinel predicates in the migrated payment files.
- `sdkwork-payment` backend routes
  - Removed nullable-organization sentinel predicates in `backend_payment_admin_router.rs` and `backend_payment_integration_router.rs`; normalized tenant-login scope to `"0"` in `backend_payment_intent_router.rs` list/summary/retrieve queries and renumbered placeholders/binds accordingly.
  - Added fail-closed via exact scope on backend payment intent list/summary/retrieve; removed duplicate organization binds.

### 2.8 Account hold/transfer exact organization scope

- `sdkwork-account-service`: `SettleAccountHoldCommand` and `ReleaseAccountHoldCommand` now carry a verified `organization_id` (builder `with_organization_id`); tenant-global still uses concrete `"0"`, never a nullable wildcard.
- `sdkwork-account-repository-sqlx/src/postgres_hold.rs`:
  - `load_hold_by_uuid` now requires exact `(tenant_id, organization_id, uuid)`; hold release/settle/release-after-update/replay paths bind the caller's organization scope.
  - Hold replay validates the replayed hold and account belong to the caller organization; account lookup for replay fails closed on organization mismatch.
  - Account transfer now verifies both accounts belong to the caller organization before balances move; transfer replay lookup includes `organization_id`.
- `sdkwork-routes-account-backend-api/src/hold_router.rs`:
  - Create hold, settle hold, release hold, expire holds, and create transfer all resolve organization from verified IAM subject, reject mismatched request `organizationId`, and ignore client-selected organization scope.
  - Expire and transfer commands bind the verified organization instead of request body values.

### 2.9 `sdkwork-merchandise` catalog organization scope

- `postgres_catalog.rs`, `postgres_translations.rs`: every by-id retrieve/lock/update/delete/publish/archive/version-probe/parent-existence query now filters exact `(tenant_id, organization_id)` (alias-qualified where joined); list/retrieve/service commands carry a required non-empty organization scope; parent/child joins and subqueries include organization equality.
- `sdkwork-merchandise-service` commands/queries: organization_id is required on all catalog commands and list/retrieve queries with validation; `backend_catalog_router.rs` resolves the verified subject organization (TENANT -> `"0"`, ORGANIZATION -> positive id, missing -> fail closed) for every read/write handler.
- Parent/child ownership: category/brand parent validation on SPU writes; SPU/axes/attribute-value/variant ownership on SKU writes; parent checks on category, attribute value, category attribute, price-list item, media creation/update. New rows inherit command organization scope.
- Database contract: baseline + `0003_catalog_organization_scope_keys.up.sql` add owner-inclusive catalog business-key unique indexes (SPU/SKU codes, variants, barcodes, bindings, media slot, price-list tiers, translations); `database/contract/schema.yaml` and `table-registry.json` materialized 19 tables with scope/owner/access metadata.
- Tests: source SQL gates in `postgres_catalog.rs`; query validation tests; route propagation tests in `guarded_write.rs`; contract ordering-key test updated; subagent-reported `cargo check --tests` for web-support/service/repository/routes, `cargo test` service catalog (2 lib + 11 integration), web-support (13 lib + 4 guarded_write), repository lib (10), database framework standard, and `catalog-variant-signature-closure.test.mjs` all passed.
- Residual: child table foreign keys still reference parent by `id` only (runtime parent checks + owner-inclusive unique indexes added; composite ownership FKs remain follow-up migration); organization logins are strictly scoped (no declared read-only tenant-global catalog operation yet). Full Node suite has 4 pre-existing unrelated failures recorded by the subagent.

## 3. Critical Open Findings (Blocking Full Alignment)

### 3.1 Ownership snapshots are absent across payment, order, and membership

- `sdkwork-payment`: `commerce_payment_intent`, `commerce_payment_attempt`, and `commerce_refund` have no payment owner/data owner/config owner/fallback marker/settlement beneficiary/asset owner columns; no settlement or clearing attribution table exists.
- `sdkwork-order`: `commerce_order`, `commerce_order_item`, refund/reversal, and settlement snapshots have no separate data/config/asset owner columns or clearing attribution; order creation cannot prove the purchased definition's declared beneficiary.
- `sdkwork-membership`: `membership_purchase_fulfillment` and purchase/refund snapshots carry no declared data/payment/config/asset owner fields; fulfillment posts entitlements/Token Bank credits without validating the declared asset owner.
- Required by: `PAYMENT_SCOPE_SPEC.md` §1, §2, §4–§6, §8; `DATABASE_SPEC.md` DB104–DB109.

### 3.2 Payment configuration resolution still starts from caller/buyer scope in order/payment paths

- `sdkwork-payment` intent/attempt creation has no `data_owner_organization_id` input and resolves channels/methods/domains using `command.organization_id`.
- `sdkwork-order` recharge method/product lookup and membership package lookup choose the buyer organization configuration first even for tenant-global data; list queries return organization-tier and tenant-global rows together; disabled/inactive organization rows still fall through in payment domain settings, checkout scene policy, route rules, provider-account by-id/channel/existing-payment lookups, and refund capability lookup (notify-domain fallback is fixed in this pass).
- `sdkwork-order` recharge package/settings resolution, membership package list, payment domain settings, checkout scene policy, route rules, provider-account by-id/channel/existing-payment lookups, and refund capability lookup still fall through for disabled/inactive organization rows; `sdkwork-payment`'s repository-level notify/domain-setting/scene/provider-account/channel guards are fixed above but its admin/list fallback expressions (`OR organization_id = '0'` without an explicit declared fallback marker) remain to be audited.
- `sdkwork-order` still uses `__PLATFORM_TENANT__` / default catalog tenant `100001` for public catalog fallback rather than a declared platform-global `(tenant_id=0, organization_id=0)` tier.
- Required by: `PAYMENT_SCOPE_SPEC.md` §4; `API_SPEC.md` §10.4.2.1/§10.4.2.2.

### 3.3 Nullable/optional organization scope and `None -> 0` fallback remain pervasive

- `sdkwork-payment`: `organization_id: Option<String>` throughout service/repository; `organization_scope_bind`, `organization_id_or_platform`, `.or(Some("0"))`; 76 occurrences of `organization_id = '0' AND $N IS NULL` branches.
- `sdkwork-order`: `Option` organization scope across commands/queries/routes/workers and optional SQL branches across order/refund/recharge/fulfillment/shipment/expiration.
- `sdkwork-account`: `org_id_from_option(None/blank/"0") -> 0`, app runtime wallet scope maps missing org to user/tenant scope.
- `sdkwork-membership` and `sdkwork-promotion` contain equivalent widening/optional fallback shapes; the static SQL gate does not currently flag the `organization_id = '0' AND $N IS NULL` form.
- Required by: `DATABASE_SPEC.md` DB089–DB091/DB102/DB105/DB119; `PAYMENT_SCOPE_SPEC.md` §1/§5/§7.

### 3.4 Worker, webhook, and refund paths are not partitioned by exact owner

- `sdkwork-payment` repository: nullable organization sentinel predicates are removed from the migrated production files listed in §2.7; residual sentinel occurrences in payment remain in declared configuration fallback expressions (`<> '0'` active-tier checks) and in non-audited admin/test routes; the widened source guard only scans the migrated files.
- `sdkwork-order`: the compensation pass now claims by explicit partition and the membership-order repository enforces owner/audience rules; reconciliation/expiration/refund-reversal sweeps still accept `None` owners or normalize missing org to `0`; refund execution re-resolves provider account/callback configuration from current scope instead of the original snapshot; several joins omit organization equality; recharge package/settings lookups and the large optional-owner SQL surface remain.
- `sdkwork-account`: wallet read/subject/ledger replay ownership fixes landed in pass one; hold/transfer exact organization scope and replay validation landed in §2.8; owner-inclusive idempotency/ledger unique keys and cross-owner transfer audit policy remain open.
- Required by: `PAYMENT_SCOPE_SPEC.md` §5; `DATABASE_SPEC.md` §16.5/§26.2.

### 3.5 Owner-inclusive keys, migrations, and seed re-ownership

- Payment/order/account/membership idempotency, provider trade, refund, webhook, fulfillment, and business-key uniqueness often omit `organization_id`, and some indexes use `COALESCE(organization_id, ...)`.
- Legacy migrations backfill NULL `organization_id` to `'0'` unconditionally; payment seed `006_upgrade_bootstrap_templates.sql` re-owns bootstrap rows from `100002` to `0`; migration `0003_payment_attempt_provider_code.up.sql` adds nullable `provider_code` while baseline declares `NOT NULL`.
- Ownership columns are `TEXT` in payment/order/membership while `PAYMENT_SCOPE_SPEC.md` §1 requires standard int64 SQL `BIGINT` storage; membership mixes raw IAM organization subjects with numeric projections.
- Required by: `PAYMENT_SCOPE_SPEC.md` §1/§7; `DATABASE_SPEC.md` DB093/DB110/DB114/DB121.

### 3.6 Tenant-shared asset grants are not implemented

- `sdkwork-account` and `sdkwork-membership` have no first-class tenant-shared grant/allocation table with source owner, `consumer_organization_id`, quota/limit, validity, status, grantor, idempotency key, audit, and owner-attributed usage ledger.
- `sdkwork-membership` catalog fallback declaration uses `base-data` (not an allowlisted payment/product catalog contract), includes write operations under `readOnly: true`, and SQL performs broad `OR organization_id = '0'` reads plus a platform default tenant tier.
- Required by: `PAYMENT_SCOPE_SPEC.md` §6; `API_SPEC.md` §10.4.2.2; `DATABASE_SPEC.md` §16.4.

### 3.7 Product/goods, promotion, and console surfaces

- `sdkwork-merchandise`:
  - Catalog repository/routes now enforce exact organization scope by id, parent ownership on writes, required scoped commands/queries, and owner-inclusive business-key indexes (§2.9).
  - Residual: child-to-parent foreign keys reference `id` only (no composite `(tenant_id, organization_id, parent_id)` FK constraint yet); no declared read-only tenant-global catalog operation for ORGANIZATION logins yet; 4 pre-existing Node contract failures remain outside catalog scope.
- `sdkwork-promotion`:
  - Organization ids are `TEXT` `DEFAULT '0'`; missing organization scope (`organization_binding(None)`, backend `unwrap_or("0")`) writes tenant-global `0`.
  - Every campaign/offer/code/batch/user-coupon/distribution task/ledger/card unique and idempotency key is tenant-only; no `organization_id`.
  - 15+ repository SQL statements use `(organization_id = $2 OR (organization_id = '0' AND $2 IS NULL))` with no fallback declaration (and the NULL branch is forbidden even with one).
  - Offer catalog/redemption queries use an `offer_visible_to_organization_sql` global/specified-organization scope that exposes another organization's global coupon/offer to an unrelated organization; campaign catalog retrieves by id + tenant only; catalog response models omit owner scope. App/backend subjects also disagree on canonical organization id normalization, and anonymous catalog defaults to hard-coded tenant `100001`.
- `sdkwork-cloudrouter`:
  - Payment intent/refund runtime store loads by `(tenant_id, id/idempotency_key)` and updates/refund caps by tenant only; idempotency keys are tenant-only; writes use `.or(Some("0"))` and `organization_id_cell` normalizes absent owner to `Some("0")`. Payment/reconciliation runtime commands carry only tenant + intent id, no payment owner.
  - Admin transaction-center provider/account list and update read paths use `tenant_id IN ($1, '0') AND (organization_id = $2 OR organization_id = '0')` without any declared `payment` fallback; payment-control-plane and payment-reconciliation DDL use `TEXT organization_id DEFAULT '0'` and owner-less unique/index keys.
  - Admin Payment Center UI shows only `ownerUserId`; no payment scope, data owner, config owner/fallback marker, settlement beneficiary, or asset owner projection; H5 Payment domain setting calls accept no owner target.
  - Product Center admin UI re-exports generated product/SKU/category/brand/price-list types but never projects `organizationId` or read-only tenant-global status.
  - Token Plan Membership admin UI trusts client-selected `organizationId`; `loadSubscription` falls back to `items[0]` when the requested organization has no match, and default selection uses the first organization. `bindOrganization(organizationId)` re-scopes a purchased team subscription after checkout without an explicit typed transfer contract. Plan/package/recharge/Token Plan catalog and checkout UI models omit owner/beneficiary projection.
  - During this review the `sdkwork-cloudrouter` working tree already contained unrelated uncommitted admin/team-seat and service edits from another workstream; this review did not modify or revert them.
- Required by: `DATABASE_SPEC.md` §16.2/§16.3/§16.5; `PAYMENT_SCOPE_SPEC.md` §3/§8; `API_SPEC.md` §10.4.2.2.

### 3.8 Measured residual fallback scope

A workspace scan over production Rust sources in `sdkwork-payment`, `sdkwork-order`, `sdkwork-account`, and `sdkwork-membership` still finds **276** occurrences of `organization_id = '0' AND $N IS NULL` / equivalent optional-sentinel predicates that the static gate currently does not reject. These are the primary mechanical alignment backlog before the static gate can be tightened to zero-unresolved violations.

## 4. Verification And Regression

### 4.1 This pass (in-progress)

| Check | Result |
| --- | --- |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo check -p sdkwork-payment-repository-sqlx --tests'` | passed (pre-existing dead-code warning in payment-providers) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-order-repository-sqlx --tests'` | passed (warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo test -p sdkwork-order-repository-sqlx --lib postgres_membership_order::tests'` | 18 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-routes-account-backend-api -p sdkwork-account-repository-sqlx --tests'` | passed (pre-existing warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo test -p sdkwork-routes-account-backend-api --lib subject::tests'` | 4 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo check -p sdkwork-payment-repository-sqlx -p sdkwork-payment-compensation-worker --tests'` (after compensation partition + notify-domain fail-closed changes) | passed, pre-existing warning only |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-order-integration-payment --tests'` (after partition pass + refund test signature update) | passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-account-repository-sqlx --tests'` (after ledger replay owner-scope change) | passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-merchandise && cargo check -p sdkwork-merchandise-web-support --tests'` (after web subject scope resolution) | passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo check -p sdkwork-payment-repository-sqlx --tests'` (after exact concrete organization scope migration in repository and route edits) | passed (pre-existing warning only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo test -p sdkwork-payment-repository-sqlx --lib'` (after exact scope + config fail-closed changes) | 134 passed, 0 failed (PostgreSQL integration tests skipped without `SDKWORK_DATABASE_TEST_POSTGRES_URL`) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-account-service -p sdkwork-account-repository-sqlx -p sdkwork-routes-account-backend-api --tests'` (after hold/transfer exact organization scope fixes) | passed (pre-existing warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo check -p sdkwork-routes-payment-backend-api -p sdkwork-routes-payment-app-api --tests'` | passed (2026-12-27, pre-existing warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo test -p sdkwork-account-repository-sqlx --test hold_scope_sql_standard'` | 2 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-account-repository-sqlx -p sdkwork-routes-account-backend-api --tests'` | passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo test -p sdkwork-payment-repository-sqlx --test payment_scope_sql_standard'` | 1 passed, 0 failed (source guard rejects nullable organization sentinel in migrated payment files) |
| `node sdkwork-specs/tools/check-tenant-isolation-sql.mjs --workspace .` | currently reports `ok` for 140 roots, but does not flag `organization_id = '0' AND $N IS NULL` or many owner-less joins documented above — scanner gap is itself an open finding |
| `node sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace sdkwork-payment` | `api operation patterns check passed` for audited payment tree; does not cover the ownership gaps above |

### 4.2 Follow-up gate requirements

1. Add a repository-local/static check that fails on `organization_id = '0' AND $N IS NULL`, `$N IS NULL OR organization_id`, `OR organization_id = '0'` in ordinary SQL, and owner-less joins between payment/order/refund/asset tables.
2. Add schema contract tests asserting snapshot columns/ownership columns exist and are `NOT NULL`, and business/idempotency/provider/webhook/fulfillment keys include `(tenant_id, organization_id)`.
3. Provision all PostgreSQL regression tests from the committed baseline and migrations; fail (not silently skip) in CI when `SDKWORK_DATABASE_TEST_POSTGRES_URL` is absent.
4. Replace tenant-global-only test fixtures (`ORG = "0"`) with explicit `TENANT`, `ORGANIZATION O1`, and `ORGANIZATION O2` fixtures covering the ownership matrix in `PAYMENT_SCOPE_SPEC.md` §9.

## 5. Recommended Repair Order

1. Add and populate immutable ownership snapshot columns/tables in `sdkwork-payment` and `sdkwork-order` (including settlement/clearing attribution); propagate through refund, reversal, fulfillment, compensation, and reconciliation.
2. Introduce a typed non-null organization/payment scope boundary and remove nullable `Option`/`None -> 0` predicates and helpers across payment/order/account/membership/promotion.
3. Make configuration resolution data-owner-first end-to-end, remove platform-tenant `100001`/`__PLATFORM_TENANT__` defaults, and fail closed for present-but-invalid organization configuration on every surface.
4. Partition workers and webhook lookups by exact owner; include owner in every idempotency, uniqueness, webhook, refund, and fulfillment key; repair migration backfills and remove seed re-ownership.
5. Fix `sdkwork-merchandise` by-id SQL organization predicates and child ownership checks; implement or explicitly defer tenant-shared grant tables with the required consumer-organization contract.
6. Extend static gates and the PostgreSQL regression matrix, then re-run module-by-module verification before marking this review closed.
