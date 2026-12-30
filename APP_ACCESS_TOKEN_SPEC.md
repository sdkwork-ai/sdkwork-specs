# SDKWork Public Application Access Token Standard

- Version: 1.2
- Scope: public per-application SaaS-isolation access tokens in client env profiles, their
  generation, commit policy, validation, and start/build fail-closed behavior
- Related: `ENVIRONMENT_SPEC.md` §5.1.7 and §6.1, `IAM_APPLICATION_BOOTSTRAP_SPEC.md`,
  `IAM_CREDENTIAL_ENTRY_SPEC.md`, `PERMISSION_GROUP_SPEC.md`, `APP_RUNTIME_TOPOLOGY_SPEC.md`, `API_SPEC.md` §10.4,
  `TEST_SPEC.md`, `SECURITY_SPEC.md`

This standard defines the public **application access token** carried by every
manifest-bearing application root. It is the token a client sends as
`Access-Token` before an interactive user session exists so the server can resolve
tenant, organization, application, environment, and deployment-profile isolation.
It is not a user session credential.

## 1. Two Credential Classes

| Class | Env key | Purpose | Secrecy | May be committed |
| --- | --- | --- | --- | --- |
| Application access token | `SDKWORK_ACCESS_TOKEN` | SaaS isolation before login | Public | Yes |
| Session access token | runtime TokenManager state | Authenticated user session | Private | No |
| Auth token | runtime TokenManager state | Authenticated user session | Private | No |
| Refresh token | runtime TokenManager state | Session refresh | Private | No |
| API key / OAuth bearer | server-side or secure storage | Open-api credentials | Private | No |

Rules:

- The application access token `MUST NOT` be accepted by a server as a user
  session credential, `MUST NOT` authorize protected business operations, and
  `MUST NOT` carry user permissions, `data_scope`, or `permission_scope` beyond a
  minimal `iam:self` bootstrap scope.
- A server `MUST` accept an application access token only on
  `credential-entry-bootstrap` or an equivalent pre-login isolation route, where
  it supplies tenant/app/environment isolation and nothing else.
- Session access tokens, auth tokens, refresh tokens, API keys, OAuth bearers,
  signing keys, and deployment secrets `MUST NEVER` be committed. Only the
  application access token is public material.

## 2. Required Env Profile Matrix

Every application root that ships an installable artifact — every manifest-bearing
root under `apps/*`, and the repository root that carries `agent.app.config.json`
and builds the Web/Desktop shell — `MUST` carry a complete per-scope env profile
set, whatever its application type (Vite, Flutter, mini program, Harmony native,
or another JSON runtime root). The token ships inside the packaged artifact: a
root without one cannot resolve its tenant, organization, application,
environment, and deployment profile before an interactive login exists, so "no
token yet" is never a legal state for a released application. The profile id is
`<deployment-profile>.<environment>` per `ENVIRONMENT_SPEC.md` §5.1:

```text
standalone.development  standalone.test  standalone.staging  standalone.demo  standalone.production
cloud.development       cloud.test       cloud.staging       cloud.demo       cloud.production
```

Each profile file `MUST` contain a non-empty `SDKWORK_ACCESS_TOKEN` whose claims
match that profile and the root's `agent.app.config.json` identity. The file
shape is owned by the application architecture:

| Application format | Profile file |
| --- | --- |
| Vite (PC/H5) | `.env.<profile-id>` |
| Flutter | `env/sdkwork.<profile-id>.json` |
| WeChat mini program | `config/mini-program/runtime-env.<profile-id>.json` |
| Harmony native | `config/app/runtime-env.<profile-id>.json` |
| Native iOS/Android or other JSON runtime root (`json-runtime`) | `config/app/runtime-env.<profile-id>.json` |

The repository root's documented `.env.<profile-id>` deployment documents (the
Web/Desktop shell build input) keep the Vite carrier shape but are authored
documents: their token is materialized in **token-only** mode, which owns the
`SDKWORK_ACCESS_TOKEN` line and preserves every other byte, including
documentation and empty key placeholders
(`materialize-client-env.mjs`, `mode: "token-only"`). A missing document is a
failure, not a skip, and a document whose declared identity names another
profile is refused so a token cannot land in the wrong carrier.

Rules:

- The ten files above are mandatory even when the root declares only one
  supported deployment profile; `agent.app.config.json`
  `runtime.supportedDeploymentProfiles` controls packaging, not the env matrix.
- The token `MUST` be permanent. It ships with the application and has no
  expiry in normal operation: `exp: 0` (the canonical sentinel), or no `exp`
  claim at all. A packaged build cannot renew a credential it did not keep, so
  an expiring profile token is a defect, and the gates fail one whose concrete
  rotation deadline already elapsed.
- Every declared application type `MUST` carry the token. The matrix is per
  root, not per repository: a repository whose five `apps/*` roots are covered
  still fails the standard while its Web/Desktop root documents carry none.
- `SDKWORK_ACCESS_TOKEN` `MUST` be present, non-empty, and a three-part JWT
  compact serialization. A missing, empty, malformed, or mismatched token
  `MUST` fail `dev`, `start`, `serve`, `build`, `package`, and `dist` before the
  application process or renderer spawns.
- The token `MUST NOT` be duplicated under `VITE_*`, `PORTAL_PUBLIC_*`, or a
  format-specific public prefix. The canonical key is exactly
  `SDKWORK_ACCESS_TOKEN`, including JSON profile files.
- The token `MUST` be generated by the canonical generator
  `tools/materialize-client-env.mjs` (which uses `tools/app-access-token.mjs`),
  never hand-written and never inherited from `etc/topology/base.env` or an
  application `etc/env.base.env` overlay.

> **Deprecated for new consumers.** The committed matrix above remains a supported release input,
> but a surface that needs an application credential *during a user session* `MUST` obtain it from
> `appAccessTokens.create` (§8): that credential is signed, revocable, and expresses the caller's
> own, organization, or tenant entitlement. The committed `alg:none` token stays the pre-login
> isolation credential (§5) and is removed per surface only after that surface exchanges at
> runtime.

### 2.1 OEM Deployment Bindings

- A repository that serves several OEM customers `MUST` declare one
  `etc/oem/<key>/oem.json` binding per customer and select one binding per build
  (`OEM_DEPLOYMENT_SPEC.md`). The ten profile ids and carrier file names are
  unchanged; OEM is a binding, not a third profile-id segment.
- Each OEM binding `MUST` own its brand, public API/Deploy/IAM origins, tenant,
  cluster/database profile reference, and one deploy-application anchor per
  token-bearing surface. Two OEMs `MUST NOT` share an anchor, a surface domain,
  or a lifecycle API origin.
- The committed profile matrix is the matrix of the **selected** OEM. Switching
  OEM re-materializes the canonical carriers; a release pipeline `MUST` archive
  the artifact with the OEM key and binding digest before selecting another.
- The token format does not change: `app_id`/`aud` is the selected OEM's anchor,
  and `tenant_id`/`organization_id` are the selected binding's tenant scope. A
  token whose anchor belongs to another OEM is a foreign credential and fails
  materialization and both token gates.
- `materialize-topology-env.mjs`, `materialize-client-env.mjs`,
  `check-app-access-token-env.mjs`, and `check-release-access-token-env.mjs`
  accept `--oem-domain <domain>` and select a binding only by that domain or
  `SDKWORK_OEM_DOMAIN`. A binding key is never a CLI or environment selector,
  and there is no key-based compatibility alias. Release builds, packaging,
  deployment, and token generation or refresh MUST receive an explicit domain
  and MUST NOT fall back to the catalog default. A read-only check without an
  explicit domain may use the domain recorded in the existing resolved topology
  profile (`SDKWORK_OEM_DOMAIN`); it compares `SDKWORK_OEM` and the binding
  digest as provenance, never as a selector. The domain-named OEM
  surface-config set and its build-time checks are owned by
  `OEM_SURFACE_CONFIG_SPEC.md`; every token-bearing surface profile must have
  its domain-named file, and its content must equal the canonical runtime
  carrier byte-for-byte.
- Generating (not merely checking) a token in an OEM-hosting repository
  `MUST` receive the OEM domain explicitly: `--oem-domain <domain>` or
  `SDKWORK_OEM_DOMAIN`. The catalog default and any binding-key selector are
  not enough, and a generation run that omits the domain fails before writing
  a token.
- The signed runtime credential (`appAccessTokens.create`) `MUST` be
  regenerated through the selected domain's `environments.<environment>.iamBaseUrl`
  at `cluster.tokenIssuer.appAccessTokenPath` / `POST /app/v3/api/iam/app_access_tokens`.
  The tool is `tools/oem-access-token-refresh.mjs`: it requires the domain and
  the domain's local developer profile, fails when that developer is missing, and
  refuses to use another domain's developer, the flat/legacy developer path, or
  a local fixture. Its output is a private domain-isolated token record, never
  a committed public profile file and never a replacement for the locally
  materialized public isolation token above.

## 3. Token Format And Claims

The application access token is a public isolation token. It uses JWT compact
serialization with an explicit public header and no secret signature:

```json
{ "alg": "none", "kid": "public-app-token", "typ": "JWT" }
```

Required claims:

| Claim | Value |
| --- | --- |
| `token_class` | `application` |
| `token_type` | `access` |
| `token_version` | `1` |
| `iss` | `sdkwork-iam-public` |
| `aud` | the deployment application anchor, or the root manifest `backend.appId` when the app id is repository-owned (§3.1.1) |
| `app_id` | the deployment application anchor, or the root manifest `backend.appId` when the app id is repository-owned (§3.1.1) |
| `tenant_id` | the root manifest `backend.tenantId` |
| `organization_id` | the root manifest `backend.organizationId`, subject to §3.2.1 (`0` unless the installation is `ORGANIZATION`) |
| `login_scope` | `TENANT` when `organization_id` is `0`, otherwise `ORGANIZATION` |
| `ownership_scope` | the installation's release scope: `TENANT` (default), `ORGANIZATION`, or `USER` (§3.2.1) |
| `environment` | the profile environment (`development`, `test`, `staging`, `demo`, `production`) |
| `deployment_profile` | `standalone` or `cloud` |
| `deployment_mode` | `private` for standalone, `saas` for cloud |
| `runtime_target` | the surface runtime target |
| `session_id` | `bootstrap-public-<app_id>-<profile-id>` |
| `user_id` | `0` for `TENANT`/`ORGANIZATION`; the installation owner's user id for `USER` (§3.2.1) |
| `permission_scope` | `["iam:self"]` |
| `iat` | fixed generation instant |
| `exp` | `0` — permanent (the default); a concrete future epoch is an explicit rotation deadline |

Rules:

- The token `MUST NOT` carry a live user id, user handle, email, phone, or
  tenant selection supplied by a client. The only user identity a token may
  carry is the installation owner's `user_id` for a `USER` release (§3.2.1),
  and it is resolved at materialization, never supplied by a request.
- The token `MUST` carry `ownership_scope` with the installation's release
  scope. The vocabulary, the `TENANT` default, and the immutability rule are
  owned by `APPLICATION_IDENTITY_SPEC.md` §4.1; §3.2.1 fixes the generation
  rules. IAM rejects a token whose claim does not match the installation.
- `alg:none` is allowed **only** for `token_class: application`; session and
  developer credentials `MUST` remain signed per `IAM_SPEC.md`.
- The generator `MUST` be deterministic: the same app, profile, manifest
  identity, and generation instant produce the same token. Regenerating without
  a rotation request `MUST NOT` rewrite committed files.
- The generator supports both deployment profiles and defaults
  `deployment_profile` to `cloud` when no profile is supplied; `standalone` is
  an explicit selection. Materialization always stamps the profile whose carrier
  file is being written.
- The token level defaults to `TENANT`: `organization_id` defaults to `0` and
  `ownership_scope` defaults to `TENANT`. `ORGANIZATION` requires an explicitly
  non-zero `organization_id`; `--scope organization` without one fails closed.
- The token `MUST` be permanent by default: `exp` is `0`, the explicit
  no-expiry sentinel (`app-access-token.mjs`
  `PUBLIC_APP_ACCESS_TOKEN_NO_EXPIRY`, `sdkwork-iam`
  `APPLICATION_ACCESS_TOKEN_NO_EXPIRY`), and the gates also accept an absent
  claim. Permanent means exactly that — no session lifetime, no scheduled
  refresh, and a shipped package keeps working until it is replaced.
- A concrete `exp` is an explicit rotation deadline and stays opt-in: the
  generator takes it as an override for a time-boxed rotation window, and a
  deadline at or before the generation instant is refused. Every gate refuses a
  committed token whose concrete deadline already elapsed, so an expired
  credential cannot reach a package.
- Rotation is an explicit act: bump the generator's generation instant or
  `token_version`, regenerate every profile file, review the diff, and commit.
  A committed token does not expire in normal operation; a concrete `exp` is a
  rotation ceiling chosen by the developer, never a default.

### 3.1 Token Value Is A String

`SDKWORK_ACCESS_TOKEN` is a **single JWT compact string**, never a JSON object:

```text
SDKWORK_ACCESS_TOKEN=eyJhbGciOiJub25lIiwia2lkIjoicHVibGljLWFwcC10b2tlbiIsInR5cCI6IkpXVCJ9.eyJhcHBfaWQiOiJzZGt3b3JrLWltLXBjIiwiYXVkIjoic2Rrd29yay1pbS1wYyIsImRlcGxveW1lbnRfbW9kZSI6InByaXZhdGUiLCJkZXBsb3ltZW50X3Byb2ZpbGUiOiJzdGFuZGFsb25lIiwiZW52aXJvbm1lbnQiOiJkZXZlbG9wbWVudCIsImV4cCI6NDEwMjQ0NDgwMCwiaWF0IjoxNzY3MjI1NjAwLCJpc3MiOiJzZGt3b3JrLWlhbS1wdWJsaWMiLCJsb2dpbl9zY29wZSI6IlRFTkFOVCIsIm9yZ2FuaXphdGlvbl9pZCI6IjAiLCJwZXJtaXNzaW9uX3Njb3BlIjpbImlhbTpzZWxmIl0sInJ1bnRpbWVfdGFyZ2V0IjoiYnJvd3NlciIsInNlc3Npb25faWQiOiJib290c3RyYXAtcHVibGljLXNka3dvcmstaW0tcGMtc3RhbmRhbG9uZS5kZXZlbG9wbWVudCIsInRlbmFudF9pZCI6IjEwMDAwMSIsInRva2VuX2NsYXNzIjoiYXBwbGljYXRpb24iLCJ0b2tlbl90eXBlIjoiYWNjZXNzIiwidG9rZW5fdmVyc2lvbiI6MSwidXNlcl9pZCI6IjAifQ.public
```

`etc/client-env.materialization.json` may contain an `accessToken` **input
object**. That object is generator configuration, not the token:

```json
{
  "accessToken": {
    "appId": "sdkwork-im-pc",
    "tenantId": "100001",
    "organizationId": "0",
    "permissionScope": ["iam:self"]
  }
}
```

The materializer generates the JWT string from that object and writes the
string to the profile file. A surface `MUST NOT` store the object in a profile
file, and a profile file `MUST NOT` store the object under
`SDKWORK_ACCESS_TOKEN`.

### 3.1.1 Deployment-Injected Application Identity Anchor

When the platform makes the **deploy application** the identity of every access
token, the application id belongs to the installation, not to the repository. A
surface `MUST` then source its `app_id`/`aud` from an environment variable
instead of a compiled-in literal:

```json
{
  "accessToken": {
    "appIdEnv": "SDKWORK_DEPLOY_APPLICATION_ID",
    "tenantId": "100001",
    "organizationId": "0",
    "permissionScope": ["iam:self"]
  }
}
```

Rules:

- `accessToken.appIdEnv` names the variable that carries the anchor. The inline
  placeholder `"appId": "${SDKWORK_DEPLOY_APPLICATION_ID}"` is equivalent.
  `accessToken.appId` and `accessToken.appIdEnv` are mutually exclusive.
- Materialization `MUST` read the anchor from the process environment and
  `MUST` fail, naming the variable, when it is unset or empty. It `MUST NOT`
  fall back to a retired or compiled-in app id.
- A repository `SHOULD` commit the profile placeholder
  `__SDKWORK_DEPLOY_APPLICATION_ID__` for a surface whose anchor is only known at
  deployment, so no fabricated identity is committed. Deployment re-runs
  `materialize-client-env` with the anchor set before building or packaging.
- A documented profile document (`mode: "token-only"`) is authored, not
  generated: materialization replaces only the `SDKWORK_ACCESS_TOKEN` line,
  keeps every other byte, and refuses a document whose declared identity names
  another profile. The placeholder rule above still applies to the token it
  holds, so a source checkout keeps the pending anchor while shipping the
  current claim set.
- Verification gates `MUST` resolve the expected app id per surface with the
  same `appIdEnv` logic, highest precedence first:
  1. the surface-scoped variable `<appIdEnv>_<SURFACE>` in the process
     environment;
  2. the same variable recorded in that profile's env layer — the resolved
     profile file named by `etc/sdkwork.deployment.config.json`
     (`etc/topology/<profile>.<environment>.env`), then the authored
     `etc/topology/overrides/<profile>.<environment>.env`;
  3. the declared repository-level variable `<appIdEnv>`.
  The surface-scoped name `MUST` reuse `surfaceApplicationTokenEnvName`
  (`tools/app-access-token.mjs`), the same normalization the materializer uses,
  so a gate and the generator cannot disagree.
  `check-app-access-token-env.mjs` and `check-release-access-token-env.mjs`
  accept `--surface <id>[,<id>]` to limit the check to surfaces materialized
  separately, and each profile is compared against the anchor resolved for its
  own surface, so one surface's token is never judged against another surface's
  anchor.
- When no layer carries an anchor for a checked surface, the gate `MUST` print
  `skipped: <ENV> not set` for that surface and return 0 when nothing was
  verified, because it cannot compare against an identity that does not exist
  there; it `MUST NOT` report a pass that was never evaluated. `--require-anchor`,
  used by the packaging/release preflight, turns a missing anchor into a failure
  and also refuses a token that still carries the committed
  `__SDKWORK_DEPLOY_APPLICATION_ID__` placeholder; without that flag a
  placeholder is reported as needing materialization.
- A surface that still declares a literal `accessToken.appId` while the
  platform uses a deploy application anchor is a violation in that repository;
  the application-owned gate fails and names `accessToken.appIdEnv`.

Generate, decode, and verify with the canonical tool:

```bash
# generate the JWT compact string
node <sdkwork-specs>/tools/app-access-token.mjs generate \
  --app-id sdkwork-im-pc \
  --tenant-id 100001 \
  --organization-id 0 \
  --environment production \
  --deployment-profile cloud \
  --runtime-target browser \
  --permission-scope iam:self

# inspect header and claims
node <sdkwork-specs>/tools/app-access-token.mjs decode --token "$SDKWORK_ACCESS_TOKEN"

# verify the token against one profile
node <sdkwork-specs>/tools/app-access-token.mjs verify \
  --token "$SDKWORK_ACCESS_TOKEN" \
  --app-id sdkwork-im-pc \
  --tenant-id 100001 \
  --environment production \
  --deployment-profile cloud \
  --runtime-target browser
```

The generate command prints only the token string by default; `--json` prints
the token with decoded header and payload. The signature segment is the literal
`public`; it is not a secret and is never verified with a shared key.

### 3.2 Tenant-Level And Organization-Level Tokens

The token scope is explicit and is derived from `organization_id`:

| Scope | `organization_id` | `login_scope` | Meaning |
| --- | --- | --- | --- |
| Tenant-level | `0` | `TENANT` | the application token can resolve tenant-wide operations for its `tenant_id` |
| Organization-level | non-zero | `ORGANIZATION` | the same token is bound to one organization inside the tenant |

The organization context above is not the installation's release scope: a `USER` release is
tenant-level in organization terms (`organization_id = 0`, `login_scope = TENANT`) and is
identified only by its `ownership_scope` claim (§3.2.1).

The two levels are the two multi-tenant isolation keys, and they are not
interchangeable:

- **Tenant-level** (`organization_id = 0`): every row the credential can reach is
  scoped by `tenant_id` alone, so the tenant is one SaaS boundary and its
  organizations are rows *inside* that boundary, not separate boundaries.
- **Organization-level** (`organization_id` non-zero): rows are scoped by
  `tenant_id` plus that `organization_id`, so one tenant can host several
  organizations whose data never mixes, and a tenant-level credential is not a
  superset of an organization-level one on a route that requires the binding.
- The token level is a property of the installation and the artifact, decided by
  the surface declaration (`accessToken.organizationId` / `accessToken.scope`),
  never by a request. A client `MUST NOT` rewrite, widen, or re-scope a shipped
  token; a caller that needs another level receives a different credential from
  IAM, not an edited claim.
- The isolation key is the canonical tuple of `APPLICATION_IDENTITY_SPEC.md`
  §4.1 rule 7: `(tenant_id, app_id)` for a tenant release,
  `(tenant_id, app_id, organization_id)` for an organization release, and
  `(tenant_id, app_id, user_id)` for a personal release. Downstream modules bind
  that tuple (`ApplicationIsolationKey::filter_columns`) instead of hand-writing
  a predicate, and a tenant-level credential is never narrowed by an
  organization binding it does not own.

Rules:

- The generator `MUST` derive `login_scope` from `organization_id`; it `MUST NOT`
  accept a contradictory `loginScope`.
- A surface `MAY` declare `accessToken.scope` as `tenant` or `organization` as
  an explicit guard. The value `MUST` agree with `accessToken.organizationId`;
  a mismatch `MUST` fail materialization.
- A tenant-level token `MUST` use `organization_id=0`. An organization-level
  token `MUST` use a non-zero `organization_id`.
- Server resolvers `MUST` reject a tenant-level token on a route that requires
  an organization binding, and `MUST` reject an organization-level token on a
  cross-organization or tenant-wide route.
- A tenant-level token `MUST NOT` be used to impersonate an organization;
  an organization-level token `MUST NOT` be widened to tenant scope by a
  client-supplied organization id.
- `permission_scope` does not change the token level. A tenant-level token with
  `iam:self` and an organization-level token with `iam:self` remain different
  scopes because of `organization_id` and `login_scope`.

Examples:

```bash
# tenant-level
node <sdkwork-specs>/tools/app-access-token.mjs generate \
  --app-id sdkwork-im-pc --tenant-id 100001 --organization-id 0 \
  --scope tenant --environment production --deployment-profile cloud \
  --runtime-target browser

# organization-level
node <sdkwork-specs>/tools/app-access-token.mjs generate \
  --app-id sdkwork-im-pc --tenant-id 100001 --organization-id 42 \
  --scope organization --environment production --deployment-profile cloud \
  --runtime-target browser
```

### 3.2.1 Release Scope Claim And Ownership Claims

One source tree produces different deployments, and the release scope is what tells them apart.
Every application access token `MUST` carry the scope of the installation it serves. The
vocabulary, the `TENANT` default, and the immutability rule are owned by
`APPLICATION_IDENTITY_SPEC.md` §4.1; this section fixes how `tools/app-access-token.mjs` and
`tools/materialize-client-env.mjs` stamp it.

| Release scope | `ownership_scope` | `organization_id` | `user_id` | `login_scope` |
| --- | --- | --- | --- | --- |
| Tenant (default) | `TENANT` | `0` | `0` | `TENANT` |
| Organization | `ORGANIZATION` | the installation's non-zero organization id | `0` | `ORGANIZATION` |
| Personal | `USER` | `0` | the installation owner's user id | `TENANT` |

Generation rules:

- The value resolves, highest precedence first:
  1. the process environment variable `SDKWORK_APPLICATION_OWNERSHIP_SCOPE`;
  2. the materialization surface declaration `accessToken.ownershipScope` in
     `etc/client-env.materialization.json`;
  3. the surface's organization binding: a non-zero
     `accessToken.organizationId` is an `ORGANIZATION` release and `0` is
     `TENANT`, so the level is declared once rather than repeated as a scope;
  4. the default `TENANT`.

  A deployment-provided value outranks the committed declaration because the scope belongs to
  the installation, not to the repository (`APPLICATION_IDENTITY_SPEC.md` §4.1 rule 3).
  `accessToken.scope` (`tenant` | `organization`) stays an explicit guard and must agree with the
  organization binding whichever source supplied the scope.
- `ORGANIZATION` `MUST` carry a non-zero `organization_id`; `TENANT` and `USER` `MUST` carry `0`,
  because a personal release is tenant-level in organization terms and only `ownership_scope`
  distinguishes it from a tenant release (rule 7). A contradiction fails materialization and
  names the claim.
- `USER` `MUST` carry its owner in the existing `user_id` claim. The owner resolves from the
  process environment variable `SDKWORK_APPLICATION_OWNER_USER_ID`, then the surface declaration
  `accessToken.ownerUserId`. When neither supplies a non-zero value, generation fails and names
  both the claim and the missing source; a synthetic id (`0`) is never substituted.
- The claim reaches every language form the materializer serves (vite, Flutter, mini program,
  Harmony native), because all of them are produced by the same token builder.
- An unknown value `MUST` fail generation and decoding instead of being mapped to the default.
  A token whose claim contradicts its `organization_id`, or a `USER` token without a non-zero
  `user_id`, is rejected on decode before any identity comparison.

Validation rules:

- `check-app-access-token-env.mjs` and `check-release-access-token-env.mjs` resolve the expected
  scope exactly as the materializer does (environment, declaration, default) and compare it with
  the committed token's claim.
- An absent claim is the legacy derivation: `TENANT` when `organization_id` is `0`, otherwise
  `ORGANIZATION`, never `USER`. It is accepted only for an expected `TENANT` surface. An
  `ORGANIZATION` or `USER` surface requires the explicit claim and fails with
  `missing claim ownership_scope=<scope>`; a `USER` token must also carry a non-zero `user_id`,
  and the owner is compared whenever one is resolvable.
- `assertApplicationAccessToken(token, expected)` accepts `ownershipScope` and `ownerUserId`, so
  an application gate can assert both claims against its own declaration.

```bash
# organization-scoped installation
node <sdkwork-specs>/tools/app-access-token.mjs generate \
  --app-id sdkwork-im-pc --tenant-id 100001 --organization-id 42 \
  --ownership-scope ORGANIZATION --environment production \
  --deployment-profile cloud --runtime-target browser

# personal installation (the owner is the installation's user_id)
node <sdkwork-specs>/tools/app-access-token.mjs generate \
  --app-id sdkwork-im-pc --tenant-id 100001 --organization-id 0 \
  --ownership-scope USER --user-id <owner-user-id> --environment production \
  --deployment-profile cloud --runtime-target browser
```

Without `--ownership-scope`, the command keeps the legacy derivation from `--organization-id`
(`0` = `TENANT`, non-zero = `ORGANIZATION`, never `USER`); that is why an organization-level
direct generation still names the organization id.

## 4. Start And Build Gate

- `dev`, `start`, `serve`, `build`, `package`, and `dist` `MUST` validate the
  selected profile file before spawning the runtime, compiler, or renderer.
- The validation `MUST` check: file exists, key present, value parses as a
  three-part JWT, and `app_id`, `tenant_id`, `organization_id`,
  `ownership_scope`, `environment`, `deployment_profile`, and `runtime_target`
  match the selected root and profile. An absent `ownership_scope` is the
  legacy derivation and is accepted only for a `TENANT` surface (§3.2.1).
- The validation `MUST` also check the lifetime: a permanent token (`exp: 0` or
  absent) passes, and a concrete `exp` that already elapsed fails with the claim
  that expired. `assertApplicationAccessToken` owns that decision, so every
  consumer applies the same rule.
- Every declared surface is covered, including a token-only documented root: a
  missing profile document fails, and the surface list itself is validated, so a
  newly added application type cannot ship without its token.
- The materialization declaration is the authoritative inventory of a
  repository's client application types: a repository that ships client
  artifacts `MUST` declare one surface per type, and a repository root that
  builds a packaged client artifact (the Web/Desktop shell) `MUST` declare its
  token-only `.env.<profile>` surface. The gate enforces every declared
  surface's matrix and its agreement with the owning manifest; it does not infer
  undeclared roots, because a repository may legitimately keep server-only or
  non-client roots outside the token matrix (`format: "none"` declares a
  server-only repository).
- A failure `MUST` be non-zero and name the failing app root, profile file,
  profile id, and the repair command
  `node <sdkwork-specs>/tools/materialize-client-env.mjs --root <repository>`.
- The gate `MUST` run in local development and CI. A bypass flag is forbidden.

### 4.1 Release And Local Commit Preflight

- Every `test`, `staging`, `demo`, and `production` deployment profile declared
  by `etc/sdkwork.deployment.config.json` `MUST` have a valid public application
  access token in every declared client surface.
- Packaging and deployment `MUST` fail before the build/deploy phase when a
  release profile token is missing, empty, or has mismatched
  `environment`/`deployment_profile`/`app_id` claims.
- The release preflight resolves each surface's anchor per §3.1.1 and packaging
  runs it with `--require-anchor`, so a multi-surface repository passes when
  every surface carries its own anchor and fails when any checked surface has
  none or still carries the committed placeholder.
- The reusable package and verify workflows run
  `scripts/check-release-access-token-env.mjs` immediately after
  `validate-config`. The check is not bypassable.
- A repository `MUST` provide a local pre-commit check equivalent to
  `node <sdkwork-specs>/tools/check-release-access-token-env.mjs --root .`;
  sdkwork-im ships it as `.githooks/pre-commit` and installs
  `core.hooksPath=.githooks` through `scripts/dev/install-git-hooks.mjs`.
  Other workspace modules install the shared hook with
  `node <sdkwork-specs>/tools/install-workspace-release-token-hooks.mjs
  --workspace <workspace-root>`.
- A local developer who has not installed the hook still runs
  `pnpm check:release-access-token` in the repository check lane.

## 5. Server Acceptance

- Server resolvers `MUST` treat an `alg:none`, `token_class:application` token as
  isolation-only input.
- Server resolvers `MUST NOT` require a persisted user session row for an
  application access token. They `MUST` resolve tenant, organization,
  application, environment, and deployment profile from the token claims and
  reject the token when those claims do not resolve to an enabled tenant
  application.
- The server `MUST` reject an application access token on any route whose
  auth mode is `dual-token`, `backend-admin`, `open-api`, `api-key`,
  `refresh-token`, or an internal/service profile.
- An application access token `MUST` never create a user session by itself. It
  only enables credential-entry bootstrap; the resulting session tokens are
  issued by IAM after the declared login flow.
- The server `MUST` reject a token whose `app_id`/`aud` does not resolve to an
  enabled tenant application for its `tenant_id` and `organization_id`.
- The resolver `MUST` project the isolation keys onto the credential's data
  scope: `tenant:<tenant_id>` for every application token,
  `organization:<organization_id>` for an organization-level token, and
  `user:<owner_user_id>` for a `USER` release. The projection matches a session
  credential's, so a data plane that filters by data scope isolates a
  tenant-level token to its tenant and an organization-level token to its
  organization (`API_SPEC.md` §10.4, `DATABASE_SPEC.md` §16). A tenant-level
  token `MUST NOT` carry an `organization:` entry.
- Production IAM `MUST NOT` trust `token_class:application` tokens for
  administrative operations (application register, provision, enable, or access
  credential issuance).

## 6. Generation And Validation Commands

```bash
# materialize one domain-selected OEM binding
node <sdkwork-specs>/tools/materialize-topology-env.mjs --root <repository> --oem-domain acme.example.com
node <sdkwork-specs>/tools/materialize-client-env.mjs --root <repository> --oem-domain acme.example.com

# verify the committed matrix without rewriting
node <sdkwork-specs>/tools/materialize-client-env.mjs --root <repository> --oem-domain acme.example.com --check
node <sdkwork-specs>/tools/check-oem-binding-standard.mjs --root <repository> --oem-domain acme.example.com
node <sdkwork-specs>/tools/check-app-access-token-env.mjs --root <repository> --oem-domain acme.example.com

# fail fast for test/staging/demo/production profiles
node <sdkwork-specs>/tools/check-release-access-token-env.mjs --root <repository> --oem-domain acme.example.com

# refresh the signed runtime credential through the selected domain's IAM server
node <sdkwork-specs>/tools/oem-access-token-refresh.mjs --root <repository> --oem-domain acme.example.com

# workspace-wide multi-module / multi-OEM generation (fast app discovery)
node <sdkwork-specs>/tools/oem-workspace-access-tokens.mjs --workspace <workspace-root> \
  --oem-domain acme.example.com --sync
node <sdkwork-specs>/tools/oem-workspace-access-tokens.mjs --workspace <workspace-root> --all-oems --stage public

# workspace adoption report
node <sdkwork-specs>/tools/audit-app-access-token-workspace.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/audit-client-surface-token-matrix.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/validate-access-token-files.mjs --workspace <workspace-root> --check

# adopt the token in client env configs / existing profile files
node <sdkwork-specs>/tools/adopt-app-access-token.mjs --workspace <workspace-root> --dry-run
node <sdkwork-specs>/tools/adopt-app-access-token-files.mjs --workspace <workspace-root> --dry-run
```

## 7. Checklist

- [ ] Every manifest-bearing `apps/*` root has all ten profile files.
- [ ] Every application type is covered, including the repository root's
  Web/Desktop `.env.<profile-id>` documents: no shipped artifact carries an
  empty `SDKWORK_ACCESS_TOKEN`.
- [ ] Every profile file carries exactly one non-empty `SDKWORK_ACCESS_TOKEN`.
- [ ] Every token is permanent (`exp: 0` or absent); only a deliberate rotation
  window carries a concrete future deadline, and no committed deadline elapsed.
- [ ] Every token matches its manifest identity and profile claims.
- [ ] Every token carries the installation's `ownership_scope`; `ORGANIZATION` names a non-zero
  organization and `USER` carries its owner's `user_id`.
- [ ] The token's level matches the deployment: tenant-level uses
  `organization_id=0` and keys isolation by `tenant_id`; organization-level uses
  the deployment's non-zero organization and keys isolation by that id.
- [ ] An OEM-enabled repository records `SDKWORK_OEM` and `SDKWORK_OEM_DOMAIN` as provenance in
  the resolved topology profile plus the binding digest, and no token names another OEM's anchor
  (`OEM_DEPLOYMENT_SPEC.md`).
- [ ] No session, auth, refresh, API-key, OAuth, or signing secret is committed.
- [ ] `dev`, `start`, and `build` fail closed when the selected token is absent.
- [ ] Generated files are deterministic and reviewed as a normal diff.
- [ ] A consumer that needs an application credential at runtime calls
  `appAccessTokens.create` (§8) instead of inventing a second issuance path.

## 8. Runtime Application Access Token Exchange

Status: **target path**. The committed `SDKWORK_ACCESS_TOKEN` profile matrix (§2–§6) stays valid and
is **deprecated** for new consumers; a repository migrates surface by surface once its runtime
can mint the credential it needs.

### 8.1 Why the committed token is not the runtime answer

The committed token is `alg:none` public material (§1, §5). It can only be produced at build time
from a deployment-injected anchor, so every new consumer must first be registered, have its anchor
materialized, and be rebuilt. It also carries no subject that could authorize anything: any client
can forge one. An application that needs a credential *for itself, for its organization, or for its
tenant*, obtained by a signed-in user at run time, therefore needs a signed credential and an
issuance endpoint.

### 8.2 Issuing endpoint

| Property | Value |
| --- | --- |
| Route | `POST /app/v3/api/iam/app_access_tokens` |
| Operation id | `appAccessTokens.create` |
| Auth mode | `dual-token` (authenticated user session) |
| Permission | `iam.app_tokens.create` (`app_user` baseline) |
| Success | HTTP `201` with `SdkWorkApiResponse.data.item` = `IamAppAccessToken` |
| Owner | `sdkwork-iam` (app-api) |
| SDK | `@sdkwork/iam-app-sdk` → `iam.appAccessTokens.create(body)` |

Request body (`IamAppAccessTokenCreateCommand`): at least one selector.

| Field | Meaning |
| --- | --- |
| `appId` | the installation's deploy application anchor (preferred: it is the identity the deployment plane publishes) |
| `installationId` | the IAM installation row (`tapp_…`) of the caller's tenant |
| `instanceKey` | the installation instance key of the caller's tenant |
| `environment` | exact installation lifecycle to initialize (`development`/`test`/`staging`/`demo`/`production`). Omitted means: the caller's session environment when the installation registered it, otherwise the installation's **only active** environment; anything ambiguous fails closed and names the registered rows |
| `ownershipScope` | release-scope **declaration** to be checked (`TENANT`/`ORGANIZATION`/`USER`); the installation decides and the value is immutable |

The tenant and the organization are **server-derived**. A body that supplies
`tenantId` or `organizationId` does not name a selector and `MUST` be ignored: the
installation decides the organization claim. On the app-api surface the client
context-selector guard rejects an `appId` request body key; a caller holding only
the deployment anchor `MUST` address the installation by its deterministic row id
`tapp_<tenant_id>_<organization_id>_<deployApplicationId>` through
`installationId` (or by `instanceKey`) and verify that the response `appId` equals
the requested anchor. `tools/oem-access-token-refresh.mjs` follows this path.

The response item (`IamAppAccessToken`) also reports the lifecycle the credential
was gated on (`environment`), so a client can cache it without re-decoding the JWT.

### 8.2.1 Three initialization paths

One endpoint serves the three ways an application factory needs to initialize a
credential. The installation's release scope selects the path, and the capability is
resolved **at that scope**, never from an aggregated session list:

| Path | Capability | Resolved at | Release declaration |
| --- | --- | --- | --- |
| Tenant admin | `iam.app_tokens.create` **or** `iam.app_tokens.admin` | tenant-scope bindings only | omit to inherit the installation (`TENANT` applications yield tenant-level credentials) |
| Organization member with the capability | `iam.app_tokens.admin` | that organization's bindings **plus** tenant bindings | omit to inherit (`ORGANIZATION`) |
| Application owner | none — ownership | n/a | omit to inherit (`USER`) |

The scope resolution is the security boundary: `resolve_session_scopes(..., None)` reads
tenant-scope bindings only, and `resolve_session_scopes(..., Some(organization))` adds that
organization's bindings. An organization grant therefore can never satisfy a tenant-level
exchange, and a tenant grant satisfies every organization of its tenant.

An omitted `ownershipScope` inherits the installation's release scope, so an application the
factory registers as `TENANT` (the deploy default) initializes as a **tenant-level** credential
with no extra input. An explicit declaration that disagrees with the installation `MUST` fail with
a conflict naming the value; the installation's scope is immutable
(`APPLICATION_IDENTITY_SPEC.md` §4.1 rule 3).

### 8.3 Entitlement matrix

The credential is issued only when the installation's release scope entitles the caller. The
caller's tenant always comes from its session, so a cross-tenant selector cannot resolve.

| Installation `ownership_scope` | Who may exchange | Enforcement |
| --- | --- | --- |
| `USER` | its owner when that owner is an open-platform developer, or any system developer; a plain member or another user never qualifies | system developer role `platform_developer` / `platform_super_admin`, or `installation.owner_user_id == session.user_id` AND active tenant role `open_platform_developer` |
| `ORGANIZATION` | a system developer, or an active member of that organization holding `iam.app_tokens.admin` **for that organization** | system developer role at tenant scope, or organization membership plus the organization-scoped `iam.app_tokens.admin` capability |
| `TENANT` | a system developer only: active tenant membership plus `platform_developer` / `platform_super_admin` at tenant scope and the `iam.app_tokens.create` or `iam.app_tokens.admin` capability | `iam_tenant_member` row plus role binding and capability resolved with tenant-scope bindings only |

Additional preconditions, all failing closed: the installation `MUST` be `enabled`; the selected
environment `MUST` have an `active` installation-environment row; the issued `permission_scope`
`MUST` be the intersection of the caller's session scopes and the installation's
effective access permissions. The effective set is the installation's explicit
`accessPermissions` union the expanded `accessPermissionGroups` resolved against the current
merged catalog (`PERMISSION_GROUP_SPEC.md` §5, §7). A group code is never copied into the token
`permission_scope`; an unknown, disabled-module, or retired group fails issuance closed instead
of contributing an empty expansion.

Baseline capability grants (IAM module catalog):

| Capability | Baseline holders | Resolved at |
| --- | --- | --- |
| `iam.app_tokens.create` | `platform_developer`, `open_platform_developer`; never `app_user` | tenant scope |
| `iam.app_tokens.admin` | `platform_developer`, `platform_super_admin` | tenant scope |
| `iam.app_tokens.admin` | `org_admin` (through its `iam.*` role grant) | the bound organization |

A deployment `MUST` not broaden these baselines implicitly: an organization grant applies only
where its binding is organization-scoped, because the entitlement check resolves the caller's
capabilities with the installation's organization.

### 8.4 Credential properties

- Signed with the tenant signing key (`alg` is never `none`); the subject is the installation's
  deploy application anchor, so `app_id`/`aud` name the deployment, not the IAM runtime app id.
- Claims: `accessToken`, `authToken`, `expiresAt`, `appId`, `installationId`,
  `organizationId`, `ownershipScope`, `environment`, `sessionId`.
- The `environment` claim is the coarse session-plane value (`Dev`/`Test`/`Prod`) while the
  installation gate runs against the exact lifecycle key; `staging` and `demo` installations
  therefore carry the `Prod` claim, consistent with the rest of IAM.
- Session-class: **one hour** TTL, persisted as a revocable session, audited like any other IAM
  issuance. It is not the §2 public token and `MUST NOT` be committed to a profile file.
- Each issuance writes one `iam_audit_event` (action `iam.app_access_token.created`, resource
  `iam_application_installation`, actor the calling user, detail carrying the anchor, release
  scope, lifecycle, and session id — never the credential or its hash). A failed audit write
  `MUST` return an error instead of handing out an unaudited credential; the already-persisted
  session then carries no disclosed token and expires with the TTL.
- It authorizes the same operations a session of that installation authorizes — bounded by the
  intersection above — so a consumer can call app-api and backend-api surfaces with
  `Access-Token`/`Authorization: Bearer`.
- It `MUST NOT` be used to issue further credentials, register or provision installations, or
  obtain another application's credential.

### 8.5 Client libraries

- `@sdkwork/iam-app-sdk` exposes the typed call:
  `iam.appAccessTokens.create({ appId, environment?, ownershipScope? }) => IamAppAccessToken`.
- `sdkwork-deployments` ships `sdkwork-deploy-app-token`, the deploy-side library that resolves a
  caller-facing selector (slug / uuid / anchor) inside the caller's tenant and then performs the
  exchange: `DeployAppTokenService::issue(tenant_id, session, request)`, with
  `AppTokenRequest::with_environment(...)` for the lifecycle hint. It reads only `deploy_app`,
  never signs, and never caches or widens a credential.

### 8.6 Migration from the committed token

1. Keep the committed matrix until every consumer of a surface can exchange at runtime; the two
   paths coexist (no profile file changes are required by this section).
2. A consumer replaces `SDKWORK_ACCESS_TOKEN` reads with an exchange call bound to its logged-in
   session, and keeps the committed token only for the pre-login isolation route (§5).
3. A consumer that only ever calls during a user session `MAY` drop the committed token once its
   surface matrix is migrated; removal is a per-repository decision, not a platform cut-over.

### 8.7 App factory flow

The exchange is the last step of the application factory
(`APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §11); all three steps exist today and no committed token
is involved on this path:

| Step | Owner | Operation |
| --- | --- | --- |
| 1. Register the application | deploy | `POST /app/v3/api/apps` — `ownerType` defaults to `TENANT`; a user-created application is `USER` with the caller as `user_id` |
| 2. Provision the installation | deploy → IAM | `POST /backend/v3/api/apps/{appId}/identity_provision` (automatic on create) writes `iam_application_installation` with the application's `ownershipScope`/`ownerUserId` and its lifecycle environment rows |
| 3. Initialize the credential | IAM | `POST /app/v3/api/iam/app_access_tokens` — developer (admin, default `TENANT`) or the owner/member (8.3) |

Operationally: a developer registers an application and initializes a tenant-level credential with
no extra input; a signed-in user registers an application (it becomes a `USER` installation owned
by that user) and initializes its credential as its owner. Both use the same endpoint, and neither
needs a deployment-injected static token.

```bash
# Verify the contract after touching the endpoint or its schemas
node <sdkwork-specs>/tools/check-api-operation-patterns.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/check-api-response-envelope.mjs --workspace <workspace-root>
```

### 8.8 Rule flow

Normative order. A step runs only when every earlier step passed; a failure stops the flow with
the stated class and no credential is issued.

| # | Step | Rule | Failure |
| --- | --- | --- | --- |
| 0 | Transport auth | `dual-token` only: a session `Access-Token` + `Authorization: Bearer`. The `alg:none` public isolation token (§5) is never accepted here | 401 |
| 1 | Route capability | the session must hold `iam.app_tokens.create` (entry capability). `iam.app_tokens.admin` broadens *which installations* are reachable; it does not replace the entry capability | 403 |
| 2 | Throttle | one bucket per `(tenant, user)` from the IAM rate-limit window; a limiter storage failure fails closed | 429 / 503 |
| 3 | Session actor | tenant, user, session organization, environment, deployment mode. A bootstrap/system actor is refused | 401 |
| 4 | Body | at least one of `appId` / `installationId` / `instanceKey`; `ownershipScope` ∈ {TENANT, ORGANIZATION, USER} when present; `environment` optional | 400 |
| 5 | Installation resolution | resolved **within the caller's tenant** by anchor → installation row → instance key. Another tenant's row is indistinguishable from a missing one | 404 |
| 6 | Installation state | `status = enabled`; a `USER` installation must carry its owner | 409 |
| 7 | Release-scope entitlement | `USER`: system developer (`platform_developer` / `platform_super_admin`) or the owner holding `open_platform_developer`. `TENANT`: system developer role + (`iam.app_tokens.create` or `iam.app_tokens.admin`) resolved from **tenant-scope bindings only**. `ORGANIZATION`: system developer, or active membership of that organization + `iam.app_tokens.admin` resolved **for that organization** | 403 |
| 8 | Scope declaration | omitted → inherit the installation's scope; explicit → must equal it (the installation is immutable) | 409 |
| 9 | Environment | explicit `environment` must be a registered `active` lifecycle; omitted → session environment when registered, else the installation's only `active` environment, else refuse and list the rows | 409 |
| 10 | Issuance | tenant signing key; `app_id`/`aud` = deploy application anchor; `permission_scope` = caller scopes ∩ installation effective access scope (`accessPermissions` ∪ expanded `accessPermissionGroups`); `organization_id` from the installation; `ownership_scope` from the installation; `environment` claim from the lifecycle; **1 h** TTL; session persisted | 500 |
| 11 | Audit | one `iam_audit_event` (`iam.app_access_token.created`); failure refuses to disclose the token | 500 |
| 12 | Response | `201` `data.item` = `IamAppAccessToken` | — |

Invariants of the issued credential:

- it names the deployment (`app_id`/`aud` = anchor), never the IAM runtime app id;
- its permissions are the intersection above, so it can never exceed the caller;
- `USER` credentials are issued to the owner's user id and nobody else's;
- it cannot mint further credentials, register or provision installations, or read another
  application's credential. Chaining is prevented by the permission intersection: an installation
  `MUST NOT` list `iam.app_tokens.create` or `iam.app_tokens.admin` in its
  `backend.accessTokenPermissionScope`, so no credential it issues can satisfy step 1 of §8.8;
- it is revocable as a session and expires in one hour; callers should cache until `expiresAt`.

Regression entry points (implementation):

| Concern | Where |
| --- | --- |
| capability/entitlement matrix, scope declaration, environment choice | `sdkwork-iam-web-adapter/src/app_token_exchange.rs` |
| installation resolution, issuance, signing-key and session persistence | `sdkwork-iam-web-adapter/src/access_token_issue.rs` |
| route capability + auth mode | `sdkwork-routes-iam-app-api/src/manifest.rs` |
| session guard, throttle, HTTP mapping | `sdkwork-routes-iam-app-api/src/handlers.rs` |
| deploy-side selector resolution and exchange | `sdkwork-deployments/crates/sdkwork-deploy-app-token` |

### 8.9 Self-published (USER) modules and OEM domains

A module that lets its own users publish their own application does not commit
the user's identity into the shared profile matrix. The rules:

- The registration actor decides ownership: the system developer (`developer`) or admin creates
  `TENANT` applications, an organization-scoped admin creates `ORGANIZATION` applications, and
  the open-platform developer (`open_developer`) creates `USER` applications associated with its
  own user id (`APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §14). A plain user session is not a
  developer credential lane. The registrar never invents the owner; Deploy derives it from the
  caller and IAM validates it against the installation.
- A `USER` public token carries the owner's positive decimal user id in
  `user_id`; it is generated for that user's build/publish, not for the
  repository's committed tenant identity. `register-module.mjs --auth open-developer`
  (the open-platform developer lane) therefore defaults to no anchor write and no
  shared materialization; an explicit `--materialize-user` writes
  `ownershipScope=USER` + `ownerUserId=<id>` and regenerates the profiles for that
  local build.
- An `ORGANIZATION` token carries the non-zero `organization_id` and
  `ownership_scope=ORGANIZATION`; the server projection is
  `organization:<id>`, not `tenant:<id>`. A tenant-level token never authorizes an
  organization installation, and the reverse also fails.
- The anchor remains the deploy application anchor (`app_id`/`aud`) in every
  mode. Changing the deployment API domain or OEM domain suffix is
  configuration only and `MUST NOT` rewrite an existing anchor or token.
- OEM initialization (`--api-domain`, `--domain-suffix`/`--domain-pattern`,
  `--brand`, `--oem-config`) is one run of the same command per module. The
  resulting anchors are recorded in the authored env layer; the public token is
  materialized from them and verified by the token gates.

## 9. Workspace-Wide OEM Token Generation

`tools/oem-workspace-access-tokens.mjs` is the standard workspace-level
orchestrator for generating access tokens for every module that declares a
selected OEM binding. It composes the canonical tools; it does not implement a
second token generator.

### 9.1 Selection And Inputs

- The workspace is passed with `--workspace <root>` (default: the parent of
  `sdkwork-specs`). OEM selection is explicit only: `--oem-domain <domain>`
  (repeatable or comma-separated) or `SDKWORK_OEM_DOMAIN` for one domain. The
  catalog `default` is never an implicit token-generation selector.
- `--all-oems` enumerates every release-enabled binding declared by each
  module's own `etc/oem/oem.catalog.json` and generates each binding by its
  normalized `brand.primaryDomain`. It is an explicit fan-out over configured
  domains, not a fallback to `default`; staged bindings
  (`release.enabled=false`) are skipped and reported as `binding-staged`.
- Different modules own different OEM sets. For an explicit domain a module
  whose catalog does not declare that domain is skipped and reported; a domain
  declared by no discovered module fails planning. A selected module binding
  that is staged, lacks the requested environment, or has no `iamBaseUrl`
  fails its task without poisoning other modules.
- Token-bearing single-identity modules (no `etc/oem` catalog but a
  `etc/client-env.materialization.json` with token-bearing client surfaces) are
  covered by `--all-oems` or `--include-single-identity`: they become
  `single-identity` tasks whose `public`/`check` stages use the canonical
  no-OEM topology and client-env materializers. `register` and `runtime` are
  reported as skipped (`single-identity-no-oem-binding`) because an OEM binding
  is their endpoint and developer-profile authority. Non-token single-identity
  modules are reported as `no-token-surfaces`.
- Developer credentials come only from the domain-isolated local profile
  (`~/.sdkwork/iam-bootstrap/<domain>/<profile>.json`, resolved through the
  shared developer loader; `SDKWORK_IAM_BOOTSTRAP_PROFILE_DIR` may relocate the
  root). Flat profiles, sibling-domain directories, and ambient cross-domain
  credentials are never accepted. The profile is required for the `runtime`
  stage and for a non-dry-run `register` stage; it is not required for the
  `public`, `check`, or dry-run `register` stages.
- When that profile is missing or its login is rejected, a non-dry-run
  `register`/`runtime` run automatically invokes the domain developer recovery
  (`tools/oem-developer-recovery.mjs`: passwordless SSH to
  `ubuntu@api.<primaryDomain>`, create/repair the system developer and grant its
  roles through the deployment-local `iam-account`, write the 0600 domain
  profile, verify login) and retries the failed step once. `--no-developer-recovery`
  disables the automatic path; a recovery failure fails the task and keeps the
  original cause in the error. Dry runs and injected test loaders never open SSH.
- The developer bootstrap credential targets the selected OEM cluster's gateway
  installation: when the workspace contains `sdkwork-api-cloud-gateway`, its
  binding for each selected domain supplies the default `developerAppId` from
  `repository.deployApplicationId` (or the
  `sdkwork-api-cloud-gateway` surface anchor); `--developer-app-id` or
  `SDKWORK_IAM_BOOTSTRAP_APP_ID` overrides it. The gateway binding is consulted
  even when `--module` narrows the task scan to other modules, so one OEM
  configuration plus its local developer profile drives every module without a
  per-module installation anchor. A missing explicit override falls back to the
  task binding's repository/surface anchor, then `sdkwork-iam`.
- `--environment` defaults to `production`; `--deployment-profile` defaults to
  `cloud` for profile-stem context. `--module` narrows the scan, `--app`
  targets one or more applications (module-qualified root, bare app root, app
  key/name, or surface id), `--surface` narrows runtime surfaces, and
  `--developer-profile` selects the file stem inside each domain directory.
  `--app` restricts registration (`--only`), public carrier materialization,
  runtime token issuance, and checking to the selected applications; an app
  selector that matches no discovered module fails instead of silently doing
  nothing.

### 9.2 Fast Discovery And Performance

- Discovery is one shallow pass: list `sdkwork-*` directories at the workspace
  root, read each module's root `agent.app.config.json`, list only its `apps`
  directory for `apps/*/agent.app.config.json`, and read each module's
  `etc/oem/oem.catalog.json`. The scan `MUST NOT` recursively walk source
  trees, `node_modules`, build output, or repository internals. Manifest and
  catalog files are read once per run and shared through an in-memory JSON
  cache.
- `--discover` (alias `--list-apps`) reports the inventory (module, app roots,
  manifest facts, catalog keys, materialization surfaces, undeclared client
  app roots) without network calls, token writes, or developer credentials. A
  full workspace discovery `SHOULD` stay interactive (< a few seconds on a
  developer workstation); implementations must avoid per-module child
  processes and repeated directory scans.
- `--coverage` (alias `--audit-coverage`) is the read-only workspace coverage
  audit. It reports every module and app-root count, flags every manifest-bearing
  `apps/*` root that is missing from
  `etc/client-env.materialization.json` (`undeclared-app-surface`), verifies
  each release-enabled OEM binding declares an anchor for every token-bearing
  surface, verifies each domain-named surface-config set (manifest identity,
  exact file list, binding digest; `--coverage-deep` additionally verifies
  every file hash), and summarizes the public token matrix. A newly added
  module or `apps/*` application is discovered automatically on the next run;
  once its materialization surface and OEM anchors are declared, it is covered
  by token generation with no tool code or registry edit. An undeclared app
  root fails coverage so development cannot silently ship an uncovered app.
- Planning builds the deterministic `(module, OEM domain)` task graph once and
  sorts it by module name then normalized domain. Modules are processed with
  bounded concurrency (`--concurrency`, default `min(8, max(2, cpus/2))`).
  Different OEM domains of the same module are serialized because the canonical
  runtime carrier is single-OEM at a time while each domain keeps its own
  domain-named surface-config set.
- For the `register` and `runtime` stages one developer credential pair
  (Deploy app-api pair plus IAM management session pair) is minted per
  `(domain, environment, iam/deploy origin, tenant, organization, developer)`
  by the canonical bootstrap chain and reused across modules that share that
  OEM server, so an N-module sync does not repeat the login round trips.
  Ambient credential variables in the caller's process environment are
  stripped from the per-task registration environment and replaced with the
  selected domain's minted pair; they can never leak into another OEM's task.
  Per-module or per-domain failures are aggregated in the report; other tasks
  continue unless `--fail-fast` is given. The process exits non-zero when any
  task or module failed.

### 9.3 Stages And Isolation

The stage order for one task is `register` → `public` → `check` → `runtime`;
callers select stages with repeatable/comma
`--stage <register|public|runtime|check>` (default `public`; `--sync`/`--stage
all` means `register,public,runtime`; `--check` means `check`). `--dry-run`
performs validation and planning without file writes or HTTP requests.

- `register`: ensures the selected module's Deploy applications and IAM
  installations/environments exist in the selected OEM's own cluster and writes
  returned anchors only into that module's selected OEM binding. The selected
  binding is the anchor authority: when it already records a repository or
  surface `deployApplicationId`/`deployApplicationUuid`, registration adopts that
  exact Deploy application row (by its UUID) instead of resolving the base
  manifest slug again, so a repeated run or a second OEM in the same tenant
  cannot collide with another OEM's same-slug application. A recorded UUID that
  the Deploy API cannot return fails closed until the binding is reconciled. It runs the
  standard `register-module.mjs` cluster/registration flow with `--auth
  developer` and the domain-local developer credential; for an all-module
  workspace sync it opts in to server-only roots, supplies `iam:self` as the
  fallback permission scope where a manifest declares none, and enables the
  standard guarded `fixAppTypes`/`repairAppKind` corrections so a single OEM
  configuration works across modules without per-module flags. Registration
  reads the selected binding before newly added surface anchors exist (the
  binding's token-surface completeness is validated after anchors are written),
  so adding an `apps/*` manifest plus its `etc/client-env.materialization.json`
  surface is enough to onboard the new app through `--stage register` for each
  OEM; the subsequent `public` stage materializes its tokens. Registration
  promotes each created/reused Deploy application from `DRAFT`/`PAUSED` to
  `ACTIVE` through `apps.activate` (unless `--no-activate-apps` is explicit),
  because application admission rejects authenticated calls for non-ACTIVE
  applications; registration remains idempotent (reuse by slug/anchor), never
  opens a database, and never writes another OEM binding.
- `public`: materializes the OEM build context for the selected module and
  domain through `oem-build-context.mjs` (topology profile, canonical client
  carrier files, and the domain-named surface-config set). The public
  `alg:none` token is produced only by the canonical generator from the
  binding's own anchors; the stage never edits another OEM's domain-named
  files and is idempotent. It requires no developer.
- `runtime`: refreshes signed runtime tokens through the module binding's own
  `environments.<environment>.iamBaseUrl` and
  `cluster.tokenIssuer.appAccessTokenPath` using the canonical refresh flow.
  A workspace run issues one credential per token-bearing surface inside the
  IAM app-api throttle bucket, so the deployment MUST size that bucket for the
  sync: the gateway bundles ship
  `SDKWORK_IAM_RATE_LIMIT_MAX_REQUESTS=1000` and
  `SDKWORK_IAM_RATE_LIMIT_WINDOW_SECONDS=60`, which is also the IAM app-api
  default. A smaller configured bucket fails the sync with HTTP 429 after the
  refresher exhausts its `Retry-After`/backoff retries.
  It addresses each target installation by its deterministic
  `installationId` (`tapp_<tenant>_<organization>_<anchor>`) and verifies the
  returned `appId` matches the binding surface anchor. Output is written as 0600
  private records under the domain-isolated private directory outside every
  checkout; it never rewrites the committed public matrix. A refresh call that
  fails returns a task failure and no token value is ever logged or written into
  a report.
- `check`: read-only verification for the selected module and domain. The
  single canonical topology/client carrier can record only one OEM at a time,
  so a domain whose canonical carrier belongs to another OEM verifies its
  complete domain-named surface-config set (manifest identity, binding digest,
  exact file list, hashes) without requiring canonical carrier equality; when
  the canonical carrier records the selected OEM, the full build context is
  verified. It writes nothing and requires no developer.
- Public-token and check stages `MUST NOT` consume developer credentials;
  runtime-token generation `MUST NOT` replace or bypass the public-token gates.
  A non-dry-run `register` stage runs before `public` so materialization picks
  up any newly written anchors in the same command.

### 9.4 Report And Safety

`--report <file>` and `--json` emit a deterministic report containing module
name, domain, OEM key, binding digest, stage outcomes, operation counts,
developer profile path, private output directory, registration entry ids/status/
public anchors, and error messages. Reports `MUST NOT` contain access tokens,
auth tokens, passwords, or any developer credential; `--json`/stdout likewise
never prints token values. Registration stage entries are projected to the safe
fields (`id`, `status`, `deployApplicationId`, error text) before reporting.

Regression coverage: `tools/oem-workspace-access-tokens.test.mjs` proves fast
manifest-only discovery, explicit-domain and `--all-oems` planning, staged and
unknown-domain rejection, developer-driven registration with reused credential
pairs, session reuse across modules, dry-run behavior, secret-free reports,
coverage-level rejection of undeclared new apps, automatic discovery/planning
of a newly added independent module and its apps, app-scoped selection, and
token-bearing single-identity coverage.

## 10. Deployment-Local Initial Access Token And Developer Initialization

Every SDKWork Docker deployment (both `standalone` and `cloud` deployment
profiles) `MUST` ship the server-only credential initialization commands in its
install bundle; they are operations commands on the deployment host, not HTTP
routes.

- The bundle ships `app-access-token` beside `deploy.sh` (wrapping the
  canonical `tools/app-access-token.mjs`). It resolves deployment defaults from
  the bundle's `env/<environment>.env` and `oem/<environment>.env`, reads
  `--environment` (default `production`) and `--deployment-profile`
  (`standalone` or `cloud`; default `cloud` when neither the flag nor the bundle
  env declares one), and generates the public application access token for a
  selected application anchor with:
  - `TENANT` scope (default): `organization_id=0`, `login_scope=TENANT`,
    `ownership_scope=TENANT`. A bundle's configured organization id is not
    applied unless organization-level generation is requested explicitly;
  - `ORGANIZATION` scope: non-zero `organization_id`, `login_scope=ORGANIZATION`,
    `ownership_scope=ORGANIZATION` (`--organization-id <id>` and/or
    `--scope organization`; when `--scope organization` names no id the bundle's
    non-zero organization id may supply it, and a zero/absent id fails closed).
  The command is deterministic, supports `--app-id`, `--tenant-id`,
  `--organization-id`, `--scope`, `--ownership-scope`, `--environment`,
  `--deployment-profile`, `--runtime-target`, `--permission-scope`, and
  `decode`/`verify`; it prints only the public token or its claims and never a
  secret. Missing or contradictory scope input fails closed. It uses the same
  canonical generator as the committed profile matrix; no deployment-local token
  format is allowed.
- The bundle ships the server-only `iam-account` adapter for the canonical
  account operator. A deployment initializes the canonical system accounts
  (§6.3 of `IAM_APPLICATION_BOOTSTRAP_SPEC.md`) and the system developer
  (`developer`, role `platform_developer` plus `app_user`) against the default
  tenant; repeated runs are idempotent and never replace an existing password
  unless `reset-password` is explicit.
- When a workspace initializer (`tools/oem-workspace-access-tokens.mjs` and
  `tools/oem-access-token-refresh.mjs`/registration) cannot use its
  domain-local developer profile because the profile is missing or its
  credentials were rejected, it recovers through passwordless SSH to the
  selected OEM deployment host `ubuntu@api.<brand.primaryDomain>`
  (`tools/oem-developer-recovery.mjs`): run the server-local `iam-account`
  command to create/repair the system developer and grant its roles, or reset
  the developer password through the governed command, then write the resulting
  credential only to the 0600 domain-local profile
  `~/.sdkwork/iam-bootstrap/<domain>/<environment>.json`. The workspace
  initializer performs this automatically for `register` and `runtime` (disable
  with `--no-developer-recovery`). The recovery path `MUST NOT` print passwords
  or tokens, `MUST` fail closed on an unreachable host or missing permission,
  and `MUST NOT` use another domain's profile or a local fixture.
- Recovery authenticates the server-local account command with the deployment's
  configured administrator credential first, then with the operator's
  domain-local `admin.json` recovery credential (0600) when one exists. When
  neither is accepted, it resets the canonical `admin` password through the
  deployment's own account command and writes the new credential only to that
  domain-local `admin.json`; the value is never printed, logged, committed, or
  packaged. The recovered system developer remains the only credential written
  to the developer profile.
- When a signed runtime access token is required and no initialized
  TENANT-level developer token exists, the initializer `MUST` establish the
  system developer login through the deployment's own IAM authority
  (`POST /app/v3/api/auth/sessions` after the bootstrap credential chain) using
  the default tenant and `organization_id=0`, then call
  `appAccessTokens.create` (or the deployment-local `app-access-token` command
  for the public isolation token) for each application. TENANT and
  ORGANIZATION installation scopes are both supported by the same path; the
  installation's release scope decides the issued `organization_id` and
  `ownership_scope`, with `TENANT` (`organization_id=0`) the default.
- The workspace initializer `tools/oem-workspace-access-tokens.mjs` is the
  canonical per-application initialization script for every module: its
  `register` stage ensures each application installation exists in the selected
  OEM cluster, its `public` stage materializes every declared surface's env
  carrier files for both `standalone` and `cloud` profiles, and its `runtime`
  stage issues one signed runtime token per anchored application surface. A
  profile owned by an approved app-local generator (`excludeProfiles`,
  `APP_RUNTIME_ENV_SPEC.md` §3.1) `MUST` be refreshed from the selected OEM's
  materialized topology in the same module initialization run, so no
  application env file or access token remains bound to another OEM.
- All bundle credential files (`iam-account`, `app-access-token`, `ops/*`) are
  installed server-side only, never exposed through HTTP/CGI/an agent tool, and
  never placed in a client artifact.
