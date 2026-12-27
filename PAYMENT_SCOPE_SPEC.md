# Payment Scope, Ownership, And Settlement Standard

- Version: 1.1
- Scope: commerce payment ownership planes, sellable data ownership (products, goods/merchandise, definitions, and Token Plans), payment configuration resolution and tenant-global fallback, tenant-shared plan usage grants, transaction/settlement/refund isolation, purchased asset and ledger ownership, persistence isolation, and verification gates
- Related: `API_SPEC.md`, `DATABASE_SPEC.md`, `IAM_SPEC.md`, `DOMAIN_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `MIGRATION_SPEC.md`, `TEST_SPEC.md`, `GOVERNANCE_SPEC.md`

Authority: `API_SPEC.md` sections 10.4-10.6, `DATABASE_SPEC.md` sections 16 and 26, `IAM_SPEC.md` section 5.1, and `DOMAIN_SPEC.md`. This standard narrows payment ownership inside those authorities. It does not weaken the single authoritative workspace schema (`DATABASE_SPEC.md` section 3.3), tenant/organization isolation, or the closed tenant-global fallback allowlist.

## 1. Ownership Facts And Payment Planes

Payment work `MUST` keep three ownership facts distinct and `MUST NOT` collapse them into one client-supplied value:

| Ownership fact | Meaning | Authority |
| --- | --- | --- |
| Payment owner (`paymentScope`, `paymentOrganizationId`) | Owns the order, payment intent, attempts, refunds, receipts, and settlement records (the transaction partition) | Verified request scope: `TENANT` login -> `TENANT` (organization id `0`); `ORGANIZATION` login -> `ORGANIZATION` (positive organization id) |
| Data owner (`dataOwnerScope`, `dataOwnerOrganizationId`) | Owns the purchased sellable definition: product, SKU, package, plan, Token Plan, price, fee, discount, and entitlement definition (the seller/merchant plane) | The referenced sellable row's ownership: `organization_id = 0` is `TENANT`-owned; a positive `organization_id` is `ORGANIZATION`-owned |
| Asset owner (`assetOwnerType`, `assetOwnerId`) | Owns the purchased entitlement, quota, balance, Token Plan grant, or other delivered asset | Immutable beneficiary declaration on the sellable definition, copied into the order snapshot |

Two derived facts `MUST` also be persisted on the transaction snapshot:

| Derived fact | Meaning |
| --- | --- |
| Configuration owner (`configOwnerScope`, `configOwnerOrganizationId`) | Owns the selected payment provider account, channel, method, and route configuration. It is the data owner by default and may be the tenant-global owner only through the declared read-only fallback in section 4. |
| Settlement beneficiary | Receives the commercial benefit of the payment. It is the data owner; the collection-account owner is the configuration owner. When those differ, the payment `MUST` carry an explicit clearing attribution (section 5). |

Rules:

- There are exactly two payment planes: **TENANT-global payment** (`paymentScope = TENANT`, `organization_id = 0`) and **ORGANIZATION payment** (`paymentScope = ORGANIZATION`, positive organization id). No third value such as `MIXED`, `ALL`, `GLOBAL`, `DEFAULT`, or `NULL` is admitted.
- The payment owner, data owner, configuration owner, settlement beneficiary, and asset owner `MUST` be resolved server-side and recorded in one immutable order/payment snapshot. A request body, query, header, cookie, cached client state, or UI selection `MUST NOT` set or override any of them.
- All ownership ids `MUST` use the standard int64 subject-id wire representation from `SUBJECT_ID_SPEC.md` and SQL `BIGINT` storage.
- The tenant boundary is always the verified tenant id. No payment, refund, configuration, asset, or settlement row may cross tenants.

## 2. Admitted Ownership Combinations

Only the combinations below are valid. Any other combination `MUST` fail closed before payment creation.

| Data owner | Payment owner | Configuration owner | Settlement beneficiary | Asset owner |
| --- | --- | --- | --- | --- |
| `TENANT` (`0`) | `TENANT` (`0`) | `TENANT` (`0`) only | `TENANT` (`0`) | `TENANT` (`0`), or `USER` (the payer user), as declared by the definition |
| `TENANT` (`0`) | `ORGANIZATION` (`O`) | `TENANT` (`0`) only; the buyer organization's own configuration is not selected | `TENANT` (`0`) | `ORGANIZATION` (`O`) only |
| `ORGANIZATION` (`O`) | `ORGANIZATION` (`O`) | `ORGANIZATION` (`O`) when an applicable active organization configuration exists; otherwise `TENANT` (`0`) read-only fallback | `ORGANIZATION` (`O`) | `ORGANIZATION` (`O`) only |

Rules:

- A `TENANT` login `MUST NOT` purchase an organization-owned definition, create an organization payment, or credit an organization asset; the operation fails with `40304`.
- An `ORGANIZATION` login `MUST NOT` purchase another organization's definition, create a payment under another organization, or credit another organization's asset; the operation fails with `40304`.
- An `ORGANIZATION` login purchasing a tenant-global definition credits only its own organization asset, while the transaction remains in that organization's payment partition and uses the tenant-global payment configuration.
- A definition whose declared asset owner is not admitted by this table is invalid and `MUST NOT` be published or sold.

## 3. Sellable Data Ownership

Every sellable record `MUST` declare its owner scope through its stored `tenant_id` and `organization_id`:

- `organization_id = 0` means **tenant-global data**, owned by the verified tenant as a whole.
- A positive `organization_id` means **organization-owned data**, owned exclusively by that organization inside the verified tenant.

This applies to products, goods/merchandise, SKUs, packages, plan tiers, Token Plans, price and fee tables, exchange rules, discount/coupon templates, entitlement definitions, and sellable catalog configuration. Product/goods rows, their child rows (SKU, media binding, price, inventory/stock), and their owner indexes follow `DATABASE_SPEC.md` section 16.3: owner is assigned at creation, child rows share the owner, and `created_by` is never the owner.

Rules:

- Ownership `MUST` be set at creation from the verified request scope or an authorized server-side provisioning operation. It `MUST NOT` be inferred from the creator's role, the current UI route, a request selector, a default organization, a first organization, or a copied row.
- A sellable row with missing, contradictory, nullable, or unprovable ownership is invalid and `MUST` fail closed. `organization_id` is never nullable and never carries an implicit "all organizations" meaning.
- Tenant-global sellable data is read-only to an organization login. An organization login may read published tenant-global sellable rows only through the declared read-only tenant catalog contract (`API_SPEC.md` section 10.4.2.2); it `MUST NOT` update, delete, re-own, or mutate that data in place. Only a separately authorized tenant-global administration operation may change it. An organization may create its own organization-owned definition as a new row when its product contract permits, without claiming the tenant-global row.
- Organization-owned sellable data is visible and purchasable only inside its owning organization. A tenant-level request or another organization `MUST` be denied rather than shown the row or allowed to buy it.
- Every sellable definition `MUST` declare the allowed asset owner for its delivered asset. A tenant-global definition may declare `TENANT`, `USER`, or `ORGANIZATION`; an organization-owned definition declares `ORGANIZATION` and the asset owner must equal the owning organization. A Token Plan definition `MUST` carry the same ownership and beneficiary declaration as its plan/package, together with its quota, validity, price, and currency authority.
- Price, currency, quantity, granted quota/credits, validity, and ownership `MUST` be resolved from the server-owned definition row and immutable order snapshot. Client-supplied owner, grant, or asset-target fields `MUST` be rejected or ignored for pricing/ownership; they are never authoritative.
- Purchase of tenant-global data never transfers ownership of that data to the buyer organization. Purchase of organization-owned data never transfers its ownership to the tenant-global plane.

## 4. Payment Configuration Resolution And Tenant-Global Fallback

Payment configuration resolution starts from the **data owner**, never from the buyer's own configuration when the data belongs to another owner.

Rules:

- For tenant-global data (`dataOwnerScope = TENANT`), resolution reads only tenant-global payment configuration (`tenant_id = verified tenant`, `organization_id = 0`). It `MUST NOT` read or apply any organization's payment configuration, provider account, or credential. This holds even when the buyer is an organization login.
- For organization-owned data (`dataOwnerScope = ORGANIZATION`, organization `O`), resolution reads `O`'s payment configuration first. An applicable active organization configuration `MUST` be selected and `MUST NOT` be bypassed in favor of tenant-global configuration.
- Tenant-global read-only fallback is admitted only when organization `O` has **no applicable active organization configuration** for the requested method, currency, scene, channel, and amount. The resolver then may read the verified tenant's `organization_id = 0` configuration as one deterministic fallback tier. The fallback is single-row/single-tier, read-only, and recorded with `fallbackUsed = true`, `configOwnerScope = TENANT`, and `configOwnerOrganizationId = 0`.
- A present organization configuration that is inactive, disabled, suspended, expired, missing required credentials, fails validation, or does not support the requested method/currency/channel/scene is an organization configuration failure. The operation `MUST` fail closed; it `MUST NOT` silently fall through to tenant-global configuration, because doing so would route the payment to the wrong merchant account.
- An organization login `MUST NOT` write, update, delete, activate, or rotate a tenant-global configuration row. Reading a fallback configuration never grants write, ownership, authorization, or access to tenant-global credentials beyond the selected payment execution.
- The resolved provider account, channel, route, configuration owner, fallback marker, data owner, payment owner, settlement beneficiary, and asset owner `MUST` be snapshotted on the payment intent/attempt. Runtime routing behavior then follows the payment executor's immutable attempt snapshot; later configuration changes `MUST NOT` silently rewrite a pending or historical payment.
- Organization payment configuration and credentials are isolated per organization. One organization `MUST NOT` read, resolve, inherit, or reuse another organization's account or credentials; tenant-global flows `MUST NOT` read organization configuration.

## 5. Transaction, Settlement, Refund, And Reconciliation Isolation

Rules:

- Orders, payment intents, payment attempts, refunds, receipts, settlement records, and related commercial records `MUST` bind the exact payment owner partition: `organization_id = 0` for a `TENANT` payment and the positive organization id for an `ORGANIZATION` payment. A tenant login never writes a non-zero organization row, and an organization login never writes a tenant-global payment row.
- Every read, write, join, CTE, subquery, uniqueness check, idempotency key, provider trade lookup, webhook lookup, cache key, rate-limit key, object-storage key, queue partition, worker claim, replay, and audit record `MUST` include `tenant_id` and the exact payment owner scope. A record referenced from another payment owner `MUST` fail closed.
- Workers and compensation scans `MUST` claim per explicit tenant and payment owner partition. An unset, `None`, wildcard, or default owner `MUST NOT` be translated to `organization_id = 0`, and `MUST NOT` skip non-zero organization records. A maintenance job that enumerates owners `MUST` enumerate tenant and organization partitions explicitly and remain bounded.
- The collection-account owner is the configuration owner. The settlement beneficiary is the data owner. When the configuration owner differs from the settlement beneficiary (the organization-owned fallback case), the payment `MUST` record a clearing/settlement attribution that identifies both owners and the amount attributable to the beneficiary. Funds collected through the tenant-global merchant account for an organization-owned sale `MUST NOT` become tenant-global revenue, tenant-global asset balance, or tenant-global spendable funds; they are held/attributed as payable to that organization until settled to the organization's own account.
- An organization-owned payment using the organization's own configuration settles to that organization, never to tenant-global revenue or another organization. A tenant-global sale settles to tenant-global ownership, never to the buyer organization's revenue account; the buyer organization owns only the delivered asset declared by the definition.
- Refunds, chargebacks, reversals, retries, and reconciliation `MUST` use the original order/payment snapshot: original payment owner, data owner, configuration owner/provider account, settlement beneficiary, and asset owner. A later configuration change, a newly configured organization account, or another organization's/tenant's account `MUST NOT` redirect a refund or reversal. If the original snapshot is missing or ambiguous, fail closed.
- Refund/reversal posts back to the original asset owner/account and original settlement attribution. Cross-owner refunds, cross-owner settlement credits, and cross-owner asset reversals are forbidden.
- Reconciliation reports and settlement summaries `MUST` group by collection-account owner and settlement beneficiary independently; they `MUST NOT` merge tenant-global and organization payments into an undifferentiated total or attribute one owner's funds to another.

## 6. Asset, Entitlement, And Ledger Ownership

Rules:

- Every asset account, balance, lot, hold, reservation, ledger entry, entitlement, quota, grant, billing-history row, and Token Bank posting `MUST` declare one owner and tenant: the asset owner from the immutable purchase snapshot. An organization-owned definition credits only the owning organization's asset accounts; a tenant-global definition credits only the beneficiary declared by the definition and admitted by section 2.
- The order/payment snapshot `MUST` store the asset owner before fulfillment. Fulfillment `MUST` validate that the target asset/entitlement/quota/ledger account exists under the same tenant and exact declared asset owner before posting. A mismatch `MUST` fail closed without creating a partial asset credit or ledger entry.
- Ledger entries are single-owner facts. A single posting `MUST NOT` debit or credit two owners. A transfer between owners (for example, a governed organization allowance or refund transfer) `MUST` be an explicit typed transfer operation that records both owners, amount, reason, idempotency key, and audit event.
- Fulfillment idempotency `MUST` be keyed by the paid order/attempt identity plus the asset owner. Replays `MUST NOT` duplicate grants, entitlements, balances, or ledger entries and `MUST NOT` credit another owner when the original owner differs.
- A paid order whose asset fulfillment fails `MUST` remain recoverable for the original asset owner only. Recovery `MUST` not re-resolve ownership from current catalog rows, the current session, or a current organization selection.
- Tenant-global assets (`TENANT` owner) are never implicitly visible or spendable by an organization login, and organization assets are never visible or spendable by another organization or the tenant-global plane, except through an explicit typed tenant-shared asset/allowance contract defined in `DATABASE_SPEC.md` section 16.4. That contract keeps the source asset at its original owner (`TENANT` or organization), binds an explicit consumer organization (`consumer_organization_id > 0`), quota/limit, validity, status, grantor, and audit fields, and writes owner-attributed usage/ledger rows for every consumption. It is not a payment/configuration fallback and never widens an ordinary asset, subscription, order, or ledger query with `organization_id IN (O, 0)`.
- An organization login purchasing a tenant-global subscription or Token Plan creates an organization payment record (`paymentScope = ORGANIZATION`), retains the tenant-global definition as data owner (`0`), selects the tenant-global configuration, and credits only the buying organization where the definition declares an organization beneficiary admitted by section 2. A tenant-global definition whose declared beneficiary is `TENANT` or `USER` is not admitted for an organization-login purchase. The purchased subscription/entitlement is recorded at the snapshot asset owner; tenant-provided shared usage by the organization uses the explicit grant contract above, not direct tenant asset spending.
- `Token Bank`, `points`, `cash`, subscription entitlements, quotas, and related value types follow the same owner rule alongside their local value/ledger contracts. A local spec `MUST NOT` weaken exact owner binding for a purchased asset.

## 7. Persistence Isolation And Migration

Rules:

- The single authoritative workspace schema (`DATABASE_SPEC.md` section 3.3) remains mandatory. Within that schema the payment domain `MUST` classify every table carrying `organization_id` as tenant-global or organization-scoped per `DATABASE_SPEC.md` section 26.1 and `MUST` carry `NOT NULL` `tenant_id` and `organization_id` (`0` for tenant-global; positive for organization).
- Tenant-global and organization payment rows `MUST` form disjoint ownership partitions in the database contract. Constraints, unique indexes, idempotency boundaries, and provider trade/refund/webhook identities `MUST` include the owner scope or be provably unique per owner. No statement may treat tenant-global and organization partitions as one undifferentiated payment store or mix them in one result set, aggregate, or transaction.
- Cross-plane references use typed ids and immutable snapshots; they `MUST NOT` widen a query predicate, cascade ownership, or let a join from one plane read or mutate another plane. Organization-owned rows never become tenant-global rows and tenant-global rows never become organization rows through a request path.
- Physical deployment isolation follows `DEPLOYMENT_SPEC.md` and `API_SPEC.md` section 10.6. A dedicated schema or database deployment model `MUST` preserve the same ownership partitions and predicates; runtime code `MUST NOT` switch database or schema per organization request. A separate schema per organization inside one shared workspace deployment is forbidden.
- Database initialization, provisioning, and seed operations `MUST` write tenant-global payment/product/configuration rows at `organization_id = 0` only from a tenant-global operation and organization rows at their exact organization id only from that organization's scope. Seed data `MUST NOT` invent an owner from an environment default, a first row, or an organization-independent template.
- Migration/backfill of existing payment, product, order, refund, settlement, account, or ledger rows `MUST` derive ownership from explicit existing evidence or fail closed into a quarantine/review path. Ambiguous rows `MUST NOT` be guessed into `0`, a default organization, or another owner. Reclassifying an existing owner is an explicit governed migration/ownership-transfer operation with audit evidence, not an in-place request-time update.
- Modules that currently rely on payment configuration fallback `MUST` declare it only as read-only configuration resolution under `API_SPEC.md` section 10.4.2. Product, order, payment, asset, entitlement, and ledger rows `MUST NOT` use the fallback declaration to widen their own queries.

## 8. API, SDK, And Client Boundary

Rules:

- A protected operation resolves payment owner from the verified session scope and resolves data owner/configuration owner/asset owner from the referenced server-owned definition row and immutable snapshot. Client-supplied owner, payment scope, organization selector, asset owner, or configuration owner `MUST NOT` be trusted as payment authority. An organization id in a path/body for an administrative operation is a target resource id verified against permission; a mismatch fails with `40304`.
- Responses for products, definitions, Token Plans, orders, payments, refunds, entitlements, and asset accounts `MUST` expose a safe ownership projection (at least the relevant `ownerScope`/owner id, payment scope, asset owner, and fallback marker where applicable) so surfaces display ownership accurately. Clients `MUST NOT` infer ownership from a token, route, host, plan name, or local cache.
- A `TENANT`-scope client cannot invoke an operation contractually bound to one non-zero organization's definition, payment, or asset; the server returns `40304` and the client renders the honest scope-required state per `API_SPEC.md` section 10.4. An `ORGANIZATION`-scope client can purchase a tenant-owned definition only when the definition declares organization asset beneficiary; it `MUST NOT` write tenant-global payment/asset rows.
- After an organization context switch, refresh, or `40304`, clients `MUST` discard cached owner/price/payment/asset state and use only the newly issued scope. They `MUST NOT` replay an old-scope payment request or append an organization id to make a request pass.
- Payment configuration and provider credentials are never returned by public APIs. Returning ownership metadata or a fallback marker `MUST NOT` expose provider secrets, raw credentials, or another owner's configuration.
- Error responses follow `API_SPEC.md` problem details. Missing, ambiguous, or contradictory owner/scope/configuration resolves fail closed with a stable typed error; no default tenant, default organization, or "best effort" owner selection is allowed.

## 9. Verification

System and module tests `MUST` cover both payment planes and every admitted ownership combination in section 2:

- **Tenant purchase:** tenant login buys a tenant-global definition -> `paymentScope = TENANT`, data owner `0`, config owner `0`, settlement beneficiary `0`, asset owner is `TENANT`/`USER` per definition, and all payment/asset/ledger rows bind `organization_id = 0`.
- **Organization purchase of tenant data:** organization login buys a tenant-global definition with an organization beneficiary -> payment record belongs to the buyer organization, config owner is `TENANT`, settlement beneficiary is `TENANT`, and asset owner is the buyer organization. The buyer organization's own payment configuration is not used.
- **Organization purchase of organization data:** organization login buys its own definition -> payment and data owner are that organization; its applicable active configuration is selected when present; when absent the tenant-global config is read as a single read-only fallback, with collection owner `TENANT`, settlement beneficiary the organization, and explicit clearing attribution.
- **Fail-closed cases:** tenant login targeting an organization-owned definition or organization asset fails `40304`; another organization's definition/asset/payment fails `40304`; a present but disabled/invalid/unusable organization configuration fails closed without tenant fallback; conflicting or client-supplied ownership fails without creating payment, settlement, or asset rows.
- **Lifecycle replay:** webhook replay, retry, close, refund, chargeback, compensation worker, reconciliation, and fulfillment replay use the original snapshot; a later configuration change or another owner's account cannot redirect them; workers never treat an unset owner as `0` and never skip organization partitions.
- **Asset/ledger ownership:** a purchased asset/entitlement/quota/ledger entry posts only to the snapshot asset owner; a mismatched target owner fails without partial writes; cross-owner transfer requires the explicit typed transfer contract; tenant-global and organization asset accounts remain isolated.
- **Tenant-shared plan usage:** an organization login using a tenant-owned purchased subscription/Token Plan succeeds only through an explicit grant bound to that consumer organization; usage decrements the source balance atomically with an owner+consumer usage row, cannot overspend across organizations, and revocation/expiry stops new consumption while preserving history. A tenant-shared grant never transfers ownership or lets an organization query/mutate tenant asset rows directly.
- **Product/goods owner:** product, goods/merchandise, SKU, price, media, and stock rows keep the same owner at creation and through fulfillment; an organization login cannot mutate tenant-owned product rows or read another organization's unpublished rows; tenant-level and organization-level CRUD both remain within their owner scope after purchase/listing.
- **Static/contract gates:** repository contract tests verify `NOT NULL` owner columns, ownership snapshot presence, owner-inclusive indexes/uniqueness/idempotency keys, no undeclared `organization_id IN (:organization_id, 0)`/`OR organization_id = 0` widening in payment, product, order, asset, or ledger SQL, and no organization-login write to `0`. `tools/check-tenant-isolation-sql.mjs`, `tools/check-api-operation-patterns.mjs`, and repository-local schema/migration tests `MUST` cover these rules with a zero-unresolved-violation threshold.
- **Migration tests:** ambiguous legacy ownership fails closed or enters explicit review; backfilled ownership is preserved and audited; no test or migration guesses an owner from defaults or first-row heuristics.

## 10. Completion Checklist

- [ ] Every product, SKU, package, plan, Token Plan, price/fee, discount, and entitlement definition declares tenant-global (`organization_id = 0`) or organization (`organization_id > 0`) ownership.
- [ ] Order/payment/refund snapshots carry payment owner, data owner, configuration owner/fallback marker, settlement beneficiary, and asset owner.
- [ ] Payment configuration resolution starts from the data owner; tenant-global data uses only tenant-global configuration; organization data uses its own configuration first and tenant-global read-only fallback only when no applicable active organization configuration exists.
- [ ] Transaction, settlement, refund, compensation, reconciliation, asset, entitlement, quota, and ledger rows bind exact owner scope; no cross-plane writes, queries, or combined totals exist.
- [ ] Fallback collections for organization-owned sales record collection-account owner and organization settlement beneficiary separately with clearing attribution.
- [ ] Both payment planes and all admitted ownership combinations have positive and negative tests, replay/refund/worker tests, static SQL/API checks, and migration evidence.
- [ ] Tenant-global product/goods/Token Plan definitions are read by organization logins only through the declared read-only catalog contract; purchases keep tenant data ownership separate from organization payment and declared asset ownership.
- [ ] Any organization consumption of a tenant-owned purchased subscription/Token Plan uses an explicit tenant-shared grant bound to the consumer organization with quota, validity, audit, and owner-attributed usage ledger; no direct tenant asset query or mutation exists.
