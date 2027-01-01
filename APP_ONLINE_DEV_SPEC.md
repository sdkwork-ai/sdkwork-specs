# App Online Dev Specification

Status: normative. Authority over `prod` — the local development surface that runs
one client of an SDKWork application against an already deployed environment.
`PNPM_SCRIPT_SPEC.md` section 3.1 defines the browser face of this capability;
this spec generalizes it to every runtime target an application ships (browser
PC/H5, mini program, Flutter, HarmonyOS, native) so that one governed command and
one set of declarations work for the whole client matrix.

Related authorities: `APP_RUNTIME_ENV_SPEC.md`, `BROWSER_RUNTIME_ENV_SPEC.md`,
`APP_RUNTIME_TOPOLOGY_SPEC.md`, `ENVIRONMENT_SPEC.md` section 5.1,
`IAM_CREDENTIAL_ENTRY_SPEC.md` section 4, `CORS_SPEC.md`, `SECURITY_SPEC.md`,
`SOURCE_CONFIG_SPEC.md`, `OEM_SURFACE_CONFIG_SPEC.md`, `APP_ACCESS_TOKEN_SPEC.md`,
`TEST_SPEC.md`.

---

## 1. Terms

| Term | Meaning |
| --- | --- |
| Online edge | The already deployed HTTPS origin a lifecycle environment serves, for example `https://api.birdcoder.com`. |
| Production profile | The `cloud.production` topology profile. It is the only profile `prod` may select. |
| Online dev surface | The local client process started by `prod`, plus its local tooling (dev server, bundler, device runner). |
| Runtime target | One client runtime the application ships: `pc`, `h5`, `mini-program`, `flutter`, `harmony`, `android`, `ios`, or another declared target. |
| Local runner | The tool that renders the runtime target on a workstation: Vite dev server, WeChat devtools project, `flutter run`, DevEco Studio / `hvigorw`, an emulator, or a device. |

## 2. Command contract

- A repository that exposes `prod` MUST resolve it to
  `deploymentProfile = cloud` and `environment = production`. The environment is
  never inferred from shell state, a default value, or a preceding command.
- `prod` MUST start only the online dev surface. It MUST NOT start a local API
  gateway, worker, database, migration, or seed process, and MUST NOT build,
  package, or deploy anything.
- `prod --architecture <id>` selects one runtime target. `all` selects every
  locally runnable surface the repository ships. An unknown or unavailable
  target MUST fail closed with the supported ids in the message.
- `--architecture` MAY accept a comma-separated list of ids so one session can
  start several runtime targets against the same selected edge. Duplicate ids
  collapse; an unknown id anywhere in the list fails before any surface starts.
- `--api-origin <https origin>` MUST only confirm an edge the selected profile
  declares. It MUST NOT be able to repoint the profile or introduce a second
  authority. An undeclared value fails before any surface starts.
- A browser surface MUST use the selected deployed edge as its API base by
  default, exactly like the deployed cloud client: the browser document may be
  served locally, but every API call targets `<edge>`. The deployed edge MUST
  allow the developer workstation origin in its local debug CORS allow-list
  (for example `GATEWAY_CORS_LOCAL_DEBUG_ORIGINS` or the admin-managed CORS
  policy) before cloud-style debugging can succeed.
- `--browser-api-origin <https origin>` MAY only confirm the API base of a
  browser surface; the value MUST be a declared edge. It applies to browser
  surfaces only.
- `--same-origin-fanout` is the explicit fallback for deployments that cannot
  allow a workstation origin: the browser keeps the renderer origin and the dev
  server proxies the API prefixes to the selected edge. It MUST warn, MUST be
  opt-in, and MUST NOT change the lifecycle identity or the selected edge.
- `--port` applies to browser surfaces only; selecting it together with more
  than one surface fails closed.
- `--dry-run` MUST print the resolved plan (profile, edge, per-target runner and
  injected keys) and start nothing. The plan is the verification artifact of
  this spec.
- Startup MUST fail closed when the selected edge is unreachable (`/healthz`).
  An explicit `--allow-unreachable` may be offered for offline diagnosis; it
  MUST warn and MUST NOT silently continue.

## 3. Edge authority

- The selected profile MUST declare the online edge:
  `SDKWORK_<APP>_WEB_DEV_API_PROXY_TARGET` (primary edge) and
  `SDKWORK_<APP>_WEB_DEV_API_PROXY_TARGETS` (allow-list). Values are
  domain-only HTTPS origins: no loopback, no port, no credentials, no path,
  query, or fragment.
- The edge carriers are development-only. They MUST NOT be consumed by a build,
  release, or deploy artifact, and no build output may embed a workstation
  origin.
- `--api-origin` and `--browser-api-origin` MUST be validated against the
  allow-list. The profile stays the single edge authority.
- One online dev session MUST have one selected edge. Mixing edges inside one
  session (for example PC against `api.birdcoder.com` and Flutter against
  `api.sdkwork.com`) is forbidden.

## 4. Runtime target matrix

Every shipped runtime target MUST be reachable through the same command and the
same selected edge. The transport differs per target; the contract does not.

| Runtime target | Local runner | Edge injection | Rules |
| --- | --- | --- | --- |
| `pc`, `h5` (browser) | Vite dev server on the renderer port | Client SDK base URLs point at the selected edge (`<edge>/app/v3/api`), exactly like the deployed cloud client. The edge MUST allow the renderer origin (`http://127.0.0.1:<port>` / `http://localhost:<port>`) in its local debug CORS allow-list. | Same-origin fan-out (`--same-origin-fanout`) is the explicit fallback: renderer-origin bases plus a server-side proxy for deployments that cannot allow a workstation origin. The selected edge and the lifecycle identity stay unchanged in both modes. |
| `mini-program` | WeChat/Alipay devtools project built from the generated runtime env | Generated runtime env pins the single selected edge (`<edge>` or `<edge>/app/v3/api`) | The overlay MUST be generated into the build output or another generated path; committed profile files MUST NOT be edited per session. Devtools "skip domain verification" is a workstation setting, not a contract. |
| `flutter` | `flutter run` on a selected device | Compile-time defines: API base `<edge>/app/v3/api`, `SDKWORK_DEPLOYMENT_PROFILE=cloud`, `SDKWORK_ENVIRONMENT=production`, profile id | A missing `flutter` toolchain or device fails closed with guidance. Defines MUST be passed on the command line, never committed to a source file. |
| `harmony` | DevEco Studio / `hvigorw` with the generated runtime env | Generated `config/app/runtime-env.<profile>.json` projection for the selected edge | The generated projection is a dev artifact; committed environment profiles stay untouched. Preview remains with the platform IDE. |
| native (`android`, `ios`) | Emulator/device run of the app build | Build-time configuration value or equivalent define | Where a repository ships no automatable local runner it MUST document the manual step and MUST fail closed instead of pretending to start one. |

Every runtime target MUST call the edge the plan selected. For non-browser
targets the edge is always an absolute base. For browser targets the default is
the same absolute base (cloud style); only the explicit `--same-origin-fanout`
fallback uses the local renderer origin with a server-side proxy.

## 5. Credentials and security

- The online dev surface MUST NOT embed a fixture, generated, or local bootstrap
  access token. A production lifecycle environment only accepts a provisioned
  credential from a private secret source, or an interactive IAM login.
- The session MUST NOT register applications, provision credentials, or seed
  data as a side effect of starting a client.
- The session MUST NOT widen a deployed CORS allow-list. Cloud-style local access
  requires the deployment to have declared the workstation origins beforehand;
  a session that finds them missing reports the failure instead of silently
  switching to another transport. The `--same-origin-fanout` fallback is the
  only alternative and MUST be selected explicitly.
- Starting an online dev session MUST NOT be treated as release, deploy, or
  packaging evidence.

## 6. Repository adoption

A repository that ships clients and exposes `prod` MUST:

1. Declare a surface registry in its launcher: one entry per shipped runtime
   target with id, application root, runner kind, and edge-injection strategy.
2. Support each declared target through `prod --architecture <id>` and `all`.
3. Keep the edge in the `cloud.production` topology profile and the local ports
   in the same profile or its environment overlays.
4. Declare the renderer origins the browser surfaces use and confirm the
   deployed environment allows them in its local debug CORS allow-list, or
   document the `--same-origin-fanout` fallback and when to use it.
5. Record a session in the standard private runtime state so `pnpm stop` can
   reclaim it, and never touch deployed services when stopping.
6. Document the command, the selected-edge rule, the per-target local runner,
   and the credential posture in its online dev contract document.
7. Add a contract test that pins the target registry, the injected keys, the
   fail-closed branches, and the dry-run plan.
8. Enable the checker:
   `node <sdkwork-specs>/tools/check-online-dev-standard.mjs --root .`.

`prod` is mandatory for an independent module whose `apps/` directory contains
both a runnable PC Vite application root and a runnable H5 Vite application root
(each with its own `package.json` and Vite config). Such a repository MUST
expose the fixed `prod` script and MUST support:

```bash
pnpm prod -- --oem-domain birdcoder.com
```

The command MUST verify the selected domain binding, start both browser roots,
and keep their surface-specific OEM carriers and public application tokens
isolated. A repository MAY satisfy this through the standard shared
`tools/oem-browser-online-dev.mjs` launcher instead of duplicating OEM
resolution, token validation, ports, proxies, and process supervision. The
shared launcher is the preferred implementation for generated application
families; a bespoke launcher remains valid when it satisfies sections 2-7.
Missing `prod`, or a `prod` that cannot select the OEM domain, is a compliance
failure rather than an opt-in skip.

A repository that ships no client MUST NOT expose `prod`.

## 7. OEM-selected online development

An OEM-hosting repository is one with `etc/oem/oem.catalog.json`. When such a
repository exposes `prod`, it MUST support an OEM mode selected by an explicit
domain. This section is normative for that mode; sections 2-6 continue to apply
to the common command, lifecycle pin, client-only process boundary, credential
posture, session ownership, and fail-closed behaviour.

### 7.1 Domain selection and binding authority

- OEM mode MUST accept both `pnpm prod -- --oem-domain <domain>` and the
  equivalent process variable `SDKWORK_OEM_DOMAIN`; `--oem-domain=<domain>` is
  the same input. These are the only OEM selectors. A binding key, catalog
  `default`, `VITE_SDKWORK_OEM`, and a value recorded in a tracked profile MUST
  NOT select an OEM online-dev session.
- The normalized domain MUST resolve through the canonical OEM binding resolver
  to exactly one release-enabled binding whose `brand.primaryDomain` equals the
  requested domain. Unknown, ambiguous, staged (`release.enabled=false`),
  malformed, or disabled bindings MUST fail before any renderer starts.
- OEM mode remains pinned to `cloud.production`. The selected binding's
  `environments.production.apiBaseUrl` is the session edge, and its
  `environments.production.applicationBaseUrl` is the application origin. Both
  MUST be domain-only HTTPS origins. `--api-origin`, `--browser-api-origin`, or
  another profile value MUST NOT replace that edge; a launcher that accepts
  such flags in OEM mode may use them only to confirm the binding-selected
  origin and MUST reject a mismatch.
- A repository without an OEM catalog continues to use the declared profile
  edge rules of section 3. A repository with an OEM catalog MAY require an
  explicit domain for `prod`; when it offers a no-domain compatibility path,
  that path MUST preserve the ordinary pinned-profile contract and MUST be
  documented separately from OEM mode.

### 7.2 Per-surface config and credentials

- For every selected browser surface, the launcher MUST verify the selected
  binding's domain-named `<domain>.<surfaceId>.cloud.production.env` file
  through `assertOemSurfaceConfigFile` (or an equivalent call to the standard
  surface-config verifier). The file MUST belong to the selected binding and
  profile; a missing, stale, swapped-domain, or default-brand file fails closed.
- Verified values MUST agree with the selected binding: OEM key and primary
  domain, `cloud.production`, the chosen edge, application origin, surface
  identity, and that surface's deploy-application anchor. A value from another
  binding, environment, deployment profile, or sibling surface MUST fail.
- Each browser surface carries its own public application access token from its
  own verified surface file. The launcher MUST validate its claims against the
  selected binding and surface (`app_id`/`aud`, tenant and organization,
  environment, deployment profile, runtime target, and scope) before serving.
  PC and H5 tokens MUST NOT be interchanged, and a PC token must never be
  inherited by the H5 renderer or the reverse.
- OEM online dev is a development surface: it MUST NOT rewrite canonical
  `.env.<profile>` carriers, topology profiles, or generated OEM surface files,
  and it MUST NOT mint, repair, or print credentials. Missing or stale
  materialization is reported with the exact
  `oem-build-context.mjs --root . --oem-domain <domain>` remediation; the
  developer materializes explicitly before retrying.
- Each renderer receives only its own verified surface overlay. Shared parent
  process values from the repository's default-brand profile MUST NOT win over
  that overlay. The overlay is for the local renderer process only and MUST NOT
  become a build or deployed runtime input.

### 7.3 Adaptive browser delivery

- When an OEM-hosting browser application declares co-hosted PC and H5
  renderers behind the Adaptive Web ingress,
  `pnpm prod -- --oem-domain <domain>` with no `--architecture` MUST start every
  declared OEM browser renderer for that delivery and wait for all of them to
  become ready before accepting requests. Desktop device classes are routed to
  PC and mobile classes to H5 through the same ingress; the selected binding
  and profile are shared by both renderers.
- A renderer that is missing, exits during startup, fails its readiness probe,
  or exits during the session MUST stop the OEM session with a non-zero result.
  The launcher MUST NOT keep serving desktop requests from the mobile renderer
  or mobile requests from the desktop renderer after the intended sibling is
  unavailable. A port conflict is a startup failure, never permission to reuse
  or silently replace another process.
- Cloud style is the default OEM transport: the browser document is local, but
  every API base comes from the selected binding's verified edge. A deployment
  that cannot allow the workstation origins may use the explicit
  `--same-origin-fanout` fallback only when the launcher implements it without
  changing the selected binding, lifecycle identity, or per-surface token.
  Otherwise the flag MUST fail closed in OEM mode. Neither transport may widen
  the deployed CORS policy.

### 7.4 Plan, evidence, and session lifecycle

- `pnpm prod -- --oem-domain <domain> --dry-run` MUST resolve and verify the OEM
  context and print the OEM key and domain, `cloud.production`, selected edge,
  application origin, verified surface-config paths, adaptive entry, each
  renderer's application root and port, and the selected transport. It MUST NOT
  print access tokens or start a process, mutate a file, or make a network
  request. Verification may read the selected credential carriers locally.
- A real OEM session MUST check the selected edge's `/healthz` before serving.
  It records the standard private development-session file with the supervisor,
  renderer child pids, profile, runtime target, owned bindings, OEM key, and
  domain so `pnpm stop`, `SIGINT`, and `SIGTERM` reclaim the full local tree.
- OEM mode is an online development surface only. It is never build, package,
  release, deployment, or production-readiness evidence.

### 7.5 Adoption and verification

A repository with an OEM catalog that exposes `prod` MUST document the OEM
command and dry-run plan in its online-dev contract, state that the domain
selects the binding, describe per-surface credential isolation, and provide
contract tests for at least: domain option/environment parsing, successful
context resolution, wrong/staged/unknown domains, a missing or mismatched
surface config or token claim, and the browser-delivery failure policy. The
standard checker MUST report an OEM-capable repository whose `prod` launcher
does not accept `--oem-domain`/`SDKWORK_OEM_DOMAIN`, does not resolve through
the binding authority, does not verify domain-named surface configs, or does
not validate application access tokens.

### 7.6 Local OEM debugging capability layers

Local OEM debugging is a first-class `prod` capability with two explicitly
separated layers:

1. **Registered OEM debug (normative default).** A repository with
   `etc/oem/oem.catalog.json` resolves the explicit domain through its OEM
   binding, verifies the domain-named PC/H5 `cloud.production` surface files and
   each surface's public application token, and starts both renderers against
   the selected binding edge. This is the only layer that may claim an OEM
   binding identity or carry SDKWork public application credentials.
2. **Unregistered scaffold presentation preview.** A scaffold repository with
   runnable PC/H5 roots but no OEM catalog may use the shared local preview
   registry only to preview brand/domain presentation. The launcher MUST report
   `local-oem-presentation-unbound`, MUST NOT mint, borrow, or print a public
   application token, and MUST state that authenticated API calls are
   unavailable. Once a repository declares an OEM catalog, this fallback MUST
   NOT apply: unknown, ambiguous, staged, swapped, or incomplete bindings fail
   closed.

For repository families with generated PC/H5 apps, the shared
`<sdkwork-specs>/tools/oem-browser-online-dev.mjs` is the canonical
implementation of local OEM debugging. It discovers one runnable Vite root per
browser architecture, verifies carriers before spawn, assigns isolated local
ports, injects only that renderer's surface environment and token, rewrites the
served `/runtime-env.json` or `/runtime-env.js` API origins to the selected OEM
edge, and exposes stable loopback URLs through a local development proxy. The
proxy forwards Vite HMR and assets, injects no production credential of its own,
and never widens deployed CORS. Both renderers must return stable readiness
responses before the session is announced. `--dry-run` performs carrier/token
verification and prints the exact PC/H5 URLs, surface IDs, config paths, proxy
targets, and runner commands without starting a process.

Every future independent module that adds runnable PC and H5 application roots
MUST add the fixed `prod` script in the same change. The repository checker
returns `PROD_REQUIRED_PC_H5` when either root exists without `prod`, so the
requirement is enforced at module level rather than left to release-time
manuals. Standard-launcher adoption is checked for the OEM selector, canonical
binding resolution, domain surface verification, and public-token verification.
The launcher and its contract tests are part of the platform standard; an
application module must not fork or silently weaken them.

## 8. Verification

```bash
node <sdkwork-specs>/tools/check-online-dev-standard.mjs --root <repo>
node --test <sdkwork-specs>/tools/check-online-dev-standard.test.mjs   # checker self-test
<repo> pnpm prod -- --architecture all --dry-run      # plan evidence
<oem-repo> pnpm prod -- --oem-domain <domain> --dry-run  # OEM plan evidence
```

The checker validates the profile carriers, the launcher surface registry, the
browser dev-server fan-out wiring, client coverage against `apps/*`, and the
presence of the contract document. A dry-run plan that lists every shipped
runtime target is the runtime evidence this spec asks for. A cloud-style
session is proven by the browser calling the declared edge directly and by the
edge's CORS preflight returning the renderer origin in
`Access-Control-Allow-Origin`.

For OEM mode, the dry-run output plus the contract tests above are the
repository-side evidence. The matching runtime evidence is that both declared
renderers become ready behind the adaptive ingress, each renderer carries its
own surface token and brand identity, browser requests target the selected
binding's production edge, and stopping either renderer terminates the session
without cross-renderer fallback.
