# SDKWork API Key Standard

- Version: 1.0
- Scope: API key families, wire format, storage record, scope resolution, organization routing, resource allocation, issuance, disclosure, redaction, and verification
- Related: `IAM_SPEC.md` §5.3, `API_SPEC.md` §10.4–§10.5, `SECURITY_SPEC.md`, `DATABASE_SPEC.md`, `WEB_FRAMEWORK_SPEC.md`, `FRONTEND_SPEC.md` §6, `BILLING_ACCOUNT_SPEC.md`

This standard is the single authority for SDKWork API key families. A protected
API operation resolves credentials through one of four credential classes:

| Class | Wire form | Purpose |
| --- | --- | --- |
| Standard API key | `sk-<secret>` | Console/workspace gateway key; scope comes from the key record. |
| Platform API key | `sp-<secret>` | Platform-owned gateway key issued by the same key authority; scope comes from the key record. |
| Enterprise organization key | `ok-<upstream_id>-<secret>` | Organization-scoped key issued by the server to an authenticated organization member for one gateway provider route; never typed by an end user. |
| IAM auth token | opaque bearer token | SDKWork login/session credential resolved through the IAM session channel, not an API key. |

All three API key prefixes (`sk-`, `sp-`, `ok-`) are API keys. Any other
`Authorization: Bearer` value is an IAM auth token and is resolved through the
auth-token channel. A classifier MUST NOT fall through to the auth-token channel
for a malformed `ok-` credential; it MUST resolve as an API key and fail closed
when the key record is invalid.

## 1. Key Families

### 1.1 `sk-` standard key

- Emitted by the standard console creation flow (`POST /app/v3/api/iam/api_keys`
  or the equivalent backend operation).
- Scope is the stored record: `tenant_id`, `organization_id` (`0` = tenant-level),
  `user_id`, account-group bindings, policy, quota, and status.
- Raw value MUST be generated from at least 128 bits of CSPRNG entropy.

### 1.2 `sp-` platform key

- Issued by the same gateway API key authority for platform-owned traffic.
- Carries the same record contract as `sk-`; a tenant may not mint `sp-`.

### 1.3 `ok-` enterprise organization key

- Format: `ok-<upstream_id>-<secret>`.
  - `upstream_id` is a decimal non-negative integer. Positive values identify the
    upstream supplier (`ai_upstream_supplier.id`) in the key owner's tenant and
    organization. `0` is the organization default-pool sentinel: the route has no
    supplier binding and uses the organization's default account pool.
  - `<secret>` is at least 32 CSPRNG bytes encoded as lowercase hexadecimal
    (or an equivalent high-entropy encoding with no `-` inside the secret).
- The key's `key_prefix` column stores `ok-<upstream_id>-`. The server MUST treat
  the stored record as authoritative for scope; parsing the prefix is only a
  consistency check and route discriminator.
- An `ok-` record MUST have `organization_id > 0` and `user_id > 0`. The
  `user_id` is the authenticated organization member for whom the server issued
  the key; it is the billing/seat subject used by the gateway. A tenant-level
  `ok-` record (`organization_id = 0`) or a memberless `ok-` record
  (`user_id = 0`) is invalid and MUST be rejected at issuance and at
  authentication.
- One member's `ok-` key MUST NOT be shared with another member. Each member's
  provider document is issued and cached under that member's own key.
- The raw key MUST NOT be accepted from a caller-supplied field that bypasses the
  key record lookup. `organization_id`, `user_id`, and `upstream_id` are read
  from the matched record, never inferred from the caller, a request field, or
  the secret body.

## 2. Storage Record

Every API key table — the IAM authority table, a gateway table, or a tenant-local
table — MUST carry the following logical fields:

| Column | Requirement |
| --- | --- |
| `tenant_id` | `NOT NULL`; owning tenant is the only tenant authority for the key. |
| `organization_id` | `NOT NULL DEFAULT 0`; `0` is tenant-level, non-zero is organization-level. For `ok-` keys `organization_id > 0` is mandatory. |
| `user_id` | `NOT NULL`; owner/actor subject. For `ok-` keys it MUST be the positive authenticated organization member id (`0` is only for platform/service keys, never for `ok-`). |
| `account_group_id` | `NOT NULL`; default account group bound to the key. |
| `key_prefix` | `NOT NULL`; non-secret display/discriminator prefix. `ok-` keys MUST store `ok-<upstream_id>-`. |
| `key_display_masked` | `NOT NULL`; masked display value. |
| `key_hash` | `NOT NULL`; indexed lookup hash (HMAC-SHA-256 or another approved fast hash for high-entropy keys). |
| `hash_alg` / `secret_version` | hash algorithm and rotation version. |
| `key_secret_mode`, `key_secret_plaintext`, `key_secret_ciphertext`, `key_secret_key_id` | reversible secret storage for keys that must be disclosed to an authorized client; ciphertext mode is the production default and binds AEAD associated data to `(tenant_id, organization_id, api_key_id)`. |
| `status`, `expire_at`, `revoked_at`, `deleted_at` | lifecycle gates; disabled/expired/revoked/deleted keys fail closed. |
| `metadata` | non-authoritative annotations only; never the only storage of organization or upstream scope. |

Rules:

- `organization_id` MUST be a persisted column, never derived from an access
  token, request query, account-group join, or environment default.
- Account-group bindings (`iam_gateway_api_key_account_group` or equivalent) MUST
  be stored with the same `tenant_id` and `organization_id` as the key. A
  cross-organization binding is invalid.
- The secret body MUST be high entropy; logs, metrics, traces, audit summaries,
  and error messages MUST contain only `key_prefix` / `key_display_masked` or the
  internal key id.
- Issuance of an `ok-` key for `(tenant_id, organization_id, user_id, upstream_id)`
  MUST be idempotent per active member route and MUST return that member's
  existing active key when one exists; it MUST NOT mint duplicate active keys for
  the same member route, and it MUST NOT reuse another member's key.

## 3. Resolution and Classification

1. Read the presented credential only from the declared header or bearer slot for
   the route (`X-API-Key`, `Authorization: Bearer`, or the declared open-api
   credential slot).
2. Classify `Authorization: Bearer` using the shared classifier:
   - prefixes `sk-`, `sp-`, `ok-` → API key channel;
   - any other value → IAM auth-token channel.
3. Resolve the API key through one indexed lookup on `key_hash` (or a unique
   embedded `lookup_id`). The matched row is authoritative for `tenant_id`,
   `organization_id`, `user_id`, account-group bindings, policies, expiry, and
   revocation.
4. Reject the request when the key record or its default account group is in a
   different tenant or organization scope, when the key is revoked/expired/
   disabled, or when the owning tenant is not active.
5. For an `ok-` key, validate that the stored `key_prefix` is a well-formed
   `ok-<upstream_id>-` prefix and that `organization_id > 0` and `user_id > 0`.
   A malformed prefix, tenant-level `ok-` key, or memberless `ok-` key MUST fail
   authentication.

## 4. Organization Routing and Resource Allocation

An `ok-` key is always an organization credential and MUST obey the following
rules in addition to the organization isolation rules of `API_SPEC.md` §10.4:

- Only `ok-` keys are organization-owned account-routing credentials. An
  organization-owned account group/account (positive `organization_id`) is
  reserved for `ok-` organization API keys; `sk-`/`sp-` keys and seat-based
  auth-token organization logins use the tenant-level (`organization_id = 0`)
  routing pool. A non-`ok-` key record claiming a positive organization scope
  fails scope validation closed. `ok-` keys remain bound to their organization
  and supplier as defined in section 4 and never widen to the tenant-global pool.
- An account routed by an `ok-` key is an organization-owned external account
  (`organization_id > 0`, effective `billing_enabled = false`). Its calls must not
  create a Token Bank hold or debit, customer charge, or charge line, but the
  usage fact and request trace MUST still be recorded completely under the
  organization: verified organization ids/name snapshot, membership
  subscription/seat assignment/seat number/status, organization member id,
  API key id/name snapshot, organization account group and upstream account
  snapshot, with `debit_points = 0` and `customer_charge_amount = 0`.
- `organization_id` on the resolved key context is the sole organization scope.
  Every account-group lookup, account candidate filter, resource/entitlement
  check, quota/policy rate-limit key, idempotency key, cache key, usage/audit
  record, and model-provider read uses that `organization_id`.
- With `upstream_id > 0`, the gateway MUST restrict account/route candidates to
  upstream accounts whose `supplier_id = upstream_id` and whose tenant/organization
  matches the key record. No other supplier is eligible even if it is in the same
  account group. When no eligible route exists the request fails closed; it MUST
  NOT fall back to another supplier.
- With `upstream_id = 0`, the key has no supplier binding: candidates are the
  accounts of the organization's default account group/pool. It MUST NOT widen
  to another organization, a tenant-global pool, or a supplier outside the
  resolved organization.
- A tenant-level login or tenant-level credential (`organization_id = 0`) MUST
  NOT use, impersonate, list, or receive an `ok-` key. Operations that require an
  organization return `40304` for tenant-level callers.
- A caller-supplied organization id, organization header, or supplier id is never
  an authorization selector for an `ok-` key. A resource belonging to another
  organization or supplier fails with `40304` (scope) or `40404` (not found)
  without disclosing the foreign resource.
- Billing and Token Bank deduction follow `BILLING_ACCOUNT_SPEC.md`. An `ok-`
  key resolves the organization billing subject through its issuing member:
  active organization membership and an active commercial membership team seat
  are required, positive unreserved organization Token Bank Credits are required
  unless the account billing policy is explicit BYOK, and every charged debit is
  written to the organization Token Bank wallet (including its team seat-credit
  lots). It MUST NOT fall back to the member's personal wallet, a tenant-global
  wallet, or the batch/platform bucket. Only `ok-` keys route through the
  organization's own configured accounts; a seat-based auth-token organization
  login routes through the verified tenant's unified (`organization_id = 0`)
  pool under `API_SPEC.md` §10.4.2.3.

## 5. Issuance and Disclosure

- Only an authenticated organization member path may obtain that member's
  organization `ok-` keys, normally as part of the member's server-signed
  model-provider document served over the app-api. A `TENANT` login MUST receive
  `40304` and MUST NOT receive keys or provider documents. The provider document
  and its `ETag` validator are member-specific; another member MUST NOT receive a
  `304 Not Modified` for a different member's document.
- The model-provider document MUST scope every provider key to its provider:
  - per-upstream provider: `ok-<supplier_id>-<secret>`;
  - organization-pool provider: provider id is the organization id,
    `upstream_id = 0`, routed through the default account group.
- An `ok-` key MUST NOT authorize another organization's provider route, another
  upstream's route, or an unrelated account group even when both belong to the
  same tenant.
- Explicit reveal of a stored key follows `IAM_SPEC.md` §5: owner-scoped,
  rate-limited, audited, and never part of list/detail/update schemas. The
  server-issued organization provider document is a scoped delivery path, not a
  general reveal endpoint: it returns only the keys for the caller's own
  organization providers and never discloses unrelated keys, upstream account
  credentials, or secrets.
- Clients MUST store received `ok-` keys only in the local credential store
  scoped to the current login identity (organization, user, session), MUST
  withdraw them on sign-out or organization/user/session switch, and MUST NOT
  log them. A client MUST NOT reuse one member's `ok-` key for another member.
- Billing/account outcomes for an `ok-` key follow the same rules as any other
  organization-bound member credential: `BILLING_ACCOUNT_SPEC.md` is the single
  authority for when a charge and Token Bank deduction happen versus when they
  are waived.

## 6. Redaction

Every error redactor and log sanitizer MUST treat `sk-`, `sp-`, and `ok-` tokens
as credentials and replace the token body with the platform redaction sentinel.
Redaction MUST be case-insensitive for the prefix and MUST NOT leave fragments
of the secret in error messages, traces, audit records, or client responses.

## 7. Verification Checklist

- [ ] Bearer classifier treats `sk-`, `sp-`, and `ok-` as API keys and other
      bearer values as IAM auth tokens.
- [ ] Key table persists `tenant_id`, `organization_id`, `user_id`, and the
      non-secret prefix; `ok-` records require `organization_id > 0` and
      `user_id > 0`.
- [ ] `ok-<upstream_id>-<secret>` includes the upstream id and matches the
      stored record's route binding.
- [ ] Each organization member receives a separate idempotent `ok-` key per
      bound provider; provider document validators are member-isolated.
- [ ] `ok-` billing resolves the organization subject, requires membership/seat
      and Credits/BYOK per `BILLING_ACCOUNT_SPEC.md`, and debits the organization
      Token Bank wallet only.
- [ ] Only `ok-` keys use organization-owned account groups/accounts;
      seat-based auth-token organization logins and non-`ok-` tenant keys use
      the tenant-level (`organization_id = 0`) routing pool while keeping their
      verified billing, seat-credit, usage, and request-log attribution.
- [ ] Upstream-bound `ok-` keys filter routing/resource candidates to the same
      tenant, organization, and supplier; unbound `ok-0-` keys use only the
      organization default pool.
- [ ] Cross-organization, cross-supplier, tenant-login, revoked/expired, and
      malformed `ok-` requests fail closed without leaking foreign resources.
- [ ] Redaction covers all three key prefixes in error and log paths.
- [ ] Model-provider documents return one scoped key per provider only to
      `ORGANIZATION` callers and clients isolate it by full login identity.
