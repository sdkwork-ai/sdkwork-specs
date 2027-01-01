# SDKWork App Manifest Standard v3

- Version: 1.2
- Scope: app registration, app manifest, release metadata, install packages, media assets, platform_app projection
- Related: `SOURCE_CONFIG_SPEC.md`, `SDKWORK_WORKSPACE_SPEC.md`, `NAMING_SPEC.md`, `APPLICATION_SPEC.md`, `IAM_APPLICATION_BOOTSTRAP_SPEC.md`, `PERMISSION_STANDARD_SPEC.md`, `PERMISSION_GROUP_SPEC.md`, `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`, `APP_PC_ARCHITECTURE_SPEC.md`, `APP_PAD_ARCHITECTURE_SPEC.md`, `APP_H5_ARCHITECTURE_SPEC.md`, `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md`, `MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md`, `ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md`, `IOS_APP_MOBILE_ARCHITECTURE_SPEC.md`, `HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md`, `CONFIG_SPEC.md`, `DEPENDENCY_MANAGEMENT_SPEC.md`, `DEPLOYMENT_SPEC.md`, `DRIVE_SPEC.md`, `MEDIA_RESOURCE_SPEC.md`, `APP_ASSETS_SPEC.md`, `SECURITY_SPEC.md`, `DOCUMENTATION_SPEC.md`

SDKWork App Manifest Standard v3 defines the canonical app configuration used by new applications under `apps/`. The standard is intentionally strict: new apps do not carry legacy compatibility branches, and every field is designed to map cleanly into `platform_app` while retaining enough metadata for professional multi-platform release operations.

## 1. Source Of Truth

Every registered application owns one manifest:

```text
<app-root>/agent.app.config.json
```

The manifest must use:

```json
{
  "schemaVersion": 3,
  "kind": "agent.app"
}
```

This standard is the current manifest field authority. The canonical repository-level schema and
validator are [schemas/agent.app.config.schema.v3.json](schemas/agent.app.config.schema.v3.json),
`tools/check-app-manifest-standard.mjs`, and
`tools/check-app-manifest-deployment-standard.mjs`. Application framework repositories may add a
media/store projection validator, but they must not replace this deployment/profile gate or invent a
second manifest authority. Each real app directory uses the unsuffixed canonical filename above.

The same `<app-root>` `MUST` contain the source-controlled `.sdkwork/` workspace required by
`SDKWORK_WORKSPACE_SPEC.md`, including `.sdkwork/plugins/`; an app root that ships agent skills also
contains `skills/` and `skills/README.md` per `AGENT_SKILLS_SPEC.md`.
The same `<app-root>` `MUST` contain the governed `assets/` root required by
`APP_ASSETS_SPEC.md`: catalog and store media source bytes, type resources, and the
capture configuration when the application ships a UI or authored content.
When the application is independently deployable, the same root `MUST` contain source-controlled
`etc/` governed by `SOURCE_CONFIG_SPEC.md`.

## 2. Design Principles

- `agent.app.config.json` is the source of truth for registration, package distribution, update checks, and release governance.
- `agent.app.config.json` is an application declaration, not an environment deployment file.
  Concrete environment domains, ports, SDK Base URLs, bind addresses, database/Redis targets,
  feature-flag values, and CORS origins belong to source `etc/`.
- New manifests `MUST NOT` declare concrete environment maps such as
  `environments.*.accessUrl`, `environments.*.deployUrl`, or per-environment Base URL maps under
  `envBindings`. Legacy readers may consume those fields only during an explicit migration and
  must name the canonical `etc/` replacement.
- `.sdkwork/` is the source-controlled workspace metadata directory for the same application root. It stores local plugins, manifests, and workspace metadata; it does not store agent skills, manifest release payloads, runtime state, generated SDK transport output, or user-private data. Agent skills live in the root `skills/` directory per `AGENT_SKILLS_SPEC.md`.
- `platform_app` is the database projection, not a second independent source.
- App icons, covers, screenshots, posters, and preview assets are governed data, not loose files. Source bytes live under the application `assets/` root per `APP_ASSETS_SPEC.md`; SDKWork-owned media bytes must be stored through Drive, represented as `MediaResource` where app APIs expose them, and projected into `platform_app.config.media`.
- Backend enum names are used verbatim. Do not invent aliases such as `DESKTOP_UBUNTU`; use `DESKTOP_LINUX` plus package metadata for the Linux distribution.
- Latest download resolution is a matrix query across version, channel, platform, architecture, and optional Linux distribution.
- Production release artifacts require immutable URLs or digests, checksums, signing metadata, and SBOM/provenance references.
- The manifest must never contain passwords, access tokens, API keys, private keys, or credentials.
- Source/build dependency checkout roots are governed by `DEPENDENCY_MANAGEMENT_SPEC.md` and `agent.workflow.json`; app manifests must not carry machine-specific dependency source paths.
- App manifests must not become gateway catalogs. When an application or gateway manifest records
  dependency SDK/runtime references, those entries must point to existing SDKWork dependency
  declarations, component specs, SDK family manifest metadata, and native build-tool evidence such as Cargo
  features or workspace dependencies. They must not duplicate a standalone list of gateway-served
  APIs as a second source of truth.

## 3. Top-Level Contract

```json
{
  "schemaVersion": 3,
  "kind": "agent.app",
  "app": {},
  "backend": {},
  "runtime": {},
  "media": {},
  "publish": {},
  "artifacts": {},
  "release": {},
  "security": {},
  "devApp": {},
  "metadata": {},
  "oauth": {}
}
```

Required sections are `app`, `backend`, `runtime`, `media`, `publish`, `artifacts`, `release`, and `security`.
Legacy manifests may retain an `environments` object. New manifests governed by
`SOURCE_CONFIG_SPEC.md` omit it and MUST set
`metadata.deploymentConfig` to `etc/sdkwork.deployment.config.json`.

`oauth` is optional and declares the SDKWork OAuth relying-party registration
that the IAM embedded bootstrap applies (section 14.1).

## 4. Identity

`app.key` is the immutable application key. It must be lower kebab-case and unique under `apps/`.

`app.name` maps to `platform_app.name`. Current backend upsert flows resolve apps by name, so it must be stable and must not be used as a marketing-only label.

`app.displayName` is the UI label. It can change without changing identity.

`app.officialWebsiteUrl` is the canonical public website for the application. It is required for every app, must be an HTTP/HTTPS URL, and is the default landing page used by SDKWork catalog surfaces, store marketing fallback fields, and `platform_app.config.standard.officialWebsiteUrl`. Do not use environment runtime URLs, CDN download URLs, or app-store listing URLs here. Those belong in `environments`, `artifacts.installConfig.packages[]`, and `publish.stores[]`.

`app.appType` must be one of the SDKWork client application type values:

```text
NONE, SDK, PPT, APP_HTML, APP_VUE, APP_FLUTTER, APP_UNIAPP,
APP_REACT, APP_UNITY, APP_HARMONY, VIDEO, POSTER
```

These values mirror the backend `PlusProjectType` vocabulary. `APP_HARMONY` is
the app type of a native HarmonyOS root (`APP_HARMONY_NATIVE_UI_SPEC.md`); it is
distinct from the `publish.platforms = APP_HARMONY` delivery lane, which any app
with a HarmonyOS package may declare (section 6.1).

Identifiers:

| Field | Purpose |
| --- | --- |
| `packageName` | Android application id: the family identity derived per `OEM_NATIVE_IDENTITY_SPEC.md` §2.8, `com.sdkwork.<application>[.<surface>]` (for example `com.sdkwork.drive` or `com.sdkwork.drive.pc`); null when the surface has no native identity |
| `bundleId` | iOS/macOS bundle identifier: the same derived family identity as `packageName` |
| `desktopAppId` | Desktop runtime identifier: the same derived family identity for the desktop surface (`com.sdkwork.<application>.pc` / `.desktop`) |
| `containerImage` | Server image repository name without mutable secret data |

An identifier `MUST` be produced by the derivation in `OEM_NATIVE_IDENTITY_SPEC.md` (never a hand-typed slug, npm package name, or placeholder); per-OEM builds derive the binding identity from the selected domain instead of the manifest. `tools/audit-oem-native-identity.mjs` verifies every manifest identifier.

### 4.1 Publishing Console Link (`metadata.publishing`)

The publishing PC console persists the platform-side application id per
deployment profile inside the manifest's free-form `metadata` object so a
later session can re-associate the local app root with its published app
without re-entry. This is a platform-identity binding, not a runtime value
mapping: the prohibition in section 2 targets `environments.*` runtime URL
values and does not apply here.

Shape:

```json
{
  "schemaVersion": 3,
  "kind": "agent.app",
  "metadata": {
    "publishing": {
      "appIdByTarget": {
        "standalone.test": "app-123",
        "cloud.production": "app-456"
      }
    }
  }
}
```

Rules:

| Rule | Requirement |
| --- | --- |
| Target keys | `<mode>.<environment>` where `mode` is `standalone` or `cloud` and `environment` is one of `development`, `test`, `staging`, `demo`, `production`. The key equals the deployment profile id (`deployProfileId`). |
| Values | Platform application id strings only. Never store secrets, tokens, or connection strings in `metadata.publishing`. |
| Write discipline | Writers MUST read the file fresh, merge the single new target key, and write back (read-modify-write). All other top-level fields (`app`, `runtime`, `environments`, unrelated `metadata` subtrees) MUST be preserved. |
| Stub manifests | When the file does not exist, the console MAY create a minimal `schemaVersion: 3` / `kind: "agent.app"` stub containing only `metadata.publishing.appIdByTarget`. The stub is not a complete manifest; the next full authoring pass must fill the required sections. |
| Corrupted files | A file that fails JSON parsing or schema sanity is rebuilt as a stub rather than blocking publishing: the console never blocks a successful publish on manifest bookkeeping. |
| Read degradation | Any read failure (missing file, unreadable, oversized) degrades to "no linked app id" and never blocks the dialog flow. |
| Text bound | The manifest is a governed config text file with a 1 MiB upper bound; larger files are rejected by the host file capability. |

The console behavior lives in `sdkwork-deployments-pc-console-publishing`
(`app-manifest.ts`: `resolveConfiguredAppId`, `upsertSdkworkAppConfigAppId`,
`readLinkedAppId`, `writeLinkedAppId`).

### 4.2 Backend IAM Bootstrap And Permission Groups

The `backend` object declares how this application's runtime identity binds to IAM. Field
semantics and the provision/issue pipeline are owned by `IAM_APPLICATION_BOOTSTRAP_SPEC.md`;
this manifest standard owns where the values are authored.

| Field | Rule |
| --- | --- |
| `backend.appId` | Stable IAM runtime identity of the application root. Required for credential-entry surfaces; never the deploy-application anchor or token `app_id`. |
| `backend.deployApplicationId` | Deploy application anchor (`deploy_app.id`) the installation serves. It is a configured identity and MUST NOT be synthesized from other fields. |
| `backend.accessTokenPermissionScope` / `backend.permissionScope` | Explicit residual atomic permission codes for the installation access set. The existing fields remain valid; a new or migrated application SHOULD prefer permission groups when its capability catalog provides them. |
| `backend.accessPermissionGroups` | Optional string array of `{domain}.{group}` permission-group codes from the inherited or application-owned IMF catalogs. Each referenced group must be `active` and non-platform. |

Rules:

- The installation's effective access set is the explicit permission codes union the current
  expansion of `backend.accessPermissionGroups` (`PERMISSION_GROUP_SPEC.md` §5, §7). A group's
  member codes `MUST NOT` be copied into the explicit scope to "materialize" it.
- Group references are validated at provisioning/update time and fail closed when missing,
  disabled-module, retired, or platform-only. An explicit empty array is a valid choice meaning
  no group-derived scope.
- A provision bootstrap is valid when at least one of explicit permission codes or permission
  groups is declared; the fields are not a substitute for user-session role RBAC.
- The association is persisted on the IAM installation (`accessPermissionGroups`), never in a
  second deploy-application metadata copy. See `PERMISSION_GROUP_SPEC.md` §7.
- `agent.app.config.json` carries capability references, never a runtime token, password, or
  expanded user permission snapshot.

## 5. Platform Taxonomy

The standard uses backend `PlusPlatform` values exactly:

| Family | Values |
| --- | --- |
| Web | `WEB`, `H5`, `H5_WEIXIN` |
| Mobile | `APP`, `APP_PLUS`, `APP_ANDROID`, `APP_IOS`, `APP_HARMONY` |
| Desktop | `DESKTOP`, `DESKTOP_WINDOWS`, `DESKTOP_MACOS`, `DESKTOP_LINUX` |
| Mini Program | `MP`, `MP_WEIXIN`, `MP_ALIPAY`, `MP_BAIDU`, `MP_TOUTIAO`, `MP_LARK`, `MP_QQ`, `MP_KUAISHOU`, `MP_JD`, `MP_360`, `MP_DINGTALK`, `MP_ALI` |
| Mini Game | `MP_WEIXIN_GAME`, `MP_QQ_GAME`, `MP_BAIDU_GAME`, `MP_TOUTIAO_GAME` |
| Quick App | `QUICKAPP`, `QUICKAPP_WEBVIEW`, `QUICKAPP_WEBVIEW_UNION`, `QUICKAPP_WEBVIEW_HUAWEI` |
| Operations | `ADMIN`, `CLI`, `API`, `OTHER` |

Ubuntu is represented as:

```json
{
  "platform": "DESKTOP_LINUX",
  "packageFormat": "DEB",
  "metadata": {
    "linux": {
      "distro": "ubuntu",
      "minVersion": "22.04"
    }
  }
}
```

## 6. Runtime

`runtime.family` classifies the app:

```text
web, mobile, desktop, server, cli, mini-program, library, plugin
```

`runtime.framework` is descriptive and should be specific, for example `react`, `react-tauri`, `react-h5`, `react-capacitor`, `flutter`, `android-native`, `ios-native`, `harmony-native`, `weixin-mini-program`, `multi-mini-program`, `uni-app`, `uni-app-x`, `unity`, `static-html`, `electron`, `spring-boot`, `node-service`, `go-service`, or `rust-service`.

`runtime.defaultPlatform` and `runtime.defaultArchitecture` drive default latest download resolution and `platform_app.downloadUrl` projection.

`runtime.supportedDeploymentProfiles` declares which SDKWork application
deployment architectures the app supports:

```text
standalone, cloud
```

`runtime.defaultDeploymentProfile` selects a discovery, package-generation, or
latest-download default when a caller does not request one explicitly. It does
not select local development; `pnpm dev` always selects
`standalone.development` through `PNPM_SCRIPT_SPEC.md`.

Client runtime metadata may additionally declare:

```json
{
  "targetPlatforms": ["windows", "macos", "linux", "ios", "android"],
  "clientArchitectures": ["tauri", "h5", "capacitor", "flutter", "ios-native", "android-native", "harmony-native"]
}
```

`targetPlatforms` records operating/delivery platforms. `clientArchitectures`
records implementation/host architectures. Neither field is a deployment
profile or a replacement for exact package `runtimeTarget` metadata.

Canonical client architecture values are `pc-web`, `h5`, `capacitor`,
`flutter`, `tauri`, `electron`, `android-native`, `ios-native`,
`harmony-native`, `mini-program`, `uniapp`, `uniappx`, `unity`, and `static-web`. Target
platform values follow the
lower-kebab workflow platform registry, including `web`, `h5`, `windows`,
`macos`, `linux`, `ios`, `ipados`, `android`, `android-tablet`, `harmony`, and
approved `mp-*` platforms. New architectures require an architecture standard
and governance review rather than an ad hoc manifest string.

Rules:

- `runtime.supportedDeploymentProfiles` `MUST` be non-empty and every value
  `MUST` be `standalone` or `cloud`.
- `runtime.defaultDeploymentProfile` `MUST` be one of
  `runtime.supportedDeploymentProfiles`.
- A complete application release authority that owns both the self-contained
  and service deployment architectures `MUST` declare both `standalone` and
  `cloud`. A profile-limited surface manifest may declare only the profile
  permitted by section 10.1, but the enclosing application release matrix must
  provide the other lane when the product claims dual-profile support.
- `runtime.defaultDeploymentProfile` is a discovery/default-selection hint. It
  `MUST NOT` change `pnpm dev`, start a gateway, or authorize
  `release:publish`, `deploy:apply`, or `deploy:rollback` to infer a
  side-effecting target.
- App manifests `MUST NOT` use `saas`, `private`, `local`, `test`, `server`,
  `container`, `desktop`, `web`, `self-hosted`, or `cloud-hosted` as deployment
  profile values. `server`, `container`, `desktop`, browser, mobile, tablet,
  and mini-program concepts belong to `runtimeTarget` or package metadata.

### 6.1 Client Architecture Manifest Alignment

Client roots must keep manifest runtime metadata aligned with their root architecture standard.

| Root architecture | Runtime family | Runtime framework examples | Publish platform examples |
| --- | --- | --- | --- |
| PC browser/desktop/tablet root | `web` or `desktop` | `react`, `react-tauri`, `react-electron`, `electron` | `WEB`, `DESKTOP_WINDOWS`, `DESKTOP_MACOS`, `DESKTOP_LINUX`, plus `APP_IOS`/`APP_ANDROID` when tablet targets ship |
| Pad tablet-first root | `desktop` | `react-tauri` | `APP_IOS`, `APP_ANDROID` for the iPadOS/Android tablet targets |
| H5/Capacitor application root | `mobile` | `react-h5`, `react-capacitor` | `H5`, `H5_WEIXIN`, `APP_IOS`, `APP_ANDROID` |
| Flutter mobile root | `mobile` | `flutter` | `APP_IOS`, `APP_ANDROID`, `APP_HARMONY` when supported |
| Mini program root | `mini-program` | `weixin-mini-program`, `alipay-mini-program`, `multi-mini-program` | `MP_WEIXIN`, `MP_ALIPAY`, `MP_DINGTALK`, `MP_LARK` |
| Native Android mobile root | `mobile` | `android-native` | `APP_ANDROID` |
| Native iOS mobile root | `mobile` | `ios-native` | `APP_IOS` |
| Native HarmonyOS mobile root | `mobile` | `harmony-native` | `APP_HARMONY` |
| uni-app root | `mini-program`, `mobile`, or `web` following delivery | `uni-app` | `MP_WEIXIN`, `MP_ALIPAY`, `MP_DINGTALK`, `MP_LARK`, `APP_ANDROID`, `APP_IOS`, `H5` |
| uni-app x root | `mini-program`, `mobile`, or `web` following delivery | `uni-app-x` | `MP_WEIXIN`, `MP_ALIPAY`, `APP_ANDROID`, `APP_IOS`, `APP_HARMONY`, `H5`, `WEB` |
| Unity root | `mobile`, `desktop`, `web`, or `mini-program` following delivery | `unity` | `APP_ANDROID`, `APP_IOS`, `DESKTOP_WINDOWS`, `DESKTOP_MACOS`, `DESKTOP_LINUX`, `WEB`, `MP_WEIXIN_GAME` |
| Static web root | `web` | `static-html` | `WEB` |

Rules:

- The application root selected in `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md` and the matching root architecture standard `MUST` match `runtime.family`, `runtime.framework`, `publish.platforms`, and `artifacts.installConfig.packages[]`.
- H5-only apps should use `runtime.family = "mobile"` and `runtime.framework = "react-h5"`. H5 plus Capacitor apps should use `runtime.framework = "react-capacitor"`.
- Flutter apps should use `runtime.family = "mobile"` and `runtime.framework = "flutter"`.
- Mini program apps should use `runtime.family = "mini-program"` and a platform-specific or multi-platform mini program framework value.
- Native Android apps should use `runtime.family = "mobile"` and `runtime.framework = "android-native"`.
- Native iOS apps should use `runtime.family = "mobile"` and `runtime.framework = "ios-native"`.
- Native HarmonyOS apps should use `runtime.family = "mobile"` and `runtime.framework = "harmony-native"`.
- Pad tablet-first roots should use `runtime.family = "desktop"`, `runtime.framework = "react-tauri"`, `clientArchitectures = ["tauri"]`, and only `tablet-ipados`/`tablet-android` package `runtimeTarget` entries. They must not declare `browser`, `desktop`, `server`, `container`, or mobile-framework targets.
- uni-app roots should use `runtime.framework = "uni-app"` with the family of their primary delivery: `"mini-program"` for `MP_*`-only delivery, `"mobile"` when App packages are delivered, and `"web"` for H5-only roots. Package `runtimeTarget` records the delivery runtime (`mini-program`, `android-native`/`ios-native`, or `browser`), never the authoring framework.
- uni-app x roots use `runtime.framework = "uni-app-x"`, `runtime.clientArchitectures = ["uniappx"]`, and the family of their primary delivery (`"mini-program"`, `"mobile"`, or `"web"`). They `MUST` declare `runtime.uniappxMode` as `vapor` or `vdom` and keep it equal to `manifest.json` `uni-app-x.vapor`. They use `app.appType = "APP_UNIAPP"` because the backend `PlusProjectType` closed set has no uni-app x member, and record that reason in `metadata`; the root standard and `runtime.framework` identify the framework. `publish.platforms` lists only delivered `MP_*`, `APP_*`, `H5`, or `WEB` values, and `vapor` roots declare only App targets whose minimum OS satisfies the mode.
- Unity roots should use `runtime.framework = "unity"` with `runtime.family` per delivery lane: `"mobile"` for app-store builds, `"desktop"` for standalone builds, `"web"` for WebGL, and `"mini-program"` for mini-game delivery (`MP_*_GAME` platforms with `runtimeTarget = "mini-program"`).
- Static web roots should use `runtime.family = "web"`, `runtime.framework = "static-html"`, and `clientArchitectures = ["static-web"]`.
- Package ids and artifact names in the manifest follow `NAMING_SPEC.md`; source package names follow the matching architecture standard and are not copied into release package ids unless they are also the release artifact identity.
- PC desktop hosts map `clientArchitecture` values to host packages: `tauri` -> `sdkwork-<application-code>-pc-tauri`, `electron` -> `sdkwork-<application-code>-pc-electron`, `capacitor` -> `sdkwork-<application-code>-pc-capacitor`, one host package per architecture. A desktop package entry `MUST` declare exactly one `clientArchitecture` value and `MUST` agree with the host package that produced the artifact.
- When an application ships more than one desktop host, its manifest `clientArchitectures` `MUST` include every shipped host value (`tauri`, `electron`, `capacitor`), and each `artifacts.installConfig.packages[]` entry `MUST` pin exactly one `clientArchitecture` naming its own per-architecture host package so release lookup and artifact collection stay deterministic.
- `clientArchitecture = "capacitor"` `MUST` be paired with exactly one Capacitor `runtimeTarget`: `"desktop"` for the PC desktop host, or `"capacitor-ios"` / `"capacitor-android"` for the one H5 mobile host. A `runtimeTarget = "desktop"` entry `MUST NOT` be declared by an H5 root, and `"capacitor-ios"` / `"capacitor-android"` entries `MUST NOT` be declared by a PC root. Tablet runtime targets (`tablet-ipados`, `tablet-android`) `MUST NOT` declare `electron` or `capacitor`; their host is Tauri, and the matching `ios-native` / `android-native` value is also accepted in a PC root for the same target platform. A pad root `MUST` declare `clientArchitecture = "tauri"` for each shipped tablet target.
- `publish.platforms` must list only actually supported platforms. Do not list `APP_IOS`, `APP_ANDROID`, `APP_HARMONY`, or `MP_*` values just because the source architecture could support them later.

## 7. Media Assets

Media semantics, the `assets/` directory contract, the per-`appType` media matrix, creation-time capture, cover/preview composition, and store submission profiles are owned by `APP_ASSETS_SPEC.md`. This section defines the manifest shape and the projection binding only.

```json
{
  "media": {
    "metadata": {
      "standard": "sdkwork-app-assets.v1",
      "defaultLocale": "en-US",
      "assetVersion": "1.0.0"
    },
    "icons": {
      "primary": {},
      "platform": []
    },
    "screenshots": [],
    "previews": []
  }
}
```

Asset roles are `ICON`, `COVER`, `SCREENSHOT`, `PREVIEW_IMAGE`, `PREVIEW_VIDEO`, `FEATURE_GRAPHIC`, and `POSTER`. `ICON` lives in `media.icons`; the remaining roles live in `media.screenshots` or `media.previews`. A `COVER` is catalog art, not a screenshot; `POSTER` is content art for video and poster applications.

Common media asset fields (full semantics, purpose vocabulary, and per-type requirements: `APP_ASSETS_SPEC.md` sections 2, 4, and 5):

| Field | Purpose |
| --- | --- |
| `id` | Immutable unique asset id within the manifest |
| `type` | Asset role listed above |
| `purpose` | Canonical purpose such as `PRIMARY`, `CATALOG_COVER`, `CATALOG_SCREENSHOT`, `STORE_SUBMISSION`, `SLIDE_PREVIEW` |
| `path` | Repository-relative source path under `assets/`; preferred for committed bytes |
| `url` | HTTP/HTTPS delivery URL for published/store-facing projection |
| `driveUri` | Stable Drive reference for an uploaded SDKWork-owned source |
| `resource` | `MediaResource` snapshot for SDKWork-owned media source |
| `external` | `true` only for third-party hosted media; required when `url` is the sole source |
| `platform` | Backend `PlusPlatform` value |
| `storePlatform` | `SDKWORK_APPSTORE`, `APPLE_APP_STORE`, `GOOGLE_PLAY`, `HUAWEI_APPGALLERY`, or `MICROSOFT_STORE` |
| `locale` | BCP 47 locale such as `en-US` or `zh-CN` |
| `deviceClass` | Device class such as `ANDROID_PHONE`, `IPHONE`, `IPAD`, `DESKTOP`, `BROWSER`, `CONTENT` |
| `displayType` | Store or catalog display profile such as `IPHONE_6_9` or `DESKTOP_16_9` |
| `width`, `height` | Pixel dimensions; must equal the decoded source |
| `format` | `PNG`, `JPG`, `JPEG`, `WEBP`, `MP4`, `MOV`, or `M4V` |
| `fileSizeBytes` | Actual file size for governance and upload limits |
| `durationSeconds` | Preview video duration; must match the container |
| `alphaChannel` | Whether the decoded source carries an alpha channel |
| `caption` | Short localized caption |
| `sortOrder` | Display order inside the same platform/display/locale group |
| `enabled` | Whether the asset participates in projection |
| `metadata` | Non-secret data such as `altText`, `placeholder`, `capture`, `posterAssetId`, `focalPoint`, `cropAnchor`, `theme` |

Rules:

- New applications `MUST` set `media.metadata.standard = "sdkwork-app-assets.v1"` and own the `assets/` root. Existing applications adopt the marker after migration (`APP_ASSETS_SPEC.md` section 11).
- Every enabled asset `MUST` carry a usable source. Committed source bytes use `path`; released bytes may add `driveUri` or `resource`; `url` alone requires `external: true`.
- `url` is a projection, not a replacement for source identity. Manifest tooling that uploads or imports media `MUST` use Drive APIs/SDKs from `DRIVE_SPEC.md`.
- A catalog-ready application `MUST` satisfy the per-type matrix in `APP_ASSETS_SPEC.md`; a store-submitting application `MUST` satisfy the declared store profile.
- Placeholder media is allowed only for drafts and `MUST NOT` remain enabled on a catalog-ready or store-submitted application.

## 8. Store Media Rules

Store submission profiles and their numeric constraints are owned by `APP_ASSETS_SPEC.md` section 8 and the machine catalog [`schemas/sdkwork.app-assets.profiles.v1.json`](schemas/sdkwork.app-assets.profiles.v1.json). This manifest standard intentionally carries no second numeric table.

Rules:

- `publish.stores[]` declares vendor store lanes. Each lane `MUST` match a profile in the catalog; an unknown store id fails validation.
- Store media `MUST` set `storePlatform` and is validated for count, dimensions, formats, alpha, duration, and external-URL policy by the store profile.
- For Apple screenshots, keep the platform enum as `APP_IOS` and put the device screen class in `displayType`. Do not create platform aliases such as `APP_IOS_IPHONE_6_9`.
- Google Play preview videos are YouTube URLs (`external = true`), not uploaded files.
- The manifest validator composes the store profile checks, so `check-app-manifest-standard.mjs` alone cannot pass a store lane with missing or invalid media.

## 9. Publish And platform_app Projection

The standard projects to `platform_app` as follows:

| Manifest | platform_app |
| --- | --- |
| `app.name` | `name` |
| `app.description` | `description` |
| `release.currentVersion` or channel latest | `version` |
| `environments[env].accessUrl` or the selected `etc/` profile | `accessUrl` |
| `publish.status` | `status` |
| `app.appType` | `appType` |
| `media.icons.primary.url` | `iconUrl` |
| `media` | `config.media` |
| `media.previews[]` where `type = COVER` and `enabled` | `config.media.cover` |
| `media.screenshots[]` enabled, ordered by `sortOrder` | `config.media.screenshots` |
| `media.metadata` (`standard`, `defaultLocale`, `assetVersion`) | `config.media.metadata` |
| `app.officialWebsiteUrl` | `config.standard.officialWebsiteUrl`, `config.publish.officialWebsiteUrl` |
| `publish.platforms` | `platforms.platforms` |
| `publish.installPlatforms` | `installPlatforms.platforms` |
| `publish.installSkill` | `installSkill` |
| `artifacts.installConfig` | `installConfig` |
| `release.notes` | `releaseNotes` |
| `app.identifiers.packageName` | `packageName` |
| `app.identifiers.bundleId` | `bundleId` |
| default market or download landing URL | `storeUrl` |
| latest default direct package URL | `downloadUrl` |
| `publish.stores` | `config.publish.stores` |

Package-level metadata is projected into `installConfig.metadata.packageMetadataById` so `platform_app.installConfig.packages` stays aligned with the backend `AppInstallPackage` object.

## 10. Package Matrix

`artifacts.installConfig.packages[]` is the core distribution matrix.

Required fields:

```json
{
  "id": "windows-x64-standalone-desktop-msi",
  "name": "SDKWork Drive Windows x64 MSI",
  "sourceType": "BINARY_URL",
  "packageFormat": "MSI",
  "platform": "DESKTOP_WINDOWS",
  "architecture": "x64",
  "profileBinding": "fixed",
  "deploymentProfile": "standalone",
  "runtimeTarget": "desktop",
  "targetPlatform": "windows",
  "clientArchitecture": "tauri",
  "url": "https://cdn.sdkwork.com/...",
  "checksumAlgorithm": "SHA-256",
  "checksum": "...",
  "sizeBytes": 104857600,
  "enabled": true
}
```

The example above is a fixed-profile artifact. A client artifact whose signed
binary supports both API topologies uses the mutually exclusive
runtime-configurable form:

```json
{
  "id": "windows-x64-dual-desktop-msi",
  "profileBinding": "runtime-configurable",
  "supportedDeploymentProfiles": ["standalone", "cloud"],
  "defaultDeploymentProfile": "standalone",
  "runtimeTarget": "desktop",
  "targetPlatform": "windows",
  "clientArchitecture": "tauri"
}
```

Allowed source types:

```text
GIT_REPOSITORY, BINARY_URL, APP_STORE, CONTAINER_IMAGE, MINI_PROGRAM,
WEB_URL, SCRIPT
```

Allowed package formats:

```text
SOURCE_CODE, JAR, WAR, ZIP, TAR_GZ, APK, AAB, IPA, HAP, HARMONY_APP, EXE,
MSI, DMG, APPIMAGE, DEB, RPM, DOCKER_IMAGE, MINI_PROGRAM_PACKAGE, OTHER
```

Package ids must follow `NAMING_SPEC.md`:

| Package type | Package id example | Source type | Package format | Platform |
| --- | --- | --- | --- | --- |
| Browser web URL | `web-universal-cloud-browser-web-url` | `WEB_URL` | `OTHER` | `WEB` |
| H5 mobile URL | `h5-universal-cloud-mobile-web-url` | `WEB_URL` | `OTHER` | `H5` |
| WeChat H5 URL | `h5-weixin-universal-cloud-mobile-web-url` | `WEB_URL` | `OTHER` | `H5_WEIXIN` |
| Standalone server archive | `linux-x64-standalone-server-tar-gz` | `BINARY_URL` | `TAR_GZ` | `API` or `OTHER` |
| Standalone or cloud container image | `container-x64-cloud-container-oci` | `CONTAINER_IMAGE` | `DOCKER_IMAGE` | `API` or `OTHER` |
| Windows desktop installer | `windows-x64-dual-desktop-msi` | `BINARY_URL` | `MSI` | `DESKTOP_WINDOWS` |
| macOS desktop image | `macos-arm64-dual-desktop-dmg` | `BINARY_URL` | `DMG` | `DESKTOP_MACOS` |
| iPadOS tablet app | `ipados-universal-dual-tablet-ipa` | `BINARY_URL` or `APP_STORE` | `IPA` or `OTHER` when the store owns the final artifact | `APP_IOS` |
| Android tablet app | `android-tablet-arm64-dual-tablet-aab` | `BINARY_URL` or `APP_STORE` | `AAB`, `APK`, or `OTHER` when the store owns the final artifact | `APP_ANDROID` |
| Capacitor iOS mobile app | `ios-universal-dual-mobile-ipa` | `BINARY_URL` or `APP_STORE` | `IPA` or `OTHER` when the store owns the final artifact | `APP_IOS` |
| Capacitor Android mobile app | `android-arm64-dual-mobile-aab` | `BINARY_URL` or `APP_STORE` | `AAB`, `APK`, or `OTHER` when the store owns the final artifact | `APP_ANDROID` |
| Flutter iOS mobile app | `ios-universal-dual-mobile-ipa` | `BINARY_URL` or `APP_STORE` | `IPA` or `OTHER` when the store owns the final artifact | `APP_IOS` |
| Flutter Android mobile app | `android-arm64-dual-mobile-aab` | `BINARY_URL` or `APP_STORE` | `AAB`, `APK`, or `OTHER` when the store owns the final artifact | `APP_ANDROID` |
| Android native mobile app | `android-arm64-dual-mobile-aab` | `BINARY_URL` or `APP_STORE` | `AAB`, `APK`, or `OTHER` when the store owns the final artifact | `APP_ANDROID` |
| iOS native mobile app | `ios-universal-dual-mobile-ipa` | `BINARY_URL` or `APP_STORE` | `IPA` or `OTHER` when the store owns the final artifact | `APP_IOS` |
| Harmony mobile app package | `harmony-arm64-dual-mobile-hap` | `BINARY_URL` or `APP_STORE` | `HAP` for HarmonyOS module packages, or `HARMONY_APP` for AppGallery APP Pack submissions | `APP_HARMONY` |
| WeChat mini program package | `mp-weixin-universal-cloud-mini-program-mini-program-package` | `MINI_PROGRAM` | `MINI_PROGRAM_PACKAGE` | `MP_WEIXIN` |

The package id profile segment is an artifact taxonomy segment, not
`deploymentProfile` and not `runtime.family`. Standard package profiles are
`browser`, `desktop`, `mobile`, `tablet`, `mini-program`, `server`,
`container`, `worker`, `library`, and test-only profiles such as `test`. If a
manifest stores an explicit package profile in metadata, it `MUST` match the
profile segment parsed from the package id.

Desktop packages must declare `architecture`. Recommended values are `x64`, `arm64`, `universal`, `all`, or `any`.

Container packages must use an immutable OCI reference or digest-bearing URL.

Rules:

- Every deployable package entry `MUST` declare `runtimeTarget` and exactly one
  profile binding form:
  - fixed artifacts declare `profileBinding = fixed` and one
    `deploymentProfile`;
  - runtime-configurable client artifacts declare `profileBinding =
    runtime-configurable`, `supportedDeploymentProfiles`, and
    `defaultDeploymentProfile`.
- Test evidence packages declare `profileBinding = non-deployable` and
  `runtimeTarget = test-runner`; they must not declare `deploymentProfile`,
  `supportedDeploymentProfiles`, or `defaultDeploymentProfile`, and they are
  evidence-only artifacts rather than publication or deployment targets.
- `profileBinding` defaults to `fixed` only during the v3 compatibility window
  when legacy package entries contain `deploymentProfile` and omit the field.
- Runtime-configurable package `supportedDeploymentProfiles` contains exactly
  the unique values `standalone` and `cloud` and includes its
  `defaultDeploymentProfile`. A client supporting only one profile uses fixed
  binding.
- Server, gateway, worker, and container deployment units `MUST` use fixed
  binding. Browser, desktop, tablet, Capacitor, Flutter, and native mobile
  clients `MAY` use runtime-configurable binding when endpoint and credential
  selection occurs safely at bootstrap.
- Every client package declares canonical `targetPlatform` and
  `clientArchitecture`, whether fixed or runtime-configurable. These fields
  must decompose consistently from `runtimeTarget`, backend platform, package
  format, and application runtime framework.
- A dual-profile application release matrix `MUST` cover each declared profile
  through fixed packages, runtime-configurable client packages, or both.
  Validators report uncovered profiles and must not synthesize an invalid or
  byte-identical duplicate runtime target.
- A `DRAFT` application `MAY` cover a declared profile with disabled package
  entries whose metadata explicitly declares `releaseBuildDeferred = true`.
  An `ACTIVE` application `MUST` have at least one enabled package covering
  every supported deployment profile; disabled or deferred packages cannot
  satisfy active publication coverage.
- Fixed package `deploymentProfile` and runtime-configurable package
  `supportedDeploymentProfiles` values `MUST` be included in application
  `runtime.supportedDeploymentProfiles`.
- Fixed package ids include the deployment profile segment. Runtime-configurable
  client package ids use the reserved single artifact-binding segment `dual`;
  this token is not a third deployment profile.
- Package metadata `MUST NOT` treat `server`, `container`, `desktop`, mobile,
  tablet, browser, or mini-program as deployment profiles.
- Docker-compatible images use `runtimeTarget = "container"`. `docker` may
  appear in `packageFormat = "DOCKER_IMAGE"` and operator documentation only,
  not as a runtime target or deployment profile.
- Every enabled package listed by the current release note `MUST` have one exact
  single-format `agent.workflow.json` target when the application owns a
  release workflow. Package id, runtime target, deployment profile, and
  architecture `MUST` agree across the app manifest and workflow target; a
  registry URL or previously published digest does not replace a build target
  for the current source release.
- Example rows that share a package id represent alternative implementation
  architectures for the same platform/package shape. One manifest `MUST NOT`
  declare duplicate package ids; if one app ships multiple releasable artifacts
  for the same platform, architecture, deployment profile, profile, and format,
  it must use an explicit package variant as defined by `GITHUB_WORKFLOW_SPEC.md`.

### 10.1 Package Runtime Consistency Matrix

Manifest validators `MUST` enforce package consistency between backend
platform enums, SDKWork deployment metadata, and runtime target vocabulary from
`CONFIG_SPEC.md`.

| Package/platform class | Required runtime target | Deployment profile rule | Package profile rule |
| --- | --- | --- | --- |
| `WEB`, `H5`, `H5_WEIXIN` web URL/static package | `browser` | Usually `cloud`; `standalone` requires a documented local/offline/private bundle | `browser` or `mobile` according to root architecture. |
| `DESKTOP_WINDOWS`, `DESKTOP_MACOS`, `DESKTOP_LINUX` | `desktop` | Fixed `standalone`/`cloud` or runtime-configurable for both | `desktop`. |
| iPadOS/Android tablet native package | `tablet-ipados` or `tablet-android` | Fixed `standalone`/`cloud` or runtime-configurable for both | `tablet`. |
| Capacitor mobile package | `capacitor-ios` or `capacitor-android` | Fixed `standalone`/`cloud` or runtime-configurable for both | `mobile`. |
| Flutter mobile package | `flutter-ios` or `flutter-android` | Fixed `standalone`/`cloud` or runtime-configurable for both | `mobile`. |
| Native Android/iOS/Harmony package | `android-native`, `ios-native`, or `harmony-native` | Fixed `standalone`/`cloud` or runtime-configurable for both | `mobile`. |
| `MP_*` mini program package | `mini-program` | Usually `cloud`; `standalone` requires documented platform-local/private distribution | `mini-program`. |
| Server archive/service package | `server` | `standalone` or `cloud` depending artifact role | `server`. |
| Container or Docker-compatible image | `container` | `standalone` for single-container units; `cloud` for orchestrated images/bundles | `container`. |
| Test-only package or fixture | `test-runner` | Not production deployable | `test` or equivalent test-only profile. |

Rules:

- The package id profile segment may stay broad, such as `mobile`, while
  `runtimeTarget` and `runtime.framework` carry the exact implementation
  architecture. Do not multiply package id profiles into
  `flutter-mobile`, `capacitor-mobile`, or native-specific variants unless two
  releasable artifacts would otherwise collide.
- A package entry whose platform, package format, runtime target, deployment
  profile, or runtime framework contradicts this matrix `MUST` fail manifest
  validation.

## 11. Latest Download Resolution

Latest download is not a single field. It is resolved from:

```text
release.latest[channel]
release.notes[].packageIds
artifacts.installConfig.packages[]
requested platform
requested architecture
requested Linux distribution
```

Resolution order:

1. Select version from `release.latest[channel]`.
2. Select the matching release note.
3. Restrict packages by `release.notes[].packageIds`.
4. Score exact platform above family platform.
5. Score exact architecture above `universal`, `all`, or `any`.
6. For `DESKTOP_LINUX`, prefer matching `metadata.linux.distro`.
7. Prefer the manifest `defaultPackageId` only when platform and architecture scores do not distinguish candidates.

`platform_app.downloadUrl` is only the default direct-download fallback. It is not the complete cross-platform download catalog.

## 12. Release

Versions must use SemVer three-part form:

```text
MAJOR.MINOR.PATCH[-pre][+build]
```

Release channels:

```text
DEV, INTERNAL, ALPHA, BETA, RC, STABLE, HOTFIX, LTS
```

Each manifest must contain exactly one `release.notes[].current=true` entry.

Each release note must list concrete `packageIds`; every package id must exist in `artifacts.installConfig.packages[]`.

`forceUpdate` and `minSupportedVersion` control update behavior. Use `forceUpdate=true` only for security or protocol-breaking releases.

## 13. Market Releases

Store rollout data lives in `release.notes[].metadata.marketReleases[]`.

```json
{
  "releaseVersion": "3.2.0",
  "marketId": "GOOGLE_PLAY",
  "track": "PRODUCTION",
  "status": "STAGED_ROLLOUT",
  "rolloutPercent": 25,
  "countries": ["US", "CN", "JP"],
  "storeUrl": "https://play.google.com/store/apps/details?id=com.sdkwork.drive",
  "minSupportedVersion": "3.0.0",
  "forceUpdate": false,
  "effectiveFrom": "2026-05-07T00:00:00Z"
}
```

`publish.stores[]` is app-listing readiness metadata. `marketReleases[]` is version-specific rollout metadata.

## 14. Security

Production manifests must set:

```json
{
  "checksumRequired": true,
  "signatureRequired": true,
  "sbomRequired": true
}
```

Direct binary, web package, container, Git, and mini-program packages must carry checksums when `checksumRequired` is true. App Store packages may omit checksum because the store controls the final signed artifact.

Recommended external standards:

| Area | Standard |
| --- | --- |
| Versioning | SemVer 2.0.0 |
| Web app metadata | W3C Web App Manifest |
| Container image | OCI Image Specification |
| SBOM | CycloneDX or SPDX |
| Provenance | SLSA or in-toto |
| Artifact signing | platform signing, Sigstore, GPG, Authenticode, Apple notarization |

### 14.1 OAuth Relying-Party Registration (`oauth`)

An application that signs its users in through SDKWork IAM (`client_id` sent to
`/iam/v3/oauth/authorize`) may declare that registration in the manifest so the
IAM embedded bootstrap creates it with the tenant application instead of
requiring a manual admin step:

```json
{
  "oauth": {
    "relyingParty": {
      "enabled": true,
      "clientId": "birdcoder",
      "redirectUris": ["birdcoder://auth/callback"],
      "allowedScopes": ["openid", "profile", "email", "offline_access"],
      "confidential": false
    }
  }
}
```

Rules:

- `clientId` is optional and defaults to the tenant application `app_id`. It MUST
  be unique across tenant applications so `/iam/v3/oauth/authorize` resolves it
  without a tenant hint.
- `redirectUris` MUST be absolute and fragment-free. Loopback `http://127.0.0.1/…`
  entries match any port (RFC 8252); wildcard hosts are rejected.
- `allowedScopes` MUST be a subset of the standard SDKWork scopes and MUST
  include `openid`.
- `confidential: true` requires either `clientSecret` (hashed with Argon2id by
  the server) or a precomputed `clientSecretHash`. A manifest SHOULD NOT carry a
  secret; register confidential clients through the IAM admin surface instead.
- Applying the declaration is policy-controlled: `SDKWORK_IAM_OAUTH_AUTO_REGISTRATION`
  (`enabled` / `disabled`) decides, development and test lifecycles default to
  enabled, and every other lifecycle fails closed. A deployment that leaves the
  policy disabled MUST register the client through IAM backend-api admin.

## 15. Validation

Run the canonical repository-level checks:

```bash
node ../sdkwork-specs/tools/check-app-manifest-standard.mjs --root .
node ../sdkwork-specs/tools/check-app-assets-standard.mjs --root .
node ../sdkwork-specs/tools/check-app-manifest-deployment-standard.mjs --root .
```

The repository-independent deployment/profile gate is composed into
`tools/check-app-manifest-standard.mjs`, and its media checks delegate to the
store profile evaluator owned by `APP_ASSETS_SPEC.md`. The asset gate
(`check-app-assets-standard.mjs`) enforces the `assets/` root, the per-type
matrix, capture configuration, and decoded source facts. A completion claim for
manifest alignment `MUST` run the manifest validator, the asset validator, and
their tests.

Machine-readable output:

```bash
node ../sdkwork-specs/tools/check-app-manifest-standard.mjs --root . --json
node ../sdkwork-specs/tools/check-app-assets-standard.mjs --root . --json
```

For a workspace release gate, use `--workspace <workspace-root>`; the command
discovers every unsuffixed app manifest, validates each one, and rejects
duplicate global `app.key` values.

The manifest validator and the asset validator together enforce:

- strict standard version and kind
- backend enum names
- SemVer versions
- valid default package id
- package id uniqueness
- valid supported/default deployment profiles
- package fixed/runtime-configurable/non-deployable profile binding and runtimeTarget consistency
- client targetPlatform/clientArchitecture/runtimeTarget consistency
- package runtime target/platform/package format consistency from the matrix in
  this standard
- required media roles and the per-`appType` matrix through `APP_ASSETS_SPEC.md`
- store media profile counts, dimensions, formats, alpha channels, durations, and external-URL policy
- media source identity, path safety, decoded dimensions, file size, alpha channel, and duration
- capture configuration coverage for every shipped UI surface
- desktop architecture
- client runtime family/framework alignment with the selected PC, H5, Flutter, mini program, Android native, iOS native, or Harmony native root architecture
- mobile identifiers
- H5, Capacitor, Flutter, mini program, Android native, iOS native, and Harmony native package/platform consistency
- release package references
- checksum requirements
- HTTP/HTTPS URLs for binary, store, web, and mini-program delivery
- OCI digest rules for server images
- secret-key rejection in metadata and dev sections
- strict unknown-field rejection to prevent schema drift
- global `app.key` uniqueness across discovered app configs before batch export

The schema and validators must stay aligned with this standard:

- The schema `MUST` declare the exact `deploymentProfile` and `runtimeTarget` vocabularies used by
  this standard and `MUST` reject concrete environment/runtime value maps in the manifest.
- Manifest examples `MUST` include at least one package target for every
  supported app mode family the example claims: browser, desktop, server,
  container/Docker-compatible, mobile, tablet, mini program, and test-only
  fixtures when present.
- The validator and schema `MUST` be updated in the same change whenever this
  package matrix changes. A framework-specific full example or `platform_app`
  export projection is an extension and must link back to this authority.

## 16. New App Checklist

- [ ] Create `agent.app.config.json` from the v3 full example.
- [ ] Create `.sdkwork/README.md` and `.sdkwork/plugins/README.md`, and `skills/README.md` when the app ships agent skills, for the same app root per `AGENT_SKILLS_SPEC.md`.
- [ ] Choose one immutable `app.key`.
- [ ] Use backend enum names exactly.
- [ ] Fill platform and package matrix before registration.
- [ ] Choose supported deployment profiles and one default deployment profile.
- [ ] Create `assets/` with `bootstrap-app-assets.mjs` and add the `media.metadata.standard` marker.
- [ ] Add primary icon, catalog cover, per-surface screenshots, store media, and preview assets per `APP_ASSETS_SPEC.md`.
- [ ] Fill `assets/capture/capture.config.json` and capture at least one real screenshot per shipped UI surface.
- [ ] Add checksums for every direct package.
- [ ] Add package metadata for signing, OS requirements, and server health checks.
- [ ] Add at least one current release note and one default channel.
- [ ] Declare non-empty `backend.accessTokenPermissionScope`/`backend.permissionScope` and/or
      `backend.accessPermissionGroups` for IAM bootstrap; group references resolve to active
      non-platform groups in the inherited or application-owned catalog.
- [ ] Run `check-app-manifest-standard.mjs` and `check-app-assets-standard.mjs`.
- [ ] Register the application template and provision the tenant application through `@sdkwork/iam-application-bootstrap` per `IAM_APPLICATION_BOOTSTRAP_SPEC.md`.
- [ ] Expose `admin:bootstrap:app` (or approved equivalent) and keep bootstrap scripts thin.
- [ ] Run `check-iam-application-bootstrap-standard.mjs` before merge.
