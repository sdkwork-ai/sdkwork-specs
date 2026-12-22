# App Identity And Settings Composition Standard

- Version: 1.1
- Scope: how every SDKWork application root composes the two platform-owned user-facing systems — IAM identity (login, registration, session, logout) and the appbase settings center — as reusable blocks across PC/React, H5/Capacitor React, mini program, Flutter, HarmonyOS, uni-app x, and future client roots
- Related: `IAM_LOGIN_INTEGRATION_SPEC.md`, `IAM_CREDENTIAL_ENTRY_SPEC.md`, `IAM_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md`, `APP_COMPOSITION_SPEC.md`, `APP_PERMISSION_COMPOSITION_SPEC.md`, `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`, `APP_PC_REACT_UI_SPEC.md`, `APP_MOBILE_REACT_UI_SPEC.md`, `APP_MINI_PROGRAM_UI_SPEC.md`, `APP_FLUTTER_UI_SPEC.md`, `APP_HARMONY_NATIVE_UI_SPEC.md`, `ICON_SPEC.md`, `I18N_SPEC.md`, `THEME_DARKMODE_SPEC.md`, `COMPONENT_SPEC.md`, `FRONTEND_SPEC.md`, `SECURITY_SPEC.md`, `TEST_SPEC.md`
- Changelog v1.0: initial standard; separates platform-owned identity and settings engines from application composition, fixes the per-architecture platform package matrix, defines the block contract (`specs/app-capabilities.spec.json` + catalog definitions + slots), and adds the verification gate.
- Changelog v1.1: requires platform identity packages to consume the runtime account-scope policy, compose personal/enterprise channel modules through the host composer rather than one conditional monolith, and permits an application-local auth surface only as a declared `platform-gap` built on platform primitives/generated SDK and shared policy resolver.

Application roots do not own identity or the settings center. `sdkwork-iam` owns login, registration, verification codes, OAuth, QR login, password reset, session refresh, logout, and login-context selection; `sdkwork-appbase` owns the settings catalog, settings values, validation, storage, and the settings-center renderers for each architecture. An application composes those engines and contributes only what is application-specific: route identity, shell placement, catalog entries for its own settings, slot content, and business actions.

This standard is the cross-client authority for that composition. Architecture UI standards keep only their platform mapping; they `MUST NOT` restate a divergent identity or settings rule.

## 1. Core Model

```text
platform engine (sdkwork-iam / sdkwork-appbase)
  -> per-architecture platform package (auth + settings renderer)
  -> application composition root (bootstrap / shell adapter)
  -> capability packages (descriptors, slots, business actions only)
```

Rules:

- The platform engine owns behavior and state: credentials, tokens, refresh, session recovery, catalog resolution, value validation, storage keys, and persistence.
- The application root owns composition: which platform package each client root mounts, where the entry lives (profile hub / settings route), localization wiring, brand slots, and post-login context selection.
- Capability packages own neither the login flow nor the settings engine. They contribute data (`SdkworkSettingDefinition`, section descriptors) and content (slot React nodes, platform widgets, mini-program templates) through ports declared by the application core.
- The same application-level block contract declares identity and settings for every client root (`specs/app-capabilities.spec.json`, section 4). Per-architecture packages are adapters of that contract, never independent implementations.
- An application `MUST NOT` fork, wrap-with-behavior, or re-expose a platform auth or settings surface as its own package. A composition wrapper that only forwards locale, theme, or slot content is allowed and stays in the shell/bootstrap adapter.

## 2. Identity (IAM) Composition Contract

### 2.1 Platform package matrix

Each client root `MUST` mount the IAM package family for its architecture; the login/registration surface is a platform surface, not an application screen.

| Client root | Required identity packages |
| --- | --- |
| PC / pad React | `@sdkwork/auth-pc-react` (login/registration surface) with `@sdkwork/auth-runtime-pc-react` and the shared IAM runtime/credential-entry layer |
| H5 / Capacitor React | `@sdkwork/iam-h5-auth` (login/register/OAuth surface and controller) with `@sdkwork/iam-runtime` and the credential-entry bootstrap |
| Mini program | `@sdkwork/iam-mp-auth` |
| Flutter mobile | `sdkwork_iam_flutter_mobile_auth` |
| HarmonyOS mobile | `sdkwork-iam-harmony-mobile-auth` |
| uni-app x | `sdkwork-iam-uniappx-auth` |

Rules:

- The identity entry `MUST` be the platform surface for that architecture. An application-local login or registration form is forbidden even when it posts to the same generated IAM app SDK.
- The generated IAM app SDK client `MUST` be constructed in bootstrap/core (`APP_SDK_INTEGRATION_SPEC.md`); feature packages receive session state through the application session port, never a hand-built client.
- Session persistence, refresh, recovery, and cross-tab/foreground behavior `MUST` stay in the PlatformAuth/credential-entry layer (`IAM_LOGIN_INTEGRATION_SPEC.md` sections 4 and 5). An application-local token store, refresh timer, or cookie copy is forbidden.
- Login-context selection (tenant/organization, account group, contact binding) `MUST` use the platform continuation protocol (`IAM_LOGIN_INTEGRATION_SPEC.md` section 5.1). The application may render the shell around it; it `MUST NOT` re-encode context selection.
- Logout `MUST` call the platform session owner so tokens, context, and caches are cleared together; a UI-only "sign out" that leaves tokens alive is a security failure.
- The application `MUST` wire the AuthGate/route guard to the platform session state and declare which routes are public (`IAM_LOGIN_INTEGRATION_SPEC.md` section 4). The gate renders the platform login surface (or a redirect to it) instead of describing credentials to the user.
- Brand-only slots are allowed: logo, product name, terms copy, third-party provider list toggles. Anything that changes credential semantics, verification, or consent recording is a platform change, not a slot.
- The mounted identity package MUST consume the resolved `accountScopePolicy` from `iam.runtime.retrieve` and select its personal/enterprise channel components from the shared `@sdkwork/iam-contracts` mode resolver (`IAM_LOGIN_INTEGRATION_SPEC.md` §5.0.1–§5.0.2). A host MUST NOT hard-code `BOTH`, preselect enterprise, or self-heal an invalid both-disabled policy into personal login. The login/registration/recovery/verification journey matrix in §5.0.3 is part of identity compliance.
- A monolithic platform auth page is migration debt; new channel-specific behavior belongs in a channel module or the shared kernel, not in another account-type conditional. The host composer may render an explicit channel choice only when the resolved policy is `BOTH`.
- When an allowed channel or journey has no platform component yet, the client root records a `platform-gap` (section 6) with owner and expiry and builds its interim flow only from the platform's shared primitives, shared policy resolver, shared auth controller, and generated IAM/messaging SDK ports. An application-local credential form with its own transport, token store, refresh loop, or copied policy resolver is forbidden even during the gap.

## 3. Settings Center Composition Contract

### 3.1 Platform package matrix

The settings center is a platform capability. Each client root `MUST` render the appbase settings center for its architecture and contribute application entries into it.

| Client root | Required settings packages |
| --- | --- |
| PC / pad React | `@sdkwork/settings-pc-react` with `@sdkwork/settings-core` |
| H5 / Capacitor React | `@sdkwork/settings-mobile-react` with `@sdkwork/settings-core` |
| Mini program | `@sdkwork/settings-mini-program` with `@sdkwork/settings-core` |
| Flutter mobile | `sdkwork_settings_flutter` |
| HarmonyOS / uni-app x | no appbase renderer today; the root `MUST` record the platform gap (section 6) and `MUST NOT` fork the catalog or storage contract locally |

### 3.2 Composition shape

```text
settings-core catalog (default groups/sections + application definitions)
  -> application settings runtime (store + validation + layered values)
  -> per-architecture settings center renderer (SdkworkSettingsMobile / settings-pc-react / mini program / Flutter)
  -> slots (application widgets inside a platform-rendered section) + onAction (business commands)
```

Rules:

- The application `MUST` build its catalog by extending the platform default catalog (`createDefaultSdkworkSettingsCatalog()`), adding only its own groups, sections, and settings with stable ids. Replacing the platform catalog with an application-only catalog is a review failure.
- Every application setting `MUST` declare `kind`, `defaultValue`, and presentation keys (`titleKey`/`descriptionKey`) so each platform renderer can draw it without app code. A `custom` setting `MUST` pair with a slot; it `MUST NOT` ship an app-private control replacement.
- Application behavior behind a row (open membership, clear cache, sign out, export data) `MUST` be an `action` setting handled by the application's `onAction`; the center renders the row and the application performs the command through its services.
- Storage, validation, dirty-state, save mode (`auto` / `manual`), and reset behavior come from `settings-core`. An application-local settings store, storage key scheme, or value validator is forbidden.
- Localization comes from the platform message catalog plus application keys under the application's i18n namespace (`I18N_SPEC.md`). Hardcoded user-facing strings in a settings screen are forbidden.
- Theme and language controls are platform sections (`appearance`, `language`). An application `MUST NOT` re-implement them as bespoke toggles, and `MUST NOT` keep a second theme preference store beside the platform one.
- The settings center `MUST` be reachable from every client root's account surface (`我的` / profile hub) and, where the architecture has a settings route, from a declared route contribution. A settings screen that is not the platform center is a review failure.
- The settings center `MUST` be full-bleed on mobile roots (`APP_MOBILE_REACT_UI_SPEC.md` section 5) and follow `ICON_SPEC.md` for its row glyphs; these are presentation rules applied to the platform renderer, not a reason to fork it.

## 4. The Block Contract (cross-client reuse)

Every application root declares its identity and settings composition once in `specs/app-capabilities.spec.json`:

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.app-capabilities",
  "application": "sdkwork-agents",
  "clients": {
    "h5": {
      "root": "apps/sdkwork-agents-h5",
      "identity": {
        "package": "@sdkwork/iam-h5-auth",
        "runtimePackage": "@sdkwork/iam-runtime",
        "status": "compliant"
      },
      "settings": {
        "package": "@sdkwork/settings-mobile-react",
        "corePackage": "@sdkwork/settings-core",
        "status": "in-progress",
        "gap": "bespoke settings screen still owns theme/language/session rows",
        "owner": "agents client team",
        "targetMilestone": "M4"
      }
    }
  }
}
```

Rules:

- The declaration is the single cross-client source for which platform package each root mounts. A client root whose package differs from its declaration is a review failure.
- `identity.package` and `settings.package` `MUST` equal the architecture matrix in sections 2.1 and 3.1.
- `status` is one of `compliant`, `in-progress`, or `platform-gap`:
  - `compliant` — the root mounts the platform package and its package manifest declares it; no app-local re-implementation remains;
  - `in-progress` — the root still has application-local code for that capability; the entry `MUST` carry `gap`, `owner`, and `targetMilestone`;
  - `platform-gap` — the architecture has no platform package yet; the entry `MUST` carry `gap`, `owner`, and `expiry`, and the root `MUST` keep its interim surface isolated in the shell adapter so the platform swap stays local.
- Capability packages expose descriptors (settings definitions, slot content, action ids) through their public exports; the shell/bootstrap adapter converts them into the platform catalog. A capability package `MUST NOT` import a platform auth or settings package directly.
- Dependency direction: capability packages → application core ports; shell/bootstrap adapter → platform packages; application root `package.json` declares the platform dependencies. Importing a platform package from a feature package is a composition violation.
- The block contract is architecture-neutral by construction: the same declared section ids, setting ids, action ids, and slot names must resolve on every client root that ships the capability. Only the rendering adapter differs.

## 5. Verification

| Check | Evidence |
| --- | --- |
| Declaration completeness | `node ../sdkwork-specs/tools/check-app-platform-composition.mjs --root .` passes: every client root declares identity and settings, the packages match the architecture matrix, and each `compliant` package appears in that root's dependency manifest. |
| No local re-implementation | For a `compliant` root, the scan finds no application-local credential form (password/verification-code inputs) and no bespoke appearance/language control block; findings for `in-progress` roots are reported through the declared gap instead of being silently accepted. |
| Identity wiring | Tests prove the AuthGate follows platform session state, logout clears platform-owned tokens/context/caches, and login-context continuation uses the platform protocol. |
| Settings wiring | Tests prove the center renders the platform catalog (default + application sections), a value change saves through the platform runtime store, an `action` row dispatches the application command, and slots render inside the platform section. |
| Cross-client reuse | The same section/setting/action ids resolve on every client root that ships the capability; a platform renderer swap does not change the declaration. |

## 6. Migration And Deviation

- A root may ship `in-progress` or `platform-gap` entries only with `gap`, `owner`, and `targetMilestone` (or `expiry` for a platform gap). An entry without them fails the gate.
- Migration order: declare the composition, wire the platform identity surface, move settings sections into the platform catalog, delete the application-local screen, then flip `status` to `compliant` in the same change that removes the last local code.
- A deviation that keeps an application-local surface after the platform package exists `MUST` be recorded with an expiry and reviewed as a security or architecture exception (`SECURITY_SPEC.md`, `GOVERNANCE_SPEC.md`).

## 7. Acceptance Checklist

- [ ] `specs/app-capabilities.spec.json` declares every client root with the matrix-mandated identity and settings packages.
- [ ] No application-local login, registration, verification, OAuth, or password-reset form exists; the AuthGate renders or redirects to the platform surface.
- [ ] Tokens, refresh, session recovery, context selection, and logout are platform-owned.
- [ ] The settings center is the platform renderer over a catalog that extends the platform defaults.
- [ ] Application settings are catalog definitions plus slots/actions; no application-local settings store, validator, theme, or language control remains.
- [ ] Every client root reaches the settings center from its account surface and declares its settings route where the architecture has one.
- [ ] Capability packages do not import platform auth/settings packages; adapters live in shell/bootstrap.
- [ ] `check-app-platform-composition.mjs --root .` passes, and every `in-progress`/`platform-gap` entry carries its gap, owner, and milestone or expiry.
