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
`SOURCE_CONFIG_SPEC.md`, `TEST_SPEC.md`.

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

A repository that ships no client MUST NOT expose `prod`.

## 7. Verification

```bash
node <sdkwork-specs>/tools/check-online-dev-standard.mjs --root <repo>
node --test <sdkwork-specs>/tools/check-online-dev-standard.test.mjs   # checker self-test
<repo> pnpm prod -- --architecture all --dry-run      # plan evidence
```

The checker validates the profile carriers, the launcher surface registry, the
browser dev-server fan-out wiring, client coverage against `apps/*`, and the
presence of the contract document. A dry-run plan that lists every shipped
runtime target is the runtime evidence this spec asks for. A cloud-style
session is proven by the browser calling the declared edge directly and by the
edge's CORS preflight returning the renderer origin in
`Access-Control-Allow-Origin`.
