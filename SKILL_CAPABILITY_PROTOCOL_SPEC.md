# Skill Capability Protocol Standard

- Version: 1.0
- Scope: authored agent skills that invoke protected SDKWork domain capabilities through a runtime capability bridge, the hosts that execute those skills, and tools that scaffold skill packages
- Related: `AGENT_SKILLS_SPEC.md`, `SKILL_USER_SPEC.md`, `API_SPEC.md`, `SDK_SPEC.md`, `IAM_LOGIN_INTEGRATION_SPEC.md`, `AUTHORIZATION_STATE_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `TEST_SPEC.md`, `NAMING_SPEC.md`

This standard defines how a skill script asks an agent runtime to invoke one typed
application API operation without owning authentication, user identity, or a second
network client. The authorization boundary is defined by `AGENT_SKILLS_SPEC.md`
section 10; this document defines the interoperable request and response contract.

## 1. Ownership And Package Boundary

Rules:

- A domain skill `MUST` live in the repository or authored module that owns its
  application API and generated SDK operation. The capability owner authors the
  workflow, request mapping, references, and scripts.
- The owning module `MUST` be the source of truth for the skill, its operation binding,
  and its verification. An integrating application, such as `sdkwork-birdcoder2`, `MUST
  NOT` duplicate or fork the domain skill package. The integrator installs or loads the
  owner's package and supplies the session and capability bridge.
- An integrator `MAY` author its own skill only for work it owns, such as assembling
  several domain capabilities into an application-specific workflow. That skill `MUST
  NOT` copy domain request mappings or scripts; it composes the owners' runtime
  capabilities.
- A domain skill `MUST` bind the complete capability set for the lifecycle it claims
  (`AGENT_SKILLS_SPEC.md` section 2.1), not one operation or one phase. When the user outcome
  composes a second domain, the skill stays one package owned by the primary domain; it binds the
  exact operations of both owners and maps the secondary contract itself without forking the other
  owner's skill package. A persistence destination or saved/not-saved branch `MUST NOT` become a
  separate skill.
- The following ownership examples are normative:

| User outcome | Owning module | Application SDK family |
| --- | --- | --- |
| Image generation or editing | `sdkwork-generations` | `@sdkwork/generations-app-sdk` |
| Video generation | `sdkwork-generations` | `@sdkwork/generations-app-sdk` |
| Knowledge-base retrieval or article work | `sdkwork-knowledgebase` | `@sdkwork/knowledgebase-app-sdk` |
| File search, upload, or download | `sdkwork-drive` | `@sdkwork/drive-app-sdk` |
| News search, reading, personalization, engagement, editorial lifecycle, and optional knowledge-base persistence | `sdkwork-news` | `@sdkwork/news-app-sdk` (reader capabilities), `@sdkwork/news-backend-sdk` (editorial capabilities, `surface: "backend"`), and `@sdkwork/knowledgebase-app-sdk` (optional persistence branch) |

- A skill package `MUST` be usable after installation from its own directory. It `MUST
  NOT` import authoring-repository source, generated SDK files, or an undeclared
  repository-relative runtime. Its only execution dependency outside the package is the
  runtime capability bridge defined by this standard and the documented runtime tools
  listed in `Inputs`.
- Provider, model, or OEM variation that does not change the workflow `MUST` be a
  capability binding or runtime configuration, not a second skill. A skill `MUST NOT`
  contain a provider-specific credential or manually select a different endpoint.
- A skill that invokes runtime capabilities under this standard `MUST` provide both `scripts/`
  and `references/request-contract.md`. The reference is the skill's concise binding to its
  owner API; it `MUST` cite the API/SDK authority and `MUST NOT` copy the full OpenAPI
  document. Other kinds of skill scripts remain governed by `AGENT_SKILLS_SPEC.md` section 5.

## 2. Capability Bridge Discovery

The **capability bridge** is a trusted host transport: a local loopback endpoint
provided by the application or, for integrations without one, an executable. It
owns the connection to the application session authority and/or authorized
capability gateway and performs the actual generated SDK call. It is not part of a
skill package.

Rules:

- A host-integrated application `SHOULD` expose its bridge through a loopback HTTP
  endpoint rather than requiring a separately installed executable. For each shell
  execution it `MUST` inject `DSH_SDKWORK_CAPABILITY_URL` and a short-lived
  `DSH_SDKWORK_CAPABILITY_TOKEN` scoped to that execution's Agent. The token
  authorizes only the local bridge request; it is not a user session or API
  credential and `MUST NOT` be mapped to a user identity, account, or payer.
- A skill script `MUST` prefer the host-provided URL and token when both are present
  and send the protocol request as `POST` JSON with
  `x-dsh-capability-token: <execution token>`. The bridge `MUST` bind only to
  `127.0.0.1` or `::1`, reject a missing, expired, or other execution's token, and
  validate the request before dispatch. Token values and request bodies `MUST NOT`
  be logged.
- A skill script `MUST` prefer the executable named by `SDKWORK_CAPABILITY_BIN` when
  no host endpoint is injected. When that environment variable is set and non-empty,
  it is used; otherwise the script may use `sdkwork-capability` from `PATH`.
- The value of `SDKWORK_CAPABILITY_BIN` is an executable file path, not a URL, shell
  expression, token, or argument list. The runtime may provide an adapter executable
  with a platform-appropriate extension.
- The executable bridge form is invoked as `<executable> invoke`. It reads one
  request from standard input and writes one response to standard output. Arguments,
  headers, environment variables, and request bodies `MUST NOT` carry user
  credentials, account identifiers, or context selectors.
- A skill script `MUST NOT` require a specific bridge implementation language. It
  speaks only the JSON protocol in this standard.
- The runtime `MUST` limit the bridge to operations registered for the current
  application and its available capabilities. An unregistered target is rejected before
  any business request is sent. Each supported surface is registered separately; an
  operation registered on the `app` surface is not reachable through a `backend` target,
  and a backend operation requires the resolved skill user's explicit backend capability
  grant.
- Before dispatch, the host `MUST` resolve the skill user declared by the running skill
  (`SKILL_USER_SPEC.md`), bind it to that profile's verified session (reusing a matching host
  session where allowed), and enforce the profile's exact capability allowlist. This resolution is
  host state; a request `MUST NOT` carry a skill-user id, account, or other identity selector.
  A missing, unbound, or unsigned profile returns the typed outcomes of section 4.1.

## 3. Request Contract

A request is one UTF-8 JSON object. The bridge `MUST` reject unknown top-level fields
and unsupported protocol versions.

| Field | Required | Rule |
| --- | --- | --- |
| `protocolVersion` | yes | The literal string `1.0`. |
| `requestId` | yes | An opaque non-empty string, 1 to 128 ASCII characters, unique for this invocation. The bridge `MUST` echo it. A script `MUST` generate it locally, for example with a UUID. |
| `target` | yes | The exact generated operation target described below. |
| `input` | yes | An object with zero or more supported parameter buckets. `{}` is valid when the operation has no input. |
| `idempotencyKey` | conditionally | Required when the owning operation contract declares idempotency or a retryable side effect; absent for pure reads when not declared. It is an opaque client-generated retry identity, not a user, account, or credential. |

### 3.1 Operation Target

`target` has exactly these fields:

| Field | Rule |
| --- | --- |
| `sdk` | The exact generated SDK package name, for example `@sdkwork/generations-app-sdk`. It is not aliased or resolved from a short display name. |
| `surface` | `"app"` for an application user capability or `"backend"` for a backend-admin capability. A backend target `MUST` be explicitly registered by the host and granted to the resolved skill user (`SKILL_USER_SPEC.md`); the host `MUST NOT` dispatch it under an app-only profile or session, and a bridge that does not implement it `MUST` reject it as `invalid-input` without fallback. |
| `operationId` | The exact `operationId` declared by the owning API and present in the generated SDK, for example `generations.images.textToImage`. |

The bridge `MUST` resolve these three fields to one generated SDK operation. It `MUST
NOT` accept a URL, HTTP method, arbitrary SDK method, service account, or unlisted
operation in their place.

A `backend` target names the exact generated backend-admin SDK package (for example
`@sdkwork/news-backend-sdk`) and an `operationId` declared by that backend API. The host
`MUST` verify the skill user's current backend-admin authorization with the owning
service on every call; a valid application user session alone `MUST NOT` satisfy a
backend capability, and `target.surface` `MUST NOT` upgrade authority by itself.

### 3.2 Input Buckets

`input` has only the buckets required by the generated SDK operation:

- `path`: path parameters by generated parameter name;
- `query`: query parameters by generated SDK parameter name;
- `body`: the generated request body object.

The bridge `MUST` validate values against the generated operation contract before
dispatch. Omitted buckets or fields remain omitted. A skill `MUST NOT` use an arbitrary
string field to change the operation, URL, headers, or runtime context.

The following are never legal protocol inputs:

- `Authorization`, `Access-Token`, cookies, API keys, or any bearer/session material;
- the acting user, tenant, organization, session, login scope, account, or payer;
- a base URL, URL override, HTTP method, or raw headers;
- a model name that is used to choose another vendor endpoint outside the declared
  `parameters`/`body` contract.

The runtime derives authorization context from the current application session or
delegated grant. A resource identifier in a path or body remains a target resource and
is authorized by the service; it is not an ambient context selector.

### 3.3 Idempotency And Retry Identity

Rules:

- A script `MUST` send a new `idempotencyKey` for each new logical side-effecting action.
  It `MUST` reuse the same key for a transport retry of that action.
- A script `MUST NOT` reuse an idempotency key for a deliberately new generation,
  upload, publication, or other new user action.
- A request retried after a session refresh or a resumed user interaction for the same
  logical action `MUST` keep the original idempotency key. The `requestId` identifies
  this invocation and may differ between retries.
- The bridge `MUST` map the key only through the operation's declared idempotency
  mechanism. It `MUST NOT` attach it as an arbitrary header. When a required key is
  absent or the operation has no safe retry mechanism, the bridge `MUST` fail closed
  rather than call a billable or ambiguous side effect as automatically retryable.

### 3.4 Example

```json
{
  "protocolVersion": "1.0",
  "requestId": "c5d73e72-88bd-48f8-9a9d-c11b44ff592e",
  "target": {
    "sdk": "@sdkwork/generations-app-sdk",
    "surface": "app",
    "operationId": "generations.images.textToImage"
  },
  "input": {
    "body": {
      "prompt": "A studio photograph of a blue ceramic teapot",
      "parameters": {
        "size": "1024x1024",
        "generationConfig": { "imageCount": 1 }
      }
    }
  },
  "idempotencyKey": "d0b04749-e10c-4fd3-89ea-cbf354e055ff"
}
```

## 4. Response Contract

A response is one UTF-8 JSON object. No other text may appear on standard output.
Diagnostics belong on standard error.

| Field | Required | Rule |
| --- | --- | --- |
| `protocolVersion` | yes | The literal string `1.0`. |
| `requestId` | yes | The request's `requestId`, or `null` only when the bridge could not parse a usable request. |
| `status` | yes | One status from section 4.1. |
| `result` | on `ok` | The value returned by the generated SDK operation after its standard envelope handling. No raw transport envelope or credential data may be added. |
| `error` | not on `ok` | An object with `code`, `message`, and `retryable`, plus optional `traceId` and `details`. |

Rules:

- `result` and `error` are mutually exclusive. `status: "ok"` requires `result` and
  forbids `error`. Every other status requires `error` and forbids `result`.
- `error.code` is a stable machine-readable identifier from the bridge, protocol, or
  platform ProblemDetail. `error.message` is safe for the user and contains no
  credential, authorization code, bearer URL, or secret.
- `error.retryable` is `true` only when retrying the same request with the same
  idempotency identity is authorized by the operation contract. It is `false` for all
  sign-in, consent, context, permission, grant, input, and quota outcomes. A script
  `MUST NOT` retry solely because an outcome says sign-in is required.
- `error.details` is optional bounded structured data, such as field errors or a retry
  delay. It `MUST NOT` carry tokens, full upstream bodies, or unrelated private data.
- The bridge `MUST` not return HTTP `401` or `403` as an ambiguous failure. It maps
  authentication, consent, login context, grant, permission, and quota outcomes to the
  statuses below while preserving a stable platform code and trace identity.

### 4.1 Status Values

| Status | Meaning |
| --- | --- |
| `ok` | The operation completed and `result` is present. |
| `auth-required` | The resolved skill user or current user has no usable application session, including a missing per-profile session (`skill_user.session_required`). The runtime owns the existing sign-in surface; the script stops dependent work. |
| `consent-required` | A user authorization or additional consent is required. The runtime owns that interaction. |
| `context-required` | The app has no unambiguous user, login, organization, or account context, or the declared skill user is absent, unbound, or ambiguous (`SKILL_USER_SPEC.md` section 8). The runtime owns selection and returns a safe configuration guide when the profile is missing. |
| `grant-invalid` | A delegated grant is missing, expired, revoked, or outside the current authority. The task pauses or stops; it does not refresh as an interactive token. |
| `permission-denied` | The authenticated principal lacks current permission, scope, membership, or entitlement. |
| `insufficient-balance` | The verified payer cannot fund the action. This is distinct from sign-in and permission. |
| `quota-exceeded` | A contracted usage limit is exhausted even when the payer or permission is otherwise valid. |
| `invalid-input` | The request or operation input violates the protocol or generated contract. |
| `not-found` | The authorized resource does not exist in the current scope. |
| `conflict` | A state or version conflict prevents the operation. |
| `rate-limited` | The service has temporarily limited the call. `retryable` is true only with an authorized retry identity. |
| `unavailable` | The bridge or service cannot produce a trustworthy result because of a transient transport or availability failure. |
| `failed` | A well-formed response, but the operation failed for a deterministic non-auth reason. |

An unknown status is not `ok`. A script `MUST` treat it as `failed` with a protocol
error; it `MUST NOT` guess that the operation succeeded.

An authorization outcome for a declared skill user `SHOULD` carry the safe `details`
`skillUser`, `configPath`, and `guide` references defined by `SKILL_USER_SPEC.md` section 8.
The script passes those details through unchanged so the skill can display the configuration
guide, and `MUST NOT` add a credential, account switch, or fallback request. A
`permission-denied` outcome for `skill_user.capability_not_granted` is permanent until the host
configuration changes; the script `MUST NOT` retry it as-is or through another profile.

## 5. Process And Script Contract

Rules:

- One process invocation handles one protocol request. The bridge writes exactly one
  response object. A valid response, including `auth-required` or another non-`ok`
  status, exits with code `0`; the caller decides behavior from `status`, not from the
  exit code. A non-zero bridge exit means no trustworthy response envelope was produced.
- A skill script `MUST` emit a valid response envelope for its own invocation, including
  when the bridge is absent or returns invalid JSON. It emits `unavailable` with a
  protocol/bridge error in those cases. It exits `0` whenever it wrote a valid envelope;
  a caller must inspect `status`.
- A skill script reads its domain input as one JSON object from standard input and
  writes one normalized response to standard output. It may offer `--help` for a human
  usage message. It `MUST NOT` read credentials from standard input, arguments, or
  environment variables.
- A script `MUST` resolve its own files relative to its installed location or
  `import.meta.url`, never the session working directory. It `MUST NOT` import generated
  SDK output or implement HTTP clients for protected domain operations.
- A production script `MUST` implement its named workflow completely: validate input,
  build the exact operation input, use one creation call, retrieve or poll by returned
  resource id, and normalize the final result. It `MUST NOT` require the model to invent
  raw HTTP requests or to complete a sequence described only in prose.
- A script that polls `MUST` use the returned resource id and read operations. It `MUST
  NOT` resubmit a create call to observe progress. A transient read failure is retried
  only under the operation contract; a create failure with an unknown outcome returns
  the traceable failure rather than issuing a second logical action.
- A script `MUST NOT` expose an arbitrary operation dispatcher or URL passthrough as its
  public workflow. Its CLI and data mapping reflect its named user outcome. A scaffolded
  generic starter `MUST` be completed or replaced before shipping.
- A script `MUST` preserve typed failure statuses. It may add local validation details,
  but it `MUST NOT` collapse sign-in, permission, grant, quota, and transport failures
  into one error or implement its own login or token refresh.
- A script `MUST NOT` print credentials, intermediate raw provider responses, or
  arbitrary logs to standard output. User-facing output is the protocol response or its
  documented final result summary.

## 6. Request Contract Reference

A skill that ships capability scripts under this standard `MUST` include
`references/request-contract.md` containing:

1. the scripts and the JSON input each accepts;
2. every `target.sdk`, `target.operationId`, and whether it is a read or a side effect, covering
   every phase and optional branch of the lifecycle the skill claims, including a composed
   secondary-domain persistence branch;
3. the input mapping from skill fields to generated SDK `path`, `query`, and `body`
   parameters, including defaults and validation;
4. the idempotency rule for every side-effecting operation;
5. the complete multi-step flow, polling or retrieval rule, and terminal conditions;
6. the normalized output and the semantic error statuses the script can return.

The reference `MUST` cite the owning API/SDK as authority and stay limited to the
skill's binding. It `MUST NOT` duplicate the full API schema, generated SDK types,
provider secrets, or raw HTTP examples.

## 7. Scaffold Contract

An SDKWork skill scaffold `MUST` generate a standard package at
`<module-root>/skills/<skill-name>/` with:

- a valid `SKILL.md` containing only the required canonical sections;
- `references/request-contract.md` with the ownership, target, and input placeholders;
- `scripts/` with a portable capability-bridge helper and a domain starter;
- the owning `skills/README.md` index entry.

The reference implementation lives at `tools/scaffold-agent-skill.mjs`. A minimal
capability-owner invocation is:

```bash
node <sdkwork-specs>/tools/scaffold-agent-skill.mjs \
  --root <owning-module-root> \
  --name <kebab-skill-name> \
  --sdk @sdkwork/<domain>-app-sdk \
  --operation <generated.operationId>
```

Repeat `--operation` for additional bound operations. The tool creates the package and
updates the owning `skills/README.md`; it never overwrites an existing skill.

Rules:

- The scaffold `MUST` validate the skill name, owning root, and output path before
  writing. It `MUST NOT` overwrite an existing skill or write outside the owning
  module's `skills/` directory.
- The scaffold `MUST` produce a package that passes the structural Skill checker. It
  `MUST` mark the domain-specific mapping, side-effect behavior, and acceptance checks
  as incomplete until the capability owner fills and verifies them.
- The scaffold `MUST NOT` generate a working login, token, billing, or protected HTTP
  implementation. Its generated helper contains only the protocol serialization and
  bridge invocation from this standard.

## 8. Verification

From a repository or application root:

```bash
node <sdkwork-specs>/tools/check-agent-skills.mjs --root .
```

The package checker verifies placement, structure, naming, and prohibited content. A
capability-owning repository `MUST` also test its scripts with a compliant bridge
stub or real runtime bridge:

- the exact `target` and `input` sent for each operation, for every lifecycle phase and optional
  save/not-save branch;
- one domain skill covers its lifecycle (no per-operation, per-script, or per-destination sibling
  skill), and the skill's declared capability set matches the phases it claims;
- one create call, same idempotency key across retries, and polling by resource id;
- each mapped status, including sign-in required, grant invalid, permission denied,
  insufficient balance, quota exceeded, rate-limited, and unavailable;
- skill-user resolution: reuse of a matching host session, a missing profile returning
  `context-required` with the guide, an unsigned profile returning `auth-required`, an unlisted
  capability returning `permission-denied`, and two concurrently signed-in profiles staying
  isolated (`SKILL_USER_SPEC.md` section 9);
- a `backend` target denied for an app-only profile or ungranted backend capability, an
  implemented backend target dispatched with the verified backend-admin session, and no fallback
  from backend to app or raw HTTP when the host does not implement the backend surface;
- no credentials, identity selectors, raw HTTP headers, or endpoint overrides in script
  input, output, or bridge request;
- the bridge-unavailable path still producing a valid response envelope;
- a scaffolded skill passing the structural checker and a freshly generated package
  refusing overwrite and traversal attempts.

Scaffold tooling `MUST` have its own automated tests. Verification results belong in the
owning repository's test evidence, not inside the skill package.
