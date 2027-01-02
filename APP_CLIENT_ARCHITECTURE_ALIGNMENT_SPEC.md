# App Client Architecture Alignment Standard

- Version: 1.4
- Scope: cross-client application architecture alignment for SDKWork PC, pad/tablet, H5/mobile React, Flutter, mini program, uni-app, uni-app x (`vapor`/`vdom`), Unity, static web (pure HTML), native Android, native iOS, native HarmonyOS, backend/admin UI, and future client roots
- Related: `COMPOSABLE_ARCHITECTURE_SPEC.md`, `APPLICATION_SPEC.md`, `APP_COMPOSITION_SPEC.md`, `NAMING_SPEC.md`, `APP_MANIFEST_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md`, `APP_PC_ARCHITECTURE_SPEC.md`, `APP_PAD_ARCHITECTURE_SPEC.md`, `APP_H5_ARCHITECTURE_SPEC.md`, `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md`, `MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md`, `ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md`, `IOS_APP_MOBILE_ARCHITECTURE_SPEC.md`, `HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md`, `UNIAPP_APP_ARCHITECTURE_SPEC.md`, `UNIAPP_X_APP_ARCHITECTURE_SPEC.md`, `UNITY_APP_ARCHITECTURE_SPEC.md`, `APP_STATIC_WEB_ARCHITECTURE_SPEC.md`, `MODULE_SPEC.md`, `COMPONENT_SPEC.md`, `FRONTEND_SPEC.md`, `UI_ARCHITECTURE_SPEC.md`, `ICON_SPEC.md`, `APP_PC_REACT_UI_SPEC.md`, `APP_MOBILE_REACT_UI_SPEC.md`, `APP_FLUTTER_UI_SPEC.md`, `APP_MINI_PROGRAM_UI_SPEC.md`, `APP_ANDROID_NATIVE_UI_SPEC.md`, `APP_IOS_NATIVE_UI_SPEC.md`, `APP_HARMONY_NATIVE_UI_SPEC.md`, `BACKEND_UI_SPEC.md`, `CONFIG_SPEC.md`, `ENVIRONMENT_SPEC.md`, `I18N_SPEC.md`, `SECURITY_SPEC.md`, `PERFORMANCE_SPEC.md`, `APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `TEST_SPEC.md`
- Changelog v1.3: add section 7.1, the mobile bottom-navigation destination budget — a bottom tab bar renders at most five destinations including the account destination, a sixth destination or a "more" overflow tab is forbidden, and the tab set is one cross-client contract.

This standard defines the common client architecture contract that keeps SDKWork application roots readable, composable, and aligned across PC, pad/tablet, H5/Capacitor, Flutter, mini program, uni-app, uni-app x, native Android, native iOS, native HarmonyOS, and future client surfaces. Cross-stack layer roles, component ports, and package composition closure follow `COMPOSABLE_ARCHITECTURE_SPEC.md`.

Architecture-specific standards own technology details. This file owns the shared structure: package taxonomy, dependency direction, route identity, component boundaries, SDK/IAM/runtime composition, and verification rules. Client applications should feel like different implementations of one system, not unrelated projects with different vocabulary.

## 1. Core Model

All SDKWork client application roots are composition roots.

```text
client application root
  -> thin app entry and bootstrap
  -> aligned package families under packages/
  -> generated SDK clients and appbase IAM runtime from bootstrap/core
  -> route contributions from capability packages
  -> UI/service/state/i18n/host boundaries inside capability packages
  -> platform host adapters for native or platform-only capabilities
```

Rules:

- Client roots `MUST` keep app entry code thin: bootstrap, providers, route assembly, shell registration, AuthGate wiring, environment selection, SDK client construction, IAM runtime wiring, and host adapter registration.
- Business screens, pages, widgets, services, route contributions, i18n, state, and workflow-specific components `MUST` live in capability packages.
- Every client architecture `MUST` use a package family that separates `core`, `commons`, `shell`, capability packages, optional `console`, optional `admin`, and `host`.
- Cross-architecture reuse `MUST` happen through generated SDKs, contracts, service ports, route metadata, i18n keys, design tokens, host adapter contracts, and test fixtures.
- Client packages from different UI technologies `MUST NOT` import each other's UI implementations, routes, host implementations, platform generated code, or private `src/` internals.
- App-api/backend-api/open-api SDK construction and credential wiring belong in bootstrap/core. Feature packages receive SDK clients, service ports, providers, or adapters by injection.
- Appbase IAM login/session behavior and the global TokenManager follow `APP_SDK_INTEGRATION_SPEC.md` and `IAM_LOGIN_INTEGRATION_SPEC.md`.

## 2. Aligned Root Families

SDKWork client roots use stable architecture identifiers.

| Client architecture | Application root | Package segment | Root standard |
| --- | --- | --- | --- |
| Cross-architecture shared packages | `apps/sdkwork-<application-code>-common` | `common` | `APPLICATION_SPEC.md`, `MODULE_SPEC.md` |
| PC browser/desktop/large-screen tablet | `apps/sdkwork-<application-code>-pc` | `pc` | `APP_PC_ARCHITECTURE_SPEC.md` |
| Pad/tablet-first app | `apps/sdkwork-<application-code>-pad` | `pad` | `APP_PAD_ARCHITECTURE_SPEC.md` |
| H5 mobile plus Capacitor iOS/Android | `apps/sdkwork-<application-code>-h5` | `h5` | `APP_H5_ARCHITECTURE_SPEC.md` |
| Flutter mobile app | `apps/sdkwork-<application-code>-flutter-mobile` | `flutter-mobile` root segment; `flutter_mobile` Dart package segment | `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` |
| Mini program | `apps/sdkwork-<application-code>-mini-program` | `mp` unless a platform-specific profile is approved | `MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md` |
| Native Android mobile app | `apps/sdkwork-<application-code>-android-mobile` | `android-mobile` | `ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md` |
| Native iOS mobile app | `apps/sdkwork-<application-code>-ios-mobile` | `ios-mobile` | `IOS_APP_MOBILE_ARCHITECTURE_SPEC.md` |
| Native HarmonyOS mobile app | `apps/sdkwork-<application-code>-harmony-mobile` | `harmony-mobile` | `HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md` |
| uni-app cross-platform app (H5/`MP_*`/App) | `apps/sdkwork-<application-code>-uniapp` | `uniapp` | `UNIAPP_APP_ARCHITECTURE_SPEC.md` |
| uni-app x cross-platform app (App/Web/`MP_*`, `vapor` or `vdom`) | `apps/sdkwork-<application-code>-uniappx` | `uniappx` | `UNIAPP_X_APP_ARCHITECTURE_SPEC.md` |
| Unity game/3D app | `apps/sdkwork-<application-code>-unity` | `unity` UPM id segment (`com.sdkwork.<application-code>-unity-*`) | `UNITY_APP_ARCHITECTURE_SPEC.md` |
| Static web (pure HTML) app | `apps/sdkwork-<application-code>-static-web` | `static-web` | `APP_STATIC_WEB_ARCHITECTURE_SPEC.md` |

Rules:

- The `-common` application root is a shared package-family root, not a runnable client surface. It owns contracts, service ports, runtime, bootstrap, SDK adapter boundaries, and domain RPC proto packages with no UI runtime dependency.
- `apps/` is the application-root collection under a larger repository or workspace. Each child directory is the root of one runnable application surface for a selected language and architecture, such as PC React/Tauri, pad React/Tauri, H5 React/Capacitor, Flutter, mini program, uni-app, uni-app x, native Android, native iOS, or native HarmonyOS, or one shared `-common` package-family root. Do not treat `apps/` itself as the source root for one language or collapse multiple architecture roots into one child directory.
- New application roots `MUST` use the root naming in this table unless `GOVERNANCE_SPEC.md` records an exception.
- The package segment `MUST` appear in every app-root package name owned by that architecture.
- Architecture standards may define language-specific package naming, such as lower snake case for Dart packages.
- A product may support multiple client roots, but each client root must keep its own bootstrap, shell, package family, host adapters, config templates, and verification.

### 2.1 Browser PC And H5 Pair (Adaptive Web)

Public browser UI `MUST` ship both roots. Selection is same-origin by device
class (`SDKWORK_DEPLOY_SPEC.md` §8, `APP_RUNTIME_TOPOLOGY_SPEC.md` §8.2).

| Surface | Source root | Build outDir | Installed root |
| --- | --- | --- | --- |
| PC | `apps/sdkwork-<code>-pc` | `dist/<profile>/<envAlias>/` | `<share>/web/pc/` |
| H5 | `apps/sdkwork-<code>-h5` | `dist/<profile>/<envAlias>/` | `<share>/web/h5/` |
| Static fallback | `deployments/webserver/static/` (optional) | — | `<share>/web/static/` |

`<envAlias>`: `development`→`dev`, `test`→`test`, `staging`→`staging`,
`production`→`prod`. `<profile>`: `standalone` (default) or `cloud` — for
example `dist/standalone/prod/`, `dist/cloud/dev/`. Bare `dist/` and
environment-only `dist/<envAlias>/` layouts are forbidden. Packaging copies
one selected `dist/<profile>/<envAlias>/` into `<share>/web/{pc|h5}/` (no
dist or profile segment left). The profile subtrees keep standalone
(same-origin) and cloud (unified `api-*` edge) builds for the same
environment coexisting.
`<share>` OS paths: `RUNTIME_DIRECTORY_SPEC.md` §4.1.1.
Helper / check: `tools/browser-dist-layout.mjs`, `tools/check-browser-dist-layout.mjs`.

PC desktop application roots (`apps/sdkwork-<code>-desktop/`) `MUST` follow
the same `dist/<profile>/<envAlias>/` build-output layout: desktop apps
distinguish `standalone` and `cloud` deployment profiles exactly like browser
surfaces, and the profile subtrees keep both builds for the same environment
coexisting. Electron/Vite renderer output and Tauri web assets build directly
into the selected subtree; Qt/Flutter framework default build directories
(`build/` etc.) are superseded by the spec path before packaging. A bare
`dist/` is never a valid desktop publish target. Device-class surfaces
(mini program, Android/iOS/Harmony mobile, pad) are exempt: their packaging
consumes platform stores/installers and keeps framework-default output
directories.

| Client | Prefer | If missing |
| --- | --- | --- |
| Mobile | H5 | PC → static |
| Desktop | PC | H5 → static |
| Tablet | PC (or H5 when tablet override) | other → static |
| Neither SPA | — | static only |

Detection: overrides → `Sec-CH-UA-Mobile: ?1` → iPad/tablet (before mobile UA) → mobile UA → desktop.
`expose.mode: api` (webserver product): `sdkwork-webserver` reverse-proxies only;
process `[app_roots]` owns roots (`SDKWORK_WEBSERVER_SPEC.md` §13.6).
`expose.mode: web` / `web+api`: `sdkwork-webserver` Adaptive Web `@pc`/`@h5`
(`NGINX_SPEC.md` §7; dialect only — live edge is not stock nginx).

### 2.2 Same-Origin Terminal Binding

1. One public origin; no separate PC/H5 browser ports.
2. H5 requests use the H5 root; PC requests use the PC root (collapse only when the preferred SPA is absent).
3. Active environment's runtime config points at that env's artifacts
   (`dist/<profile>/<envAlias>/` in checkout; `<share>/web/{pc,h5}/` when
   installed). The active deployment profile selects the profile subtree;
   `standalone` is the default.

Native / mini-program roots are additive and do not replace the PC/H5 pair. A pad root is a native tablet packaging root and is not a third browser surface; browser access from tablets continues to resolve through the PC/H5 Adaptive Web pair.

### 2.2.1 Cross-Client Page-Load Performance Baseline

Every client root is subject to the same page-load architecture rules (`APP_PERFORMANCE_ARCHITECTURE_SPEC.md`) regardless of technology:

- First screen `MUST NOT` load assets/code for unopened features; routes/pages are split boundaries; heavy libraries and admin bundles are on-demand.
- Browser entries follow the page-class byte budgets in `PERFORMANCE_SPEC.md` §4.1 (`web-desktop`, `web-mobile`, `transactional`, `static-web`, `admin-dense`) measured from the built HTML initial graph.
- Non-browser roots follow the native/mini-program/desktop/Unity first-screen, package-size, lazy-loading, and startup budgets in `APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §2, §9 (for example mini-program root package <= 1.5 MiB target with subpackages; Flutter deferred components; Android/iOS/Harmony lazy modules + release shrinking; Unity Addressables/minimal boot scene).
- Web-producing roots `MUST` ship and run a bundle-budget gate and pass the shared static performance gate (`check-app-performance-standard.mjs`, `audit-web-app-bundle-budget.mjs`, or stricter equivalent); all roots record first-screen/startup evidence in `specs/performance.spec.json` or equivalent.
- Production delivery keeps the security baseline (`SECURITY_SPEC.md` §4, `APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §10): CSP/HSTS/security headers, SRI for declared third-party resources, no public source maps, no secrets in artifacts.

### 2.3 Industry Pattern Coverage Registry

The client roots in section 2 are the closed set of SDKWork-owned client architectures. This registry maps industry architecture patterns onto that set so teams neither invent ad-hoc roots nor fork standards for deferred patterns.

| Industry pattern | Representative stacks | SDKWork stance | Adoption path |
| --- | --- | --- | --- |
| Browser SPA PC + phone pair | React/Vite | covered: PC root + H5 root (§2.1 Adaptive Web) | — |
| Pure static web / content sites | HTML/CSS/vanilla ES modules, SSG output | covered: static web root | — |
| Hybrid native mobile shell | Capacitor | covered: H5 root Capacitor host adapters | — |
| Desktop native shell | Tauri (default), Electron | covered: PC root plus `DESKTOP_APP_ARCHITECTURE_SPEC.md` host profiles | — |
| Cross-platform Dart | Flutter | covered: Flutter mobile root | — |
| Cross-platform Vue | uni-app | covered: uni-app root | — |
| Cross-platform Vue with native App rendering | uni-app x (`vapor`/`vdom`) | covered: uni-app x root; `vapor` and `vdom` are modes of one root, not separate roots | choose the root; declare the mode |
| Mini programs and mini games | WeChat/Alipay/DingTalk/Lark, `MP_*_GAME` | covered: mini program root platform rules, plus Unity root mini-game delivery | — |
| Native phone | Kotlin/Swift/ArkTS | covered: Android/iOS/Harmony mobile roots | — |
| Game engine 3D/2D client | Unity | covered: Unity root | — |
| Tablet | iPadOS/Android tablet | covered: pad root for tablet-first products; PC-root `tablet-ipados`/`tablet-android` targets for tablet packages of a PC product | — |
| PWA installability | Web app manifests, service workers | alias: delivery attribute of PC/H5 roots, not a separate root | declare through webserver/manifest configuration; no new root |
| Reactive-native cross-platform | React Native (Expo) | deferred | ADR + governance review, new root standard, `clientArchitectures` registration |
| Kotlin/C# cross-platform | Kotlin Multiplatform, Compose Multiplatform, .NET MAUI | deferred | same adoption path as React Native |
| Alternate mobile web stack | Ionic/Angular/Vue on Capacitor | deferred | H5-root extension ADR; must keep the `h5` root family and host adapter boundary |
| Tauri mobile / Qt | Tauri 2 iOS/Android, Qt | deferred | desktop host profile extension ADR |
| SSR/RSC meta-framework app | Next.js, Nuxt, SvelteKit | deferred | requires server-owned delivery topology ADR; content-only output may ship through the static web root |
| Micro-frontend runtime splitting | Module federation, qiankun | deferred | SDKWork composition prefers `-common` package composition; runtime splitting requires an ADR proving package composition is insufficient |
| Islands / Web Components | Astro islands, framework-less custom elements | deferred | static-web root extension ADR |
| Server-driven UI | JSON/schema-driven native rendering | deferred | ADR plus SDK/API surface standard extension |
| Other game engines | Unreal, Godot, Cocos | deferred | Unity-root analog ADR; Cocos mini-game output still follows mini program platform packaging rules |
| XR / spatial computing | visionOS, Android XR, Quest, WebXR, Unity XR | deferred | Unity-root target extension or new root ADR |
| TV / set-top | tvOS, Android TV, Fire OS, HarmonyOS TV | deferred | per-target standard analog of the pad root |
| Wearables | watchOS, Wear OS, HarmonyOS wearable | deferred | companion-root ADR tied to the owning phone root |
| Automotive | CarPlay, Android Auto/Automotive OS | deferred | companion or standalone root ADR |
| Quick apps | `QUICKAPP*` platforms | deferred | platform values exist in `APP_MANIFEST_SPEC.md` §5; a root standard is required before delivery |

Rules:

- A deferred pattern `MUST NOT` be implemented as an unregistered application root or an ad-hoc `clientArchitectures` value (`APP_MANIFEST_SPEC.md` section 6).
- Adopting a deferred pattern requires an ADR (`ARCHITECTURE_DECISION_SPEC.md`), a new root standard through `GOVERNANCE_SPEC.md`, `TEST_SPEC.md` validation rows, and registration in section 2 and `UI_ARCHITECTURE_SPEC.md`.
- When a deferred pattern matches an existing root's delivery channel (for example mini-game output), the existing platform packaging rules apply even before a dedicated root standard exists.

## 3. Standard Client Root Shape

Every client root should align to this logical structure. Architecture standards may rename entry files to match the language, but responsibilities must remain equivalent.

```text
apps/sdkwork-<application-code>-<client-arch>/
  AGENTS.md
  agent.app.config.json
  assets/
    README.md
    resources/
    media/
    capture/
  .sdkwork/
    README.md
    plugins/
      README.md
  skills/                    # per AGENT_SKILLS_SPEC.md
    README.md
  config/
    browser/ or app/
    tablet/
    host/
    server/
    container/
  docs/
  public/
  scripts/
  sdks/
  specs/
    component.spec.json
    component.spec.json
  src/ or lib/
    main.*
    App.* or app.*
    AuthGate.* or auth_gate.*
    bootstrap/
      environment.*
      runtime.*
      sdkClients.* or sdk_clients.*
      iamRuntime.* or iam_runtime.*
      hostAdapters.* or host_adapters.*
      routes.*
    providers/
    shell/
    routes/
  packages/
    sdkwork-<application-code>-<arch>-core/
    sdkwork-<application-code>-<arch>-commons/
    sdkwork-<application-code>-<arch>-shell/
    sdkwork-<application-code>-<arch>-<capability>/
    sdkwork-<application-code>-<arch>-console-core/
    sdkwork-<application-code>-<arch>-console-shell/
    sdkwork-<application-code>-<arch>-console-<capability>/
    sdkwork-<application-code>-<arch>-admin-core/
    sdkwork-<application-code>-<arch>-admin-shell/
    sdkwork-<application-code>-<arch>-admin-<capability>/
    sdkwork-<application-code>-<arch>-host/
  tests/ or test/
```

Rules:

- `config/browser/` owns browser-visible public runtime config. H5 application roots use this because H5 is a browser runtime.
- `assets/` owns the application asset root defined by `APP_ASSETS_SPEC.md`: type resources, catalog and store media, and the creation-time capture configuration. Client roots `MUST NOT` bury catalog screenshots or covers inside a package's `src/`, `public/`, or build output.
- `config/app/` is allowed for non-browser app runtime public templates where the architecture standard defines it, such as Flutter, native Android, native iOS, and native HarmonyOS.
- `config/tablet/` owns installed tablet runtime defaults for a pad root, such as secure storage provider, cache policy, and target metadata references. It is not a server/container config store.
- `config/host/` owns native, platform, or container-host packaging metadata and permission references. It is not a business runtime config store.
- `src/bootstrap/` or `lib/bootstrap/` is the application bootstrap entry. It assembles providers, routes, and shell wiring only.
- Runtime composition metadata is declared through app/core `component.spec.json` contracts and core composition entrypoints required by `APP_COMPOSITION_SPEC.md`.
- Architecture `-core`, `-console-core`, and `-admin-core` packages are the library dependency composition entry. Feature packages import SDK clients, reusable modules, and host contracts through those core public exports only.
- `packages/` owns reusable runtime, shell, surface, capability, and host packages.
- Flutter roots use the same logical package roles, but their physical Dart package names use lower snake case such as `sdkwork_<application_code>_flutter_mobile_core`.
- Native Android, iOS, and HarmonyOS roots use the same logical package roles with kebab-case SDKWork package directories. Language/toolchain module identifiers may use Kotlin dotted namespaces, Swift PascalCase modules, or ArkTS/ohpm aliases only when they preserve the SDKWork package identity.
- `tests/` or `test/` owns application-level architecture, config, route, package-boundary, and release verification.

## 4. Package Taxonomy

All client roots use the same package roles.

| Package role | Owns | Must not own |
| --- | --- | --- |
| `core` | runtime config types, dependency composition entry, SDK client factories, TokenManager binding, appbase IAM runtime, session/context stores, route registry, service registry, host adapter contracts | screens, pages, widgets, business workflows, concrete feature state |
| `commons` | domain-neutral UI primitives, design-system adapters, layout helpers, formatters, empty/error/retry primitives, i18n helpers | domain screens, domain services, SDK construction |
| `shell` | app surface shell, navigation container, AuthGate integration, route contribution assembly, app layout, tab/stack/sidebar ownership | business SDK orchestration, reusable business workflows |
| `<capability>` | one domain capability: screens/pages/widgets/components, hooks/controllers, services, state, i18n, routes/navigation metadata, local view models | concrete SDK construction, unrelated capability behavior, backend/admin-only workflows |
| `console-core` | user-facing console runtime helpers, console SDK providers, permission hints, console context | app shell, internal admin SDK resources |
| `console-shell` | user-facing console navigation and route composition | internal admin navigation, backend-only operation center behavior |
| `console-<capability>` | tenant/customer/app-owner management workflows through app-api or approved console-facing app SDK surfaces | company-internal admin behavior |
| `admin-core` | internal operator runtime helpers, backend SDK providers, audit/permission helpers | user login UI, app-api session creation |
| `admin-shell` | internal operator navigation and route composition | app or console navigation |
| `admin-<capability>` | internal staff/operator workflows through backend-api | app user workflows, app SDK login/session creation |
| `host` | typed platform/native adapters and platform config integration | remote business authorization, SDK transport, generated SDK edits |

Rules:

- Capability packages `MUST` have one primary domain and one capability.
- Small features may keep UI, services, state, routes, and i18n in one package, but the internal folders and public exports must keep the boundaries visible.
- Capability package i18n resources `MUST` follow `I18N_SPEC.md` section 6.1: split by locale, domain, capability, and route/screen/state fragment using the selected language/framework layout; package or app-level aggregators are thin exports or generated bundles only.
- Shared business behavior across capabilities should use a new explicit domain/capability package or a service/contract package, not a catch-all `commons` package.
- `core`, `commons`, and `shell` package names are reserved for infrastructure and must not own business pages or business services.
- Console and admin package families are optional. They should be created only when the product has that surface.
- Mobile admin packages require explicit governance approval and `backend-admin` surface classification because they expose internal operator behavior on portable devices.
- Packages without a `console` or `admin` role segment are the default app/user-facing package family for that architecture.
- Console packages are the user-facing management console family. They reuse the default app package shape, service layering, route contribution model, host adapter boundary, i18n structure, and app-api SDK boundary, then insert the `console` role before the concrete capability name.
- Admin packages are the internal operator backend family. They reuse the same package shape and host/runtime boundaries, insert the `admin` role before the concrete capability name, and map to the `backend-admin` API/SDK boundary.
- The `<capability>` token, sometimes written as `xxx` in package templates, `MUST` be a concrete business or technical module such as `order`, `audit`, `workspace`, or `billing`. It `MUST NOT` be a surface placeholder such as `console`, `admin`, `backend`, `manager`, `common`, or `misc`.

## 5. Dependency Direction

Allowed dependency direction:

```text
core, commons
  -> shell, console-core, admin-core
  -> console-shell, admin-shell
  -> capability, console-capability, admin-capability packages
  -> root bootstrap/composition
  -> host package implementations
```

Rules:

- `core` and `commons` `MUST NOT` depend on capability packages.
- Capability packages may depend on `core` public contracts, `commons`, generated SDK ports, appbase wrappers, approved shared contracts, and local host adapter contracts.
- Shell packages compose route contributions and layout. They `MUST NOT` own business services.
- Services call injected SDK clients or SDK ports. UI calls services, hooks, controllers, or view models.
- Host packages implement platform capabilities behind interfaces. They `MUST NOT` call app-api/backend-api for business workflows.
- Cross-package imports `MUST` use package root exports, not private source paths.
- Cyclic dependencies are forbidden.

## 6. Component And Module Contract

Every authored package is a component governed by `COMPONENT_SPEC.md` and a module governed by `MODULE_SPEC.md`.

Recommended public exports for a capability package:

```text
create<Capability>Services
<capability>RouteContributions
<Capability>FeatureProvider or architecture equivalent
<capability>I18nMessages
<Capability>Service
<Capability>Runtime
<Capability>RouteParams
<Capability>ViewModel
```

Rules:

- Package root exports should expose integration contracts and composition helpers, not internal page/widget files.
- UI components/widgets/pages stay private unless the package intentionally exposes a reusable visual primitive.
- Services receive explicit runtime inputs: SDK ports, config, host adapters, feature flags, and shared services.
- View models are package-local unless they are declared as public integration contracts.
- App-specific visual identity may be passed through design tokens or theme adapters. Shared packages must not import application app shells.

## 7. Route Identity And Navigation Alignment

SDKWork client routes are aligned by route identity, not by identical physical paths.

Canonical route id format:

```text
<surface>.<domain>.<capability>.<screen>
```

Examples:

```text
app.iam.login.index
app.commerce.orders.list
app.commerce.orders.detail
console.system.settings.index
admin.audit.events.list
```

Standard route contribution shape:

```ts
export interface SdkworkUiRouteContribution {
  id: string;
  surface: "app" | "console" | "admin";
  domain: string;
  capability: string;
  screen: string;
  path?: string;
  titleKey: string;
  icon?: { outline: string; filled: string };
  auth: "public" | "required";
  permissionHint?: string;
  params?: Array<{ name: string; required: boolean }>;
  presentation?: {
    pc?: "page" | "drawer" | "dialog";
    h5Mobile?: "stack" | "tab" | "modal" | "sheet";
    flutterMobile?: "route" | "tab" | "bottomSheet";
    miniProgram?: "page" | "subpackagePage";
    androidNative?: "route" | "tab" | "dialog" | "bottomSheet";
    iosNative?: "route" | "tab" | "sheet" | "fullScreenCover";
    harmonyNative?: "page" | "tab" | "dialog" | "sheet";
    uniapp?: "page" | "tab" | "subpackagePage";
    uniappx?: "page" | "tab" | "subpackagePage";
    unity?: "scene" | "overlay" | "addressable";
    staticWeb?: "page";
    pad?: "page" | "split" | "inspector" | "sheet" | "popover" | "dialog";
  };
}
```

Rules:

- Route `id`, `surface`, `domain`, `capability`, `screen`, `titleKey`, and `permissionHint` should be consistent across PC, pad, H5, Flutter, mini program, uni-app, uni-app x, Unity, static web, Android, iOS, and Harmony implementations of the same product workflow.
- A route contribution that appears as a tab-bar, sidebar, navigation-rail, drawer, or toggle destination `MUST` declare the paired `icon` variants (`outline` and `filled`) per `ICON_SPEC.md` section 5. A single icon id is not a valid stateful navigation declaration.
- The `pad` presentation hint describes tablet composition intent (`split`, `inspector`, `sheet`, or `popover`) and does not encode a physical breakpoint. The pad shell maps it to the current window class.
- Physical paths may differ by platform. For example, PC may use `/app/orders/:orderId`, H5 may use `/orders/:orderId`, Flutter may use a named route, mini program may use a subpackage page path, Android may use a navigation destination, iOS may use a navigation route, and Harmony may use a page path.
- Route metadata `MUST NOT` declare HTTP API paths, SDK methods, raw URL constants, or transport details.
- Route guards are shell/runtime responsibilities. Capability packages declare auth and permission hints only.
- Deep links should resolve to route ids first, then platform-specific navigation adapters map the route id to a physical path or route object.
- Mini program platform `pages` and `subpackages` should be generated or assembled from route contributions where tooling exists.

### 7.1 Mobile Bottom-Navigation Destination Budget

A bottom tab bar is a fixed-cost surface: every destination it carries removes horizontal room from the others and adds a permanent visual anchor. The budget is therefore normative, and it is identical on every client root that renders a bottom tab bar (H5/Capacitor React, Flutter, mini program, uni-app, uni-app x, native Android, native iOS, native HarmonyOS, and any future mobile root).

Rules:

- A bottom tab bar `MUST` render **at most five destinations**. The account/profile destination counts toward that limit only when the bar itself renders it.
- A sixth destination is forbidden, including a "More", "See all", or overflow tab that only opens a list of further destinations. When a product has more primary surfaces than the budget allows, the extra surface becomes a stack route (or the platform equivalent) reached from a hub screen or from the in-context entry that owns it.
- The account/profile destination is a navigation entry with a declared placement, not an undocumented extra slot. The application parity contract `MUST` declare `navigation.mobileAccountPlacement`:
  - `tab` — the account destination occupies one of the five bar slots and `MUST` also appear in `navigation.mobileBottomTabs`;
  - `header` — the bar renders five workflow destinations and the account entry is exposed as a header/avatar affordance available from every tab root (`navigation.mobileProfileEntry` `MUST NOT` then appear in `mobileBottomTabs`).
  The default when the contract omits the key is `header`, because it keeps the full five-destination budget for workflow surfaces.
- The destination set `MUST` be declared once per application as a cross-client contract — the application's page-parity contract (`specs/client-page-parity.spec.json` `navigation.mobileBottomTabs`, plus `navigation.mobileProfileEntry` and `navigation.mobileAccountPlacement`) — and every client root that renders a bottom tab bar `MUST` render exactly that route-id set, in the declared order, with the same account placement.
- A client root `MUST NOT` append an extra destination that other roots do not declare. A mobile-only account entry is part of the declared contract, not an undocumented sixth slot.
- Every destination in the bar `MUST` declare the paired `outline` and `filled` icon variants per `ICON_SPEC.md` section 5, and `MUST` carry a visible localized label.
- Tab-bar visibility remains a shell/composition concern: only declared tab roots render the bar, and secondary screens never reserve its space (`APP_MOBILE_REACT_UI_SPEC.md` section 5).
- A platform-native tab bar whose API enforces its own maximum (for example a mini program platform that accepts a bounded list) keeps the same declared set; the native maximum is never a reason to add a destination the contract does not declare.
- Demoting a destination from the bar to a stack route `MUST` keep it reachable from a declared hub or owning surface in the same release; removing it entirely is a product regression, not a navigation fix.

## 8. SDK, IAM, And Runtime Composition

Client roots share the SDK composition model from `APP_SDK_INTEGRATION_SPEC.md`.

Rules:

- Runtime/bootstrap constructs concrete SDK clients after typed runtime config is resolved.
- Authenticated app-api SDK clients and explicit `backend-admin` backend-api SDK clients share one global TokenManager or language-equivalent token manager per authenticated session context.
- Protected open-api SDK clients use declared open-api credential providers matching their auth mode and must not be added to app/backend token-manager lists.
- Appbase IAM owns login, registration, current session, refresh, logout, OAuth, QR auth, password reset, runtime metadata, current-user self-service, and token propagation.
- Feature packages must not implement raw HTTP fallbacks for missing SDK methods. Missing methods are fixed in the owning API contract, generator input, and generated SDK family.
- Logout, refresh failure, tenant switch, and account switch must clear token/context stores, sensitive state, realtime/session bridges, and platform secure storage when present.

## 9. Host Adapter Boundary

Host adapters are local or platform capability boundaries. For PC desktop roots with multiple native hosts (Tauri, Electron, and Capacitor), the adapter interfaces and bridge protocol are defined once by the shared contract package `@sdkwork/desktop-host-contract` and detailed in `DESKTOP_APP_ARCHITECTURE_SPEC.md` sections 5.5 and 5.6. Every host implementation lives in its own per-architecture host package and satisfies the same `DesktopHost` interface. A pad root uses the same contract through its single `pad-tauri` host, with the tablet capability categories in `APP_PAD_ARCHITECTURE_SPEC.md` section 5.10.

Standard host adapter categories:

```text
windowOrNavigationHost
deepLinks
secureStorage
camera
qrScanner
pushNotifications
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
multitasking
externalDisplay
windowControls
keyboardShortcuts
stylus
```

Host capability declaration and degradation:

- Every host exposes a `capabilities` set (for example `window`, `deepLinks`, `secureStorage`, `filePicker`, `filesystemSandbox`, `updater`, `localRuntime`). Renderer code routes through the declared set or a shared capability helper (`hasCapability`/`withCapability`); hand-written platform branches on host globals are forbidden.
- Browser-only and platform-native modes must provide fallback adapters for unsupported capabilities. The browser fallback exposes an empty `capabilities` set and returns `unsupported` outcomes.
- When the same workflow exists under more than one host, every implementation must expose the same capability set and method signatures so feature code compiles unchanged against any host.

Rules:

- Host adapters expose typed methods and stable errors such as `unsupported`, `permission-denied`, `unavailable`, `cancelled`, and `invalid-state`.
- Feature packages depend on host adapter interfaces or injected services, not platform globals.
- Feature packages `MUST NOT` reference `window.__TAURI__`, `window.electron`, `Capacitor.*`, `ipcRenderer`, or import `@tauri-apps/api` / `electron` / `@capacitor/core` directly; they consume host adapter contracts only.
- A PC root `MUST` keep one host package per desktop architecture. Two architectures `MUST NOT` share a host package, and `pc-core` `MUST NOT` implement a native host adapter or depend on a native host package.
- A pad root `MUST` keep exactly one `sdkwork-<application-code>-pad-tauri` host package. It `MUST NOT` add an Electron, Capacitor, generic host, or second-architecture package, and `pad-core` `MUST NOT` implement a native host adapter or depend on the host package.
- Tablet-only capabilities such as multitasking, external display, window controls, keyboard shortcuts, and stylus are declared through the host capability set and must degrade to `unsupported` where the platform does not provide them.
- Host adapters may obtain platform facts such as push tokens or selected files, but business registration, upload, and binding workflows must call generated SDKs through services.
- Host adapters must not own login, token refresh, permission evaluation, business authorization, direct database access, or raw business API transport.

## 10. Config Alignment

All client roots separate lifecycle environment, profile alias, build mode,
active deployment profile, runtime target, target platform, client
architecture, and artifact format.

Rules:

- Env file names and formats follow `ENVIRONMENT_SPEC.md` section 5.1. Every
  client root uses canonical profile id
  `<deploymentProfile>.<environment>` and materializes framework-specific files
  from its own or delegated `etc/` authority.
- PC and H5 Vite roots use `.env.<profile-id>`; pad roots use the same Vite `.env.<profile-id>` contract plus `config/tablet/` user runtime templates; Flutter uses
  `env/sdkwork.<profile-id>.json`; native WeChat mini programs use
  `config/mini-program/runtime-env.<profile-id>.json`; uni-app uses the Vite
  `.env.<profile-id>` contract; uni-app x uses the same `.env.<profile-id>`
  contract from its HBuilderX project root; native mobile roots use
  `config/app/runtime-env.<profile-id>.json`; Unity projects project the
  selected profile into `StreamingAssets/RuntimeConfig/`; static web roots
  materialize `config/browser/runtime.config.<profile-id>.json`.
- Every materialized client env repeats matching `environment`,
  `deploymentProfile`, `profileId`, and exact `runtimeTarget`. Build mode,
  native platform, device, signing identity, and store channel remain separate
  axes.
- Browser-visible public runtime config belongs in `config/browser/` or an architecture-approved equivalent and may contain only non-secret values.
- Host/platform config belongs in `config/host/` or the host package's platform config directory. It owns bundle ids, package ids, app ids, schemes, permissions, capabilities, associated domains/app links, signing references, and store profile references.
- Host/platform config `MUST NOT` contain signing private keys, auth tokens, refresh tokens, database credentials, API keys, SDK package ownership, or business route constants.
- Server/container config remains separate from client public runtime config.
- Every client root supports the standard standalone/cloud bootstrap contract.
  Standalone resolves the application-owned standalone gateway; cloud resolves
  the deployed application and platform API surface URLs declared by topology
  and starts no local gateway/API/data process. Client config does not identify
  the remote gateway implementation.
- A signed client artifact may support both profiles through
  `profileBinding = runtime-configurable`. Bootstrap selects one active profile,
  isolates credentials/cache/offline data by profile/environment/origin, and
  requires re-authentication when the security boundary changes.
- H5 browser, Capacitor, Flutter, pad, and native iOS/Android are distinct client
  architectures. Running H5 in a mobile browser does not create a native
  mobile package. Running a tablet-sized browser window does not create a pad
  root; browser tablets use the PC/H5 Adaptive Web pair.
- A pad root `MUST` declare only `tablet-ipados` and/or `tablet-android` runtime
  targets and `clientArchitecture = "tauri"`. It `MUST NOT` declare `browser`,
  `desktop`, `server`, `container`, `capacitor-*`, `flutter-*`, or native-mobile
  runtime targets.
- Release preflight must fail when production client config contains localhost endpoints, development secrets, test databases, writable developer paths, unresolved placeholders, or source-controlled secret files.

## 11. Verification

Required cross-client architecture checks:

| Verification | Evidence |
| --- | --- |
| Root layout | Static check proves the client root has `.sdkwork/`, config, bootstrap, packages, sdks, specs, scripts, and tests according to the architecture standard. |
| Package taxonomy | Static check proves package names use the architecture segment and reserved package roles correctly. |
| Dependency direction | Static scan proves core/commons do not depend on capability packages, capability packages do not deep import each other, capability packages do not import generated SDK packages directly, and host packages do not own business API transport. |
| Dependency composition | Static check proves core and surface `component.spec.json` contracts align with `sdkDependencies`, and core packages expose the required composition import entry per `APP_COMPOSITION_SPEC.md`. |
| Route identity | Tests or static checks prove route ids follow `<surface>.<domain>.<capability>.<screen>` and route metadata avoids API paths. |
| Cross-architecture alignment | When multiple client roots implement the same workflow, route ids, title keys, permission hints, SDK surfaces, and i18n keys align. |
| Mobile tab budget | The application parity contract declares the bottom destination set once, and `node ../sdkwork-specs/tools/check-mobile-navigation-standard.mjs --root .` proves it renders at most five destinations including the account entry, with no "More" overflow destination. |
| SDK boundary | Static scan proves no raw HTTP, manual auth/API key headers, generated SDK edits, or architecture SDK mismatches were introduced. |
| IAM boundary | Tests prove appbase IAM runtime, global token manager, token/context persistence, logout clearing, refresh failure, tenant switch, and account switch behavior. |
| Host boundary | Static scan proves feature packages use host adapter contracts, not platform globals. |
| Tablet adaptation | Pad roots and PC roots with tablet targets prove the `APP_PAD_ARCHITECTURE_SPEC.md` section 5 contract: window classes, orientations, multitasking, input parity, safe areas, accessibility, performance, and `specs/tablet-adaptation.spec.json` evidence. |
| Vue mode | uni-app x roots prove one declared mode (`vapor` or `vdom`) agrees across `manifest.json` `uni-app-x.vapor`, `agent.app.config.json` `runtime.uniappxMode`, and `specs/uniappx-mode.spec.json`, and that mode-specific minimum versions and `.uvue` page ownership hold. |
| Config boundary | Tests prove public/private/secret config separation and target-specific profile validation. |
| Package build | Changed packages pass typecheck/analyze/build and focused tests for the selected architecture. |

Acceptance checklist:

- [ ] Client root selected one architecture standard and followed this alignment standard.
- [ ] Root entry code remains thin.
- [ ] Package names include the correct architecture segment.
- [ ] Packages are split into core, commons, shell, capability, optional console/admin, and host roles.
- [ ] Components and services are integrated through public exports, service ports, SDK clients, route contributions, i18n keys, and design tokens.
- [ ] `node ../sdkwork-specs/tools/check-frontend-composition.mjs --root .` and `node ../sdkwork-specs/tools/check-component-port-bindings.mjs --root .` pass for changed client packages.
- [ ] Route identity is stable across client architectures where the same workflow exists.
- [ ] The bottom tab bar renders at most five destinations including the account entry, and `node ../sdkwork-specs/tools/check-mobile-navigation-standard.mjs --root .` passes.
- [ ] SDK/IAM/runtime/bootstrap boundaries follow `APP_SDK_INTEGRATION_SPEC.md`.
- [ ] Host adapters are typed and local-only.
- [ ] Pad roots use the `pad` segment, one `pad-tauri` host, tablet runtime targets only, and the tablet adaptation contract; PC roots with tablet targets apply the same contract without creating a pad root.
- [ ] uni-app x roots use the `uniappx` segment, `.uvue` pages, one declared `vapor`/`vdom` mode, and one `-uniappx-host` package; `vapor` and `vdom` never become separate roots.
- [ ] Config and release metadata do not leak secrets.
- [ ] Verification evidence is recorded before completion.

## Demo Modules And Feature Demonstrations

Every client root may include an independent demo package/module defined by `APP_DEMO_SPEC.md` and `schemas/sdkwork.app.demo.schema.v1.json`.
Demos are lazy-loaded, production-disabled by default, consume injected SDK/port boundaries, and declare one manifest feature entry per capability so each function can be demonstrated and verified one by one.
Use `tools/check-app-demo-standard.mjs --root <repo-root> [--feature <feature-id>] [--list-features]` to validate manifests and inspect individual features.

