# SDKWork AI Gateway Billing And Account Standard

- Version: 1.0
- Scope: Cloud Router open-api invocation charging, credential-to-billing-subject resolution, organization membership/team-seat and Credits/BYOK gates, Token Bank deductions, holds, settlement, waivers, and non-charging outcomes
- Related: `API_KEY_SPEC.md`, `API_SPEC.md` §10.4–§10.5, `IAM_SPEC.md` §5.1/§5.3, `PAYMENT_SCOPE_SPEC.md`, `SECURITY_SPEC.md`, `DATABASE_SPEC.md`, `TOKEN_BANK_ACCOUNT_SPEC.md` (`sdkwork-account`)

This standard is the single authority for deciding **whether an AI gateway
invocation is charged** and **whether the Token Bank wallet is debited**. It
also fixes which wallet owner pays, when organization team-seat and Credits
checks apply, and which credentials may never enter organization billing.

## 1. Authorities

| Concern | Authority |
| --- | --- |
| Credential identity, customer key family, key scope | IAM/gateway API key record and verified login context; `API_KEY_SPEC.md` |
| Personal membership, active organization member authority | IAM `iam_organization_membership`; Cloud Router reads active memberships directly and projects raw organization ids with `organization_scope_id` (legacy `iam_gateway_membership` projection retired) |
| Commercial team subscription and seat assignment | `sdkwork-membership`; read-only admission projection in Cloud Router |
| Funding policy (`acct_billing_policy`) | `sdkwork-account` domain |
| Wallet balances, lots, holds, ledger entries | `sdkwork-account` (`acct_account`, `acct_token_bank_lot`, `acct_hold`, `acct_ledger_entry`) |
| Unit prices, pricing plans, rate multipliers | `sdkwork-models` / `pricing_*` catalog and Cloud Router pricing plans |
| Raw usage, rating, charge facts | Cloud Router (`ai_metering_usage`, `cloudrouter_usage_measurement`, `cloudrouter_rating_decision`, `cloudrouter_charge_line`) |

Cloud Router computes the customer charge and calls the account service; it
never edits `acct_*` balances directly. The account service is the only writer
of wallets and ledgers.

## 2. Credential To Billing Subject

The billing subject is derived from the verified credential record/context; no
request body, header, or client field may select or widen it.

| Credential | Verified scope | Billing subject | Wallet / Token Bank owner |
| --- | --- | --- | --- |
| `sk-` API key | `organization_id = 0` (tenant-level; the supported `sk-` scope) | Personal / tenant bucket | `USER`, owner id = `user_id`, organization id = 0 |
| `sk-` API key with a positive organization claim (legacy/unsupported for organization-owned routing) | Organization scope, but organization-owned account groups are reserved for `ok-` keys | Organization | Organization (must not use organization-owned routing resources) |
| `sp-` platform key | platform/service principal (`tenant_id <= 0` or `user_id <= 0`) | Personal / platform bucket; never team-billed | `USER`/platform bucket; never an organization team wallet |
| `ok-` enterprise key | `organization_id > 0`, `user_id > 0`, active member of that organization | Organization | `ORGANIZATION`, owner id = organization id, organization id = organization id |
| IAM auth token, `ORGANIZATION` login | `organization_id > 0` | Organization (requires active commercial team seat) | Organization Token Bank wallet and its team seat-credit lots; routing uses the verified tenant's unified `organization_id = 0` pool |
| IAM auth token, `TENANT` login | `organization_id = 0` | Personal / tenant bucket | `USER`, owner id = `user_id`, organization id = 0 |

Rules:

- An organization-bound credential (`organization_id > 0`) NEVER falls back to
  personal billing. If the user is not an active member of that organization,
  fail closed (`403`, `billing_subject_membership_required`). If membership or
  seat resolution storage is unavailable, fail closed (`503`).
- A tenant-level credential (`organization_id = 0`) NEVER infers an
  organization from the user's membership list; it stays on the tenant/personal
  bucket.
- An `ok-` key MUST have `organization_id > 0` and `user_id > 0`; it is issued
  per authenticated organization member and is never shared across members.
  It always resolves the organization billing subject and organization Token
  Bank wallet, and uses the organization's own configured account groups/accounts
  (`API_KEY_SPEC.md` §4). The seat-based auth-token organization-login profile
  (`API_SPEC.md` §10.4.2.3) routes those logins through the verified tenant's
  unified `organization_id = 0` account group, but keeps authorization, seat
  admission, billing, seat-credit deduction, usage, and request-log attribution
  on the verified organization.
- `sp-` platform/service keys never enter the organization team-seat or team
  Credits gate.

## 3. Gate Order And Failure Outcomes

For organization billing traffic the order is mandatory:

1. Resolve the verified credential and scope (`API_KEY_SPEC.md`).
2. Resolve the billing subject and authoritative IAM active organization membership.
3. Run the membership team-seat LOGIN trigger (if configured).
4. Run commercial membership team-seat admission.
5. Run the route billing classification (`BillingMode`).
6. Run the team Credits / BYOK gate.
7. Route selection, pricing preflight, admission/precharge, dispatch.
8. Usage extraction/rating, usage recording, settlement/release.

Outcomes:

| Condition | Result | Token Bank debit |
| --- | --- | --- |
| Missing/inactive organization membership | `403 billing_subject_membership_required` | None |
| No active commercial team seat | `403 team_seat_required` | None |
| Seat resolver/IAM/membership store unavailable | `503 team_seat_unavailable` | None |
| Organization traffic with no usable unreserved Token Bank Credits and policy not BYOK | `403 team_credits_required` | None |
| Credits/policy store unavailable | `503 team_credits_unavailable` | None |
| `BillingMode::Free` management/read route for organization | Seat still required; credits gate skipped for non-deferred free routes | None |
| Deferred/Free async create for organization | Requires persisted async registration and Credits/BYOK; otherwise `403 team_credits_required` | None at create; completion rules below |

Personal traffic never enters the team-seat, team-LOGIN-trigger, or team
Credits/BYOK interceptor. Personal funding still follows its account billing
policy and account admission rules.

### 3.1 Team Credits and BYOK

- Team availability requires positive **usable, unreserved, unexpired** Token
  Bank Credits in the organization's organization-owned Token Bank wallet.
  Expired lots, reserved/frozen amounts, and balances of zero do not pass.
- Account billing policy `charge_mode = byok` is the only explicit
  server-owned non-charging classification. It skips the Credits availability
  check, sets a waived charge, records zero customer charge and zero Token Bank
  `debit_points`, and performs no precharge, hold, or debit.
- BYOK still requires an admitted team seat for organization traffic. It is
  subject-scoped (`acct_billing_policy` resolution order: API key, user,
  organization, tenant, platform) and never inferred from a request field,
  header, missing estimate, or zero estimate.
- Every other charge mode (`prepaid_balance`, `credit_line`,
  `postpaid_invoice`, `plan_allowance`, `free_trial`) requires positive
  organization Token Bank Credits for team traffic.
- Seat and Credits/BYOK for an organization async task are re-read and
  revalidated at completion; a revoked seat or depleted Credits after creation
  fails closed without debit. A persisted BYOK waiver remains a zero-debit
  decision on retry.

## 4. When Charging And Token Bank Deduction Happen

A customer charge and Token Bank debit happen only when ALL conditions hold:

1. The route is billable (`BillingMode != Free`) and is not a locally
   synthesized response, idempotency replay, or other dispatch that never
   reached the provider.
2. The provider call succeeded (`2xx` and, for streaming, a successful terminal
   stream) and the route's result gate is satisfied (for result-gated routes,
   an empty result, explicit zero result count, or provider business failure
   does not pass).
3. Usage was measurable and a pricing decision produced a **rated,
   chargeable, positive** customer amount.
4. The request has not been waived (`charging.waived` absent), the account
   policy is not BYOK, and the account admission did not admit free.
5. For prepaid funding, the account admission accepted the request (in strict
   mode the required hold could be placed). For postpaid/deferred admission,
   the usage fact is accepted for settlement.
6. The configured cash-to-Token-Bank conversion yields a positive integer
   Token Bank smallest-unit amount. Conversion uses the tenant/organization
   cash-to-points exchange rule with platform fallback and `ceil` rounding;
   mixed currencies or missing conversion settings fail closed rather than
   silently charging zero.

Charging lifecycle:

- **Synchronous prepaid (`prepaid`/prepaid-adjustment)**: an account hold is
  frozen before dispatch for the conservative estimate; after the provider
  response, usage is recorded and the hold is settled for the actual amount
  with one actual-consumption ledger entry. Unused hold is returned without a
  separate ledger transaction. If actual usage exceeds the hold, the hold is
  captured and the difference is debited as a separate idempotent postpaid
  charge; failure of the overage debit marks an uncollected receivable rather
  than pretending the request was paid.
- **Postpaid/deferred settlement (`postpaid`, async settlement mode, deferred
  async tasks)**: no prepaid hold is required at admission (subject to the
  organization Credits/BYOK gate for deferred organization traffic); the
  measured usage fact is recorded pending and the settlement worker debits the
  actual Token Bank amount once, idempotently per request. A failed debit stays
  retryable (for example insufficient balance) or terminal-failed with a
  visible reason, never silently free.
- **Async completion** (background Responses, thread runs, batches, reconciled
  media, provider async tasks): the create call is deferred/free only when the
  async registration/reconciliation path is enabled and the completion charge
  is guaranteed to be evaluated. Completion re-prices, records usage, and
  settles once; no completion charge is skipped because create was free.
- **Streaming and interrupted streams**: a completed stream bills its measured
  (or safely estimated input plus observed output) usage. If a stream is
  cancelled, times out, or breaks after producing partial usage, the observed
  partial usage is settled through the same pricing/account path; a failure
  with no measurable usage is not charged.
- **Expired/missing hold at settlement**: a completed request whose hold has
  already expired/released is captured through one idempotent postpaid-equivalent
  ledger debit rather than dropped.

### 4.1 Account Funding Modes

| Account `charge_mode` | Admission / hold behavior | Token Bank debit on actual charge |
| --- | --- | --- |
| `prepaid_balance` | Strict against usable Token Bank balance; hold placed before dispatch | Yes, actual amount captured |
| `credit_line` | Uses balance plus configured credit line headroom; credit line defaults to 0 and fails closed unless configured | Yes; actual usage is debited from Token Bank unless waived/free |
| `postpaid_invoice` | Admitted deferred without prepaid hold | Yes for non-waived actual usage in the gateway settlement path; this is not a separate invoice ledger |
| `plan_allowance` | Uses available allowance capacity; account service owns allowance-lot consumption/expiry | Only the portion not covered by account-owned allowance credit is debited from Token Bank |
| `free_trial` | Requires positive trial credit; admitted free; trial-lot consumption/expiry belongs to the account service | None (waived, zero customer charge and zero debit) |
| `byok` | Admitted without Credits; seat still required for organization traffic | None (waived, zero customer charge and zero debit) |

Account `settlement_mode` / pricing-plan `settlementMode` controls whether the
gateway holds/settles synchronously or records pending usage for the settlement
worker. It does not by itself waive a charge.

### 4.2 Token Bank Vs Points

- AI inference consumption is denominated and debited only in the
  `token_bank` asset / `TOKEN_BANK` currency on the resolved owner's GENERAL
  wallet (`acct_account.asset_code = 'token_bank'`).
- The `points` asset is traditional membership points and is never the AI
  inference balance. An account funding policy / allowance or trial credit
  handled by the account service remains owned by `acct_*`; Cloud Router sends
  only the customer charge and settlement references.
- Organization Token Bank funds are never mixed with personal user funds or
  the tenant-global platform bucket.

## 5. When Charging And Token Bank Deduction Must NOT Happen

No charge and no Token Bank debit occur in any of these cases:

1. Authentication, credential scope, membership, seat, Credits/BYOK, route
   permission, rate-limit, request validation, or pricing preflight failure
   before provider dispatch; any hold is released. These return `401`/`403`/
   `429`/`400`/`503`/`501` as applicable, never a disguised free success.
2. Provider transport failure or provider HTTP rejection (`4xx`/`5xx`) before
   a successful measured response; any hold is released and the vendor response
   is returned (not converted into a charge).
3. Server-classified `BillingMode::Free` route: model list/lookup, management
   CRUD/reads, upload/file/cache operations, polling/status reads, free tools,
   and other routes the server classifies as non-charging. For organization
   traffic the seat gate may still run; no Credits debit or Token Bank debit
   occurs. Deferred async free creates are governed by §3 and still require
   Credits/BYOK at admission.
4. Pricing resolves `NonChargeable` or a zero customer amount: the usage fact is
   recorded as zero charge and settled without a wallet ledger debit.
5. Server-side waiver: result gate unsatisfied (empty results/content/explicit
   zero result count), provider business failure (`code != 0`, `status:
   failed`, provider error object for result-gated media), or account admission
   `AdmitFree` / BYOK. The hold is released without a debit; persisted
   `customer_charge_amount` and `debit_points` are both zero (pricing/rated
   audit evidence stays attached for observability).
6. `ChargeMode::Byok` and `ChargeMode::FreeTrial`: no Token Bank debit, as
   defined in §4.1.
7. Idempotent replay of an already-settled request or locally synthesized
   response: no second usage charge or debit. Settlement idempotency keys
   prevent duplicate ledger entries on retries.
8. Missing/unmeasurable usage after a provider success where no safe estimate
   exists: fail closed/reconcile as an accounting error instead of treating the
   call as free; do not invent a positive charge or silently debit.
9. A `TENANT` login or tenant-level key MUST NOT use an organization wallet,
   organization Token Bank Credits, or an `ok-` key. An `ok-` key with
   `organization_id = 0` or `user_id = 0` is rejected before routing and
   billing.

## 6. Account Mutation Invariants

- Every hold/settle/release/ledger operation is idempotent on a deterministic
  request-scoped key; replays with a different payload fail as payload drift.
- A hold freeze and settlement mutation checks wallet version/balance
  atomically; insufficient funds never produces a negative available balance.
- Failed invocations release their reservation; successful provider calls with
  usage never lose their reservation to a raw refund before settlement.
- A hold captured for less/more than actual follows the partial-capture and
  overage rules in §4; uncollected differences remain visible reconciliation
  facts and are never silently marked settled.
- Organization wallet ownership is `(tenant_id, organization_id, ORGANIZATION,
  owner_id = organization_id, token_bank, GENERAL)`. Personal wallet ownership
  is `(tenant_id, key.organization_id, USER, owner_id = user_id, token_bank,
  GENERAL)`. An `ok-` key and every organization-bound credential always select
  the former.

## 7. Enterprise `ok-` Key Specifics

- Keys are issued per authenticated organization member and per bound
  upstream route: `ok-<upstream_id>-<secret>`, with `organization_id > 0` and
  `user_id > 0`; `upstream_id = 0` is the organization default-pool sentinel
  with no supplier binding.
- The provider document is returned only to `ORGANIZATION` login; its `ETag`
  is isolated per member because each member has a distinct key.
- Gateway authentication re-validates key ownership (`tenant_id`,
  `organization_id`, `user_id`), active key lifecycle, and the bound supplier
  filter. Route candidates remain restricted to the organization scope and,
  for `upstream_id > 0`, the bound supplier.
- Billing uses the organization subject: active membership + active team seat
  + organization Token Bank Credits/BYOK rules from §3. The personal wallet is
  never used. An `ok-` key routes through organization-owned configured accounts;
  those accounts are organization-scoped external accounts with effective
  `billing_enabled = false`, so `ok-` calls are zero-charge: no Token Bank
  precharge/hold, no debit, no customer charge, and no charge line, while usage
  and request-trace facts remain complete for organization statistics (seat id,
  member id, API key, route/account snapshot, `debit_points = 0`). A seat-based
  auth-token organization login (BirdCoder model provider) routes through the
  verified tenant's unified `organization_id = 0` pool and debits the
  organization's Token Bank wallet and seat-credit lots.
- Removing a member from the organization, revoking/suspending the seat, or
  depleting organization Credits/BYOK availability makes new usage fail closed;
  existing keys are not reusable as personal credentials.
- Client-side provider withdrawal on sign-out / user / organization / session
  switch prevents stale keys from being sent; the server independently
  enforces the same scope/seat/credit rules on every request.

## 8. Verification Checklist

- [ ] Personal, tenant-level, organization-member (`sk-`), `ok-`, `sp-`, and
      auth-token credentials resolve to the correct billing subject and wallet
      owner; no organization credential falls back to personal billing.
- [ ] Organization traffic runs seat LOGIN trigger, seat admission, then
      Credits/BYOK in order; each denial returns the documented 403/503.
- [ ] BYOK and FreeTrial waive charges with zero customer amount and zero
      Token Bank debit; BYOK still requires an active team seat.
- [ ] Free routes, zero/non-chargeable prices, provider failures, result-gate
      waivers, and idempotent replays never create a Token Bank debit.
- [ ] Successful billable calls debit only the resolved owner's Token Bank
      wallet once; holds settle to actual, extra usage becomes a separate
      postpaid charge, and failed requests release holds.
- [ ] Interrupted streams settle observed partial usage; async completion
      re-prices and settles once and revalidates seat/Credits/BYOK.
- [ ] `ok-` keys are per-member, include the upstream id, enforce organization
      and supplier route filters, isolate provider-document ETags per member,
      and bill the organization Token Bank wallet under the same rules.
- [ ] `sdkwork-cloudrouter` billing/team tests, `sdkwork-account` billing policy
      and Token Bank tests, and `sdkwork-birdcoder2` provider credential tests
      pass; no direct `acct_*` mutation exists outside `sdkwork-account`.
