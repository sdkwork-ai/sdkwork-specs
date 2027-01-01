# OEM Deployment Binding Standard

- Version: 1.6
- Scope: OEM and white-label deployment bindings for one source tree — binding declaration,
  selection, environment composition, per-OEM deploy applications and public application access
  tokens, per-OEM registration/token servers and databases, domain formulas, staged onboarding,
  release isolation, gates, and the new customer runbook
- Related: `ENVIRONMENT_SPEC.md` §5.1, `SOURCE_CONFIG_SPEC.md` §5, `APP_ACCESS_TOKEN_SPEC.md` §2-§6,
  `OEM_SURFACE_CONFIG_SPEC.md`,
  `OEM_NATIVE_IDENTITY_SPEC.md`,
  and §8.9, `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §14.3, `APPLICATION_IDENTITY_SPEC.md` §4.1,
  `APP_RUNTIME_TOPOLOGY_SPEC.md`, `OEM_BRANDING_SPEC.md`, `BROWSER_RUNTIME_ENV_SPEC.md`,
  `SECURITY_SPEC.md`, `DEPLOYMENT_SPEC.md`

This standard defines how one application repository serves several OEM customers without sharing a
brand, a public API origin, a deploy application, a public application access token, a token-issuing
IAM server, or a deployment database between them. It is the deployment half of white-label: the
release-brand half (installed identity, update feed, artifact prefix, installer copy) is owned by
`OEM_BRANDING_SPEC.md`.

## 0. Quick Reference

| Question | Rule |
| --- | --- |
| Is OEM a profile-id segment? | No. Profile ids stay `<deployment-profile>.<environment>`; OEM is a selected binding layered on top |
| Where is an OEM declared? | `etc/oem/<key>/oem.json`, listed in `etc/oem/oem.catalog.json` |
| How many OEMs ship in one build? | One. The selected binding is recorded in the resolved profile and the release artifact |
| What selects an OEM? | Only `--oem-domain <domain>` or `SDKWORK_OEM_DOMAIN`; a binding key is provenance, never a CLI or environment selector |
| What differs per OEM? | Brand copy, public domains, API/Deploy/IAM origins, tenant/organization, cluster/database profile, capability set (modules/features), per-OEM seed data, per-surface deploy-application anchors, the public token, and the derived native application id |
| What is an OEM's installed native application id? | Derived from `brand.primaryDomain` by `OEM_NATIVE_IDENTITY_SPEC.md` (`birdcoder.com` → `com.birdcoder`, with per-platform projections); the binding `MUST NOT` declare it, the resolved profile emits `SDKWORK_OEM_NATIVE_APP_ID`, and the catalog set refuses two bindings deriving the same or dot-overlapping id |
| What is shared? | The source tree, profile ids, runtime carrier file names, surface ids, runtime targets, and the token claim shape |
| How is the selected OEM proved? | The resolved topology profile records the selected domain, the provenance key in `SDKWORK_OEM`, and the binding digest; the materializers and gates refuse a foreign binding |
| What is the OEM host formula? | Role label + `{envSuffix}` over the registrable base domain: `api[-dev|-test|-staging|-demo].<base>`, `admin{envSuffix}.<base>`, `h5{envSuffix}.<base>`, `mp{envSuffix}.<base>`, `app{envSuffix}.<base>` |
| Can a binding exist before registration? | Yes, as a staged binding (`release: { "enabled": false }`); it may omit anchors and domains, and it can never be release-selected |
| Which API origin wins in a cloud browser build? | The selected binding's `environments.<environment>.apiBaseUrl`; the shared `config/browser/runtime-env.<profile>.json` is the default-brand source only |
| How does a customer's own domain become trusted? | `brand.domainClass: "customer-managed"` — a registrable domain outside the framework registry, declared by the binding and kept out of `etc/brand-domains.json`; CORS, certificates, gateway hosts and browser API bases derive from that one declaration (§2.3, `CORS_SPEC.md` §5.2) |

## 1. Identity Model

- An **OEM binding** is the deployment identity of one customer: the display brand, the public domain
  family, the API gateway origin family, the Deploy and IAM servers that register and issue
  credentials, the tenant/organization, the deployment cluster and database profile reference, and
  one deploy-application anchor per client surface.
- An **application family** is the repository identity owned by `agent.app.config.json`
  (`app.key`, app type, runtime family, surface roots). The OEM binding `MUST NOT` change the
  application family, a profile id, a surface id, a runtime target, or the token claim vocabulary.
- A **profile id** is always `<deployment-profile>.<environment>` with exactly two segments
  (`ENVIRONMENT_SPEC.md` §5.1). An OEM `MUST NOT` add a third segment, a runtime-carrier
  file-name suffix, or a
  second profile vocabulary. Multi-OEM support is a binding selection, not a profile dimension.
  OEM-scoped configuration files are a separate build-input layer and are required to be named
  with the OEM domain by `OEM_SURFACE_CONFIG_SPEC.md`; they never change a profile id or a
  runtime carrier name.
- A public application access token `MUST` identify one OEM by its `app_id`/`aud`: each OEM has its
  own deploy application anchors, so the existing claims already isolate the OEM. A token `MUST NOT`
  add an `oem` claim or otherwise change the token format; a token whose `app_id` is another OEM's
  anchor is a foreign credential and fails materialization and every gate.
- The deployment database is not a client-facing value. An OEM binding carries a non-secret
  `cluster.databaseProfileRef` naming the OEM cluster's database profile; it `MUST NOT` carry a
  database URL, username, password, or any other secret value.

## 2. Declaration

```text
etc/oem/oem.catalog.json
etc/oem/<key>/oem.json
```

Machine schema: `schemas/sdkwork.oem.catalog.schema.v1.json` and
`schemas/sdkwork.oem.binding.schema.v1.json`. The loader enforces the same rules and is the
executable authority; the schemas are the published contract for editors and external tooling.

`etc/oem/oem.catalog.json`:

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.oem.catalog",
  "default": "sdkwork",
  "oems": {
    "sdkwork": { "label": "SDKWork", "binding": "sdkwork/oem.json" },
    "acme": { "label": "Acme", "binding": "acme/oem.json" }
  }
}
```

Rules:

- `kind` is exactly `sdkwork.oem.catalog`; `schemaVersion` is `1`.
- OEM keys are lowercase kebab tokens (`^[a-z][a-z0-9-]*$`), unique, and at most 64 characters.
  The key is a technical binding id, not display copy.
- `default` names a declared key. It is the fallback only for non-release authoring or validation
  commands when neither `--oem-domain` nor `SDKWORK_OEM_DOMAIN` selects a binding. Release builds,
  packaging, deployment, and public or signed token generation and refresh require an explicit
  domain. A missing or unknown default fails; there is no silent fallback.
- `binding` is a relative path below `etc/oem/` that resolves to an `oem.json` inside the repository.
  An absolute path, a parent escape, or a missing file fails.
- Every declared binding is loaded and validated as a set. A malformed sibling binding fails the
  catalog, because selection must not be the only thing that validates an OEM.

## 2.1 Brand Domain Family (Normative)

A repository serves one **brand domain family**: the registrable base domains its deployment answers
on, ordered with its own brand first. The family is declared once and every derived surface follows
it, so the shipped default endpoint is the application's own brand rather than whichever base the
framework registry lists first.

```text
etc/brand-domains.json
```

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.brand-domains",
  "primary": "birdcoder.com",
  "bases": ["birdcoder.com", "sdkwork.com", "dtupay.com", "..."],
  "environments": { "development": { "primary": "sdkwork.com" } }
}
```

Machine schema: `schemas/sdkwork.brand-domains.schema.v1.json`.

Rules:

- `primary` is the repository's own registrable base domain and `MUST` appear in `bases`. `bases`
  lists every base domain the deployment serves, without duplicates.
- Every base domain `MUST` be registered in the framework registry
  (`APP_RUNTIME_TOPOLOGY_NAMING.md` §9.3 and `tools/webserver/host-registry.mjs`
  `DEFAULT_PRODUCT_BASE_DOMAINS`). A brand-new registrable base in the brand family is a framework
  change — the nginx/certificate registry resolves it — not a repository-local edit. A repository
  `MUST NOT` introduce a brand-family base by declaring it here.
- This file does not govern customer-managed host aliases. A deployment `MAY` declare an
  out-of-family domain in its `cloudPublicHosts` / `deploy.yaml`; the host is validated by W24 and
  covered by `CERTIFICATE_SPEC.md` §3.4, is not a brand-family member, and `MUST NOT` be listed in
  `bases`.
- `environments.<lifecycle>.primary`, when declared, overrides the primary for that lifecycle only;
  the family membership does not change. This is how a deployment keeps a tier on another brand's
  base while every other lifecycle leads with its own.
- Derived surfaces `MUST` order the family primary-first, then declaration order:
  `environments.<environment>.cloudApiBaseUrl` in the deployment index, `cloudPublicHosts`
  `httpHosts` families in `specs/topology.spec.json`, and the runtime documents materialized from
  them. An unauthorized carrier that repeats the family in another order is a defect.
- The family is the **domain** authority; the selected OEM binding (§3, §5) remains the **server**
  authority — per-lifecycle `apiBaseUrl`, `deployBaseUrl`, `iamBaseUrl`, tenant, and anchors. A
  binding's `brand.primaryDomain` and every binding `apiBaseUrl` base `MUST` belong to the family.
- The file is optional: a repository without it keeps the framework order unchanged. Adding it
  `MUST NOT` change profile ids, file names, or the family membership patch.

Verification:

- `tools/align-brand-domains.mjs --root <repository> --write` rewrites the deployment index's
  `cloudApiBaseUrl` family and the topology host families to the declared order; membership is
  never changed.
- `tools/check-brand-domains.mjs --root <repository>` (`check:brand-domains`) validates the
  registry, reports every surface that is not aligned, refuses a topology host on an unregistered
  base, and keeps every `etc/oem` binding inside the family. It exits 0 as skipped when the file is
  absent.

## 2.2 OEM Capability And Directory Contract (Normative)

OEM support is a **capability**, and every repository declares which side of it it is on. The
declaration is the directory itself: a repository that ships `etc/oem/oem.catalog.json` is an
OEM-hosting application root; one that does not is a single-identity installation; a platform module
is infrastructure and never hosts per-customer bindings.

| Capability class | Which repositories | Contract |
| --- | --- | --- |
| **OEM-hosting** | Application roots that sell or white-label to more than one brand (PC/H5/desktop/mobile/mini-program surfaces plus a Deploy/IAM cluster per customer) | MUST carry the catalog and one binding per customer; every customer domain, tenant, cluster and anchor comes from the binding (§3); the release build selects exactly one binding (§4) |
| **Single-identity** | Application roots served under one brand only | MUST NOT carry a catalog; MUST NOT hard-code another OEM's brand, domain, tenant, or anchor; the selected OEM (when the deployment runs in an OEM cluster) reaches it through the resolved profile environment (§5) |
| **Infrastructure** | Platform modules (gateway, webserver, IAM, database, framework, SDK/tooling) | MUST NOT carry a per-customer catalog; consumes the materialized deployment environment's selected domain, origins, tenant, and provenance (`SDKWORK_OEM_DOMAIN`, `SDKWORK_OEM*`) and derives its own surfaces from it, never from a repository constant; `SDKWORK_OEM` is provenance, never a CLI or environment selector |

### 2.2.1 Directory Contract

```text
etc/oem/
  oem.catalog.json          # the capability declaration: default + every customer key
  README.md                 # developer note; required once two bindings share a databaseProfileRef
  <key>/oem.json            # exactly one binding per customer; directory name == key
```

- `oem.catalog.json` is the **only** capability switch: its presence enables OEM, its absence keeps
  the single-identity behavior. Adding it `MUST NOT` change an existing profile byte except the
  documented OEM keys (§5).
- Every `etc/oem/<key>/oem.json` `MUST` be catalogued. A directory that is not referenced, or a
  catalog entry whose file is missing, fails `check-oem-binding-standard.mjs`; removing a customer
  removes both the catalog entry and its directory in one change.
- An empty `label` is refused; `default` MUST name a declared key.
- No OEM dimension may leak into identity: no per-OEM profile id, file name, suffix, surface id,
  runtime target, crate, or package name (§1).
- A staged binding (`release.enabled=false`) is a complete declaration of brand, customer domain,
  lifecycle origins, and domain plan; it is reported by `--all` and can never be release-selected.

### 2.2.2 One Declaration, Many Derived Surfaces

An OEM customer is onboarded by **one declaration** (`etc/oem/<key>/oem.json`), and every
derived surface follows it. Duplicating an OEM value in a shared layer is a defect.

| Derived surface | Authority | Consumer |
| --- | --- | --- |
| API/Deploy/IAM origins and tenant | `environments.<environment>.*` | topology composition (§5), browser runtime documents |
| Browser API base family | `environments.<environment>.apiBaseUrl` | cloud browser build (`BROWSER_RUNTIME_ENV_SPEC.md`) |
| Console/app entry hosts | `surfaces.<id>.primaryDomain`, `brand.domainPattern` | topology `cloudPublicHosts`, nginx `server_name`, certificates |
| Public host family | `environments.<environment>.publicHosts`, `brand.primaryDomain` | gateway `allowedHosts`, CORS origin family (`CORS_SPEC.md` §5.2), certificates (`CERTIFICATE_SPEC.md` §3.4) |
| Brand copy and identity | `brand.*`, digest | release branding (`OEM_BRANDING_SPEC.md`), resolved profile provenance (`SDKWORK_OEM*` values; never selection inputs) |
| Native application id (Android `applicationId`, iOS/macOS bundle id, HarmonyOS `bundleName`, Windows/Linux desktop ids) | `brand.primaryDomain` via `OEM_NATIVE_IDENTITY_SPEC.md` | installed packaging lanes, Flutter build record `nativeAppId`, resolved profile `SDKWORK_OEM_NATIVE_APP_ID` |
| Public credential | surface anchors + tenant/org | deploy applications and the token matrix (`APP_ACCESS_TOKEN_SPEC.md`) |
| Cluster and database profile | `cluster.*` | developer runbook, deployment bundle; never a URL or secret |

### 2.2.3 Verification

- `tools/check-oem-binding-standard.mjs --root <repository> --all [--require-materialized]` is the
  per-repository release gate (§9).
- `tools/audit-oem-workspace.mjs --workspace <root>` is the workspace regression audit: it
  classifies every checkout, validates each OEM-hosting directory as one set (catalog, bindings,
  brand family, customer-managed domains), reports single-identity application roots, and flags an
  infrastructure module that carries a catalog. It is advisory by default; `--strict` fails on
  errors so a CI lane can adopt it, and `check:oem-workspace` / `check:oem-workspace:strict` are the
  canonical scripts.

## 2.3 Domain Classes And Customer-Managed OEM Domains (Normative)

A customer's registrable domain is **customer data**, not a framework constant. A new OEM customer
`MUST NOT` require a framework base-domain release, a registry edit, or a fleet re-derivation.

`brand.domainClass` declares which class a binding belongs to:

| `brand.domainClass` | Meaning | Rules |
| --- | --- | --- |
| `family` (default) | A base domain the framework registry knows (`APP_RUNTIME_TOPOLOGY_NAMING.md` §9.3) | `primaryDomain` belongs to `etc/brand-domains.json`; a default binding leads with the family primary; the console-host pattern and the registered sub-domain rule apply |
| `customer-managed` | The OEM customer's own registrable domain, unknown to the framework registry | Exactly two labels; declared by the binding, never listed in `etc/brand-domains.json`; every lifecycle declares `publicHosts` with at least one host on that base; its API/Deploy/IAM origins stay on that base; developers register it as a customer-managed host |

Rules for a customer-managed binding:

- Every lifecycle `MUST` declare `apiBaseUrl` on `https://api[-dev|-test|-staging|-demo].<primaryDomain>`
  and at least one `publicHosts` host on `<primaryDomain>`. The loader refuses a binding that mixes
  the customer domain into another base, because that is a family binding in disguise.
- The domain `MUST NOT` be added to `etc/brand-domains.json` `bases` and `MUST NOT` be registered in
  `tools/webserver/host-registry.mjs`. Both gates refuse it: the family registry is the closed
  product-domain set, not a customer list.
- Its derived surfaces follow §2.2.2 without further configuration: `CORS_SPEC.md` §5.2 trusts the
  apex plus `*.`/`**.` host wildcards of the declared family, `CERTIFICATE_SPEC.md` §3.4 covers the
  customer hosts, and the gateway `allowedHosts` / topology `cloudPublicHosts` carry the declared
  hosts.
- The `default` binding `MAY` be customer-managed (a pure white-label installation). A repository
  that also orders a family keeps `etc/brand-domains.json` for that family; the two authorities do
  not contradict each other.
- A domain that later joins the framework registry becomes a `family` binding in the release that
  registers it; until then it stays customer-managed.

## 2.4 Local OEM Developer Profiles

An OEM-hosting application `MAY` ship a local developer profile so an engineer can preview one
customer binding against local servers without a release build. The convention keeps it out of the
deployment matrix:

```text
apps/<app>/config/browser/runtime-env.cloud.oem-<key>.json   # or etc/browser/
```

- The file name uses the key of a declared binding; it is a **developer aid**, not a deployment
  profile. The profile id inside it (`cloud.oem-<key>`) `MUST NOT` be added to
  `etc/client-env.materialization.json` `profiles`, to a release lane, or to a build matrix, and the
  ten lifecycle profiles stay the only buildable matrix (`ENVIRONMENT_SPEC.md` §5.1).
- Its `environments.<environment>.apiBaseUrl` `MUST` be the selected binding's origin, so the
  preview exercises the same API edge the customer deployment uses.
- The repository `MUST` document the explicit developer command (for example
  `pnpm dev:cloud -- --profile cloud.oem-dev --oem-domain birdcoder.com`) and the production
  command shape (for example `pnpm prod -- --oem-domain birdcoder.com`) in its README, and a
  release build `MUST` refuse the local developer profile id. `--profile` chooses the local
  developer profile; `--oem-domain` is the only binding selector.
- The workspace audit (`tools/audit-oem-workspace.mjs`) and the browser audit treat this filename as
  a documented developer profile, not as legacy baggage; any other non-matrix
  `runtime-env.*.json` remains a legacy-carrier finding.

## 2.5 Continuous OEM Brand And Domain Onboarding (Normative)

Onboarding a new OEM brand or domain is **a local declaration**, never a framework registry edit and
never a fleet-wide re-derivation. The platform registry (`APP_RUNTIME_TOPOLOGY_NAMING.md` §9.3) stays
the closed set of SDKWork-managed product brands; an unlimited number of OEM customer domains live
beside it in the deployment that serves them.

### 2.5.1 The three declarations

| Declaration | Location | Carries |
| --- | --- | --- |
| Product family | `etc/brand-domains.json` `bases` | the registered SDKWork product bases this repository serves (ordering/primary) |
| Customer-managed bases | `etc/brand-domains.json` `customerManaged` | the OEM customer domains this repository deploys, each an exactly-two-label registrable domain that is **not** in the framework registry |
| Customer binding | `etc/oem/<key>/oem.json` | one customer's brand, `primaryDomain` (`domainClass: customer-managed`), lifecycle `publicHosts` and API/Deploy/IAM origins, tenant, cluster, anchors |

`customerManaged` is optional; a repository that declares it is the complete, self-contained
onboarding declaration for those domains. A binding whose customer-managed `primaryDomain` is not
declared there fails `check-brand-domains.mjs` and `check-oem-binding-standard.mjs`, so an OEM domain
cannot be introduced by editing one file while the rest of the deployment is unaware.

### 2.5.2 Effective family and derivation

For a module, the **effective domain family** is the registered `bases` of its
`etc/brand-domains.json` (or the framework default when the file is absent) plus its declared
`customerManaged` bases. Every derived surface follows that one family:

| Surface | Derivation |
| --- | --- |
| CORS browser origin family | registered bases via the §5 pattern/§5.1 rule; customer bases as the §5.2 deployment-managed family (apex + `*.`/`**.`, https-only in production) |
| Gateway `allowedHosts`, topology `cloudPublicHosts` | every declared host of the family; customer hosts are deployment-managed, not console-pattern members |
| Certificates | `CERTIFICATE_SPEC.md` §3.4 customer-managed coverage per declared host |
| Browser cloud API base (authored default sources) | the registered `bases` family; a customer build (`--oem-domain <domain>`) rewrites it to the domain-selected binding's `apiBaseUrl` (`BROWSER_RUNTIME_ENV_SPEC.md` §3) |
| Deploy/IAM origins, tenant, cluster, anchors | the selected binding exactly (§3, §5) |

The framework registry never gains a customer domain, so onboarding customer N+1 changes no other
customer, no other module, and no framework constant.

### 2.5.3 Onboarding runbook (repeatable)

1. **Declare the customer bases locally.** Add the customer's registrable domains to
   `etc/brand-domains.json` `customerManaged` (create the file with `primary`/`bases` when absent).
2. **Declare the customer binding.** `pnpm workflow:oem:new --key <key> --primary-domain <domain>
   ...`, then set `brand.domainClass: "customer-managed"`. The binding stays staged
   (`release.enabled=false`) until registration.
3. **Declare its public hosts and CORS family.** Add the customer hosts to the
   deployment index `environments.<environment>.publicHosts` (the deployment-managed
   host declaration). The gateway deployment's CORS carriers then materialize the
   apex plus `*.`/`**.` host wildcards, and both the edge policy and the embedded
   pipeline evaluate the same entry list (`CORS_SPEC.md` §5.2.1); production stays
   HTTPS-only. No CORS code or per-host enumeration edit is involved.
4. **Register and materialize.** Run the registration lanes per lifecycle
   (`register-module.mjs --oem-domain <domain>`), record the returned anchors, set
   `release.enabled: true`, then
   `node <sdkwork-specs>/tools/materialize-topology-env.mjs --root . --oem-domain <domain>` and
   `node <sdkwork-specs>/tools/materialize-client-env.mjs --root . --oem-domain <domain>` for
   every profile.
5. **Verify.** `check-oem-binding-standard.mjs --all --require-materialized`,
   `check-brand-domains.mjs --root .`, both token gates, and
   `audit-oem-workspace.mjs --workspace <root> --strict`. A release build selects exactly one
   binding (§4).
6. **Repeat.** The next customer repeats steps 1-5; no registry edit, no other repository change,
   no fleet migration.

### 2.5.4 Boundaries

- A customer-managed base `MUST` be a registrable two-label domain. It `MUST NOT` be a bare label, an
  IP address, a wildcard, a loopback host, or a framework-registered base.
- Declaring a domain does not trust an arbitrary third party: the domain must also be declared by a
  binding and as a deployment public host, and the gates fail a half-declared tree.
- A domain that later becomes an SDKWork-managed product brand moves from `customerManaged` to
  `bases` in one release; until then it stays customer-managed.

## 3. Binding Schema

`etc/oem/<key>/oem.json`:

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.oem.binding",
  "key": "acme",
  "release": { "enabled": true },
  "brand": {
    "displayName": "Acme Workspace",
    "displayNames": { "en-US": "Acme Workspace", "zh-CN": "Acme 工作台" },
    "vendorName": "Acme",
    "vendorNames": { "en-US": "Acme", "zh-CN": "Acme" },
    "primaryDomain": "acme.dev",
    "domainSuffix": "acme.dev",
    "domainPattern": "{slug}.{env}.{suffix}"
  },
  "cluster": {
    "id": "acme-cloud-production",
    "databaseProfileRef": "SDKWORK_OEM_ACME_DATABASE_PROFILE",
    "tokenIssuer": {
      "kind": "sdkwork-iam",
      "service": "sdkwork-iam",
      "appAccessTokenPath": "/app/v3/api/iam/app_access_tokens"
    }
  },
  "capabilities": {
    "modules": ["iam-kernel", "iam-application-registry", "apps", "ops", "acme"],
    "features": ["persona.developer", "oauth.scan-login"]
  },
  "environments": {
    "development": {
      "apiBaseUrl": "https://api-dev.acme.dev",
      "deployBaseUrl": "https://deploy-dev.acme.dev",
      "iamBaseUrl": "https://iam-dev.acme.dev",
      "tenantId": "200001",
      "organizationId": "0",
      "publicHosts": ["acme.dev"]
    },
    "test": { "...": "..." },
    "staging": { "...": "..." },
    "demo": { "...": "..." },
    "production": {
      "apiBaseUrl": "https://api.acme.dev",
      "deployBaseUrl": "https://deploy.acme.dev",
      "iamBaseUrl": "https://iam.acme.dev",
      "tenantId": "200001",
      "organizationId": "0",
      "publicHosts": ["acme.dev"]
    }
  },
  "repository": {
    "deployApplicationId": "391000000000000001",
    "deployApplicationUuid": "00000000-0000-7000-8000-000000000001"
  },
  "surfaces": {
    "acme-console-pc": {
      "deployApplicationId": "391000000000000001",
      "deployApplicationUuid": "00000000-0000-7000-8000-000000000001",
      "primaryDomain": "admin{envSuffix}.{suffix}"
    },
    "acme-console-h5": {
      "deployApplicationId": "391000000000000002",
      "deployApplicationUuid": "00000000-0000-7000-8000-000000000002",
      "primaryDomain": "h5{envSuffix}.{suffix}"
    }
  },
  "tokens": {
    "permissionScope": ["iam:self"],
    "ownershipScope": "TENANT"
  }
}
```

Rules:

- `key` equals the catalog key and the directory name.
- `brand.displayName`, `brand.vendorName`, and `brand.primaryDomain` are non-empty. The binding
  `MUST NOT` carry images, icon paths, executable names, installer copy, an artifact prefix, a home
  directory, a release repository, or an installed application id; those belong to
  `OEM_BRANDING_SPEC.md` §1/§7. The installed native application id is derived from
  `brand.primaryDomain` by `OEM_NATIVE_IDENTITY_SPEC.md`; it is a projection, not a binding field,
  and a binding that adds one fails schema validation.
- `brand.displayNames` and `brand.vendorNames` are optional per-locale maps (`<locale>` →
  non-empty localized name) that let one brand present a localized name per console locale. A locale
  key is `ll` or `ll-CC` (for example `en-US`, `zh-CN`); an empty value or malformed locale key is
  refused. When present they extend the base `displayName`/`vendorName`, which stay the default and
  fallback name; when absent the brand is single-language and only the base name is emitted.
- `brand.primaryDomain` is the OEM's registrable base domain and `MUST` be exactly two labels
  (`<name>.<tld>`, for example `birdcoder.com`). Role and lifecycle labels are prefixed to it; the
  platform host registry derives the base domain from the last two labels, so a three-label
  "base" domain would make `api.<base>` disagree with the gateway role host.
- `brand.domainSuffix` and `brand.domainPattern` produce installation domains. The pattern supports
  `{env}` (full lifecycle name), `{envSuffix}` (`-dev`/`-test`/`-staging`/`-demo`/empty), `{slug}`,
  `{app}`, `{brand}`, and `{suffix}`. A missing pattern defaults to `{slug}.{env}.{suffix}`; a
  missing suffix defaults to the primary domain. `{envSuffix}` is the only lifecycle token that
  yields the canonical `admin`/`admin-dev` host pair; `{env}` yields `admin.production` style hosts
  and is intended for namespaced installation domains, not public entry hosts.
- The recommended public entry formula is a role label plus `{envSuffix}`:
  `admin{envSuffix}.{suffix}` for the admin console, `h5{envSuffix}.{suffix}` for the H5 surface,
  `mp{envSuffix}.{suffix}` for the mini program, `app{envSuffix}.{suffix}` for an developer app.
  A surface's `primaryDomain` states its own formula; the expanded values are emitted per profile.
- `cluster.id` is a non-empty technical cluster id. `cluster.databaseProfileRef` is a reference
  name (an environment variable, secret-manager key, or deployment profile id), never a URL or a
  credential. Two OEMs `MUST NOT` share a `databaseProfileRef` unless both declare
  `cluster.shared: true` and the reason is documented in `etc/oem/README.md`.
- `cluster.tokenIssuer.kind` is `sdkwork-iam`. `service` names the IAM service; `appAccessTokenPath`
  is the canonical `appAccessTokens.create` route. A future issuer kind is a schema change.
- `capabilities` is optional and declares the OEM's product capability set so one source tree can
  initialize different data for different customers (`DATABASE_FRAMEWORK_SPEC.md` §8.5). It is an
  object with optional `modules` (IAM module ids, lowercase kebab-case tokens) and `features`
  (dotted/kebab-case feature tokens). Both arrays `MUST` be unique, non-empty when declared, and
  contain no secrets, SQL, or executable code. `modules` selects the IAM module catalog an OEM
  deployment materializes (its dependency closure is included; `iam-kernel` is mandatory when the
  array is declared); an absent or empty `modules` array inherits the repository's default enabled
  module set. `features` declares capability flags consumed by database seed scripts
  (`feature:<id>`) and runtime feature gates; a capability-gated seed script runs only when the
  selected binding declares the required capability. Capabilities are provenance of the selected
  binding and `MUST NOT` be used as a credential, token claim, or second permission authority.
- `environments` carries every lifecycle the repository supports; an OEM that ships production
  `MUST` declare all five (`development`, `test`, `staging`, `demo`, `production`) so the canonical
  ten-profile matrix stays complete. `apiBaseUrl`, `deployBaseUrl`, and `iamBaseUrl` are absolute
  HTTPS origins except `development`, where `apiBaseUrl` `MAY` be a loopback origin for local
  development only. `standalone` profiles keep the canonical same-origin `/`; the binding's
  `apiBaseUrl` is the cloud API origin, not a standalone host. `tenantId` and `organizationId` are
  decimal strings; `organizationId` is `0` for a tenant-level binding.
- Every non-development `apiBaseUrl` `MUST` use the platform gateway role host
  `api[-dev|-test|-staging|-demo].<base-domain>`, and its lifecycle suffix `MUST` match the
  environment: `api-dev` for development, `api-test` for test, `api-staging` for staging,
  `api-demo` for demo, and bare `api` for production. A production profile that points at an
  `api-dev` host, or a test profile that points at the bare production host, fails the binding
  loader, so a profile can never leak across lifecycles.
- `deployBaseUrl` and `iamBaseUrl` name the OEM's own Deploy and IAM servers. They `MUST` be
  reachable by the customer's developers and `MUST NOT` point at another OEM's installation. The
  binding does not duplicate the platform API origin into them; an OEM that colocates all three
  may use the same host only when that host actually serves all three roles.
- `publicHosts` enumerates the complete base-domain family the OEM serves. Every host is a DNS
  hostname; wildcards, ports, paths, and userinfo are refused.
- `repository` records the repository-level deploy application (the anchor the PC surface uses when
  the repository-root manifest is that surface). It is optional only when no surface consumes the
  base anchor.
- `surfaces` is keyed by the surface id declared in `etc/client-env.materialization.json`. Every
  surface that declares an `accessToken` `MUST` have an anchor once the binding is release-enabled.
  A binding `MUST NOT` declare a surface the materialization does not declare, because that would
  create a credential no build consumes.
- `deployApplicationId` is the decimal deploy-application id (`deploy_app.id`), the anchor.
  `deployApplicationUuid` is the addressable uuid, recorded for developer bookkeeping. An anchor is
  never synthesized from the slug and never substitutes the uuid.
- `primaryDomain` is optional per surface; it defaults to the expanded `brand.domainPattern`.
  It may use `{envSuffix}` so one formula yields the canonical `admin`/`admin-dev` pair.
  Installation and entry domains are tenant-unique: two OEMs, or two surfaces of one OEM, `MUST NOT`
  resolve to one domain in the same lifecycle. The loader expands every surface domain for every
  lifecycle and refuses a duplicate. The one exception is two surfaces that both declare
  `coHosted: true` in `etc/client-env.materialization.json` (an adaptive PC/H5 ingress): they keep
  distinct anchors, tokens, and config files but may share the expanded entry host
  (`OEM_SURFACE_CONFIG_SPEC.md` §4).
- `tokens.permissionScope` and `tokens.ownershipScope` are declarations checked against
  `etc/client-env.materialization.json` and the manifest; they are not a second permission authority.
- `release.enabled` distinguishes a shippable binding from a staged draft. `true` (or an absent
  `release` block) means the binding is release-enabled: it `MUST` declare at least one surface,
  every token-bearing surface `MUST` have an anchor, and `repository.deployApplicationId` is
  required when a surface consumes the base anchor. `false` marks a **staged binding**: it may be
  authored before the customer's deploy applications, domains, or developer credentials exist, it
  may omit `surfaces` and `repository`, and any anchor it does declare is still validated — a
  synthesized or borrowed anchor is refused. A staged binding can never be selected for a release
  build or a release gate, and materializing it must not be presented as a shippable profile.

## 4. Selection

Selection precedence, highest first:

1. the explicit `--oem-domain <domain>` command option;
2. the process environment `SDKWORK_OEM_DOMAIN`;
3. the catalog `default`, only for non-release authoring or validation commands that did not
   request a domain.

Rules:

- The domain is the only user-facing OEM selection input. It is normalized and `MUST` equal exactly
  one binding's normalized `brand.primaryDomain`; an unknown, empty, malformed, ambiguous, or
  staged-for-release domain fails. A caller that supplied a domain `MUST NOT` fall back to the
  catalog default.
- A release build, packaging, deployment, and public or signed token generation or refresh `MUST`
  receive an explicit domain from levels 1-2 and MUST fail when neither is supplied. The catalog
  default is never a release input. Read-only checks that inspect an existing resolved topology
  profile MAY, when no domain is supplied, read its recorded `SDKWORK_OEM_DOMAIN`; they never select a
  binding from recorded `SDKWORK_OEM`.
- A binding key is an artifact and provenance identifier owned by the catalog,
  `etc/oem/<key>/oem.json`, and resolved profile metadata. It is never a CLI option or environment
  selection input, and there is no key-based compatibility alias.
- `--oem-config <file>` is only `register-module`'s registration JSON override for values such as
  API domain, brand, domain suffix or pattern, and tenant; it does not select an `etc/oem` binding.
  `--key` belongs only to `oem-scaffold` when creating a new catalog key.
- The one-command production release entrypoint `bin/docker-release.sh` `MUST` require the explicit
  CLI option `--oem-domain <domain>`. It `MUST NOT` infer a mutation target from the catalog
  default, the active materialized profile, or an ambient `SDKWORK_OEM_DOMAIN`; lower-level build
  and package lanes may accept the environment form for CI composition.
- A staged binding (`release.enabled=false`) is resolvable for authoring and validation, but every
  build and release gate `MUST` refuse it with the binding key and the reason. Staging is a
  pre-registration state, not a quieter release.
- Materialization, registration, checking, and packaging `MUST` use the same domain resolution
  functions (`tools/oem-binding.mjs`). A second spelling in a script, a dotenv layer, or a workflow
  `env` `MUST NOT` select the binding.
- The resolved profile records `SDKWORK_OEM` (the selected binding key), `SDKWORK_OEM_DOMAIN`, and
  the binding digest as provenance. Consumers compare those values with the domain-selected binding;
  they `MUST NOT` use `SDKWORK_OEM` to select a binding or treat it as an input environment variable.
- When a repository has no `etc/oem/oem.catalog.json`, OEM support is absent and the previous
  single-identity behavior applies unchanged. A repository that adds the catalog opts in; adding it
  `MUST NOT` change any existing profile byte except the documented OEM keys.

## 5. Environment Composition

The topology materializer composes the selected binding as the highest-precedence source layer,
after the repository's topology layers (`SOURCE_CONFIG_SPEC.md` §5):

```text
etc/topology/base.env
etc/topology/environments/<environment>.base.env
etc/topology/<deployment-profile>.base.env
etc/topology/overrides/<profile-id>.env
etc/oem/<key>/oem.json            ← selected binding
---
etc/topology/<profile-id>.env     ← resolved (generated)
```

For `profileId = <deployment-profile>.<environment>` the binding contributes:

| Key | Value |
| --- | --- |
| `SDKWORK_OEM` | the binding key (provenance only; never a selection input) |
| `SDKWORK_OEM_DOMAIN` | the normalized `brand.primaryDomain` (selected-domain provenance) |
| `SDKWORK_OEM_BRAND_NAME` | `brand.displayName` |
| `SDKWORK_OEM_VENDOR_NAME` | `brand.vendorName` |
| `SDKWORK_OEM_BRAND_NAME_<LOCALE>` | each `brand.displayNames` entry, locale upper-cased with `-`→`_` (`zh-CN`→`ZH_CN`) |
| `SDKWORK_OEM_VENDOR_NAME_<LOCALE>` | each `brand.vendorNames` entry, same locale tokenization |
| `SDKWORK_OEM_LOCALES` | the sorted, `;`-joined union of localized name locales when declared |
| `SDKWORK_OEM_PRIMARY_DOMAIN` | `brand.primaryDomain` |
| `SDKWORK_OEM_CLUSTER_ID` | `cluster.id` |
| `SDKWORK_OEM_DATABASE_PROFILE_REF` | `cluster.databaseProfileRef` |
| `SDKWORK_OEM_TOKEN_ISSUER` | `cluster.tokenIssuer.service` |
| `SDKWORK_OEM_TOKEN_PATH` | `cluster.tokenIssuer.appAccessTokenPath` |
| `SDKWORK_OEM_API_BASE_URL` | `environments.<environment>.apiBaseUrl` |
| `SDKWORK_OEM_APPLICATION_BASE_URL` | selected OEM application entry origin (`applicationBaseUrl`, or `https://<publicHosts[0]>` when omitted; cloud profiles) |
| `SDKWORK_OEM_DEPLOY_BASE_URL` | `environments.<environment>.deployBaseUrl` |
| `SDKWORK_OEM_IAM_BASE_URL` | `environments.<environment>.iamBaseUrl` |
| `SDKWORK_OEM_TENANT_ID` | `environments.<environment>.tenantId` |
| `SDKWORK_OEM_ORGANIZATION_ID` | `environments.<environment>.organizationId` |
| `SDKWORK_OEM_OWNERSHIP_SCOPE` | `tokens.ownershipScope` when declared |
| `SDKWORK_OEM_BINDING_SHA256` | lowercase hex SHA-256 of the canonical binding JSON |
| `SDKWORK_DEPLOY_APPLICATION_ID` | `repository.deployApplicationId` |
| `SDKWORK_DEPLOY_APPLICATION_UUID` | `repository.deployApplicationUuid` |
| `SDKWORK_DEPLOY_APPLICATION_ID_<SURFACE>` | `surfaces.<surface>.deployApplicationId` |
| `SDKWORK_DEPLOY_APPLICATION_UUID_<SURFACE>` | `surfaces.<surface>.deployApplicationUuid` |
| `SDKWORK_OEM_SURFACE_<SURFACE>_PRIMARY_DOMAIN` | the surface's installation/entry domain expanded for `<environment>` |
| `SDKWORK_OEM_PUBLIC_HOSTS` | `environments.<environment>.publicHosts` joined with `;` when declared |

Rules:

- The binding layer wins over repository overrides for the keys it owns. A repository override
  `MUST NOT` carry an OEM-owned anchor, API origin, brand, or cluster value; the gate names the key
  and the binding that owns it.
- Each environment MAY declare `applicationBaseUrl`, the OEM's primary browser/application entry
  origin. It is an absolute origin on the binding's base domain; it `MUST` use HTTPS outside
  `development` (`development` may use HTTP and a local port). When omitted, the materializer
  treats `https://<publicHosts[0]>` as the primary entry origin. A binding with no
  `applicationBaseUrl` and no `publicHosts` cannot project application-facing URLs and fails a
  cloud release build instead of inheriting another brand's host.
- The materializer also sets the application's declared API gateway keys
  (`specs/topology.spec.json` `envKeys.apiGatewayBaseUrl`, `envKeys.clientApiGatewayBaseUrl`) to the
  binding's `apiBaseUrl` for `cloud` profiles. `standalone` profiles keep the canonical same-origin
  `/` (`ENVIRONMENT_SPEC.md` §5.1); the binding does not declare a standalone API host.
- For `cloud` profiles the materializer projects `applicationBaseUrl` into every declared
  application-plane topology HTTP URL key (`httpUrlEnv` and `clientHttpEnv` where
  `connectivityPlane=application`) and into the application HTTP URL bindings of every declared
  surface. The generated OEM env file therefore carries both origins: `apiBaseUrl` for
  API/SDK/platform-gateway keys and `applicationBaseUrl` for the browser/application entry. It
  `MUST NOT` leave a repository override from another brand (for example the default brand's
  `router.*` host) in a release profile.
- When an OEM selection is missing, the failing command `MUST` name both the required selection
  (`--oem-domain <domain>` or `SDKWORK_OEM_DOMAIN`) and the generated OEM env configuration that
  must be used: `etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<env|json>`.
  The diagnostic `MUST NOT` suggest editing a shared topology override or the canonical runtime
  carrier as a substitute for selecting the binding.
- The resolved file records `SDKWORK_OEM`, `SDKWORK_OEM_DOMAIN`, and `SDKWORK_OEM_BINDING_SHA256`
  (lowercase hex SHA-256 of the canonical binding JSON). The key and digest are provenance, not
  selection inputs or credentials.
- The client materializer emits the runtime OEM identity as `VITE_SDKWORK_OEM` /
  `VITE_SDKWORK_BRAND_NAME` / `VITE_SDKWORK_VENDOR_NAME` / `VITE_SDKWORK_PRIMARY_DOMAIN` for Vite
  surfaces and `SDKWORK_OEM` / `SDKWORK_BRAND_NAME` / `SDKWORK_VENDOR_NAME` /
  `SDKWORK_PRIMARY_DOMAIN` for JSON runtime surfaces. When the binding declares localized names it
  additionally emits `VITE_SDKWORK_BRAND_NAME_<TOKEN>` / `VITE_SDKWORK_VENDOR_NAME_<TOKEN>` (and the
  `SDKWORK_*` equivalents) plus `VITE_SDKWORK_OEM_LOCALES` / `SDKWORK_OEM_LOCALES`, where `<TOKEN>`
  is the upper-cased, `_`-joined locale. These keys expose the selected brand and binding to the
  application shell; they are not a second binding authority or process-environment selection input.
- An application-level env overlay (`apps/<app>/etc/env*.env` and any surface-local overlay the
  materializer reads) `MUST NOT` define an OEM-owned key: `*OEM*`, `*BRAND_NAME*`, `*VENDOR_NAME*`,
  `*PRIMARY_DOMAIN*`, or `SDKWORK_DEPLOY_APPLICATION_ID*`/`*_UUID*`. The client materializer refuses
  such a key; OEM identity reaches an application only through the selected binding. An overlay that
  needs a brand value is a signal that the value belongs in the binding, not the overlay.
- The browser build (`tools/build-browser-client.mjs --oem-domain <domain>`) treats the
  domain-selected binding as the authority for cloud API origins. It rewrites every authored
  `*ApiBaseUrl` and `*_API_BASE_URL` in `config/browser/runtime-env.<profile>.json` to the binding's
  `apiBaseUrl`, records `SDKWORK_OEM`, `SDKWORK_OEM_BINDING_SHA256`, and `SDKWORK_BRAND_NAME` in the
  materialized runtime document, and refuses a source that records another OEM. The shared
  `config/browser/runtime-env.<profile>.json` stays the default-brand source and `MUST NOT` be
  shipped verbatim for a white-label build. A staged binding is refused by the build.
- `--check` resolves the OEM domain from `--oem-domain`, `SDKWORK_OEM_DOMAIN`, or, when neither is
  supplied, from the resolved file's recorded `SDKWORK_OEM_DOMAIN`. It then checks the recorded
  `SDKWORK_OEM` and digest as provenance against that domain-selected binding. It fails when the
  file is stale, missing, or was produced for another binding. It never selects by `SDKWORK_OEM`
  and never rewrites during a check.
- An OEM selection `MUST NOT` change a profile id, a runtime carrier file name, a surface id, or a
  runtime target. Two OEMs therefore share the canonical carrier paths; only one selected binding
  is materialized into those carriers at a time. The domain-named OEM surface-config set is the
  addressable per-OEM input that lets release lanes prove which binding produced the carrier
  (`OEM_SURFACE_CONFIG_SPEC.md`).

### 5.1 OEM Surface-Configuration Set

`OEM_SURFACE_CONFIG_SPEC.md` owns the per-architecture build input. The binding is rendered into
generated files under `etc/oem/<key>/config/<domain>/`, with file names
`<domain>.<surfaceId>.<profileId>.<ext>` and a domain-named manifest. These files are the only
OEM-scoped files allowed to carry the domain in their name; the runtime carriers listed in the
table above keep their canonical OEM-free names.

- A release build, preflight, or package operation MUST select its binding by an explicit
  `--oem-domain` or `SDKWORK_OEM_DOMAIN`; the selection precedence in §4 applies only to
  authoring, validation, and non-release builds. A release build MUST NOT resolve to the catalog
  default.
- The domain MUST equal exactly one binding's `brand.primaryDomain`. Unknown, staged, or
  multiple-matching bindings fail; there is no binding-key selector or compatibility alias.
- `materialize-topology-env.mjs`, `materialize-client-env.mjs`, `oem-surface-config.mjs`, and
  `oem-build-context.mjs` accept `--oem-domain`. `oem-build-context.mjs --root . --oem-domain
  <domain>` is the standard preparation entrypoint; `--check` is its verification form.
- Before compiling, a domain-selected browser build MUST assert the manifest, domain-named file,
  binding digest, and byte equality with the canonical runtime carrier. A build MUST NOT merge,
  glob-search, or post-rewrite a sibling OEM's file.
- The release artifact MUST record the OEM domain, key, binding digest, surface, runtime target,
  profile id, config file, and config SHA-256, and the post-package gate MUST read it back from
  the artifact (`OEM_SURFACE_CONFIG_SPEC.md` §5).
- A deployment lane `MUST` take the OEM env configuration from the same domain selection as the
  artifact (the generated `etc/oem/<key>/config/<domain>/...` file that produced the canonical
  carrier). It `MUST NOT` take a canonical default-brand env file and rewrite its base URL, token,
  or OEM identity after the build; that produces a valid-looking artifact carrying another OEM's
  public application token and fails IAM with `40103 invalid or expired IAM access token`.

## 6. Tokens

- The public application access token is generated by
  `tools/materialize-client-env.mjs`/`tools/app-access-token.mjs` from the selected OEM's surface
  anchor, exactly as `APP_ACCESS_TOKEN_SPEC.md` §3 defines. The token `MUST` be permanent
  (`exp: 0`), `alg: none`, `token_class: application`, and `ownership_scope` matching the binding's
  declared scope.
- The materializer `MUST` fail when a surface's `accessToken.appId` resolves to another OEM's
  anchor, when the selected binding has no anchor for a token-bearing surface, or when the
  provenance `SDKWORK_OEM` recorded in the source profile is not the domain-selected key.
- A token is the OEM's credential even though the token format is shared: `app_id`/`aud` names the
  OEM's deploy application, `tenant_id`/`organization_id` name the OEM's tenant, and
  `environment`/`deployment_profile` name the profile. A server that resolves the token `MUST` also
  resolve the enabled installation for that anchor; a token from another OEM resolves to no
  installation and fails closed (`APP_ACCESS_TOKEN_SPEC.md` §5).
- The committed profile matrix is per selected OEM. Switching OEM re-materializes the canonical
  carrier paths and therefore replaces the shipped token. A release pipeline `MUST` archive the
  built artifact for one OEM before selecting another; the artifact metadata `MUST` name the OEM key.
- The OEM's runtime credential exchange (`appAccessTokens.create`) is served by that OEM's
  `iamBaseUrl` and installation. A client `MUST NOT` use one OEM's IAM server to mint a credential
  for another OEM's anchor; the server's tenant and installation resolution already refuses it, and
  the client `MUST` bind the exchange to the selected binding.

## 7. Registration And Per-OEM Servers

- `tools/register-module.mjs` accepts `--oem-domain <domain>` and reads `deployBaseUrl`,
  `iamBaseUrl`, `tenantId`, `organizationId`, and the domain pattern from the domain-selected
  binding. Explicit
  `--deploy-base-url`, `--iam-base-url`, `--tenant-id`, `--organization-id`, and
  `--primary-domain` override the binding for one run and are recorded in the report.
  `--oem-config <file>` remains a separate registration JSON configuration override; it is not an
  alternative binding selector.
- A workspace-wide registration `MUST` run the module command once per module and per OEM binding:
  each module owns its own `etc/oem` catalog, anchors, and carriers, so one aggregated workspace
  pass cannot select one binding for every module. `register-applications.mjs` remains the
  repository-level primitive the module command calls; it does not select an OEM binding itself.
- The registrar resolves the deploy application and IAM installation **inside the selected OEM's
  server and tenant**. A slug or anchor from another OEM is indistinguishable from a missing one and
  fails; it is never adopted.
- On success the registrar writes the returned anchor into the selected binding's `surfaces` entry
  (and `repository` for the repository-level anchor). It `MUST NOT` write into another binding, a
  shared override, or a resolved profile directly; the topology materializer owns the resolved file.
- Each OEM has its own developer/bootstrap credential. The developer `MUST` select a per-OEM private
  profile partitioned by the OEM domain (`~/.sdkwork/iam-bootstrap/<domain>/<lifecycle|profile>.json`),
  selected by `SDKWORK_OEM_DOMAIN`; `SDKWORK_IAM_BOOTSTRAP_DEVELOPER_PROFILE` only chooses the file stem
  inside that domain directory. The loaders `MUST` refuse the flat/legacy profile and sibling-domain
  directories while an OEM domain is selected, and a missing developer profile `MUST` fail the
  token/registration lane rather than generate a fixture or use a shared credential. A credential
  `MUST NOT` be reused across OEM domains unless the OEMs share one cluster and the binding documents
  it. The rule is implemented by both `@sdkwork/iam-application-bootstrap` and the Rust embedded IAM
  auth helper (`IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2). An developer-issued reusable credential
  bundle is isolated the same way: with an OEM domain selected it lives only under
  `~/.sdkwork/oem/<domain>/<application-code>/credentials/<profile-id>.json`, never the flat
  `~/.sdkwork/<application-code>/credentials/` path.
- `--auth user` `MUST NOT` write a shared OEM binding: a USER installation's anchor is the user's,
  not the customer deployment's. OEM registration therefore requires `--auth developer`; a user
  publication that needs a personal credential uses `--token-out`/`--materialize-user` against the
  user's own layer, never `etc/oem/<key>/oem.json`.
- Re-running is idempotent per `(oem, environment, surface)`: the deploy application is reused by
  slug, the installation by anchor, and the environment row by `(installation, env)`. A repeated run
  changes no anchor and no profile byte when the binding is already current.
- OEM clusters commonly have their own database, object storage, gateway, and IAM deployment. The
  client repository records only the non-secret cluster/database profile reference and the API
  origins. Database provisioning, migration, and credentials belong to the OEM deployment bundle,
  never to this repository or to a committed profile.

### 7.1 Cluster And Database Boundary

- `cluster.id` and `cluster.databaseProfileRef` identify the OEM's deployment cluster and its
  database profile. They are **references**, not connection values: a binding `MUST NOT` carry a
  database URL, username, password, host, or port.
- The public application access token is not minted by a remote service. The materializer derives
  it locally from the selected OEM's deploy-application anchor (the token is public, `alg:none`, and
  deterministic). The OEM's IAM server (`environments.<environment>.iamBaseUrl`) is the authority
  that resolves the token, checks the installation, and issues the runtime signed credential
  (`appAccessTokens.create`). That server and its database are the OEM's, not the repository's.
- Regenerating the signed runtime access token `MUST` call the selected binding's own
  `iamBaseUrl` at `POST /app/v3/api/iam/app_access_tokens` (`cluster.tokenIssuer.appAccessTokenPath`);
  `tools/oem-access-token-refresh.mjs --oem-domain <domain>` is the standard tool. It `MUST` load
  the developer credential from `~/.sdkwork/iam-bootstrap/<domain>/<lifecycle>.json`, fail closed
  when that local developer is missing, and never use a flat/sibling-domain profile or a fixture.
  The resulting private token is written outside every checkout under a domain-isolated directory;
  it is not the committed public token and must not overwrite that matrix. When no explicit developer
  installation anchor is supplied, the refresh tool resolves it from the selected binding's
  `repository.deployApplicationId`, then the first anchored surface, so a fresh OEM binding works
  without a hard-coded cross-cluster anchor.
- Workspace-wide token generation across many modules and OEM bindings uses the standard
  `tools/oem-workspace-access-tokens.mjs` (`APP_ACCESS_TOKEN_SPEC.md` §9). It discovers `sdkwork-*`
  application roots and per-module `etc/oem` catalogs in one shallow metadata pass (no recursive
  source/`node_modules` walk), plans `(module, OEM domain)` tasks for explicit `--oem-domain`
  selections or `--all-oems` enumeration of release-enabled catalog bindings, never selects the
  catalog default implicitly, serializes a module's OEM domains to protect the single-OEM canonical
  carrier, runs modules with bounded concurrency, and reuses one domain-local developer credential
  pair (Deploy app-api plus IAM management session) per `(domain, environment, endpoints, tenant,
  developer)` across modules. Its `register` stage syncs each module's Deploy/IAM applications and
  anchors through the standard `register-module` flow (`--auth developer`); `public` materializes the
  public token matrix; `check` verifies it; and `runtime` issues signed runtime tokens. A single
  `--sync` (`register,public,runtime`) run with each domain's configured local developer profile is
  the complete developer-driven multi-OEM sync command.
- Registration talks to the OEM's Deploy and IAM servers; it never opens a database connection. A
  failed or missing database is a deployment-cluster failure, not a client-materialization failure.
- Each OEM domain owns a remote deployment host reached by key-based passwordless SSH as
  `ubuntu@api.<brand.primaryDomain>` (production; tier targets use
  `api-<tier>.<brand.primaryDomain>`). Deploy lanes `MUST` derive this target from the selected
  binding, run non-interactively, and fail when the domain-local key/developer is missing; password
  auth, disabled host-key checks, apex/sibling hosts, and silent local fallback are forbidden. See
  `SDKWORK_DEPLOY_SPEC.md` §16 for the complete remote-access contract.
- Two OEMs `MUST NOT` share `cluster.id` or `databaseProfileRef` unless both declare
  `cluster.shared: true` and `etc/oem/README.md` documents the shared cluster and its isolation
  boundary. The gate checks the reference set; the shared-cluster decision is a human review.

### 7.2 Per-OEM Database Initialization

- Each OEM deployment owns its database (`cluster.databaseProfileRef`); one database `MUST NOT`
  initialize data for two OEMs. A database initialization still takes the selected OEM identity as
  input so seeds, module catalog, and capabilities match the binding that owns the cluster.
- Database lifecycle entrypoints (`db:plan`, `db:seed`, `db:bootstrap`) `MUST` accept
  `--oem-domain <domain>` or `SDKWORK_OEM_DOMAIN` and resolve the binding through the same
  domain-only selection rule as §4. Production deployment `MUST` pass the domain explicitly (the
  topology materializer records it in the resolved profile); local authoring may use the catalog
  default only when neither input is supplied. A repository without `etc/oem/oem.catalog.json`
  keeps single-identity behavior.
- The resolved binding supplies `key`, `domain`, the production `tenantId`/`organizationId`, and
  `capabilities` to the database seed planner. When the module declares OEM-specific seed sets,
  the seed framework appends the chosen OEM's ordered seed scripts after the shared common and
  locale scripts (`DATABASE_FRAMEWORK_SPEC.md` §6.4, §8.5); an OEM-neutral module runs its shared
  seed scripts for the selected OEM. OEM seed scripts are committed assets under
  `database/seeds/oems/<key>/` and `MUST` be idempotent, locale-split, and secret-free.
- OEM-specific data such as tenant/bootstrap identity, platform installation brand and primary
  domain, and feature-gated catalog state is derived from the binding and declared capabilities;
  it `MUST NOT` hard-code another OEM's brand, domain, tenant, or capability. Brand display copy
  that varies by locale belongs in `database/seeds/oems/<key>/locales/<locale>/`, not in the
  language-neutral OEM script.
- `capabilities.modules` restricts IAM module catalog materialization to the declared modules plus
  their manifest dependency closure; `capabilities.features` gates scripts that declare
  `requires: ["feature:<id>"]` or `["module:<id>"]`. A binding without `capabilities.modules`
  keeps the repository default modules. Capability gating is deterministic and fail-closed: a
  missing capability skips the gated script rather than running it conditionally at runtime.

## 8. Release Isolation

- Exactly one OEM is selected per build. A release build `MUST` fail when `release.enabled` is false
  for the selected binding.
- The standard OEM release entrypoint is one idempotent command:

  ```bash
  bin/docker-release.sh --environment production --oem-domain <domain> [--version <version>] \
    [--build-container <image>] --yes
  ```

  It `MUST` print the resolved OEM key/domain/digest, version, image, artifact, target, and ordered
  phases before side effects. The sequence is fixed: explicit resolution → unit/schema/database
  preflight → immutable image build **or verified reuse** → fresh domain-isolated package →
  artifact readback → pre-change installer backup → deploy → health/readiness verification.
  Developers MUST NOT need to edit tracked files or materialize a canonical profile between OEMs.
- A container release `MUST NOT` use the checked-in resolved topology carrier as its OEM selector.
  One canonical carrier can only be materialized for one OEM at a time; rewriting it to package
  another OEM makes the repository dirty and makes concurrent/multi-OEM releases unsafe. The server
  release lane `MUST` resolve the binding, use the standard release-environment renderer
  (`tools/oem-release-env.mjs`), validate the domain-named OEM configuration manifest, and write
  OEM runtime env files only into the isolated image/package staging inputs.
- The canonical application container image is OEM-neutral. It `MUST NOT` embed an OEM key, public
  host, token, or brand binding; the domain-isolated install bundle is the OEM-bound release
  artifact that records and deploys those values. An existing immutable image tag may be reused
  only after its recorded source fingerprint, OCI image id, and OEM-neutral format are re-verified.
  A source change under the same version `MUST` fail; it never overwrites the tag.
- Install bundles `MUST` be isolated by domain (for example
  `dist/docker-install/<domain>/<app>-<domain>-<version>.bundle`) and selected by exact
  `(domain, version)` path. "Newest bundle by mtime" is forbidden for an OEM deployment because it
  can silently select another customer's artifact.
- Re-running the same release command for the same OEM, version, source identity, and healthy live
  installation `MUST` converge without rebuilding or restarting the application. Re-running after a
  local package/deploy failure `MUST` reuse only artifacts whose recorded identity still matches;
  mismatched identity fails closed and names the new version required.
- For an OEM container release, the pre-deploy backup profile is installer-package only. It `MUST`
  exclude database dumps, runtime volumes, and live env files; it captures the installed Docker
  installer/control files, verifies checksums, and retains the newest five packages. This narrow
  profile supplements, and does not relax, `OPERATIONS_SPEC.md` §5 for non-OEM or explicitly
  requested full data backups.
- Build output still writes the canonical `dist/<deployment-profile>/<env-alias>/` tree
  (`ENVIRONMENT_SPEC.md` §5.1). The release pipeline `MUST` archive or package that tree per OEM
  before materializing the next binding; two OEMs `MUST NOT` be expected to coexist in one output
  directory.
- Flutter Android/iOS packages (APK/AAB/IPA) are OEM-bound release artifacts: the package lane
  `MUST` embed and verify the Flutter OEM build record/carrier and isolate its output by domain,
  profile, and surface as defined in `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md` §9.2 (standard
  entrypoint `tools/package-flutter-oem.mjs`), and the
  distribution lane `MUST` re-run `check-flutter-oem-artifact.mjs` with the same explicit domain
  before any store or private-distribution upload.
- The release artifact metadata `MUST` record the OEM key, domain, binding digest, surface,
  runtime target, profile id, surface-config file, and surface-config SHA-256, and an installed
  artifact `MUST` record and verify the domain-derived native application id
  (`OEM_NATIVE_IDENTITY_SPEC.md` §5). An artifact that
  does not name its OEM is not releasable, because two OEMs can otherwise produce identical file
  names. The package lane must reopen the artifact and verify this record
  (`OEM_SURFACE_CONFIG_SPEC.md` §5).
- Installed artifacts of every platform derive their native application id from the selected
  binding's domain (`OEM_NATIVE_IDENTITY_SPEC.md`): Android `applicationId`, iOS/macOS bundle
  identifier, HarmonyOS `bundleName`, Windows app id/MSIX identity, and Linux desktop id. The
  release lane `MUST NOT` take that id from a build script literal or packaging input, and the
  post-package readback `MUST` compare the platform manifest with the derived value before upload.
- Brand assets and installed identity follow `OEM_BRANDING_SPEC.md`; the OEM binding carries only
  the display brand and deployment origins, never images or installed identity.
- Documentation for an OEM `MUST` name that OEM's domains, assets, and developer runbook. It `MUST
  NOT` instruct a customer to use another OEM's gateway, deploy server, IAM server, or database.

## 9. Verification

- `tools/check-oem-binding-standard.mjs --root <repository>` validates the catalog, every binding,
  and the selected resolved profile. It `MUST` fail on:
  - a missing/malformed catalog or binding, a duplicate or malformed key, a missing default or
    a default that is not declared;
  - a binding whose `key` differs from its directory/catalog key, or whose brand or cluster is
    empty;
  - a missing lifecycle, a non-HTTPS origin outside development, a non-decimal tenant, a missing
    anchor for a token-bearing surface, or an anchor that is not decimal;
  - a non-development `apiBaseUrl` whose host is not `api[-dev|-test|-staging|-demo].<base>` or whose
    lifecycle suffix does not match its environment;
  - a secret-shaped key or value in a binding, or a database value that is not a reference;
  - two OEMs sharing an anchor, a surface domain, an API origin for one lifecycle, or a
    `databaseProfileRef` without `cluster.shared: true`;
  - two OEMs deriving the same native application id or ids that overlap by dot segments, or a
    domain whose derivation is malformed or exceeds the 50-character bound
    (`OEM_NATIVE_IDENTITY_SPEC.md` §4);
  - a staged binding that carries a synthesized surface anchor, or an enabled binding that omits a
    required surface or repository anchor;
- a token whose `app_id` is not the selected OEM's anchor, or a resolved profile whose recorded
  domain, provenance `SDKWORK_OEM`, derived `SDKWORK_OEM_NATIVE_APP_ID`, or digest does not match
  the domain-selected binding.
- a domain-named surface-config set that is missing, stale, misnamed, has another binding digest,
  or whose content differs from the canonical runtime carrier (`OEM_SURFACE_CONFIG_SPEC.md` §3).
- When `etc/brand-domains.json` is declared (§2.1), the OEM gate additionally fails a default
  binding whose `brand.primaryDomain` is not the family primary, a binding whose `brand.primaryDomain`
  or lifecycle `apiBaseUrl` base is outside the family, and a malformed registry. A repository
  without the file keeps the previous checks unchanged.
- `--all` reports release readiness for every binding instead of only the selected one. Each row
  states whether the binding is release-enabled and whether a resolved profile has been materialized
  or a complete domain-named surface-config set exists for it. `--require-materialized`
  additionally fails every release-enabled binding that has neither a materialized resolved
  profile nor a complete domain-named surface-config set, so a release pipeline cannot claim
  completeness while a shippable OEM was never built. Because resolved topology profiles are
  one-binding-at-a-time, the domain-named set is the multi-OEM-ready form of that proof.
- `--release-context` is the server/container packaging verification mode. It validates the catalog,
  binding set, brand domains, selected release-enabled binding, and the selected domain-named
  surface-config set, while intentionally not requiring the tracked resolved profile matrix to
  belong to that same OEM. `--all --require-materialized --release-context` remains valid across a
  multi-OEM repository because both bindings' domain-named sets are checked. Normal local
  application/profile checks without `--release-context` continue to require the selected binding
  to match the materialized carrier. When no explicit `--oem-domain`/`SDKWORK_OEM_DOMAIN` is given,
  a read-only check resolves the selected binding from the domain recorded in the resolved
  topology profile (falling back to the catalog default only when no profile records one), so
  switching the active materialized OEM carrier does not make the multi-OEM gate demand the
  catalog default's profiles.
- Flutter APK/AAB/IPA artifacts are additionally verified by
  `tools/check-flutter-oem-artifact.mjs --root <repository> --artifact <artifact> --oem-domain
  <domain>`, which reopens the package and proves the embedded build record and carrier match the
  selected binding, surface, profile, and domain-named surface config.
- `tools/check-app-access-token-env.mjs` and `tools/check-release-access-token-env.mjs` accept
  `--oem-domain <domain>` and verify the domain-selected binding before checking tokens. A
  read-only check without an explicit selection resolves the domain recorded in an existing OEM
  resolved topology profile (`SDKWORK_OEM_DOMAIN`) and compares its `SDKWORK_OEM` and digest as
  provenance; it never
  selects from `SDKWORK_OEM`. A profile that records no OEM is the legacy single-binding case and
  is checked as before.
- A release pipeline `MUST` run the OEM gate once per `release.enabled` binding, materialize that
  binding, and run the token gates for every release profile. A single pass over only the default
  OEM is not a release gate for a multi-OEM repository. The release closure check runs the gate with
  `--all --require-materialized`, which fails when any release-enabled binding has no materialized
  resolved profile; a staged (`release.enabled=false`) binding is reported but is not required.
- The gate `MUST` name the binding key, the file, and the offending key or value. A count-only
  failure is not acceptable.

## 10. Onboarding A New OEM Customer

### 10.1 Migrating An Existing Single-Binding Repository

1. Create `etc/oem/oem.catalog.json` with one key (the existing deployment) and copy the existing
   anchors, brand, origins, tenant, and cluster reference into `etc/oem/<key>/oem.json`.
2. Remove every OEM-owned key from `etc/topology/overrides/` (`SDKWORK_OEM*`,
   `SDKWORK_DEPLOY_APPLICATION_*`, brand/cluster keys). The materializer now refuses those keys in a
   shared layer, so a leftover fails before it can diverge from the binding.
3. Materialize every profile with `--oem-domain <domain>`. The token's `app_id`/`aud` and claims are
   unchanged when the binding records the same anchor and tenant; the diff adds the OEM keys and
   moves the anchors out of the shared overrides.
4. Run `check-oem-binding-standard.mjs` and both token gates with `--oem-domain <domain>`, then review the
   normalized profile diff. A changed token value means the binding recorded a different anchor or
   tenant; stop and reconcile it before committing.

### 10.2 Adding A New Customer

1. **Create the binding.** Copy the closest `etc/oem/<key>/oem.json`, set a new key, brand,
   domains, cluster id/database profile reference, and that customer's five environment origins,
   tenant, and organization. Do not copy another customer's anchors.
2. **Register the deploy applications.** Run
   `node <sdkwork-specs>/tools/register-module.mjs --oem-domain acme.dev --environment production ...` (then
   every other lifecycle) with that customer's developer credential. Record the returned anchors in
   the binding.
3. **Materialize and verify.**
   `node <sdkwork-specs>/tools/materialize-topology-env.mjs --root . --oem-domain acme.dev`
   then `node <sdkwork-specs>/tools/materialize-client-env.mjs --root . --oem-domain acme.dev`,
   then the OEM gate and both token gates with `--oem-domain acme.dev`. Every profile must
   record the new key and domain and carry that customer's anchors.
4. **Add the customer's anchors to that customer's gateway allow-list**
   (`GATEWAY_IAM_ALLOWED_AUDIENCES` on the OEM cluster) and verify credential-entry bootstrap
   returns a user-credential error rather than an audience error.
5. **Package and document the customer's build.** Archive the artifact with the OEM key and digest;
   write the customer's developer runbook with that OEM's domains, token issuer, cluster, and
   database profile.
6. **Repeat the matrix.** Run steps 2-5 for every `release.enabled` binding; a new customer is not
   complete until its binding, anchors, tokens, allow-list, artifact metadata, and documentation
   all agree.

### 10.3 Staged Onboarding (Before Registration)

A brand can be authored before its servers, deploy applications, or developer credentials exist. The
staged binding keeps the work reviewable without inventing identities.

1. **Declare the staged binding.** Set `release: { "enabled": false }`, the brand, the registrable
   base domain, the five environment origins, the tenant, and the cluster/database profile
   reference. Omit `surfaces` and `repository`; never copy another OEM's anchors or synthesize one.
2. **State the domain plan.** Give each surface a `primaryDomain` formula
   (`admin{envSuffix}.{suffix}`, `h5{envSuffix}.{suffix}`, ...) so the intended public entry hosts
   are reviewable before DNS exists.
3. **Validate, do not ship.** `check-oem-binding-standard.mjs` validates the staged binding's brand,
   domains, origins, and secret-shape rules; `--all` reports it as staged and not materialized. A
   staged binding cannot be built and `MUST NOT` be materialized as a shippable profile.
4. **Promote in place.** When the OEM's Deploy/IAM servers, deploy applications, and developer
   credential exist, run the registration lanes, record the returned anchors, add the surface
   anchors, set `release.enabled: true`, and continue with §10.2 steps 3-6. Promotion adds anchors
   and flips one boolean; it does not rename the binding or change the profile matrix.
5. `release.enabled: false` is not an unvalidated draft. A staged binding still fails on a malformed
   brand, a non-registrable base domain, a wrong-lifecycle API host, a shared API origin, a
   secret-shaped value, or a synthesized anchor.

### 10.4 Scaffolding A Staged Binding

`tools/oem-scaffold.mjs` (exposed in a host repository as `pnpm workflow:oem:new`) writes a staged binding
from one command, so the schema, the catalog entry, and the set-level validation stay consistent:

```bash
pnpm workflow:oem:new \
  --key acme \
  --label "Acme Workspace" \
  --brand-en "Acme Workspace" --brand-zh "Acme 工作台" \
  --vendor-en Acme --vendor-zh Acme \
  --primary-domain acme.dev \
  --tenant 200001 --org 0
```

1. It builds `etc/oem/acme/oem.json` as a staged binding (`release.enabled=false`): localized and
   base brand names, the two-label primary domain and suffix, a `<key>-cloud-production` cluster
   with a `<key>_prod` database profile reference, the four surface domain formulas, `iam:self`
   permission scope, `TENANT` ownership scope, and all five environments with lifecycle-suffixed
   `api`/`deploy`/`iam` hosts. It does not synthesize deploy-application anchors.
2. It adds the key to `etc/oem/oem.catalog.json` (refusing a duplicate unless forced) and preserves
   the existing catalog default.
3. It validates the binding through the same loader the gates use before writing anything, then runs
   `check-oem-binding-standard.mjs --all`. `--print` reproduces the binding without writing, and
   `--no-check` skips the post-write gate. Omitting the `--brand-zh`/`--vendor-zh` flags yields a
   single-language brand.
4. The result is reviewed exactly like a hand-authored staged binding: adjust the environment origins
   and cluster reference to the customer, then promote per §10.3 step 4 once the customer's servers,
   anchors, and developer credential exist.

### 10.5 Rebranding An Existing Customer Or Product

A rebrand is additive. A brand or domain change `MUST NOT` rename an existing binding key or mutate
another customer's binding in place:

1. **Declare the new brand as its own binding.** Add `etc/oem/<new-key>/oem.json` with the new
   `brand.*`, the registrable `primaryDomain`, and the five lifecycle origins. Use
   `brand.domainClass: "customer-managed"` when the new domain is not a framework-registered base;
   never add a customer-managed domain to `etc/brand-domains.json`.
2. **Keep the predecessor addressable.** The old binding stays catalogued and release-enabled until
   the new one is release-enabled, materialized, token-checked, and verified in the target
   environment. Two release-enabled bindings in one repository is legal; one build still selects
   exactly one (§4).
3. **Derive, do not duplicate.** The new domain's CORS family, certificate coverage, gateway hosts,
   topology hosts, and browser API base follow the declaration (§2.2.2 and `CORS_SPEC.md` §5.2). Do
   not hand-edit a domain literal into a shared overlay or a second allowlist.
4. **Verify both directions.** Run `check-oem-binding-standard.mjs --all --require-materialized`,
   both token gates per release-enabled binding, and the workspace audit. A half-rebranded tree —
   new binding declared but carriers still advertising the predecessor, or the reverse — fails.
5. **Retire the predecessor separately.** Only after the new binding is verified in every
   environment: remove its catalog entry and its `etc/oem/<key>/` directory in one commit, then
   remove the predecessor's certificates and DNS records per their expiry. Removing a customer is
   additive too: keep the history in the release notes, never rewrite it.
6. **A family rebrand** additionally updates `etc/brand-domains.json` (primary and order) and the
   release branding (`OEM_BRANDING_SPEC.md` §11) in the same release; a customer-managed rebrand
   `MUST NOT` touch the family registry.
7. **A rebrand that targets an unregistered domain is a customer-managed rebrand.** If a rebrand
   started by putting the new domain into `etc/brand-domains.json` `bases`/`primary`, move it back:
   `primary`/`bases` stay on registered product bases, the new domain moves to `customerManaged`,
   and the binding declares `brand.domainClass: "customer-managed"`. The authored default runtime
   sources (`cloudApiBaseUrl`, `.env.cloud.*`, `runtime-env.<profile>.json`) stay on the registered
   family; the `--oem-domain <domain>` build rewrites the API base to the binding's origin. A registry entry
   for a customer domain, or an authored source that dials it without a binding, is the
   migration-in-disguise this section forbids — and it is exactly what produces a fleet-wide CORS
   re-derivation instead of a local one (`CORS_SPEC.md` §5.2.1).

## 11. Acceptance Checklist

- [ ] Profile ids remain two-segment; no OEM segment or file suffix exists.
- [ ] The catalog declares a default that exists, and every binding is valid as a set.
- [ ] Each OEM has its own brand, registrable base domain, public domains, API/Deploy/IAM origins,
      cluster/database profile, tenant, and per-surface anchors.
- [ ] Each OEM's native application id is derived from its `primaryDomain`
      (`OEM_NATIVE_IDENTITY_SPEC.md`), never declared in the binding; no two bindings derive the
      same or dot-overlapping id; the resolved profile records `SDKWORK_OEM_NATIVE_APP_ID`; and
      installed artifacts read that id back from the platform manifest.
- [ ] Every non-development API origin is `api[-dev|-test|-staging|-demo].<base>` with the lifecycle
      suffix of its environment.
- [ ] Public entry hosts follow the `{role}{envSuffix}.{suffix}` formula and are emitted as
      `SDKWORK_OEM_SURFACE_<SURFACE>_PRIMARY_DOMAIN`.
- [ ] Localized brand/vendor names, when declared, are `ll`/`ll-CC` maps refused on an empty value
      or malformed locale, and are emitted per locale with `SDKWORK_OEM_LOCALES`.
- [ ] A staged binding carries no synthesized anchor, cannot build, and is reported as staged and
      not materialized by `--all`.
- [ ] No anchor, API origin, surface domain, or database profile is shared across OEMs without a
      documented shared-cluster exception.
- [ ] OEM selection is domain-only through `--oem-domain` or `SDKWORK_OEM_DOMAIN`; a binding key
      is never a CLI or environment selector and has no compatibility alias.
- [ ] The resolved profile records `SDKWORK_OEM` (provenance), `SDKWORK_OEM_DOMAIN`, and the
      binding digest.
- [ ] Every token-bearing surface has an anchor and its token names that anchor; another OEM's
      token fails materialization and the gates.
- [ ] The cloud browser build takes its API origin from the selected binding, records the OEM
      identity, and refuses a runtime source that names another OEM.
- [ ] No application env overlay defines an OEM-owned key.
- [ ] Registration uses the selected OEM's servers and tenant and writes only that binding.
- [ ] A release build selects one OEM, archives its artifact with the OEM key/digest, and refuses a
      release-disabled binding.
- [ ] One `bin/docker-release.sh --environment <env> --oem-domain <domain>` command runs the
      complete preflight/build/package/verify/deploy/health flow and never asks the developer to edit
      or materialize a tracked profile between OEMs.
- [ ] Server/container package generation derives OEM runtime env from the binding, leaves tracked
      topology carriers untouched, and uses `--release-context` for the selected OEM gate.
- [ ] Container images are OEM-neutral; install bundles are domain-isolated and selected by exact
      `(domain, version)` identity, never by newest mtime.
- [ ] Repeating the same healthy OEM/version release is a verified no-op; same tag with different
      source or OEM identity fails closed.
- [ ] The OEM container release backup contains only the Docker installer package, has no database
      dump or runtime volume archive, passes checksum verification, and retains the newest five.
- [ ] The OEM gate runs once per release-enabled binding, and `--require-materialized` proves each
      one has a resolved profile.
- [ ] A repository without `etc/oem/` is unchanged.
- [ ] Every `etc/oem/<key>/oem.json` is catalogued, and every catalog entry resolves; a removed
      customer removed both.
- [ ] A customer-managed domain is exactly two labels, stays out of `etc/brand-domains.json` and the
      framework registry, declares its `publicHosts` and API/Deploy/IAM origins on its own base, and
      reaches CORS, certificates, gateway hosts, and the browser API base by derivation.
- [ ] The workspace audit classifies every checkout and passes in `--strict` mode.
- [ ] A rebrand follows §10.5: a new binding key, the predecessor kept until cutover, and no
      hand-duplicated domain literal.
- [ ] A rebrand to an unregistered domain is declared as `customerManaged` plus a customer-managed
      binding; the family registry and the authored default runtime sources stay on registered
      product bases, so no CORS carrier or other module needs re-derivation.
