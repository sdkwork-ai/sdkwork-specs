# Application registration into Deploy + IAM

Registers every application root of the SDKWork workspace into the Deploy module
and IAM, wires each lifecycle as an IAM installation-environment row, and hands
the returned deploy-application anchor to the client-env materializers so every
profile's public application token carries it.

The **registration granularity is the surface**
(`APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §5): one endpoint surface is one deploy
application with its own anchor, its own IAM installation, and its own token
carrier. `--scope all` therefore registers each `apps/<surface>` manifest root as
its own deploy application and materializes only that surface's profile files, so
two surfaces of one repository never fight over one anchor. The default
`--scope repository` keeps the historical one-anchor-per-repository behavior.

```text
sdkwork-specs/tools/register-applications.mjs            CLI entrypoint
sdkwork-specs/tools/bootstrap-credentials.mjs            dual-token bootstrap entrypoint
sdkwork-specs/tools/app-registration/
  inventory.mjs                 workspace scan -> registration inventory
  contract.mjs                  identities, domains, deterministic keys, fail-closed settings
  http-fingerprint.mjs          X-Content-SHA256 body digest + Retry-After parsing
  deploy-client.mjs             Deploy app-api client (list / retrieve / create)
  iam-client.mjs                IAM bootstrap-body client + installation-environment client
  bootstrap-credentials.mjs     developer -> deploy app-api pair -> IAM management session
  env-anchor.mjs                anchor read/write for env configuration
  register.mjs                  sequence, retry, concurrency, verification, environment hand-off
  tests/                        node --test suites + loopback Deploy/IAM fakes
```

## Developer identity modes

- `--auth developer` (default) uses the built-in system developer account
  (`developer`, policy role `platform_developer`). It may register and terminate
  `TENANT` or `ORGANIZATION` applications; the shared profile matrix and OEM
  binding anchors are written as before.
- `--auth open-developer` uses the open-platform developer account
  (`open_developer`, policy role `open_platform_developer`). It may register only
  `USER` applications owned by its own `user_id`; `--ownership` defaults to `user`,
  `--owner-user-id` must equal the session user, and the shared OEM binding is
  never written. The IAM installation enable/bootstrap step still requires a
  system developer credential (`--developer-username`/`--developer-password` via
  `SDKWORK_IAM_DEVELOPER_PASSWORD` or `SDKWORK_IAM_BOOTSTRAP_DEVELOPER_*`).
- The legacy `--auth operator` and plain-user `--auth user` modes are retired and
  fail with an explicit migration error. Credential flags/environment variables
  use `SDKWORK_IAM_BOOTSTRAP_DEVELOPER_*`; the old operator-prefixed names are no
  longer accepted.

## Credential bootstrap

Neither credential the registrar needs is printed by `sdkwork-iam-db init/seed`.
`bootstrap-credentials.mjs` performs the two-step chain once and emits the
environment assignments:

```text
developer username + password
      │
      ├─ POST /backend/v3/api/iam/access_credentials            (bootstrap-body)
      │     tenantId + organizationId + appId + username + password
      │     → { accessToken, authToken }      ⇒ SDKWORK_DEPLOY_BACKEND_ACCESS_TOKEN/_AUTH_TOKEN
      │
      └─ POST /app/v3/api/auth/sessions                         (credential-entry-bootstrap)
            Access-Token: the credential above, plus grantType/username/password/deviceId
            → { accessToken, authToken }      ⇒ SDKWORK_IAM_MANAGEMENT_ACCESS_TOKEN/_AUTH_TOKEN
```

Two details are load-bearing, not decoration:

- `appId` is the **deploy application anchor** of the issuing installation
  (`iam_application_installation.deploy_application_id`), never the IAM runtime
  `app_id`; the default `sdkwork-iam` is the anchor IAM self-registers when its
  own gateway bootstraps from `SDKWORK_APP_ROOT`, so it exists before any
  registration run.
- the login must carry a distinct `deviceId`. A login revokes every live session
  of the same `(tenant, user, app_id, device_id)`
  (`sdkwork-routes-iam-app-api/src/tokens.rs`
  `revoke_active_sessions_for_user_app_device`), and the credential minted by
  `access_credentials` is a session of the same application with no device id —
  an unscoped login therefore kills the Deploy pair before it is used.
  `--device-id` defaults to `sdkwork-app-registration`, and
  `tests/fake-bootstrap-iam.mjs` models the collision so the suite fails if that
  device scoping is dropped.

```sh
node sdkwork-specs/tools/bootstrap-credentials.mjs \
  --iam-base-url http://127.0.0.1:3901 \
  --deploy-base-url http://127.0.0.1:3900 \
  --username developer --password "$SDKWORK_IAM_DEVELOPER_PASSWORD" \
  --out .run/registration.env --report .run/bootstrap.report.json
```

Inputs resolve from flags first, then the environment:
`SDKWORK_IAM_BACKEND_API_BASE_URL` (alias `SDKWORK_BACKEND_BASE_URL`),
`SDKWORK_IAM_BOOTSTRAP_DEVELOPER_USERNAME` +
`SDKWORK_IAM_BOOTSTRAP_DEVELOPER_PASSWORD` (or
`SDKWORK_IAM_BOOTSTRAP_DEVELOPER_AUTH_TOKEN`), `SDKWORK_IAM_BOOTSTRAP_APP_ID`,
`SDKWORK_TENANT_ID`, `SDKWORK_ORGANIZATION_ID`, `SDKWORK_REGISTRATION_DEVICE_ID`.
Every missing value is named before a request is attempted.

Output: the assignments go to stdout, or to `--out`, which is written `0600`
(POSIX) and owner-only through `icacls` on Windows.
`SDKWORK_DEPLOY_BACKEND_API_BASE_URL` is emitted only when `--deploy-base-url`
is supplied — a guessed port would silently talk to whatever listens there.
`--report` writes a redacted JSON document (routes, status codes, token facts:
anchor, audience, session id, expiry) and **never** a token value.

Exit codes: `0` both pairs minted, `1` a link of the chain failed (the message
names the stage, route, HTTP status/problem code, and variable to fix), `2`
configuration is unusable.

## Identity model

| Value | Where it comes from | Used for |
| --- | --- | --- |
| deploy application `id` (decimal) | `AppResponse.deployApplicationId` (int64 string), the anchor; value is `deploy_app.id` | `iam_installation.deploy_application_id`, token `app_id`/`aud`, `SDKWORK_DEPLOY_APPLICATION_ID` (repository mode) or its surface-scoped form (surface mode) |
| deploy application `uuid` | `AppResponse.id`, the addressable id | `GET/PATCH /app/v3/api/apps/{appId}`, registrar bookkeeping |
| slug | `app.key` (fallback `app.name`, then the directory) | `apps.create`, `uk_deploy_app_tenant_slug` |
| environment key | lifecycle name (`development`, `production`, ...) | `iam_application_installation_environment.env_key` |
| primary domain | `--primary-domain` pattern, then manifest sources (below) | installation + environment `primary_domain` |
| surface anchor variable | `<declared anchor variable>_<SURFACE>` (`SDKWORK_DEPLOY_APPLICATION_ID_SDKWORK_IM_PC`) | the surface's own anchor record and the materializer input that rewrites only that surface |

The two deploy identifiers are different facts and are recorded separately in
every result (`deployApplicationId`, `deployApplicationUuid`). Both are read from
the same response row: `sdkwork-deployments` commit `7471031` made
`AppResponse.deployApplicationId` a required int64-string field on `apps.list`,
`apps.retrieve`, `apps.create`, and `apps.update`, so the row the registrar just
created (or re-read) names its own anchor. The registrar validates it at the
client boundary and fails the item when the field is missing or not decimal; the
anchor is never synthesized from the slug, never taken from another surface, and
never silently substituted by the uuid.

## When `backend.accessTokenPermissionScope` is required

`accessTokenPermissionScope` bounds the **public application access token** a
client surface presents. A root that mints no such token has nothing to scope, so
demanding the field from it asks for a permission set no runtime can use — that is
a false positive, not a defect. The inventory therefore classifies every manifest
root from its client token carrier
(`permissionScopeRequirement.kind`, mirrored as `serversOnly` and
`clientSurface` on the entry):

| Client token carrier | `apps/` client directories | Declared `backend.accessTokenPermissionScope` | `permissionScopeRequirement` | Registrar behaviour |
| --- | --- | --- | --- | --- |
| materialization surface with `accessToken`, or a materialized profile file under the root | either | any | `materialized` — scope **required** | registers; an empty scope is a plan defect naming the manifest |
| none | yes | non-empty | `declared` | registers; a note records that no public token is minted, which does not block |
| none | yes | empty | `missingClientEnvConfiguration` | plan fails: the root needs `etc/client-env.materialization.json` **first**; the diagnostic names that file, never a scope |
| none | no | empty | `notApplicable` (`serversOnly`) | skipped with its reason in the report; `--include-servers-only` registers it anyway |

Carrier detection is deliberately explicit: a declared materialization surface
counts only when it names `accessToken.appId`/`accessToken.appIdEnv`, so a
`format: none` / `runtimeTarget: server` surface (appbase, feeds,
github-workflow) materializes runtime env without minting a client token and
stays out of the requirement. A root that already carries materialized profile
files (`.env.<profile>`, `env/sdkwork.<profile>.json`,
`config/{app,mini-program}/runtime-env.<profile>.json`) still requires the scope
even without a declaration.

The four states are reported in `counts.scopeRequirement`, `counts.serversOnly`,
`counts.missingClientEnvConfiguration`, and
`counts.missingPermissionScopeRequired` (roots that mint a token but left the
scope empty — always `0` in a healthy workspace). `counts.missingPermissionScope`
stays a raw declaration count: a manifest may legitimately omit the field when it
mints no public token.

## One installation, one row per lifecycle

A deploy application is **environment-independent** (`uk_deploy_app_tenant_slug`
is scoped by tenant, not by lifecycle) and IAM binds exactly one installation to
its anchor (`uk_iam_application_installation_deploy`, enforced by
`ensure_deploy_application_unclaimed`; `provision_installation` reconciles
deploy-application-first). A lifecycle is therefore **not** a second installation
and **not** a second anchor:

- one repository → one deploy application → one anchor → one IAM installation;
- each lifecycle → one `iam_application_installation_environment` row under that
  installation (`env_key` + `primary_domain` + `env_status`), written through
  `PUT /backend/v3/api/iam/tenants/{tenantId}/installations/{installationId}/environments/{envKey}`.

Registering `development` and then `production` for the same repository keeps the
same deploy app, the same anchor, and the same installation, and adds one row per
lifecycle. `decide_installation_environment_access` then gates runtime token
issuance: once an installation has any row, an unregistered environment fails
closed, and a row that is not `active` blocks issuance. Enabling an installation
whose row could not be written would therefore publish an installation no request
of that lifecycle can use — the registrar writes the row **before** enable.

Several manifest roots that resolve to one deploy slug are one installation and
one row: the upsert is cached per `(installation, env_key)` in a run, so a second
surface awaits the first write instead of creating a duplicate.

## Registration granularity: one anchor per surface

`APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §5 requires every shipped endpoint
surface (H5, PC, mini program, Flutter, native, API service) to be its own deploy
application with its own `app_id`, and §11 repeats the runbook per surface. The
registrar follows that granularity:

| Scope | Deploy applications | Anchor per | Anchor record | Materializer call |
| --- | --- | --- | --- | --- |
| `repository` (default), `repo-root` | one per repository | repository | `SDKWORK_DEPLOY_APPLICATION_ID` | `<repo>` + `--environment <env>` (full declared matrix) |
| `all`, `surfaces` | one per manifest root (so one per surface) | surface | `SDKWORK_DEPLOY_APPLICATION_ID_<SURFACE>` | `--environment <env> --surface <surface>` |

**Anchor sink determination.** For each manifest root the registrar resolves the
surfaces the declaration roots at that root
(`etc/client-env.materialization.json` `surfaces[].root`):

- an `apps/<surface>` manifest root owns exactly that surface — its sink is the
  surface's own profile carrier files (`.env.<profile>`, `env/sdkwork.<profile>.json`,
  `config/{mini-program,app}/runtime-env.<profile>.json`, minus `excludeProfiles`)
  plus the surface-scoped anchor key in the repository's authored env layer(s)
  (`etc/topology/overrides/<profile>.<environment>.env`, else
  `.env.<environment>`/`.env`);
- a repository-root manifest owns only surfaces declared with `root: "."`. In a
  multi-surface repository that is usually none, so it records the
  repository-level identity (the server anchor) and materializes nothing — it
  never rewrites another surface's carrier. A repository whose only manifest is
  the root keeps the repository mode described above;
- a surface declared `format: none` (server profile) carries no token and is
  reported as excluded instead of being materialized.

The decision to use surface granularity is read from the repository inventory, not
from the selected subset: `--only <root>` cannot make one root manifest overwrite
the anchors of surfaces it did not register.

**Resolution precedence in the materializer.** A surface's anchor is read, highest
first, from (1) the surface-scoped variable in the process environment (the
registrar passes it, and a deployment may inject it), (2) the same variable in the
resolved deployment profile `etc/topology/<profile>.<environment>.env` (where the
registration records it), (3) the declared base variable
`SDKWORK_DEPLOY_APPLICATION_ID` (the one-anchor-per-repository behavior). A surface
whose declaration uses a literal `appId` reads no variable. Two surface ids that
would derive the same anchor variable are refused rather than sharing one anchor.

`node <sdkwork-specs>/tools/materialize-client-env.mjs --root <repo> --environment
<env> --surface <id>[,<id>]` writes only the selected surfaces, so a registration
can never bake one surface's anchor into another surface's carrier. Without
`--surface` the whole declared matrix is materialized exactly as before.

Migration of an existing repository: its committed profiles still carry the
repository anchor. Running the registrar with `--scope all` adds the per-surface
records and rewrites each surface's carrier with its own anchor; a repeated run
creates nothing, changes no byte, and reports every anchor as already present.

## Deploy application kind

`app_kind` is a delivery shape, not a product type. The registrar resolves it from
the manifest surface facts (`runtime.family`, `runtime.framework`,
`runtime.clientArchitectures`, `publish.platforms`, and the built `runtimeTarget`
values) per `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §14.6:

| Root | Kind |
| --- | --- |
| Flutter (`runtime.framework=flutter`) | `FLUTTER_APP` |
| WeChat / Douyin mini program (`runtime.family=mini-program`, `MP_WEIXIN` / `MP_DOUYIN`) | `WECHAT_MINIPROGRAM` / `DOUYIN_MINIPROGRAM` |
| Native HarmonyOS / Android / iOS | `HARMONYOS_APP` / `ANDROID_APP` / `IOS_APP` |
| H5 or Capacitor surface | `H5_WEB` |
| PC browser surface | `PC_WEB` |
| Desktop host (`electron`, `tauri`) | `DESKTOP_APP` |
| Pad tablet-first host (`tauri`, only `tablet-ipados`/`tablet-android` runtime targets) | `PAD_APP` |
| Static site (`static-html`) | `STATIC_WEB` |
| Server / CLI / library root | `API_SERVICE` |
| Container-only server root (`runtimeTargets = ["container"]`) | `DOCKER_APP` |

Three guardrails keep a wrong type out of the ledger:

- **No default.** The create body requires the resolved kind; an unresolvable
  surface is a plan defect naming the conflicting fact, never an `API_SERVICE`
  row. `SPA_WEB` is legacy-only and is rejected for a new registration.
- **Explicit resolution.** A root that genuinely serves several surfaces is
  registered under its primary surface with a note, or the developer records the
  decision with `--deploy-app-kind <kind>` (shown as the source in the report).
- **Correction.** A declared `app.appType` that contradicts a forced value
  (Flutter, HarmonyOS, uni-app) fails the item naming the expected value;
  `--fix-app-types` rewrites that single field in place, preserving the file's
  formatting, and the report records the previous value. A deploy application
  found by slug whose stored kind differs fails closed by default; a **draft**
  row (no platform targets, no releases) can be corrected with
  `--repair-app-kind`, which calls `apps.update` with the proven kind (the API
  refuses a released row) and re-provisions the IAM installation type. The same
  guarded correction is offered as "correct app type" on a draft row in the
  App Center console; a released app is a new application, never a rename.

`--audit` prints the resolved kind, source, canonical `app.appType`, surface
defects, and notes for every root of the module, and flags a root whose directory
name (`-pc`, `-h5`, `-flutter-mobile`, `-mini-program`, `-harmony-mobile`) names a
different surface than its manifest — the usual symptom of a stub manifest copied
from the repository root.

## Primary domain

IAM enable refuses an installation whose `primary_domain` is blank
(`409 primaryDomain must be configured`), and the environment row stores a domain
too, so a domain is a **provisioning input**. Sources, highest precedence first:

1. `--primary-domain <pattern>` — `{env}` expands to the lifecycle and `{slug}` to
   the deploy slug, e.g. `--primary-domain '{slug}.{env}.sdkwork.com'`. Any other
   `{token}` is refused.
2. `environments.<environment>.accessUrl` (the `<env>` alias section too).
3. `environments.<environment>.deployUrl`.
4. `backend.primaryDomain`.
5. `backend.domain`.

Each value is normalized to the absolute hostname IAM stores: a URL's scheme,
port, path, query, and userinfo are stripped (`http://127.0.0.1:4734` → `127.0.0.1`),
the value is lowercased, a trailing dot is dropped, and every DNS label is
validated (1–63 characters, `[a-z0-9-]`, no wildcard, no whitespace, IPv6 literal
refused, 253 characters max). A value that is present but invalid fails the item
instead of falling through to a lower-precedence source. With **no** source at
all the item fails at plan time and names every source that was checked — it never
reaches Deploy or IAM.

IAM keeps `(tenant_id, primary_domain)` unique across live installation and
environment rows, so two applications cannot share one domain. Two items of one
run that assert the same domain on **different** deploy slugs both fail at plan
time with that fact named (a shared development ingress host is the usual cause),
instead of one of them losing a mid-batch `409` based on completion order.

## Sequence per application × environment

1. **Plan** — slug, deploy application kind and application type (both derived
   from the manifest surface: `runtime.family`, `runtime.framework`,
   `runtime.clientArchitectures`, `publish.platforms`, and the built
   `runtimeTarget` values — see `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §14.6),
   permission scope, primary domain, deterministic keys, anchor sinks. The kind is
   never defaulted: an unresolvable surface is a plan defect that names the
   conflicting fact, and `--deploy-app-kind <kind>` is the explicit resolution for
   a root that genuinely serves several surfaces. A declared `app.appType` that
   contradicts a forced value fails the item unless `--fix-app-types` writes the
   derived value back. A plan
   defect (no slug, no application type, no permission scope **where the client
   surface requires one**, missing client env configuration, no domain source,
   duplicate domain) is a recorded failure, not a skip. The one planned skip is a
   `serversOnly` root, reported as `status: "skipped"` with `skipKind` and
   `skipReason`; `--include-servers-only` registers it instead.
2. **Deploy ensure** — `GET /app/v3/api/apps?keyword=<slug>` and an exact slug
   comparison; a row whose stored `appKind` differs from the resolved kind fails
   closed with the corrective action (the kind is immutable). When absent,
   `POST /app/v3/api/apps` with
   `Idempotency-Key: sdkwork-app-register:<environment>:<slug>` **and**
   `X-Content-SHA256: sha256(request body bytes)`. A `409` slug conflict re-reads
   the row and adopts it.
3. **Anchor** — the anchor recorded in the app's own env configuration, then an
   explicit `--anchor-map` entry, then `AppResponse.deployApplicationId` from the
   row the deploy ensure step returned (create, list, or retrieve); with
   `--anchor-kind=deploy-application-uuid` the addressable uuid replaces the
   response field. A response without the field, or with a non-decimal value, is
   a failure, and two disagreeing sources abort the item.
4. **IAM provision** — `POST /backend/v3/api/iam/installations` with the
   anchor, the deterministic `provisioningIdempotencyKey`
   (`iam-bootstrap-<sha256(...)[0..40]>`, byte-compatible with
   `@sdkwork/iam-application-bootstrap`), the application type, the instance key
   derived from the anchor, the manifest permission scope, and the resolved
   `primaryDomain`.
5. **Environment row** — `PUT .../environments/{envKey}` with `primaryDomain` +
   `envStatus: active`, a deterministic
   `Idempotency-Key: sdkwork-app-register:env:<tenant>:<installation>:<envKey>`,
   and the same `X-Content-SHA256` digest. The PUT is the IAM upsert keyed by
   `(installation_id, env_key)`, so a repeated run rewrites the row in place.
6. **Enable + verify** — `.../{id}/enable` runs only after the row is `active`.
   The installation must report `enabled` and echo the same anchor; a response
   that cannot prove the binding is refused unless
   `--allow-unverified-iam-binding` is passed explicitly.
7. **Hand-off** — the anchor is recorded with the identity key of the
   registration granularity, then the generated topology profile is regenerated,
   then the client-env materializer runs:

   - **surface mode** (`--scope all`/`surfaces`): the surface-scoped variable
     `<SDKWORK_DEPLOY_APPLICATION_ID>_<SURFACE>` (plus
     `SDKWORK_DEPLOY_APPLICATION_UUID_<SURFACE>` bookkeeping) is written into every
     authored env layer of the lifecycle, and
     `materialize-client-env.mjs --environment <environment> --surface <id>` runs
     with the anchor in that surface's variable, so only that surface's profile
     files are rewritten. A root manifest that owns no surface records the
     repository-level `SDKWORK_DEPLOY_APPLICATION_ID` instead and materializes
     nothing;
   - **repository mode** (`--scope repository`, default): `SDKWORK_DEPLOY_APPLICATION_ID`
     (plus `SDKWORK_DEPLOY_APPLICATION_UUID`) is written into every authored env
     layer of the lifecycle, and `materialize-client-env.mjs --environment
     <environment>` runs with the anchor in its environment, so both deployment
     profiles of *that* lifecycle carry `app_id`/`aud` = anchor.

   Generated `etc/topology/<profile>.<environment>.env` files are never
   hand-edited; they are regenerated by `materialize-topology-env.mjs`, once per
   `(repository, profile)` per run even when several surfaces record an anchor in
   the same layer. Other lifecycles share the same anchor through their own rows
   and their own materialization run.

## Usage

```sh
# Scan only (writes nothing, needs no credentials)
node sdkwork-specs/tools/register-applications.mjs --inventory inventory.json

# Plan only (no request, no write)
node sdkwork-specs/tools/register-applications.mjs \
  --environment development --dry-run --report plan.development.json

# Register one lifecycle, deriving a unique domain per application
node sdkwork-specs/tools/register-applications.mjs \
  --environment production --primary-domain '{slug}.{env}.sdkwork.com' \
  --report report.production.json

# One application, with an explicit anchor
node sdkwork-specs/tools/register-applications.mjs \
  --environment development --only sdkwork-im --anchor-map anchors.json

# Also register server-only roots (skipped by default, with a recorded reason)
node sdkwork-specs/tools/register-applications.mjs \
  --environment development --include-servers-only
```

Required environment when not running `--dry-run`/`--inventory` (every missing
value is named before anything is attempted):

```text
SDKWORK_DEPLOY_BACKEND_API_BASE_URL      Deploy app-api origin
SDKWORK_DEPLOY_BACKEND_ACCESS_TOKEN      Deploy Access-Token
SDKWORK_DEPLOY_BACKEND_AUTH_TOKEN        Deploy Bearer auth token
SDKWORK_IAM_BACKEND_API_BASE_URL         IAM backend origin (alias: SDKWORK_BACKEND_BASE_URL)
SDKWORK_IAM_BOOTSTRAP_DEVELOPER_AUTH_TOKEN, or
SDKWORK_IAM_BOOTSTRAP_DEVELOPER_USERNAME + SDKWORK_IAM_BOOTSTRAP_DEVELOPER_PASSWORD
SDKWORK_TENANT_ID / SDKWORK_ORGANIZATION_ID   optional tenant scope (manifest otherwise)
```

The installation-environment route is `dual-token`, unlike the bootstrap-body
provision/enable routes, so the client authenticates it as follows:

1. `SDKWORK_IAM_MANAGEMENT_ACCESS_TOKEN` + `SDKWORK_IAM_MANAGEMENT_AUTH_TOKEN`
   (aliases `SDKWORK_IAM_BACKEND_ACCESS_TOKEN` / `SDKWORK_IAM_BACKEND_AUTH_TOKEN`);
2. otherwise a session minted once per run from the developer username + password
   through `POST /app/v3/api/auth/sessions`;
3. otherwise the item fails closed naming those variables — the registrar will
   not enable an installation whose environment row it cannot write.
   `--no-register-environments` is the explicit downgrade path (it enables the
   installation without the row and marks the item `skipped`).

Exit codes: `0` every selected item created or reused and the hand-off succeeded,
`1` at least one failure (count reported), `2` unusable configuration, `3` no
application matched the selection. A `skipped` item is neither a success nor a
failure: it is counted in `counts.skipped` and carries `skipKind`/`skipReason`, so
a server-only root never looks registered and never hides behind an invalid item.

## Selection scope

`--scope repository` (default) registers one application per repository: the
repository-root manifest when it exists, otherwise the first surface manifest. One
deploy application then anchors every declared surface of that repository, which is
what the committed profiles of most repositories were materialized with.

`--scope all` (or `surfaces`) registers every manifest root, and that is the
registration granularity the factory standard requires: each surface gets its own
deploy application, its own anchor, and its own profile carriers, and the
hand-off is scoped with `--surface`, so a repository with several surfaces no
longer reports a materializer conflict. A repository whose only manifest is the
repository root has no surface manifest to register one by one and keeps the
repository behavior; `--scope surfaces` selects only the `apps/<surface>`
manifests.

## Idempotency, retries, and failure semantics

- `apps.create` keys are deterministic per environment and slug; a retry after a
  timeout or a 5xx replays the first row.
- **Every body-carrying command sends `X-Content-SHA256`** (lowercase hex SHA-256
  of the exact bytes sent) alongside `Idempotency-Key`. The framework idempotency
  interceptor refuses a command with a body that omits
  `X-Content-SHA256`/`X-Idempotency-Fingerprint`
  (`requests with a body must include X-Content-SHA256 ...`), so the key alone is
  not a valid request.
- The environment upsert is keyed by the row identity, so several surfaces of one
  installation converge on one row and a repeated run rewrites it.
- `installations.create` reconciles on `deployApplicationId`; the
  provisioning key is deterministic, so re-runs converge on one installation.
- Retries are bounded (`--retries`, default 5 attempts). A `429` waits at least
  the `Retry-After` the server announced, otherwise the delay doubles per attempt
  (base `--retry-delay`, default 500 ms), plus up to 25% jitter so a throttled
  batch does not retry in lockstep.
- Items are registered with bounded concurrency (`--concurrency`, default 2,
  1..8); a full workspace is 80+ applications and the backend rate limiter trips
  when they are fired at once. Results keep the plan order.
- Every item ends as `created`, `reused`, `failed`, or `skipped`; a failed item
  carries a diagnostic naming the route, the status, and the variable to fix, and
  a skipped item carries the reason it was skipped.
- Writing an unchanged anchor leaves the env file byte-identical, so a repeated
  run produces no diff.

## Verification

```sh
node --test "sdkwork-specs/tools/app-registration/tests/*.test.mjs"
node --test sdkwork-specs/tools/materialize-client-env.test.mjs
```

The suites cover created/reused/failure-retry flows against a loopback fake of
both HTTP surfaces (which enforces the real idempotency rules: `Idempotency-Key`,
`X-Content-SHA256` presence, and digest match), the anchor being read from the
created and the reused deploy response, refusal of a response whose
`deployApplicationId` is missing or not decimal, deterministic idempotency keys
(including a framework known-vector for the provisioning key), anchor conflict
refusal, unverified binding refusal, dry-run isolation, env-file write
idempotency, the inventory scan and its domain sources, the four
`permissionScopeRequirement` classifications (materialized carrier, declared
scope, missing client env configuration, server-only, including the `format: none`
and profile-carrier cases), the `serversOnly` skip with its recorded reason,
`--include-servers-only`, one installation across two lifecycles with one row
each, the environment row being written before enable, plan-time refusal of a
missing/duplicate/invalid domain, `--primary-domain` placeholder expansion,
per-installation row deduplication, `Retry-After`-aware retry, and the
dual-token-credential failure path.

Surface-granular registration (`tests/surface-registration.test.mjs`) is covered
against the real materializer in-process: `--scope all` on a repository shaped
like `sdkwork-im` registers one deploy application per surface with distinct
anchors, each surface carrier carries its own `app_id`, the authored env layer
holds one surface-scoped record per surface next to the repository-level record,
the topological regeneration happens once per `(repository, profile)`, a repeated
run creates nothing and leaves every file byte-identical, a single-surface
repository keeps the repository-level hand-off without `--surface`, a `429` on a
create is retried after `Retry-After`, and two surface ids that would share one
anchor variable fail at plan time. The materializer suites cover the `--surface`
filter itself (only the selected carriers are written, a per-surface variable
never overwrites another surface, the recorded variable feeds the token without an
exported anchor, and the no-filter default still writes the whole matrix).

## Known contract gaps

- The anchor depends on `AppResponse.deployApplicationId`
  (`sdkwork-deployments` commit `7471031`). A deploy build that predates it, or
  any response that omits the field or returns a non-decimal value, fails the
  item closed: the registrar never substitutes the uuid or a slug. `--anchor-map
  <file>` is the retained downgrade path for such a deployment (or for pinning an
  anchor deliberately) — it supplies the decimal id the API cannot, and a run
  still fails if the map and the response disagree.
- `--anchor-kind=deploy-application-uuid` remains available for a deployment that
  binds the uuid on purpose. It does not relax the wire check: the app response
  must still carry `deployApplicationId`, because the app-api contract marks it
  required on every app response.
- `GET /backend/v3/api/iam/installations/{id}` needs dual-token credentials,
  so binding verification uses the provision/enable response. An IAM build that
  does not echo `deployApplicationId` fails verification until
  `--allow-unverified-iam-binding` is chosen deliberately.
- The environment row's `primary_domain` is validated locally against the DNS
  hostname shape IAM accepts; an installation environment that is already
  registered to another environment of the tenant is still refused by IAM with
  `409` naming the conflicting environment. The plan-time duplicate check only
  covers the items of one run.
- Surface-scoped anchors add `<base>_<SURFACE>` variables to the repository's
  tracked override layer. They are anchor records, not secrets; the base variable
  keeps naming the repository identity and a surface-scoped write never invents or
  rewrites it. A deployment that reads client anchors from those keys must export
  them (or let the resolved topology profile carry them); the materializer accepts
  either source and still fails closed when no anchor is available.

## Troubleshooting: the app exists but the installation stays `pending_config`

`apps.create` provisions the IAM installation row from Deploy, and it lands in
`pending_config` with no `primary_domain` and no environment row. The registrar's
next steps enable it and write the lifecycle environment through
`POST /backend/v3/api/iam/installations/{installationId}/enable` and
`PUT /backend/v3/api/iam/tenants/{tenantId}/installations/{installationId}/environments/{environmentKey}`.
A gateway build that does not register those routes answers `404` with
`route is not registered in the gateway route manifest`. The observable result is
exactly the reported one: the Deploy app list still shows the app (tenant-owned,
identity active) while every public application token is rejected because no
enabled installation projects a data scope.

Older gateways expose only the legacy transport (`/backend/v3/api/iam/tenants/{tenantId}/applications`). The IAM client's `transport: auto` (the default) tries the canonical route, then reconciles the installation Deploy already created through the legacy list/enable/environment routes, which are dual-token. `--iam-transport legacy` forces that path and `--iam-transport canonical` refuses the fallback. Deploy a Gateway/IAM build that exposes the canonical installation lifecycle routes, then re-run the registrar. The app is resolved by slug and the existing installation by
`deploy_application_id`, so the retry does not create a second app. Do not patch
production installation rows by hand; the enable route also projects the tenant
and organization keys the token resolver reads.