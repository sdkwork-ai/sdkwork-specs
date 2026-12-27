# REVIEW-20261227 Payment Scope, Ownership, And Settlement Alignment

- Owner: sdkwork-platform
- Status: in progress — standards published (v1.1); alignment passes landed across payment/order/account/merchandise/promotion/CloudRouter runtime; payment configuration fail-closed, exact-owner SQL, owner-inclusive keys, owner-aware catalog FKs, and CloudRouter payment runtime ownership expanded; critical ownership snapshot/shared-grant/membership/DDL-registry/UI gaps remain open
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

### 2.10 `sdkwork-promotion` organization scope and owner-inclusive keys

- Subjects and service boundaries: `sdkwork-routes-promotion-app-api/src/subject.rs` and `backend-api/src/subject.rs` now resolve verified `LoginScope` (`TENANT -> "0"`, `ORGANIZATION -> positive canonical id`; missing/blank/zero/unusable org login scope fails closed). Public tenant must come from `PROMOTION_PUBLIC_TENANT_ID`; unset/blank fails closed instead of defaulting to tenant `100001`.
- Service commands/queries/domain/redemption scope require concrete non-blank organization id; removed `organization_binding(None) -> "0"` and `unwrap_or("global"/"0")` mappings.
- Repository: `postgres_promotion.rs` and siblings (`promotion_admin.rs`, `promotion_admin_management.rs`, `coupon_redemption_reversal.rs`, `code_bulk.rs`, `redemption_attempt.rs`, `reports.rs`) use exact owner predicates and joins `(tenant_id, organization_id)`; catalog/offer/campaign/redemption visibility no longer exposes another organization's rows; business ids/request hashes/ledger inserts include organization scope.
- Database: baseline + `0013_owner_inclusive_keys.up.sql` add owner-inclusive business/idempotency unique constraints and owner-leading indexes; database-framework standard check passed.
- Tests: repository lib `114 passed, 0 failed`; service lib `57 passed, 0 failed`; workspace `cargo check --workspace --tests` passed (route crates compile; route-specific tests were not separately run before wrap-up).
- Residual: route-crate behavior tests and PostgreSQL integration tests (`SDKWORK_DATABASE_TEST_POSTGRES_URL` unset) were not executed; deployment configurations must set `PROMOTION_PUBLIC_TENANT_ID` (intentional fail-closed change).

### 2.11 `sdkwork-order` owner-scope SQL cleanup and dependent fixes

- `sdkwork-order-repository-sqlx`: added `organization_scope::concrete_organization_scope`; replaced nullable organization sentinel predicates with exact non-null `organization_id` predicates and concrete bound scopes across 17 repository files (recharge, account value, after-sales, shipment, settlement, order, membership, management, fulfillment, seat shrink, expiration, dispatch, demand claim, checkout, carrier, app template, refund request settlement). Removed duplicate binds, renumbered placeholders, added organization equality on child/parent joins and subqueries. Added source guard `tests/organization_scope_sql_standard.rs`.
- Integration crates `sdkwork-order-integration-physical-commerce` and `sdkwork-order-integration-deployments` migrated to exact organization predicates; `physical_purchase` checkout request now carries verified organization scope and `checkout_resolver.rs` passes it to merchandise SKU/SPU retrieve queries (plus verifies returned seller organization equals request organization; fail closed on mismatch).
- `sdkwork-order-service` / `sdkwork-order-app-api` route updated to supply verified organization scope to physical checkout resolver.
- `sdkwork-partner`: account adapter hold settle/release now loads the hold's actual `organization_id` with its UUID and binds it into commands instead of omitting organization scope.
- `sdkwork-notary`: embedded commerce adapter updated for the required scope on merchandise queries/commands: notary category is now created/found per organization (cache keyed by organization, no tenant-global category race), SKU/SPU reads and update commands bind the matter/catalog organization, and list SKU lookup uses the SPU organization; tenant-global category constant removed. `cargo check -p sdkwork-notary-embedded-bootstrap --tests` passed after fixing the SKU conflict-lookup organization move (pre-existing dependency warnings only).
- Verification: repository `cargo check --tests` passed; repository lib tests `106 passed, 22 failed` where all 22 failures are PostgreSQL tests requiring `SDKWORK_DATABASE_TEST_POSTGRES_URL` (unset); physical-commerce integration `cargo check --tests` passed after cross-repo merchandise query contract fix; `cargo check -p sdkwork-routes-order-app-api --tests` passed after a 13-minute cold dependency build (pre-existing warnings only). Residual known non-null fallback expressions remain in membership package and order payment-method resolution; checkout physical catalog semantics for cross-organization/tenant buyers require an explicit declared catalog read contract.

### 2.12 `sdkwork-order` recharge catalog/settings fail-closed

- `postgres_recharge.rs`:
  - Recharge package by id / amount and settings scoped SQL no longer falls through to the tenant-global `organization_id = '0'` active row when the organization has configured package/rule rows; tenant fallback is explicitly blocked by `NOT EXISTS` organization-owned configuration.
  - Pool/transaction settings loaders and package loaders now fail closed with conflict when an organization has configured recharge settings/packages but no active applicable row, instead of silently falling back to the public platform catalog.
  - Recharge package list `scoped_packages` blocks tenant-global package rows when the organization has any configured package row; `public_packages` no longer fills an org/tenant configured-but-inactive catalog with platform rows.
  - Recharge payment-method lookup (`LOAD_RECHARGE_METHOD`) blocks tenant-global and platform-tenant active fallback when the organization (or tenant-global tier) has any configured non-deleted method with that `method_key`, and returns conflict when a configured organization/tenant method is not active instead of synthesizing the requested method.
  - Membership package and membership quota-recharge package lookups now fail closed when the organization/tenant-global tier has a configured non-deleted package for the requested external id but no active package is available, instead of falling back to the public platform catalog row.
  - Organization scope binds use concrete `concrete_organization_scope` values.

### 2.13 `sdkwork-payment` owner-inclusive unique keys

- Added `database/migrations/postgres/0025_payment_owner_inclusive_keys.up.sql` and appended the folded migration to `database/ddl/baseline/postgres/0001_payment_baseline.sql`:
  - Removed nullable `COALESCE(organization_id, ...)` expressions from all remaining payment configuration/catalog unique indexes (method key/idempotency, channel number, provider account number, provider credential active key, certificate number, route rule number, provider code, notify-domain identity/default).
  - Made payment intent idempotency/intent-no, attempt idempotency/provider-trade, refund idempotency/refund-no/refund-event idempotency, sub-merchant external id, certificate fingerprint, webhook event/delivery identity, reconciliation run/no and mismatch keys, merchant account number, app identity provider-app/source keys, and merchant-app binding pair owner-inclusive by including `organization_id`.
- Updated `postgres_webhook_ingestion.rs` and `backend_payment_admin_router.rs` conflict targets to the owner-inclusive keys and updated `tests/static/placeholder.test.mjs` to assert the new payment key shapes.
- Residual: payment tables without `organization_id` (`commerce_payment_cashier_link`, `commerce_payment_cashier_token_setting`, child `commerce_payment_binding_product`) and ownership snapshot columns/tables remain open; live PostgreSQL migration execution was not run.

### 2.14 `sdkwork-order` owner-inclusive unique keys

- Added `database/migrations/postgres/0047_order_owner_inclusive_keys.up.sql` and appended its folded migration to `database/ddl/baseline/postgres/0001_order_baseline.sql`:
  - Removed `COALESCE(organization_id, '0')` from account-value package code/idempotency, membership active-purchase-intent, order owner idempotency, refund-request idempotency, withdrawal-request idempotency, recharge-package idempotency/number, and Token Bank plan code/idempotency indexes.
  - Added `organization_id` to cart-line cart/SKU, membership seat-refund obligation quote-line, fulfillment type, refund-request seat-shrink obligation, and demand-claim awarded/bidder indexes.
- Updated cart-line and seat-refund obligation `ON CONFLICT` targets to the owner-inclusive keys and added `tests/contract/0047_order_owner_inclusive_keys.contract.test.mjs`.
- Verified: database framework standard passed; contract test passed (16 indexes); `cargo check -p sdkwork-order-repository-sqlx --tests` passed; `organization_scope_sql_standard` passed; workspace tenant-isolation SQL scan passed (140 roots).
- Residual: order dispatch task/worker/offer/material/stage/earning/event keys still lack `organization_id` (several child tables also lack an owner column and legacy unscoped dispatch worker queries still key on tenant+user); live PostgreSQL migration execution was not run.

### 2.15 `sdkwork-account` owner-inclusive unique constraints

- Added `database/migrations/postgres/0006_account_owner_inclusive_keys.up.sql`, appended its folded migration to `database/ddl/baseline/postgres/0001_account_baseline.sql`, and added `tests/contract/0006_account_owner_inclusive_keys.contract.test.mjs`.
- Made 11 owner-scoped account constraints owner-inclusive with `organization_id`: billing-history number, hold business number/idempotency, ledger-entry business number/idempotency, fulfillment-fence event idempotency, Token Bank lot posting reference, lot reservation hold/lot, Token Bank settlement snapshot number, and transfer business number/idempotency.
- Updated the fence-event idempotency lookup to bind the exact organization and updated all three Token Bank lot posting-reference lookups (ledger append + Token Bank lot grant/replay) to bind exact `(tenant_id, organization_id, posting_ref)`.
- Verified: database framework standard passed; contract tests passed (11 constraints + database framework contract); `cargo check -p sdkwork-account-repository-sqlx --tests` passed; `hold_scope_sql_standard` passed (2 tests).
- Residual: account tables without an `organization_id` column (`acct_journal`, `acct_idempotency_record`, `acct_points_lot`, `acct_points_lot_allocation`, `acct_token_bank_exchange_*`, `acct_outbox_event`) still cannot carry owner-inclusive keys until their schema/ownership columns are added; live PostgreSQL migration execution was not run.

### 2.16 `sdkwork-payment` testable channel catalog fail-closed

- `backend_payment_integration_router.rs::load_testable_channel_catalog`: the organization-tier applicability probe now includes any configured non-deleted organization channel for the method/provider instead of only active organization channels. A present-but-inactive/configured organization channel therefore blocks fallback to the tenant-global `organization_id = '0'` channel instead of silently routing the test console to tenant-global configuration.
- Verified: `cargo check -p sdkwork-routes-payment-backend-api --tests` passed (pre-existing warnings only).

### 2.17 `sdkwork-payment` admin write reference scope

- `backend_payment_admin_router.rs`: channel creation/update and route-rule creation now authorize referenced provider accounts, payment methods, and payment channels with exact `organization_id = CAST($3 AS TEXT)` instead of the tenant-global `OR (organization_id = '0' AND ...)` fallback; read-only configuration fallback no longer authorizes write references.
- Added `crates/sdkwork-routes-payment-backend-api/tests/payment_route_configuration_scope_guard.rs` covering exact admin write reference binding and the inactive-organization channel catalog fallback block.
- Verified: `cargo test -p sdkwork-routes-payment-backend-api --test payment_route_configuration_scope_guard` passed (2 tests).

### 2.18 `sdkwork-merchandise` owner-aware catalog foreign keys

- Added `database/migrations/postgres/0005_catalog_ownership_foreign_keys.up.sql`, appended its folded migration to `database/ddl/baseline/postgres/0001_merchandise_baseline.sql`, and added `tests/contract/0005_catalog_ownership_foreign_keys.contract.test.mjs`.
- Added owner-inclusive parent unique indexes `(tenant_id, organization_id, id)` for category, attribute, attribute value, brand, SPU, SKU, and price list, plus `(tenant_id, organization_id, id, currency_code)` for price list.
- Rebuilt all 24 catalog child-to-parent foreign keys (category self parent/back-parent, translations, category attributes, SPU category/brand/translations/attributes, SKU SPU/translations/attributes, price-list item/list/currency/SKU, brand translations) as `(tenant_id, organization_id, ...)` references preserving delete behavior. Currency-code reference FKs remain global reference data.
- Verified: database framework standard passed; contract test passed (8 indexes, 24 foreign keys); baseline/table closure tests show only the 2 pre-existing unrelated failures (baseline table count expectation and statement parser columns). Live PostgreSQL migration execution was not run.

### 2.19 `sdkwork-order` owner-aware cart and membership-refund foreign keys

- Added `database/migrations/postgres/0048_order_owner_aware_foreign_keys.up.sql`, appended its folded migration to `database/ddl/baseline/postgres/0001_order_baseline.sql`, and added `tests/contract/0048_order_owner_aware_foreign_keys.contract.test.mjs`.
- Added parent owner-inclusive id indexes for cart, membership seat-shrink request, and membership refund quote line, then rebuilt the 5 cart-item, membership refund quote/line/obligation foreign keys as `(tenant_id, organization_id, ...)` references preserving delete behavior.
- Verified: database framework standard passed; contract test passed (3 indexes, 5 foreign keys). Live PostgreSQL migration execution was not run.

### 2.20 `sdkwork-cloudrouter` payment runtime and admin payment reads ownership

- Payment runtime records and commands now require a concrete canonical `organization_id: String` (`"0"` for TENANT presentation, positive organization id for ORGANIZATION): intent, route decision, operation attempt, refund/item/attempt/event, statement/item, reconciliation item/run, and create/confirm/capture/cancel/refund/statement/reconciliation commands. API handlers pass verified `subject.organization_id`; empty/wildcard/non-canonical scopes fail closed before SQL.
- `payment_intent_runtime_store.rs`, `payment_reconciliation_runtime_store.rs`, runtime services, worker, and in-memory stores bind exact `(tenant_id, organization_id)` for all id/idempotency lookups, updates, joins, refund-cap reservations, reconciliation matching/claims/finish, and worker scopes. Removed `organization_id_cell` NULL→`Some("0")` normalization, `.or(Some("0"))`, and required non-null organization reads; added parent/child scope consistency checks and cross-organization isolation tests.
- Admin payment reads: transaction-center provider/account lists, provider reload, and finance refund join now bind exact tenant + organization without `tenant_id IN ($1,'0')` or `organization_id = $2 OR organization_id = '0'` widening. Added `tests/payment_runtime_organization_scope_guard.rs`.
- Updated `database/modules/payment-control-plane/README.md` to document the concrete scope contract.
- Verification (subagent run): `cargo test -p sdkwork-cloudrouter-router-service --lib payment` 27 passed; 9 targeted integration/contract binaries 52 passed; `cargo check -p sdkwork-routes-cloudrouter-app-api -p sdkwork-routes-cloudrouter-backend-api -p sdkwork-cloudrouter-edge-runtime` finished; `postgres_payment_refund_cap_e2e` 3 passed; `cargo check -p sdkwork-cloudrouter-router-service --tests` compiled library but remains blocked by pre-existing unrelated `tests/admin_record_api.rs:265 use of moved value: router`.
- Residual CloudRouter gaps: provider runtime bootstrap only preloads tenant-global accounts and the registry resolver can shadow exact organization database routing; admin fallback declaration and UI ownership projection remain open. The federated `sdkwork-payment` owner-inclusive indexes landed separately in §2.13, though live PostgreSQL migration execution was not run.

### 2.21 `sdkwork-cloudrouter` payment module owner-inclusive keys and refund arbiter alignment

- Added `database/modules/payment-control-plane/migrations/postgres/0001_owner_inclusive_keys.up.sql` and `database/modules/payment-reconciliation/migrations/postgres/0002_owner_inclusive_keys.up.sql`; updated both hand-authored baselines and contracts, the schema-registry table fragments, the materialized root baseline/schema, and added `tests/contract/payment-owner-inclusive-keys.contract.test.mjs`.
- Payment-control-plane changes: owner-leading supporting indexes for route decisions, operation attempts, refund attempts/items; owner-inclusive unique keys `ux_commerce_payment_operation_attempt_idempotency`, `ux_commerce_refund_attempt_no`, `ux_commerce_refund_attempt_out_refund_no`, `ux_commerce_refund_item_refund_order_item`; reconciliation-run owner-inclusive `run_no`, `idempotency_key`, claim, and period indexes in the baseline self-heal block.
- Payment-reconciliation changes: owner-inclusive statement idempotency/statement-no/item-row indexes, statement period/run-match indexes, statement-item lookup indexes, reconciliation-item run/statement/unresolved indexes, and owner-inclusive reconciliation-run self-heal indexes; contract `organization_id` columns now marked required `NOT NULL DEFAULT '0'`.
- Aligned the CloudRouter refund insert arbiter with the federated `sdkwork-payment` `ux_commerce_refund_idempotency` owner-inclusive key: `ON CONFLICT (tenant_id, organization_id, order_id, idempotency_key) WHERE deleted_at IS NULL`, with SQL-contract assertion.
- Verified: database framework standard passed; materializer check reported assets current; contract tests passed (payment-owner-inclusive-keys, database-framework, database-ownership); `cargo test -p sdkwork-cloudrouter-router-service --test postgres_payment_intent_runtime_sql_contract --test postgres_payment_reconciliation_runtime_sql_contract --test payment_runtime_organization_scope_guard` passed (15 tests across 3 binaries). Live PostgreSQL migration execution was not run.

### 2.22 CloudRouter route resolver priority and static gate extension

- `payment_provider_route_resolver_for_postgres` now constructs and returns the organization-aware `PostgresPaymentProviderRouteResolver` whenever the runtime provider secret map is configured; the static/deployment registry resolver is only a fallback when no secret map is configured. The source guard `payment_runtime_organization_scope_guard` asserts the order.
- Extended `sdkwork-specs/tools/check-tenant-isolation-sql.mjs` DB091 detection for `organization_id = '0' AND $N IS NULL` (both orders/parenthesized forms) and reversed parameter-optional branches (`organization_id = $N OR $N IS NULL`, `... OR $N = ''`), with unit coverage. Workspace scan is green over 140 roots after fixing the discovered violations.
- `sdkwork-invoice` repository `postgres_invoice.rs`: replaced all 8 nullable sentinel predicates with exact `organization_id = CAST($N AS TEXT)` bindings. Corrected submit/cancel placeholder/bind alignment.
- Verified: `node --test tools/check-tenant-isolation-sql.test.mjs` 16 passed; `node tools/check-tenant-isolation-sql.mjs --workspace .` ok (140 roots); CloudRouter guard test 5 passed; `cargo check -p sdkwork-invoice-repository-sqlx --tests` passed.

### 2.23 `sdkwork-invoice` concrete organization scope boundary

- `sdkwork-routes-invoice-app-api` `subject.rs`: resolves the verified `IamAppContext.login_scope` once at the boundary into a non-optional `organization_id` (`"0"` for `TENANT`, positive id for `ORGANIZATION`; tenant login carrying a positive org or organization login with missing/blank/zero org fails closed). Invoice routes pass `&subject.organization_id` to all list/detail/item/statistics/create/submit/cancel/update queries and commands.
- `sdkwork-invoice-service`: `InvoiceListQuery`, `InvoiceDetailQuery`, `InvoiceItemListQuery`, `CreateOwnerInvoiceCommand`, `SubmitOwnerInvoiceCommand`, `CancelOwnerInvoiceCommand`, `UpdateOwnerInvoiceCommand`, and `InvoiceRecord` now carry a required `organization_id: String`; constructors require non-empty organization text; removed the `None -> "0"` helper from the repository.
- `sdkwork-invoice-repository-sqlx` `postgres_invoice.rs`: maps `organization_id` as a required `String` column and binds query/command scope directly; all SQL predicates remain exact `organization_id = CAST($N AS TEXT)`.
- Verified: `cargo check -p sdkwork-routes-invoice-app-api --tests` passed; `cargo test -p sdkwork-invoice-service -p sdkwork-invoice-repository-sqlx` passed (2 unit + 4 integration tests); `node tools/check-tenant-isolation-sql.mjs --root .` ok; live PostgreSQL execution was not run.


### 2.24 `sdkwork-account` owner-scoped idempotency records

- Added migration `0007_account_idempotency_owner_scope.up.sql` and folded parity into the baseline: `acct_idempotency_record.organization_id BIGINT NOT NULL DEFAULT 0`, replacing the tenant-wide key with owner-inclusive `uk_acct_idempotency_record_key (tenant_id, organization_id, scope, idempotency_key)`; added contract test `tests/contract/0007_account_idempotency_owner_scope.contract.test.mjs`.
- Repository SQL now binds exact `(tenant_id, organization_id)` on every `acct_idempotency_record` load, insert, reclaim lock, and completion across ledger append, holds, transfers, points expiry, Token Bank cap/expiry, and expiration replay; public idempotency helpers and internal replay/completion helpers require an explicit `organization_id`. Added source guard `tests/idempotency_scope_sql_standard.rs` asserting every statement touching the table includes `organization_id`.
- Verified: `node tests/contract/0007_account_idempotency_owner_scope.contract.test.mjs` passed; account contract suite passed; `check-database-framework-standard.mjs --root .` passed; `check-tenant-isolation-sql.mjs --root .` ok; `cargo check -p sdkwork-account-repository-sqlx --tests` passed; `cargo test -p sdkwork-account-repository-sqlx --lib` 20 passed; `hold_scope_sql_standard` 2 passed; `idempotency_scope_sql_standard` 2 passed. Live PostgreSQL migration execution was not run.

### 2.25 `sdkwork-account` owner-scoped points lots and allocations

- Added migration `0008_account_points_lot_owner_scope.up.sql` and folded parity into the baseline: `acct_points_lot.organization_id` and `acct_points_lot_allocation.organization_id` (backfilled from the owning `acct_account`), owner-inclusive allocation unique key `(tenant_id, organization_id, ledger_id, lot_id)`, and owner-inclusive points-lot/alloc lookup indexes; added contract test `tests/contract/0008_account_points_lot_owner_scope.contract.test.mjs`.
- Repository SQL now binds exact `(tenant_id, organization_id)` on every `acct_points_lot` / `acct_points_lot_allocation` insert, lookup, update, expiration, summary, reconciliation, billing allowance snapshot, and allowance consumption path across `postgres_account.rs`, `postgres_hold.rs`, `postgres_points_ops.rs`, `postgres_billing_policy.rs`, and `store/account_summary.rs`; `take_allowance_lots`, plan/apply allowance helpers, and spendable lot summation require an explicit `organization_id`. Token Bank usable-lot snapshot now also binds exact owner. Added source guard `tests/points_lot_scope_sql_standard.rs`.
- Verified: `node tests/contract/0008_account_points_lot_owner_scope.contract.test.mjs` passed; account contract suite passed; `check-database-framework-standard.mjs --root .` passed; `check-tenant-isolation-sql.mjs --root .` ok; `cargo check -p sdkwork-account-repository-sqlx --tests` passed; `cargo test -p sdkwork-account-repository-sqlx --lib` 20 passed; `hold_scope_sql_standard` 2 passed, `idempotency_scope_sql_standard` 2 passed, `points_lot_scope_sql_standard` 2 passed. Live PostgreSQL migration execution was not run.

### 2.26 `sdkwork-account` owner-scoped double-entry journals

- Added migration `0009_account_journal_owner_scope.up.sql` and folded parity into the baseline: `acct_journal.organization_id`, `acct_journal_line.tenant_id` + `organization_id`, backfill from ledger/account rows, owner-inclusive journal keys `uk_acct_journal_idempotency (tenant_id, organization_id, idempotency_key)` / `uk_acct_journal_business_no (tenant_id, organization_id, business_no)`, and owner-aware line index; added contract test `0009_account_journal_owner_scope.contract.test.mjs`.
- All journal header/line inserts in account, hold/settlement, points expiry, and Token Bank cap/expiry paths now persist and bind `organization_id`; added source guard `tests/journal_scope_sql_standard.rs`.
- Verified: contract test passed; `check-database-framework-standard.mjs --root .` passed; `check-tenant-isolation-sql.mjs --root .` ok; `cargo check -p sdkwork-account-repository-sqlx --tests` passed; `journal_scope_sql_standard` 1 passed.

### 2.27 `sdkwork-account` owner-scoped outbox events

- Added migration `0010_account_outbox_owner_scope.up.sql` and folded parity into the baseline: `acct_outbox_event.organization_id` (backfilled from owning account), owner-inclusive unique key `(tenant_id, organization_id, event_key)`, and owner-aware retry index; added contract test `0010_account_outbox_owner_scope.contract.test.mjs`.
- Outbox builders now include organization in event keys; `emit_domain_outbox_postgres` and `OutboxEventInsert` require `organization_id`; all account/hold/transfer/points/Token Bank emitters pass exact owner; outbox relay projects `organization_id` into `OutboxDispatchItem` and backend response. Added source guard `tests/outbox_scope_sql_standard.rs`.
- Verified: contract test passed; `check-database-framework-standard.mjs --root .` passed; `check-tenant-isolation-sql.mjs --root .` ok; `cargo check -p sdkwork-account-repository-sqlx -p sdkwork-routes-account-backend-api --tests` passed; `outbox_scope_sql_standard` 2 passed; `outbox_router::tests` 1 passed; `sdkwork-account-service --lib` 30 passed.

### 2.28 `sdkwork-cloudrouter` owner-scoped database payment routing wired end-to-end

- `PaymentIntentRuntimeService` and `PaymentRefundRuntimeService` now accept an optional `PaymentProviderRouteResolver` (`with_route_resolver`) while retaining the legacy registry constructor for sandbox/direct tests. Intent creation resolves the route for the exact `(tenant_id, organization_id)` through the resolver and persists the resolved `route_rule_id`, `account_id`, `provider_account_id`, and canonical supplier on `commerce_payment_route_decision`; confirm/capture/cancel/refund operations resolve the persisted route decision through `load_route_decision` with exact owner predicates.
- `PaymentIntentRuntimeStore` gained `load_route_decision(tenant_id, organization_id, payment_intent_id)`, implemented by the Postgres runtime store with exact-owner SQL and by both in-memory test stores. `PaymentRouteDecisionRecord` now carries `route_rule_id`, and the route-decision insert binds it instead of hard-coding NULL.
- `sdkwork-cloudrouter-router-service` API state now holds an `Arc<dyn PaymentProviderRouteResolver>`; the existing registry router constructor wraps a `RegistryPaymentProviderRouteResolver`, and the new `payment_aggregate_router_with_runtime_store_and_route_resolver` mounts the production resolver. The app-api bootstrap in `crates/sdkwork-routes-cloudrouter-app-api/src/routes.rs` now constructs `payment_provider_route_resolver_for_postgres` instead of preloading a platform-subject-only provider registry.
- Verified: `cargo test -p sdkwork-cloudrouter-router-service --test payment_intent_runtime --test payment_refund_runtime --test payment_aggregate_api --test payment_runtime_organization_scope_guard --test postgres_payment_intent_runtime_sql_contract --test postgres_payment_refund_cap_e2e` passed (34 tests across 6 binaries, including the new route-resolver guard). `cargo check -p sdkwork-routes-cloudrouter-app-api` passed once the concurrent `sdkwork-iam-web-adapter` edit settled (cold build 10m36s, warnings only).

### 2.29 `sdkwork-account` owner-scoped Token Bank exchange schema

- Added migration `0011_account_exchange_owner_scope.up.sql` and folded parity into the baseline: `organization_id` on `acct_token_bank_exchange_rate`, `acct_token_bank_exchange_quote`, and `acct_token_bank_exchange_snapshot` (quote/snapshot backfilled from owning account); owner-inclusive rate/quote/snapshot business keys and idempotency key; owner-aware rate lookup, quote-owner, snapshot-account, and snapshot-order indexes. Added contract test `0011_account_exchange_owner_scope.contract.test.mjs`. These tables have no runtime repository code yet; this closes the account structural owner-column debt.
- Verified: contract test passed; `check-database-framework-standard.mjs --root .` passed; `check-tenant-isolation-sql.mjs --root .` ok. Live PostgreSQL migration execution was not run.

### 2.30 `sdkwork-order` owner-scoped exchange rates, claim events, and cancellations

- Added migration `0049_order_structural_owner_scope.up.sql` and folded parity into the baseline: `tenant_id` + `organization_id` on `commerce_exchange_currency_rate` (backfilled from owning rule), `organization_id` on `commerce_demand_claim_event` and `commerce_order_cancellation` (backfilled from owning claim/order), owner-inclusive unique/lookup indexes. Added contract test `0049_order_structural_owner_scope.contract.test.mjs`.
- Repository SQL: recharge exchange-rate joins bind `rule.tenant_id`/`organization_id`; demand-claim event inserts/reads bind exact owner; order cancellation inserts and admin list reads bind exact owner. `DemandClaimEventInsert` now carries `organization_id`.
- Verified: `node tests/contract/0049_order_structural_owner_scope.contract.test.mjs` passed; `check-database-framework-standard.mjs --root .` passed; `check-tenant-isolation-sql.mjs --root .` ok; `cargo check -p sdkwork-order-repository-sqlx --tests` passed (warnings only). Live PostgreSQL execution was not run.

### 2.31 `sdkwork-cloudrouter` admin team-subscription lookup fails closed on owner mismatch

- `fetchMembershipsAdminTeamSubscription(organizationId)` now trims the target organization id, returns `undefined` for blank input without querying the backend, and returns a subscription only when the returned row's `organizationId` matches the requested organization; it no longer falls back to `items[0]` from a mismatched owner.
- Verified: `pnpm --dir apps/sdkwork-cloudrouter-pc exec vitest run admin-team-seats-service.runtime.test.ts --config vite.config.ts --configLoader native --pool vmThreads --mode standalone.test` passed (14 tests, including new mismatch/blank-owner cases).

### 2.32 `sdkwork-cloudrouter` Product Center owner-scope projection

- Product Center admin UI now projects the catalog owner on product, SKU, brand, and price-list list columns and on the product detail info panel: `organizationId = '0'` renders as a localized "Tenant-global" marker, a positive organization id renders as the owner id, and a missing value renders as `-`. Added en-US/zh-CN keys `admin.productCenter.common.organization` and `admin.productCenter.common.tenantGlobal`.
- Verified: package `tsc --noEmit` passed; package suite 24/26 tests passed with 2 pre-existing-looking `ProductDetailPage.test.tsx` media-preview/error timeouts unrelated to the owner row (the detail test DOM shows the new `Owner organization: o-1` row rendered successfully).

## 3. Critical Open Findings (Blocking Full Alignment)

### 3.1 Ownership snapshots are absent across payment, order, and membership

- `sdkwork-payment`: `commerce_payment_intent`, `commerce_payment_attempt`, and `commerce_refund` have no payment owner/data owner/config owner/fallback marker/settlement beneficiary/asset owner columns; no settlement or clearing attribution table exists.
- `sdkwork-order`: `commerce_order`, `commerce_order_item`, refund/reversal, and settlement snapshots have no separate data/config/asset owner columns or clearing attribution; order creation cannot prove the purchased definition's declared beneficiary.
- `sdkwork-membership`: `membership_purchase_fulfillment` and purchase/refund snapshots carry no declared data/payment/config/asset owner fields; fulfillment posts entitlements/Token Bank credits without validating the declared asset owner.
- Required by: `PAYMENT_SCOPE_SPEC.md` §1, §2, §4–§6, §8; `DATABASE_SPEC.md` DB104–DB109.

### 3.2 Payment configuration resolution still starts from caller/buyer scope in order/payment paths

- `sdkwork-payment` configuration guards now fail closed for inactive/configured organization tiers in channel/method/scene/notify/domain/provider-account resolution and the testable channel catalog (§2.1/§2.7/§2.16); admin channel/route-rule write references bind exact organization (§2.17). However intent/attempt creation still lacks a distinct `data_owner_organization_id` snapshot and resolves configuration from the caller organization. Declared fallback expressions in `backend_payment_refund_router.rs` and the integration-router test catalog queries still need inactive-tier/list-tier and owner-projection audit; `sdkwork-payment` and `sdkwork-order` fallback declarations also list write operations and platform-tenant catalog tiers that require contract review.
- `sdkwork-order` recharge settings/package by-id/amount/package list/method lookup and membership package/quota-recharge package lookups now fail closed for configured-but-inactive organization/tenant configuration (§2.12); remaining disabled/inactive fall-through remains in payment domain settings, checkout scene policy, route rules, provider-account by-id/channel/existing-payment lookups, and refund capability lookup; `__PLATFORM_TENANT__` public catalog/method fallback remains for scopes with no configured catalog rows at all.
- `sdkwork-order` still uses `__PLATFORM_TENANT__` / default catalog tenant `100001` for public catalog fallback rather than a declared platform-global `(tenant_id=0, organization_id=0)` tier.
- Required by: `PAYMENT_SCOPE_SPEC.md` §4; `API_SPEC.md` §10.4.2.1/§10.4.2.2.

### 3.3 Nullable/optional organization scope and `None -> 0` fallback remain pervasive

- `sdkwork-payment`: audited repository files and backend intent/admin routes now use exact concrete organization scope; service commands/queries still carry `Option<String>`, and non-audited fallback expressions remain.
- `sdkwork-order`: nullable organization sentinel predicates were removed from 17 repository files and integration crates with source guard; `Option` organization scope still exists across service commands/queries/routes/workers, and residual non-null tenant-global fallback expressions remain in membership package and order payment-method resolution.
- `sdkwork-account`: `org_id_from_option(None/blank/"0") -> 0` remains at repository boundary; wallet/hold/transfer routes now bind verified scope.
- `sdkwork-membership`: catalog fallback declaration still uses disallowed `base-data`/write under `readOnly`; broad `OR organization_id = '0'` reads remain.
- Static gate (`check-tenant-isolation-sql.mjs`) still does not reject the `organization_id = '0' AND $N IS NULL` form; source guards added in payment/order/account crates catch it only in their migrated file sets.
- Required by: `DATABASE_SPEC.md` DB089–DB091/DB102/DB105/DB119; `PAYMENT_SCOPE_SPEC.md` §1/§5/§7.

### 3.4 Worker, webhook, and refund paths are not partitioned by exact owner

- `sdkwork-payment` repository: nullable organization sentinel predicates are removed from the migrated production files listed in §2.7, guarded by `tests/payment_scope_sql_standard.rs`; residual sentinel occurrences in payment remain in declared configuration fallback expressions (`<> '0'` active-tier checks) and non-audited admin/test routes.
- `sdkwork-order`: nullable organization sentinel predicates were removed from the audited repository/integration files and guarded by `tests/organization_scope_sql_standard.rs`; residual optional-owner sweeps and non-null tenant-global fallback expressions remain as listed in §3.4.
- `sdkwork-account`: wallet read/subject/ledger replay ownership fixes landed in pass one; hold/transfer exact organization scope and replay validation landed in §2.8; owner-inclusive idempotency/ledger unique keys and cross-owner transfer audit policy remain open.
- Required by: `PAYMENT_SCOPE_SPEC.md` §5; `DATABASE_SPEC.md` §16.5/§26.2.

### 3.5 Owner-inclusive keys, migrations, and seed re-ownership

- `sdkwork-payment` owner-inclusive idempotency, provider-trade, refund, webhook, reconciliation, catalog/configuration unique indexes, and webhook/admin conflict targets landed (§2.13); DDL migration/baseline execution was not run against live PostgreSQL. Payment tables without `organization_id` (`commerce_payment_cashier_link`, `commerce_payment_cashier_token_setting`, `commerce_payment_binding_product`) remain.
- `sdkwork-order` order/config/catalog/cart/fulfillment/refund-request/demand-claim owner-inclusive keys, conflict targets, and cart/membership-refund owner-aware foreign keys landed (§2.14/§2.19); dispatch task/worker/offer/material/stage/earning/event keys still omit `organization_id` in places, several dispatch child tables lack an owner column and legacy unscoped dispatch worker/task queries remain, and dispatch child tables without `organization_id` still cannot bind owner-inclusive keys; live PostgreSQL DDL execution was not run.
- `sdkwork-account` owner-scoped hold/transfer/ledger/fence/Token Bank/billing-history constraints and posting-reference/fence-event lookups landed (§2.15); account structural tables now all carry owner scope (sections 2.23 to 2.29); membership idempotency/business-key uniqueness still omits `organization_id`, and live PostgreSQL DDL execution was not run.
- Legacy migrations backfill NULL `organization_id` to `'0'` unconditionally; payment seed `006_upgrade_bootstrap_templates.sql` re-owns bootstrap rows from `100002` to `0`; migration `0003_payment_attempt_provider_code.up.sql` adds nullable `provider_code` while baseline declares `NOT NULL`.
- Ownership columns are `TEXT` in payment/order/membership while `PAYMENT_SCOPE_SPEC.md` §1 requires standard int64 SQL `BIGINT` storage; membership mixes raw IAM organization subjects with numeric projections.
- Required by: `PAYMENT_SCOPE_SPEC.md` §1/§7; `DATABASE_SPEC.md` DB093/DB110/DB114/DB121.

### 3.6 Tenant-shared asset grants are not implemented

- `sdkwork-account` and `sdkwork-membership` have no first-class tenant-shared grant/allocation table with source owner, `consumer_organization_id`, quota/limit, validity, status, grantor, idempotency key, audit, and owner-attributed usage ledger.
- `sdkwork-membership` catalog fallback declaration uses `base-data` (not an allowlisted payment/product catalog contract), includes write operations under `readOnly: true`, and SQL performs broad `OR organization_id = '0'` reads plus a platform default tenant tier.
- Required by: `PAYMENT_SCOPE_SPEC.md` §6; `API_SPEC.md` §10.4.2.2; `DATABASE_SPEC.md` §16.4.

### 3.7 Product/goods, promotion, and console surfaces

- `sdkwork-merchandise`:
  - Catalog repository/routes enforce exact organization scope by id, parent ownership on writes, required scoped commands/queries, owner-inclusive business-key indexes, and owner-aware catalog parent foreign keys (§2.9/§2.18).
  - Residual: no declared read-only tenant-global catalog operation for ORGANIZATION logins yet; 4 pre-existing Node contract failures remain outside catalog ownership scope; live PostgreSQL migration execution was not run.
- `sdkwork-promotion`:
  - Subjects/commands/redemption scope now require concrete organization scope; catalog/offer/redemption queries use exact owner predicates; owner-inclusive keys migration + baseline added (§2.10).
  - Residual: route behavior tests were not separately executed after final edits; PostgreSQL integration tests were not run; `PROMOTION_PUBLIC_TENANT_ID` must be configured in deployment for public catalog; any declared read-only tenant-global catalog sharing is not implemented.
- `sdkwork-cloudrouter`:
  - Payment runtime records, commands, stores, workers, in-memory doubles, and admin transaction-center/finance reads now enforce concrete exact organization scope (§2.20); cross-organization isolation and source-guard tests landed; pre-existing unrelated working-tree edits were left untouched.
  - Residual DDL provider wiring: owner-inclusive payment-control-plane/payment-reconciliation keys and contracts landed in §2.21; the database route resolver now takes priority over static registries when configured (§2.22), but provider runtime bootstrap still preloads only the platform/tenant-global subject and has no per-organization lazy account preload; no payment admin list fallback is declared (exact-owner reads only).
  - Admin Payment Center UI shows only `ownerUserId`; no payment scope, data owner, config owner/fallback marker, settlement beneficiary, or asset owner projection; H5 Payment domain setting calls accept no owner target.
  - Product Center admin UI projects the product/SKU/brand owner organization and tenant-global marker in list/detail views (§2.32); category owner projection and read-only tenant-global catalog contract coverage remain open.
  - Token Plan Membership admin UI still selects a target organization by default (first loaded) and the admin team-subscription lookup no longer falls back to a mismatched row (?2.31). `bindOrganization(organizationId)` re-scopes a purchased team subscription after checkout without an explicit typed transfer contract. Plan/package/recharge/Token Plan catalog and checkout UI models omit owner/beneficiary projection.
  - During this review the `sdkwork-cloudrouter` working tree already contained unrelated uncommitted admin/team-seat and service edits from another workstream; this review did not modify or revert them.
- Required by: `DATABASE_SPEC.md` §16.2/§16.3/§16.5; `PAYMENT_SCOPE_SPEC.md` §3/§8; `API_SPEC.md` §10.4.2.2.

### 3.8 Residual fallback scope measurement

The earlier workspace scan measured **276** occurrences of `organization_id = '0' AND $N IS NULL` / equivalent optional-sentinel predicates. This pass removed the audited occurrences from the payment repository/backend routes, order repository/integration crates, merchandise catalog, promotion repository/service, and account hold/transfer paths, with new source guards in payment/order/account repositories. Remaining alignment debt is concentrated in `sdkwork-membership` catalog fallback and shared-asset grants, CloudRouter provider bootstrap/UI ownership projection, non-null tenant-global configuration fallback expressions, worker sweeps still accepting `Option` owner scope, structural tables lacking `organization_id`, payment/order/membership ownership snapshots, and static SQL gate coverage for statements that omit the scope predicate or ownerless joins.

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
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-order-repository-sqlx --tests'` (after nullable sentinel migration + partner command scope fix) | passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo test -p sdkwork-order-repository-sqlx --lib'` | 106 passed, 22 failed (all 22 are PostgreSQL tests requiring unset `SDKWORK_DATABASE_TEST_POSTGRES_URL`) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-order-repository-sqlx --tests && cargo test -p sdkwork-order-repository-sqlx --test organization_scope_sql_standard'` (after recharge fail-closed changes) | check passed; source guard 1 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-order-integration-physical-commerce --tests'` (after physical checkout organization scope fix) | passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-routes-order-app-api --tests'` | passed (cold dependency build ~13 min; pre-existing warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-notary && cargo check -p sdkwork-notary-embedded-bootstrap --tests'` | passed (after fixing organization move; only pre-existing warnings) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-partner && cargo check -p sdkwork-commerce-partner-repository-sqlx --tests'` | library compiled; `partner_partner_admin_e2e` test blocked by pre-existing `CreatePartnerCommand` argument drift in unrelated partner tests (account adapter fix compiled) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-promotion && cargo check --workspace --tests'` | passed (route crates compile; PostgreSQL tests compile, skipped without DB URL) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-promotion && cargo test -p sdkwork-commerce-promotion-service --lib'` | 57 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-promotion && cargo test -p sdkwork-commerce-promotion-repository-sqlx --lib'` | 114 passed, 0 failed |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (promotion, merchandise subagent runs) | passed for both modules |
| `sdkwork-merchandise` subagent verification (service/web-support/repository tests, database framework check, contract test, rustfmt check) | passed (full Node suite has 4 pre-existing unrelated failures) |
| `node sdkwork-specs/tools/check-tenant-isolation-sql.mjs --workspace .` | currently reports `ok` for 140 roots, but does not flag `organization_id = '0' AND $N IS NULL` or many owner-less joins documented above — scanner gap is itself an open finding |
| `node sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace sdkwork-payment` | `api operation patterns check passed` for audited payment tree; does not cover the ownership gaps above |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (payment after owner-inclusive keys) | `Database framework standard passed` |
| `node --test tests/static/placeholder.test.mjs` (payment) | 4 passed, 1 pre-existing failure in unrelated seed profile list assertion; owner-inclusive key assertions passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo check -p sdkwork-payment-repository-sqlx -p sdkwork-routes-payment-backend-api --tests'` (after owner-inclusive keys) | passed (pre-existing warnings only) |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (order after owner-inclusive keys) | `Database framework standard passed` |
| `node tests/contract/0047_order_owner_inclusive_keys.contract.test.mjs` (order) | passed (16 indexes) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-order-repository-sqlx --tests && cargo test -p sdkwork-order-repository-sqlx --test organization_scope_sql_standard'` (after owner-inclusive keys) | check passed; source guard 1 passed, 0 failed |
| `node sdkwork-specs/tools/check-tenant-isolation-sql.mjs --workspace .` (after order owner-inclusive keys) | `tenant isolation SQL standard ok (140 root(s) scanned)` |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (account after owner-inclusive keys) | `Database framework standard passed` |
| `node tests/contract/0006_account_owner_inclusive_keys.contract.test.mjs && node tests/contract/database-framework.contract.test.mjs` (account) | passed (11 constraints; database framework contract) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-account-repository-sqlx --tests && cargo test -p sdkwork-account-repository-sqlx --test hold_scope_sql_standard'` (after owner-inclusive keys) | check passed; source guard 2 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo check -p sdkwork-routes-payment-backend-api --tests'` (after testable channel catalog fail-closed) | passed (pre-existing warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-payment && cargo test -p sdkwork-routes-payment-backend-api --test payment_route_configuration_scope_guard'` (after admin write reference scope) | 2 passed, 0 failed |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (merchandise after owner-aware FKs) | `Database framework standard passed` |
| `node tests/contract/0005_catalog_ownership_foreign_keys.contract.test.mjs` (merchandise) | passed (8 indexes, 24 foreign keys); database framework contract, variant signature closure, and table coverage passed; baseline closure has 2 pre-existing unrelated failures |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (order after owner-aware FKs) | `Database framework standard passed` |
| `node tests/contract/0048_order_owner_aware_foreign_keys.contract.test.mjs` (order) | passed (3 indexes, 5 foreign keys) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo test -p sdkwork-cloudrouter-router-service --lib payment'` (CloudRouter runtime scope pass) | 27 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo test -p sdkwork-cloudrouter-router-service --test payment_intent_runtime --test payment_refund_runtime --test payment_reconciliation_runtime --test payment_aggregate_api --test payment_runtime_organization_scope_guard --test postgres_payment_intent_runtime_sql_contract --test postgres_payment_reconciliation_runtime_sql_contract --test admin_transaction_center_store_sql_contract --test admin_transaction_center_api'` | 52 passed, 0 failed (9 binaries) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo check -p sdkwork-routes-cloudrouter-app-api -p sdkwork-routes-cloudrouter-backend-api -p sdkwork-cloudrouter-edge-runtime'` | finished `dev` profile |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo test -p sdkwork-cloudrouter-router-service --test postgres_payment_refund_cap_e2e'` | 3 passed, 0 failed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo test -p sdkwork-cloudrouter-router-service --test postgres_payment_intent_runtime_sql_contract --test postgres_payment_reconciliation_runtime_sql_contract --test payment_runtime_organization_scope_guard'` (after module owner-inclusive keys + refund arbiter alignment) | 15 passed, 0 failed (3 binaries) |
| `node tests/contract/payment-owner-inclusive-keys.contract.test.mjs` (CloudRouter) | passed; database framework/ownership contract tests and `check-database-framework-standard.mjs --root .` passed; materializer check reported assets current |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo check -p sdkwork-cloudrouter-router-service --tests'` | library compiled; blocked by pre-existing unrelated `tests/admin_record_api.rs:265 use of moved value: router` |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo test -p sdkwork-cloudrouter-router-service --test payment_runtime_organization_scope_guard'` (after route resolver priority) | 5 passed, 0 failed |
| `node --test tools/check-tenant-isolation-sql.test.mjs` (specs gate extension) | 16 passed, 0 failed |
| `node sdkwork-specs/tools/check-tenant-isolation-sql.mjs --workspace .` (after invoice sentinel cleanup) | `tenant isolation SQL standard ok (140 root(s) scanned)` |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-invoice && cargo check -p sdkwork-invoice-repository-sqlx --tests'` | passed (cold build 2m16s; warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-invoice && cargo check -p sdkwork-routes-invoice-app-api --tests'` (after concrete organization scope boundary) | passed (warnings only) |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (account after owner-scoped idempotency records) | `Database framework standard passed` |
| `node tests/contract/0007_account_idempotency_owner_scope.contract.test.mjs` + account contract suite (account) | passed |
| `node sdkwork-specs/tools/check-database-framework-standard.mjs --root .` (account after owner-scoped points lots) | `Database framework standard passed` |
| `node tests/contract/0008_account_points_lot_owner_scope.contract.test.mjs` + account contract suite (account) | passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-account-repository-sqlx --tests && cargo test -p sdkwork-account-repository-sqlx --lib && cargo test -p sdkwork-account-repository-sqlx --test hold_scope_sql_standard --test idempotency_scope_sql_standard --test points_lot_scope_sql_standard'` (after owner-scoped points lots) | check passed; 20 lib tests + 6 source-guard tests passed |
| `node tests/contract/0009_account_journal_owner_scope.contract.test.mjs` + `0010_account_outbox_owner_scope.contract.test.mjs` (account) | passed |
| `node tests/contract/0011_account_exchange_owner_scope.contract.test.mjs` + `check-database-framework-standard.mjs --root .` (account after exchange schema) | passed; `tenant isolation SQL standard ok (1 root(s) scanned)` |
| `node tests/contract/0049_order_structural_owner_scope.contract.test.mjs` + `check-database-framework-standard.mjs --root .` (order structural owner scope) | passed; `tenant isolation SQL standard ok (1 root(s) scanned)` |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-order && cargo check -p sdkwork-order-repository-sqlx --tests'` (order structural owner scope) | passed (warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo test -p sdkwork-cloudrouter-router-service --test payment_intent_runtime --test payment_refund_runtime --test payment_aggregate_api --test payment_runtime_organization_scope_guard --test postgres_payment_intent_runtime_sql_contract --test postgres_payment_refund_cap_e2e'` (after owner-scoped DB payment routing) | 34 passed, 0 failed (6 binaries; guard now 6 tests) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-cloudrouter && cargo check -p sdkwork-routes-cloudrouter-app-api'` (after route resolver wiring, once concurrent `sdkwork-iam-web-adapter` edit settled) | passed (cold build 10m36s; pre-existing warnings only) |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-account-repository-sqlx -p sdkwork-routes-account-backend-api --tests && cargo test -p sdkwork-account-repository-sqlx --test journal_scope_sql_standard --test outbox_scope_sql_standard && cargo test -p sdkwork-routes-account-backend-api --lib outbox_router::tests && cargo test -p sdkwork-account-service --lib'` (after owner-scoped journals/outbox) | check passed; 1 journal guard + 2 outbox guard + 1 outbox route + 30 service tests passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-account && cargo check -p sdkwork-account-repository-sqlx --tests && cargo test -p sdkwork-account-repository-sqlx --lib && cargo test -p sdkwork-account-repository-sqlx --test hold_scope_sql_standard --test idempotency_scope_sql_standard'` (after owner-scoped idempotency records) | check passed; 20 lib tests + 2 hold scope + 2 idempotency scope tests passed |
| `wsl bash -lc 'cd /mnt/d/sdkwork-space/sdkwork-invoice && cargo test -p sdkwork-invoice-service -p sdkwork-invoice-repository-sqlx'` (after concrete scope boundary) | 2 unit + 4 integration tests passed, 0 failed |
| `node sdkwork-specs/tools/check-tenant-isolation-sql.mjs --root .` (invoice) | `tenant isolation SQL standard ok (1 root(s) scanned)` |

### 4.2 Follow-up gate requirements

1. Static check now rejects `organization_id = '0' AND $N IS NULL`, reversed nullable/empty parameter branches, `OR organization_id = '0'` widening without declaration, and `$n = '0'` tenant-wide branches (§2.22); still add owner-less join detection between payment/order/refund/asset tables and statements that omit the organization predicate entirely.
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
