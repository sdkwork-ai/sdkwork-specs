# SDKWork Standards Tools

This directory contains executable validators for SDKWork standards.

Rules:

- Tools in this directory are standards-owned and application-neutral.
- Application repositories may call these tools through thin `package.json` scripts.
- `check-app-performance-standard.mjs --root <repo|app-root>` validates every client architecture root's `specs/performance.spec.json` contract (architecture-matching entry kind, page class, required budget fields, non-empty lazy boundaries, gate command, and evidence), browser route-level lazy loading evidence, entry-file heavy-import hygiene, HTML module entry, and bundle-budget gate wiring; non-client `-common` helpers are reported as not applicable. `audit-web-app-bundle-budget.mjs` enforces the built HTML entry-graph page-class budgets and precompressed sidecars. `sync-agent-app-performance-standard.mjs` propagates the tool-owned `SDKWORK-APP-PERFORMANCE-STANDARD` managed block into every repository and nested `AGENTS.md` (`--workspace <workspace-root> --recursive --apply|--check`, or `--root <repo-root> --recursive --apply|--check`); its block includes per-architecture default split rules and the contract/AGENTS gates from `APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §9, §11, §14.
- `check-workspace-layout.mjs` validates authored top-level directory names and rejects
  repository/app/module `.runtime/` directories even when defensively ignored. Tool-native generated
  directories remain outside authored capability validation.
- `check-pnpm-script-standard.mjs` validates root scripts, package-local
  script names and command values, deterministic `dev` -> `dev:standalone`
  delegation, remote-only `dev:cloud`, default `dev:browser`/`dev:desktop`
  PostgreSQL + standalone + development resolution, paired phase-first
  standalone/cloud release and deploy variants, action-first runtime target
  command names, retired deployment flags, and active Markdown/AGENTS plus
  command-bearing JSON examples against `PNPM_SCRIPT_SPEC.md`.
- `audit-pnpm-lifecycle-framework.mjs` discovers application roots from
  `agent.app.config.json`, reports development/build/release/deploy framework
  coverage, and assigns deterministic migration waves without modifying
  consumers. Use `--json` for migration automation and `--fail-on-debt` only
  after the approved consumer wave has completed.
- `check-topology-deployment-profiles.mjs` validates current v5 and migration
  v4 standalone/cloud profile coverage, rejects retired v5 `cloudIngress`
  implementation metadata, and verifies canonical application/platform API
  surfaces. Use `--root <application>` for one application,
  `--workspace <path> --repo <repository-name>` for one workspace child, or
  only `--workspace <path>` for a workspace scan. It rejects cloud
  development profiles that autostart local API/dependency processes, omit
  deployed surface URLs, use placeholders, or inherit loopback URLs without an
  explicit tunnel/proxy.
- `materialize-deployment-index.mjs` previews a minimal
  `etc/sdkwork.deployment.config.json` from an existing topology v5 profile
  inventory. It never copies URLs, rejects profiles outside `etc/`, and writes
  only with explicit `--write` after deployment review.
- `materialize-client-env.mjs` reads a repository-owned
  `etc/client-env.materialization.json` declaration and deterministically
  projects the root deployment profile matrix into tracked Vite, Flutter, and
  native mini-program client files. It emits generic and application-scoped
  profile identity, rejects secret-bearing keys and cloud loopback URLs, and
  supports `--check` for stale-file verification. A surface declared
  `format: "dotenv-root"` with `mode: "token-only"` is an authored
  `.env.<profile>` document (the Web/Desktop shell's deployment documents): the
  run rewrites only its `SDKWORK_ACCESS_TOKEN` line, refusing a document whose
  declared identity names another profile, so documentation, URLs, and empty
  key placeholders survive. `--environment <lifecycle>`
  (repeatable or comma-separated) limits materialization to that lifecycle's
  profiles, so one environment's deploy anchor never overwrites another's
  committed profile files. `--oem-domain <domain>` (or `SDKWORK_OEM_DOMAIN`) selects one
  `etc/oem/<key>/oem.json` binding by its normalized `brand.primaryDomain`; the
  binding key in the path and the recorded `SDKWORK_OEM` provenance are never
  CLI or environment selectors. The selected binding's brand, API origin,
  tenant scope, and per-surface anchors drive the token and OEM identity keys.
  Token generation requires an explicit domain; check mode without a domain may
  use the resolved topology profile's recorded `SDKWORK_OEM_DOMAIN`, never select
  from `SDKWORK_OEM`.
  When the binding declares localized brand/vendor names it also projects the
  per-locale `*_BRAND_NAME_<TOKEN>` / `*_VENDOR_NAME_<TOKEN>` keys and
  `*_OEM_LOCALES`. A profile recorded for another binding fails closed
  (`OEM_DEPLOYMENT_SPEC.md`).
- `oem-surface-config.mjs` generates or verifies the domain-named OEM
  surface-configuration set under `etc/oem/<key>/config/<domain>/`
  (`<domain>.<surfaceId>.<profileId>.<env|json>`) and its domain-named manifest.
  `--oem-domain` is required; `--check` is side-effect free; `--all --check`
  validates every release-enabled binding without rewriting. It never changes a
  canonical runtime carrier name (`OEM_SURFACE_CONFIG_SPEC.md` §3).
- `oem-build-context.mjs` is the single release preparation entrypoint:
  `--root . --oem-domain <domain>` resolves the release-enabled binding,
  materializes topology profiles, canonical client carriers, and the
  domain-named surface-config set; `--check` verifies all three. A release lane
  must not fall back to the catalog default (`OEM_SURFACE_CONFIG_SPEC.md` §2/§5).
- `oem-access-token-refresh.mjs --root . --oem-domain <domain>` regenerates the signed runtime
  access token by authenticating the domain-local developer (`~/.sdkwork/iam-bootstrap/<domain>/`)
  against the selected binding's `iamBaseUrl` and calling
  `POST /app/v3/api/iam/app_access_tokens`. It fails when the OEM domain or that developer profile
  is missing, never prints the token, and writes a 0600 private record outside every checkout.
  It does not modify the committed public-token matrix; public-token generation itself now
  requires `--oem-domain`/`SDKWORK_OEM_DOMAIN` when the repository has an OEM catalog. When no
  explicit developer installation anchor is supplied, it uses the binding's repository anchor, then
  its first anchored surface, before the `sdkwork-iam` fallback.
- `oem-developer-recovery.mjs --oem-domain <domain>` verifies the domain-local system
  developer profile and, when missing or rejected, uses passwordless SSH to
  `ubuntu@api.<domain>` to create/repair the canonical `developer` account and
  write the 0600 profile (`APP_ACCESS_TOKEN_SPEC.md` §10).
- The deployment bundle's server-only `app-access-token` wrapper (source:
  `sdkwork-cloudrouter/scripts/docker/ops/app-access-token`, generated from
  `tools/app-access-token.mjs`) supports `standalone` and `cloud` bundles and defaults
  `--deployment-profile` to `cloud` when neither flag nor bundle env declares one. It
  generates a TENANT-level token by default (`organization_id=0`, `ownership_scope=TENANT`);
  ORGANIZATION-level generation requires an explicit `--scope organization` and/or
  non-zero `--organization-id` (the bundle's configured organization id may supply it
  only for that explicit request).
- `oem-workspace-access-tokens.mjs --workspace <root> --oem-domain <domain>` (or `--all-oems`) is
  the workspace-wide orchestrator (`APP_ACCESS_TOKEN_SPEC.md` §9). It initializes every selected
  application surface: `register` ensures the application installations, `public` materializes
  each surface's env carrier files for both `standalone` and `cloud` profiles, and `runtime`
  issues a signed runtime token per anchored surface. `--deployment-profile <standalone|cloud>`
  defaults to `cloud`; `--environment` defaults to `production`; the installation binding's
  organization binding selects `TENANT` (`organization_id=0`, default) or `ORGANIZATION`
  (non-zero organization id). It performs one shallow metadata
  scan to discover `sdkwork-*` module app roots and per-module OEM catalogs, plans deterministic
  `(module, domain)` tasks for every matching binding, and runs the canonical flows in process:
  `register` (standard `register-module` developer sync with one pre-minted Deploy+IAM credential
  pair reused across modules; it can read an enabled binding before a newly declared
  `etc/client-env.materialization.json` surface has its anchor and writes the returned anchor),
  `public` (`oem-build-context.mjs`), `runtime`
  (`oem-access-token-refresh.mjs` reusing the same domain developer session), and `check`
  (read-only build-context verification). `--sync`/`--stage all` runs `register,public,runtime`;
  `--stage register` or `--stage public` runs only that stage; `--discover`/`--list-apps` prints the
  fast app/module/OEM inventory without network or writes. Different modules may declare different
  OEM sets; modules without the selected binding are reported as skipped, staged bindings fail
  closed, modules run with bounded concurrency, and each module's OEM domains run sequentially so
  the canonical single-OEM carrier never races. `--dry-run` plans without writes/HTTP, `--json`/
  `--report` emit a deterministic secret-free report, and developer credentials always come from
  the selected domain's isolated local profile; the developer bootstrap anchor defaults to that
  domain's `sdkwork-api-cloud-gateway` binding anchor unless overridden. `--all-oems`/`--include-single-identity` also
  covers token-bearing modules without an OEM catalog through the canonical no-OEM materializers
  (`register`/`runtime` report skipped). `--coverage` is the fast read-only module/app coverage
  audit (undeclared `apps/*` surfaces, missing binding anchors, domain surface-config sets; add
  `--coverage-deep` for SHA-256 verification). `--discover` reports undeclared app roots as well.
  ```bash
  node tools/oem-workspace-access-tokens.mjs --workspace .. --oem-domain acme.com --sync
  node tools/oem-workspace-access-tokens.mjs --workspace .. --oem-domain acme.com --app acme/apps/acme-pc --sync
  node tools/oem-workspace-access-tokens.mjs --workspace .. --all-oems --stage public
  node tools/oem-workspace-access-tokens.mjs --workspace .. --coverage --json
  node tools/oem-workspace-access-tokens.mjs --workspace .. --discover --json
  ```
- `release-access-token-hook.mjs --root <repo> [--app-root <app>] [--profile <profileId>]
  [--oem-domain <domain>]` is the pre-package/pre-release interception hook for every application
  architecture and OS: it requires the explicit OEM domain, proves the domain-named surface-config
  set, checks every selected surface's token carrier through the standard token gate (anchors
  enforced) and runs the client-env materializer check so stale URLs/profile/brand/token bytes fail
  before artifacts are produced. It never writes files or prints token values. It is wired into
  `publish-app.mjs`, `build-browser-client.mjs`, and `simulate-release-build.mjs`; the reusable
  package workflow runs the equivalent release-token preflight with anchor enforcement and OEM
  domain input (`PACKAGING_SPEC.md` §4.0).
- `prepare-flutter-oem-build.mjs --root <repo> --app-root <app> --oem-domain <domain>
  --surface <surfaceId> --profile <profileId>` is the Flutter pre-build step: it materializes and
  verifies the OEM build context, runs the release access-token hook, asserts the domain-named
  surface config equals the canonical carrier byte-for-byte, and writes the generated
  `assets/sdkwork/oem-build-record.json` + `assets/sdkwork/oem-runtime-env.json` assets for the
  Flutter build. `--cleanup` removes only those two generated assets
  (`FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2).
- `package-flutter-oem.mjs --root <repo> --app-root <app> --oem-domain <domain>
  --surface <surfaceId> --profile <profileId> --target apk|appbundle|ipa [-- <flutter flags>]`
  is the standard Flutter package lane: it prepares and validates the OEM build assets, runs
  `flutter build` with only the selected `env/sdkwork.<profileId>.json` carrier, copies the
  artifact to `<output-dir>/<domain>/<profileId>/<surfaceId>/` under a domain-prefixed name,
  reopens it through `check-flutter-oem-artifact.mjs`, writes the `.oem.json` sidecar, and always
  cleans the generated source assets. App-specific wrappers may add signing, flavors, or version
  flags around the same prepare → build → isolated copy → readback order.
- `check-flutter-oem-artifact.mjs --root <repo> --artifact <apk|aab|ipa|dir> --oem-domain <domain>
  [--surface <surfaceId>] [--profile <profileId>]` reopens a packaged Flutter artifact (or an
  unpacked directory) and proves the embedded OEM build record and bundled carrier match the
  selected binding, surface, profile, and domain-named surface config. A missing or tampered
  record/carrier, foreign digest/domain, or mismatched identity fails closed.
- `check-fast-release-readiness.mjs --root <app-root> [--oem-domain <domain>]
  [--production-ledger <file>]` is the read-only pre-build gate for
  `FAST_RELEASE_DEPLOYMENT_SPEC.md`. It checks release-version consistency, clean
  `main`/`origin/main` state for the application and declared dependencies,
  historical migration immutability, current migration bytes against an exported
  production ledger, and the canonical `/home/<OEM>/cargo-target` path. Use
  `--allow-dirty` and `--allow-unpushed` only for diagnosis; production packaging
  proceeds only on a clean pass.
- `check-oem-binding-standard.mjs` validates the `etc/oem` catalog and every
  binding as a set (unique keys, anchors, lifecycle API origins, surface domains,
  database profile references, non-secret references), then proves the resolved
  profile matrix belongs to the domain-selected binding by checking its recorded
  `SDKWORK_OEM` and binding digest as provenance. It exits non-zero with the
  binding, profile, and offending key named.
  `--all` reports release readiness (release-enabled, materialized) for every
  binding; `--require-materialized` additionally fails each release-enabled
  binding that has no materialized resolved profile **or** complete domain-named
  surface-config set, so a release pipeline can prove multi-OEM completeness
  while every OEM keeps its own set side by side. A staged binding
  (`release.enabled=false`) is reported as staged and never required.
- `audit-oem-workspace.mjs` (host command `pnpm check:oem-workspace`) is the
  workspace regression audit for the OEM capability contract
  (`OEM_DEPLOYMENT_SPEC.md` §2.2, §9). It classifies every checkout as
  `oem-hosting`, `application`, or `infrastructure`, validates each `etc/oem`
  directory as one set (catalog, bindings, brand family, customer-managed
  domains, orphan binding directories), reports single-identity application
  roots and a multi-brand family that has not been onboarded, and flags an
  infrastructure module that carries a per-customer catalog. It is advisory by
  default; `--strict` fails on errors (`check:oem-workspace:strict`).
- `audit-oem-native-identity.mjs --workspace <root> [--json] [--strict] [--fix]` is the
  workspace/module audit for `OEM_NATIVE_IDENTITY_SPEC.md` §2.8: it derives the family identity
  (`com.sdkwork.<application>[.<surface>]`) from the manifest `app.key` (or module code) and checks
  every `agent.app.config.json` identifier and every native packaging config (Tauri `identifier`,
  electron-builder `appId`, Capacitor `appId`, Gradle `applicationId`, HarmonyOS `app.json5`
  `bundleName`, iOS `Info.plist` `CFBundleIdentifier`) against it. It reports shape violations
  (npm names, slugs, hyphens, uppercase, repeated family segments, over-long ids), derivation drift,
  and duplicate ids across surfaces; `--strict` fails on errors, `--fix` rewrites only the
  deterministic derivation errors and prints every changed file.
- `oem-scaffold.mjs` (host command `pnpm workflow:oem:new`) writes a staged OEM binding and
  its catalog entry from one command: `--key`, `--label`, `--primary-domain`,
  `--tenant`, `--org`, and optional localized names (`--brand-en`/`--brand-zh`,
  `--vendor-en`/`--vendor-zh`) plus cluster and surface overrides. It builds a
  `release.enabled=false` binding with lifecycle-suffixed Deploy/IAM/API hosts,
  the four surface domain formulas, `iam:self` permission scope, and `TENANT`
  ownership scope, but never synthesizes deploy-application anchors. It validates
  through the binding loader before writing, refuses a duplicate catalog key
  unless `--force`, preserves the catalog default, and runs
  `check-oem-binding-standard.mjs --all` unless `--no-check` (`--print` writes
  nothing). `OEM_DEPLOYMENT_SPEC.md` §10.4.
- `build-browser-client.mjs --oem-domain <domain>` builds one white-label browser artifact:
  the selected binding supplies the cloud API origin, the materialized
  `public/runtime-env.json` records `SDKWORK_OEM`/`SDKWORK_OEM_BINDING_SHA256`/
  `SDKWORK_BRAND_NAME`, a runtime source recorded for another OEM fails, and a
  staged binding cannot be built. A domain-selected build first asserts the
  domain-named surface-config file, manifest, binding digest, and byte equality
  with the canonical runtime carrier (`OEM_DEPLOYMENT_SPEC.md` §5,
  `OEM_SURFACE_CONFIG_SPEC.md`).
- `register-module.mjs` (implementation in `app-registration/module-registration.mjs`)
  is the universal one-command module initializer. It discovers the module root
  manifest and every `apps/*` manifest, registers all of them, and is the same
  command for every `sdkwork-*` repository. `--auth developer` (built-in system
  developer) creates `TENANT` applications and materializes the committed profile
  matrix; `--auth open-developer` runs the Deploy calls as the signed-in
  open-platform developer (`open_developer`, holding `open_platform_developer`)
  and provisions the installation as `USER` with that developer's own
  `ownerUserId`, leaving the shared anchors untouched unless `--materialize-user`
  asks for a local materialization. Legacy `--auth operator` and plain-user
  `--auth user` are retired. `--ownership organization --organization-id <org>` registers the same module at organization isolation (IAM `ownershipScope=ORGANIZATION`, data scope `organization:<org>`). OEM clusters switch one configuration: `--api-domain`
  (Deploy + IAM origin), `--brand`, `--domain-suffix`/`--domain-pattern`, or one
  `--oem-config` JSON (`oem.example.json` in the tool directory). A repository OEM
  binding is selected only with `--oem-domain <domain>` (or `SDKWORK_OEM_DOMAIN`);
  the binding key in `etc/oem/<key>/oem.json` and recorded `SDKWORK_OEM` provenance
  are never CLI or environment selectors, and `--oem-config` does not replace the domain
  selector. See
  `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §14. `--audit` classifies every root before running; `--default-app-type`/`--default-permission-scope` cover manifests the SDKWork generator did not write; `--iam-transport auto` (default) reconciles older gateways that expose only the legacy tenant-application route. The deploy application kind is derived from the manifest surface (`runtime.family`/`runtime.framework`, `clientArchitectures`, `publish.platforms`), never from `app.appType` or a default: a Flutter root becomes `FLUTTER_APP` and a mini program becomes `WECHAT_MINIPROGRAM`/`DOUYIN_MINIPROGRAM`, and an unclassifiable root fails with the conflicting fact named. `--deploy-app-kind <kind>` records an explicit choice for a genuinely multi-surface root, and `--fix-app-types` repairs only a contradicted `app.appType`. Re-running against a draft row registered under the wrong kind can correct it in place with `--repair-app-kind` (a guarded `apps.update` the API refuses once the app has platform targets or releases) and re-provisions the IAM installation type; without the flag the mismatch still fails closed. The same correction is offered as "correct app type" on a draft row in the App Center console. `--token-out` derives its `runtime_target` claim from the surface declaration, then an unambiguous kind default, and requires `--runtime-target` for a Flutter or native target.

- `register-workspace.mjs` runs that same module initializer for every
  `sdkwork-*` repository in the workspace, so a new module needs no bespoke
  command. It forwards developer and OEM domain flags (including `--oem-domain`),
  stops on the first failing module
  in the summary, and `--print-audiences` emits the
  `GATEWAY_IAM_ALLOWED_AUDIENCES=<anchors>` line an OEM cluster must merge.
  Open-platform developer USER publication stays per module (`--auth open-developer`)
  because the login token belongs to that module's installation.

- `register-applications.mjs` (implementation in `app-registration/`) registers
  every application root of a workspace into Deploy and IAM and hands the
  returned deploy-application anchor to the profile materializers. Per
  app x environment it resolves the application by exact slug or creates it with
  a deterministic `Idempotency-Key` plus the `X-Content-SHA256` body digest the
  idempotency middleware requires, reads the decimal anchor from
  `AppResponse.deployApplicationId` (falling back to `--anchor-map` only as a
  downgrade path) plus the addressable uuid, provisions/enables the one IAM
  installation bound to that anchor with the framework-compatible provisioning
  key, and writes the lifecycle as an
  `iam_application_installation_environment` row (`PUT .../environments/{envKey}`,
  `envStatus=active`) before enabling it — one installation per anchor, one row
  per lifecycle. The row needs a primary domain, resolved from
  `--primary-domain` (`{env}`/`{slug}` placeholders), the manifest
  `environments.<env>.accessUrl|deployUrl`, or `backend.primaryDomain|domain`;
  with no source the item fails at plan time. It then writes
  `SDKWORK_DEPLOY_APPLICATION_ID` into the authored topology override layer and
  re-runs `materialize-topology-env.mjs` plus `materialize-client-env.mjs`. With
  `--oem-domain <domain>` the same run reads that customer's Deploy/IAM origins, tenant,
  and domain pattern from `etc/oem/<key>/oem.json`, writes every returned anchor
  into the binding instead of the shared override layer, and re-materializes the
  selected binding. It
  fails closed on a missing credential variable or an unresolvable anchor,
  retries `429`/`5xx` with `Retry-After`-aware jittered backoff, registers items
  with bounded concurrency, records every item as created/reused/failed, and
  reflects the failure count in its exit code. `backend.accessTokenPermissionScope`
  is required only where the root mints a public client token: a root with no
  `accessToken` carrier and no `apps/*` client directory is `serversOnly` and is
  skipped with its reason recorded (opt in with `--include-servers-only`), a root
  with client directories but no `etc/client-env.materialization.json` is reported
  as `missingClientEnvConfiguration` and fails plan time naming that file, and a
  root that declares its own scope registers without one. `--inventory <path>`
  writes the scan without touching anything; `--dry-run` prints the plan;
  `--report <path>` writes the per-item report.
- `check-source-config-standard.mjs` validates deployable-root `etc/`
  ownership, canonical `standalone|cloud` x
  `development|test|staging|demo|production` profile ids, default-profile
  membership, in-`etc/` references, referenced-file existence, secret
  boundaries, retired `configs/` debt, and production gateway CORS. Add
  `--enforce-profile-identity` whenever env profiles or materializers are
  created or changed; it requires matching `environment`,
  `deploymentProfile`/`deployment_profile`, and `profileId`/`profile_id` in
  dotenv, JSON, TOML, or YAML source profiles.
- `resolve-app-runtime-plan.mjs` resolves a v5 topology into the canonical
  runtime plan shape, including local processes, remote surfaces, URL
  provenance, data stores, health checks, and forbidden cloud-development
  roles.
- `schemas/sdkwork.app.topology.schema.v5.json` and
  `schemas/sdkwork.runtime-plan.schema.v1.json` are the machine contracts for
  topology declarations and resolved plans.
- `check-app-manifest-deployment-standard.mjs` validates application runtime
  supported/default profiles and fixed versus runtime-configurable package
  bindings, canonical runtime targets/source types, dual-binding artifact ids,
  and client-only profile-configurable targets.
- `check-app-manifest-standard.mjs` validates the v3 app manifest identity,
  required sections, package/release references, secrets, and composes the
  deployment/profile gate. `non-deployable` test-runner evidence is excluded
  from publication and deployment profile coverage. Workspace scans report
  malformed manifests per file and continue validating the remaining active
  application roots; local `_sdkwork-agents-local-archive-*` backups are not
  application authorities.
- `check-tablet-adaptation.mjs` validates `specs/tablet-adaptation.spec.json`
  for pad roots and PC roots with `tablet-ipados`/`tablet-android` targets
  against `schemas/sdkwork.tablet-adaptation.spec.schema.v1.json`: application
  code alignment, four window classes and ascending breakpoints, both
  orientations, iPadOS/Android multitasking rules, input parity, secure-storage
  capability, matrix coverage, and evidence directories. It also checks the pad
  manifest `appType = APP_REACT`, `runtime.family = desktop`,
  `runtime.framework = react-tauri`, `clientArchitectures = ["tauri"]`, and
  tablet-only package targets, and rejects Electron/Capacitor tablet packages
  in a PC root. Use `--root` for one repository or `--workspace` for all child
  `sdkwork-*` repositories.
- `check-deploy-standard.mjs` and `deployctl.mjs` validate v1 migration or v2
  deploy manifests. V2 adds typed deployment dimensions; side-effecting apply
  requires explicit profile/environment, immutable artifact digest, verified
  artifact evidence, and approval plus rollback/forward-fix target. Nginx
  apply and rollback preserve target-keyed recovery evidence, use atomic file
  replacement, and fail closed on `nginx -t` or reload.
- `check-agent-workflow-standard.mjs` validates repository/application
  `AGENTS.md` dynamic progressive loading, compatibility shims, relative
  `sdkwork-specs` links, and list/search pagination section presence. For
  application/package repositories it also validates `agent.workflow.json`
  package target metadata and thin `.github/workflows/package.yml` reusable
  workflow integration; `repository-kind: standards` roots skip application
  packaging workflow requirements.
- `audit-agents-progressive-loading.mjs` writes a deterministic, read-only
  manifest for a workspace root, direct `sdkwork-*` `.gitmodules` repositories,
  tracked application manifests, and tracked direct `apps/*` roots. It excludes
  external, generated, and runtime paths and never modifies `AGENTS.md` files.
  Its `alignment` object contains clean, hash-guarded targets for
  `align-agents-progressive-loading.mjs`; dirty or unsafe candidates remain in
  `alignment.deferred` with a reason.
- `align-agents-pagination-standard.mjs` inserts or refreshes the managed
  anti-N+1 list query block (`## List And Search Pagination`) in repository
  `AGENTS.md` files per `LIST_QUERY_SPEC.md`, `PAGINATION_SPEC.md`, and
  `AGENTS_SPEC.md`; `sync-agent-list-query-standard.mjs` is the workspace-wide
  apply/check tool for that block.
- `check-open-libs-standard.mjs` enforces `OPEN_LIBS_SPEC.md`: it scans consumer production sources for direct third-party provider endpoints and provider SDK dependencies, and validates `specs/open-libs-exceptions.json` records, expiry dates, and matching `open-libs-exception:` markers. Use `--root <repo>` or `--workspace <workspace-root>`; `--json` emits machine-readable findings.
- `sync-agent-open-libs-standard.mjs` applies or checks the tool-owned `SDKWORK-OPEN-LIBS-STANDARD` progressive-loading router in repository and (with `--recursive`) nested module `AGENTS.md` files. The block routes third-party open platform work to `OPEN_LIBS_SPEC.md` without copying its normative body; run with `--apply`/`--check` and `--root` or `--workspace`.
- `check-api-operation-patterns.mjs` validates SDKWork-owned custom OpenAPI
  operations against `API_SPEC.md` section 15.4: operationId action alignment,
  create `201`, update `200`, delete `204` without JSON bodies, command/bulk
  status rules, and operation-level vendor compatibility exemptions.
- `check-api-response-envelope.mjs` validates SDKWork-owned custom OpenAPI
  response envelopes and problem details for app-api, backend-api, and business
  open-api authorities, while skipping only operation-level external protocol
  compatibility routes.
- `check-route-path-collisions.mjs` validates normalized route registry
  uniqueness across route manifests and OpenAPI authorities. It fails when
  distinct operations share the same `(surface, method, path)` after path
  template normalization.
- `check-permission-composition.mjs` validates client application permission
  composition for HTTP `sdkDependencies`: required `contracts.permissionComposition`,
  inherited IMF module catalog refs, and OpenAPI `x-sdkwork-permission` codes
  that resolve to inherited or application-owned manifests.
- `check-component-port-bindings.mjs` validates composable component contracts:
  `contracts.layerRole`, valid provided/required port declarations, and executable
  runtime entrypoints for same-origin dependency API surfaces. Use `--root` for one
  repository or `--workspace` for all child `sdkwork-*` repositories.
- `check-application-layering.mjs` validates cross-language application L0-L6
  boundaries: Java controllers stay out of repositories/infrastructure and
  transactions, repositories stay out of HTTP framework types, frontend UI stays
  out of raw HTTP, and frontend services receive injected SDK clients. Use `--root`
  for one repository or `--workspace` for all child `sdkwork-*` repositories.
- `check-frontend-composition.mjs` validates client package composition boundaries:
  required core exports, core/commons not depending on capability packages, host
  packages not depending on business SDKs, and feature packages not importing
  generated SDK packages directly. Use `--root` for one repository or `--workspace`
  for all child `sdkwork-*` repositories.
- `check-rust-backend-composition.mjs` validates Rust backend Cargo boundaries:
  service crates do not depend on concrete SQLx repository crates, route crates
  do not depend on generated SDKs for the same surface, repository crates do not
  depend on HTTP framework crates, and member Cargo manifests do not declare
  sibling SDKWork source paths outside root workspace dependencies. Use `--root`
  for one repository or `--workspace` for all child `sdkwork-*` repositories.
- `check-i18n-standard.mjs` validates SDKWork i18n source layouts, rejects
  authored locale monoliths, checks generated/thin platform resource projections,
  and enforces Rust/Java backend message bundle plus database locale seed
  placement. It skips vendored or third-party source trees such as `external/`,
  `third_party/`, and `vendor/`. Use `--root` for one repository or `--workspace`
  for all child `sdkwork-*` repositories.
- `check-base-url-resolution.mjs` enforces the browser base-URL resolution
  standard of `ENVIRONMENT_SPEC.md` §6.3: every H5/PC/mini-program surface must
  resolve SDK base origins through `resolveBaseUrl` from `@sdkwork/sdk-common`.
  It flags hand-rolled env chains, `window.location` host rewriting, hardcoded
  api/im edge domains, and manual candidate splitting; files that import the
  sdk-common resolution family or delegate to compliant wrappers are exempt,
  as are lines carrying a `base-url-check: exempt (reason)` comment. Use
  `--workspace` for all child `sdkwork-*` repositories or `--repo <name>` for one.
- `check-pagination.mjs` heuristically scans for in-process pagination smells,
  OpenAPI wire alias debt (`pageSize`, `limit`, `page_no`, `pageNo`,
  `per_page`, `size`), missing `page_size.maximum`, missing `PageInfo.mode`,
  docs/tests examples with retired query names, and generated SDK transport
  query aliases per `PAGINATION_SPEC.md` section 2, section 10.2, and section 12.
- `check-database-framework-standard.mjs` validates application-root `database/`
  lifecycle assets, locale directories, manifests, L2 contract registries,
  per-engine baseline DDL, and required `db:*` scripts against
  `DATABASE_FRAMEWORK_SPEC.md`.
- `audit-database-framework-workspace.mjs` scans all `sdkwork-*` repositories under
  a workspace root and reports database framework compliance tiers.
- `bootstrap-database-module.mjs` scaffolds a standard `database/` module from
  `templates/database/` using `database-module-registry.json`. Authoritative
  server imports are PostgreSQL-only and fail when a legacy source glob crosses
  into SQLite assets.
- `check-identity-naming.mjs` validates identity lattice terminology in standards
  (`NAMING_SPEC.md` §0–§0.2), including root-level authority documents, and
  rejects deleted example identities, ambiguous gateway roles, retired
  placeholders, and commerce `product` overloads. Consumer mode scans
  non-canonical Rust HTTP route crate names, `identity` domain packages, and
  related patterns. See `MIGRATION_SPEC.md` §8.
- `check-application-cloud-gateway-boundary.mjs` rejects application ownership,
  operation, config, packaging, or release coupling to
  `sdkwork-api-cloud-gateway`, generic application cloud gateway identities,
  and the retired `integration.foundationApiGateway` parallel component
  contract.
- `migrate-remove-application-cloud-gateway.mjs` removes mechanically safe
  application-owned cloud gateway scripts, topology metadata, and source
  config, while reporting component-contract decomposition and other
  behavior-sensitive changes for manual repair.
- `bootstrap-api-assembly-repo.mjs --root <application>` is the canonical
  one-time assembly onboarding command. It materializes served or `apiMode: none`
  assemblies, adds Cargo workspace membership, writes direct canonical
  script-tool delegation, validates immediately, creates no wrapper scripts, and
  is idempotent.
- `materialize-route-component-specs.mjs (--root <application> | --workspace
  <workspace>) [--write]` plans missing ownership contracts for canonical Rust
  app/backend/open route crates and creates them only with explicit `--write`.
  It never overwrites authored component contracts.
- `migrate-application-gateway-hosting.mjs (--root <application> | --workspace
  <workspace>) [--write]` replaces newly materialized placeholder assemblies
  with existing authored business wiring, renames retired application assembly
  and standalone gateway crates to canonical identities, rewrites owned text
  references, and re-runs canonical bootstrap. It requires explicit `--write`.
- `materialize-standalone-gateway.mjs (--root <application> | --workspace
  <workspace>) [--write]` creates a minimal canonical standalone host only for
  application roots whose assembly has a zero-argument `assemble_api_router`.
  It refuses application-specific dependency wiring instead of guessing.
- `cleanup-descriptor-only-route-crates.mjs (--root <repo> | --workspace
  <workspace>) [--write]` removes canonical route crates that contain only an
  empty `gateway_mount` descriptor and no executable handler routes, clears
  Cargo and generated route-manifest references, then rematerializes assembly.
- `wire-api-assembly-host.mjs --root <application>` is a migration-only wiring
  aid for an existing canonical standalone gateway. It requires an explicit
  mutation scope and is never completion evidence by itself.
- `audit-gateway-alignment-repo.mjs --root <application> --strict` is the
  read-only application hosting readiness gate. It distinguishes assembly
  readiness from standalone-host readiness and audits `apiMode: none`
  applications instead of skipping them.
- `check-iam-web-adapter-standard.mjs` scans consumer repositories for canonical IAM
  web-adapter integration (`IamWebRequestContextResolver`,
  `iam_web_request_context_resolver_from_env`) and blocks legacy resolver imports,
  deprecated factory calls, and application-local pass-through resolver wrappers per
  `IAM_SPEC.md` and `WEB_FRAMEWORK_SPEC.md`.
- `sync-agent-oem-standard.mjs` propagates the progressive-loading OEM
  deployment/release guide into every repository `AGENTS.md` as the
  `SDKWORK-OEM-DEPLOYMENT-STANDARD` managed block. The block is a router (load
  the listed OEM authority sections only when the task reaches them), covering
  explicit OEM-domain release/token inputs, domain-isolated developer profiles
  and bundles, the release access-token hook, and key-based
  `ssh ubuntu@api.<brand.primaryDomain>` deployment. Use `--root` or `--workspace`
  with `--apply`; verify with `--check` (and `--recursive` for nested component
  entrypoints). Run it after any OEM authority change.
- `sync-agent-destructive-operation-standard.mjs` propagates the normative
  deletion discipline of `DESTRUCTIVE_OPERATION_SPEC.md` into every repository
  `AGENTS.md` as the `SDKWORK-DESTRUCTIVE-OPERATION-STANDARD` managed block. It
  generates the in-block verification command with the correct relative path to
  `sdkwork-specs` for each file, so nested component entrypoints stay runnable.
  Use `--root` for one repository, `--workspace` for all child `sdkwork-*`
  repositories, `--check` to fail on stale or missing blocks, and `--apply` to
  refresh. `--recursive` additionally covers nested component `AGENTS.md` while
  skipping tests, fixtures, snapshots, and generated output.
- `sync-agent-rollback-restriction-standard.mjs` propagates the normative
  no-rollback / fix-forward discipline of `ROLLBACK_RESTRICTION_SPEC.md` into
  every repository `AGENTS.md` as the `SDKWORK-ROLLBACK-RESTRICTION-STANDARD`
  managed block. It generates the in-block verification command with the correct
  relative path to `sdkwork-specs` for each file, so nested component
  entrypoints stay runnable. Use `--root` for one repository, `--workspace` for
  all child `sdkwork-*` repositories, `--check` to fail on stale or missing
  blocks, and `--apply` to refresh. `--recursive` additionally covers nested
  component `AGENTS.md` while skipping tests, fixtures, snapshots, and generated
  output.
- `sync-agent-main-branch-standard.mjs` propagates the normative main-branch
  development discipline of `REPOSITORY_BASELINE_SPEC.md` section 1 into every
  repository `AGENTS.md` as the `SDKWORK-MAIN-BRANCH-STANDARD` managed block. It
  generates the in-block verification commands with the correct relative path to
  `sdkwork-specs` for each file, so nested component entrypoints stay runnable.
  Use `--root` for one repository, `--workspace` for all child `sdkwork-*`
  repositories, `--check` to fail on stale or missing blocks, and `--apply` to
  refresh. `--recursive` additionally covers nested component `AGENTS.md` while
  skipping tests, fixtures, snapshots, and generated output.
- `check-destructive-operation-patterns.mjs` is the read-only audit for
  pattern-driven deletion. It scans shell/PowerShell/cmd scripts under `bin/`,
  `scripts/`, `tools/`, `deployments/`, and `docker/`, plus `run:` steps in
  `.github/workflows/` and `package.json` scripts, and reports wildcard, glob,
  brace-expansion, and positional-parameter `rm`, `find -delete`/`-exec rm`,
  `xargs rm`, recursive `git rm`, `git clean -f*`, cmd/PowerShell recursive
  delete, `rimraf`, and dynamic `shutil.rmtree`. Literal exact-path artifact
  removal is not reported. Use `--json` for machine-readable output.
- `check-doc-tool-invocation-contract.mjs` validates that every `tools/*.mjs`
  invocation written into a normative document names a tool that exists and
  passes only flags that tool accepts. It reads the flag surface from each
  tool's source, stays silent when a tool assembles its options elsewhere or
  forwards its own arguments to another command, and reports records of work
  already done (`DOCUMENTATION_SPEC.md` section 2.1) as out of scope. Use
  `--workspace ..` for the fleet audit or `--root .` inside one repository,
  whose gate then answers only for that repository's own documents.
- Tools must not embed application-specific secrets, local paths, or application-line behavior.

## Module registration quick start

Run the universal initializer from the module root; it discovers the root
manifest and every `apps/*` manifest, so there is no per-module id list and every
`sdkwork-*` repository uses the same command.

```bash
# Developer/admin: TENANT-owned apps, committed anchors, materialized tokens
node ../sdkwork-specs/tools/register-module.mjs \
  --environment production --auth developer \
  --api-domain api.example.com --domain-suffix example.com \
  --username developer --password "$SDKWORK_IAM_DEVELOPER_PASSWORD"

# Open-platform developer: USER-owned self-published apps associated with its own
# user id; the system developer enables the installation, the developer's own app
# center lists the result. The shared committed matrix is not rewritten unless
# --materialize-user is passed.
node ../sdkwork-specs/tools/register-module.mjs \
  --environment production --auth open-developer \
  --username open_developer --password "$SDKWORK_OPEN_DEVELOPER_PASSWORD" \
  --access-token "$SDKWORK_ACCESS_TOKEN" \
  --developer-username developer --developer-password "$SDKWORK_IAM_DEVELOPER_PASSWORD" \
  --api-domain api.example.com --domain-suffix example.com

# OEM cluster: one config replaces the API domain and the public suffix
node ../sdkwork-specs/tools/register-module.mjs \
  --environment production --auth developer \
  --oem-config ../sdkwork-specs/tools/app-registration/oem.example.json \
  --username developer --password "$SDKWORK_IAM_DEVELOPER_PASSWORD"

# OEM customer binding: endpoints, tenant, domain, and anchors from etc/oem/<key>/oem.json
node ../sdkwork-specs/tools/register-module.mjs \
  --environment production --auth developer --oem-domain acme.example.com \
  --username developer --password "$SDKWORK_IAM_DEVELOPER_PASSWORD"

# Verify one OEM binding and its resolved profiles
node ../sdkwork-specs/tools/check-oem-binding-standard.mjs --root . --oem-domain acme.example.com
node ../sdkwork-specs/tools/check-release-access-token-env.mjs --root . --oem-domain acme.example.com

# Release closure across every binding: readiness plus a materialized profile per release-enabled OEM
node ../sdkwork-specs/tools/check-oem-binding-standard.mjs --root . --all --require-materialized

# Build one white-label browser artifact with the OEM binding as the cloud API authority
node ../sdkwork-specs/tools/build-browser-client.mjs --root . --architecture pc \
  --deployment-profile cloud --environment production --oem-domain acme.example.com

# Organization isolation: non-zero organization id, ORGANIZATION ownership
node ../sdkwork-specs/tools/register-module.mjs \
  --environment production --auth developer --ownership organization \
  --organization-id 100002 \
  --api-domain api.example.com --domain-suffix example.com \
  --username developer --password "$SDKWORK_IAM_DEVELOPER_PASSWORD"

# Audit the module roots before registering (no credentials needed)
node ../sdkwork-specs/tools/register-module.mjs --audit

# Whole workspace (developer): every module, then the gateway audience line
node ../sdkwork-specs/tools/register-workspace.mjs \
  --environment production --auth developer \
  --api-domain api.example.com --domain-suffix example.com \
  --username developer --password "$SDKWORK_IAM_DEVELOPER_PASSWORD" \
  --print-audiences

# Plan only
node ../sdkwork-specs/tools/register-module.mjs --dry-run --auth developer --api-domain api.example.com
```

A client that is already signed in can pass `--user-access-token`/`--user-auth-token`
instead of the password grant; the token must belong to the same tenant and, for
`--auth open-developer`, carry the open-platform developer's own `user_id`.

After a successful run, add every registered deploy anchor to the gateway's
`GATEWAY_IAM_ALLOWED_AUDIENCES` (or the OEM cluster config): tenant anchors and
each user-published anchor. A gateway that does not allow the app's anchor rejects
the public token at credential-entry bootstrap (`40103`) and the app center stays
empty even though the app rows exist. Gateways serving self-service at scale
should derive the allow-list from the tenant installation inventory instead of a
hand-maintained list.

A user-published copy gets per-user deploy slug and domain namespaces
(`<slug>-u<userId>` and `<first-label>-u<userId>.<rest>`, override with
`--slug-suffix`/`--domain-label-suffix`) because slugs and installation domains
are unique per tenant; it never overwrites the tenant registration.
`--token-out <path>` writes the USER token plus its anchor/owner assignments, so
the user's build can consume its personal identity without changing the
committed matrix.

The command is idempotent: the deploy application is resolved by slug, the
installation by `deploy_application_id`, and the lifecycle by
`(installation_id, env_key)`. A cluster whose gateway does not yet expose the IAM
installation lifecycle routes cannot complete the IAM leg; the failure is named
in the report and `app-registration/README.md` documents the gateway
requirement.
