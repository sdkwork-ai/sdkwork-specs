# IAM Domain Standard

- Version: 1.6
- Scope: tenant, organization, user, authentication, authorization, sessions, devices, MFA, API keys, security events, audit events
- Related: `OPEN_LIBS_SPEC.md`, `API_SPEC.md`, `WEB_FRAMEWORK_SPEC.md`, `IAM_LOGIN_INTEGRATION_SPEC.md`, `IAM_SSO_SPEC.md`, `PERMISSION_STANDARD_SPEC.md`, `PERMISSION_GROUP_SPEC.md`, `IAM_MODULE_MANIFEST_SPEC.md`, `DATABASE_SPEC.md`, `SECURITY_SPEC.md`, `SDK_SPEC.md`, `MODULE_SPEC.md`, `DEPLOYMENT_SPEC.md`, `PRIVACY_SPEC.md`

IAM is the foundational domain for every SDKWork application. It owns the reusable user system, login/session system, tenant and organization isolation model, authorization model, security posture, and the token-derived context that lets standalone and cloud deployments expose the same application behavior.

The canonical domain name is `iam`. New database tables, API tags, SDK namespaces, service facades, module names, events, permissions, and documentation `MUST NOT` use vague names such as `identity` for this domain.

For product-app integration of login, registration, AuthGate, logout clearing, generated app SDK token wiring, Tauri boundaries, and Rust AppContext validation, use `IAM_LOGIN_INTEGRATION_SPEC.md`. This file defines the IAM domain contract; `IAM_LOGIN_INTEGRATION_SPEC.md` defines the standard integration path.

For the per-application switch between the application's integrated IAM login and a trusted central SSO authority, its SSO login domain, shared authentication with independent application sessions, and the management UI contract, use `IAM_SSO_SPEC.md`.

## 1. Domain Boundary

IAM owns:

- Tenant lifecycle, tenant settings, tenant membership, and tenant-level isolation.
- Organization tree, organization membership, departments, and organization-scoped role assignment.
- User accounts, profiles, identities, credentials, preferences, status, and lifecycle.
- Auth sessions, refresh/logout, current session, device sessions, OAuth sessions, password reset, MFA, passkeys, and device authorization. Verification-code delivery and verification are consumed by IAM flows but owned by messaging.
- Roles, permissions, policies, assignments, data scopes, permission scopes, and authorization hints.
- API keys, service accounts, devices, security events, audit events, and sensitive IAM operational logs.
- AppContext and ShardingContext derivation from verified `auth_token` and `access_token`.

IAM does not own:

- Product-specific profile fields beyond generic metadata.
- Billing entitlement or subscription state.
- Content/resource ownership beyond generic owner references and authorization claims.
- Native host secret storage internals.
- Product-specific permission catalogs outside their registered permission codes.
- Product permission and role seed catalogs must be declared through IMF manifests (`IAM_MODULE_MANIFEST_SPEC.md`) and materialized by `sdkwork-iam-module-registry`; `sdkwork-iam-bootstrap` owns only `iam-kernel` catalog seeds.

## 2. Canonical Package Boundary

Reusable IAM modules use layered packages so each application can switch generated SDK clients without copying business logic.

| Layer | Canonical package | Responsibility |
| --- | --- | --- |
| Contracts | `@sdkwork/iam-contracts` | Standard constants, route contracts, table names, token headers, AppContext, ShardingContext |
| SDK ports | `@sdkwork/iam-sdk-ports` | Generated app/backend SDK client shapes without importing app-specific SDK packages |
| Service | `@sdkwork/iam-service` | Framework-independent IAM business facade over injected SDK clients |
| Runtime | `@sdkwork/iam-runtime` | Environment/deployment config, token store, context store, auth header provider |
| React | `@sdkwork/iam-react` | React provider and hooks over the IAM runtime |
| Rust IAM context | `sdkwork_iam_context_service` | Local/private Rust IAM context and token parity contracts |
| Rust app-api route | `sdkwork_routes_iam_app_api` | Local/private Rust app-api route contract parity with Java app APIs |
| Rust backend-api route | `sdkwork_routes_iam_backend_api` | Rust backend-api route contract parity with Java backend APIs across standalone/cloud profiles |
| Rust open-api route | `sdkwork_routes_iam_open_api` | Rust open-api route contract parity when IAM exposes public integration APIs |
| Rust SQLx directory repository | `sdkwork_iam_directory_repository_sqlx` | Rust SQL migration and persistence contract |
| Rust Tauri host | `sdkwork_iam_tauri_host` | Tauri host adapter boundary for standalone IAM |

### 2.1 Repository And SDK Ownership

IAM domain code, IMF registry, database module, HTTP/RPC authorities, and generated SDK families `MUST` live in the `sdkwork-iam` repository. `sdkwork-appbase` `MUST NOT` host IAM crates, IAM TypeScript packages, IAM database assets, or IAM SDK families.

| Artifact | Owner repository | Canonical name |
| --- | --- | --- |
| App SDK family | `sdkwork-iam` | `sdkwork-iam-app-sdk` / `@sdkwork/iam-app-sdk` |
| Backend SDK family | `sdkwork-iam` | `sdkwork-iam-backend-sdk` / `@sdkwork/iam-backend-sdk` |
| Open SDK family | `sdkwork-iam` | `sdkwork-iam-open-sdk` / `@sdkwork/iam-open-sdk` |
| App API authority | `sdkwork-iam` | `sdkwork-iam-app-api` |
| Backend API authority | `sdkwork-iam` | `sdkwork-iam-backend-api` |
| Open API authority | `sdkwork-iam` | `sdkwork-iam-open-api` |

Consumer applications integrate IAM through `sdkwork-iam` crates, packages, and generated SDK clients. They consume `sdkwork-appbase` only for platform shell, runtime bootstrap, i18n, and other non-IAM foundation capabilities.

Rules:

- UI components call IAM through `UI -> service -> injected generated SDK client`.
- Service packages receive `appClient` and optional `backendClient` as ports.
- Runtime/bootstrap creates the concrete SDK clients for each lifecycle
  environment, deployment profile, and runtime target.
- App SDK constructors may differ by application, but injected method surfaces `MUST` remain resource-oriented and stable.
- Reusable UI IAM capability work belongs in `apps/sdkwork-iam-pc/packages/` and cross-architecture IAM packages in `apps/sdkwork-iam-common/packages/`; do not introduce compatibility package roots outside the canonical IAM boundary.
- Dependency direction is consumer-to-IAM only. IAM authored code, tests, manifests, and runtime configuration `MUST NOT` enumerate consumer application IDs, repository paths, application-specific environment keys, route files, or source layouts. Consumer-specific integration and topology tests belong to the consuming repository.
- IAM accepts consumer identity and application-root facts only through generic public contracts such as `agent.app.config.json`, `SDKWORK_APP_ROOT`, generated SDK facades, assembly contributions, context contracts, and documented adapter exports. A consumer may map its application-specific configuration to those contracts at its own composition boundary.

## 3. Core Model

| Entity | Table | API resource |
| --- | --- | --- |
| Tenant | `iam_tenant` | `/iam/tenants` |
| Tenant member | `iam_tenant_member` | `/iam/tenants/current/members` |
| Tenant signing key | `iam_tenant_signing_key` | backend management only |
| Organization | `iam_organization` | `/iam/organizations` |
| Organization membership | `iam_organization_membership` | `/iam/organizations/{organizationId}/memberships` |
| User | `iam_user` | `/iam/users` |
| User identity | `iam_user_identity` | `/iam/users/{userId}/identities` |
| Credential | `iam_credential` | credential management only |
| Session | `iam_session` | `/auth/sessions` |
| MFA factor | `iam_mfa_factor` | `/iam/users/{userId}/mfa_factors` when exposed |
| Device | `iam_device` | `/iam/users/{userId}/devices` when exposed |
| Role | `iam_role` | `/iam/roles` |
| Permission | `iam_permission` | `/iam/permissions` |
| Policy | `iam_policy` | `/iam/policies` |
| Role permission | `iam_role_permission` | `/iam/roles/{roleId}/permissions` |
| Role binding | `iam_role_binding` | `/iam/role_bindings` |
| API key | `iam_api_key` | `/iam/api_keys` |
| Security event | `iam_security_event` | `/iam/security_events` |
| Audit event | `iam_audit_event` | `/iam/audit_events` |
| Application template | `iam_application_template` | `/iam/applications/register` |
| Application template package | `iam_application_template_package` | projected from manifest packages |
| Installation | `iam_application_installation` | `/iam/installations` |

Minimum shared IAM persistence contract:

```text
iam_tenant
iam_tenant_member
iam_tenant_signing_key
iam_organization
iam_organization_membership
iam_user
iam_user_identity
iam_credential
iam_session
iam_mfa_factor
iam_device
iam_role
iam_permission
iam_policy
iam_role_permission
iam_role_binding
iam_api_key
iam_security_event
iam_audit_event
iam_application_template
iam_application_template_package
iam_application_installation
```

Rules:

- All IAM tables `MUST` use the `iam_` prefix and follow `DATABASE_SPEC.md`.
- Java and Rust schemas across standalone/cloud profiles `MUST` preserve the
  same logical table names, IDs, isolation fields, token hash fields, status
  semantics, and audit fields.
- Authoritative Java and Rust IAM persistence `MUST` use the PostgreSQL physical profile from `DATABASE_SPEC.md`. SQLite may store only a declared client-local IAM projection/cache; it is never the authority for users, memberships, sessions, signing keys, roles, permissions, applications, or audit events.
- `iam_user` or the canonical tenant membership relation `MUST` provide the user's tenant binding used by login. Login implementations `MUST NOT` invent tenant ids from usernames, emails, request bodies, headers, or local default values.
- `iam_organization_membership` `MUST` provide the organization memberships used by login organization selection and authorization. A missing organization membership means tenant-level login only; it does not authorize organization-scoped data.
- `iam_session` `MUST` store token hashes, context fields, sharding fields, data scope, permission scope, expiry, revocation, and audit timestamps.
- Application registration, installation provisioning, enablement, and bootstrap access credential issuance `MUST` follow `IAM_APPLICATION_BOOTSTRAP_SPEC.md`. Do not introduce `plus_*`, `studio_*`, or a separate IAM deployment table for this flow. Application identity, the deploy-application anchor, and access-token `app_id` binding follow `APPLICATION_IDENTITY_SPEC.md`.
- An installation (`iam_application_installation`) `MUST` carry its release scope as `ownership_scope` (`TENANT` | `ORGANIZATION` | `USER`, default `TENANT`) together with the isolation key of that scope, and the database `MUST` enforce the scope/pointer agreement: `TENANT` and `USER` keep `organization_id = 0`, `ORGANIZATION` requires a non-zero `organization_id`, and `USER` requires `owner_user_id`. `APPLICATION_IDENTITY_SPEC.md` §4.1 defines the vocabulary, the isolation keys, and the immutability rule; token issuance `MUST` read the scope from this row and `MUST NOT` accept it from the request.
- `iam_session` `MUST` record the `ownership_scope` of the installation a session was issued for, so the resolver projects the scope it authorized against instead of re-deriving it from `login_scope`.
- Tenant token signing material `MUST` be tenant-bound. Implementations may store encrypted HMAC secrets, tenant key references, or asymmetric key metadata in `iam_tenant_signing_key`, but every active signing key `MUST` resolve to exactly one tenant and key id (`kid`).
- `iam_tenant` `MUST` carry a lifecycle status (`active`, `suspended`, `disabled`, `terminated`, or an equivalent registered set). Login, token validation, refresh, API key lookup, OAuth bearer lookup, and every protected request `MUST` reject a non-active tenant with `40303`; suspension `MUST NOT` be implemented by deleting the tenant, its memberships, or its credential rows, so reactivation and audit remain possible.
- Tenant deactivation is a logical lifecycle change. It `MUST NOT` silently reassign users, organizations, API keys, sessions, or data to another tenant; retention and deletion follow `PRIVACY_SPEC.md`.
- Tenant-scoped credential records `MUST` persist `tenant_id` even when they live in a tenant-local table or database, so backup, merge, export, and cross-store operations cannot lose tenant provenance.

## 4. AppContext And ShardingContext

Protected IAM and tenant-owned business operations run with two derived contexts:

```text
AppContext = tenant + organization + user + session + app + environment + deployment profile + runtime target + auth level + data scope + permission scope
ShardingContext = sharding key + sharding strategy + optional database/schema/table partition
```

Rules:

- Java and Rust implementations `MUST` populate `AppContext` and
  `ShardingContext` from verified token claims or server-side token/session
  lookup before business logic runs.
- Standalone and cloud deployments `MUST` expose the same logical contexts and
  enforce the same tenant/user/permission checks.
- Appbase HTTP routers `MUST` resolve `WebRequestContext` at the `sdkwork-web-framework` boundary and project it to IAM `AppContext` for business handlers.
- `AppRequestPrincipal` is the standard HTTP projection of IAM identity and
  must carry tenant, organization, user, session, app, environment, deployment
  profile, runtime target, auth level, data scope, permission scope, optional
  API key id, and subject type.
- Context values from request body, query, or mutable frontend state are hints only and `MUST NOT` override verified token context.
- If path/body/query tenant or organization values conflict with token context, the server `MUST` reject the request unless an explicit platform permission authorizes cross-tenant action.
- `ShardingContext` default selection order is tenant, organization, user, then single/app scope.
- Business code should consume context through typed context providers, not by reparsing tokens in controllers or handlers.

## 5. Dual Token Authentication

IAM uses two tokens for protected operations:

| Token | Transport | Owns |
| --- | --- | --- |
| `auth_token` | `Authorization: Bearer <JWT>` | Principal identity, session identity, auth strength, token expiry |
| `access_token` | `Access-Token: <JWT>` | Tenant, organization, app, environment, deployment profile, runtime target. Authorization scopes are never embedded; they are DB-authoritative and loaded at request time. |

Rules:

- Protected APIs `MUST` require both tokens unless a documented machine/API-key mode is explicitly selected.
- Protected app-api and backend-api clients `MUST` send `Access-Token: <JWT access_token>` on credential-entry-bootstrap and protected dual-token requests. Anonymous and refresh-token entrypoints `MUST NOT` inherit `Access-Token`, `Authorization`, or other stored credential headers; refresh proof is supplied only through the declared request body or dedicated refresh-token channel.
- Protected app-api and backend-api clients `MUST` send `Authorization: Bearer <JWT auth_token>` on every protected dual-token request when an auth token is available from bootstrap or authenticated session state.
- `Access-Token` values `MUST` be JWT compact serialization (`header.payload.signature`). Semicolon claim-string tokens, raw JSON objects, and query-string tokens are forbidden on v3 app-api/backend-api contracts.
- `auth_token` parsers `MUST` validate principal identity, session identity, tenant identity, organization identity, login scope, auth strength, expiry, issuer, and revocation.
- `access_token` parsers `MUST` validate principal identity, session identity,
  tenant identity, organization identity, login scope, app, environment,
  deployment profile, runtime target, expiry, issuer, audience, and revocation.
- Authorization scopes (`data_scope`, `permission_scope`) `MUST NOT` be embedded
  in either token. Parsers `MUST NOT` require them in a token payload; the
  framework `MUST` load the authoritative scope set from the IAM session store
  (`iam_session.data_scope_json` / `permission_scope_json`) at request time.
- If both tokens include the same principal or tenancy claim, the framework `MUST` resolve that claim from `auth_token` when both tokens are present.
- If `access_token` includes an overlapping principal or tenancy claim that contradicts `auth_token` after normalization, validation `MUST` reject the request.
- Authorization-isolation state (`data_scope`, `permission_scope`) is never
  authoritative from a token claim; it is stored in the IAM session row and
  loaded at request time. Token claims carry only stable identity and runtime
  fields; a claim `MUST NOT` be used to bootstrap scope for a session that has no
  matching active `iam_session` row.
- App API session creation returns `authToken`, `accessToken`, optional `refreshToken`, session metadata, user summary, and AppContext.
- Refresh token handling `MUST` be server-controlled, revocable, rotated where possible, and unavailable to normal business operation handlers.
- Passwords, verification codes, recovery secrets, private tokens, API key raw values, and MFA secrets `MUST` be write-only and never appear in response schemas.
- Exception: a gateway API key `MAY` be disclosed by one dedicated, owner-scoped, explicitly invoked reveal action when the key is already stored for later gateway use. That action `MUST` write an audit record for every disclosure, `MUST` be rate-limited, `MUST NOT` appear in list, detail, or update schemas, and the client `MUST NOT` persist the returned value outside the copy operation.
- MFA, OAuth, SSO, passkeys, and device authorization extend sessions; they are not separate unrelated domains.
- Third-party OAuth consumption and SDKWork OAuth provider behavior `MUST` follow `IAM_OAUTH_SPEC.md`; third-party OAuth protocol implementations `MUST` be defined in and consumed from `sdkwork-open-libs` per `OPEN_LIBS_SPEC.md`.

### 5.1 Login Context Resolution

User-facing login creates the first authenticated IAM session for an anonymous request. The login request itself is not a tenant-context authority.

Login context distinguishes **who the user is** (persistent `iam_user`) from **how the user is operating in this session** (token `login_scope` + `organization_id`). A user with active `iam_organization_membership` rows `MAY` still choose a personal (`TENANT`) session or an organization (`ORGANIZATION`) session.

| Login context | `login_scope` | `organization_id` | Data domain |
| --- | --- | --- | --- |
| Personal login | `TENANT` | `0` or absent | User-private data and tenant-global (`0`) data shared by every user of the verified tenant |
| Organization login | `ORGANIZATION` | non-zero organization id | Organization-scoped business and directory data for the selected organization; tenant-global (`0`) rows only through a declared, allowlisted fallback |

The chosen login context fixes the session's access-token scope: personal login issues a
tenant-level access token and organization login issues an organization-level access token.
Protected app-api/backend-api organization context projection, organization-bound queries,
cache and audit scope, and database initialization follow `API_SPEC.md` section 10.4.

The sentinel `organization_id = 0` is the **tenant-global** bucket: rows there belong to the
verified tenant as a whole and are shared by all users of that tenant, including users whose
current session is an `ORGANIZATION` login. Sharing defines the bucket; it is not a permission
grant and it does not change the session scope. An `ORGANIZATION` login reads only its own
organization's rows by default and `MUST NOT` include `0` rows through
`organization_id IN (:organization_id, 0)`,
`organization_id = :organization_id OR organization_id = 0`, or any equivalent predicate. A
tenant-global fallback is permitted only when the owning module/API contract explicitly
declares it under `API_SPEC.md` section 10.4.2 and the domain is allowlisted there: payment,
storage, SMS, email, model pricing, base data, and the system role catalog. The system role
catalog fallback is limited to platform-defined system role definitions and their own
permission/menu mapping rows, read only through an organization-scoped role binding; role
bindings, grants, and assignments are never fallback domains. Routing resources such as account
groups, upstream accounts, credentials, membership, and quotas are never fallback domains; an
organization login missing its own resource fails closed instead of borrowing tenant-global
data.

Commerce payment and sellable-definition ownership follow `PAYMENT_SCOPE_SPEC.md` and
`API_SPEC.md` section 10.4.2.1. A `TENANT` login's order, payment, refund, and settlement
records bind the tenant-global payment plane (`organization_id = 0`); an `ORGANIZATION`
login's records bind its own organization id. The owner of the purchased product, goods,
package, plan, or Token Plan definition determines the payment configuration plane:
tenant-global data uses tenant-global configuration, while organization-owned data uses the
owning organization's configuration first and tenant-global configuration only as a single
read-only fallback when no applicable active organization configuration exists. Fallback
never changes the payment owner, data owner, settlement beneficiary, or asset owner;
organization-owned assets are never credited to the tenant-global plane or another
organization.

Tenant-owned data is used by an organization login only through a declared contract
(`DATABASE_SPEC.md` section 16.4, `API_SPEC.md` section 10.4.2.2): a read-only allowlisted
configuration fallback, a read-only tenant sellable catalog whose purchase keeps tenant data
ownership separate from the buying organization's payment and declared asset owner, or an
explicit tenant-shared asset grant bound to a consumer organization with owner-attributed
usage. Product/goods ownership follows `DATABASE_SPEC.md` section 16.3: owner columns are
assigned at creation from verified scope, child rows share the owner, and `created_by` never
decides ownership.

Every deployed application in every tenant operates in exactly one **application login
mode**, derived from its effective account-scope policy (per-application row, then
deployment policy, then all-channels-open; see the policy rule below):

| Mode | Explicit personal request | Explicit enterprise request: 0 eligible organizations | Explicit enterprise request: 1 eligible organization | Explicit enterprise request: more than 1 eligible organization | Implicit login (no account type named) |
| --- | --- | --- | --- | --- | --- |
| `PERSONAL_ONLY` (enterprise login disabled) | `TENANT` session directly | `403 iam_enterprise_login_disabled`, no session | `403 iam_enterprise_login_disabled`, no session | `403 iam_enterprise_login_disabled`, no session | `TENANT` session directly |
| `ENTERPRISE_ONLY` (personal login disabled) | `403 iam_personal_login_disabled`, no session | `403 iam_enterprise_membership_required`, no session | `ORGANIZATION` session for that organization directly | `LOGIN_CONTEXT_SELECTION` challenge listing organizations only (no personal option) | Resolved as explicit enterprise (same 0/1/many outcomes) |
| `BOTH` (both channels enabled) | `TENANT` session directly | `403 iam_enterprise_membership_required`, no session (MUST NOT downgrade to personal) | `ORGANIZATION` session directly | `LOGIN_CONTEXT_SELECTION` challenge including the personal option and each organization | `TENANT` session directly (no picker) |

Rules:

- The mode table applies to **every** credential-entry grant (password, verification
  code, OAuth exchange, QR password completion, mini-program code exchange, session
  bridge): all paths `MUST` funnel through the same account-type decision, and no path
  `MAY` downgrade an enterprise request to a personal session or issue a session of the
  forbidden scope for the mode. An unknown account-type value `MUST` fail closed with
  `400 iam_account_type_invalid`.
- `ENTERPRISE_ONLY` applications `MUST NOT` ever receive a `TENANT` session, and
  `PERSONAL_ONLY` applications `MUST NOT` ever receive an `ORGANIZATION` session.
  Issuing either is a contract violation, not a login outcome; frontend gates
  (`requiredLoginScope`) are defense-in-depth only and never substitute for the
  server-side mode decision.
- A `403 iam_enterprise_membership_required` outcome `MUST NOT` return tokens or any
  session payload. Its message `MUST` tell the user they belong to no active
  organization and name the remediation paths (complete enterprise certification where
  the product offers it, or ask an organization administrator to add them). Clients
  `MUST` map this code to that localized prompt and `MUST NOT` retry it as a personal
  login or collapse it into an invalid-credentials message.
- Mode enforcement `MUST` be re-evaluated at login-context continuation and at
  current-session context switch time, using the policy in effect then: a personal
  continuation or switch into a disabled channel `MUST` be refused with the
  corresponding `403` code, even if the challenge or session predates the policy
  change. Refresh and rotation `MUST` preserve the existing `login_scope` and
  `organization_id` and `MUST NOT` change mode.

Rules:

- Login/session-creation requests `MUST NOT` require or trust inbound credentials or SDKWork context-projection headers to choose tenant, organization, user, data scope, or permission scope. Implementations `SHOULD` reject credential/context headers on login creation endpoints unless an explicit reauthentication or continuation endpoint documents them.
- Login credential verification `MUST` resolve a real `iam_user` and a real active tenant binding before token issuance. The tenant id used for token claims comes from persisted IAM user/tenant data, not from the login request payload.
- Credential-entry routes that require bootstrap `Access-Token` for tenant isolation `MUST` scope credential verification to the resolved bootstrap `tenant_id`. Cross-tenant credential matches outside that tenant `MUST` fail closed with invalid credentials. These routes `MUST NOT` emit `TENANT_SELECTION` challenges.
- Credential-entry routes without a valid bootstrap `Access-Token` `MUST` fail closed. They `MUST NOT` emit `TENANT_SELECTION` challenges or silently choose a default tenant.
- After resolving `tenant_id` and `user_id`, login `MUST` query active `iam_organization_membership` rows for that tenant and user.
- Login outcomes `MUST` follow the application login mode table above. In `BOTH` mode only: if no active organization membership exists, an explicit personal request `MUST` issue a personal session with `organization_id = 0` or no organization claim and `login_scope = "TENANT"`; an implicit login that named no account type (OAuth, QR completion, code login, session bridge) `MUST` also land in the personal context directly, regardless of organization memberships — a personal login never presents an enterprise picker; entering an organization is always an explicit enterprise login or a post-login context switch; and an explicit enterprise request with exactly one eligible organization `MUST` issue that organization session directly. In `ENTERPRISE_ONLY` mode there is no personal outcome at any membership count (see the table). In `PERSONAL_ONLY` mode there is no organization outcome at any membership count.
- Only an explicit enterprise request (or an implicit request resolved to enterprise in `ENTERPRISE_ONLY` mode) with more than one eligible organization returns a login-context challenge. The challenge `MUST` include one organization-login option for each allowed organization (`login_scope = "ORGANIZATION"`, non-zero `organization_id`), and `MUST` include the personal-login option (`login_scope = "TENANT"`, `organization_id = "0"`) only in `BOTH` mode. `PERSONAL_ONLY` applications `MUST NOT` receive a login-context challenge.
- Login continuation credentials are not business API credentials. They may call only the documented login-context continuation endpoints, must expire quickly, and must bind to the verified user, tenant, login attempt, and allowed organization ids.
- The final login-context continuation request `MUST` verify:
  - `login_scope = "TENANT"` issues a personal session with `organization_id = 0` or absent and `login_scope = "TENANT"`
  - `login_scope = "ORGANIZATION"` requires a non-zero `organization_id` that belongs to the verified tenant/user membership set before issuing dual tokens
- `user_surface.organizationMember` reflects persistent membership and `MAY` remain `true` while `login_scope = "TENANT"`. Data access and backend-api authorization `MUST` use `login_scope` and `organization_id`, not `user_surface` alone.
- Backend APIs `MUST` accept personal tenant sessions (`login_scope = "TENANT"` with `organization_id = 0` or absent) for tenant/platform operations, subject to per-route permission checks (or an equivalent host-level admin boundary). Organization-scoped operations — routes nested under an organization or carrying organization-domain write permissions — `MUST` require an `ORGANIZATION` session (or a platform wildcard grant); a personal tenant session alone does not grant organization-scoped backend access.
- Whether an application offers personal/enterprise login and registration channels is a per-application configuration (`iam_application_login_policy`, keyed by tenant + deploy application anchor). Resolution precedence `MUST` be: the application's saved row, then the deployment-level policy (environment/injected), then all-channels-open. At least one login channel `MUST` remain enabled per application. The login surface reads the resolved switches from runtime metadata (`accountScopePolicy`), and every credential-entry, continuation, and context-switch path `MUST` re-enforce them server-side for the target application. The `extensions` object of the row is the reserved extension point for future application-configuration sections; unknown keys `MUST` be preserved verbatim.
- The resolved `accountScopePolicy` in `GET /app/v3/api/system/iam/runtime` is the runtime authority for every client surface; static host configuration is at most a fallback and `MUST NOT` widen a server-disabled channel. An explicitly invalid policy that disables both login channels is rejected at save time and, if observed at runtime, `MUST` resolve to an `UNAVAILABLE` surface state with no credential form — clients `MUST NOT` self-heal it by enabling personal login. Registration channels `MUST` be evaluated as effective only when the matching login channel is enabled. Decoupled personal/enterprise auth components, the full journey matrix, and the cross-architecture parity obligations are normative in `IAM_LOGIN_INTEGRATION_SPEC.md` §5.0.1–§5.0.4.
- Deployment alignment is normative: a dedicated-mode application (`PERSONAL_ONLY` or `ENTERPRISE_ONLY`) `MUST` have its mode written as a saved per-application policy row for every tenant it serves (keyed by tenant, organization `"0"`, and the runtime application anchor resolved from the bootstrap credential — never assumed from the application slug); the frontend wire declaration, the frontend `requiredLoginScope` gate, and the backend policy row `MUST` all agree on the same mode. A dedicated frontend with no saved row (silently `BOTH`) is a deployment defect: implicit logins fall back to personal sessions that the frontend gate then rejects. Registration channels `MUST` align with login channels for dedicated-mode applications (a registration channel whose login channel is disabled `MUST` also be disabled), unless the product records an explicit register-then-convert flow in the row `extensions`.
- Refresh and session rotation `MUST` preserve the active `login_scope` and `organization_id` unless the user explicitly switches context through the documented current-session update flow.
- Login, registration, OAuth, QR, session-bridge, and refresh flows `MUST NOT` synthesize tenant, organization, user, chat id, display name, or relationship state from the submitted account string, email normalization, demo defaults, or mock profile objects.
- Login output `MUST` map the session into exactly one actor/surface/scope row from `PERMISSION_STANDARD_SPEC.md`. C-end app users, organization admin users, platform system admins, platform super admins, and service principals must follow the actor initialization and default grant matrix in `PERMISSION_STANDARD_SPEC.md`; they must not share implicit permission initialization logic.

#### 5.1.1 Login Context Selection Protocol

Standard challenge type: `LOGIN_CONTEXT_SELECTION`.

Standard continuation endpoint:

```text
POST /app/v3/api/auth/sessions/login_context_selection
```

Request body:

```json
{
  "continuationToken": "lc_xxx",
  "loginScope": "TENANT"
}
```

or:

```json
{
  "continuationToken": "lc_xxx",
  "loginScope": "ORGANIZATION",
  "organizationId": "iamorg-aaa"
}
```

Backward compatibility:

- `POST /app/v3/api/auth/sessions/organization_selection` remains a compatibility alias for `loginScope = "ORGANIZATION"` only.
- Legacy `ORGANIZATION_SELECTION` challenge handling `SHOULD` be treated as a subset of `LOGIN_CONTEXT_SELECTION` that omitted the personal-login option.

#### 5.1.2 Post-login Context Switch

Authenticated users `MAY` switch login context without re-entering credentials through:

```text
PATCH /app/v3/api/auth/sessions/current
```

Request examples:

```json
{ "loginScope": "TENANT" }
```

```json
{
  "loginScope": "ORGANIZATION",
  "organizationId": "iamorg-aaa"
}
```

Rules:

- Context switch `MUST` rotate both `auth_token` and `access_token` and recompute the session's `data_scope` and `permission_scope` **in the `iam_session` row** (§5.6). The rotated tokens `MUST NOT` carry either value.
- Switching to `TENANT` `MUST` clear the active organization context (`organization_id = 0` or absent, `login_scope = "TENANT"`).
- Switching to `ORGANIZATION` `MUST` verify active membership for the target organization before issuing new tokens.

#### 5.1.3 Application SSO Login Entry Mode

The choice between an application's own integrated IAM login and SSO login is an IAM-owned, environment-scoped application SSO login policy (`iam.applicationSsoLoginPolicies`), not a new authentication domain. It `MUST` default to the integrated local login. This SSO policy is keyed by tenant, deployment environment, and resolved deploy-application anchor; it is separate from the shared app-wide `iam_application_login_policy` row that owns account-scope channels. When enabled, the application's IAM starts a server-recorded SSO login transaction, redirects to a trusted, registered SSO authority, and returns through OAuth Authorization Code + PKCE plus the normal login-context flow to create a target IAM session. The SSO authority's session or tokens `MUST NOT` become the application's session or tokens, and a valid SSO transaction is the only way to mint a target login while SSO is effective.

SSO entry mode changes where the user proves identity. It `MUST NOT` change the application's personal/enterprise policy, the `TENANT`/`ORGANIZATION` login scope of the session issued by the target IAM, tenant isolation, membership checks, authentication assurance, refresh preservation, or authorization. The transaction records the requested account type so explicit enterprise login continues through the normal outcome matrix. Account linking `MUST` use the target tenant's account-binding policy and `MUST NOT` merge accounts by unverified email equality alone. `IAM_SSO_SPEC.md` is the full authority for the environment-scoped fields, trusted-authority binding and revisions, runtime `auth.loginEntry` contract, transaction, protocol controls, failure outcomes, logout semantics, and management surfaces.

### 5.2 Token Claims And Tenant Signing Keys

Both SDKWork tokens carry the current security context. The tokens have different purposes, but tenant isolation and session consistency are common to both.

Required common claims:

| Claim | Requirement |
| --- | --- |
| `token_type` | `auth` or `access`; parsers `MUST` reject the wrong token type for the header. |
| `token_version` | Non-negative integer schema version for auth/access JWTs. Current production value is `1`. Issuers `MUST` stamp the current version; validators `MUST` reject missing, malformed, obsolete, or future versions outside the configured upgrade window. |
| `sub` or `user_id` | Authenticated IAM user id. |
| `sid` or `session_id` | IAM session id. |
| `tenant_id` | Active tenant id resolved by login or validated session continuation. |
| `organization_id` | Active organization id, or `0`/absent for tenant-level sessions. The value selects tenant-level or organization-level access-token scope and the organization scope bound by queries and database initialization (`API_SPEC.md` section 10.4). |
| `login_scope` | `TENANT` when organization id is `0`/absent; `ORGANIZATION` when organization id is present and non-zero. |
| `ownership_scope` | Release scope of the installation that issued the credential: `TENANT`, `ORGANIZATION`, or `USER` (`APPLICATION_IDENTITY_SPEC.md` §4.1). Every deployment-credential issuer (login session, bootstrap, delegated, service account, public application token) `MUST` stamp it from the installation row, never from the request. An OAuth authorization-server token `MAY` omit it; its consumers then resolve the scope from the installation server-side. Validators `MUST` reject an unknown value; an absent claim resolves to `TENANT` when `organization_id` is `0`/absent, otherwise `ORGANIZATION`, and never to `USER`. |
| `app_id` | Application audience. |
| `environment`, `deployment_mode` | Runtime audience and deployment mode (`saas`, `local`, `private`). `deployment_profile` and `runtime_target` `MAY` be signed as additional fixed runtime facts, but parsers `MUST NOT` require them and must resolve them from runtime config when absent. |
| `iat`, `exp`, `iss`, `aud` | Standard issuance, expiry, issuer, and audience controls. |

Rules:

- `auth_token` and `access_token` `MUST` both include `tenant_id`, `organization_id`, `login_scope`, `user_id`/`sub`, and `session_id`/`sid`.
- `tenant_id`, `user_id`/`sub`, and non-zero `organization_id` claims `MUST` be positive numeric snowflake strings that map to SQL `BIGINT` subject scope per `SUBJECT_ID_SPEC.md`. New IAM entity creation `MUST NOT` use retired opaque prefixes such as `iamu_`, `iamt_`, `org_`, or `tenant_`, and `MUST NOT` use bare UUID strings as `iam_user.id` or `iam_tenant.id` primary keys.
- Documented bootstrap exceptions `MAY` use reserved stable numeric ids such as default bootstrap admin `user_id = "1"` when declared in the owning IAM bootstrap contract.
- `login_scope = "ORGANIZATION"` requires a non-zero `organization_id`. `login_scope = "TENANT"` requires `organization_id` to be absent or `0`. Contradictory claims `MUST` be rejected.
- `ownership_scope = "ORGANIZATION"` requires a non-zero `organization_id`; `TENANT` and `USER` require `0`/absent. `USER` additionally requires the credentialed subject to be the installation's owner (`APPLICATION_IDENTITY_SPEC.md` §4.1). Contradictory combinations `MUST` be rejected the same way a contradictory `login_scope` is.
- A persistent deployment profile and runtime target `MAY` be signed when needed for fail-closed verification, but `data_scope` and `permission_scope` are never registered claims: they `MUST` be read from the matching `iam_session` row and re-computed on login, context switch, refresh, and RBAC change.
- **Claim admission is closed by default.** A token payload `MUST` be a fixed-size identity envelope. A claim is admissible only when it is (a) listed in the required-claims table above, `token_type`, `token_version`, the `sid`/`sub` aliases, or the fixed OAuth-federation `token_use` purpose described in section 5.4, and (b) fixed-size for the lifetime of the session. Anything not on that list is **forbidden**, not merely discouraged. The dual-token `auth`/`access` credentials `MUST NOT` carry `token_use`; it is an OAuth federation-grant claim only.
- Forbidden claims (`MUST NOT` be signed) include, without limitation: `data_scope`, `permission_scope`, role-code arrays, group or department membership lists, menu/route/permission trees, feature-flag maps, tenant or organization listings, user profiles, display names, locale/timezone preferences, avatars, entitlements, quota counters, and any other list, map, or object whose length grows with tenant configuration, user grants, or business data. Carrying authorization facts in the credential is forbidden even when a claim is small: size is not the admissibility test, mutability is.
- Variable-length or mutable content `MUST` be resolved server-side at request time through the framework port defined in §5.6, never transported in a token. A validator `MUST NOT` require such a claim to be present, and `MUST NOT` derive an authorization decision from one when it is present.
- Token payloads `MUST` be minimal, bounded, and terminator-bounded by the entrypoint header budget. Identity-only claims render roughly 400–700 bytes; the ceiling below leaves an order of magnitude of headroom, so exceeding it means forbidden content was signed back in.
- **Entrypoint header budgets.** A single credential header line is bounded by the Nginx-compatible tuning surface (`client_header_buffer_size 1k` + `large_client_header_buffers 4 8k` ⇒ 8 KiB per header line at the forwarding edge). The dual-token contract renders **two** credentials into the same request, and the developer-facing ingress (Node HTTP parser default) bounds the **whole** header block to 16 KiB. Issuers `MUST` therefore hold one rendered token to at most `(16384 - 4096 reserve - 64 header names) / 2 = 6112` bytes, and issue-time tests `MUST` assert both the single-token ceiling and the combined dual-token block footprint.
- Issuer builds `MUST` fail closed when a rendered credential exceeds that ceiling, and the failure `MUST` surface as an issuance error rather than a silently oversized token that the edge later rejects with `HTTP 431 Request Header Fields Too Large`. The framework provides the shared assertion (`validate_rendered_token_bytes` / `validate_dual_token_header_budget`); every issuer `MUST` call it on each rendered credential.
- The size budget is a **regression guard, not a design target**. A change that makes a credential approach the ceiling is a signal that dynamic content belongs on the server, not that the ceiling should be raised. Raising the edge header budget `MUST NOT` be the first response to a size failure.
- Request-time scope loading `MUST` be consistent with session revocation and context switch: when `iam_session.revoked_at` is stamped or `data_scope_json`/`permission_scope_json` is recomputed on switch, any cached scope entry `MUST` be treated as stale and reloaded from the session row before authorization is granted.
- Token signatures `MUST` use a tenant-bound signing key. A global shared signing secret for all tenants is forbidden for production and production-like profiles.
- Token headers `SHOULD` include a `kid` that maps to one tenant signing key. Validation `MUST` prove that the key used to verify the token belongs to the same `tenant_id` carried by the verified claims.
- Tenant signing keys `MUST` support rotation with overlapping validation windows. Revoked or expired keys `MUST NOT` sign new tokens.
- `token_version` upgrades `MUST` use a coordinated rollout window where issuers stamp the new version and validators temporarily accept both the previous and next accepted versions through `TokenVersionPolicy.maximum_accepted`. After rollout completes, validators `MUST` tighten back to the current version only.
- Signing material `MUST` be stored encrypted or in an approved secret manager/KMS. It `MUST NOT` be logged, returned by APIs, embedded in public runtime config, or stored in generated SDK output.

### 5.2.1 Bootstrap Env Credential

Application roots that call protected app-api or backend-api surfaces `MUST`
document `SDKWORK_ACCESS_TOKEN` in private env templates. The value `MUST`
be a signed `access_token` whose claims define ambient `tenant_id`,
`organization_id`, `app_id`, environment, deployment mode, and scope metadata.
A bootstrap issuer `MAY` also sign deployment profile and runtime target when it
can prove them; consumers `MUST NOT` require those optional claims.

Rules:

- Service-context runtimes (`server`, `container`, `test-runner`, and approved desktop service contexts) `SHOULD` configure `SDKWORK_ACCESS_TOKEN` before interactive login.
- `auth_token`, `refresh_token`, and API keys `MUST NOT` be configured in environment variables.
- Browser/renderer runtimes `MUST` obtain session tokens from sdkwork-iam login flows and TokenManager storage. They `MUST NOT` read live tokens from `VITE_*` or `PORTAL_PUBLIC_*`.
- Login, registration, refresh, current-session bootstrap, and organization-selection completion `MUST` replace bootstrap env credentials with IAM-issued session tokens.

## 5.3 API Key Context Resolution (Open-api)

Open-api and machine-to-machine flows use API keys when the API contract declares `auth.mode: api-key` or when `open-api-flexible` selects the API key scheme. API key mode is a context-resolution mode, not a bypass around IAM. API key families (`sk-`, `sp-`, `ok-`, and IAM auth tokens), the persisted `organization_id` requirement, organization/upstream routing isolation, and redaction follow `API_KEY_SPEC.md`.

Rules:

- API key mode `MUST` resolve an API key record before protected business logic runs.
- The API key record `MUST` supply `api_key_id`, `tenant_id`, `organization_id` (`0` for tenant-level), `user_id` or service-account subject, `app_id`, environment/deployment constraints, server-resolved data and permission scope, status, expiry, and revocation state.
- Raw API key values `MUST` be stored as an approved memory-hard password hash (or a governed equivalent), never in plaintext. Logs and audit records may use only the key id, safe key prefix, and last-used metadata.
- Exception: a gateway API key `MAY` retain a reversible secret beside its verification hash when the product must disclose it on demand. That secret `MUST` use an approved AEAD key ring bound to the key's tenant, organization, and id, `MUST NOT` be logged, and its disclosure `MUST` follow the audited reveal exception in §5.
- `ApiKeyParser` and `ApiKeyLookupService` or equivalent interfaces are required extension points. They allow different products to keep API keys in different IAM tables, tenant-local tables, encrypted secret stores, caches, or remote IAM services.
- API key lookup `MUST` validate tenant binding, organization binding, app audience, permission scope, expiry, revocation, and allowed source before returning `AppRequestPrincipal`.
- API key lookup `MUST` also validate the owning tenant's lifecycle status and fail closed with `40303` when the tenant is not active.
- API key mode and dual-token mode `MUST` be mutually exclusive for a single request.
- Standard IAM adapter lookup uses `iam_api_key.key_hash` through `IamApiKeyLookupService`. Production profiles `MUST NOT` trust inline claim strings in the raw API key value alone.

### 5.3.1 Standard API Key Record

`iam_api_key` is the open-api tenant authority when the route declares `api-key` or
`open-api-flexible` selects the API key scheme. It is a `tenant_entity` per
`DATABASE_SPEC.md` section 5, and the logical row contract is identical for an IAM-owned
table, a tenant-local table, and a remote lookup service.

| Column | Logical type | Requirement |
| --- | --- | --- |
| `id` | `int64` | Key id; primary key; stable, non-secret audit and display identity. |
| `tenant_id` | `int64` | `NOT NULL`; owning tenant; the only tenant authority for the credential. |
| `organization_id` | `int64` | `NOT NULL DEFAULT 0`; `0` = tenant-level, non-zero = organization-level. |
| `app_id` | text | `NOT NULL`; application audience the key is bound to. |
| `name` | text | `NOT NULL`; human-readable label. |
| `subject_type` | text | `NOT NULL`; `user` or `service_account`. |
| `subject_id` | `int64` | `NOT NULL`; bound user or service-account principal. |
| `lookup_id` | text | `NULL`; optional non-secret lookup handle. A unique key `id` embedded in the raw key, or a unique `key_hash` index, satisfies the lookup contract when a separate handle is not stored. |
| `key_prefix` | text | `NOT NULL`; non-secret display prefix. |
| `key_hash` | text | `NOT NULL`; approved hash of the secret (see rules). |
| `status` | text | `NOT NULL`; `active`, `disabled`, or `revoked`. |
| `expires_at` | instant | `NULL`; absolute expiry. |
| `revoked_at` | instant | `NULL`; revocation instant. |
| `last_used_at` | instant | `NULL`; observability only; never an authorization fact. |
| `environment` | text | `NOT NULL`; lifecycle environment binding. |
| `deployment_profile` | text | `NULL`; optional deployment-profile restriction. |
| `allowed_source` | text | `NULL`; optional origin/CIDR allow-list reference. |
| `version` | `int64` | Optimistic concurrency. |
| audit fields | per `DATABASE_SPEC.md` section 6.5 | `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, `deleted_by`. |

Rules:

- `tenant_id` and `organization_id` `MUST` be persisted columns, never derived from a
  request, a joint table, or an environment default.
- `organization_id` `MUST` be `NOT NULL` with the platform sentinel default and `MUST`
  reference an organization in the same tenant; `0` is always valid.
- A presented key `MUST` resolve to exactly one row in one indexed lookup through a globally
  unique non-secret handle: a stored `lookup_id`, the key `id` embedded in the raw key, or a
  unique `key_hash` index. The tenant is read from the matched row, never from the raw key's
  visible prefix or a caller-supplied tenant.
- `key_hash` `MUST` use an approved memory-hard password hash for a user-chosen secret. A
  machine-generated API key with at least 128 bits of CSPRNG entropy `MAY` use an approved
  fast cryptographic hash such as SHA-256 with constant-time comparison; a fast hash of a
  low-entropy or human-chosen secret is forbidden. The raw secret `MUST NOT` be stored,
  logged, or returned.
- `status` transitions `MUST` be explicit: `active` to `disabled` or `revoked`, and
  `revoked` is terminal. An expired (`expires_at`) or tenant-inactive row is treated as
  unusable even when `status = active`.
- Tenant-local API key tables `MUST` preserve the same logical columns, `tenant_id`
  provenance, and lookup semantics. They `MUST` participate in a global lookup index or
  key-id routing map so the owning tenant is known before the tenant-local store is opened.
- A key's authorization scope `MUST` be resolved server-side for its subject and key id. A
  per-key attenuation `MAY` be stored in normalized key-scoped grant rows and `MUST NOT`
  exceed the subject's scope. A permission tree, role list, or policy blob `MUST NOT` be
  stored in the raw key or in a JSON column as the only permission storage
  (`DATABASE_SPEC.md` section 13).
- The row `MUST` be read only through `ApiKeyLookupService` / `IamApiKeyLookupService`.
  Business handlers, repositories, and frontends `MUST NOT` query the table directly.
- Rotation `MUST` create a new lookup handle and secret, or replace `key_hash`, with a
  documented overlap window; the previous secret `MUST` be revoked at the end of it. Rotation
  `MUST NOT` silently change `tenant_id` or `organization_id`.
- Lookup caches `MUST` key on `tenant_id` plus the lookup handle, `MUST` be bounded, and
  `MUST` be invalidated on rotation, revocation, scope change, and tenant lifecycle change.
- Deletion `MUST` be logical. Physical purge of revoked keys follows `PRIVACY_SPEC.md`
  retention and `DATABASE_SPEC.md` lifecycle rules.

## 5.4 OAuth Bearer Context Resolution (Open-api)

Open-api routes may declare `auth.mode: oauth` or accept OAuth bearer credentials through `auth.mode: open-api-flexible`.

Rules:

- OAuth bearer mode `MUST` resolve a server-side token or session record before protected business logic runs.
- Resolution `MAY` use access-token hash lookup against `iam_session`, OAuth JWT verification with tenant-bound signing keys from `iam_tenant_signing_key`, or a application-specific token store behind `OAuthTokenLookupService`.
- Raw bearer token values `MUST` be stored hashed when persisted. Logs and audit records must use token/session ids and safe prefixes only.
- `OAuthBearerParser` and `OAuthTokenLookupService` are required framework extension points. Implementations `MAY` live in `sdkwork-iam-web-adapter` (`IamOAuthTokenLookupService`) or application-owned adapters.
- OAuth bearer lookup `MUST` validate tenant binding, app audience, permission scope, expiry, revocation, and signing-key tenant binding before returning `WebRequestPrincipal` / `AppContext`.
- OAuth access tokens issued to an SSO authority client are federation-only identity material. Their grant record `MUST` carry purpose `federation`, and a JWT form `MUST` carry the fixed claim `token_use = "federation"`. Resource OAuth-bearer validation `MUST` reject such a token before returning a request principal, even when the issuer, signing key set, tenant, or `app_id` coincides with a target application. Only the IAM OAuth userinfo and non-authorizing inspection surfaces may accept it (`IAM_SSO_SPEC.md`).
- The validated OAuth token or session record `MUST` supply `tenant_id` and `organization_id` with the same scope semantics as an access token: `0` is tenant-level and a non-zero value is organization-level (`API_SPEC.md` section 10.5). Organization scope `MUST NOT` be inferred from the bearer value, a claim string, or a request field.
- OAuth bearer lookup `MUST` validate the owning tenant's lifecycle status and fail closed with `40303` when the tenant is not active.
- OAuth bearer mode and dual-token mode `MUST` be mutually exclusive for a single request. Open-api OAuth bearer requests `MUST NOT` carry `Access-Token`.
- Production and production-like profiles `MUST NOT` trust inline OAuth claim strings in the bearer token value alone.

## 5.5 IAM Web Adapter For Open-api

Rules:

- `sdkwork-iam-web-adapter` `MUST` provide `IamWebRequestContextResolver` (canonical application integration alias; concrete type `IamDatabaseWebRequestContextResolver`) and `IamOpenApiWebRequestContextResolver` for standard IAM open-api wiring.
- Open-api bootstrap `MUST` pass the route manifest to `build_iam_open_api_web_framework_layer(resolver, route_manifest)` so `RouteAuth::ApiKey`, `RouteAuth::OAuth`, and `RouteAuth::OpenApiFlexible` are enforced consistently.
- Session/token SQL against IAM foundation tables `MUST` follow `DATABASE_SPEC.md` section 8.1.1 for TEXT-stored `instant` comparisons.

### 5.6 Server-Side Authorization Scope Resolution

Authorization scope (`data_scope`, `permission_scope`) is a **server-side fact about a subject at a moment**, not a property of a credential. §5.2 forbids carrying it in a token; this section defines where it comes from instead, who owns each layer, and how the layers may be replaced. Because the capability is reusable by every application that integrates `sdkwork-web-framework`, the interface is framework-owned and the database authority is IAM-owned.

#### 5.6.1 Layer Ownership

| Layer | Owner | Contract |
| --- | --- | --- |
| Port (query interface) | `sdkwork-web-framework` (`sdkwork-web-core::authz_scope`) | `DynamicAuthorizationScopeSource::resolve(subject) -> Option<WebAuthorizationScope>`. Defines the request shape, the resolved value object, and the revision marker. It `MUST NOT` name a table, a SQL dialect, a store, or a transport. |
| Policy (cache, TTL, fallback, invalidation) | `sdkwork-web-framework` (`AuthorizationScopeProvider`) | Owns positive and negative caching, TTL, the fail-closed decision, and the invalidation surface. |
| Pipeline (application of the resolved scope) | `sdkwork-web-framework` (`ServerResolvedScopeResolver`) | Wraps any `WebRequestContextResolver`, so an application inherits server-side scope resolution without writing its own resolver. |
| Authority (where the scope actually lives) | `sdkwork-iam` | `iam_session.data_scope_json` / `permission_scope_json`, written at login, context switch, refresh, and RBAC change. IAM provides the reference port implementation (`IamSessionAuthorizationScopeSource`). |

Rules:

- The port `MUST` be defined in the framework, not in IAM. An application `MUST NOT` be required to depend on IAM to resolve scope.
- An application that integrates the framework and already receives a fully resolved principal from its resolver `MUST NOT` re-resolve scope for that request; the resolution already happened server-side.
- Two independent sources of truth for the same scope `MUST NOT` exist in one request path. In particular, a request-path check `MUST NOT` compare a freshly resolved scope against a credential copy of the same scope; the comparison `MUST` be against the authoritative row only.
- The resolved scope `MUST` be applied to the principal **before** any authorization policy, route guard, or business handler observes it.
- **Every** bearer path that produces a principal (session token, OAuth bearer token, API key, legacy token forms) `MUST` resolve scope from the same authoritative source under the same liveness predicate. The path `MUST` take the scope from the same row and the same query that established liveness; verifying liveness in one place and resolving scope in another `MUST NOT` be introduced, because the two predicates then drift independently and one path silently degrades.
- A helper that constructs a principal from a credential `MUST` initialise scope **empty** and `MUST NOT` read scope from the credential, even when the credential happens to carry it. When such a credential still contains the legacy claim (§5.2 migration), reading it would silently re-establish the claim as a second source of truth. The scope is filled in only by the server-resolved step above, and an unresolved scope `MUST` deny.

#### 5.6.2 Cache Contract

The scope cache is declared as a namespace policy per `CACHE_SPEC.md` §6:

| Field | Value | Rationale |
| --- | --- | --- |
| `namespace` | `iam.authorization_scope` | Dotted, stable, runtime-unique. |
| `scope` | `session` | The cached fact is bound to one session context. |
| `sensitivity` | `credential` | The value describes effective authority; it `MUST NOT` appear in admin output, logs, or telemetry. |
| `consistency` | `coordination_critical` | A stale entry grants or denies authority that the subject no longer holds. |
| `failureMode` | `fail_closed` | A cache or source failure `MUST` deny, not fall back to a credential copy. |
| `ttlSeconds` | `15`, bounded and shorter than the routing-policy TTL | The TTL is a safety net, never the consistency mechanism. |

Rules:

- The cache key `MUST` include every dimension that can change the resolved scope: tenant, organization, user, app, session, environment, deployment profile, and API surface. A context switch changes at least one of them and therefore `MUST NOT` be able to read another context's entry.
- Negative results (no authoritative row) `MUST` be cached for the same TTL, so an absent session cannot turn every request into a database round trip.
- Cached scope `MUST` never outlive the session it describes. An entry whose session has been revoked, has expired, or has switched context `MUST` be treated as stale and reloaded before any authorization decision.
- The cache `MUST NOT` be the only guard against a revoked session. Session validity is verified on every request through the tenant-bound signature check plus the session-revocation check (§5.2); the scope cache `MUST NOT` be used to skip that verification.

#### 5.6.3 Invalidation And Consistency

Explicit invalidation is the consistency mechanism; TTL is the backstop.

| Trigger | Required invalidation |
| --- | --- |
| Role binding granted, revoked, or re-scoped for a user | That user's entries |
| Role, permission catalog, or role-exclusion (SoD) rule changed for a tenant | The whole tenant's entries |
| Session context switch (organization selection, login scope change) | The previous and the new context's entries |
| Session revoked, logged out, or expired | That session's entry |
| Permission-catalog deployment or `token_version` rollout | The whole namespace |

Rules:

- Every command that mutates RBAC state, session context, or session validity `MUST` invalidate the affected cache scope inside the same operation that returns success to the caller. A design that relies on TTL expiry to reflect a permission change `MUST NOT` be accepted for `coordination_critical` namespaces.
- Invalidation `MUST` be reachable from the writer. The writer and the reader `MUST NOT` be wired through different cache instances without a shared invalidation channel; an in-process cache in a multi-replica deployment `MUST` be paired with a shared TTL bound or a broadcast invalidation.
- A security-relevant scope change (revocation, role removal, SoD rule addition) `MUST` take effect on the next request after invalidation completes; a bounded-stale window is acceptable only for additive grant changes.
- Scope recomputation on context switch `MUST` be atomic with the session-row update. A request `MUST NOT` be able to observe a new context with the previous context's scope.
- Consistency failures `MUST` be observable: hit, miss, negative-hit, invalidation, and load-failure counters `MUST` be exported, and a load failure `MUST` be distinguishable from an authoritative "no scope" answer.

#### 5.6.4 Extension And Override

The capability is expected to be specialized, so each layer is independently replaceable and no layer may require forking the framework.

| What an application needs | How it extends |
| --- | --- |
| A different authority (another store, another identity system) | Implement `DynamicAuthorizationScopeSource` and register it. Do not touch the policy or pipeline layers. |
| Different cache policy (TTL, negative caching, cache backend) | Keep the source and construct the provider explicitly (`AuthorizationScopeProvider::new`). Do not re-implement caching in the source. |
| A different application point (partial surfaces, extra enrichment) | Compose another `WebRequestContextResolver` wrapper. Do not patch the provider. |
| Compatibility during migration off claim-embedded scope | Select the credential-claim fallback **explicitly and per profile**. |

Rules:

- The credential-claim fallback is a **migration** affordance. It `MUST` be selected explicitly, `MUST` be named as non-authoritative in the deployment profile declaration, and `MUST NOT` be the default in production or production-like profiles; those `MUST` resolve to the fail-closed `Deny` behavior.
- An override `MUST` be additive and `MUST NOT` weaken fail-closed behavior for production profiles. A custom source that returns an empty scope is indistinguishable from "no authority" and therefore denies under the production fallback.
- A domain that owns a distinct scope vocabulary `MUST` publish its own source rather than extend the IAM source with domain branches; the port takes a subject, not a domain switch.
- New scope dimensions `MUST` be added by extending `WebAuthorizationScope` and the subject, not by widening the token claim set. §5.2 is not reopened by an extension.

## 6. API Surface

IAM uses the standard API prefixes:

- App API: `/app/v3/api`
- Backend API: `/backend/v3/api`

Rules:

- Login, register, refresh, logout, current session, OAuth callback, password reset, MFA challenge, device authorization, and verification-code delivery flows `MUST` live in app-api only.
- Backend-api `MUST NOT` expose an `auth` namespace or login/session creation APIs. It manages IAM resources after token validation.
- App and backend API versions `MUST` stay aligned.
- Standalone and cloud implementations `MUST` expose identical paths, methods,
  operationIds, schemas, response envelopes, error semantics, and security
  declarations for shared IAM modules.
- URL static segments use `lower_snake_case`; path parameters use `lowerCamelCase`.
- OperationIds use dotted lowerCamelCase resource style and generate nested SDK resources, for example `client.auth.sessions.create(body)`.

Minimum app-api resources:

| Resource | Operation examples |
| --- | --- |
| `auth.sessions` | `sessions.create`, `sessions.current.retrieve`, `sessions.current.update`, `sessions.current.delete`, `sessions.refresh` |
| `messaging.verificationCodes` | `messaging.verificationCodes.create`, `messaging.verificationCodes.verify` |
| `auth.passwordResetRequests` | `passwordResetRequests.create` |
| `auth.passwordResets` | `passwordResets.create` |
| `oauth.authorizationUrls` | `oauth.authorizationUrls.create` |
| `oauth.sessions` | `oauth.sessions.create` |
| `oauth.ssoAccountLinkChallenges` | `oauth.ssoAccountLinkChallenges.create`, `oauth.ssoAccountLinkChallenges.confirm` |
| `iam.users.current` | `users.current.retrieve` |

Minimum backend-api resources:

| Resource | Operation examples |
| --- | --- |
| `iam.tenants` | `tenants.list` |
| `iam.tenants.members` | `tenants.members.list` |
| `iam.tenants.signingKeys` | `tenants.signingKeys.list`, `tenants.signingKeys.rotate`, `tenants.signingKeys.revoke` |
| `iam.organizations` | `organizations.list` |
| `iam.organizations.memberships` | `organizations.memberships.list`, `organizations.memberships.create` |
| `iam.users` | `users.list`, `users.retrieve` |
| `iam.roleBindings` | `roleBindings.list`, `roleBindings.create`, `roleBindings.delete` |
| `iam.roles` | `roles.list` |
| `iam.roles.permissions` | `roles.permissions.list`, `roles.permissions.create`, `roles.permissions.delete` |
| `iam.permissions` | `permissions.list` |
| `iam.permissionGroups` | `permissionGroups.list` (read-only materialized group catalog with member permission codes) |
| `iam.policies` | `policies.list` |
| `iam.apiKeys` | `apiKeys.list`, `apiKeys.revoke` |
| `iam.securityEvents` | `securityEvents.list` |
| `iam.auditEvents` | `auditEvents.list` |
| `iam.applications` | `applications.register` |
| `iam.installations` | `installations.provision`, `installations.update`, `installations.enable` |
| `iam.accessCredentials` | `accessCredentials.create` |
| `iam.applicationSsoLoginPolicies` | `applicationSsoLoginPolicies.retrieve`, `applicationSsoLoginPolicies.update`, `applicationSsoLoginPolicies.reaccept` for a selected tenant/application/environment context |
| `iam.ssoAuthorities` | `ssoAuthorities.list`, `ssoAuthorities.retrieve`, `ssoAuthorities.create`, `ssoAuthorities.update` (trusted SSO issuer/origin and attested surface registrations) |

Bootstrap backend operations `MUST` use body-based bootstrap operator auth, not dual-token headers. Application onboarding `MUST` consume `@sdkwork/iam-application-bootstrap` instead of raw bootstrap HTTP. See `IAM_APPLICATION_BOOTSTRAP_SPEC.md`.

## 7. Authorization

Baseline model:

```text
user/group/organization -> iam_role_binding -> role -> iam_role_permission -> permission
policy -> condition -> resource/data scope

permission -> permission.group -> iam_permission_group -> (expanded into role/installation scope)
```

Rules:

- Permission codes `MUST` use stable dotted strings, such as `iam.users.read`.
- Roles are assignable bundles; permissions are stable capabilities; policies add conditions and data scopes.
- Permission groups are module-owned bundles of atomic permissions, materialized from IMF
  manifests per `PERMISSION_GROUP_SPEC.md`. The IAM catalog stores group metadata
  (`iam_permission_group`: code, module id, domain, kind, status, name, since, replacement group),
  localized copy in `iam_permission_group_translation` keyed by `(group_code, locale)`, and derives
  membership from `iam_permission.group_code`; a group is never a substitute for an atomic
  permission in a route contract or token `permission_scope`.
- A role's effective scope includes explicit `permissionPatterns` plus the expansion of its
  `permissionGroups`; an installation's effective access set is its explicit
  `accessPermissions` plus the expansion of its `accessPermissionGroups`. Expansion uses the
  current merged catalog, fails closed for unknown/retired/disabled references, and is recomputed
  on catalog or authorization epoch changes, never frozen into credentials
  (`PERMISSION_GROUP_SPEC.md` §5).
- `iam_application_installation` persists `access_permission_groups` (wire
  `accessPermissionGroups`) separately from its explicit `access_permissions`; it is the
  deploy-application permission-group association. IAM materializes groups from IMF registry
  entries and `iam-kernel` owns the platform groups it declares; tenants may reference active
  groups but `MUST NOT` author or mutate group definitions.
- `iam.permissionGroups.list` returns the materialized group catalog and each group's member
  codes for admin UI selection. Group metadata is read-only through tenant APIs; the IMF catalog
  and its registry release remain the write authority.
- UI authorization checks are hints only. Server-side authorization is mandatory.
- ABAC conditions `SHOULD` cover tenant, organization, owner, resource type, resource state, environment, device trust, auth level, and time.
- Policy evaluation `SHOULD` be deterministic, testable, and auditable.
- Sensitive authorization changes `MUST` emit audit events and, when security-relevant, security events.
- Role assignment, revocation, custom role updates, bootstrap default bindings, and super-admin activation `MUST` follow `PERMISSION_STANDARD_SPEC.md`, `IAM_RBAC_FEDERATION_SPEC.md`, and `IAM_MODULE_MANIFEST_SPEC.md` assignability rules.
- Application bootstrap access token scopes `MUST NOT` be treated as user-session RBAC. Runtime authorization uses token `login_scope`, subject bindings, role bindings, permission catalog materialization, and per-route policy.
- The effective `data_scope` / `permission_scope` a policy evaluates `MUST` be the server-resolved scope of §5.6, not a credential-carried copy. A policy `MUST NOT` read scope from a token claim, and a policy that receives an unresolved or empty scope `MUST` deny rather than treat emptiness as "no restriction".

## 8. Standalone And Cloud Parity

Rules:

- Standalone and cloud profiles `MUST` implement the same IAM behavior for shared modules.
- API parity includes path, method, operationId, schema, status code, envelope, error, security scheme, pagination, and idempotency semantics.
- Database parity includes logical table names, isolation keys, entity IDs, status values, token hash fields, and audit/security event facts.
- SDK parity means `@sdkwork/iam-service` and `@sdkwork/iam-runtime` can switch generated app/backend SDK clients without changing React UI code.
- Local/private Rust may issue tokens locally, but token validation, AppContext, ShardingContext, permission evaluation, and tenant isolation remain logically identical.

## 9. Acceptance Checklist

- [ ] Database tables use `iam_` prefix and include the complete shared table set.
- [ ] App API prefix is `/app/v3/api`; backend API prefix is `/backend/v3/api`.
- [ ] Login/session APIs exist only in app-api.
- [ ] Application login/session integration follows `IAM_LOGIN_INTEGRATION_SPEC.md`.
- [ ] Per-application SSO entry mode is environment-scoped, defaults to local login, and follows `IAM_SSO_SPEC.md`; only a consumed valid SSO transaction can mint a target session while SSO is effective. SSO shares authentication only and never bypasses the target session's login scope, membership, assurance policy, or token isolation.
- [ ] Backend SDK clients expose `iam.*` resources and no `auth.*` namespace.
- [ ] OperationIds are resource-style and SDK-friendly.
- [ ] Protected operations use `Authorization: Bearer <JWT auth_token>` and `Access-Token: <JWT access_token>`.
- [ ] Login/session creation does not trust inbound auth/context headers and derives tenant from real IAM user/tenant data.
- [ ] Login with one or more active organization memberships returns `LOGIN_CONTEXT_SELECTION` instead of choosing a default organization.
- [ ] Both `authToken` and `accessToken` include matching `tenant_id`, `organization_id`, `login_scope`, `user_id`, and `session_id` claims.
- [ ] Both tokens carry the installation's `ownership_scope`, matching the `iam_application_installation` row and the `iam_session` row; issuance fails closed when a request declares a different scope, and `USER` issuance fails closed for any subject other than the installation's owner.
- [ ] Neither `authToken` nor `accessToken` carries `data_scope`, `permission_scope`, role-code arrays, or any other variable-length or mutable content. An issue-time test asserts the forbidden-claim set is absent from the rendered payload.
- [ ] Every rendered credential passes the entrypoint header budget assertion (§5.2); a rendered token stays within `6112` bytes and a dual-token pair stays within the `16 KiB` whole-header-block budget minus the reserve.
- [ ] Authorization scope is resolved server-side through the framework port (§5.6) and no request path compares a freshly resolved scope against a credential copy of that scope.
- [ ] The `iam.authorization_scope` cache namespace declares `sensitivity = credential`, `consistency = coordination_critical`, `failureMode = fail_closed`, and a bounded TTL; negative results are cached and counted separately from load failures.
- [ ] RBAC, role-exclusion, session context-switch, and session-revocation commands invalidate the affected scope cache within the same successful operation, and invalidation is reachable from the writer.
- [ ] New IAM `tenant_id` and `user_id` values are positive numeric snowflake strings that map to SQL `BIGINT` subject scope per `SUBJECT_ID_SPEC.md`; legacy opaque `iamu_` / `iamt_` ids are repaired or migrated.
- [ ] Token signing and validation use tenant-bound signing keys with key id and tenant binding checks.
- [ ] API key operations resolve a server-side API key record and never trust raw key claims alone in production.
- [ ] The `iam_api_key` record (or tenant-local equivalent) persists `tenant_id`, `organization_id` (`0` or non-zero), `app_id`, subject, hashed secret, global lookup handle, `status`, expiry, and revocation, and resolves tenant scope in one indexed lookup without scanning tenants (§5.3.1).
- [ ] API key and OAuth record organization scope follows the access-token scope contract: `0` is tenant-level and a non-zero value is organization-level, and neither is inferred from a request field (`API_SPEC.md` section 10.5).
- [ ] Tenant lifecycle status gates login, refresh, token validation, API key use, OAuth bearer use, and protected requests; a non-active tenant fails with `40303` without deleting its rows.
- [ ] OAuth bearer open-api operations resolve a server-side token/session record and never trust raw bearer claim strings alone in production.
- [ ] OAuth access tokens for an SSO authority client resolve as `federation` purpose and are rejected by resource OAuth-bearer validation, including co-deployed same-issuer/same-`app_id` cases.
- [ ] Open-api IAM ingress uses `IamOpenApiWebRequestContextResolver` with route-manifest auth modes instead of handler-local credential parsing.
- [ ] Application bootstrap uses `@sdkwork/iam-application-bootstrap` and backend resources `iam.applications.register`, `iam.installations.*`, and `iam.accessCredentials.create`.
- [ ] No `plus_*`, `studio_*`, or separate IAM deployment table remains in bootstrap ownership.
- [ ] AppContext and ShardingContext are derived from verified token context.
- [ ] Appbase HTTP handlers consume typed `WebRequestContext`/`AppContext` and do not reparse credentials.
- [ ] Tenant and organization isolation is enforced in Java and Rust.
- [ ] Permissions use stable dotted codes.
- [ ] Role assignability, bootstrap defaults, and super-admin governance follow `PERMISSION_STANDARD_SPEC.md` and `IAM_RBAC_FEDERATION_SPEC.md`.
- [ ] Audit/security events are emitted for sensitive actions.
- [ ] React UI depends on IAM service/runtime contracts, not concrete SDK constructors or raw HTTP.
