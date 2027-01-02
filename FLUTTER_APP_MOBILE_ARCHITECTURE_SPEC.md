# Flutter App Mobile Architecture Standard

- Version: 1.1
- Scope: SDKWork Flutter mobile application roots, Dart/Flutter package taxonomy, generated Dart app SDK integration, platform adapters, iOS/Android packaging, and cross-client route alignment
- Related: `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`, `APPLICATION_SPEC.md`, `NAMING_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md`, `APP_FLUTTER_UI_SPEC.md`, `FRONTEND_SPEC.md`, `UI_ARCHITECTURE_SPEC.md`, `MODULE_SPEC.md`, `COMPONENT_SPEC.md`, `SDK_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, `IAM_LOGIN_INTEGRATION_SPEC.md`, `CONFIG_SPEC.md`, `ENVIRONMENT_SPEC.md`, `APP_MANIFEST_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `PERFORMANCE_SPEC.md`, `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `OEM_DEPLOYMENT_SPEC.md`, `OEM_SURFACE_CONFIG_SPEC.md`, `OEM_BRANDING_SPEC.md`, `PACKAGING_SPEC.md`, `RELEASE_SPEC.md`, `TEST_SPEC.md`

This standard defines the application-root architecture for SDKWork Flutter mobile apps. Flutter roots follow the same client architecture alignment model as PC and H5 roots, but use Dart/Flutter packages, generated Dart app SDK clients, Flutter routing, platform adapters, and Flutter build/release tooling.

Use `APP_FLUTTER_UI_SPEC.md` for detailed Flutter UI package rules. This file owns the Flutter application root, package taxonomy, config, host/platform boundary, commands, release, and architecture verification.

## 1. Core Model

```text
Flutter mobile root
  -> thin Flutter app bootstrap
  -> Dart package families under packages/
  -> generated Dart/Flutter app SDKs
  -> appbase Flutter wrapper or generated appbase Dart app SDK
  -> one global token-manager equivalent
  -> typed platform adapters
  -> route contributions aligned by route id
```

Rules:

- A Flutter application root `MUST` use Dart/Flutter packages for reusable runtime, shell, capability, and host boundaries.
- The root `lib/` `MUST` stay thin: app entry, bootstrap, providers, shell assembly, route registry, SDK client construction, IAM runtime wiring, and platform adapter registration.
- Business screens, widgets, controllers/blocs/notifiers, services, repositories, state, i18n, and navigation metadata `MUST` live in packages.
- Flutter packages `MUST` use generated Dart/Flutter app SDK clients or approved appbase Flutter wrappers. They must not import TypeScript React wrappers or React packages.
- Platform channels and plugin calls `MUST` stay behind typed platform adapters.
- Cross-client route identity follows `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`.

## 2. Standard Root Layout

```text
apps/sdkwork-<application-code>-flutter-mobile/
  AGENTS.md
  agent.app.config.json
  .sdkwork/
    README.md
    plugins/
      README.md
  skills/                    # per AGENT_SKILLS_SPEC.md
    README.md
  etc/
    README.md
    sdkwork.deployment.config.json
    client-env.materialization.json   # OEM-hosting roots: declared Flutter surface(s)
    oem/
      oem.catalog.json                # OEM-hosting roots: release-enabled bindings
      <key>/
        oem.json
        config/<domain>/<domain>.<surfaceId>.<profileId>.json
      <key>/config/<domain>/<domain>.manifest.json
    topology/
      <deployment-profile>.<environment>.env
  env/
    sdkwork.<deployment-profile>.<environment>.json
  config/
    app/
      runtime-env.<deployment-profile>.<environment>.example.json
    host/
      flutter.development.example.json
      flutter.test.example.json
      flutter.staging.example.json
      flutter.production.example.json
    server/
      <application-code>.<deployment-profile>.<environment>.toml.example
    container/
      <application-code>.<deployment-profile>.<environment>.toml.example
  docs/
  scripts/
  sdks/
  specs/
  lib/
    main.dart
    app.dart
    auth_gate.dart
    bootstrap/
      environment.dart
      runtime.dart
      sdk_clients.dart
      iam_runtime.dart
      host_adapters.dart
      routes.dart
    providers/
    shell/
    routes/
  packages/
    sdkwork_<application_code>_flutter_mobile_core/
    sdkwork_<application_code>_flutter_mobile_commons/
    sdkwork_<application_code>_flutter_mobile_shell/
    sdkwork_<application_code>_flutter_mobile_<capability>/
    sdkwork_<application_code>_flutter_mobile_console_core/
    sdkwork_<application_code>_flutter_mobile_console_shell/
    sdkwork_<application_code>_flutter_mobile_console_<capability>/
    sdkwork_<application_code>_flutter_mobile_admin_core/
    sdkwork_<application_code>_flutter_mobile_admin_shell/
    sdkwork_<application_code>_flutter_mobile_admin_<capability>/
    sdkwork_<application_code>_flutter_mobile_host/
  test/
  pubspec.yaml
```

Rules:

- The root name `apps/sdkwork-<application-code>-flutter-mobile` is canonical for Flutter mobile roots. New Flutter mobile roots `MUST NOT` use the shorter `apps/<application-code>-flutter-mobile/` form.
- Dart package names `MUST` use lower snake case and include `flutter_mobile`.
- `config/app/` owns non-secret runtime templates consumed by the Flutter app bootstrap.
- `env/sdkwork.<deployment-profile>.<environment>.json` is the canonical
  materialized Flutter build input. It is generated from `etc/` and passed to
  Flutter with `--dart-define-from-file`.
- OEM-hosting roots declare the Flutter surface(s) in
  `etc/client-env.materialization.json` and keep the binding/config set under
  `etc/oem/`; all generated carriers, topology profiles, and domain-named
  surface configs are produced by the standard materializers and never hand-edited
  (`OEM_SURFACE_CONFIG_SPEC.md`, §9.2).
- `config/host/` owns platform packaging metadata, permission references, bundle/package ids, app links/universal links, and signing reference names.
- iOS and Android native project directories generated by Flutter tooling are platform outputs and must not own business logic.
- Flutter roots that publish app manifests use `runtime.family = "mobile"` and `runtime.framework = "flutter"`.

## 3. Package Taxonomy

| Package family | Owns | Must not own |
| --- | --- | --- |
| `sdkwork_<application_code>_flutter_mobile_core` | runtime config, SDK factories, token manager equivalent, appbase IAM runtime/wrapper, session/context stores, route registry, platform adapter contracts | screens, widgets, business workflows |
| `sdkwork_<application_code>_flutter_mobile_commons` | domain-neutral widgets, design tokens/theme adapters, form/list/error primitives, i18n helpers | business screens, SDK construction |
| `sdkwork_<application_code>_flutter_mobile_shell` | `MaterialApp`/router shell, tab/stack/navigation assembly, AuthGate integration, app route composition | business services |
| `sdkwork_<application_code>_flutter_mobile_<capability>` | screens, widgets, controllers/blocs/notifiers, services, repositories, state, i18n, route contributions, view models | concrete SDK construction, backend admin logic |
| `sdkwork_<application_code>_flutter_mobile_console_*` | user-facing console workflows through app-api | internal operator workflows |
| `sdkwork_<application_code>_flutter_mobile_admin_*` | approved internal operator workflows through backend-api | app user login/session creation |
| `sdkwork_<application_code>_flutter_mobile_host` | platform adapters for camera, QR, secure storage, push, deep links, files, lifecycle, device features | business API transport, authorization |

Rules:

- New Flutter packages `MUST` be split by domain/capability and must not become catch-all mobile business packages.
- Packages without `_console_` or `_admin_` are default Flutter app/user packages.
- `sdkwork_<application_code>_flutter_mobile_console_<capability>` packages are the user-facing mobile management console family. They follow the same package-internal shape as default Flutter capability packages and consume app-api through generated Dart/Flutter app SDK clients or approved appbase wrappers.
- `sdkwork_<application_code>_flutter_mobile_admin_<capability>` packages are approved internal operations admin packages and map to `backend-admin`; they must consume backend-api through generated Dart/Flutter backend SDK clients or approved backend wrappers.
- The `<capability>` segment is the concrete business module token. It `MUST` use lower snake case and `MUST NOT` be a placeholder such as `console`, `admin`, `manager`, `backend`, `common`, or `misc`.
- Shared widgets remain domain-neutral unless they live inside the owning capability package.
- A Flutter app root should choose one primary presentation-state pattern for new packages, such as `controllers`, `blocs`, or `notifiers`, and document it in the root component spec.
- Mobile admin packages require governance approval, an explicit `backend-admin` surface classification, and backend SDK boundary verification.

## 4. Package Internal Shape

```text
packages/sdkwork_<application_code>_flutter_mobile_<capability>/
  pubspec.yaml
  README.md
  lib/
    sdkwork_<application_code>_flutter_mobile_<capability>.dart
    src/
      screens/
      widgets/
      controllers/     # or blocs/ or notifiers/, choose one primary pattern per root
      services/
      repositories/
      state/
      i18n/
      routes/
      navigation/
      platform/
      models/
  test/
  specs/
```

Rules:

- The package root Dart file is the public export boundary.
- `screens/` owns route-level UI.
- `widgets/` owns reusable or domain-specific Flutter widgets.
- `controllers/`, `blocs/`, or `notifiers/` owns presentation logic and calls services.
- `services/` owns use-case orchestration and validation/error mapping.
- `repositories/` may own thin generated SDK adapter calls when repository naming is used. It must not become a persistence layer.
- `i18n/` owns package-local Flutter locale fragments and thin aggregation exports. Authored whole-root or whole-package locale monoliths are forbidden by `I18N_SPEC.md`.
- `models/` owns view models and route params. API DTOs come from generated Dart SDKs.
- `platform/` owns platform adapter interfaces used by the package, not plugin implementations.

## 5. Dependency Direction

Allowed flow:

```text
flutter-mobile-core, flutter-mobile-commons
  -> flutter-mobile-shell, flutter-mobile-console-core, flutter-mobile-admin-core
  -> flutter-mobile-console-shell, flutter-mobile-admin-shell
  -> app/console/admin capability packages
  -> root lib composition
  -> flutter-mobile-host
```

Rules:

- Flutter widgets must not construct SDK clients or read runtime env directly.
- Controllers/blocs/notifiers call services. Services call injected generated SDK clients, repositories, or service ports.
- Platform implementations live in the host package or app bootstrap, not in feature widgets.
- Cross-package imports use package exports, not `lib/src/` internals from another package.

## 6. SDK And IAM Integration

Rules:

- Flutter app packages `MUST` consume `/app/v3/api` through generated Dart/Flutter app SDK clients or approved appbase Flutter wrappers.
- Flutter admin packages, when approved as `backend-admin` surfaces, `MUST` consume `/backend/v3/api` through generated Dart/Flutter backend SDK clients or approved backend wrappers.
- Runtime/bootstrap `MUST` construct generated Dart SDK clients, appbase SDK clients or wrappers, a global token-manager equivalent, token/context stores, and platform adapters before feature services are initialized.
- The global token-manager equivalent must be shared by appbase app SDK, every authenticated application/dependency app-api SDK client, and explicit `backend-admin` appbase backend/application backend/dependency backend SDK clients.
- Missing Dart SDK methods must be fixed in OpenAPI/generator inputs and regenerated. Flutter packages must not fill gaps with raw `http`, manual headers, copied TypeScript wrappers, or local DTO forks.
- Logout and refresh failure must clear secure platform storage, token manager, context store, sensitive Flutter state, and realtime/session bridges.

## 7. Platform Adapter Boundary

Standard platform adapter categories:

```text
camera
qrScanner
pushNotifications
deepLinks
secureStorage
biometric
shareSheet
networkStatus
appLifecycle
clipboard
filePicker
filesystemSandbox
geolocation
deviceInfo
haptics
```

Rules:

- Widgets and services depend on platform adapter interfaces, not plugin classes or method channel strings.
- Platform adapters must expose stable user-safe errors.
- Deep-link callbacks must validate scheme, host, path, state, nonce, and expiry before completing sensitive flows.
- Push token registration is an app-api workflow. Platform adapters only obtain platform tokens and permission state.
- File upload uses Drive app SDK or approved Drive uploader facades. Platform adapters may pick files but do not own Drive/storage lifecycle.

## 8. Route Alignment

Rules:

- Flutter named routes or router entries `MUST` map to SDKWork route ids when the same workflow exists in PC, H5, or mini program roots.
- Route contributions must declare `id`, `surface`, `domain`, `capability`, `screen`, `titleKey`, auth mode, and permission hints.
- Flutter physical route paths may differ from PC/H5 paths, but route ids and i18n keys should align.
- Deep links should resolve to route ids before being converted into Flutter navigation actions.

### 8.1 First-Screen, Deferred Loading, And Performance

`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` and `PERFORMANCE_SPEC.md` §4 are the authorities; Flutter roots apply them as follows.

Rules:

- The first screen `MUST NOT` bundle or decode assets for features the user has not opened. Heavy capabilities (editors, charts, media, 3D, admin/console modules, large asset packs) `MUST` load through deferred Dart imports/components (`import '...' deferred as ...;` + `loadLibrary()`) where the target supports deferred components, or through lazily constructed routes/packages; their assets stay out of the startup asset graph.
- Route-level pages `MUST` be lazily constructed (router builders / deferred components); the startup route `MUST NOT` eagerly import all feature packages into `main.dart` or the shell.
- Builds `MUST` use release AOT, icon tree-shaking (`--tree-shake-icons`), asset/resource shrinking where available, and `--split-debug-info`/`--obfuscate` for symbol handling instead of shipping unminified debug symbols. Web builds follow the `web-mobile`/`web-desktop` entry budgets and lazy route loading of `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`.
- Long lists `MUST` use lazy builders (`ListView.builder`, `SliverList`, `GridView.builder`); large images use `cacheWidth`/`cacheHeight`/`ResizeImage` or sized decoders; do not precache all route assets or images at startup.
- Startup/first-frame, page transition, and jank evidence `MUST` be recorded on the declared mid-tier device baseline: first interactive content p75 <= 2.0 s, route transition <= 300 ms, 60 fps frame budget with jank frames < 5%. Widgets `MUST NOT` perform blocking IO/JSON/regex/media work on the UI isolate; offload to `compute`/isolates.
- Network/session calls follow the single-flight, timeout, bounded retry, P0 cache/invalidation, and paginated list rules of `PERFORMANCE_SPEC.md` §4.3; token refresh is single-flight.
- A release preflight check `MUST` record package/app size and fail when the startup asset graph regresses beyond the declared performance contract. The Flutter root `MUST` declare `specs/performance.spec.json` entries with `architecture: "flutter-mobile"`, `kind: "flutter-route"`, `pageClass: "native-mobile"`, budget fields `firstInteractiveMsP75`/`routeTransitionMs`/`jankFrameRatioPercent`, non-empty `lazyBoundaries`, `gateCommand`, and `evidence` (release AOT/tree-shake/symbol handling and device-baseline measurements); Flutter web entries declare `browser-entry` web budgets. The static performance gate and managed `AGENTS.md` sync check must pass.

## 9. Config, Build, And Release

Rules:

- Flutter root config separates lifecycle environment, build mode, deployment
  profile, and runtime target according to `CONFIG_SPEC.md`.
- Flutter build env files `MUST` use
  `env/sdkwork.<deploymentProfile>.<environment>.json` for every supported
  profile id and `SDKWORK_*` keys as defined by `ENVIRONMENT_SPEC.md` section
  5.1. The file declares matching `SDKWORK_ENVIRONMENT`,
  `SDKWORK_DEPLOYMENT_PROFILE`, `SDKWORK_PROFILE_ID`, and
  `SDKWORK_RUNTIME_TARGET`.
- Android and iOS builds may select different runtime-target values while
  consuming the same profile id. Flavor, device, simulator, architecture, and
  store channel remain separate build axes.
- The committed Flutter profile files `env/sdkwork.<profile-id>.json` `MUST`
  carry the public application access token `SDKWORK_ACCESS_TOKEN`
  (`APP_ACCESS_TOKEN_SPEC.md`). The token is public and may be embedded. Session
  access tokens, auth tokens, refresh tokens, API keys, and signing secrets
  `MUST NOT` enter a release artifact and remain only in the user-private
  credential bundle `~/.sdkwork/<application-code>/credentials/<profile-id>.json`
  (`ENVIRONMENT_SPEC.md` §5.1.7).
- `config/app/` and `config/host/` examples must be safe checked-in templates only.
- iOS bundle id, Android package id, entitlements/permissions, push environment, app links, universal links, and signing reference names belong to host config or native platform config.
- Host config must not contain signing private keys, auth tokens, refresh tokens, API keys, database credentials, private service endpoints, SDK ownership, or business route constants.
- `agent.app.config.json` must include App Store/Google Play/private distribution metadata, icons, screenshots, package ids, checksums where applicable, signing metadata references, SBOM/provenance, and release notes.

### 9.1 HTTPS Trust And Self-Signed Development Certificates

A Flutter mobile root `MUST` be able to reach an HTTPS app-api edge that serves a development
self-signed certificate, without weakening release, staging, or store builds.

Rules:

- Root `lib/bootstrap/sdkwork_tls_trust.dart` and `test/bootstrap/sdkwork_tls_trust_test.dart` `MUST`
  be the spec-owned template copies from `sdkwork-specs/templates/flutter/` and `MUST` stay
  byte-identical. Implementation rules live in `DART_CODE_SPEC.md` section 15; environment keys in
  `ENVIRONMENT_SPEC.md` section 5.1.8.
- Root `lib/main.dart` `MUST` install the layer as its first statement so that Flutter SDK clients
  constructed by `bootstrap/`, `flutter-mobile-core`, and every capability package inherit it. A
  `[sdkwork-tls] ...` startup line `MUST` be observable in `flutter run` and `adb logcat`.
- Hand-rolled transports in `lib/bootstrap/` (`HttpClient`, `http.Client`, dio adapters) `MUST` be
  created after the install call and `MUST NOT` carry their own certificate policy.
- The self-signed path is a development/test capability. Release and store artifacts stay `strict`
  and `MUST NOT` ship an allowlist that accepts untrusted certificates.
- When a local edge is reached from an Android emulator or iOS simulator, the port mapping is
  explicit (`adb reverse tcp:<port> tcp:<port>` or an equivalent forward) and the base URL keeps the
  host name that appears in the certificate subject/SAN, so SNI and hostname validation stay
  meaningful.
- Verification: `node <sdkwork-specs>/tools/check-flutter-tls-trust.mjs --workspace <workspace>`
  proves the vendored files are current and the layer is installed from `main()`; the vendored test
  proves release strictness and host scoping.

### 9.2 OEM Binding, Build Context, Packaging And Deployment

`OEM_DEPLOYMENT_SPEC.md` and `OEM_SURFACE_CONFIG_SPEC.md` own OEM selection, binding values,
domain-named configuration sets, token rules, and release isolation. This section defines how a
Flutter mobile root consumes them end to end; it does not introduce a Flutter-specific OEM selector
or configuration format.

Rules:

- An OEM-hosting Flutter root declares `etc/oem/oem.catalog.json` and one
  `etc/oem/<key>/oem.json` per customer exactly like any other application root. The selected
  binding is resolved only from an explicit `--oem-domain <domain>` or `SDKWORK_OEM_DOMAIN`; the
  catalog default is never a release build, package, or deployment input, and there is no
  `--oem <key>` or `--oem-key` selector.
- The Flutter root is declared in `etc/client-env.materialization.json` with
  `format: "flutter"`, one surface per runtime target (`flutter-android`, `flutter-ios`, or another
  declared Flutter runtime target), and the canonical runtime carrier
  `env/sdkwork.<profileId>.json`. The carrier name and profile id keep no OEM segment. Two Flutter
  platform targets with distinct runtime targets, anchors, or token claims `MUST` be declared as
  two surfaces (`OEM_SURFACE_CONFIG_SPEC.md` §4); one shared surface `MUST NOT` silently reuse one
  anchor for another operational system.
- A platform build `MUST` select the surface that matches its runtime target and `MUST` use that
  surface's anchor, token claims, and carrier. A single iOS/Android source tree may share Dart code
  and a profile-id matrix, but each declared surface keeps its own domain-named
  `<domain>.<surfaceId>.<profileId>.json` configuration.
- Before any release compile or package, the lane `MUST` run the standard build context:
  `node <sdkwork-specs>/tools/oem-build-context.mjs --root <repo> --oem-domain <domain>` (or
  `--check` in a read-only gate). The lane `MUST` also run
  `node <sdkwork-specs>/tools/release-access-token-hook.mjs --root <repo> --app-root <flutterRoot>
  --profile <profileId> --oem-domain <domain>` and assert the computed domain-named surface config
  `etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.json` exists, matches its manifest
  digest, and is byte-identical to `env/sdkwork.<profileId>.json` (`assertOemSurfaceConfigFile`).
  A missing, stale, foreign-domain, or foreign-digest file fails before build output is written.
- The Flutter build wrapper `MUST` pass the carrier to Flutter through
  `--dart-define-from-file=env/sdkwork.<profileId>.json` from the selected app root. It `MUST NOT`
  patch base URLs, OEM identity, brand values, or the public token into a built artifact after
  compilation; a post-build rewrite hides a mismatched binding and produces `40103 invalid or
  expired IAM access token` at login.
- `env/sdkwork.<profileId>.json` for a Flutter surface carries the profile identity keys
  (`SDKWORK_ENVIRONMENT`, `SDKWORK_DEPLOYMENT_PROFILE`, `SDKWORK_PROFILE_ID`,
  `SDKWORK_RUNTIME_TARGET`), the selected OEM provenance and brand/domain keys projected by the
  client materializer (`SDKWORK_OEM`, `SDKWORK_BRAND_NAME`, `SDKWORK_VENDOR_NAME`,
  `SDKWORK_PRIMARY_DOMAIN`, localized names where the binding declares them), the app-api/IAM
  origins required by `IAM_LOGIN_INTEGRATION_SPEC.md`, and the public application access token
  `SDKWORK_ACCESS_TOKEN` for that surface anchor/profile. Secrets, refresh tokens, session auth
  tokens, and signing material `MUST NOT` enter the carrier or artifact.
- **Flutter OEM build record and bundled carrier (Normative).** Every domain-selected Flutter
  package build `MUST` place two generated files in the Flutter asset bundle:
  - `assets/sdkwork/oem-build-record.json`, kind `sdkwork.flutter.oem-build-record`,
    `schemaVersion: 1`, carrying `oem.key`, `oem.domain`, `oem.bindingSha256`, `surfaceId`,
    `runtimeTarget`, `profileId`, `nativeAppId`, `surfaceConfigFile`, `surfaceConfigSha256`,
    `carrierFile`, and `carrierSha256`;
  - `assets/sdkwork/oem-runtime-env.json`, a byte-identical copy of the selected domain-named
    surface config (equivalently the canonical carrier).
  The wrapper generates these files from the selected surface config, declares them in the app's
  `pubspec.yaml` assets (or generates the asset manifest through the standard tag), and restores
  the checked-in tree after a build when they are not committed. A build without the selected
  OEM may omit them; a release build that declares an OEM domain `MUST NOT`.
- **Native application identity (Normative).** The Flutter platform build `MUST` take its
  installed identity from `nativeAppId` in the build record, which the wrapper derives from the
  selected domain by `OEM_NATIVE_IDENTITY_SPEC.md` (`birdcoder.com` → `com.birdcoder`): Android
  `applicationId` equals `nativeAppId` plus the build's declared variant suffix
  (`applicationIdSuffix`, and every static resource naming the package follows the same value);
  iOS `PRODUCT_BUNDLE_IDENTIFIER` equals the derived bundle id. The Android `namespace`/Kotlin
  package and iOS module names stay code namespaces and `MUST NOT` be renamed to follow the OEM.
  A platform build config `MUST NOT` spell the id as a literal; a local build without a generated
  record derives it from the catalog's default binding through the same rule. The artifact gate
  verifies `record.nativeAppId` equals the value derived from the selected domain, and the
  release lane reads the platform manifest (`AndroidManifest.xml` `package`, `Info.plist`
  `CFBundleIdentifier`) back before upload.
- **Standard package entrypoint.** `node <sdkwork-specs>/tools/package-flutter-oem.mjs --root
  <repo> --app-root <flutterRoot> --oem-domain <domain> --surface <surfaceId> --profile
  <profileId> --target apk|appbundle|ipa [-- <extra flutter flags>]` is the standard domain-selected
  package lane: it prepares and validates the build context, runs `flutter build <target>
  --dart-define-from-file=env/sdkwork.<profileId>.json`, copies the artifact into
  `dist/oem/<domain>/<profileId>/<surfaceId>/`, verifies it with `check-flutter-oem-artifact.mjs`,
  writes the `.oem.json` identity sidecar, and removes the generated source assets. An
  app-specific wrapper `MAY` add signing, flavors, build numbers, runtime injection, or companion
  assets around this sequence, but `MUST` preserve the same prepare → carrier build → isolated
  copy → artifact readback order and `MUST` fail closed on any mismatch.
- **Packaging isolation and readback (Normative).** A Flutter package lane `MUST` copy each
  produced APK/AAB/IPA into an output isolated by normalized OEM domain, profile id, and surface id
  (for example `dist/<domain>/<profileId>/<surfaceId>/`) and name the published artifact with the
  domain or brand-derived artifact prefix. The lane `MUST` reopen the packaged artifact and run
  `node <sdkwork-specs>/tools/check-flutter-oem-artifact.mjs --root <repo> --artifact <file>
  --oem-domain <domain> --surface <surfaceId> --profile <profileId>` before it is releasable. The
  gate extracts the record and carrier from the APK/AAB/IPA (or an unpacked directory), verifies
  the record identity against the selected binding and surface declaration, and compares the
  bundled carrier byte-for-byte with the domain-named surface config. A missing record, missing
  carrier, foreign binding digest, foreign domain, mismatched profile/runtime target, or tampered
  carrier fails the package before publication.
- The post-package artifact metadata (`install-manifest.json`, release sidecar, checksum manifest,
  or equivalent release evidence) `MUST` record at least `oem.key`, `oem.domain`,
  `oem.bindingSha256`, `surfaceId`, `runtimeTarget`, `profileId`, `surfaceConfigFile`, and
  `surfaceConfigSha256`, plus the packaged carrier digest. Published APK/AAB/IPA names and checksum
  sidecars follow the selected brand's artifact naming (`OEM_BRANDING_SPEC.md` §4) and must not
  collide with another OEM kept in the same output tree.
- **Mobile deployment / distribution (Normative).** A Flutter distribution lane that uploads to a
  store track, private distribution service, or release asset endpoint `MUST` resolve the same
  explicit `--oem-domain` as the package that produced the artifact and verify the artifact through
  `check-flutter-oem-artifact.mjs` before upload, staging, or mutation. It `MUST` print the verified
  domain-named OEM config path and artifact identity, `MUST NOT` upload an artifact from another
  OEM or with a missing/stale build record, and `MUST NOT` rewrite the token, API origin, or brand
  after package verification. Store listings, application labels/icons, package/bundle ids, and
  signing reference names follow `OEM_BRANDING_SPEC.md` and the host config; deployment evidence
  records the resolved OEM key/domain/digest, surface, runtime target, profile id, artifact digest,
  and distribution target result. A missing OEM domain for an OEM-hosting Flutter root fails before
  any upload or remote mutation and names the generated OEM config path to verify.
- Read the selected OEM's own domains, origins, anchors, tenant, and brand from the binding and the
  domain-named surface config. Do not keep a second OEM copy in Dart constants, Gradle/Xcode
  project files, host config templates, workflow `env`, or build script defaults; a brand change
  re-runs the standard materializers instead of editing a Flutter lane.

Verification:

```bash
node <sdkwork-specs>/tools/oem-build-context.mjs --root . --oem-domain <domain> --check
node <sdkwork-specs>/tools/release-access-token-hook.mjs --root . --app-root app \
  --profile <profileId> --oem-domain <domain>
node <sdkwork-specs>/tools/prepare-flutter-oem-build.mjs --root . --app-root app \
  --oem-domain <domain> --surface <surfaceId> --profile <profileId>
node <sdkwork-specs>/tools/package-flutter-oem.mjs --root . --app-root app \
  --oem-domain <domain> --surface <surfaceId> --profile <profileId> --target apk
node <sdkwork-specs>/tools/check-flutter-oem-artifact.mjs --root . \
  --artifact <apk|aab|ipa|dir> --oem-domain <domain> --surface <surfaceId> --profile <profileId>
```

## 10. Standard Commands

Flutter mobile roots should provide equivalents for:

```text
flutter pub get
flutter analyze
flutter test
flutter build apk
flutter build appbundle
flutter build ipa
flutter run --dart-define-from-file=env/sdkwork.standalone.development.json
flutter build appbundle --dart-define-from-file=env/sdkwork.cloud.production.json
flutter build ipa --dart-define-from-file=env/sdkwork.cloud.production.json

# OEM-hosting roots (domain only; never a binding-key alias or catalog default):
node ../sdkwork-specs/tools/oem-build-context.mjs --root .. --oem-domain <domain>
tooling/build-flutter --oem-domain <domain> --profile cloud.production --surface <surfaceId>
node ../sdkwork-specs/tools/package-flutter-oem.mjs --root .. --app-root app \
  --oem-domain <domain> --surface <surfaceId> --profile cloud.production --target apk
node ../sdkwork-specs/tools/check-flutter-oem-artifact.mjs --root .. \
  --artifact <artifact> --oem-domain <domain> --surface <surfaceId> --profile cloud.production
```

Application roots should expose stable aliases when the package manager or repository tooling orchestrates Flutter:

```text
pnpm install
pnpm dev
pnpm dev:standalone
pnpm dev:cloud
pnpm dev:flutter-ios:standalone
pnpm dev:flutter-ios:cloud
pnpm dev:flutter-android:standalone
pnpm dev:flutter-android:cloud
pnpm check:flutter
pnpm test:flutter
pnpm build:flutter-android
pnpm build:flutter-android:prod
pnpm build:flutter-ios
pnpm build:flutter-ios:prod
pnpm test
pnpm test:config
```

Rules:

- Build commands must run config and manifest preflight before production packaging.
- Standalone variants consume the application-owned standalone gateway at its
  declared local/private endpoint. Cloud variants consume deployed application
  and platform API surface URLs, start no local gateway or data service, and
  do not identify the remote gateway implementation.
- One signed Flutter package should declare runtime-configurable dual-profile
  support when endpoint selection occurs safely at bootstrap; endpoint changes
  alone do not justify duplicate IPA/AAB artifacts.
- iOS build commands require macOS and Apple tooling. Android build commands require Android SDK/JDK/Gradle tooling.
- Package-level commands should allow focused `flutter test` and `flutter analyze` for changed packages.

## 11. Verification

Required verification for Flutter mobile architecture changes:

| Verification | Evidence |
| --- | --- |
| Root layout | Static check proves the root path uses `apps/sdkwork-<application-code>-flutter-mobile/` and `.sdkwork/`, `config/app`, `config/host`, `lib/bootstrap`, `packages/`, `sdks/`, `scripts/`, and tests exist. |
| Package naming | Static check proves Dart packages use `sdkwork_<application_code>_flutter_mobile_*` and lower snake case. |
| Package boundary | Static scan proves root `lib/` is thin and features live in packages. |
| SDK boundary | Static scan proves generated Dart SDK clients are injected and no raw `http`, manual auth headers, TypeScript wrapper imports, or generated SDK edits were introduced. |
| IAM clearing | Tests prove token manager, context store, secure storage, sensitive state, and realtime/session bridges clear on logout and refresh failure. |
| Platform boundary | Static scan proves widgets/services do not call platform plugins or method channels directly. |
| Route alignment | Tests or static checks prove Flutter route ids align with cross-client route identity. |
| UI states | Widget tests cover loading, success, empty, validation-error, permission-denied, offline/unavailable, and unknown-error states for representative screens. |
| Release preflight | Checks validate iOS/Android package metadata, icons, screenshots, signing references, checksums/SBOM/provenance, and secret absence. |
| HTTPS trust | `check-flutter-tls-trust.mjs` proves the vendored trust layer matches the template, is installed from `main()` before the binding, and that no application code overrides certificate validation. |
| OEM build and artifact readback | `oem-build-context.mjs --check` and `release-access-token-hook.mjs` pass for the selected domain; `check-flutter-oem-artifact.mjs` reopens the APK/AAB/IPA/directory and proves the embedded `assets/sdkwork/oem-build-record.json` and `assets/sdkwork/oem-runtime-env.json` match the selected binding, surface, profile, and domain-named surface config; output paths are domain-isolated and deployment verifies before upload. |
| Page-load performance | Evidence proves route-level lazy construction/deferred components for heavy features, no unopened feature assets in the startup graph, release AOT/tree-shake/symbol handling, lazy lists and sized image decoding, and first-frame/transition/jank measurements on the declared device baseline (`APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §9, §11). |

Acceptance checklist:

- [ ] Flutter root uses `apps/sdkwork-<application-code>-flutter-mobile/` and follows `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`.
- [ ] Root `lib/` remains thin.
- [ ] Packages are split by core, commons, shell, capability, optional console/admin, and host roles.
- [ ] Generated Dart SDKs and appbase Flutter IAM runtime/wrapper are injected from bootstrap/core.
- [ ] Platform behavior uses typed adapters.
- [ ] Route ids align with other client architectures where workflows match.
- [ ] Config, manifest, and release metadata are separated and secret-free.
- [ ] An OEM-hosting root selects its binding only by explicit OEM domain, validates the domain-named surface config before compile, embeds and verifies the Flutter OEM build record/carrier, isolates package outputs per OEM domain/surface, and verifies before distribution.
- [ ] Root installs the vendored HTTPS trust layer from `main()`; release builds stay strict and
      the self-signed development path is host-scoped and logged.
- [ ] First-screen startup graph excludes unopened feature assets; heavy features use deferred components/lazy routes; first-frame/transition/jank evidence is recorded on the device baseline.
- [ ] Flutter analyze/test/build or package equivalents pass for touched packages.

## Demo Modules

Application roots of the Flutter mobile architecture support independent feature demo packages under `APP_DEMO_SPEC.md`.

- Demo package placement: `packages/sdkwork_<application_code>_flutter_mobile_demo` (`sdkwork_<application_code>_flutter_mobile_demo`).
- Each demo feature declares one `demo.manifest.json` entry with a unique `app.demo.<app-suffix>.<feature>` route id, source entry, SDK operation list, runnable steps, and verification command.
- Demo screens/routes are lazy-loaded, excluded from production defaults, and consume the application's injected SDK/port composition boundary only.
- Feature demos can be inspected or validated individually with `node ../sdkwork-specs/tools/check-app-demo-standard.mjs --root <repo-root> --feature <feature-id>`.

