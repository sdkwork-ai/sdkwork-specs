# SDKWork API Key Standard

- Version: 1.0
- Scope: API key families, wire format, storage record, scope resolution, organization routing, resource allocation, issuance, disclosure, redaction, and verification
- Related: `IAM_SPEC.md` §5.3, `API_SPEC.md` §10.4–§10.5, `SECURITY_SPEC.md`, `DATABASE_SPEC.md`, `WEB_FRAMEWORK_SPEC.md`, `FRONTEND_SPEC.md` §6

This standard is the single authority for SDKWork API key families. A protected
API operation resolves credentials through one of four credential classes:

| Class | Wire form | Purpose |
| --- | --- | --- |
| Standard API key | `sk-<secret>` | Console/workspace gateway key; scope comes from the key record. |
| Platform API key | `sp-<secret>` | Platform-owned gateway key issued by the same key authority; scope comes from the key record. |
| Enterprise organization key | `ok-<upstream_id>-<secret>` | Organization-scoped key bound to one gateway provider route; issued by the server, never typed by an end user. |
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
- An `ok-` record MUST have `organization_id > 0`. A tenant-level `ok-` record
  (`organization_id = 0`) is invalid and MUST be rejected at issuance and at
  authentication.
- The raw key MUST NOT be accepted from a caller-supplied field that bypasses the
  key record lookup. `organization_id` and `upstream_id` are read from the
  matched record, never inferred from the caller, a request field, or the secret
  body.

## 2. Storage Record

Every API key table — the IAM authority table, a gateway table, or a tenant-local
table — MUST carry the following logical fields:

| Column | Requirement |
| --- | --- |
| `tenant_id` | `NOT NULL`; owning tenant is the only tenant authority for the key. |
| `organization_id` | `NOT NULL DEFAULT 0`; `0` is tenant-level, non-zero is organization-level. For `ok-` keys `organization_id > 0` is mandatory. |
| `user_id` | `NOT NULL`; owner subject (`0` is permitted for server-issued organization keys that are not owned by a human user). |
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
- Issuance of an `ok-` key for `(tenant_id, organization_id, upstream_id)` MUST
  be idempotent per active route and MUST return the existing active key when one
  exists; it MUST NOT mint duplicate active keys for the same scope.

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
   `ok-<upstream_id>-` prefix and that `organization_id > 0`. A malformed prefix
   or tenant-level `ok-` key MUST fail authentication.

## 4. Organization Routing and Resource Allocation

An `ok-` key is always an organization credential and MUST obey the following
rules in addition to the organization isolation rules of `API_SPEC.md` §10.4:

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

## 5. Issuance and Disclosure

- Only an authenticated organization owner/administrator path may obtain the
  organization's `ok-` keys, normally as part of the organization's server-signed
  model-provider document served over the app-api. A `TENANT` login MUST receive
  `40304` and MUST NOT receive keys or provider documents.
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
  log them.

## 6. Redaction

Every error redactor and log sanitizer MUST treat `sk-`, `sp-`, and `ok-` tokens
as credentials and replace the token body with the platform redaction sentinel.
Redaction MUST be case-insensitive for the prefix and MUST NOT leave fragments
of the secret in error messages, traces, audit records, or client responses.

## 7. Verification Checklist

- [ ] Bearer classifier treats `sk-`, `sp-`, and `ok-` as API keys and other
      bearer values as IAM auth tokens.
- [ ] Key table persists `tenant_id`, `organization_id`, and the non-secret
      prefix; `ok-` records require `organization_id > 0`.
- [ ] `ok-<upstream_id>-<secret>` includes the upstream id and matches the
      stored record's route binding.
- [ ] Upstream-bound `ok-` keys filter routing/resource candidates to the same
      tenant, organization, and supplier; unbound `ok-0-` keys use only the
      organization default pool.
- [ ] Cross-organization, cross-supplier, tenant-login, revoked/expired, and
      malformed `ok-` requests fail closed without leaking foreign resources.
- [ ] Redaction covers all three key prefixes in error and log paths.
- [ ] Model-provider documents return one scoped key per provider only to
      `ORGANIZATION` callers and clients isolate it by full login identity.
