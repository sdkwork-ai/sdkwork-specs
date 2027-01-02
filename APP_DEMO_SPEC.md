# Application Demo Module Standard

- Version: 1.0
- Scope: independent demo package/module support for every SDKWork application architecture and application type
- Related: `APPLICATION_SPEC.md`, `APP_COMPOSITION_SPEC.md`, `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md`, `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `FRONTEND_CODE_SPEC.md`, `TEST_SPEC.md`, `NAMING_SPEC.md`

## 1. Purpose

Every SDKWork application root MAY ship one independent demo package (`<app-package-prefix>-demo`).
The demo package provides a discoverable, feature-by-feature demonstration and test surface for the
capabilities the application exposes. Demos are not a replacement for production feature packages:
they consume the same generated SDKs, services, and host ports through the application composition
boundary, and they are isolated so they can be enabled for development, demo, and QA without
affecting production first-screen bundles, permissions, or data access.

The standard applies to every application architecture and type in the SDKWork client matrix.

## 2. Supported Application Architectures And Package Placement

| Architecture | App manifest `app.appType` values | App root pattern | Demo package location / naming | Demo source entry |
| --- | --- | --- | --- | --- |
| PC React (`pc`) | `APP_REACT` | `apps/sdkwork-<code>-pc/` | `packages/sdkwork-<code>-pc-demo` / `@sdkwork/<code>-pc-demo` | React lazy route module / component |
| Pad React (`pad`) | `APP_REACT` | `apps/sdkwork-<code>-pad/` | `packages/sdkwork-<code>-pad-demo` / `@sdkwork/<code>-pad-demo` | React lazy route module / component |
| H5 mobile React (`h5`) | `APP_REACT` | `apps/sdkwork-<code>-h5/` | `packages/sdkwork-<code>-h5-demo` / `@sdkwork/<code>-h5-demo` | React lazy route module / component |
| Static web (`static-web`) | `APP_HTML`, `APP_VUE` | `apps/sdkwork-<code>-static-web/` | `pages/sdkwork-<code>-static-web-demo` or package `@sdkwork/<code>-static-web-demo` | Static page group / progressive enhancement entry |
| Flutter mobile (`flutter-mobile`) | `APP_FLUTTER` | `apps/sdkwork-<code>-flutter-mobile/` | `packages/sdkwork_<code>_flutter_mobile_demo` (`sdkwork_<code>_flutter_mobile_demo`) | Dart library + demo route/screen |
| Mini program (`mini-program`) | `APP_UNIAPP` (platform `MP_*` / mini-program runtime) | `apps/sdkwork-<code>-mini-program/` | `packages/sdkwork-<code>-mp-demo` / `@sdkwork/<code>-mp-demo` | Package route contribution + projected page |
| Native Android (`android-mobile`) | `APP_REACT`/native platform (Android runtime target) | `apps/sdkwork-<code>-android-mobile/` | `sdkwork-<code>-android-mobile-demo` Gradle module | Kotlin/Compose route destination |
| Native iOS (`ios-mobile`) | `APP_REACT`/native platform (iOS runtime target) | `apps/sdkwork-<code>-ios-mobile/` | `sdkwork-<code>-ios-mobile-demo` Swift Package/target | SwiftUI/UIKit route destination |
| Native HarmonyOS (`harmony-mobile`) | `APP_HARMONY` | `apps/sdkwork-<code>-harmony-mobile/` | `packages/sdkwork-<code>-harmony-mobile-demo` / `@sdkwork/sdkwork-<code>-harmony-mobile-demo` | ArkTS/ArkUI `Index.ets` + page component |
| uni-app (`uniapp`) | `APP_UNIAPP` | `apps/sdkwork-<code>-uniapp/` | `packages/sdkwork-<code>-uniapp-demo` | Vue 3 demo page group |
| uni-app x (`uniappx`) | `APP_UNIAPP` (manifest closed set; `runtime.framework=uni-app-x`) | `apps/sdkwork-<code>-uniappx/` | `packages/sdkwork-<code>-uniappx-demo` | `.uvue` demo page group |
| Unity (`unity`) | `APP_UNITY` | `apps/sdkwork-<code>-unity/` | `Packages/com.sdkwork.<code>-unity-demo` UPM package | Unity demo scene/prefab + editor test |
| Desktop native shell (under PC/pad root) | `APP_REACT` | `apps/sdkwork-<code>-pc/` or `-pad/` | Same demo package family as its host root; host capability demos are additional feature entries | Host adapter demo overlay/dialog |
| Backend/API-only application (`server` / `api`) | `NONE`, `SDK` | repository root / service root | `demos/<service>-demo` or `tools/<service>-demo` package | CLI/HTTP/OpenAPI demo command per capability |
| Presentation/content-pack application (`static-web` / `api`) | `PPT`, `VIDEO`, `POSTER` | content package or repository root | `demos/<application-code>-demo` preview/content package | Static preview page or asset-pipeline command per content feature |

`app.appType` is the closed `APP_MANIFEST_SPEC.md` vocabulary (`NONE`, `SDK`, `PPT`, `APP_HTML`,
`APP_VUE`, `APP_FLUTTER`, `APP_UNIAPP`, `APP_REACT`, `APP_UNITY`, `APP_HARMONY`, `VIDEO`,
`POSTER`). Every app type is supported by a demo placement above: client app types use the
architecture demo package, `SDK` uses a per-capability SDK demo package, `NONE` uses a
server/API demo package, and `PPT`/`VIDEO`/`POSTER` use a preview/content demo package. The
demo manifest records both `architecture` and the app manifest `appType` (`appType`).

Rules:

- A demo package is independent: it owns its manifest, documentation, and source. It MUST NOT be
  inlined into a production feature package or root bootstrap implementation.
- Package names follow `NAMING_SPEC.md` and the architecture package taxonomy; Android/iOS/Unity
  packages use the architecture-native manifest names declared in their architecture specs.
- A demo package MUST NOT create raw HTTP clients, manual credential headers, local SDK forks, or
  duplicate business persistence. It consumes the application's injected SDK clients/services/ports.
- Backend-only services that have no client UI expose feature demos as executable commands or
  OpenAPI/HTTP demo scripts under their owning tool/demos directory with the same manifest schema.

## 3. Required Demo Package Files

Every demo package MUST include:

- Language package manifest (`package.json`, `pubspec.yaml`, `oh-package.json5`, Gradle/Swift/UPM
  manifest as applicable) with the package name and local workspace dependencies.
- `README.md` stating the application, architecture, demo route namespace, feature list, how to
  enable the demo package, and verification command.
- `demo.manifest.json` conforming to section 4.
- `specs/component.spec.json` and `specs/README.md` for package-based TypeScript/React/Node and
  Harmony contract roots where the application family uses component specs.
- Source entry per feature (or a registry module exporting one feature demo descriptor and runner
  per feature) under the architecture's standard source directory.
- At least one automated check (manifest/registry test or architecture test) proving every feature
  has a unique id, route id, entry, SDK operation list, and runnable demo descriptor.

## 4. `demo.manifest.json` Contract

Every manifest is UTF-8 JSON with these required fields:

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.app.demo",
  "applicationKey": "sdkwork-example-pc",
  "architecture": "pc",
  "appType": "APP_REACT",
  "runtimeTarget": "browser",
  "packageName": "@sdkwork/example-pc-demo",
  "packagePath": "apps/sdkwork-example-pc/packages/sdkwork-example-pc-demo",
  "routeNamespace": "app.demo.example-pc",
  "entry": "src/index.tsx",
  "enabledByDefaultIn": ["development", "test", "staging", "demo"],
  "features": [
    {
      "id": "channel-direct",
      "title": "Direct channel",
      "description": "Create a direct channel and publish player state.",
      "routeId": "app.demo.example-pc.channel-direct",
      "capability": "data-transfer",
      "sdkOperations": ["data.channels.create", "data.channels.messages.create"],
      "entry": "src/demoRegistry.tsx",
      "steps": ["Create channel", "Publish payload", "Verify response"],
      "verification": "Automated demo registry test"
    }
  ]
}
```

Field rules:

- `schemaVersion` MUST be `1`; `kind` MUST be `sdkwork.app.demo`.
- `architecture` MUST be one of the architecture values in section 2 (`pc`, `pad`, `h5`,
  `static-web`, `flutter-mobile`, `mini-program`, `android-mobile`, `ios-mobile`,
  `harmony-mobile`, `uniapp`, `uniappx`, `unity`, `desktop`, `server`, `api`).
- `appType` MUST be one of the `APP_MANIFEST_SPEC.md` closed values (`NONE`, `SDK`, `PPT`,
  `APP_HTML`, `APP_VUE`, `APP_FLUTTER`, `APP_UNIAPP`, `APP_REACT`, `APP_UNITY`, `APP_HARMONY`,
  `VIDEO`, `POSTER`). For a client root with an `agent.app.config.json`, it MUST equal
  `app.appType`.
- `applicationKey` MUST equal the owning application manifest's `app.appId` / `applicationKey`
  or the app root directory name when no manifest key is applicable.
- `packagePath` MUST resolve to the package directory relative to the repository root, and
  `packageName` MUST match the package manifest's name.
- `routeNamespace` MUST be `app.demo.<application-suffix>`; every feature `routeId` MUST start
  with `${routeNamespace}.` and be unique across the application.
- `features` MUST be non-empty. Each feature MUST have a unique `id`, non-empty `capability`,
  at least one generated SDK operation or application port identifier in `sdkOperations`, an
  `entry` file that exists under `packagePath`, and non-empty `steps`.
- `production` MUST NOT be listed in `enabledByDefaultIn`; production enablement requires an
  explicit runtime/config switch and the demo package remains lazy-loaded.

## 5. Route, UI, And Behavior Rules

- Demos are accessed per feature through `routeId` or an equivalent architecture-native
  navigator destination; the demo catalog lists every feature with its title and description.
- Each feature demo renders its own isolated surface and provides run/reset actions plus
  visible status, result, and error feedback (including SDK `ProblemDetail` code/traceId where
  available).
- Demos MUST use the application's existing auth/session and SDK composition boundaries. They
  MUST NOT store credentials or tokens in demo state, logs, or screenshots.
- Demos MUST be lazy-loaded per catalog and per feature route, excluded from the initial
  first-screen graph/bundle, and MUST NOT import heavy editors/charts/engines eagerly.
- Demo packages follow the architecture's package dependency direction and import rules; only
  the application bootstrap/composition layer wires demo routes into navigators, and only when
  the demo flag/config enables them.
- User-visible copy follows `I18N_SPEC.md` when the owning application localizes copy; test-only
  or developer-only diagnostics may use plain technical labels when no locale registry exists in
  that architecture slice.

## 6. Application Integration And Release Gating

- Supporting architectures add a demo package under the app root, declare it in app package
  dependencies/composition when the toolchain supports workspace packages, and expose a
  deterministic route entry (for example `/demo` or `#/demo`).
- Development, test, staging, and demo environments may enable the demo package; production is
  disabled by default. A client build MUST fail closed if a production artifact includes a demo
  route with `production` in `enabledByDefaultIn`.
- The demo package MUST NOT change default production navigation or feature availability when
  disabled. Its dependency on application core/SDKs follows the same versioned workspace rules as
  production packages.
- Each feature demo documents its verification method (automated test, manual steps, or both).
- New demo packages are scaffolded with the standard tool for any architecture or app type:

```bash
node ../sdkwork-specs/tools/scaffold-app-demo.mjs \
  --root . \
  --app-root apps/sdkwork-example-pc \
  --architecture pc \
  --app-type APP_REACT \
  --feature move-sync \
  --feature room-chat
```

The scaffold tool creates the architecture-appropriate package manifest, entry file, `README.md`,
and `demo.manifest.json`; pass `--dry-run` to preview the planned files or `--force` to explicitly
replace an existing demo manifest.

## 7. Feature-By-Feature Demonstration And Test Execution

Demo manifests are the executable index for both manual demonstration and automated checks:

- A demo catalog view is rendered from the manifest features in manifest order; each feature has
  a stable `routeId` and can be opened directly for a single-feature demonstration.
- Every feature declares a `verification` command or test reference and non-empty `steps`; QA and
  CI can select a single feature without loading unrelated demo surfaces.
- Feature entries MUST be independent enough to run/reset one feature without depending on prior
  feature state. Shared channel id/peer context may be passed as explicit demo inputs.
- The manifest is validated against
  `schemas/sdkwork.app.demo.schema.v1.json` by the standard checker; additional architecture
  checks validate route registration, lazy loading, package dependency direction, and launch
  smoke behavior.

## 8. Verification

From a repository root that owns client apps:

```bash
# validate every app root and demo manifest
node ../sdkwork-specs/tools/check-app-demo-standard.mjs --root .

# list all features as machine-readable JSON
node ../sdkwork-specs/tools/check-app-demo-standard.mjs --root . --list-features

# validate/select one feature for demonstration and testing
node ../sdkwork-specs/tools/check-app-demo-standard.mjs --root . --feature channel-direct
```

The checker validates manifest presence, package layout, package-name consistency, unique
feature/route ids, required fields, entry existence, production gating, verification commands,
and at least one feature per demo package. It exits non-zero when an application root declares a
demo package that violates this standard.
