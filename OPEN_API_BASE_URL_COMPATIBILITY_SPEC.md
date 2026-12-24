# Open API Base URL And Vendor Path Compatibility Standard

- Version: 1.0
- Scope: every vendor-compatibility open-api operation whose upstream protocol publishes an official base URL, the route manifest that registers it, and the gateway surface that dispatches it
- Related: `API_SPEC.md` (section 4.5.2 vendor compatibility exemption), `API_ASSEMBLY_SPEC.md` (module route manifest ownership), `APPLICATION_GATEWAY_SPEC.md` (dependency surface routing), `WEB_FRAMEWORK_SPEC.md` (route manifest authorization), `SDK_SPEC.md` (generated SDK base URLs), `TEST_SPEC.md`

## 0. Authority And Intent

This file is the single authority for **base-URL replacement compatibility**
of vendor-compatibility open-api surfaces.

A vendor SDK or CLI is normally configured with a **base URL** such as
`https://api.anthropic.com` or `https://api.deepseek.com/anthropic`. A caller
may replace only the host and keep the path the vendor SDK appends, or it may
keep a previously published SDKWork `<vendor>/...` namespaced path. Both are
supported integration contracts and MUST keep working:

1. **Official root path** — the path appended to the vendor's bare official
   base URL, for example `/v1/messages`, `/v1/chat/completions`, or
   `/v1beta/models/{model}:generateContent`.
2. **Vendor base-path compatibility path** — the vendor publishes its base
   URL *with a path prefix*, for example DeepSeek's Anthropic-compatible
   `https://api.deepseek.com/anthropic` yields `/anthropic/v1/messages`;
   Zhipu's `/api/paas/v4/...`, xAI's `/v1/...`, Kling's `/kling/v1/...`.
   The existing SDKWork-deployed path (`/<vendor>/...`) is also part of this
   contract and MUST NOT be removed.

The same operation therefore has **one identity and several accepted paths**.
A host replacement MUST be enough to use an official vendor SDK against a
SDKWork deployment, and every path previously published by the SDKWork route
manifest MUST stay callable.

## 1. Definitions

| Term | Meaning |
| --- | --- |
| Operation identity | method + `operationId`, wire protocol id, auth profile, handler behavior, billing/pricing behavior |
| Official root path | the path on the vendor's bare-host base URL; the operation's primary OpenAPI path |
| Legacy contract path | a previously published `/<vendor>/...` (or vendor base-path) compatibility path that must remain callable |
| Effective route set | every path the operation accepts at runtime, regardless of which one is used by a given SDK |
| Route manifest | the per-surface manifest (`HttpRoute` table, route manifest JSON, or generated Rust manifest) that the web framework uses for auth and dispatch decisions |

## 2. Normative Rules

### 2.1 Declaration

- A vendor-compatibility open-api operation whose upstream base URL can be
  host-replaced MUST publish its official root path as its OpenAPI path
  (`paths.<official-root>`).
- When the operator previously published a different namespaced path, or the
  vendor publishes a base URL carrying a path prefix (for example
  `https://api.deepseek.com/anthropic`), the operation MUST declare the extra
  path as `x-sdkwork-legacy-contract-path`.
- A promoted operation MUST declare `x-sdkwork-official-path` equal to its
  OpenAPI path. For every operation that declares either extension,
  `x-sdkwork-official-path`, `x-sdkwork-legacy-contract-path`, and the
  published official path MUST agree.
- An operation already published at its official root path (for example
  `/v1/chat/completions`) needs no alias metadata.
- When two vendors share one official method+path (for example `/v1/files`
  for OpenAI and Anthropic, `/v1/videos/generations`,
  `/v1/tasks/{task_id}`, `/v1/image_generation`, `/api/v3/...`) the
  operation MUST keep its namespaced path as the OpenAPI path and declare
  both `x-sdkwork-vendor-namespace` and
  `x-sdkwork-official-path-candidate`. The runtime MUST resolve the
  candidate through the repository's documented model/header/sticky alias
  mapping (for example the `anthropic-version` header for `/v1/files`).
- Every operation that declares `x-sdkwork-vendor-namespace` MUST declare
  either `x-sdkwork-official-path` (promoted official root) or
  `x-sdkwork-official-path-candidate` (shared official root).
- `x-sdkwork-wire-protocol: external` and `x-sdkwork-external-protocol-id`
  remain required per `API_SPEC.md` section 4.5.2. Both paths share the same
  protocol id and the same request/response wire contract.
- Renaming a published path MUST be additive: the old path remains declared
  as `x-sdkwork-legacy-contract-path` until a migration plan formally retires
  it. Deleting the annotation while the runtime path still has consumers is a
  compatibility break and MUST fail the gate in section 4.

### 2.2 Effective Routes Must Exist In The Runtime Route Manifest

An OpenAPI annotation is documentation, not a route. For every operation with
a legacy contract path:

- Both the official root path and every declared legacy contract path MUST
  exist as executable routes in the owning surface's route manifest.
- The two route entries MUST carry the same method, `operationId`, auth mode,
  `x-sdkwork-wire-protocol`, `x-sdkwork-external-protocol-id`, request-log
  retention, and permission metadata as the canonical operation. They MUST NOT
  create a second operation identity or a second handler.
- Both paths MUST be accepted by the gateway dependency-surface declaration
  (the module `component.spec.json` `apiSurfaces` prefix set or the gateway
  dependency surface prefix set) before the host removes a prefix.
- Route-manifest generators MUST emit legacy contract path routes whenever
  the authority OpenAPI declares `x-sdkwork-legacy-contract-path`. A
  regeneration that silently drops these routes is a release blocker.
- No two routes may claim the same `METHOD path` pair. A legacy path whose
  canonical route already exists MUST NOT be emitted twice.

For a shared official-root operation (section 2.1 candidate form), the
candidate path is a runtime alias resolved before dispatch, not a separate
manifest entry: its canonical namespaced path MUST stay in the manifest and a
repository-owned regression test MUST prove that every published operation
classifies through both its namespaced and its official-root form.

### 2.3 Host Replacement And Base URL Shape

- Vendor SDK base URLs are host-replaced, not path-replaced. A vendor SDK
  configured with `https://api.anthropic.com` and one configured with
  `https://<sdkwork-host>` MUST produce the same request path
  (`/v1/messages`).
- A vendor whose documented base URL includes a path prefix (for example
  `https://api.deepseek.com/anthropic`) is supported both with that base URL
  (`/anthropic/v1/messages`) and with the bare-host official root
  (`/v1/messages`).
- Documentation, generated SDK base-URL defaults, and examples MUST preserve
  this distinction: official-root users change only the host; namespaced
  users keep the `/<vendor>` segment. Neither client form may require a
  gateway rewrite or a custom client adapter.
- Changing the deployment base domain or gateway host MUST NOT remove or
  rename any effective route. Only the host portion of an official base URL
  changes.

### 2.4 Error And Protocol Parity

- A gateway-generated error on either effective path MUST use the operation's
  vendor wire error shape (for example Anthropic
  `{"type":"error","error":{"type":"not_found_error","message":"..."}}`), not
  an SDKWork `ProblemDetail` envelope.
- A provider error MUST be passed through or normalized identically for both
  effective paths. Status and error type/classification MUST be the same for
  the same provider failure.
- A 404 MUST mean the resource is genuinely unknown. It MUST NOT be the
  generic answer for an operation that is declared in the OpenAPI authority
  but missing from the runtime route manifest.

### 2.5 Generated Artifacts

- `x-sdkwork-official-path` and `x-sdkwork-legacy-contract-path` MUST survive
  the OpenAPI authority -> route manifest JSON -> generated route manifest ->
  gateway route-table pipeline. Every derived artifact MUST list both
  effective paths or be derived from one that does.
- Route-manifest JSON generation and Rust manifest generation MUST both fail
  closed (non-zero exit, named path) when a declared legacy path is missing
  from the generated route set.
- SDK generation MUST NOT invent a new path for either form. SDK base URL
  assembly follows the vendor's documented base URL shape for official-root
  clients; the deprecated/legacy client form points at the same operation.

### 2.6 Retiring A Legacy Contract Path

A legacy contract path is retired only by an explicit migration plan under
`MIGRATION_SPEC.md` that names the path, the affected SDKWork SDK/CLI and
vendor SDK versions, the compatibility window, and the owner. Until that
plan is approved, removing the path or its manifest route is forbidden.

## 3. Reference Shapes

| Caller configuration | Request path | Operation |
| --- | --- | --- |
| Anthropic SDK, `base_url=https://api.anthropic.com` | `/v1/messages` | Anthropic Messages create |
| Anthropic SDK, `base_url=https://<sdkwork-host>` | `/v1/messages` | Anthropic Messages create |
| DeepSeek Anthropic SDK, `base_url=https://api.deepseek.com/anthropic` | `/anthropic/v1/messages` | Anthropic Messages create |
| DeepSeek Anthropic SDK, `base_url=https://<sdkwork-host>/anthropic` | `/anthropic/v1/messages` | Anthropic Messages create |
| OpenAI SDK, `base_url=https://api.openai.com/v1` | `/v1/chat/completions` | OpenAI chat create |
| OpenAI SDK, `base_url=https://<sdkwork-host>/v1` | `/v1/chat/completions` | OpenAI chat create |
| Zhipu SDK, `base_url=https://open.bigmodel.cn/api/paas/v4` | `/api/paas/v4/chat/completions` (and its `/zhipu/...` legacy path) | Zhipu chat create |

Every row is a required path for the same operation; none replaces another.

## 4. Executable Gate

The standard is enforced by:

```bash
node tools/check-openapi-base-url-compatibility.mjs --workspace <sdkwork-workspace-root>
```

The gate is read-only and fails closed with the repository, OpenAPI file,
operation, and offending path when any of these is violated:

- an operation declares `x-sdkwork-legacy-contract-path` without
  `x-sdkwork-official-path`, or the official path differs from the declared
  OpenAPI path;
- a legacy path is not registered in the route manifest JSON of the owning
  open-api surface, or a legacy route's method/operationId/auth/wire protocol
  differs from the canonical route;
- an operation declares `x-sdkwork-vendor-namespace` without either
  `x-sdkwork-official-path` or `x-sdkwork-official-path-candidate`, or
  declares an official-path candidate without the namespace or without its
  canonical namespaced manifest route;
- a legacy path collides with another canonical or legacy path;
- the route manifest JSON says the legacy path is registered but the generated
  Rust route manifest for the same surface has no matching entry (or the
  reverse);
- the service declares an open-api surface prefix set that covers the
  canonical path but no prefix of a declared legacy path (gateway surface
  would reject it before dispatch).

Reviewers additionally reject a new vendor operation that publishes an
official root path without the vendor base-path compatibility path its
documented upstream base URL requires (for example a base URL with a path
prefix). Add both paths and their annotations before the first release.

Run the gate for every open-api surface touched by a contract change, and for
the whole workspace during release preflight. The owning repository MUST keep
its generated route manifest (JSON and Rust) committed alongside the OpenAPI
authority so the gate can compare them.

## 5. Change Control

- Contract changes to vendor-compatible paths follow `API_SPEC.md` section
  4.5.2 and this file.
- New vendor integrations MUST add both effective paths and their metadata
  before the first release; an official-root-only entry is incomplete.
- Spec, generator, and gate changes are reviewed together. A generator that
  drops legacy paths without a migration plan is a release blocker, not a
  cleanup task.
