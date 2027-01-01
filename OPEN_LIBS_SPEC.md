# SDKWork Open Libraries Standard

- Version: 1.1
- Scope: the `sdkwork-open-libs` repository and every consumer that integrates a third-party open platform (OAuth/OIDC login, mini program, payment, cloud, messaging, storage, open API, webhook, media)
- Related: `SOUL.md`, `AGENTS_SPEC.md`, `INTEGRATION_SPEC.md`, `IAM_OAUTH_SPEC.md`, `IAM_LOGIN_INTEGRATION_SPEC.md`, `IAM_SPEC.md`, `PAYMENT_SCOPE_SPEC.md`, `FOUNDATION_LIBRARY_SPEC.md`, `SECURITY_SPEC.md`, `DEPENDENCY_MANAGEMENT_SPEC.md`, `NAMING_SPEC.md`, `RUST_CODE_SPEC.md`, `CONFIG_SPEC.md`, `OBSERVABILITY_SPEC.md`, `TEST_SPEC.md`, `QUALITY_GATE_SPEC.md`, `MIGRATION_SPEC.md`, `GOVERNANCE_SPEC.md`, `MODULE_SPEC.md`, `DOCUMENTATION_SPEC.md`
- Changelog v1.1: adds terms and ownership boundaries, capability-family minimums, provider registry/coverage contract, consumer dependency and configuration rules, exception record and marker contract, progressive-loading AGENTS managed block, agent execution playbook, observability/documentation rules, and expanded verification and acceptance checklists.

This standard defines how SDKWork integrates third-party open platforms. `sdkwork-open-libs` is the single SDKWork-authored home for open-platform protocol definitions and clients. Every SDKWork repository, service, IAM module, payment module, application, worker, plugin, and agent consumes those clients instead of implementing provider protocol behavior locally.

`MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` follow RFC 2119 / RFC 8174.

## 1. Terms And Ownership Boundaries

Terms:

| Term | Meaning |
| --- | --- |
| Third-party open platform | Any external provider whose API, protocol, or identity service an SDKWork module consumes: OAuth/OIDC identity providers, mini programs, official accounts, open-platform/ISV authorization, payment networks, cloud providers, messaging/SMS/email/push providers, object storage, webhooks, media services. |
| Provider | One concrete platform, keyed by a stable provider code (for example `wechat`, `wechat_mini_program`, `alipay`, `google`, `apple`, `stripe`). |
| Capability family | A provider-neutral behavior area: OAuth/OIDC login, payment, cloud, messaging, storage, webhook/callback, media. |
| Provider descriptor | The registry record of provider code, protocol family, endpoints, scopes, request/identity styles, and supported capabilities. |
| Registry | The single `sdkwork-open-libs`-owned source of built-in provider descriptors. For OAuth today this is `sdkwork_open::oauth::builtin_providers()` / `builtin_provider(code)`. |
| Consumer | Any repository or authored module outside `sdkwork-open-libs` that calls an open-platform capability: `sdkwork-iam`, payment/wallet modules, applications, workers, gateways, plugins, agents. |
| Facade | A composition crate (`sdkwork-open`, `sdkwork-wechat`) that re-exports platform crates and capability modules without business logic. |
| Capability adapter | A crate/module inside `sdkwork-open-libs` that implements one provider's wire protocol for a capability family. |
| Endpoint override | A tenant/environment-configured authorization/token/userinfo/endpoint value stored by a consumer; it replaces only that connection's endpoint and never becomes a new built-in default table. |

Boundaries:

- In scope: third-party provider protocol definitions, credentials, transport, signing/cryptography, token acquisition and exchange, request/response normalization, identity/userinfo parsing, webhook verification, provider error mapping, provider registry/coverage, and capability-level retry/mode handling.
- Out of scope for `sdkwork-open-libs`: SDKWork-owned app-api/backend-api/open-api contracts, appbase IAM policy, tenant/user persistence, application sessions, permissions, UI, generated SDK output, and deployment bundles. Consumers own those boundaries per `API_SPEC.md`, `IAM_SPEC.md`, `MODULE_SPEC.md`, and the applicable domain standards.
- Provider-specific domain policy is consumer-owned: which providers are enabled, tenant credentials, account-binding rules, claim-to-user mapping, scope requests, audit events, provider selection UI, and retry policy at the business-operation boundary.
- A consumer `MUST NOT` own provider endpoints, signing, cryptography, token exchange, webhook verification, userinfo parsing, or a second provider catalog. `sdkwork-open-libs` `MUST NOT` own consumer domain policy or persistence.

## 2. Single Gateway Rule

Rules:

- `sdkwork-open-libs` `MUST` completely define every third-party open platform capability the platform consumes: provider metadata, endpoints, authorization and token exchange, PKCE, signing, cryptography, webhook verification, payload models, token and credential providers, error normalization, retry and mode handling, and the provider coverage registry.
- Consumer repositories (`sdkwork-iam`, `sdkwork-payment`, `sdkwork-wallet`, applications, workers, gateways, plugins, agents) `MUST` integrate third-party open platforms through `sdkwork-open-libs` crates or an approved SDKWork facade that wraps those crates. They `MUST NOT` call a third-party provider endpoint directly, hard-code provider endpoints or wire-format branches, duplicate provider signing, cryptography, token exchange, webhook verification, or provider catalogs, or import a provider SDK outside `sdkwork-open-libs`.
- The rule covers every capability family, including OAuth/OIDC and social login, mini programs, official accounts, open-platform/ISV authorization, payments and payouts, cloud infrastructure (compute, object storage, CDN, database, queue, SMS, email, push, maps, AI gateways), messaging and content publishing, webhooks and callbacks, and media processing.
- A consumer module owns domain policy, persistence, session state, permission and account-binding policy, tenant configuration, and mapping of normalized provider results into its own domain models. Protocol and transport ownership stays in `sdkwork-open-libs`.
- When a needed capability is missing from `sdkwork-open-libs`, the change `MUST` add or extend the capability definition, provider descriptor, implementation, and tests in `sdkwork-open-libs` first, then adopt it in the consumer. A consumer-local HTTP client, endpoint table, signing helper, or provider SDK shim is not a valid substitute.
- An existing direct integration is a migration gap, not a precedent. No new direct integration may be introduced while migration is pending. A deviation requires a recorded governance exception per `GOVERNANCE_SPEC.md` and section 9 of this standard; the exception `MUST NOT` be a permanent parallel implementation.
- `sdkwork-open-libs` is a `foundation-dependency` repository, not an application. It `MUST NOT` depend on consumer applications, IAM, payment, routes, stores, databases, generated app SDKs, or deployment bundles.

## 3. Repository And Package Shape

Rules:

- The repository `MUST` follow `RUST_CODE_SPEC.md`, `NAMING_SPEC.md`, `SECURITY_SPEC.md`, `TEST_SPEC.md`, `FOUNDATION_LIBRARY_SPEC.md` for repository baseline, and the repository-local standards under `sdkwork-open-libs/specs/`.
- Repository contract `sdkwork-open-libs/specs/component.spec.json` `MUST` list `OPEN_LIBS_SPEC.md` in `canonicalSpecs` and the verification commands of this standard.
- Crate layout:
  - `sdkwork-open-core` owns provider-neutral transport, typed errors, token providers, query/multipart/PKCE helpers, OAuth protocol primitives, and provider-neutral descriptors.
  - Platform crates (`sdkwork-open-<platform>`, `sdkwork-wechat-*`) own one platform's wire protocol, signing, crypto, models, and typed APIs. A platform crate `MUST NOT` depend on another platform crate.
  - Capability crates (`sdkwork-open-payment`, `sdkwork-open-oauth` when present, and future cloud/messaging/storage capability crates) own provider-neutral models and traits; platform adapters may depend on them.
  - Facade crates (`sdkwork-open`, `sdkwork-wechat`) compose crates and `MUST NOT` contain business logic. A consumer that needs more than one platform `MUST` depend on a facade or capability crate rather than re-exporting platform logic itself.
  - The unified OAuth capability currently lives in `sdkwork-open::oauth` (`crates/sdkwork-open/src/oauth.rs`) and composes the dedicated platform crates plus the registry-driven generic path. A new capability family `MUST` follow the same pattern: provider-neutral contract + adapter crates + facade exposure.
- A new platform `MUST` use crate prefix `sdkwork-open-<platform>` (or the established `sdkwork-wechat-*` family). A new capability family `MUST` use `sdkwork-open-<capability>`.
- Provider metadata `MUST` live in one registry owned by `sdkwork-open-libs`: provider code, protocol family, authorization/token/userinfo/refresh/revoke/JWKS endpoints, default scopes, PKCE/refresh/id-token/userinfo capabilities, request encoding, client authentication methods, and account/identity claim mapping. Consumers `MUST` read built-in metadata from that registry. A tenant or environment override (operator-configured endpoint) `MAY` exist in consumer storage, but the built-in default `MUST NOT` be duplicated in the consumer.
- Provider capability gaps and coverage `MUST` be recorded in `sdkwork-open-libs/docs/api/` coverage matrices. Every consumer-adopted provider and capability `MUST` be traceable there.
- Tests `MUST` use the injected in-memory transport (`MockTransport` or an equivalent fake); tests `MUST NOT` perform network calls.
- No provider credential, token, or real endpoint response may be committed to the repository; fixtures use obvious canaries only.

## 4. Capability Contract Minimums

Rules:

- Every capability family `MUST` publish a provider-neutral contract before provider adapters: a trait or configuration-driven client, normalized result models, and the provider-neutral error model. Business callers use the neutral contract and `MUST NOT` branch on provider wire differences.
- The minimum contract for each family is:

| Family | Minimum provider-neutral contract |
| --- | --- |
| OAuth/OIDC login | Authorization URL construction; authorization-code exchange with PKCE and supported client authentication; token normalization; refresh/revoke where supported; identity/userinfo claims; OIDC `id_token` signature/issuer/audience/expiry verification; provider descriptor lookup; error mapping. Mini programs, official accounts, and open-platform/component modes also expose login/session, phone-number, token acquisition, and authorization state through the contract. |
| Payment | Create/pay, query, close/cancel, refund, notification verify/parse; integer minor-unit money; normalized payment status; idempotency and retry-safe request semantics; raw provider payload only as an opt-in field. |
| Cloud | Compute, object storage, CDN, database, queue, SMS, email, push, maps, or AI gateway operations as adopted; credential providers (access key, role, service account, delegated tenant); region/endpoint configuration; normalized errors and limits. |
| Messaging/content publishing | Send/create, status/query, template/media reference handling, callback verification, rate-limit/retry mapping; no provider payload leaks into shared DTOs. |
| Storage | Put/get/delete/head/list/presign or provider-equivalent operations; object metadata and checksum rules; credential and bucket/container configuration; normalized errors. |
| Webhooks/callbacks | Verify signature before parsing; replay/timestamp protection; typed normalized event; raw payload access only when explicitly declared. |
| Media | Upload/download/transcode/processing operations as adopted; job status; provider-neutral media reference and error/retry semantics. |

- OAuth behavior details:
  - Provider code, protocol family, endpoints, default scopes, and capabilities come from the registry; no consumer keeps its own endpoint/scope table.
  - Authorization-code exchange supports `client_secret_post`, `client_secret_basic`, public clients with PKCE, provider-specific request encodings, and provider-specific authentication (for example signed-gateway or client-secret JWT providers); those differences live in provider adapters.
  - Identity results are normalized (`subject`, `open_id`, `union_id`, `email`, `phone`, `phone_verified`, `name`, `avatar`, raw claims) and provider-specific quirk handling (JSONP, `uid` query, field extraction) stays in the adapter.
  - OIDC `id_token` verification `MUST` validate signature, issuer, audience, and expiry; an issuer without a published or configured key set `MUST` fail closed.
  - Mini programs, official accounts, and open-platform authorization (including service-provider/component modes) `MUST` expose login/session, phone-number, and token acquisition through the capability contract.
- Payment capability `MUST` follow `PAYMENT_SCOPE_SPEC.md` and the repository payment standard: integer minor-unit `Money`, provider-neutral `PaymentProvider` trait, normalized payment status, notification verification before trust, and provider adapters that preserve raw payloads only when needed.
- Cloud, messaging, storage, and webhook capabilities `MUST` define provider-neutral clients and normalized results with the same boundaries; a consumer `MUST NOT` use a generic HTTP escape to call a third-party open API without going through the owning capability client.
- Public APIs `MUST` accept injected credentials or token providers (direct, ISV/partner, service account, component, multi-tenant) so modes switch through configuration rather than business-code branching. Mode branching belongs only in authentication, signing, or token acquisition.
- Normalized errors `MUST` preserve provider code and message in bounded form and `MUST NOT` include secrets, tokens, private keys, or full sensitive payloads.
- Every provider endpoint or capability added to a client `MUST` have a mock-transport test; catalog-backed platforms `MUST` keep the official endpoint catalog in sync per the repository-local standard.

## 5. Provider Registry And Coverage

Rules:

- The registry `MUST` expose, for every built-in provider: stable `provider_code`, `protocol_family`, authorization/token/userinfo/JWKS endpoints (when applicable), default scopes/capabilities, client-id parameter, request encoding/style, and identity/userinfo style. For OAuth the registry is `sdkwork_open::oauth::{builtin_providers,builtin_provider,builtin_authorization_endpoint,builtin_token_endpoint,builtin_userinfo_endpoint,builtin_default_scopes}`.
- The registry `MUST` be the runtime source of built-in endpoints and scopes. A consumer catalog, seed, or operator UI `MUST` read from it; consumer-owned display metadata (display names, region grouping, sort order, enablement) `MUST` be clearly separated from provider protocol metadata.
- Every provider a consumer enables `MUST` have a registry descriptor and a supported capability entry before the consumer offers it to users. A provider that is advertised but has no implemented capability `MUST NOT` be selectable.
- A new provider or capability `MUST` update in one change: descriptor/registry, adapter implementation, mock-transport tests, coverage docs (`docs/api/OPEN_PLATFORM_COVERAGE.md` and platform matrix), and any consumer catalog mapping. The change `MUST NOT` leave a dead descriptor or an untested endpoint.
- Custom/operator-defined providers `MAY` be configured through the registry contract's configurable client; they still execute through `sdkwork-open-libs` and `MUST` use the same error/security/retry contract.
- Coverage matrices `MUST` state typed coverage and known gaps for each provider/capability; an untested or unsupported capability `MUST NOT` be described as supported.
- Provider additions `MUST` keep the `check-open-libs-standard.mjs` host list synchronized with the registry (the checker mirrors the registry's provider hosts).

## 6. Consumer Integration Rules

Rules:

- Consumers `MUST` depend on the narrowest crate that owns the capability, or an approved facade when multiple platforms are composed. Business APIs `MUST` accept provider-neutral clients and `MUST NOT` expose provider DTOs unless the API is explicitly provider-facing.
- Consumers `MUST NOT`:
  - define provider endpoint URLs or path tables;
  - implement provider signing, encryption, signature verification, JWT client secrets, PKCE generation, or token exchange themselves;
  - implement provider-specific HTTP request/response normalization, JSONP handling, or provider userinfo parsing;
  - add direct dependencies on provider SDKs (for example WeChat/Alipay/Google/Apple SDK crates) or on raw provider transports for a capability already owned by `sdkwork-open-libs`;
  - copy provider metadata into seed data, catalogs, or configuration as the runtime source of truth when the registry owns it.
- Consumers `MAY` keep provider-specific domain policy: which providers are enabled, tenant credentials, account-binding rules, claim-to-user mapping, scope requests, audit events, and provider selection UI. Such policy `MUST NOT` re-implement transport or cryptographic behavior.
- Consumer tests `MUST` inject a fake transport or call the `sdkwork-open-libs` mock transport. Consumer regression tests `MUST` cover success, provider error, state/PKCE failure, invalid endpoint configuration, and token/identity normalization through the open-libs client.
- A consumer module's `specs/component.spec.json` `MUST` list `OPEN_LIBS_SPEC.md` in `canonicalSpecs` when it integrates a third-party open platform, and its local standard `MUST` name the `sdkwork-open-libs` capability/crate it consumes.
- A consumer `MUST NOT` vendor, fork, or copy `sdkwork-open-libs` source or generated provider catalogs. `sdkwork-open-libs` and consumers share only the public crate API or approved facade.
- After a consumer migrates a capability, the duplicate local implementation `MUST` be removed in the same change or recorded as an enumerated follow-up gap with an owner and expiry. Keeping a working duplicate behind a feature flag is not completion.
- Migration of an existing direct integration `MUST` follow `MIGRATION_SPEC.md`: behavior parity tests, staged switch where a live rollout requires it, and removal of the local protocol code.

## 7. Dependency, Configuration, And Switching

Rules:

- A Rust consumer `MUST` add the open-libs capability as a Cargo workspace/path dependency (for example `sdkwork-open = { package = "sdkwork-open", path = "../sdkwork-open-libs/crates/sdkwork-open" }`), use the exported facade/capability API, and commit the resulting `Cargo.lock` change. It `MUST NOT` copy crate source or reach into private modules.
- Consumers `MUST` pin a compatible open-libs revision (workspace path or release tag) and update deliberately with the locked version and tests; a floating unversioned dependency across repositories is not allowed in release profiles (`DEPENDENCY_MANAGEMENT_SPEC.md`).
- Transport, clocks, randomness, token caches, and retry policy `MUST` be injectable or configurable for tests; production defaults are owned by open-libs and documented. Tests `MUST NOT` use the network default when a fake transport is available.
- Tenant/environment endpoint overrides `MUST` be validated by the consumer before use: HTTPS (or an explicitly allowed test loopback), allowed host policy, valid URL shape, and configuration source. Invalid or missing endpoints fail closed; they `MUST NOT` silently fall back to a different provider or environment.
- Provider mode (direct/ISV/partner/service account/component/multi-tenant) `MUST` switch through credentials and token providers, not through duplicated business APIs. The consumer `MUST` pass the mode-specific credential/token provider to the open-libs client.
- Configuration keys and environment variables `MUST` follow `CONFIG_SPEC.md`/`ENVIRONMENT_SPEC.md`; secrets `MUST` come from the secret store, never from public runtime config or checked-in files. Provider switching `MUST` be possible by configuration and provider code without forking the consumer.
- A consumer `MUST NOT` expose an open-libs credential or transport configuration through a public browser bundle or generated public SDK.

## 8. Security, Observability, And Data Handling

Rules:

- Credentials, tokens, private keys, API keys, client secrets, and PKCE verifiers `MUST` never appear in logs, errors, `Debug` output, URLs, snapshots, or telemetry. Secret inputs stay secret-tagged or write-only in consumer storage.
- Signature and webhook verification `MUST` run before trusting a payload; replay protection and timestamp tolerance follow the provider adapter and `INTEGRATION_SPEC.md` §4.
- OAuth flows `MUST` use PKCE S256 where the platform supports it, persist and validate `state`, and bind the authorization code to client, redirect URI, and verifier. Tokens are single-use where the provider declares them so.
- Tenant-configured endpoint overrides `MUST` be validated by the consumer (scheme, allowed host policy, and configuration source) before being passed to an open-libs client; a missing or invalid endpoint `MUST` fail closed rather than silently using a different provider endpoint.
- Token caches in `sdkwork-open-libs` `MUST` be bounded, coalesce refreshes, and invalidate on provider rejection; a token provider `MUST NOT` log secret material.
- Real secrets, tokens, PII, or customer data `MUST NOT` appear in fixtures, tests, examples, or docs; canary values only.
- Security findings in a provider integration `MUST` be fixed in `sdkwork-open-libs` and consumed by every consumer, not patched per consumer.
- Provider operation logs/metrics/audit `MUST` follow `LOG_SPEC.md`, `OBSERVABILITY_SPEC.md`, and `INTEGRATION_SPEC.md` §6: include provider, capability, operation, status, latency, and traceId; never include tokens, secrets, raw signed payloads, or sensitive customer content; audit credential create/rotate/revoke and scope changes.
- Provider responses and webhook payloads are untrusted input: bound size, validate shape, do not execute or interpolate content, and do not reflect raw provider errors to end users beyond a safe mapped problem detail.

## 9. Exception And Migration Gap Contract

Rules:

- A migration gap or standards exception `MUST` be recorded in the consumer repository at `specs/open-libs-exceptions.json` with this shape:

```json
{
  "schemaVersion": 1,
  "standard": "OPEN_LIBS_SPEC.md",
  "repository": "<repo-name>",
  "exceptions": [
    {
      "path": "crates/<crate>/src/<file>.rs",
      "capability": "messaging.email",
      "providers": ["sendgrid"],
      "reason": "Why the gap exists and what blocks migration",
      "owner": "owning team or maintainer role",
      "expires": "YYYY-MM-DD",
      "replacement": "The open-libs capability that will replace it"
    }
  ]
}
```

- Every exception entry `MUST` name one exact repository-relative POSIX file path (no wildcard, directory, or glob), the capability, provider(s), reason, owner, expiry date, and replacement plan. The expiry `MUST` be in the future; an expired entry is a failure, not a silent allowance.
- The file that carries an exception `MUST` mark it with `open-libs-exception:` in a comment: on line 1–5 for a file-level exception, or on the offending line for a line-level exception. The marker is valid only when the same path has a matching, unexpired record entry. An unrecorded or expired marker is a `check-open-libs-standard.mjs` failure.
- The exception record is a migration ledger, not a design choice: it `MUST` not authorize new provider protocol code, a parallel production implementation, vendored provider code, or a permanent fork. The owner `MUST` replace the gap with the open-libs capability and remove the marker/entry in the same change when migration completes.
- A deviation that is not a migration gap `MUST` follow `GOVERNANCE_SPEC.md` and record the approval, scope, and review date in the governance record in addition to the exception entry.
- The checker `tools/check-open-libs-standard.mjs` validates both the grep findings and the exception ledger: missing/invalid records, expired entries, unrecorded markers, and dangling record paths are failures.

## 10. Progressive Agent Loading And AGENTS Managed Block

Rules:

- Every repository and application root `AGENTS.md` `MUST` carry the tool-owned `SDKWORK-OPEN-LIBS-STANDARD` managed block defined here; it is a progressive-loading router, not a copy of this standard's normative body. The block `MUST` be written only by `tools/sync-agent-open-libs-standard.mjs` between paired `<!-- SDKWORK-OPEN-LIBS-STANDARD: v1 -->` markers and `MUST NOT` be hand-edited.
- The block names this standard, the capability scope, the single-gateway rule, and the verification command. It `MUST NOT` list provider endpoints, provider-specific protocol instructions, or long rule bodies.
- Required propagation and verification:

```bash
node <sdkwork-specs>/tools/sync-agent-open-libs-standard.mjs --workspace <workspace-root> --recursive --apply
node <sdkwork-specs>/tools/sync-agent-open-libs-standard.mjs --workspace <workspace-root> --recursive --check
node <sdkwork-specs>/tools/sync-agent-open-libs-standard.mjs --root <repo-root> --apply
node <sdkwork-specs>/tools/sync-agent-open-libs-standard.mjs --root <repo-root> --check
```

- Agents load progressively: nearest `AGENTS.md` and its managed block → `sdkwork-specs/README.md` task row → `OPEN_LIBS_SPEC.md` only when the task touches a third-party offering → only the specific open-libs capability/platform docs and the touched language spec → implementation files. Do not load the entire open-libs workspace or unrelated capability specs for an unrelated task.
- The `AGENTS.md` `Required Specs By Task Type` table or the managed block `MUST` include the third-party integration task route; agents `MUST NOT` treat the managed block as an invitation to load every global spec.

## 11. Agent Execution Playbook

Before editing:

1. Resolve the nearest `AGENTS.md` and its `SDKWORK-OPEN-LIBS-STANDARD` block; read `OPEN_LIBS_SPEC.md` and only the task-selected specs (`INTEGRATION_SPEC.md`, `IAM_OAUTH_SPEC.md` for user login, `PAYMENT_SCOPE_SPEC.md` for payments, `SECURITY_SPEC.md`, the touched language spec, `TEST_SPEC.md`).
2. Classify the task: add a provider/capability in `sdkwork-open-libs`; consume an existing capability; migrate a consumer; switch a provider/mode; or only change domain policy/UI. Do not edit consumer protocol code for a library task.
3. Inspect the existing open-libs registry/client and coverage docs; reuse the narrowest capability and existing adapter before adding a new one. If the capability is missing, stop the consumer change and implement it in open-libs first.
4. For a consumer migration, enumerate the local provider files/functions to remove; record an expiring exception only for the remaining enumerated gap. Tests first: parity for the migrated flow and failure paths.

Adding or changing a provider/capability in `sdkwork-open-libs`:

1. Add/update the provider descriptor in the registry (one source of truth) and any typed model/trait.
2. Implement the adapter using injected `HttpTransport`, typed errors, bounded/redacted output, and provider-specific crypto/signing only inside open-libs.
3. Add mock-transport tests for success, provider error, malformed response, secret redaction, and the relevant auth mode; update fixtures/coverage docs and `CHANGELOG.md`/component contract.
4. Add or update any consumer catalog mapping to read the new descriptor; do not copy endpoints.
5. Run the repository gates in section 12 and the repository's local standards validators.

Migrating or switching a consumer:

1. Replace provider exchange/signing/userinfo/crypto calls with the open-libs capability client; pass credentials/token providers and endpoint overrides. Keep only persistence, policy, state, and claim mapping.
2. Delete or turn duplicate local protocol modules into thin re-export shims; remove provider endpoint literals and provider SDK dependencies from the consumer.
3. Add/adjust parity tests and run `node <specs>/tools/check-open-libs-standard.mjs --root .`; resolve every finding or add a valid exception record.
4. Update the consumer local `specs/component.spec.json` (`canonicalSpecs` includes `OPEN_LIBS_SPEC.md`) and local standard; verify provider switching by configuration/provider code.
5. Verify the consumer's owned tests and the open-libs regression tests; report the committed dependency/lock change.

Stop and report instead of editing when: the standard path or capability is missing, a capability cannot be traced to open-libs, a provider has no registry descriptor/coverage entry, a secret would be exposed, or a migration would require a governance exception without an owner and expiry.

## 12. Verification

Rules:

- `sdkwork-open-libs` `MUST` pass `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, and the repository standards validators named in its local standard.
- Consumers `MUST` pass their own tests through injected transport and the open-libs guard:

```bash
node <sdkwork-specs>/tools/check-open-libs-standard.mjs --root <repo>
node <sdkwork-specs>/tools/check-open-libs-standard.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/sync-agent-open-libs-standard.mjs --root <repo> --check
node <sdkwork-specs>/tools/sync-agent-open-libs-standard.mjs --workspace <workspace-root> --recursive --check
```
- The guard exits `0` when clean, `1` for findings (direct provider endpoints, provider SDK dependencies, invalid/expired/unrecorded exceptions), and `2` for invalid usage/root. `--json` prints machine-readable repository findings; `--include-tests` opts into scanning test sources.
- A consumer claiming a migrated capability `MUST` show the open-libs dependency and the absence of the removed local provider exchange/signing/userinfo code in the changed repository.
- Provider or capability additions `MUST` include fixture-based contract tests in `sdkwork-open-libs` covering authorization URL, token exchange, error mapping, and identity/payment/webhook normalization as applicable.
- Verification evidence `MUST` be reported with the change (`TEST_SPEC.md`, `QUALITY_GATE_SPEC.md`). The guard is a necessary static gate, not a proof: it detects direct provider endpoints, provider SDK dependencies, and invalid exceptions, while reviewers `MUST` still inspect the diff for local signing/token/userinfo implementations and behavior parity. A passing validator without reading the changed implementation is not evidence of the single-gateway rule.

## 13. Change Management And Documentation

Rules:

- Provider or capability additions, behavior changes, and removals follow semver and the repository changelog; a consumer `MUST` pin a compatible open-libs revision (workspace path or release tag) and update deliberately.
- Built-in provider metadata, capabilities, and coverage `MUST` stay synchronized between the registry, adapters, tests, and coverage matrices in one change.
- A provider that a consumer enables `MUST` exist in the registry with a supported capability entry before that consumer offers it to users. An operator-defined custom provider `MAY` be configured through the registry contract's configurable client; it still executes through `sdkwork-open-libs`.
- Deprecating a provider or capability `MUST` record a replacement, migration note, and at least one minor release of compatibility before removal.
- `sdkwork-open-libs` README, platform matrix, coverage docs, CHANGELOG, and local component contract `MUST` be updated with capability/version changes; consumer component contracts and standards `MUST` be updated when adoption changes (`DOCUMENTATION_SPEC.md`).
- A standards exception `MUST` be recorded per `GOVERNANCE_SPEC.md` and section 9; it `MUST` name the exact consumer path and expire.

## 14. Acceptance Checklist

- [ ] Every third-party open platform capability consumed by the repository is implemented or delegated through `sdkwork-open-libs`.
- [ ] No production consumer source defines provider endpoints, signing/crypto, token exchange, webhook verification, or provider userinfo parsing.
- [ ] No consumer depends on a third-party provider SDK for a capability owned by `sdkwork-open-libs`.
- [ ] Provider metadata comes from the `sdkwork-open-libs` registry; consumer catalogs reference it instead of duplicating built-in endpoints/scopes.
- [ ] OAuth login paths use the shared registry and client for authorization URL, code exchange, PKCE, userinfo/identity normalization, and id_token verification.
- [ ] Payments, cloud, messaging, storage, webhooks, and media use provider-neutral capability contracts with integer money and normalized statuses.
- [ ] Consumer specs declare `OPEN_LIBS_SPEC.md` and the consumed capability; migration gaps are recorded, owned, and expiring in `specs/open-libs-exceptions.json`, with matching markers.
- [ ] `sdkwork-open-libs` and consumer tests run offline with mock transport and cover success, provider error, and normalization paths.
- [ ] `check-open-libs-standard.mjs` passes for the changed consumer repository, or every finding has a valid governance/exception record.
- [ ] Every repository/application root `AGENTS.md` carries the current `SDKWORK-OPEN-LIBS-STANDARD` managed block and passes the recursive sync check.
- [ ] Secrets, tokens, and private keys are absent from logs, errors, debug output, fixtures, and docs.
- [ ] Observability follows `LOG_SPEC.md`/`OBSERVABILITY_SPEC.md`/`INTEGRATION_SPEC.md` §6 without exposing provider payload secrets.
