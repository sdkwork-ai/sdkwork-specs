# OEM Deployment Binding Standard

- Version: 1.0
- Scope: OEM and white-label deployment bindings for one source tree — binding declaration,
  selection, environment composition, per-OEM deploy applications and public application access
  tokens, per-OEM registration/token servers and databases, release isolation, gates, and the new
  customer runbook
- Related: `ENVIRONMENT_SPEC.md` §5.1, `SOURCE_CONFIG_SPEC.md` §5, `APP_ACCESS_TOKEN_SPEC.md` §2-§6
  and §8.9, `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §14.3, `APPLICATION_IDENTITY_SPEC.md` §4.1,
  `APP_RUNTIME_TOPOLOGY_SPEC.md`, `OEM_BRANDING_SPEC.md`, `SECURITY_SPEC.md`, `DEPLOYMENT_SPEC.md`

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
| What differs per OEM? | Brand copy, public domains, API/Deploy/IAM origins, tenant/organization, cluster/database profile, per-surface deploy-application anchors, and the public token |
| What is shared? | The source tree, profile ids, file names, surface ids, runtime targets, and the token claim shape |
| How is the selected OEM proved? | The resolved profile carries `SDKWORK_OEM` and the binding digest; the materializers and gates refuse a foreign binding |

## 1. Identity Model

- An **OEM binding** is the deployment identity of one customer: the display brand, the public domain
  family, the API gateway origin family, the Deploy and IAM servers that register and issue
  credentials, the tenant/organization, the deployment cluster and database profile reference, and
  one deploy-application anchor per client surface.
- An **application family** is the repository identity owned by `agent.app.config.json`
  (`app.key`, app type, runtime family, surface roots). The OEM binding `MUST NOT` change the
  application family, a profile id, a surface id, a runtime target, or the token claim vocabulary.
- A **profile id** is always `<deployment-profile>.<environment>` with exactly two segments
  (`ENVIRONMENT_SPEC.md` §5.1). An OEM `MUST NOT` add a third segment, a file-name suffix, or a
  second profile vocabulary. Multi-OEM support is a binding selection, not a profile dimension.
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
- `default` names a declared key and is the binding used when neither `--oem` nor `SDKWORK_OEM`
  selects one. A missing or unknown default fails; there is no silent fallback.
- `binding` is a relative path below `etc/oem/` that resolves to an `oem.json` inside the repository.
  An absolute path, a parent escape, or a missing file fails.
- Every declared binding is loaded and validated as a set. A malformed sibling binding fails the
  catalog, because selection must not be the only thing that validates an OEM.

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
    "vendorName": "Acme",
    "primaryDomain": "acme.example.com",
    "domainSuffix": "acme.example.com",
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
  "environments": {
    "development": {
      "apiBaseUrl": "https://api-dev.acme.example.com",
      "deployBaseUrl": "https://api-dev.acme.example.com",
      "iamBaseUrl": "https://api-dev.acme.example.com",
      "tenantId": "200001",
      "organizationId": "0",
      "publicHosts": ["acme.example.com"]
    },
    "test": { "...": "..." },
    "staging": { "...": "..." },
    "demo": { "...": "..." },
    "production": {
      "apiBaseUrl": "https://api.acme.example.com",
      "deployBaseUrl": "https://api.acme.example.com",
      "iamBaseUrl": "https://api.acme.example.com",
      "tenantId": "200001",
      "organizationId": "0",
      "publicHosts": ["acme.example.com"]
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
      "primaryDomain": "console.production.acme.example.com"
    },
    "acme-console-h5": {
      "deployApplicationId": "391000000000000002",
      "deployApplicationUuid": "00000000-0000-7000-8000-000000000002"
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
  `OEM_BRANDING_SPEC.md` §1/§7.
- `brand.domainSuffix` and `brand.domainPattern` produce installation domains. The pattern supports
  `{env}`, `{slug}`, `{app}`, `{brand}`, and `{suffix}`. A missing pattern defaults to
  `{slug}.{env}.{suffix}`; a missing suffix defaults to the primary domain.
- `cluster.id` is a non-empty technical cluster id. `cluster.databaseProfileRef` is a reference
  name (an environment variable, secret-manager key, or deployment profile id), never a URL or a
  credential. Two OEMs `MUST NOT` share a `databaseProfileRef` unless both declare
  `cluster.shared: true` and the reason is documented in `etc/oem/README.md`.
- `cluster.tokenIssuer.kind` is `sdkwork-iam`. `service` names the IAM service; `appAccessTokenPath`
  is the canonical `appAccessTokens.create` route. A future issuer kind is a schema change.
- `environments` carries every lifecycle the repository supports; an OEM that ships production
  `MUST` declare all five (`development`, `test`, `staging`, `demo`, `production`) so the canonical
  ten-profile matrix stays complete. `apiBaseUrl`, `deployBaseUrl`, and `iamBaseUrl` are absolute
  HTTPS origins except `development`, where `apiBaseUrl` `MAY` be a loopback origin for local
  development only. `standalone` profiles keep the canonical same-origin `/`; the binding's
  `apiBaseUrl` is the cloud API origin, not a standalone host. `tenantId` and `organizationId` are
  decimal strings; `organizationId` is `0` for a tenant-level binding.
- `publicHosts` enumerates the complete base-domain family the OEM serves. Every host is a DNS
  hostname; wildcards, ports, paths, and userinfo are refused.
- `repository` records the repository-level deploy application (the anchor the PC surface uses when
  the repository-root manifest is that surface). It is optional only when no surface consumes the
  base anchor.
- `surfaces` is keyed by the surface id declared in `etc/client-env.materialization.json`. Every
  surface that declares an `accessToken` `MUST` have an anchor. A binding may not declare a surface
  the materialization does not declare, because that would create a credential no build consumes.
- `deployApplicationId` is the decimal deploy-application id (`deploy_app.id`), the anchor.
  `deployApplicationUuid` is the addressable uuid, recorded for operator bookkeeping. An anchor is
  never synthesized from the slug and never substitutes the uuid.
- `primaryDomain` is optional per surface; it defaults to the expanded `brand.domainPattern`.
  Installation domains are tenant-unique, so two OEMs, or two surfaces, `MUST NOT` resolve to one
  domain in the same lifecycle.
- `tokens.permissionScope` and `tokens.ownershipScope` are declarations checked against
  `etc/client-env.materialization.json` and the manifest; they are not a second permission authority.
- `release.enabled` is `true` for an OEM that has release profiles. `false` marks a binding that is
  staged but not yet shippable; a release gate fails a disabled OEM selected for a release build.

## 4. Selection

Selection precedence, highest first:

1. the explicit `--oem <key>` command option;
2. the process environment `SDKWORK_OEM`;
3. the catalog `default`.

Rules:

- An unknown, empty, malformed, or disabled-for-release key fails. The command `MUST NOT` fall back
  to the default when a caller named an OEM.
- Materialization, registration, checking, and packaging `MUST` use the same resolution function
  (`tools/oem-binding.mjs`). A second spelling in a script, a dotenv layer, or a workflow `env`
  `MUST NOT` select the binding.
- `SDKWORK_OEM` is a source-selection variable, not a runtime secret and not a profile identity.
  The resolved profile records it so a later check can prove which binding produced the file.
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
| `SDKWORK_OEM` | the binding key |
| `SDKWORK_OEM_BRAND_NAME` | `brand.displayName` |
| `SDKWORK_OEM_VENDOR_NAME` | `brand.vendorName` |
| `SDKWORK_OEM_PRIMARY_DOMAIN` | `brand.primaryDomain` |
| `SDKWORK_OEM_CLUSTER_ID` | `cluster.id` |
| `SDKWORK_OEM_DATABASE_PROFILE_REF` | `cluster.databaseProfileRef` |
| `SDKWORK_OEM_TOKEN_ISSUER` | `cluster.tokenIssuer.service` |
| `SDKWORK_OEM_TOKEN_PATH` | `cluster.tokenIssuer.appAccessTokenPath` |
| `SDKWORK_OEM_API_BASE_URL` | `environments.<environment>.apiBaseUrl` |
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

Rules:

- The binding layer wins over repository overrides for the keys it owns. A repository override
  `MUST NOT` carry an OEM-owned anchor, API origin, brand, or cluster value; the gate names the key
  and the binding that owns it.
- The materializer also sets the application's declared API gateway keys
  (`specs/topology.spec.json` `envKeys.apiGatewayBaseUrl`, `envKeys.clientApiGatewayBaseUrl`) to the
  binding's `apiBaseUrl` for `cloud` profiles. `standalone` profiles keep the canonical same-origin
  `/` (`ENVIRONMENT_SPEC.md` §5.1); the binding does not declare a standalone API host.
- The resolved file records `SDKWORK_OEM` and `SDKWORK_OEM_BINDING_SHA256` (lowercase hex SHA-256 of
  the canonical binding JSON). The digest is provenance, not a credential.
- The client materializer emits the runtime OEM identity as `VITE_SDKWORK_OEM` /
  `VITE_SDKWORK_BRAND_NAME` for Vite surfaces and `SDKWORK_OEM` / `SDKWORK_BRAND_NAME` for JSON
  runtime surfaces. These keys expose the selected brand and binding to the application shell; they
  are not a second binding authority.
- `--check` resolves the OEM from `--oem`/`SDKWORK_OEM`, or, when neither is supplied, from the
  resolved file's `SDKWORK_OEM`. It fails when the file is stale, missing, or was produced for
  another binding. It never rewrites during a check.
- An OEM selection `MUST NOT` change a profile id, a file name, a surface id, or a runtime target.
  Two OEMs therefore share the canonical carrier paths; only one selected binding is materialized at
  a time.

## 6. Tokens

- The public application access token is generated by
  `tools/materialize-client-env.mjs`/`tools/app-access-token.mjs` from the selected OEM's surface
  anchor, exactly as `APP_ACCESS_TOKEN_SPEC.md` §3 defines. The token `MUST` be permanent
  (`exp: 0`), `alg: none`, `token_class: application`, and `ownership_scope` matching the binding's
  declared scope.
- The materializer `MUST` fail when a surface's `accessToken.appId` resolves to another OEM's
  anchor, when the selected binding has no anchor for a token-bearing surface, or when the
  `SDKWORK_OEM` recorded in the source profile is not the selected key.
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

- `tools/register-module.mjs` accepts `--oem <key>` and reads `deployBaseUrl`, `iamBaseUrl`,
  `tenantId`, `organizationId`, and the domain pattern from the binding. Explicit
  `--deploy-base-url`, `--iam-base-url`, `--tenant-id`, `--organization-id`, and
  `--primary-domain` override the binding for one run and are recorded in the report.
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
- Each OEM has its own operator/bootstrap credential. The operator `MUST` select a per-OEM private
  profile (`~/.sdkwork/iam-bootstrap/<key>.json` or `SDKWORK_IAM_BOOTSTRAP_OPERATOR_PROFILE=<key>`)
  or pass that OEM's credential explicitly. A credential `MUST NOT` be reused across OEMs unless the
  OEMs share one cluster and the binding documents it.
- `--auth user` `MUST NOT` write a shared OEM binding: a USER installation's anchor is the user's,
  not the customer deployment's. OEM registration therefore requires `--auth operator`; a user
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
- Registration talks to the OEM's Deploy and IAM servers; it never opens a database connection. A
  failed or missing database is a deployment-cluster failure, not a client-materialization failure.
- Two OEMs `MUST NOT` share `cluster.id` or `databaseProfileRef` unless both declare
  `cluster.shared: true` and `etc/oem/README.md` documents the shared cluster and its isolation
  boundary. The gate checks the reference set; the shared-cluster decision is a human review.

## 8. Release Isolation

- Exactly one OEM is selected per build. A release build `MUST` fail when `release.enabled` is false
  for the selected binding.
- Build output still writes the canonical `dist/<deployment-profile>/<env-alias>/` tree
  (`ENVIRONMENT_SPEC.md` §5.1). The release pipeline `MUST` archive or package that tree per OEM
  before materializing the next binding; two OEMs `MUST NOT` be expected to coexist in one output
  directory.
- The release artifact metadata `MUST` record the OEM key and binding digest. An artifact that does
  not name its OEM is not releasable, because two OEMs can otherwise produce identical file names.
- Brand assets and installed identity follow `OEM_BRANDING_SPEC.md`; the OEM binding carries only
  the display brand and deployment origins, never images or installed identity.
- Documentation for an OEM `MUST` name that OEM's domains, assets, and operator runbook. It `MUST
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
  - a secret-shaped key or value in a binding, or a database value that is not a reference;
  - two OEMs sharing an anchor, a surface domain, an API origin for one lifecycle, or a
    `databaseProfileRef` without `cluster.shared: true`;
  - a token whose `app_id` is not the selected OEM's anchor, or a resolved profile whose
    `SDKWORK_OEM`/digest does not match the selected binding.
- `tools/check-app-access-token-env.mjs` and `tools/check-release-access-token-env.mjs` accept
  `--oem <key>` and verify the resolved profile's binding before checking tokens. Without `--oem`
  they use the profile's recorded OEM; a profile that records no OEM is the legacy single-binding
  case and is checked as before.
- A release pipeline `MUST` run the OEM gate once per `release.enabled` binding, materialize that
  binding, and run the token gates for every release profile. A single pass over only the default
  OEM is not a release gate for a multi-OEM repository.
- The gate `MUST` name the binding key, the file, and the offending key or value. A count-only
  failure is not acceptable.

## 10. Onboarding A New OEM Customer

### 10.1 Migrating An Existing Single-Binding Repository

1. Create `etc/oem/oem.catalog.json` with one key (the existing deployment) and copy the existing
   anchors, brand, origins, tenant, and cluster reference into `etc/oem/<key>/oem.json`.
2. Remove every OEM-owned key from `etc/topology/overrides/` (`SDKWORK_OEM*`,
   `SDKWORK_DEPLOY_APPLICATION_*`, brand/cluster keys). The materializer now refuses those keys in a
   shared layer, so a leftover fails before it can diverge from the binding.
3. Materialize with `--oem <key>` for every profile. The token's `app_id`/`aud` and claims are
   unchanged when the binding records the same anchor and tenant; the diff adds the OEM keys and
   moves the anchors out of the shared overrides.
4. Run `check-oem-binding-standard.mjs` and both token gates with `--oem <key>`, then review the
   normalized profile diff. A changed token value means the binding recorded a different anchor or
   tenant; stop and reconcile it before committing.

### 10.2 Adding A New Customer

1. **Create the binding.** Copy the closest `etc/oem/<key>/oem.json`, set a new key, brand,
   domains, cluster id/database profile reference, and that customer's five environment origins,
   tenant, and organization. Do not copy another customer's anchors.
2. **Register the deploy applications.** Run
   `node <sdkwork-specs>/tools/register-module.mjs --oem <key> --environment production ...` (then
   every other lifecycle) with that customer's operator credential. Record the returned anchors in
   the binding.
3. **Materialize and verify.**
   `SDKWORK_OEM=<key> node <sdkwork-specs>/tools/materialize-topology-env.mjs --root .` then
   `SDKWORK_OEM=<key> node <sdkwork-specs>/tools/materialize-client-env.mjs --root .`, then the OEM
   gate and both token gates. Every profile must record the new key and carry that customer's
   anchors.
4. **Add the customer's anchors to that customer's gateway allow-list**
   (`GATEWAY_IAM_ALLOWED_AUDIENCES` on the OEM cluster) and verify credential-entry bootstrap
   returns a user-credential error rather than an audience error.
5. **Package and document the customer's build.** Archive the artifact with the OEM key and digest;
   write the customer's operator runbook with that OEM's domains, token issuer, cluster, and
   database profile.
6. **Repeat the matrix.** Run steps 2-5 for every `release.enabled` binding; a new customer is not
   complete until its binding, anchors, tokens, allow-list, artifact metadata, and documentation
   all agree.

## 11. Acceptance Checklist

- [ ] Profile ids remain two-segment; no OEM segment or file suffix exists.
- [ ] The catalog declares a default that exists, and every binding is valid as a set.
- [ ] Each OEM has its own brand, public domains, API/Deploy/IAM origins, cluster/database profile,
      tenant, and per-surface anchors.
- [ ] No anchor, API origin, surface domain, or database profile is shared across OEMs without a
      documented shared-cluster exception.
- [ ] The resolved profile records `SDKWORK_OEM` and the binding digest.
- [ ] Every token-bearing surface has an anchor and its token names that anchor; another OEM's
      token fails materialization and the gates.
- [ ] Registration uses the selected OEM's servers and tenant and writes only that binding.
- [ ] A release build selects one OEM, archives its artifact with the OEM key/digest, and refuses a
      release-disabled binding.
- [ ] The OEM gate and both token gates run once per release-enabled binding.
- [ ] A repository without `etc/oem/` is unchanged.
