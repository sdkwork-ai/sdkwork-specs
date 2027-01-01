# OEM Native Application Identity Standard

- Version: 1.1
- Scope: the installed and store identity of an OEM build on every operating system — domain-derived native application identifiers for Android, iOS, HarmonyOS, and desktop (Windows, macOS, Linux), the application segment for sibling applications, module packaging projection, variant and child identifiers, collision prevention across OEMs and platforms, packaging and artifact readback rules, tooling, and verification
- Related: `OEM_BRANDING_SPEC.md` §2/§7/§12, `OEM_DEPLOYMENT_SPEC.md` §1-§3/§8/§9, `OEM_SURFACE_CONFIG_SPEC.md` §4/§5, `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2, `ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md`, `IOS_APP_MOBILE_ARCHITECTURE_SPEC.md`, `HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md`, `DESKTOP_APP_ARCHITECTURE_SPEC.md`, `APP_H5_ARCHITECTURE_SPEC.md`, `APP_MANIFEST_SPEC.md`, `APPLICATION_IDENTITY_SPEC.md`, `PACKAGING_SPEC.md`, `RELEASE_SPEC.md`, `TEST_SPEC.md`

This standard defines how one OEM binding's registrable domain becomes the native application identifier every platform installs, updates, signs, and lists. The identifier is **derived**, never hand-typed and never overridden: `birdcoder.com` is `com.birdcoder` on Android, iOS, macOS, Windows, and the Linux desktop, and the platform projections that need a different shape (HarmonyOS, Flatpak) are fixed by the same rule. When one domain hosts several applications (the SDKWork family on `sdkwork.com`, or several apps under one OEM), each application appends an **application segment** derived from its application code (`com.sdkwork.drive`, `com.birdcoder.drive`). Because the domain is already the OEM's globally unique authority, two OEMs cannot derive one identifier without the collision being caught before packaging.

## 0. Quick Reference

| Question | Rule |
| --- | --- |
| Where does a native application id come from? | Derived from the selected binding's `brand.primaryDomain` (or the family root `sdkwork.com` for a single-identity SDKWork app) by one function (`tools/oem-native-identity.mjs`); it is never declared in a binding, brand manifest, Gradle/Xcode/hvigor/electron-builder/Tauri config, or packaging input |
| What is the rule? | Reverse the domain labels, lowercase, remove hyphens from each label, and prefix a digit-leading label with `x`: `birdcoder.com` → `com.birdcoder`, `my-brand.com` → `com.mybrand`, `86offer.com` → `com.x86offer` |
| What about several applications under one domain? | Append one **application segment** derived from the application code (`applicationSegmentFromName`): `sdkwork-drive` → `drive`, so `sdkwork.com` + `drive` → `com.sdkwork.drive`; `birdcoder.com` + `drive` → `com.birdcoder.drive`. The domain's primary product may keep the bare base (`birdcoder.com` → `com.birdcoder`) |
| Which platforms use the bare derived id? | Android `applicationId`, iOS and macOS bundle identifier, Windows application id / MSIX identity, and the Linux desktop id — all `com.birdcoder` (or `<base>.<application>` for a sibling app) |
| Which platforms need a projection? | HarmonyOS `bundleName` requires three segments, so a two-segment base gains `.app` (`com.birdcoder.app`); Flatpak requires a product segment, so it uses the application segment when present, otherwise appends the PascalCase binding key (`com.birdcoder.Birdcoder`) |
| What does a module manifest declare? | The family identity: `com.sdkwork.<application>[.<surface>]` in `agent.app.config.json` `packageName`/`bundleId`/`desktopAppId`; per-OEM builds derive the binding identity from the selected domain instead |
| What about the code namespace? | Independent. Android `namespace`/Kotlin package, iOS module names, HarmonyOS module names, and desktop binary names are not install identity and may keep the upstream value |
| What about side-by-side test/preview builds? | A variant appends lowercase dot segments to the derived base (`com.birdcoder.test`, `com.birdcoder.run`, `com.birdcoder.chat`); the unsuffixed base is the production/store identity |
| How are collisions prevented? | One domain per binding; derived ids are checked as a set (duplicate or dot-prefix overlap fails); a variant of one OEM must not equal another OEM's base; packaging inputs cannot override the derived value; stores and OS namespaces are global, so a repository derives only from a domain the OEM controls |
| How is it proved? | The selected binding's profile and release env carry `SDKWORK_OEM_NATIVE_APP_ID`; the Flutter build record carries `nativeAppId`; the package lane reads the platform manifest back and compares it with the derived value; `audit-oem-native-identity.mjs` checks every module's manifests and packaging configs |

## 1. Derivation Rule (Normative)

The derivation input is the selected binding's `brand.primaryDomain` — the OEM's registrable root domain, the same domain the release brand manifest declares (`OEM_BRANDING_SPEC.md` §7.1) — or the family root `sdkwork.com` for an app that has no OEM binding. It is not a display name, brand key, artifact prefix, or application-family code.

Algorithm (normative; implemented once by `deriveNativeAppId` in `tools/oem-native-identity.mjs`):

1. Take the normalized lowercase domain (a bare DNS hostname; schemes, ports, paths, wildcards, and leading/trailing dots are refused).
2. Split it on `.` and reverse the label order.
3. Normalize each label: remove every hyphen `-`; if the result begins with a digit, prefix it with `x`.
4. Join the segments with `.`.
5. When the identifier belongs to one of several applications under the domain, append the application segment(s): `applicationSegmentFromName(applicationCode)` (lowercase, strip a leading `sdkwork-` prefix, remove every non-alphanumeric character, prefix `x` when digit-led; `sdkwork-birdcoder2-portal` → `birdcoder2portal`).
6. Append the optional surface segment (`mobile`, `pc`, `pad`, `h5`, `desktop`, `web`, `mini`) when the application ships several installed surfaces (§2.8), then the optional variant segments (§3) when present.
7. Assert the result matches `^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$` and is at most 50 characters.

| Domain | Application | Derived native id | Why |
| --- | --- | --- | --- |
| `birdcoder.com` | — | `com.birdcoder` | Reverse labels; the reference primary product |
| `sdkwork.cn` | — | `cn.sdkwork` | A different TLD is a different store namespace |
| `acme.dev` | — | `dev.acme` | TLD is kept as the leading segment |
| `alpha.example.com` | — | `com.example.alpha` | Every label is reversed; no public-suffix list is consulted |
| `my-brand.com` | — | `com.mybrand` | Hyphens are not valid on Android and underscores are not valid on iOS, so they are removed |
| `86offer.com` | — | `com.x86offer` | Every segment must start with a letter |
| `offer86.com` | — | `com.offer86` | Digit inside a label needs no rewrite |
| `sdkwork.com` | `drive` | `com.sdkwork.drive` | Family root plus application segment |
| `birdcoder.com` | `drive` | `com.birdcoder.drive` | The same application under an OEM domain |
| `birdcoder.com` | `drive` + surface `pc` | `com.birdcoder.drive.pc` | One application, one installed surface |

Rules:

- The identifier `MUST` be produced only by the shared derivation; no binding field, brand manifest field, workflow `env`, dotenv, Gradle property, Xcode setting, hvigor config, or command-line flag `MAY` declare or override it. A packaging input that carries a different value `MUST` fail and name both values.
- The brand manifest's desktop application id (`desktop.appId` or equivalent) `MUST` equal the derived id; packaging `MUST` refuse a manifest whose value differs, naming the manifest value and the derived value (`OEM_BRANDING_SPEC.md` §2).
- A binding `MUST NOT` gain a native-id field: the identifier is a projection of `brand.primaryDomain`, not a second declaration. Two sources for one identity is the drift this standard forbids.
- A repository `MUST` derive only from a domain the OEM controls (the binding's registrable root domain, or the family root for a single-identity app). A repository `MUST NOT` claim a domain or identifier that belongs to another product or OEM.
- An application segment `MUST` be derived from the declared application code (the module code minus `sdkwork-`, the manifest `app.key` minus its surface suffix, or the topology `appId`), never invented, never repeated (`com.sdkwork.sdkwork.audio` is a defect), and never a surface or variant word. A surface or variant segment `MUST NOT` be reused as an application segment.
- The derived id `MUST` be at most 50 characters: Windows MSIX `Identity/@Name` accepts 3-50 characters, and every other target platform accepts a longer identifier. A domain whose derivation exceeds the bound is not eligible as an OEM binding domain.
- The derived id is an installed identity, not display copy: it is never localized, never cased for display, and never substituted for a product name, executable name, artifact prefix, protocol, or home directory (`OEM_BRANDING_SPEC.md` §1, §6).
- The selected binding's resolved topology profile and release env carry the derived value as `SDKWORK_OEM_NATIVE_APP_ID`. It is a projection of the selection for build lanes; it is never a selection input.

## 2. Platform Projections (Normative)

One domain yields one base identifier; an application segment (`com.sdkwork.drive`) or a surface segment (`com.sdkwork.drive.pc`) is part of that base. Every platform uses that base, except where the platform's own syntax requires an extra segment. The following table is the complete projection matrix; a platform not listed uses the base unchanged or is not an installed target.

| Platform | Identity field | Value | Platform constraint |
| --- | --- | --- | --- |
| Android | Gradle `defaultConfig.applicationId` (merged manifest `package`) | base (`com.birdcoder`) | ≥2 segments; each segment starts with a letter; `[A-Za-z0-9_]`; variant uses `applicationIdSuffix` |
| iOS | `CFBundleIdentifier` / `PRODUCT_BUNDLE_IDENTIFIER` | base (`com.birdcoder`) | `[A-Za-z0-9.-]`, at least two segments; lowercase derived id satisfies it |
| HarmonyOS | `app.json5` `app.bundleName` | base when it has ≥3 segments, else `<base>.app` (`com.birdcoder.app`) | ≥3 dot segments; `[A-Za-z0-9_]`; first segment starts with a letter; each segment ends alphanumeric |
| Windows | electron-builder `appId` / Tauri `identifier`; MSIX `Identity/@Name` | base (`com.birdcoder`) | MSIX Name is 3-50 chars of alphanumerics, period, hyphen; appId is hashed into the NSIS installer GUID |
| macOS | `CFBundleIdentifier` / electron-builder `appId` / Tauri `identifier` | base (`com.birdcoder`) | Same character rules as iOS |
| Linux | GApplication/D-Bus app id, `.desktop` file name, AppStream `<id>`, `StartupWMClass` | base; desktop file `<base>.desktop` | ≥2 elements; each starts with a letter or underscore; `[A-Za-z0-9_-]` |
| Linux (Flatpak) | Flatpak `app-id` / Metainfo `<id>` | `<base>.<PascalKey>` (`com.birdcoder.Birdcoder`) | 3-5 components; last component is the product, not a generic term such as `.app`, `.desktop`, `.linux` |

### 2.1 Android

- `applicationId` is the install and store identity. The Kotlin/Java `namespace` stays independent and `MUST NOT` be renamed to follow the OEM: resources and `R` classes use the namespace, while the installed package, signing identity, store listing, shortcuts, and intent target packages use `applicationId`.
- Variant builds append `applicationIdSuffix` to the derived base (for example `.test`, `.run`, `.chat`); the unsuffixed base is the release/store identity. Static resources that name the package literally (launcher shortcuts `android:targetPackage`, deep-link hosts, `content://` authorities that embed the package) `MUST` be generated from the same derived value and variant suffix, not left as a literal.
- A build whose `applicationId` differs from the derived value (or whose variant lacks the expected suffix) `MUST` fail the package lane. Two products with one `applicationId` cannot be installed side by side: the later install is treated as an update and fails signature verification or replaces the earlier product.

### 2.2 iOS

- `CFBundleIdentifier` (`PRODUCT_BUNDLE_IDENTIFIER`) is the App Store, provisioning-profile, keychain, and device identity. App extensions, widgets, and watch/helper bundles `MUST` use `<base>.<role>` (for example `com.birdcoder.share`), with `<role>` matching `^[a-z][a-z0-9]*$`.
- An App Group `MUST` be `group.<base>` and a keychain access group `MUST` be `<base>` or `<base>.<role>`; these follow the bundle id and `MUST NOT` spell another brand.
- Universal-link and associated-domain files stay on the brand domain (`OEM_BRANDING_SPEC.md` §7.1); the URL scheme stays the brand protocol, not the bundle id.
- A variant suffix (`com.birdcoder.test`) requires its own provisioning profile and App Store Connect record; a production/TestFlight listing `MUST` use the unsuffixed base.

### 2.3 HarmonyOS

- `app.bundleName` in `app.json5` is the AppGallery, signing-profile, and device identity. HarmonyOS requires at least three dot-separated segments, so a two-segment base gains the `.app` segment (`com.birdcoder.app`); a domain whose reversed form already has three or more segments (`alpha.example.com` → `com.example.alpha`) is used unchanged.
- `module.name` in `module.json5` is a module identifier inside one bundle and `MUST NOT` be treated as the application identity. Signing profiles bind the bundle name: changing it requires a new profile, and two bundles with one name cannot coexist on a device.

### 2.4 Windows

- electron-builder `appId`, Tauri `identifier`, MSIX `Identity/@Name`, and the AppUserModelID all carry the derived base (`com.birdcoder`). electron-builder hashes the app id into the Windows installer GUID, which keys the install directory, uninstall registration, PATH ownership, and update identity (`OEM_BRANDING_SPEC.md` §2): two products sharing an app id upgrade over each other.
- The MSIX `Publisher` comes from the signing certificate (`CN=...`) and is not derived from the domain; product name, company name, executable name, file properties, and the installer product name remain brand-manifest values (`OEM_BRANDING_SPEC.md` §1/§2).
- A variant installs beside the release build only when both the app id (and therefore the installer GUID) and the install directory differ; the derived base plus variant suffix supplies both.

### 2.5 macOS

- `CFBundleIdentifier` in `Info.plist` (electron-builder `appId` / Tauri `identifier`) is the derived base. Helper apps, login items, and extensions `MUST` use `<base>.<role>`; App Groups `MUST` be `group.<base>`. The bundle id keys Keychain access, LaunchServices registration, notarization, and the App Store record.

### 2.6 Linux

- The desktop application id (GApplication id, D-Bus name, `.desktop` file name, AppStream `<id>`, and `StartupWMClass`) is the derived base; the desktop file is `<base>.desktop` and the Metainfo file `<base>.metainfo.xml`.
- Flatpak requires at least three components and forbids generic trailing components (`.app`, `.desktop`, `.linux`), so a Flatpak package `MUST` use `<base>.<PascalKey>`, where `<PascalKey>` is the binding key split on `-`, each part capitalized, and a digit-leading part prefixed with `X` (`acme-workspace` → `AcmeWorkspace`, `com.birdcoder.Birdcoder`).
- A Snap name is a store-scoped slug, not a reverse-DNS identifier; it is chosen from the brand artifact prefix and `MUST` be unique in the Snap Store, never borrowed from another product.

### 2.7 Browser, H5, And Mini Programs

- Browser and H5 surfaces have no installed native identity; their identity is the brand domain and public entry host (`OEM_SURFACE_CONFIG_SPEC.md` §3). A mini-program's platform app id is assigned by its platform console and stays a deployment secret/reference, not a domain-derived native id.
- An H5 app packaged as a native shell (Capacitor Android/iOS) carries the shell's native id (`com.sdkwork.<app>.h5`), projected into `capacitor.config.ts` `appId`, the Xcode bundle id, and the Gradle `applicationId` without divergence (`APP_H5_ARCHITECTURE_SPEC.md` §12).
- A manifest whose surface has no native identity (mini-program, browser-only, SDK, backend) `MUST` leave `packageName`/`bundleId`/`desktopAppId` null rather than storing a slug, npm package name, or placeholder.

### 2.8 SDKWork Module Projection (Normative)

Every SDKWork module declares one **family identity** in its `agent.app.config.json` manifests and ships per-OEM builds under the selected binding's derived identity. The family root is `sdkwork.com` (base `com.sdkwork`); an OEM-hosting module additionally lists every binding domain in its `etc/oem/oem.catalog.json`.

- **Application code**: the manifest `app.key` minus its leading `sdkwork-` and its trailing surface suffix, or the module code minus `sdkwork-` when the key is absent; normalized by `applicationSegmentFromName`. A key that still names another product's family (`sdkwork-birdcoder2` inside `sdkwork-daxuedazi`) is an identity defect to migrate (`OEM_BRANDING_SPEC.md` §8), not a derivation input.
- **Surface suffix**: the trailing surface token of `app.key` / the app root: `mobile` (Flutter, HarmonyOS, native mobile, `flutter-mobile`, `harmony-mobile`, `flutter`), `pc` (PC React/HTML/Tauri desktop app), `pad`, `h5` (H5/Capacitor), `desktop` (Electron desktop shell), `web`, `mini` (mini-program). A surface suffix that is a framework or tooling word (`flutter`, `browser`, `app`) `MUST` be normalized to the surface code; a root manifest with no surface omits it.
- **Family identity**: `deriveNativeAppId('sdkwork.com', { app, variant: surface })` → `com.sdkwork.<application>[.<surface>]`.
- **OEM build identity**: `deriveNativeAppId(binding.brand.primaryDomain, { app, variant: surface })` → `<oem-base>.<application>[.<surface>]`; the OEM's primary product may use the bare `<oem-base>` (`birdcoder.com` → `com.birdcoder`).
- **Packaging projection**: every platform configuration file `MUST` carry the identity derived for its surface, never a hand-typed variant:

| Surface / file | Field | Projection |
| --- | --- | --- |
| `agent.app.config.json` | `packageName`, `bundleId`, `desktopAppId` | family identity for the manifest's application and surface; null when the surface has no native identity |
| Android `build.gradle.kts` | `defaultConfig.applicationId` | derived id for the selected domain and surface; `namespace` stays the code namespace |
| Android `build.gradle.kts` | `applicationIdSuffix` | variant segments only (`.test`, `.run`, `.chat`); never a surface |
| iOS `Info.plist` / Xcode project | `CFBundleIdentifier` / `PRODUCT_BUNDLE_IDENTIFIER` | derived id; extensions and App Groups follow §2.2 |
| HarmonyOS `app.json5` | `app.bundleName` | derived id projected per §2.3 (`.app` when fewer than three segments); `module.name` unchanged |
| Tauri `tauri.conf.json` | `identifier` | derived id for the desktop surface (base + application + `pc`/`desktop` as declared) |
| electron-builder `electron-builder.yml` | `appId` | derived id for the desktop surface |
| Capacitor `capacitor.config.ts` | `appId` | derived id for the `h5` surface |
| Flutter build record | `nativeAppId` | derived id for the selected domain and surface; read back by `check-flutter-oem-artifact.mjs` |

- A surface's native id `MUST` be identical across the OS targets it installs on (Android and iOS of one mobile surface share `com.sdkwork.<app>.mobile`); only a platform projection rule in §2 may change its shape.
- `audit-oem-native-identity.mjs` enumerates every manifest and native packaging config in a module and fails when a value is not the derived identity for its application, surface, and owning domain.

## 3. Variant And Child Identifiers (Normative)

- A **variant** is a dot-appended lowercase segment (`^[a-z][a-z0-9]*$`) on the derived base: `deriveNativeAppId(domain, { variant: 'test' })` → `com.birdcoder.test`, `deriveNativeAppId('sdkwork.com', { app: 'drive', variant: 'test' })` → `com.sdkwork.drive.test`. Variants exist so a test, preview, or alternate-mode build can install beside the release product with its own data; the unsuffixed base is the production and store identity. A variant segment `MUST NOT` be used as an application or surface segment, and an application segment `MUST NOT` be a variant word (`test`, `run`, `chat`).
- The **application segment** (§1, §2.8) and the **surface segment** are structural segments of the base, not variants: they are the same across every build of that application/surface, while a variant is a build-time difference appended after them.
- Every platform resource that names the variant identity (`applicationIdSuffix`, shortcuts `targetPackage`, iOS bundle id/provisioning, HarmonyOS bundleName, desktop app id/installer GUID) `MUST` be produced from the same derivation call with the same variant. A hand-edited suffix in one platform file is a defect.
- A variant identifier `MUST NOT` be uploaded as the product's primary store listing; a separately listed beta product is a separate binding with its own domain, not a variant.
- A **child identifier** names a component inside one app: iOS extensions/helpers `<base>.<role>`, App Groups `group.<base>`, Flatpak `<base>.<PascalKey>`. Child segments use the same `^[a-z][a-z0-9]*$` rule (Flatpak's product segment is PascalCase as specified in §2.6).
- Variant and child identifiers inherit the base's collision rules: no variant of one OEM `MAY` equal another OEM's base or child id.

## 4. Conflict Prevention (Normative)

- **One domain, one binding, one base id.** The binding set already refuses two OEMs on one registrable domain (`OEM_DEPLOYMENT_SPEC.md` §3); the derived identifier inherits that uniqueness.
- **Derived-id set validation.** The catalog set validator computes the derived id for every binding and refuses (naming both bindings and both domains):
  - two bindings deriving the same id — possible only through normalization, for example `my-brand.com` and `mybrand.com` both deriving `com.mybrand`;
  - two bindings whose ids overlap by dot segments — `com.birdcoder` and `com.birdcoder.test` — because a variant (`.test`, `.run`, `.chat`) of the shorter id would equal the longer binding's base and collide at install time.
- **No override at the platform boundary.** The platform build reads the derived value from the standard generated input (the Flutter build record's `nativeAppId`, the resolved profile's `SDKWORK_OEM_NATIVE_APP_ID`, or the shared function). A platform configuration that spells a literal id, or a build whose manifest carries a different id than the selected binding derives, `MUST` fail and name both.
- **Global store and OS namespaces.** Application ids are globally unique per store and per OS. The registrable domain is the claim of ownership: a repository `MUST NOT` build or upload an id derived from a domain it does not control, and the store preflight `MUST` confirm the store record (Play/AppGallery/App Store/MSIX identity) matches the derived id before the first upload. The framework's registered product domains are reserved for their own bindings.
- **Identity is not branding and branding is not identity.** Display name, product name, vendor, executable name, artifact prefix, URL protocol, command name, home directory, updater cache, and update feed remain brand-manifest values (`OEM_BRANDING_SPEC.md` §1/§2). Changing a display name `MUST NOT` change the derived id, and changing the domain `MUST` be treated as a new binding with a new id, never as a cosmetic rename of an existing install.
- **Namespaces are not identity.** Android `namespace`/Kotlin package, iOS module/target names, HarmonyOS `module.name`, and desktop binary names are code namespaces; they `MUST NOT` be used as the installed identity and need not match it.

## 5. Packaging And Artifact Readback (Normative)

- A packaging lane `MUST` resolve the release-enabled binding by explicit `--oem-domain <domain>` / `SDKWORK_OEM_DOMAIN` (`OEM_SURFACE_CONFIG_SPEC.md` §2), derive the native id with the shared tool, and inject it into the platform build as generated input. It `MUST NOT` type the id into a build script, Gradle file, Xcode project, hvigor config, installer preset, or workflow `env`.
- For Flutter Android/iOS builds, the standard build record `assets/sdkwork/oem-build-record.json` carries `nativeAppId`, and the Android build `MUST` set `applicationId` from that record (local runs without a record derive from the catalog's default binding through the same rule, never a literal). The iOS build `MUST` set `PRODUCT_BUNDLE_IDENTIFIER` from the same record or from the shared derivation for the selected domain.
- Release lanes `MUST` read the platform manifest back from the packaged artifact and compare it with the derived id:
  - APK/AAB: merged manifest `package` equals `nativeAppId` (plus the variant suffix for a variant build);
  - IPA: `Info.plist` `CFBundleIdentifier` equals the derived iOS bundle id;
  - HAP: `app.json5` `app.bundleName` equals the derived HarmonyOS projection;
  - Windows: MSIX `Identity/@Name` equals the derived id, and the NSIS installer GUID is the one derived from the same app id;
  - macOS: `Info.plist` `CFBundleIdentifier` equals the derived base;
  - Linux: `.desktop` file name, `StartupWMClass`, and Metainfo `<id>` equal the derived id (Flatpak: the projected app id).
- The Flutter artifact gate `tools/check-flutter-oem-artifact.mjs` verifies `record.nativeAppId` against the derived value for the selected domain and includes `nativeAppId` in its result and in the `.oem.json` sidecar; a missing or foreign `nativeAppId` fails the artifact.
- The package output stays isolated by domain, profile, and surface (`OEM_SURFACE_CONFIG_SPEC.md` §5); the derived id does not replace the domain-named output path or the artifact prefix.
- An install/update check `MUST` distinguish the two failure modes: the same native id with a different signing identity fails as an incompatible update (it never installs beside the old product), while a different native id installs side by side with separate data and uninstall registration.

## 6. Tooling And Verification

| Tool | Job |
| --- | --- |
| `oem-native-identity.mjs` | the single derivation authority: `deriveNativeAppId(domain, { app, variant })`, `applicationSegmentFromName(name)`, `nativeIdentityProjection(domain, { key, app })`, `assertNativeAppId`; exports the id and segment patterns and the 50-character bound |
| `oem-binding.mjs` | validates each binding, exposes its `nativeAppId`, emits `SDKWORK_OEM_NATIVE_APP_ID` in profile values, and refuses duplicate or dot-overlapping derived ids across the catalog set |
| `check-oem-binding-standard.mjs` | checks the resolved profile's `SDKWORK_OEM_NATIVE_APP_ID` against the selected binding |
| `prepare-flutter-oem-build.mjs` | writes `nativeAppId` into the Flutter OEM build record |
| `check-flutter-oem-artifact.mjs` | reopens the artifact and verifies `nativeAppId` equals the value derived from the selected domain |
| `package-flutter-oem.mjs` | packages only after the build record and artifact readback agree; the `.oem.json` sidecar records `nativeAppId` |
| `oem-build-context.mjs` / `oem-release-env.mjs` | materialize profiles and release env carrying `SDKWORK_OEM_NATIVE_APP_ID` for the selected binding |
| `audit-oem-native-identity.mjs` | audits every module's `agent.app.config.json` identifiers and native packaging configs (Tauri, electron-builder, Capacitor, Gradle, `app.json5`, `Info.plist`) against the derived family/OEM identity; `--strict` gates and `--fix` rewrites the deterministic derivation errors |

A gate `MUST` fail when a binding derives an over-long or malformed id, two bindings derive the same or dot-overlapping ids, a resolved profile carries a foreign `SDKWORK_OEM_NATIVE_APP_ID`, a Flutter artifact record lacks or contradicts the derived `nativeAppId`, a module manifest or native packaging config declares an identifier the owning domain, application, and surface do not derive, or a value is not a native-id shape at all (npm name, slug, hyphen, uppercase, repeated family segment). Tests `MUST` resolve the derivation instead of repeating a literal id.

## 7. Acceptance Checklist

- [ ] The selected binding's domain derives one native application id (`birdcoder.com` → `com.birdcoder`) through the shared tool; no build file, manifest, or packaging input declares or overrides it.
- [ ] Sibling applications under one domain append their application segment (`com.sdkwork.drive`, `com.birdcoder.drive`); no segment is repeated, hyphenated, or taken from a surface/variant word.
- [ ] Module manifests declare the family identity (`com.sdkwork.<application>[.<surface>]`) in `packageName`/`bundleId`/`desktopAppId`, or null for surfaces without a native identity; Tauri, electron-builder, Capacitor, Gradle, `app.json5`, and `Info.plist` carry the same derived value.
- [ ] `audit-oem-native-identity.mjs --workspace <root> --strict` reports no identifier or packaging-config error across the workspace.
- [ ] Android `applicationId` equals the derived base (variant builds append the declared suffix), while `namespace`/Kotlin package stays independent and shortcuts/intent targets follow the same value.
- [ ] iOS `CFBundleIdentifier`, extensions `<base>.<role>`, and App Groups `group.<base>` follow the derived base; production uses the unsuffixed id.
- [ ] HarmonyOS `bundleName` has at least three segments (`com.birdcoder.app` for a two-segment base) and `module.name` is not used as the application identity.
- [ ] Windows app id / MSIX identity and macOS bundle id equal the derived base; Flatpak uses `<base>.<PascalKey>`; Linux `.desktop`/AppStream/`StartupWMClass` use the derived base.
- [ ] Display name, product name, executable, artifact prefix, protocol, home, and update feed stay brand-manifest values and are not derived from the id or vice versa.
- [ ] The catalog set gate refuses two OEMs with the same derived id or dot-overlapping ids, naming both bindings and domains.
- [ ] Resolved profiles and release env carry `SDKWORK_OEM_NATIVE_APP_ID` equal to the derived value.
- [ ] The Flutter build record carries `nativeAppId`; the artifact gate and `.oem.json` sidecar verify it against the selected domain.
- [ ] Release lanes read the platform manifest back and compare it with the derived id before upload or publication.
- [ ] Variant builds install beside the release product (distinct id, separate data) and are never uploaded as the primary store listing.
- [ ] A repository builds and uploads only identifiers derived from domains the OEM controls; store preflight confirms the store record matches.
