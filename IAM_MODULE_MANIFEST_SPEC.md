# IAM Module Manifest Standard

- Version: 1.1
- Scope: machine-readable IMF declarations for permissions, roles, directory templates, and module dependencies
- Related: `IAM_RBAC_FEDERATION_SPEC.md`, `PERMISSION_GROUP_SPEC.md`, `PERMISSION_STANDARD_SPEC.md`, `IAM_DIRECTORY_TEMPLATE_SPEC.md`, `IAM_CATALOG_GOVERNANCE_SPEC.md`, `COMPONENT_SPEC.md`, `NAMING_SPEC.md`

Each IMF-capable module `MUST` publish:

```text
<module-root>/
  specs/iam.module.manifest.json
```

Applications may additionally ship:

```text
iam/registry/iam-registry.config.json
```

## 1. Module Discovery

A module manifest that ships in the bundle `MUST` be materialized on startup
without editing a hand-maintained enable list; a new module therefore reaches
existing sessions through the authorization epoch without a user re-login
(`AUTHORIZATION_STATE_SPEC.md` 3.4 and 3.8).

- `iam/modules/<moduleId>/iam.module.manifest.json` present in the bundle is
  enabled by default.
- `optionalModules` names shipped modules that stay disabled; listing one of
  them in `enabledModules` opts it back in.
- `enabledModules` remains the explicit intent record and is unioned with the
  discovered manifests.
- Discovery `MUST` be deterministic (sorted, deduplicated) and `MUST` fail
  startup when a discovered manifest cannot be read or parsed.
- A module whose routes are served by the application MUST NOT be left in
  `optionalModules`; silently shipping a served module without its catalog is a
  defect, not a deployment choice.

Verification: `node <sdkwork-specs>/tools/check-authz-state-standard.mjs --root <iam-root>`.

## 2. Top-Level Shape

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.iam.module",
  "moduleId": "iot",
  "catalogVersion": "1.0.0",
  "domain": "iot",
  "owner": "sdkwork-aiot",
  "displayName": "IoT Platform Module",
  "permissions": { "groups": [], "catalog": [], "openapiAuthorities": [] },
  "roles": {
    "domainStandardRoles": [],
    "roleGrantExtensions": [],
    "roleExclusions": [],
    "assignability": [],
    "bootstrapDefaults": []
  },
  "directory": {
    "organizationTemplates": [],
    "departmentTemplates": [],
    "positionTemplates": [],
    "membershipTemplates": []
  },
  "policyConditions": { "supportedAttributes": [] },
  "oauthScopeMappings": [],
  "dependencies": { "requiresModules": ["iam-kernel"] }
}
```

Rules:

- `moduleId` uses lower kebab-case.
- `domain` must match the permission code prefix for all permissions in the module.
- `catalogVersion` follows semantic versioning for catalog-breaking changes.
- `dependencies.requiresModules` must form an acyclic graph.

## 3. Permission Entries

```json
{
      "code": "iot.devices.read",
      "name": "Read IoT devices",
      "resource": "iot.devices",
      "action": "read",
  "status": "active",
  "since": "1.0.0",
  "replacementCode": null,
  "group": "iot.devices"
}
```

Rules:

- `code` format: a dotted capability identifier owned by this module. The first segment equals the
  module `domain`, the last segment is the action, and the segments between are the capability
  path (`PERMISSION_STANDARD_SPEC.md` §Permission Codes). The minimal form is
  `{domain}.{resource}.{action}`; deeper paths such as `agent.business.checkpoint.create` are
  valid.
- For a new or migrated catalog, `resource` is the code without its final action segment (the
  canonical resource type key, for example `iot.devices`) and `action` equals the final segment.
  Legacy catalogs whose `resource`/`action` fields use a short display value remain enforceable
  through the code and OpenAPI declarations, and `MUST` normalize those fields on migration; the
  materializer never derives an authorization identity from a display value.
- Action matching is literal plus declared wildcards. Coarse actions (`write`, `manage`) do not
  implicitly include `create`/`update`/`delete`; the catalog and its OpenAPI authority declare the
  exact action used by each route.
- `status`: `active`, `deprecated`, `retired`.
- `deprecated` entries must set `replacementCode` unless an approved governance exception exists.
- Retired permissions must not appear in new role grants.
- `group`: the owning group code declared in the same manifest's `permissions.groups`.
  Required for every `active` or `deprecated` permission once the manifest declares groups; `null`
  or omitted is allowed only for a `retired` permission. The rules are normative in
  `PERMISSION_GROUP_SPEC.md` §4.

### Permission Groups

```json
"permissions": {
  "groups": [
    {
      "code": "iot.devices",
      "name": "IoT devices",
      "description": "Device inventory, telemetry, and command capabilities",
      "kind": "feature",
      "status": "active",
      "since": "1.0.0",
      "replacementGroup": null
    }
  ],
  "catalog": [
    { "code": "iot.devices.read", "group": "iot.devices", "status": "active", "...": "..." }
  ]
}
```

Field rules:

| Field | Required | Rule |
| --- | --- | --- |
| `code` | yes | Two-segment `{domain}.{group}` group code; `domain` equals the module `domain` (lower kebab-case, hyphens allowed); `group` matches `^[a-z][a-z0-9_]*$`; no wildcard. |
| `name` | yes | Non-empty display name. |
| `description` | no | Capability-area description. |
| `kind` | yes | `baseline` (ordinary authenticated capability set), `feature` (explicitly assigned capability bundle), or `platform` (platform-staff-only). |
| `status` | yes | `active`, `deprecated`, or `retired`; follows `IAM_CATALOG_GOVERNANCE_SPEC.md` lifecycle rules. |
| `since` | recommended | Catalog version that introduced the group. |
| `replacementGroup` | lifecycle | Required for `deprecated`; null or absent for `active`; names an existing group in the merged catalog. |

Rules:

- Group membership is declared only by `permissions.catalog[].group`. A group object `MUST NOT`
  carry `permissionCodes`, patterns, nested groups, or any other member list.
- A manifest that declares `permissions.groups` `MUST` declare a group for every
  `active`/`deprecated` permission in its catalog; a manifest that declares only some groups or
  only some permission `group` values is invalid. Omitting `permissions.groups` entirely is the
  legacy ungrouped form: its permissions stay valid and enforceable, but no group reference may
  resolve to it. A new module `MUST` declare groups from its first catalog.
- An `active` group `MUST` have at least one `active` or `deprecated` member permission. A
  `deprecated` group `MUST` name an existing `replacementGroup` unless a governance exception is
  recorded. A retired permission never contributes to an expansion.
- Group codes are globally unique across the merged catalog and never collide with an atomic
  permission code. Group and permission namespaces are distinct (`PERMISSION_GROUP_SPEC.md` §3).
- A module declares only its own `{domain}.*` groups. Platform-only (`kind = "platform"`) groups
  may only be referenced by platform-scope roles.
- Group identity, expansion, lifecycle, and reference semantics are normative in
  `PERMISSION_GROUP_SPEC.md`; this section defines only the manifest field shape.

## 4. Role Entries

### 3.1 Platform standard roles

Declared only in `iam-kernel`. Other modules must not redefine platform role codes.

### 3.2 Domain standard roles

```json
{
  "code": "iot_field_operator",
  "name": "IoT Field Operator",
  "surface": "organization",
  "scope": "organization",
  "standard": true,
  "assignable": true,
  "bindingPrincipalKind": "organization_membership",
  "permissionGroups": ["iot.devices"],
  "permissionPatterns": ["iot.devices.read", "iot.commands.create"],
  "grantableBy": ["org_admin"],
  "sensitive": false
}
```

Rules:

- Domain role codes must be namespaced by the owning domain.
- `permissionPatterns` must expand only to permissions owned by the same module unless an approved cross-domain exception exists.
- `permissionGroups` is optional and additive to `permissionPatterns`. Its group codes must
  resolve in the merged catalog to active groups; the effective scope is the union of explicit
  patterns and expanded groups. The same-module ownership rule applies to group references unless
  an approved cross-domain exception exists. Organisation/tenant roles must not reference a
  `platform` group.
- `assignable` must be false for roles that are system-only, seed-only, or platform break-glass.
- `bindingPrincipalKind` must match the role scope: `tenant_member`, `organization_membership`, `service_account`, or `platform_staff`.
- `grantableBy` must reference roles or permission codes from the merged catalog; omitted `grantableBy` means no runtime grant API may assign the role.
- `sensitive = true` requires MFA or recent reauthentication for grant, revoke, and update operations.

### 3.3 Role grant extensions

```json
{
  "roleCode": "org_operations",
  "permissionGroups": ["iot.devices"],
  "patterns": ["iot.*"]
}
```

Rules:

- `roleCode` must reference a platform standard role or a domain standard role already discovered in the merged catalog.
- Patterns use the permission wildcard grammar from `PERMISSION_STANDARD_SPEC.md`.
- `permissionGroups` is optional; each entry is a group code owned by the declaring module (or a
  governed cross-domain reference) and expands per `PERMISSION_GROUP_SPEC.md` §5. A wildcard
  pattern never matches a group code.
- Extensions must not grant permissions outside the declaring module's owned domain unless `dependencies.requiresModules` names the owner and governance approves the cross-domain extension.

### 3.4 Assignability And Bootstrap Defaults

Modules may declare role relationship metadata separately when the role entry is owned by another module:

```json
{
  "roleCode": "org_operations",
  "scope": "organization",
  "assignable": true,
  "grantableBy": ["org_admin"],
  "bindingPrincipalKind": "organization_membership",
  "sensitive": false,
  "excludes": []
}
```

Bootstrap defaults are seed-time bindings, not permanent bypasses:

```json
{
  "profile": "dev",
  "principalRef": "seed:organization.owner",
  "roleCode": "org_admin",
  "scopeRef": "seed:organization.root",
  "allowInProduction": false
}
```

Rules:

- `bootstrapDefaults[]` must be idempotent and keyed by stable `principalRef`, `roleCode`, and `scopeRef`.
- Production bootstrap defaults must be least-privilege and must not create live `platform_super_admin` accounts or static super-admin passwords.
- Seed profiles must distinguish dev/test demo users from production owner or operator subjects.
- Bootstrap defaults must not replace runtime role binding authorization; they only initialize known subjects for an environment profile.

## 5. Component Registration

`component.spec.json` `contracts` should include:

```json
"iamModuleManifest": "specs/iam.module.manifest.json"
```

## 6. Validation Rules

| Id | Rule |
| --- | --- |
| R1 | Namespace ownership: module owns only its `domain.*` permissions |
| R2 | No duplicate permission codes across merged modules |
| R3 | Grant patterns must expand against merged permission catalog |
| R4 | Directory refs must resolve |
| R5 | Directory graph must be acyclic |
| R6 | `requiresModules` order must be satisfiable |
| R7 | Disabled modules are excluded from seed materialization |
| R8 | OpenAPI permissions must be subset of manifest permissions |
| R9 | Role assignability metadata must resolve target roles, grantable roles/permissions, binding principal kind, and scope |
| R10 | Sensitive role operations require MFA/reauth policy and audit event mapping |
| R11 | Bootstrap defaults must be idempotent, profile-scoped, and must not seed production super-admin credentials |
| R12 | Group codes are two-segment `{domain}.{group}`, owned by the declaring module's `domain`, globally unique in the merged catalog, and never equal to a permission code |
| R13 | When `permissions.groups` is declared, every `active`/`deprecated` permission has exactly one declared `group` in the same manifest; active groups have at least one active/deprecated member |
| R14 | Group objects carry no duplicated membership (`permissionCodes`, patterns, nested groups); membership comes only from `permissions.catalog[].group` |
| R15 | Group kind is `baseline`, `feature`, or `platform`; status follows the catalog lifecycle; deprecated groups name an existing `replacementGroup`; active groups carry none |
| R16 | `permissionGroups` on role entries and role grant extensions resolve to active groups in the merged catalog; platform groups are referenced only by platform-scope roles |
| R17 | Role `permissionPatterns` never contains a group code; wildcards match only atomic permission codes |
| R18 | Manifests without `permissions.groups` remain legacy-ungrouped, and no group reference may resolve to them; a manifest declaring groups must declare all of them |

Verification: `node <sdkwork-specs>/tools/check-permission-groups.mjs --workspace <sdkwork-space-root>`
(or `--root <repo-root>` for a self-contained repository).
