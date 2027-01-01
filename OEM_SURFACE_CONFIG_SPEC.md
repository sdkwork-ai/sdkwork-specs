# OEM Surface Configuration Standard

- Version: 1.2
- Scope: OEM-domain-selected configuration for every client application architecture — the
  binding/surface/config/build-context layers, domain-named configuration sets, canonical runtime
  carriers, multi-architecture surface boundaries, release selection, build-time validation, and
  artifact readback
- Related: `OEM_DEPLOYMENT_SPEC.md`, `OEM_BRANDING_SPEC.md`, `OEM_NATIVE_IDENTITY_SPEC.md`,
  `APP_ACCESS_TOKEN_SPEC.md`,
  `ENVIRONMENT_SPEC.md`, `APP_RUNTIME_TOPOLOGY_SPEC.md`, `BROWSER_RUNTIME_ENV_SPEC.md`,
  `PACKAGING_SPEC.md`, `RELEASE_SPEC.md`, `GITHUB_WORKFLOW_SPEC.md`, `MODULE_BIN_SPEC.md`,
  `DOCKER_SPEC.md`, `TEST_SPEC.md`

This standard closes the gap between one OEM binding and the many application architectures a
product ships. It makes the OEM domain an explicit, verifiable build input; it names every
OEM-scoped configuration file with that domain; and it keeps application code and runtime carrier
paths independent of the selected OEM.

## 0. Quick Reference

| Question | Rule |
| --- | --- |
| Where is the OEM value authority? | `etc/oem/<key>/oem.json`; no second copy in an app env file or packaging lane |
| What selects an OEM for a release build? | Explicit `--oem-domain <domain>` or `SDKWORK_OEM_DOMAIN`; the catalog default is never used |
| What must the domain match? | The exact normalized `brand.primaryDomain` of one binding; there is no binding-key selector |
| What is a surface? | One client application root / artifact target declared in `etc/client-env.materialization.json`; it owns one `runtimeTarget` and one public token anchor |
| What is an OEM surface-config set? | `etc/oem/<key>/config/<domain>/` — the generated, domain-named, verifiable build input for every surface profile |
| Where is the runtime carrier? | Inside the package, the canonical `.env.<profile-id>` / `env/sdkwork.<profile-id>.json` / `config/...` path; its name never gains an OEM segment |
| What names the OEM config file? | `<domain>.<surfaceId>.<profileId>.<ext>`; the manifest is `<domain>.manifest.json` |
| Who writes it? | Only the standard materializer (`oem-surface-config.mjs`) / build context (`oem-build-context.mjs`); never by hand |
| What proves the right file was loaded? | Manifest key/domain/binding digest + file hash + byte comparison to the canonical runtime carrier before compile, and artifact readback after package |
| What about multiple architectures? | Each target with a different `runtimeTarget` or token anchor is its own declared surface; new formats add a standard adapter, never a per-app OEM branch |
| What must an artifact record? | OEM key, domain, binding digest, surface, runtime target, profile-id, config file path, config SHA-256, and the domain-derived native application id (`nativeAppId`) |
| What native application id must an installed artifact carry? | The id derived from the selected binding's `brand.primaryDomain` by `OEM_NATIVE_IDENTITY_SPEC.md` (Android `applicationId`, iOS bundle id, HarmonyOS `bundleName`, desktop ids); the build record carries `nativeAppId`, and the platform manifest is read back and compared with it |

## 1. Layers And Ownership

The framework has five layers. Each layer has one owner and one job.

1. **Binding** — `etc/oem/<key>/oem.json` (and `etc/oem/oem.catalog.json`). Owned by the
   deployment/developer. It is the only hand-authored OEM value authority: brand, domain, lifecycle
   origins, tenant/organization, cluster reference, and per-surface anchors.
2. **Surface declaration** — `etc/client-env.materialization.json` (and each app's
   `agent.app.config.json`). Owned by the application. It declares the application roots, formats,
   runtime targets, bindings, and token carriers. It never carries an OEM domain, brand, anchor,
   tenant, or origin value.
3. **Architecture adapter** — standard-owned logic in `sdkwork-specs/tools` keyed by surface
   `format`. It knows how to render, serialize, locate, and validate that format. It does not know
   any app name or OEM domain.
4. **OEM surface-config set** — generated files under `etc/oem/<key>/config/<domain>/`, named
   with the domain. It is a snapshot of layer 1 + layer 2 rendered through layer 3 for one binding,
   one profile-id matrix, and every declared surface. It is never edited by hand.
5. **Build context** — the resolved domain and resulting binding key, digest, and provenance for
   the selected target/profile used by a build or package lane. It is derived through one shared
   resolver; it is not re-spelled in a build script, workflow `env`, or app-local dotenv.

A layer MUST consume only the layer below it. An adapter MUST NOT read the binding and
materialize a value on its own; it receives the resolved values from the shared resolver. A build
lane MUST NOT parse an OEM env file to discover its domain; it uses the selection argument and
the standard verifier.

## 2. Domain Selection (Normative)

- A release build, release preflight, packaging, or publish lane MUST receive an explicit OEM
  domain: either `--oem-domain <domain>` or the process variable `SDKWORK_OEM_DOMAIN`. Missing is
  a failure naming the selection and the OEM env configuration file to use
  (`etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<env|json>`). The catalog
  `default` is never a release selection.
- The domain MUST be normalized before use: trim, lowercase, reject scheme, port, path, query,
  userinfo, wildcard, whitespace, leading/trailing dot, and any value that is not a DNS hostname.
  `--oem-domain` and `SDKWORK_OEM_DOMAIN` are the same input; an explicit option wins over the
  environment value.
- The normalized domain MUST equal exactly one binding's normalized `brand.primaryDomain`. A
  substring, suffix, or `api.` host match is not a match. Zero or multiple matches fail with the
  domain, the candidate keys, and the declaration file named.
- The domain is the only user-facing OEM selection input for authoring, development, registration,
  builds, gates, and deployment. A binding key is never a CLI option or environment selector and
  has no compatibility alias. `--oem-config <file>` is a separate `register-module` JSON override,
  and `--key` belongs only to `oem-scaffold` when creating a catalog key.
- Without an explicit domain or `SDKWORK_OEM_DOMAIN`, only non-release authoring or validation
  commands may use the catalog default. Release builds, packaging, deployment, and public or signed
  token generation or refresh MUST receive an explicit domain. A read-only check of an existing
  resolved topology profile MAY read its recorded `SDKWORK_OEM_DOMAIN`; it MUST NOT select from
  `SDKWORK_OEM`.
- A release selection MUST fail when the binding is staged (`release.enabled=false`). Staging is
  a pre-registration state, never a quieter release.
- The resolved topology profile records `SDKWORK_OEM`, `SDKWORK_OEM_DOMAIN`, and
  `SDKWORK_OEM_BINDING_SHA256`. `SDKWORK_OEM` is the selected binding's provenance key, never a
  selection input; a profile that records another key, domain, or digest is stale and MUST fail
  every gate that reads it.
- Domain selection, materialization, config checking, browser build, and packaging MUST use
  `resolveSelectedOem` / `resolveReleaseOem` from `tools/oem-binding.mjs` (or an equivalent shared
  re-export), which accept only a domain or `SDKWORK_OEM_DOMAIN`. A second spelling in an app
  script is a defect.

## 3. OEM Surface-Config Set (Normative)

For a release-enabled binding `<key>` with `brand.primaryDomain=<domain>`:

```text
etc/oem/<key>/config/<domain>/
  <domain>.<surfaceId>.<profileId>.<ext>     one per declared surface profile
  <domain>.manifest.json                     provenance and file hashes
```

- `<domain>` is the normalized OEM registrable domain. The domain MUST appear in every generated
  configuration file name; a file that is missing it, or whose name carries another domain, is not
  a valid OEM surface config.
- The path is computed, never discovered by glob. The allowed inputs are the resolved domain and
  its binding, the declared surface, and a canonical profile-id from
  `ENVIRONMENT_SPEC.md` (`<deployment-profile>.<environment>`).
- `<ext>` is owned by the standard architecture adapter for the surface `format`:

  | Surface `format` | `<ext>` | Canonical runtime carrier (inside the package) |
  | --- | --- | --- |
  | `vite` | `env` | `<appRoot>/.env.<profileId>` |
  | `dotenv-root` | `env` | `<root>/.env.<profileId>` |
  | `flutter` | `json` | `env/sdkwork.<profileId>.json` |
  | `mini-program` | `json` | `config/mini-program/runtime-env.<profileId>.json` |
  | `harmony-native` | `json` | `config/app/runtime-env.<profileId>.json` |
  | `json-runtime` | `json` | `config/app/runtime-env.<profileId>.json` |
  | another `json` runtime | `json` | the adapter's declared carrier path |

  A new architecture MUST add an adapter entry for its format and carrier; it MUST NOT reuse an
  existing format with a different extension or carrier by app-local convention.
- The file content is exactly the content the canonical materializer produces for that
  surface/profile and that selected binding. It is a snapshot, not a second template; the
  materializer MUST compare regeneration byte-for-byte, not by schema or field sampling.
- A nested runtime document (for example the Harmony `runtime-env.*.json` with
  `router.appApiBaseUrl`, `appbase.appApiBaseUrl`, and `metadata.applicationPublicHttpUrl`) MUST
  have every declared nested API/public origin projected from the selected binding and MUST
  record `SDKWORK_OEM` plus the binding digest. Injecting only a new public token into the default
  brand's nested URLs is not an OEM build.
- The manifest is:

  ```json
  {
    "schemaVersion": 1,
    "kind": "sdkwork.oem.surface-config-set",
    "oem": {
      "key": "acme",
      "domain": "acme.com",
      "bindingSha256": "<lowercase hex>",
      "bindingPath": "etc/oem/acme/oem.json"
    },
    "files": [
      {
        "file": "acme.com.sdkwork-acme-h5.cloud.production.env",
        "format": "vite",
        "profileId": "cloud.production",
        "runtimeTarget": "browser",
        "sha256": "<lowercase hex>",
        "surfaceId": "sdkwork-acme-h5"
      }
    ]
  }
  ```

  The manifest itself is domain-named. `files` is sorted and includes every generated surface
  profile. The directory must contain exactly the listed files plus the manifest; an unexpected
  file, a missing file, or a stale manifest is a gate failure. A regenerated set MAY remove only
  the files enumerated by its previous generated manifest; deletion by pattern is forbidden.
- Generated sets are deterministic and side-effect free in `--check` mode. Check mode never
  rewrites the set or a canonical carrier.
- The set is a member of the selected OEM's configuration, not of application code. It MUST NOT
  be imported by app source, and it MUST NOT be used as a second place to edit OEM values. Edit
  the binding and regenerate.
- The canonical runtime carrier keeps its OEM-free name. This is what keeps application code,
  SDKs, WebViews, stores, signing, and packaging format-independent.

## 4. Multi-Architecture Surfaces And Targets (Normative)

- A surface owns exactly one `runtimeTarget` and, when token-bearing, one deploy-application
  anchor. The token's `runtime_target` claim is derived from that surface. Two artifacts that
  need different runtime targets, anchors, or carriers MUST be declared as two surfaces (for
  example `app-pc` for the browser build and `app-desktop` for the installed Tauri build; a
  Flutter Android build and a Flutter iOS build with distinct claims). They MUST NOT share one
  surface and silently reuse one token.
- A surface MAY have multiple physical build outputs only when they have the same runtime target,
  anchor, token claims, and carrier path. Otherwise the additive surface declaration is required.
- The standard adapter table is closed for a release: an undeclared `format`, an adapter without
  a carrier path, or a manifest entry whose `runtimeTarget` differs from the surface declaration
  fails validation.
- H5, PC/web, Flutter Android, Flutter iOS, mini-program, Harmony native, native iOS, Tauri
  desktop, server installer, and container packaging are all handled through this same
  surface/adapter contract. Native or installed artifacts that embed a client runtime MUST have a
  declared client surface and an anchor when they mint/consume a public application token.
- Two surfaces MAY share one expanded public entry host only when both surface entries declare
  `coHosted: true` in `etc/client-env.materialization.json`: an adaptive device-class ingress
  serves both (for example PC and H5 on `router`). They remain distinct surfaces with distinct
  anchors, tokens, and config files; the binding set validator refuses any other duplicate
  surface domain. A co-hosted declaration does not merge their tokens and does not allow two OEMs
  to share the host.
- The desktop installed identity (application id, installer product name, update feed, artifact
  prefix, executable, protocol, home directory) remains owned by `OEM_BRANDING_SPEC.md` and MUST
  agree with the selected binding's key and domain. The deployment binding MUST NOT copy those
  installed-identity values into `oem.json`.
- An installed surface's native application identity (Android `applicationId`, iOS/macOS bundle
  identifier, HarmonyOS `bundleName`, Windows/Linux desktop id) is derived from the selected
  binding's `brand.primaryDomain` by `OEM_NATIVE_IDENTITY_SPEC.md` and projected per platform
  (HarmonyOS appends `.app` to a two-segment base; Flatpak appends the PascalCase binding key).
  Every installed surface of one binding shares the same derived base; the code namespace
  (Android `namespace`, iOS module, HarmonyOS `module.name`, desktop binary) stays independent.
  A surface's variant build appends its declared suffix to the same derived base; the build lane
  `MUST NOT` take the identifier from a hand-edited platform config, and the selected binding's
  resolved profile emits it as `SDKWORK_OEM_NATIVE_APP_ID`.

## 5. Build Context And Verification (Normative)

The standard build context command is:

```bash
node <sdkwork-specs>/tools/oem-build-context.mjs --root . --oem-domain acme.com
node <sdkwork-specs>/tools/oem-build-context.mjs --root . --oem-domain acme.com --check
```

The command resolves the release-enabled binding by domain, then performs one snapshot in this
order:

1. materialize the resolved topology profiles with the binding as the highest-precedence layer;
2. materialize the canonical client-env carriers from those profiles;
3. materialize the domain-named OEM surface-config set and its manifest.

For a server/container release whose runtime binding is injected from the package rather than a
compiled client carrier, the release lane `MUST` use the standard release-environment renderer:

```bash
node <sdkwork-specs>/tools/oem-release-env.mjs --root . --oem-domain acme.com
```

The renderer uses the same `resolveReleaseOem` and `oemBindingEnvironmentValues` functions, emits
all canonical profile bindings as JSON, and neither reads nor writes a tracked resolved topology
profile. This is the standard path when packaging several OEMs from one clean checkout: the
one-binding-at-a-time developer carriers remain untouched, and only the domain-isolated image
staging inputs and install bundle carry the selected runtime environment.

`--check` performs the same three byte comparisons without writing:

```bash
node <sdkwork-specs>/tools/materialize-topology-env.mjs --root . --oem-domain acme.com --check
node <sdkwork-specs>/tools/materialize-client-env.mjs --root . --oem-domain acme.com --check
node <sdkwork-specs>/tools/oem-surface-config.mjs --root . --oem-domain acme.com --check
```

Build and package rules:

- A build lane that accepts an OEM domain MUST validate the domain-selected surface-config file
  immediately before compiling and MUST fail when it is absent, stale, has another domain in its
  file name, has another binding digest, or differs from the canonical runtime carrier.
- A browser build MUST pass the domain through `build-browser-client.mjs --oem-domain` (or
  `SDKWORK_OEM_DOMAIN`). The tool asserts the domain config file, the manifest, and the carrier
  content before Vite runs. The domain is the only OEM binding selector; no binding-key CLI or
  environment option exists.
- A server/container packaging lane `MUST` render and verify its OEM runtime env directly from the
  immutable binding through `oem-release-env.mjs`; it `MUST NOT` require the checked-in canonical
  topology carrier to be rewritten to that OEM. The domain-named surface-config manifest remains
  the addressable verification input. `check-oem-binding-standard.mjs --release-context` is the
  corresponding binding gate and explicitly skips the mutable carrier-to-selection comparison.
- A build that consumes a surface config MUST resolve the expected file by the computed path; it
  MUST NOT choose the first matching env file, merge sibling OEM files, or rewrite a dist tree
  after the build to change the domain.
- An application that materializes its own runtime document (e.g. a JSON runtime carrier) MUST
  consume the same selected binding/domain through the shared materializer or the standard build
  context. A local script may own format projection; it MUST NOT own OEM selection or reimplement
  the token anchor lookup.
- A deployment lane MUST resolve the same `--oem-domain` as the build, read the generated OEM env
  configuration for that domain (never a canonical default-brand env file), and verify the built
  runtime document records the selected OEM key, binding digest, API base URL, and application
  entry URL before staging the artifact. It MUST print the OEM env configuration paths it
  verified. A post-build rebind of base URLs or tokens is forbidden: it can leave another OEM's
  public application token paired with the customer IAM server, which the server rejects with
  `40103 invalid or expired IAM access token`.
- The release preflight and every `bin/` build/package entrypoint MUST forward `--oem-domain` to
  the owning lifecycle command and MUST fail before producing output when it is missing. A
  convenience environment variable may supply the value in CI, but the resolved source and value
  MUST be recorded in the build plan.
- The package output MUST be isolated per OEM. Do not write two OEM builds into one shared dist
  path. Output naming is governed by `ENVIRONMENT_SPEC.md` and `PACKAGING_SPEC.md`; OEM-specific
  archives, installer files, manifests, and sidecars MUST carry the domain (or the artifact
  prefix derived from the selected brand) so the files cannot be mistaken for another OEM's.
  Canonical container image references remain canonical per `DOCKER_SPEC.md`; the saved archive
  and release metadata carry the OEM identity.
- For an OEM container install bundle, isolation `MUST` survive in the filesystem path as well as
  metadata: `dist/docker-install/<domain>/<app>-<domain>-<version>.bundle`. Deployment resolves
  that exact path from the requested domain/version and `MUST NOT` scan for the newest bundle.
  The canonical container image behind the bundle is OEM-neutral so one immutable image tag may
  back bindings for different domains without cross-brand contamination.
- Artifact metadata MUST include at least:

  ```text
  oem.key, oem.domain, oem.bindingSha256,
  surfaceId, runtimeTarget, profileId, nativeAppId,
  surfaceConfigFile, surfaceConfigSha256
  ```

  `nativeAppId` is the native application id derived from `oem.domain` by
  `OEM_NATIVE_IDENTITY_SPEC.md`; the package lane `MUST` verify it against the platform manifest
  readback as well as the record.

  The post-package gate MUST reopen the artifact (not only the staging directory) and compare the
  packaged runtime carrier and metadata with this record. A release artifact without it is not
  releasable.
- **Flutter Android/iOS (APK/AAB/IPA) readback.** A domain-selected Flutter build MUST embed the
  generated `assets/sdkwork/oem-build-record.json` (kind `sdkwork.flutter.oem-build-record`) and
  the byte-identical selected carrier copy `assets/sdkwork/oem-runtime-env.json` in the Flutter
  asset bundle. The standard gate
  `check-flutter-oem-artifact.mjs --root <repo> --artifact <apk|aab|ipa|dir> --oem-domain <domain>
  [--surface <id>] [--profile <profileId>]` reopens the artifact, resolves the record, and verifies
  `oem.key`, `oem.domain`, `oem.bindingSha256`, `surfaceId`, `runtimeTarget`, `profileId`,
  `nativeAppId`, `surfaceConfigFile`, `surfaceConfigSha256`, and `carrierSha256` against the
  selected binding, surface declaration, and domain-named surface config, plus byte equality of
  the bundled carrier. `nativeAppId` `MUST` equal the id derived from the selected domain
  (`OEM_NATIVE_IDENTITY_SPEC.md`); the Android/iOS build reads that value from the record instead
  of a literal in its platform config.
  Flutter build/package lanes MUST run it after packaging and distribution lanes MUST run it before
  upload; a missing record/carrier, foreign digest/domain, wrong surface/profile/runtime target, or
  tampered carrier fails closed (`FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2).
- Flutter package outputs MUST be isolated by domain, profile, and surface (for example
  `dist/<domain>/<profileId>/<surfaceId>/`) and published names must carry the domain or brand
  artifact prefix; a canonical carrier name inside the app remains OEM-free.

## 6. Token Matrix Rules (Normative)

- The public application token is generated by the standard client-env materializer from the
  selected binding's surface anchor, surface tenant/organization, and the profile being
  materialized. One OEM surface has one anchor; another OEM MUST NOT share it.
- All ten profile-ids (`standalone|cloud` × five lifecycles) are materialized for every declared
  surface unless the surface declaration explicitly excludes a profile. Exclusion is only legal
  for a non-token-bearing or explicitly unpublished build; it MUST be recorded, and release
  gates MUST report what was excluded.
- The token carries the profile's `environment`, `deployment_profile`, and the surface's
  `runtime_target`; the token `app_id`/`aud` equals the binding anchor for that surface. A token
  whose anchor, tenant, environment, deployment profile, or runtime target differs from the
  selected binding/surface/profile is foreign and fails materialization, both token gates, and
  the surface-config gate.
- A staged binding MUST NOT produce a release surface-config set. Token gates accept
  `--oem-domain` and verify the binding before comparing tokens; without an explicit domain they
  may use the materialized profile's recorded `SDKWORK_OEM_DOMAIN` and check `SDKWORK_OEM` as
  provenance only. They MUST NOT select a binding from `SDKWORK_OEM`.
- Public-token generation (materialization) `MUST` receive the OEM domain explicitly; the catalog
  default and any binding-key selector MUST NOT be accepted for a generation run. The signed runtime
  credential `MUST` be regenerated through the same binding's `iamBaseUrl` and
  `appAccessTokenPath`, using the domain-local developer credential under
  `~/.sdkwork/iam-bootstrap/<domain>/`; a missing developer `MUST` fail closed, never fall back to
  a fixture, a flat developer profile, or another domain. The standard tool is
  `tools/oem-access-token-refresh.mjs`.
- A service that accepts the token MUST also resolve the installation for that anchor; the token
  alone never proves the caller's entitlements. The OEM IAM server for the anchor is the
  binding's `environments.<environment>.iamBaseUrl`; a client MUST NOT exchange a token at
  another OEM's IAM server.

## 7. Tool Interface

The standard tool family is:

| Tool | Job |
| --- | --- |
| `oem-binding.mjs` | catalog/binding validation, set validation, domain-only resolution, and release selection; exposes each binding's derived `nativeAppId`, refuses colliding derived ids, and emits `SDKWORK_OEM_NATIVE_APP_ID` |
| `oem-native-identity.mjs` | the single derivation authority for installed native application ids (Android/iOS/HarmonyOS/Windows/macOS/Linux projections, variant suffixes) |
| `oem-build-context.mjs` | one-shot materialize/check of topology + client carriers + domain surface set |
| `oem-release-env.mjs` | render binding-owned server/container runtime env without touching a tracked topology carrier |
| `oem-surface-config.mjs` | generate/verify the domain-named surface-config set; assert one build's file matches its carrier |
| online-dev launchers (`pnpm prod`) | accept only explicit `--oem-domain` / `SDKWORK_OEM_DOMAIN`, resolve the binding, verify each selected surface's domain-named `cloud.production` file and per-surface public token, and apply it to the local renderer process without rewriting carriers (`APP_ONLINE_DEV_SPEC.md` §7) |
| `oem-browser-online-dev.mjs` | shared standard launcher for independent modules with runnable PC+H5 Vite roots: binding and surface verification, isolated renderer env, deterministic local ports, runtime-env OEM rewrite, direct binding-edge HTTP, dual readiness, and shared session cleanup |
| `etc/oem-local-preview.catalog.json` | platform-owned presentation-only registry for unregistered PC+H5 scaffold repositories; never supplies a token, deploy anchor, release identity, or fallback after a module adds a real OEM catalog |
| `oem-access-token-refresh.mjs` | regenerate a signed runtime access token by calling the selected OEM domain's `appAccessTokens.create` API with the domain-local developer credential |
| `materialize-topology-env.mjs` / `materialize-client-env.mjs` | accept `--oem-domain` / `SDKWORK_OEM_DOMAIN` and resolve by primary domain only; token generation requires an explicit domain, and check mode may read recorded `SDKWORK_OEM_DOMAIN` |
| `build-browser-client.mjs` | accepts `--oem-domain`; validates the selected surface config before compiling |
| `prepare-flutter-oem-build.mjs` | runs the Flutter OEM build context and access-token hook for one domain/surface/profile, asserts the surface config matches the canonical carrier, writes the two generated Flutter build evidence assets, or cleans them (`--cleanup`) |
| `package-flutter-oem.mjs` | standard domain-selected Flutter package lane: prepares the build assets, runs `flutter build <apk\|appbundle\|ipa>` with `--dart-define-from-file`, copies into `<output-dir>/<domain>/<profileId>/<surfaceId>/`, verifies with `check-flutter-oem-artifact.mjs`, writes the `.oem.json` sidecar, and cleans generated source assets |
| `check-flutter-oem-artifact.mjs` | reopens a Flutter APK/AAB/IPA or unpacked artifact and verifies the embedded OEM build record and bundled carrier against the selected binding, surface, profile, and domain-named surface config |
| `check-app-access-token-env.mjs` / `check-release-access-token-env.mjs` | accept `--oem-domain`; verify the binding before token claims |
| `check-oem-binding-standard.mjs` | catalog/set validation and resolved-profile provenance |
| `register-module.mjs` | accepts `--oem-domain` to select the binding for registration and materialization; `--oem-config` remains a registration JSON override |
| `oem-scaffold.mjs` | accepts `--key` only to create a new staged binding key |
| `check-brand-domains.mjs` | family/customer-managed domain order and binding membership |

Exit code `0` means every checked file was verified; a missing catalog may return `skipped` only
for a non-OEM repository. A requested domain in a repository without the OEM capability is an
error, never a skip.

## 8. Acceptance Checklist

- [ ] A release build names the OEM domain explicitly; no catalog-default fallback exists for release.
- [ ] The domain resolves to exactly one release-enabled binding; staged/unknown/ambiguous domains fail, and no binding-key selector exists.
- [ ] Every declared surface has a domain-named config file for every declared profile, with the exact computed name and extension.
- [ ] The manifest records key/domain/binding digest/path and every file hash; the directory contains exactly the expected files.
- [ ] The generated config file equals the canonical runtime carrier byte-for-byte.
- [ ] Application code and runtime carrier names contain no OEM segment; only the OEM config set and release metadata do.
- [ ] Each architecture target with a distinct runtime target/anchor/carrier is its own declared surface.
- [ ] Token anchors, tenant, environment, deployment profile, and runtime target match the selected binding/surface/profile.
- [ ] Public-token materialization requires an explicit OEM domain; a binding-key selector or catalog default cannot generate.
- [ ] Signed runtime access-token refresh calls the selected domain's own IAM API with the domain-local developer profile; a missing developer fails closed and never produces a token.
- [ ] A domain-selected browser build asserts the surface config and carrier before compiling.
- [ ] An OEM-selected online-dev session verifies each PC/H5 surface file and its own token claims, uses the selected binding's production edge directly by default, never falls back to the default brand or sibling renderer, and never rewrites committed carriers.
- [ ] The generated OEM env file carries the selected binding's API base URL and application
      entry URL; no build or deployment step patches a canonical build's base URL or token after
      compilation (the default token paired with a customer API yields `40103 invalid or expired
      IAM access token`).
- [ ] A Flutter APK/AAB/IPA carries `assets/sdkwork/oem-build-record.json` and the byte-identical
      `assets/sdkwork/oem-runtime-env.json`, passes `check-flutter-oem-artifact.mjs`, lives under a
      domain-isolated output path, and is verified again before mobile distribution/upload.
- [ ] Deployment resolves the same `--oem-domain` as the build, verifies the built runtime
      document's OEM key, binding digest, API origin, and application origin, and prints the OEM
      env configuration path it verified. A missing domain or foreign artifact fails before
      remote mutation with that path in the diagnostic.
- [ ] Release preflight/package/build entrypoints require and forward the domain; missing, wrong, staged, and swapped-domain cases fail.
- [ ] Packaged artifact metadata records the OEM identity and config hash, and the post-package gate reads it back from the artifact.
- [ ] Server/container packaging uses `oem-release-env.mjs` and `--release-context`; it never edits a tracked topology carrier merely to switch OEMs.
- [ ] OEM install bundles live under a domain-isolated path, are selected by exact domain/version, and reuse an OEM-neutral immutable image only after identity verification.
- [ ] Desktop installed identity and branding agree with the binding through `OEM_BRANDING_SPEC.md`.
- [ ] An installed artifact's native application id equals the value derived from the selected
      binding's domain (`OEM_NATIVE_IDENTITY_SPEC.md`), is recorded as `nativeAppId`, and matches
      the platform manifest readback; no platform config hardcodes it.

## 9. Related Standards And Amendments

- `OEM_DEPLOYMENT_SPEC.md` §1/§5: the no-OEM-file-name rule applies to **runtime carriers**;
  OEM-scoped configuration files are required to be domain-named by this standard. §8 artifact
  metadata is extended by §5 above.
- `APP_ACCESS_TOKEN_SPEC.md` §2.1: the selected OEM's token matrix is the per-surface matrix
  rendered by this standard; gates accept `--oem-domain`.
- `OEM_BRANDING_SPEC.md` §7: installed identity values and the deployment binding's domain/key
  MUST agree; the brand manifest MUST NOT replace the binding as the server/domain authority.
- `PACKAGING_SPEC.md` / `RELEASE_SPEC.md` / `GITHUB_WORKFLOW_SPEC.md`: the artifact identity fields
  above are the minimum OEM release evidence; release lanes must forward the domain input and
  publish only after the post-package readback passes.
- `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2 owns the Flutter build record, bundled carrier,
  package isolation, and mobile distribution verification.
- `OEM_NATIVE_IDENTITY_SPEC.md` owns the domain-derived native application id (`nativeAppId`) that
  installed surfaces carry and every platform manifest is verified against.
