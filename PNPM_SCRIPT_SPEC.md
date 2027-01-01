# SDKWork pnpm Script Standard

- Version: 1.2
- Scope: public `package.json#scripts` command names for SDKWork application repositories, application roots, app surface roots, and TypeScript/JavaScript packages, plus the pnpm runtime and dependency-install policy those commands run under
- Related: `README.md`, `SOUL.md`, `SDKWORK_WORKSPACE_SPEC.md`, `NAMING_SPEC.md`, `APPLICATION_GATEWAY_SPEC.md`, `APP_RUNTIME_TOPOLOGY_SPEC.md`, `APP_RUNTIME_TOPOLOGY_NAMING.md`, `APP_PAD_ARCHITECTURE_SPEC.md`, `CONFIG_SPEC.md`, `ENVIRONMENT_SPEC.md`, `DEPLOYMENT_SPEC.md`, `RELEASE_SPEC.md`, `APP_MANIFEST_SPEC.md`, `GITHUB_WORKFLOW_SPEC.md`, `SDKWORK_DEPLOY_SPEC.md`, `SUPPLY_CHAIN_SECURITY_SPEC.md`, `TEST_SPEC.md`, `TYPESCRIPT_CODE_SPEC.md`

This standard defines the public `pnpm` command surface for SDKWork. It prevents each application from inventing application-code-prefixed or locally ordered commands such as `drive:dev`, `cloudrouter:dev`, or `im:dev`.

The command name must describe the action and standard runtime axis. Product-specific implementation belongs behind a standard dispatcher, manifest, topology profile, workflow config, or internal runner script.

## 1. Goals

Rules:

- SDKWork automation `MUST` be able to run common application tasks without knowing the product name.
- Repository root commands `MUST` use one public vocabulary across applications.
- Application-code tokens `MUST NOT` be the first segment of public root scripts.
- Application differences `MUST` be expressed through `runtimeTarget`, `database`, `deploymentProfile`, `environment`, manifests, and topology profiles, not through application-code-prefixed script names.
- Command examples in standards, README files, agent instructions, and runbooks `MUST` use this standard vocabulary.

## 2. Command Layers

SDKWork uses four command layers.

| Layer | Owner | Purpose | Public automation surface |
| --- | --- | --- | --- |
| Repository root | application repository | Cross-application development, build, release, deployment, verification orchestration | Yes |
| App surface root | PC, H5, Flutter, native, mini program, backend/admin UI, docs, or equivalent app surface | Local renderer/package development and build | Yes, but scoped to that app surface |
| Package root | feature package, SDK wrapper, docs package, native host package | Package-local typecheck, test, build, lint | Package-local only |
| Internal runner | `scripts/`, `tools/`, package CLI, Rust/Cargo, Gradle, Flutter, Tauri, Vite | Implementation details | No |

Rules:

- Repository root commands are the stable automation contract.
- App surface and package commands may be narrower, but they should still use standard base names such as `dev`, `build`, `typecheck`, `lint`, `test`, and `clean`.
- Internal runner names may contain product names when the file is application-owned, but those names `MUST NOT` leak into public root script names.
- Root commands `SHOULD` call a standard dispatcher such as
  `node scripts/sdkwork-command.mjs ...` or a thin equivalent wrapper, unless
  the task-specific standard requires direct canonical-tool delegation. The
  `api:assembly:*` commands in section 7 are such an exception.
- Vendored upstream source trees under `external/`, `third_party/`, and `vendor/` are excluded from application-owned script-name validation. SDKWork-owned wrappers and workspace packages around them remain in scope.
- Historical release records under `docs/release/` and tool-owned scratch plans such as `.mimocode/` are not active command documentation and are excluded. Current README, AGENTS, guides, references, runbooks, architecture decisions, and migration instructions remain in scope.

## 2.1 Shared Application Lifecycle Framework

SDKWork application roots `SHOULD` compose the lifecycle from the three shared
framework authorities instead of copying orchestration logic into each project:

| Authority | Responsibility |
| --- | --- |
| `sdkwork-app-topology` | Local `sdkwork-app` facade, topology v5 validation, resolved runtime plans, environment loading, and development process orchestration |
| `sdkwork-github-workflow` | Build, package, sign, SBOM, publish, release matrix, and reusable GitHub workflow planning |
| `sdkwork-specs/tools/deployctl.mjs` | Typed deployment plan validation, immutable artifact evidence, apply, health verification, and rollback |

Rules:

- Public root scripts `MUST` remain thin aliases to the shared facade or an
  equally thin repository wrapper. They `MUST NOT` duplicate topology process
  ordering, profile selection, artifact matrix calculation, publication, or
  deployment side effects.
- Applications using `pnpm exec sdkwork-app` `MUST` declare a pinned
  `@sdkwork/app-topology` workspace or release dependency. They `MUST NOT`
  depend on an undeclared globally installed CLI or a fixed parent-directory
  checkout layout.
- The shared framework `MUST` resolve the existing application manifest,
  topology, workflow, source-config, and deploy declarations. It `MUST NOT`
  introduce a second application identity or parallel deployment-mode manifest.
- Application-specific implementation commands `MAY` remain in the private
  `_sdkwork:*` namespace. These hooks are consumed by the shared facade and are
  not public automation commands, release documentation, or a replacement for
  the standard lifecycle contract.
- Topology process hooks use responsibility-specific private namespaces:
  `_sdkwork:client:*` for local client processes, `_sdkwork:gateway:*` only for
  canonical API gateway processes, and `_sdkwork:runtime:*` for workers,
  protocol ingress, realtime hosts, simulators, or other non-gateway runtime
  processes. A device or realtime edge runtime `MUST NOT` be placed under the
  gateway namespace.
- The canonical root facade is:

```json
{
  "dev": "pnpm dev:standalone",
  "dev:standalone": "pnpm exec sdkwork-app dev --deployment-profile standalone",
  "dev:cloud": "pnpm exec sdkwork-app dev --deployment-profile cloud",
  "stop": "pnpm exec sdkwork-app stop",
  "build": "pnpm exec sdkwork-app build",
  "test": "pnpm exec sdkwork-app test",
  "check": "pnpm exec sdkwork-app check",
  "verify": "pnpm exec sdkwork-app verify",
  "clean": "pnpm exec sdkwork-app clean"
}
```

- A private hook `MUST` be named `_sdkwork:<phase>` or
  `_sdkwork:dev:<standalone|cloud>`. The public command `MUST` select the
  profile; the private hook supplies only application-specific tool commands.
- The public lifecycle verb and the private hook form a pair, and the pairing is
  bidirectional for `build`, `test`, `check`, `verify`, and `clean`:
  - A public verb that delegates to the facade (`pnpm exec sdkwork-app <verb>`)
    `MUST` have the matching `_sdkwork:<verb>` hook. The facade aborts with
    `missing private lifecycle hook _sdkwork:<verb>` when the hook is absent, so
    a delegating public verb without its hook is a script that cannot run.
  - A `_sdkwork:<verb>` hook `MUST` be selected by the matching public verb.
    A hook that no public command selects is dead weight: it is reachable only
    by invoking the private name directly, which section 2 forbids.
  - `check:pnpm-script-standard` enforces both directions; neither a
    hook-less facade delegation nor an unreachable private hook passes.
- Applications `MUST NOT` implement private `_sdkwork:stop` process-selection
  logic. The shared facade owns stop semantics through its scoped heartbeat
  registry plus topology-declared `bindEnv` and managed-resource drivers.
  Private development runners remain migration-only and `MUST` declare their
  owned TCP bindings in topology until they are replaced by generic topology
  processes.
- Release and deployment public scripts `MUST` delegate to the workflow or
  deploy framework and preserve phase-first profile order. Product packaging
  hooks may be called by `agent.workflow.json` lifecycle steps, but a public
  release script `MUST NOT` invoke `_sdkwork:release:*` directly and bypass the
  workflow matrix, validation, or evidence gates.
- `pnpm dev` remains exactly equivalent to `pnpm dev:standalone`; adding a
  private hook must never change that default.

## 3. Required Root Commands

Every SDKWork application repository root `MUST` expose these commands:

```text
pnpm dev
pnpm dev:standalone
pnpm dev:cloud
pnpm build
pnpm test
pnpm check
pnpm verify
pnpm clean
```

Meanings:

| Command | Meaning |
| --- | --- |
| `dev` | Delegate to `dev:standalone` as the transparent default development workflow |
| `dev:standalone` | Start `standalone.development`, including the local application deployment unit and declared local dependencies |
| `dev:cloud` | Start local developer-facing clients against already deployed `cloud.development` API surfaces without starting local API, gateway, or database processes |
| `stop` | Stop only the processes attributable to this repository's development workflow |
| `build` | Build the default production artifact or default app surface |
| `test` | Run the default stable test subset for the repository |
| `check` | Run static standards, generated-artifact, dependency, config, or policy checks without packaging a release |
| `verify` | Run the merge-ready verification aggregate for the repository |
| `clean` | Remove reproducible local build/test artifacts (`dist/`, tool-native cache directories, and framework-owned temporary state) without deleting git-tracked source files, build-critical source contracts (see `CODE_STYLE_SPEC.md` §7), checked-in config, secrets, databases, or user-private runtime files |

When a repository root exposes `dev`, it `MUST` also expose `stop`. A `stop` command
MUST scope process selection to the owning repository or its explicitly configured
runtime bindings. It MUST NOT terminate processes merely because they share a generic
executable name such as `node`, `cargo`, `java`, or `python`.

The canonical implementation is the shared facade's session-scoped stop
(`pnpm exec sdkwork-app stop`), which reads the repository's own development
session registry and reclaims only the supervisor, its recorded children, and
the ports it owns. A repository-wide or workspace-wide process killer is
therefore forbidden as an application root's `stop`: it operates on every
checkout process rather than on the session this repository created.
`sdkwork-specs/tools/stop-sdkwork-workspace-processes.mjs` is reserved for
workspace-level infrastructure repositories that deliberately own the whole
local stack, and `check:pnpm-script-standard` rejects it in an application root
and in an app surface root.

Development profile rules:

- Root `dev` `MUST` directly delegate to `dev:standalone` through `pnpm
  dev:standalone` or `pnpm run dev:standalone`; it must not independently
  reproduce the standalone flags.
- `dev:standalone` `MUST` resolve to `deploymentProfile = standalone` and
  `environment = development` through its delegation chain.
- `dev:cloud` `MUST` resolve to `deploymentProfile = cloud` and
  `environment = development` through its delegation chain.
- `dev:cloud` `MUST NOT` select a local database, run database bootstrap, or
  autostart application/platform API processes. It loads explicit remote
  surface URLs from `cloud.development` source config and fails before client
  startup when a required URL is absent.
- `dev:cloud` `MUST NOT` fall back to `standalone.development`, loopback API
  defaults, or `cloud.production`. An approved local tunnel remains explicit
  topology config rather than an implicit command fallback.
- `stop` after `dev:cloud` stops only processes created by the local
  development session and never operates on deployed cloud services.

### 3.1 `prod` — local development surface against a deployed environment

`prod` is the single governed exception to "development commands exist only for
`development`". It exists so a developer can run a fully live-reloading local
client against an already deployed production environment (for example to
reproduce a production-only defect) without building, packaging, or mutating any
deployment. It is a development surface, not a deployment command.

Rules:

- A repository that exposes `prod` `MUST` resolve it to
  `deploymentProfile = cloud` and `environment = production` through its
  delegation chain (for example
  `pnpm exec sdkwork-app dev --deployment-profile cloud --environment production`).
  It `MUST NOT` infer the environment from shell state or from a default.
- `prod` `MUST` start only the developer-facing client surface and its local dev
  tooling. It `MUST NOT` start a local API gateway, edge runtime, database,
  worker, migration, or seed process; those surfaces stay the deployed
  environment's responsibility.
- The browser client `MUST` carry the deployed lifecycle identity and, by
  default, the deployed edge as its API base — the same `cloud`-style base the
  deployed client uses (`APP_ONLINE_DEV_SPEC.md` §4). The deployment `MUST`
  allow the developer workstation origin in its local debug CORS allow-list
  (`GATEWAY_CORS_LOCAL_DEBUG_ORIGINS` or the admin-managed CORS policy) before
  cloud-style local debugging can succeed; the dev surface `MUST NOT` widen that
  allow-list itself. Where a deployment cannot allow a workstation origin, the
  explicit `--same-origin-fanout` fallback serves the API prefixes through the
  local dev server, keeps the renderer origin as the document base, and `MUST`
  warn instead of pretending the two modes are equivalent.
- The selected profile's deployment values `MUST` stay domain-only (no loopback
  and no port-bearing URL) so that no build or deploy artifact can inherit a
  developer workstation origin. Only the profile's declared local dev binds
  (`WEB_DEV_INGRESS_BIND`, renderer ports) may carry ip+port values.
- `prod` `MUST` fail closed: an unreachable remote surface aborts startup rather
  than falling back to a local stack, and a production lifecycle environment
  `MUST` receive a provisioned access credential from a private secret source.
  A generated local fixture credential is never valid for a production
  environment.
- `prod` `MUST NOT` be treated as release, deploy, or packaging evidence.
  Shipping to a deployed environment stays with `release:*`, `deploy:*`, and the
  module's `bin/` entrypoints.
- `prod` is optional for repositories without a runnable PC+H5 browser pair.
  It is mandatory for every independent module that contains runnable PC and
  H5 Vite application roots under `apps/`; that entry point `MUST` accept
  `-- --oem-domain birdcoder.com` as specified by `APP_ONLINE_DEV_SPEC.md`
  sections 6-7. A repository that exposes it `MUST` record the local
  surface (ingress bind, renderer ports, fan-out target) in its topology profile
  and `MUST` document the command in its browser access contract.
- The name is fixed: `prod` carries no runtime-target, database, or profile axes,
  because it selects exactly one lifecycle environment and one deployment
  profile. Environment-suffixed forms such as `dev:prod`, `prod:staging`, or
  `preview:prod:*` are not part of this exception.

`prod` is not browser-only. Every runtime target an application ships — mini
program, Flutter, HarmonyOS, native, and browser — `MUST` be reachable through
the same `prod` entry point and the same selected edge. The per-runtime edge
injection, fail-closed rules, credential posture, and the adoption checklist are
normative in `APP_ONLINE_DEV_SPEC.md`; this section remains the browser-surface
face of that capability. A repository that ships a non-browser client and
exposes `prod` `MUST` also satisfy the runtime-target matrix of that spec.

For a repository with `etc/oem/oem.catalog.json`, `prod` `MUST` also support
OEM-selected online development through `pnpm prod -- --oem-domain <domain>`
(or `SDKWORK_OEM_DOMAIN`). The explicit domain resolves the selected binding and
its `cloud.production` edge; the launcher verifies the domain-named PC/H5
surface configs and each surface's own public application token before starting
the local renderers. It never selects from the catalog default or
`VITE_SDKWORK_OEM`, never rewrites committed carriers, and never falls back to
the default brand or another renderer. Adaptive PC/H5 repositories start both
renderers behind the adaptive ingress by default and stop the session if either
fails. The full domain-selection, credential-isolation, transport, dry-run, and
audit contract is normative in `APP_ONLINE_DEV_SPEC.md` section 7.

Cloud-mode development domain access (normative body and SDK base URL
resolution: `APP_RUNTIME_TOPOLOGY_SPEC.md` §4.2, `SDK_SPEC.md` §5.1):

- `dev:cloud` in every repository `MUST` bind its client base URLs to the
  locally started platform gateway development process (the base URL exposed
  by the `sdkwork-api-cloud-gateway` repository's `dev` command, for example
  `http://127.0.0.1:3900`), so a developer can quick-start, deploy, and debug
  against one local edge process. It `MUST NOT` hardcode remote
  `api-dev.<base-domain>` domains into the dev surface: domain-based access is
  a cloud-mode build concern, not a dev concern.
- The opt-in anchor is the `SDKWORK_LOCAL_PLATFORM_API_GATEWAY_HTTP_URL`
  variable declared in `etc/topology/cloud.development.env` (normally
  `http://127.0.0.1:3900`). Two aligned consumers bind gateway-attached base
  URLs to it for `cloud.development`:
  - Runtime (`@sdkwork/app-topology`): `sdkwork-app dev` rewrites
    `*_PLATFORM_API_GATEWAY_HTTP_URL` entries and any URL entry whose host
    matches the deployed platform gateway host (scheme-insensitive, so
    `ws(s)://` edges match too) to the local gateway origin before spawning
    dev processes; URL paths and query strings are preserved. Separate service
    edges (agents, voice, drive application hosts, ...) keep their remote
    values.
  - Materialization (`sdkwork-specs/tools/materialize-client-env.mjs`): vite
    dotenv surfaces (`.env.<profileId>`) apply the same binding (plus folding
    of stale `;`-joined multi-origin lists to the primary origin), so
    `loadEnv`-based dev servers and dev proxy targets resolve the local edge.
- Cloud-mode **builds** are the domain-based surfaces: `build:<client>:<env>:cloud`
  (§4.2) `MUST` consume the environment cloud API edge origins declared in
  `cloudApiBaseUrl` (`https://api-dev.<base-domain>` … `https://api.<base-domain>`,
  `ENVIRONMENT_SPEC.md` §5.1.0.1). Build/deploy runtime documents keep the full
  registered `<base-domain>` family; dev dotenv surfaces keep single-origin
  values that URL-consuming dev tooling (dev proxy targets, SDK base URL
  readers) can parse.
- Higher environments are consumed in cloud mode through the build families of
  §4.2 (`build:<client>:test:cloud`, `build:<client>:staging:cloud`,
  `build:<client>:prod:cloud`) against the deployed
  `api-test`/`api-staging`/`api` edge. They `MUST NOT` become additional
  `dev:<environment>:*` public entry points; `dev` and `dev:cloud` remain the
  only `dev:`-prefixed development commands. A local development surface aimed
  at a deployed higher environment uses the separately named `prod` entry point
  of §3.1, never an environment-suffixed `dev:` name.
- A repository that serves or exercises the API edge on a developer workstation
  `MAY` expose an idempotent local DNS binding helper (for example
  `install:hosts`) that maps the registered `api-<suffix>.<base-domain>` host
  family to the loopback address. Such a helper `MUST` derive the host family
  from the deployment source config, operate only inside a marker-scoped block,
  and `MUST NOT` modify unrelated host entries or non-SDKWork domains.

When the capability exists, the repository root `MUST` expose the matching command family:

| Capability | Required commands |
| --- | --- |
| Runtime start, stop, or preview | `start`, `stop`, `preview` |
| TypeScript/JavaScript package verification | `typecheck`, `lint`, `format`, `format:check` |
| Release packaging | `release:plan`, `release:build`, `release:stage`, `release:package`, `release:validate`, `release:publish` as applicable |
| Deployment | `deploy:plan`, `deploy:apply`, `deploy:rollback`, `deploy:validate` as applicable |
| API materialization | `api:materialize`, `api:materialize:check`, `api:check` |
| SDK generation | `sdk:generate`, `sdk:generate:check`, `sdk:check` |
| Database operations | `db:plan`, `db:init`, `db:migrate`, `db:seed`, `db:status`, `db:validate`, `db:materialize:contract`, `db:bootstrap`, `db:drift`, `db:drift:check`, `db:postgres:plan`, `db:postgres:init`, `db:postgres:migrate` when PostgreSQL is used |
| IAM application bootstrap | `admin:bootstrap:app`, `check:iam-application-bootstrap`, `test:contract:iam-application-bootstrap` when bootstrap tooling exists |
| Gateway operations | `gateway:run`, `gateway:plan`, `gateway:build`, `gateway:package`, `gateway:validate`, `gateway:matrix` |
| Topology | `topology:validate`, `topology:plan` as applicable |
| Supply-chain evidence | `sbom:generate`, `sbom:check` as applicable |
| Commercial distribution | `release:sign`, `release:notarize`, `release:submit` as applicable |

## 4. Script Name Grammar

Repository root script names `MUST` follow:

```text
<command>[:runtimeTarget][:database][:deploymentProfile][:tier]
```

The first segment `MUST` be a standard command or standard tool namespace. The
list below is normative and is mirrored verbatim by
`tools/check-pnpm-script-standard.mjs`; a name that is allowed by only one of the
two is a defect in the standard.

Allowed command or namespace first segments:

```text
dev
prod
start
stop
preview
build
test
check
verify
align
clean
typecheck
lint
format
release
deploy
up
down
import
desktop
mobile
db
api
sdk
gateway
topology
workflow
sbom
nginx
schema-registry
docs
perf
migrate
install
admin
models
downloads
skills
app-store
smoke
```

Rules:

- Use `api`, not `apis`, for new root scripts.
- Use `sdk`, not application-specific SDK prefixes such as `file-sdk`, for cross-application SDK generation and verification commands. Domain-specific package commands may keep narrower names inside the owning package.
- `up` and `down` are the container-orchestration lifecycle used by the deployment
  infrastructure to bring a Compose environment up or down; `start` and `stop`
  remain the process-lifecycle commands for a runnable application root.
- `import` selects the source-import profile of a build-time composition step. It
  is not a data-import command and `MUST NOT` be used for database seeding, which
  belongs to `db:seed`.
- `schema-registry` is the tool namespace of `SCHEMA_REGISTRY_SPEC.md`, implemented
  by `sdkwork-web-framework` (`crates/sdkwork-web-schema-registry`,
  `tools/schema_registry/`). Table, frontend, and API registry composition and
  their verification commands use it.
- `check:<standard>` and `verify:<standard>` are read-only. The sanctioned
  remediation for the same standard is exposed as `align:<standard>`, which is the
  mutation counterpart of the matching `check:<standard>` and `MUST` delegate to
  the standard's own fixer tool. The retired plural namespace `alignment:*`
  `MUST NOT` be reintroduced.
- Runtime targets `MUST` be exposed through action-first scripts such as `dev:browser`,
  `dev:desktop`, `build:desktop`, `build:container`, `build:android-native`,
  `build:ios-native`, `dev:flutter-android`, and `release:package:mini-program`.
  Desktop and mobile hosts additionally expose the `desktop:*` and `mobile:*`
  host families (section 4.1) as equivalent aliases.
- A host family is a top-level developer entry, not a second naming system. The
  action-first runtime-target names remain canonical, and every family command
  `MUST` resolve to exactly one of them.
- Root `dev:browser` and `dev:desktop` are normalized development defaults.
  When present, each `MUST` resolve to `database = postgres`,
  `deploymentProfile = standalone`, and `environment = development`,
  either by delegating to `dev:<target>:postgres:standalone`
  or by passing equivalent explicit flags such as `--database postgres`,
  `--deployment-profile standalone`, and `--environment development`.
  Cloud development variants use explicit suffixed scripts such as
  `dev:browser:cloud` or `dev:desktop:cloud`. A client/native module may expose
  `dev:desktop:sqlite` only to validate its declared client-local SQLite store;
  that suffix does not select SQLite for an application gateway, backend
  service, worker, or other server process. `dev:browser:sqlite` is forbidden
  because a browser bundle does not own an embedded SQLite database.
- Root `dev:standalone` and `dev:cloud` are deployment-profile shortcuts that
  select the repository's default developer-facing runtime target. More
  specific commands retain the grammar
  `dev:<runtimeTarget>[:database]:<deploymentProfile>`.
- Every supported developer-facing client target `SHOULD` expose both profile
  variants, for example `dev:desktop:standalone` / `dev:desktop:cloud`,
  `dev:capacitor-ios:standalone` / `dev:capacitor-ios:cloud`,
  `dev:flutter-android:standalone` / `dev:flutter-android:cloud`, and
  `dev:ios-native:standalone` / `dev:ios-native:cloud`. Cloud variants never
  include a database axis or start a local gateway.
- Desktop hosts with Electron packaging `SHOULD` expose `dev:desktop:electron`
  and `build:desktop:electron` (and optional `build:desktop:electron:prod`);
  these select the Electron host while keeping the same renderer dev server,
  profile defaults, and PostgreSQL database rules as the Tauri host.
- Desktop hosts with Capacitor packaging `SHOULD` expose `dev:desktop:capacitor`
  and `build:desktop:capacitor` (and optional
  `build:desktop:capacitor:prod`); these select the Capacitor host while
  keeping the same renderer dev server, profile defaults, and PostgreSQL
  database rules as the Tauri host.
- Client build commands are profile-neutral by default, such as
  `build:desktop`, `build:capacitor-ios`, `build:flutter-android`, and
  `build:ios-native`. A profile-specific client build is allowed only when
  code, permissions, signing identity, entitlement, or store identity differs;
  endpoint selection alone is not sufficient reason to duplicate an artifact.
- Tool or platform names such as `browser:*`, `tauri:*`, `electron:*`, `docker:*`,
  `android:*`, `ios:*`, `harmony:*`, `flutter:*`, and `mini-program:*` `MUST NOT`
  be public root, app surface, or package-local script names when they represent
  a runtime target or tool. The tool remains an internal runner detail behind the
  standard action-first script or the `desktop:*` host family.
- `desktop:*` is the reserved desktop host-family prefix (section 4.1.1). It
  `MUST` be followed by an allowed action and optional host/profile axes; other
  `desktop:*` forms are rejected. `mobile:*` is the parallel mobile host-family
  prefix (section 4.1.2) with the same rule.
- `tauri`, `electron`, and `capacitor` `MUST NOT` appear as public script
  runtime target suffixes such as `dev:tauri`, `dev:electron`, or
  `dev:capacitor`; use `dev:desktop`, `build:desktop`, or `desktop:dev` instead.
  When a specific native host must be selected, use an explicit host suffix such
  as `dev:desktop:electron`, `dev:desktop:capacitor`, `build:desktop:electron`,
  or `desktop:dev:capacitor`; the default `dev:desktop` / `desktop:dev` remains
  the Tauri host.
- Docker-compatible runtime artifacts `MUST` map to `runtimeTarget = container`,
  not to a public `docker:*` command family.
- Tool namespaces (`nginx`, `docs`, `perf`, `migrate`, `models`, `downloads`,
  `skills`, `app-store`, `workflow`, `schema-registry`, `topology`, `sbom`,
  `admin`) are action-first. Their second segment `MUST NOT` be a deployment
  profile, runtime target, database alias, environment alias, or quality tier,
  because these namespaces select an operation rather than a runtime. Their
  action vocabularies are normative in section 4.5.
- `app-store:*` is the SDKWork application-store catalog namespace (catalog
  seed, catalog update, catalog verification). It `MUST NOT` be used for
  third-party store submission: shipping a signed artifact to the Apple App
  Store, Google Play, Huawei AGC, or Microsoft Store is the release lifecycle's
  `release:submit` phase (section 8).
- Release and deploy second segments come in two accepted shapes. The
  canonical shape is a lifecycle phase (`release:<phase>[:runtimeTarget]:
  <deploymentProfile>`). The second is a free-form release-lane helper such as
  `release:assert-ready`, `release:sbom-evidence`, or
  `release:verify-packed-install`, which exists because a repository needs a
  release-lane operation that is not one of the seven lifecycle phases.
- A free-form release-lane helper `MUST NOT` begin with a lifecycle phase name
  followed by `-`. Such a name is ambiguous to automation, which can no longer
  tell the phase from the helper: use `release:sign:desktop`, not
  `release:sign-installers`, and `release:package:sbom`, not
  `release:package-sbom`.

### 4.1 Host Families

Two host families provide the top-level developer entry for native hosts:
`desktop:*` for PC desktop roots (section 4.1.1) and `mobile:*` for mobile
roots (section 4.1.2). Both are host-aware: the family selects the concrete
host or platform through an explicit axis, and the omitted axis value is the
owning root's declared default host for that class.

A root `MUST NOT` expose a host family for a host class it does not own. A root
that owns more than one host inside the same class `MUST` use the action-first
runtime-target names (section 4) instead of that family, because a single
omitted axis value can no longer identify the host.

#### 4.1.1 Desktop Host Family

PC desktop roots expose a `desktop:*` command family as the top-level developer
entry for native desktop hosts. The family is host-aware: it defaults to the
Tauri host and selects the Electron or Capacitor host with an explicit
`electron` or `capacitor` axis.

Grammar:

```text
desktop:<action>[:<host>][:<deploymentProfile>]
```

Allowed actions: `dev`, `build`, `check`, `test`, `release`, `package`,
`preview`, and `smoke`.

Allowed host axes: `tauri` (default), `electron`, and `capacitor`.

Allowed profile axes: `standalone` and `cloud` (plus `postgres`/`sqlite`
database and `development`/`test`/`staging`/`demo`/`prod`/`production`/`local`
environment suffixes where the action accepts them).

Examples:

```text
pnpm desktop:dev                 # 默认宿主 tauri，等价 pnpm dev:desktop
pnpm desktop:dev:electron        # Electron 宿主，等价 pnpm dev:desktop:electron
pnpm desktop:dev:capacitor       # Capacitor 宿主，等价 pnpm dev:desktop:capacitor
pnpm desktop:dev:standalone      # standalone profile（默认宿主 tauri）
pnpm desktop:dev:cloud
pnpm desktop:build               # 默认宿主 tauri，等价 pnpm build:desktop
pnpm desktop:build:electron
pnpm desktop:build:electron:prod
pnpm desktop:check               # 默认宿主校验（tauri config）
pnpm desktop:test
pnpm desktop:release
```

Rules:

- `desktop:dev` / `desktop:build` `MUST` resolve to the same defaults as
  `dev:desktop` / `build:desktop` (PostgreSQL, standalone, development) and are
  their equivalent aliases, not separate semantics.
- `desktop:*` commands with no host axis use the Tauri host; the Electron and
  Capacitor hosts are always explicit (`desktop:dev:electron`,
  `desktop:dev:capacitor`).
- The `desktop:*` family applies to root, app-surface, and package-local scripts
  under the same constraints as `dev:desktop` / `build:desktop`.
- `desktop:*` is a native-host family. It is not a web/browser alias; use
  `dev:browser` for browser development.

#### 4.1.2 Mobile Host Family

Mobile roots expose a `mobile:*` command family as the top-level developer
entry for mobile hosts. The family is platform-aware and mirrors the desktop
host family: it selects the platform with an explicit `ios`, `ipados`, or
`android` axis, and omitting the axis selects the owning root's declared
default platform.

Grammar:

```text
mobile:<action>[:<platform>][:<deploymentProfile>]
```

Allowed actions: `dev`, `build`, `check`, `test`, `release`, `package`,
`preview`, and `smoke`.

Allowed platform axes: `ios`, `ipados`, and `android`.

Allowed profile axes: `standalone` and `cloud` (plus
`development`/`test`/`staging`/`demo`/`prod`/`production`/`local`
environment suffixes where the action accepts them).

Examples (H5 Capacitor root):

```text
pnpm mobile:dev                  # 默认平台的移动开发入口
pnpm mobile:dev:ios              # 等价 pnpm dev:capacitor-ios
pnpm mobile:dev:android          # 等价 pnpm dev:capacitor-android
pnpm mobile:build:ios:prod       # 等价 pnpm build:capacitor-ios:prod
pnpm mobile:check:android        # 等价 pnpm check:capacitor-config:android
pnpm mobile:release:android
```

Rules:

- A `mobile:*` command `MUST` resolve to the runtime target that the owning
  root's mobile host profile declares for the selected platform. The mapping is
  fixed by the host: an H5 Capacitor root maps `ios` to `capacitor-ios` and
  `android` to `capacitor-android`; a Flutter root maps them to `flutter-ios`
  and `flutter-android`; a native mobile root maps `android` to
  `android-native` and `ios` to `ios-native`; a PC or pad root's tablet targets
  map `ipados` to `tablet-ipados` and `android` to `tablet-android`.
- A pad root `MUST` expose the action-first tablet commands
  `dev:tablet-ipados`, `dev:tablet-android`, `build:tablet-ipados`, and
  `build:tablet-android` for every target it ships, plus `test:tablet-adaptation` and the
  production build variants. `test:tablet-adaptation` is a test-suite id, not a
  runtime target. Its `pnpm dev` `MUST` start the declared default
  tablet host instead of a browser renderer, and it `MUST NOT` expose browser,
  desktop, server, or container development commands for the pad surface.
- A root `MUST NOT` expose `mobile:*` when it owns more than one mobile host
  (for example both a Capacitor and a Flutter mobile host). Such a root uses
  action-first runtime-target names such as `dev:capacitor-ios` and
  `build:flutter-android`, because the platform axis no longer identifies the
  host.
- `mobile:dev` and `mobile:build` `MUST` resolve to the same defaults as the
  equivalent action-first command for their platform (`deploymentProfile =
  standalone`, `environment = development`) and are equivalent aliases, not
  separate semantics.
- The action-first runtime-target names remain canonical: `dev:capacitor-ios`,
  `build:capacitor-android`, `build:flutter-ios`, `build:android-native`,
  `build:tablet-ipados`, and their siblings. The `mobile:*` family is a
  top-level convenience entry, not a replacement, and a root `MAY` expose
  either or both.
- `mobile:*` is a native-host family. It is not a browser alias; use
  `dev:browser` for browser development.
- Store submission is not a `mobile:*` action. Shipping a signed mobile
  artifact to a store lane belongs to the release lifecycle (section 8).

### 4.2 Browser Client Build Family (PC And H5)

Adaptive Web browser clients (`apps/sdkwork-<code>-pc`, `apps/sdkwork-<code>-h5`)
expose a standard environment-scoped build command family at the **repository
root** and at each **browser app surface root**.

Grammar:

```text
build:<clientArchitecture>:<environment>[:<deploymentProfile>]
```

Repository root examples (every environment exists for both profiles; the
profile segment is omitted for the default `standalone` profile):

```text
pnpm build:pc:dev            # standalone.development (default profile)
pnpm build:pc:test
pnpm build:pc:staging
pnpm build:pc:prod
pnpm build:h5:dev
pnpm build:h5:test
pnpm build:h5:staging
pnpm build:h5:prod
pnpm build:pc:dev:cloud      # cloud.development (unified api-dev.<domain> edge)
pnpm build:pc:test:cloud
pnpm build:pc:staging:cloud
pnpm build:pc:prod:cloud
pnpm build:h5:dev:cloud
pnpm build:h5:test:cloud
pnpm build:h5:staging:cloud
pnpm build:h5:prod:cloud
```

App surface root examples (same lifecycle environments, no architecture axis):

```text
pnpm build:dev
pnpm build:test
pnpm build:staging
pnpm build:prod
pnpm build:dev:cloud
pnpm build:test:cloud
pnpm build:staging:cloud
pnpm build:prod:cloud
```

Rules:

- `<clientArchitecture>` `MUST` be `pc` or `h5`. These identify Adaptive Web
  surface roots, not generic runtime targets.
- `<environment>` `MUST` use lifecycle aliases from `ENVIRONMENT_SPEC.md`:
  `dev`, `test`, `staging`, `prod` — plus `demo` (normalizing to the `demo`
  lifecycle tier) for repositories that declare a `demo` environment in
  `etc/sdkwork.deployment.config.json`. The base four aliases normalize to
  `development`, `test`, `staging`, and `production` before Vite mode and
  runtime config selection; the canonical runner
  (`tools/build-browser-client.mjs`) supports all five.
- Demo-tier rule: a repository whose deployment config declares
  `environments.demo` `MUST` expose the full demo build family
  (`build:<client>:demo[:cloud]` at the root and `build:demo[:cloud]` at the
  app surfaces; `check-browser-build-scripts.mjs` enforces it when declared).
  Repositories without a declared demo tier `MAY` omit it. Docker install of
  the demo tier is standardized in `DOCKER_SPEC.md` §3.
- `<deploymentProfile>` `MAY` be omitted; omitted means `standalone`
  (the default profile). Explicit values are `standalone` or `cloud`.
- Vite mode `MUST` be `<deploymentProfile>.<environment>` (for example
  `standalone.production` or `cloud.production`).
- Vite `build.outDir` `MUST` resolve to `dist/<deploymentProfile>/<environmentAlias>/`
  where `<environmentAlias>` is `dev`, `test`, `staging`, or `prod` and
  `<deploymentProfile>` is `standalone` or `cloud` — for example
  `dist/standalone/dev/`, `dist/cloud/prod/`. The profile subtree keeps
  `standalone` and `cloud` builds for the same environment coexisting without
  overwriting each other. Bare `dist/` and environment-only `dist/<env>/`
  layouts are forbidden (`FRONTEND_CODE_SPEC.md` §7,
  `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md` §2.1).
- Repository roots that own a PC or H5 browser app surface `MUST` expose the
  matching `build:pc:*` and/or `build:h5:*` commands for every lifecycle
  environment **and** for both `standalone` (omitted) and `cloud` (explicit
  `:cloud` suffix) profiles.
- App surface roots `MUST` expose `build:dev`, `build:test`, `build:staging`,
  `build:prod` (standalone) and `build:<env>:cloud` for every lifecycle
  environment when the surface is a Vite browser client.
- Root and app-surface build commands `MUST` delegate to the shared canonical
  runner `node <sdkwork-specs>/tools/build-browser-client.mjs` or a thin
  repository wrapper that forwards equivalent flags. They `MUST NOT` invent
  local Vite mode or output-directory conventions.
- `build:pc:*` and `build:h5:*` are build-only commands. They `MUST NOT`
  start dev servers, databases, or gateways.
- Runtime environment sources follow `runtime-env.<deploymentProfile>.<environment>.json`
  under the app `etc/browser/`; each build materializes exactly one selected
  source into the public deploy-time document before Vite runs
  (`ENVIRONMENT_SPEC.md` §5.1.0.1 for the standalone same-origin and unified
  `api-*` cloud edge value rules).
- Packaging: the `standalone` server package bundles its own PC/H5 production
  builds; `cloud` server packages do not carry browser assets — the cloud
  PC/H5 bundles (`dist/cloud/prod`) are the CDN-publishable artifacts produced
  by the same command family.
- Container and Docker workflows `MAY` invoke the same runner against a cloned
  module checkout under `SDKWORK_SPACE_ROOT` so each sibling application can
  be built independently without rebuilding the whole workspace.
- Legacy profile-only browser build names such as bare `build:standalone`
  remain migration aliases at app surfaces; when present they `MUST` delegate
  to the canonical runner for `--environment prod --deployment-profile
  <profile>`. New automation `MUST` use the environment-scoped family above.
- A repository that declares `runtime.supportedDeploymentProfiles =
  ["standalone"]` in its `agent.app.config.json` is exempt from the cloud
  command family (for example `sdkwork-webserver`, `SDKWORK_WEBSERVER_SPEC.md`
  §17.4). `tools/check-browser-build-scripts.mjs` reads that declaration and
  only requires the commands for the declared profiles. Every other repository
  `MUST` expose the full standalone + cloud family.

Validation:

- `node tools/check-browser-dist-layout.mjs --root <repo>`
- `node tools/check-browser-build-scripts.mjs --root <repo>`
- `node tools/check-pnpm-script-standard.mjs --root <repo>`

### 4.3 Container Module Browser Build Family

Standalone gateway containers mount one shared `sdkwork-space` checkout and
build sibling module browser clients without rebuilding the whole workspace.
Host-side module repositories use the same canonical runner as section 4.2.

Grammar:

```text
build:container:module:browser
build:container:standalone
```

Repository root examples (`sdkwork-webserver` operator surface):

```text
pnpm build:container:module -- --module sdkwork-im --architecture all --environment dev --reload
pnpm build:container:module -- --module sdkwork-im --architecture pc --environment prod --deployment-environment production --in-container
pnpm build:container:module:browser -- --module sdkwork-im --architecture pc --environment dev
pnpm build:container:standalone
```

`build:container:module` is the preferred operator entrypoint. It rebuilds every
owned PC/H5 surface by default (`--architecture all`), selects the lifecycle
mode through `--environment` / `--deployment-environment`, supports host or
in-container toolchains, and may `--reload` the matching webserver service after
the dist output is written.

Container entrypoint examples (same runner, resolved under
`$SDKWORK_SPACE_ROOT/sdkwork-space/<module>`):

```text
build-browser --module sdkwork-im --architecture all --environment dev --reload-static
docker compose run --rm webserver build-browser --module sdkwork-im --architecture pc --environment dev
```

Rules:

- Host module builds `MUST` use `pnpm build:pc:<env>` / `pnpm build:h5:<env>`
  at the module repository root, or delegate to
  `node <sdkwork-specs>/tools/build-browser-client.mjs` with equivalent
  flags. They `MUST NOT` invent local Vite modes or bare `dist/` outputs.
- Container module builds `MUST` delegate to
  `scripts/docker/build-module-browser.mjs`, which forwards to
  `build-browser-client.mjs` against the mounted checkout.
- `<module>` `MUST` be a sibling repository directory name such as
  `sdkwork-im`, not an application-code alias.
- `<environment>` accepts lifecycle aliases (`dev`, `test`, `staging`, `prod`)
  and normalizes to runtime config before Vite mode selection.
- Built artifacts `MUST` land in
  `apps/sdkwork-<code>-{pc,h5}/dist/<profile>/<envAlias>/` so Docker entrypoints and
  Adaptive Web static delivery can resolve `dist/dev`, `dist/prod`, and the
  other lifecycle aliases without profile-specific path forks.
- Legacy `docker:build:*` / `docker:up:*` script names remain migration
  aliases in operator repositories only. New automation `MUST` use
  `build:container:*`, `up:container:*`, and `down:container:*`.

Workspace verification:

- `node tools/sweep-browser-build-workspace.mjs --workspace <sdkwork-space-root>`
- `node tools/align-browser-build-scripts.mjs --workspace <sdkwork-space-root>`

### 4.4 Unified Container Install Bundle

The unified install image is built exactly once per release and carries no
environment binding. Environment selection and instance count are deployment
inputs resolved at container start, never at image build time.

Grammar:

```text
build:container:install
deploy:apply:standalone:docker
```

Repository root examples:

```text
pnpm build:container:install
pnpm build:container:install -- --tag 0.1.0 --out dist/docker-install
pnpm deploy:apply:standalone:docker -- --environment production --replicas 3
pnpm deploy:apply:standalone:docker -- --environment development --down
```

The same commands apply to every unified-bundle application. For
`sdkwork-api-cloud-gateway` the environments are `development`, `test`,
`staging`, and `production` (the bundle env set matches the application's
declared lifecycle environments).

`build:container:install` packages the self-contained install bundle:

```text
<application>-install-<version>.bundle/
  image.tar.gz / image.sha256 / image.env
  compose/docker-compose.bundle.yml       # environment-neutral multi-instance template
  compose/docker-compose.bundle-edge.yml  # optional app-specific edge overlay
  env/<environment>.env.example           # one per declared environment
  deploy.sh / manifest.json / README.md
```

Rules:

- One image, every environment: the image `MUST NOT` bake environment,
  domain, database, or credential values. The entrypoint resolves the
  application environment variable (`SDKWORK_WEBSERVER_ENVIRONMENT`,
  `GATEWAY_ENVIRONMENT`, ...) and deployment inputs at container start.
- Every environment supports N instances. Each instance is one compose
  project (`<application>-<environment>-i<index>`) with a unique node
  identity, its own host port, and the per-environment shared network plus
  shared secrets/data volumes. Only application-designated instances publish
  edge host ports (for example the sdkwork-webserver 80/443 import plane on
  instance 1).
- Shared PostgreSQL and Redis are prerequisites for multi-instance
  deployment. Instance 1 starts first, completes database migration, and
  reaches health before instances 2..N start. Application-specific singleton
  services (for example the gateway knowledgebase-rpc sidecar) stay
  single-instance per environment and start before instance 1.
- `deploy.sh` is the single generic bundle entrypoint; it `MUST` require an
  explicit `--environment`, fail before side effects when it is missing or
  unknown, and stay idempotent (re-running updates the existing stack).
- `deploy:apply:standalone:docker` runs the bundle deploy script from the
  repository root with explicit environment and replica arguments.
- Bundle artifacts are immutable release outputs (`release:package:*` phase
  semantics); they `MUST NOT` rebuild a different image during deployment.

### 4.5 Tool Namespace Contracts

Section 4 lists tool namespaces in the allowed first-segment set. A name that
passes the first-segment check is not automatically governed: unless the
namespace carries a contract, `<namespace>:<any-suffix>` passes with no rule
behind it. This section supplies that contract.

Every tool namespace is action-first. The action vocabularies below are
normative; adding an action requires updating this table in the same change.
Reworded actions are not additions: prefer the existing action and put the
discriminator in a trailing axis.

| Namespace | Owning authority | Purpose | Recognized actions |
| --- | --- | --- | --- |
| `docs` | `DOCUMENTATION_SPEC.md` | Documentation site and API-reference generation and delivery | `dev`, `start`, `serve`, `preview`, `watch`, `build`, `generate`, `gen-files`, `catalog`, `api`, `check`, `verify`, `clear`, `deploy`, `install`, `debug`, `lunaria` |
| `nginx` | `NGINX_SPEC.md` | nginx plan, render, config import, and operator deployment | `plan`, `render`, `import`, `normalize-toml`, `validate`, `deploy` |
| `perf` | the owning repository's performance workflow | Performance baselines, benchmarks, and capacity evidence | `baseline`, `benchmark`, `report`, `compare`, `check` |
| `models` | the model catalog authority | Model catalog synchronization, validation, and evidence | `sync`, `check`, `validate`, `audit`, `diff`, `align`, `seed`, `evidence`, `freshness`, `migrate` |
| `downloads` | the download catalog authority | Download catalog refresh and verification | `check`, `update`, `seed` |
| `skills` | the skills catalog authority | Skills catalog seeding and mirroring | `seed`, `check`, `update` |
| `app-store` | the application-store catalog authority | SDKWork application-store catalog seeding and update | `seed`, `update`, `update-create`, `check` |
| `workflow` | `GITHUB_WORKFLOW_SPEC.md` | Workflow matrix, client-surface materialization, host binding | `matrix`, `hosts`, `build-agents-app-sdk`, `build-client-surfaces`, `align-client-composition`, `materialize-client-env`, `materialize-client-surfaces` |
| `migrate` | `MIGRATION_SPEC.md` | Repository-local data or fixture migration helpers | repository-declared verb |
| `schema-registry` | `SCHEMA_REGISTRY_SPEC.md` | Table, frontend, and API registry composition and verification | `compose`, `validate`, `check`, `render` |
| `topology` | `APP_RUNTIME_TOPOLOGY_SPEC.md` | Topology validation and resolved runtime plans | `validate`, `plan` |
| `sbom` | `SUPPLY_CHAIN_SECURITY_SPEC.md` | SBOM generation and verification | `generate`, `check` |
| `admin` | `IAM_APPLICATION_BOOTSTRAP_SPEC.md` | IAM application bootstrap, administrator credential recovery, and inspection | `bootstrap`, `reset`, `check` |

Rules:

- The second segment of a tool-namespace script `MUST NOT` be a deployment
  profile (`standalone`, `cloud`), a runtime target (`browser`, `desktop`,
  `server`, `container`, ...), a database alias (`postgres`, `sqlite`), an
  environment alias (`development`, `test`, `staging`, `demo`, `production`,
  `prod`, `local`), or a quality tier. These namespaces select an operation,
  not a runtime. A name such as `app-store:standalone:seed` or
  `nginx:cloud:plan` is rejected.
- Trailing segments after the action carry the discriminator, such as
  `nginx:import:toml`, `models:align:pricing`, or
  `skills:seed:mirror-cloudhub`. A trailing segment `MAY` be a repository-local
  opaque token; it `MUST NOT` be a runtime axis.
- A tool-namespace action token `MUST NOT` encode process history. A step
  number, sprint number, or task id in the script name makes the name expire and
  forces the next reader to archaeology: use a stable action plus a suite id
  (`perf:baseline:video-cut-capacity`), not `perf:materialize-step-11-...`.
- A tool namespace owns exactly the capability its owning authority declares.
  `MUST` not be used as a general-purpose escape hatch: a repository that needs
  a durable, reusable action outside the table adds a namespace through this
  standard rather than inventing a private one.

## 5. Axis Values

Script suffixes use canonical values from `APP_RUNTIME_TOPOLOGY_NAMING.md`, `CONFIG_SPEC.md`, and `ENVIRONMENT_SPEC.md`.

Runtime targets:

```text
browser
desktop
server
container
tablet-ipados
tablet-android
capacitor-ios
capacitor-android
flutter-ios
flutter-android
android-native
ios-native
harmony-native
mini-program
test-runner
```

Database aliases:

```text
postgres
sqlite
```

`postgres` is the command alias for the PostgreSQL runtime engine. Runtime config may normalize it to `postgresql`.
`sqlite` is allowed only as an explicit client-local native/desktop database alias. It `MUST NOT` be accepted for `server`, `container`, gateway, worker, server CLI, or authoritative database commands.

Deployment profiles:

```text
standalone
cloud
```

Quality or execution tiers:

```text
fast
precommit
full
parallel
smoke
debug
local
check
required
docker
```

Browser client architecture axes (build family only; section 4.2):

```text
pc
h5
```

Environment profile aliases accepted on browser build commands (section 4.2):

```text
dev
test
staging
demo
prod
```

Mobile host family platform axes (host family only; section 4.1.2):

```text
ios
ipados
android
```

Build variant tokens accepted after a runtime target on
`build:<runtimeTarget>:<variant>`:

```text
debug
release
```

Rules:

- `self-hosted`, `cloud-hosted`, `hosting`, and `deploymentMode` `MUST NOT` appear in new public script names or standard command examples.
- Root default dev scripts `dev:browser` and `dev:desktop` `MUST NOT` pass
  retired topology flags such as `--hosting self-hosted` or
  `--hosting cloud-hosted`; use `--deployment-profile standalone|cloud` plus
  `--environment <tier>`.
- Public script names and command values `MUST NOT` include internal process
  layout values. Process decomposition is selected by the active topology
  profile and deployment manifests behind `standalone` or `cloud`.
- `web`, `mobile`, `native`, and `docker` `MUST NOT` be used as deployment profile or runtime-target aliases. `mobile` remains valid as the section 4.1.2 host-family prefix and is not a runtime target.
- `dev`, `test`, `staging`, `demo`, and `prod` may appear only as script/file profile aliases. Runtime config must normalize them to `development`, `test`, `staging`, `demo`, and `production`. `demo` is normalized to the `demo` lifecycle tier and is valid only for repositories that declare it (`ENVIRONMENT_SPEC.md`, section 4.2).
- On `build:<runtimeTarget>:<variant>`, `debug` and `release` select the build variant of that runtime target's artifact (for example `build:desktop:debug`). The token `release` here is a build variant, not the `release:*` lifecycle namespace, and it `MUST NOT` appear as a phase or profile on a `release:*` script.

## 6. Forbidden Application-Code Prefixes

Repository root public scripts `MUST NOT` start with a product or repository-specific token.

Forbidden examples:

```text
drive:dev
drive:build
im:dev
im:dev:desktop
cloudrouter:dev
cloudrouter:plan
<application-code>:dev
<application-code>:build
<application-code>:release
```

Migration examples:

| Legacy command | Standard command |
| --- | --- |
| `drive:dev` | `dev` |
| `drive:dev:desktop` | `dev:desktop` |
| `drive:build` | `build` |
| `drive:build:self-hosted` | `build:standalone` |
| `cloudrouter:dev` | `dev` |
| `cloudrouter:dev:postgres` | `dev:server:postgres` or `dev:browser:postgres` based on the orchestrated target |
| `cloudrouter:dev:cloud:split` | `dev:browser:cloud` |
| `browser:dev` | `dev:browser` |
| `tauri:dev` | `dev:desktop` |
| `dev:tauri` | `dev:desktop` |
| `electron:dev` | `dev:desktop:electron` |
| `dev:electron` | `dev:desktop:electron` |
| `capacitor:dev` | `dev:desktop:capacitor` |
| `dev:capacitor` | `dev:desktop:capacitor` |
| `docker:build` | `build:container` |
| `android:build` | `build:android-native` |
| `ios:build` | `build:ios-native` |
| `harmony:dev` | `dev:harmony-native` |
| `flutter:dev` | `dev:flutter-android` or `dev:flutter-ios` based on the selected target |
| `mini-program:build` | `build:mini-program` |
| `im:dev` | `dev` |
| `im:dev:desktop` | `dev:desktop` |

Unreleased applications `MUST` delete legacy application-code-prefixed scripts rather than preserve compatibility aliases. A temporary migration branch may use `legacy:<application-code>:<command>` only when a migration plan names the removal date and validation emits a warning.

## 7. API Assembly And Gateway Commands

Application API composition uses:

```text
api:assembly:materialize
api:assembly:validate
```

These commands target `sdkwork-api-<application-code>-assembly` and follow
`API_ASSEMBLY_SPEC.md`. Retired `gateway:assembly:*` commands are migration
input only and are not release evidence.

Gateway root scripts `MUST` use action before deployment profile:

```text
gateway:<action>[:deploymentProfile]
```

Examples:

```text
gateway:run:standalone
gateway:plan:standalone
gateway:build:standalone
gateway:package:standalone
gateway:validate:standalone
gateway:matrix
gateway:matrix:standalone
gateway:route-composition:audit
```

Rules:

- Use `gateway:package:cloud`, not `gateway:cloud:bundle`.
- Use `gateway:package:standalone`, not `gateway:standalone:pack`.
- Use `gateway:validate:<deploymentProfile>` for package/bundle validation.
- Application `gateway:*:standalone` commands `MUST` target
  `sdkwork-api-<application-code>-standalone-gateway` when the repository owns an application
  standalone gateway crate.
- `gateway:*` and `_sdkwork:gateway:*` commands `MUST NOT` build, run, validate,
  or package `*-edge-runtime` processes. Edge runtimes participate through
  `_sdkwork:runtime:*` topology hooks and application-level build/release
  composition.
- Application roots `MUST NOT` expose `gateway:*:cloud`; those commands are
  owned only by the `sdkwork-api-cloud-gateway` repository.
- Platform `gateway:*:cloud` commands `MUST` target `sdkwork-api-cloud-gateway`.
- Retired gateway script names `gateway:bundle:*` and `gateway:bundle:validate:*` `MUST` be
  renamed to `gateway:package:*` and `gateway:validate:*`.
- `api:assembly:materialize` and `api:assembly:validate` `MUST` delegate to
  the canonical tools from `API_ASSEMBLY_SPEC.md` and target
  `crates/sdkwork-api-<application-code>-assembly/`. These two commands are an
  explicit exception to the general thin-wrapper allowance: each command
  `MUST` directly invoke its matching `sdkwork-specs/tools/materialize-api-assembly.mjs`
  or `sdkwork-specs/tools/validate-api-assembly.mjs` tool with `--root .`.
  It `MUST NOT` delegate through an application-owned script, dispatcher, shell
  wrapper, or a different canonical tool. The bootstrap command computes the
  correct workspace-relative path; consumers do not hand-author it.
- Workspace roots `SHOULD` expose `gateway:route-composition:audit` through a thin wrapper around
  `sdkwork-specs/tools/audit-gateway-route-composition-workspace.mjs` to detect infrastructure probe
  duplication, empty assemblies, and platform cloud-host composition violations
  across repositories.
- Every pnpm-based application root exposes both `api:assembly:*` commands.
  Applications without HTTP routes materialize and validate `apiMode: none`;
  they do not omit the assembly contract.

## 8. Release And Deployment Commands

Release scripts `MUST` use lifecycle phases:

```text
release:plan
release:build
release:stage
release:package
release:sign
release:notarize
release:validate
release:publish
release:submit
release:preflight
```

Phase order is the order above: an artifact is planned, built, staged,
packaged, signed, notarized, validated, published to its distribution channel,
and submitted to a store lane. `release:preflight` may run before any of them.

The list is the normative phase-token set and is mirrored verbatim by
`tools/check-pnpm-script-standard.mjs`. `release:package` additionally accepts a
`:check` detail segment (`release:package:check`) for the dry-run verification of
the packaging step; it is the only phase-detail form the lifecycle defines, and
every other phase takes a runtime target or deployment profile in that position.

Profile-aware release scripts use:

```text
release:<phase>[:runtimeTarget]:<deploymentProfile>
```

Runtime-configurable client artifacts use the explicit artifact-binding token:

```text
release:<phase>:<runtimeTarget>:runtime-configurable
```

`runtime-configurable` is valid only as a release artifact-binding token and `MUST NOT` be
accepted as a deploymentProfile by runtime, topology, config, or deploy tools.

Examples:

```text
release:plan:standalone
release:package:standalone
release:validate:standalone
release:publish:standalone
release:plan:cloud
release:package:container:cloud
release:validate:cloud
release:publish:cloud
```

Rules:

- Bare `release` is not a canonical required command. Repositories may keep it only as a documented aggregate that calls canonical `release:*` phases.
- Use `release:build:desktop` or `release:package:desktop`, not `release:desktop`.
- Environment selection belongs in config/profile flags or runtime config, not in application-specific release command names.
- Every exposed profile-sensitive release phase `MUST` provide both its
  `:standalone` and `:cloud` variants when the application release authority
  supports both profiles. Individual runtime targets remain constrained by
  `APP_MANIFEST_SPEC.md` rather than being duplicated into invalid artifacts.
- A single runtime-configurable client release lane may satisfy both profile
  capabilities when its manifest and workflow target declare
  `profileBinding = runtime-configurable`. It must not be cloned into two
  byte-identical signed artifacts solely to vary API endpoints.
- `release:package:*` produces immutable candidate artifacts;
  `release:publish:*` registers or uploads validated artifacts. Neither phase
  applies an artifact to a deployment environment.
- A side-effecting `release:publish` aggregate `MUST` require an explicit
  deployment profile or an explicitly approved all-profile release plan. It
  must not infer a target from `runtime.defaultDeploymentProfile`.
- `release:<deploymentProfile>:<phase>` is forbidden. Lifecycle phase always
  precedes runtime target and deployment profile.

Commercial distribution phases:

```text
release:sign
release:notarize
release:submit
```

They follow the same grammar as every other release phase:
`release:<phase>[:runtimeTarget]:<deploymentProfile>`, or
`release:<phase>:<runtimeTarget>:runtime-configurable` for a client artifact
that supports both profiles.

Examples:

```text
release:sign:standalone
release:sign:desktop:runtime-configurable
release:notarize:desktop:runtime-configurable
release:sign:capacitor-ios:standalone
release:submit:ios:runtime-configurable
release:submit:android:standalone
```

Rules:

- `release:sign` produces and attaches the signature evidence for an already
  packaged immutable artifact. It `MUST NOT` rebuild, patch, or re-package the
  artifact it signs. Signing key custody, decoded-material handling, and
  signature verification instructions follow `SUPPLY_CHAIN_SECURITY_SPEC.md`
  §5.
- `release:notarize` produces the platform notarization or equivalent
  OS-approval evidence for the artifact a `release:sign` phase produced. A
  platform that has no notarization step `MUST NOT` expose this phase.
- `release:submit` submits a signed, validated artifact to a distribution
  store lane (Apple App Store, Google Play, Huawei AGC, Microsoft Store, or a
  private enterprise track). It is the only phase that talks to a store. It
  `MUST` consume an already validated artifact identity and `MUST NOT`
  rebuild one.
- The store lane, track, and rollout percentage are deployment inputs, not
  script-name segments: select them with explicit flags such as
  `--store <lane>` and `--track <name>`, or through the application's declared
  store configuration. The canonical command order is unchanged. A
  `release:submit:app-store` style lane-in-the-name form is forbidden, because
  `app-store` is the application-store catalog namespace (section 4).
- `release:sign`, `release:notarize`, and `release:submit` are the release
  lifecycle's distribution phases. A root that does not ship a distributable
  artifact `MUST NOT` expose them.
- Per-runtime-target evidence obligations for these phases follow
  `SUPPLY_CHAIN_SECURITY_SPEC.md` §5.1 and the artifact formats and package ids
  follow `GITHUB_WORKFLOW_SPEC.md` §5. Neither list is restated here.

Deploy scripts `MUST` use:

```text
deploy:plan
deploy:apply
deploy:rollback
deploy:validate
```

Profile-aware deploy scripts use:

```text
deploy:<phase>:<deploymentProfile>[:provider]
```

Examples:

```text
deploy:plan:standalone
deploy:apply:standalone
deploy:rollback:standalone
deploy:plan:cloud:kubernetes
deploy:apply:cloud:kubernetes
deploy:rollback:cloud:kubernetes
```

Provider-specific wrappers may add a provider suffix only after the phase, such as `deploy:plan:kubernetes`, when a deployment standard or runbook owns that provider.

Deployment rules:

- Every exposed deploy phase `MUST` provide both `:standalone` and `:cloud`
  variants when the application owns both deployment architectures.
- `deploy:apply:*` and `deploy:rollback:*` `MUST` require an explicit lifecycle
  environment in runtime config or CLI input and fail before side effects when
  it is absent or ambiguous.
- `deploy:apply:*` consumes an already validated immutable artifact identity;
  it must not rebuild a different artifact during deployment.
- Provider suffixes follow the deployment profile. Profile-first forms such as
  `deploy:cloud:apply` and phase/provider/profile ambiguity are forbidden.

## 9. Dispatcher Standard

Application repositories `SHOULD` provide:

```text
scripts/sdkwork-command.mjs
```

Rules:

- The dispatcher `MUST` parse standard command names or explicit flags and map them to product implementation scripts.
- The dispatcher `MUST` print or pass normalized `deploymentProfile`, `runtimeTarget`, database profile, and lifecycle environment when they affect runtime behavior.
- The dispatcher `MUST` fail fast on unknown standard commands.
- The dispatcher `MUST NOT` accept retired public axis values such as `self-hosted` or `cloud-hosted`.
- Existing product runners such as `scripts/<application-code>-dev.mjs` may remain as internal implementation details.

## 10. Validation

pnpm script validation `MUST` check:

- Required repository root commands, including `dev:standalone` and
  `dev:cloud`, exist.
- Bare `dev` directly delegates to `dev:standalone`; standalone and cloud
  entrypoints resolve to their matching `development` profiles.
- `dev:cloud` does not select a local database or retired/local API bootstrap
  axis.
- Product-prefixed public root scripts are absent.
- Retired deployment words and flags are absent from new script names, script
  command values, standard command examples, and command-bearing manifests.
- New root scripts use allowed first segments.
- `api:*` is preferred over new `apis:*` root scripts.
- Application `api:assembly:materialize` and `api:assembly:validate` command
  values exactly match the direct canonical delegation generated for that
  application root; wrapper delegation and swapped or substitute tools fail.
- `gateway:*` commands use action before deployment profile.
- Release and deploy commands use phase before deployment profile, expose
  profile-paired variants for supported phases, and keep provider suffixes
  after the deploy profile.
- Runtime target command aliases use action-first names or the `desktop:*`
  host family (section 4.1); `browser:*`, `tauri:*`, `electron:*`, `docker:*`,
  `android:*`, `ios:*`, `harmony:*`, `flutter:*`, `mini-program:*`, and `*:tauri`
  are absent from root, app surface, and package-local scripts.
- App surface and package scripts use standard local names where applicable, and do not keep
  retired public namespaces such as `server:*`, `service:*`, `portal:*`, `product:*`,
  `alignment:*`, `apis:*`, `file-sdk:*`, or `prepare:*`.
- Standards, `README.md`, `AGENTS.md`, active runbook examples, `agent.app.config.json`,
  `agent.workflow.json`, active `specs/*.json`, and Tauri config command hooks do not
  introduce application-code-prefixed public root commands, platform/tool-first runtime aliases,
  retired deployment flags such as `--hosting self-hosted`, or retired command
  order such as `gateway:cloud:bundle`.
- Active runner scripts under `scripts/` and `tools/` do not invoke or
  document retired public `pnpm` commands such as `browser:dev`,
  `server:dev`, `tauri:dev`, `dev:tauri`,
  `dev:portal`, or `dev:service`; internal implementation may still call
  native tools such as Vite, Tauri, Cargo, Docker, Flutter, Gradle, Xcode, or
  hvigor behind the standard action-first `pnpm` surface.
- Root `dev:browser` and `dev:desktop` resolve through their direct command
  value or root-script delegation chain to PostgreSQL, standalone, and
  `development` defaults, and fail when they resolve to SQLite, cloud, retired
  process-layout flags, or retired `--hosting` flags.
- A `prod` entry point resolves through its delegation chain to `cloud` and
  `production`, and fails when it selects `standalone`, omits the production
  environment, or selects a local database (section 3.1).

- Host family commands use only their section 4.1 actions and axes:
  `desktop:*` accepts the desktop host axes and `mobile:*` accepts the mobile
  platform axes. A root that owns more than one host inside a class does not
  expose that class's family.
- A tool-namespace script's second segment is not an axis value (deployment
  profile, runtime target, database alias, environment alias, or quality tier),
  per section 4.5.
- A free-form release-lane helper does not begin with a lifecycle phase name
  followed by `-`, which would make the phase unreadable to automation.
- Commercial distribution phases (`release:sign`, `release:notarize`,
  `release:submit`) follow the release grammar and appear only where the root
  ships a distributable artifact.
- Generated native host projects (`src-tauri/`, `electron/`, `ios/`,
  `android/`, `CapacitorApp/`, `Pods/`, `.gradle/`, `DerivedData/`) are
  upstream-tool output, not SDKWork-authored scripts, and are out of scope for
  script-name validation. Hand-written wrappers around them stay in scope at
  their owning root.

Validation SHOULD provide a migration suggestion for every rejected script name.

## 11. Clean Command Boundary

The `pnpm clean` command removes reproducible local artifacts. It `MUST NOT` delete:

- Git-tracked source files of any kind.
- Build-critical source files as defined in `CODE_STYLE_SPEC.md` §7.1 (e.g., `build/package-contract.ts`, config helper modules imported by `vite.config.ts` or `tsconfig.json`).
- Checked-in config, manifests, specs, or documentation.
- Secrets, databases, or user-private runtime files governed by `RUNTIME_DIRECTORY_SPEC.md`.

Allowed deletion targets:

- `dist/` directories (build output).
- `node_modules/.cache/`, `node_modules/.vite/`, and similar tool caches.
- Cargo `target/` or an explicitly isolated `target/sdkwork/<purpose>/` build directory.
- Framework-owned OS/CI temporary state resolved through the shared runtime-state helper.

Rules:

- `clean` scripts `MUST` enumerate the exact paths they delete. Glob-based deletion `MUST NOT` match git-tracked paths.
- `clean` scripts `MUST NOT` create or depend on repository/application `.runtime/` directories.
- When `clean` deletes a directory, it `MUST NOT` use patterns that could match a `build/` directory containing git-tracked source files.
- Build runners invoked after `clean` `MUST` be able to recover without manual intervention through the self-healing pattern in `CODE_STYLE_SPEC.md` §7.3.

## 12. pnpm Runtime And Dependency Policy

Command names are only half of a reproducible install. This section fixes the
pnpm runtime and dependency-install policy that makes the command surface behave
the same on a fresh machine, in CI, and in a release job.

Rules:

- The repository root `package.json` `MUST` declare `packageManager` with an
  exact pnpm version (`pnpm@<major>.<minor>.<patch>`), and the workspace `MUST`
  be usable through Corepack so the declared version is the version that runs.
  `pnpm@latest`, a floating range, and an undeclared machine-global pnpm are
  forbidden: a build whose package manager is whatever the machine happens to
  have installed is not reproducible.
- The lockfile (`pnpm-lock.yaml`) `MUST` be committed and `MUST` be the only
  dependency-resolution authority. A dependency change `MUST` land with its
  lockfile update in the same commit.
- CI and release jobs `MUST` install with a frozen lockfile
  (`pnpm install --frozen-lockfile`), so a drifted lockfile fails the job
  instead of silently resolving different versions. A release artifact's
  dependency set `MUST NOT` come from an unfrozen local install.
- The root `pnpm-workspace.yaml` `MUST` declare the workspace package globs,
  and `MUST` declare `onlyBuiltDependencies` when any dependency ships a native
  build or postinstall step. Dependency build scripts `MUST` be approved
  explicitly, by name, rather than by disabling the approval mechanism: pnpm
  blocks unreviewed dependency build scripts by default, and a blanket bypass
  turns a supply-chain control into a formality
  (`SUPPLY_CHAIN_SECURITY_SPEC.md` §2).
- `ignore-scripts` `MUST NOT` be set globally as a shortcut. When scripts are
  disabled, the dependencies that genuinely need their build step `MUST` be
  listed and built through an explicit, reviewed path.
- Registry selection `MUST` come from repository `.npmrc` or the shared
  workspace configuration, never from a developer's machine-global config. A
  repository `.npmrc` `MUST NOT` contain credentials; tokens belong to the
  environment (`SUPPLY_CHAIN_SECURITY_SPEC.md` §5).
- The runtime Node.js version `MUST` be declared in the repository root
  `engines` field and `MUST` match the version the CI and release workflows
  use. Pinning pnpm but not Node is not reproducible either.
- Local dependencies `MUST` use the workspace protocol (`workspace:*`) rather
  than a relative file path or a registry version of a sibling repository
  (`PNPM_WORKSPACE_DEPENDENCY_SPEC.md`).

Validation:

- These rules are audited across the workspace. Per-repository enforcement is a
  declared follow-up rather than a same-day gate, so that no repository is
  blocked by a policy whose own fleet baseline has not been aligned yet. The
  audit result and the roll-out order are recorded with the design note under
  `docs/architecture/tech/`.

## 13. Acceptance Checklist

- [ ] Repository root exposes `dev`, `dev:standalone`, `dev:cloud`, `build`, `test`, `check`, `verify`, and `clean`.
- [ ] Each public lifecycle verb that delegates to `pnpm exec sdkwork-app` has its matching `_sdkwork:<verb>` hook, and no `_sdkwork:<verb>` hook exists without the public verb that selects it.
- [ ] A repository invoking `pnpm exec sdkwork-app` declares a pinned `@sdkwork/app-topology` dependency; `check:pnpm-script-standard` enforces both of these, and `align:pnpm-lifecycle-facade` performs the conversion without inventing commands it cannot derive.
- [ ] `dev` directly delegates to `dev:standalone`; both profile entrypoints resolve to the matching `development` profile.
- [ ] `dev:cloud` consumes explicit deployed cloud API surfaces without starting a local API, gateway, or database.
- [ ] A `prod` entry point, when present, resolves to `cloud.production`, starts
      only client/dev-tooling processes, keeps the profile's deployment URLs
      domain-only, keeps the browser document same-origin relative, and is
      documented in the repository browser access contract. `prod` is
      development-surface evidence only, never release or deploy evidence.
- [ ] Capability-specific root commands exist for release, deploy, API, SDK, database, gateway, topology, and supply-chain workflows when those capabilities exist.
- [ ] No repository root public script starts with a application-code prefix such as `drive`, `im`, or `cloudrouter`.
- [ ] Runtime-target commands are action-first, for example `dev:browser`, `dev:desktop`, `build:desktop`, `build:container`, `build:android-native`, `build:ios-native`, and `build:mini-program`; the `desktop:*` host family uses only section 4.1 actions/axes; no public script uses platform/tool-first aliases such as `browser:*`, `tauri:*`, `electron:*`, `docker:*`, `android:*`, `ios:*`, `harmony:*`, `flutter:*`, `mini-program:*`, or `*:tauri`.
- [ ] Browser Adaptive Web repositories expose `build:pc:*` and/or `build:h5:*` for owned surfaces; app surfaces expose `build:dev|test|staging|prod`; outputs land in `dist/{standalone,cloud}/{dev,test,staging,prod}` via `build-browser-client.mjs`.
- [ ] Root `dev:browser` and `dev:desktop` default to
      `postgres:standalone` with `environment = development`; cloud variants
      are explicit suffixed commands, and `dev:desktop:sqlite` is client-local
      only when such a module exists.
- [ ] Script suffixes use canonical runtime target, database, deployment profile, and tier values.
- [ ] API assembly commands use `api:assembly:materialize|validate` and directly
      invoke their matching canonical `sdkwork-specs` tool with `--root .`.
- [ ] Application gateway commands use `gateway:<action>:standalone`; only the
      platform gateway repository exposes `gateway:<action>:cloud`.
- [ ] Release commands use `release:<phase>[:runtimeTarget]:<deploymentProfile>` and deployment commands use `deploy:<phase>:<deploymentProfile>[:provider]`.
- [ ] Publish, apply, and rollback do not infer an ambiguous deployment profile or lifecycle environment.
- [ ] Root public scripts call a standard dispatcher or thin wrapper, except
      commands whose task-specific standard requires direct canonical-tool
      delegation, including `api:assembly:*`.
- [ ] App surface/package scripts remain package-local and do not become a second root automation standard.
- [ ] `pnpm clean` does not delete git-tracked build-critical source files (see `CODE_STYLE_SPEC.md` §7).
- [ ] Host families are used only for host classes the root owns: `desktop:*`
      uses only section 4.1.1 actions and host axes, `mobile:*` uses only
      section 4.1.2 actions and platform axes, and a root owning more than one
      host in a class uses action-first runtime-target names instead.
- [ ] Tool namespaces follow section 4.5: the second segment is an action, not a
      deployment profile, runtime target, database alias, environment alias, or
      quality tier.
- [ ] A free-form release-lane helper does not begin with a lifecycle phase name
      followed by `-`.
- [ ] Commercial distribution phases (`release:sign`, `release:notarize`,
      `release:submit`) select their store lane and track through flags or
      declared store configuration, not through script-name segments.
- [ ] The repository pins pnpm through `packageManager`, commits its lockfile,
      installs with `--frozen-lockfile` in CI, and declares
      `onlyBuiltDependencies` for dependencies that require a build step.
- [ ] `README.md`, related architecture specs, and `TEST_SPEC.md` reference this standard.
