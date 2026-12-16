# Permission Group Standard

- Version: 1.0
- Status: normative
- Scope: permission grouping model, group identity, module-manifest declaration, membership
  expansion, role and deploy-application group references, lifecycle, and validation
- Related: `PERMISSION_STANDARD_SPEC.md`, `IAM_MODULE_MANIFEST_SPEC.md`, `IAM_SPEC.md`,
  `IAM_APPLICATION_BOOTSTRAP_SPEC.md`, `APP_PERMISSION_COMPOSITION_SPEC.md`,
  `APP_ACCESS_TOKEN_SPEC.md`, `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`,
  `AUTHORIZATION_STATE_SPEC.md`, `IAM_CATALOG_GOVERNANCE_SPEC.md`, `IAM_RBAC_FEDERATION_SPEC.md`

This standard defines how SDKWork groups atomic permissions so that modules, roles, and deploy
applications can reference a small number of stable bundles instead of repeating long permission
code lists. It does not change who is allowed to do what: an atomic permission remains the only
authorization unit that a server evaluates.

## 1. Purpose And Invariants

| Term | Definition |
| --- | --- |
| Atomic permission | A stable dotted capability code (minimally `{domain}.{resource}.{action}`, with the resource path allowed to be deeper) declared in an IMF module catalog. It is the unit of route enforcement, role matching, and token `permission_scope`. |
| Permission group | A named, module-owned partition of that module's permission catalog. It is a bundle of atomic permissions, referenced by its group code. |
| Group member | A permission whose catalog entry declares `"group": "<groupCode>"`. |
| Group reference | A group code placed in a role's `permissionGroups` or an installation's `accessPermissionGroups`. |
| Expansion | The deterministic set of permission codes derived from a group reference against the merged active catalog. |

Invariants:

- A permission `MUST` belong to exactly one group of its owning module once the module declares
  groups. A permission is never a member of two groups.
- A group `MUST` be owned by exactly one module and `MUST` contain only permissions owned by that
  module. A group never owns permissions and never creates a new permission code.
- A group `MUST NOT` contain another group. Group expansion is one level deep, never recursive.
- A group reference is a declaration-time shorthand. It is never stored as an enforced
  permission code, never signed into a token, and never accepted by a field that requires an
  atomic permission.
- Linking a group never grants authority by itself: it adds the group's member permissions to the
  enclosing role or installation scope, and the normal assignability, login-scope,
  ownership/ACL, intersection, and route checks still decide access.
- A permission group is a capability bundle, not an identity group. It is never a role-binding
  principal, never a member of `iam_group`/`iam_group_member`, never a resource type, and never
  a route permission. Roles are assigned to principal bindings; permission groups are referenced
  by roles, installations, and manifests.
- Group expansion `MUST NOT` use wildcards. A wildcard in a permission-granting field matches
  atomic permission codes only (`PERMISSION_STANDARD_SPEC.md` §Permission Codes); it never matches
  a group code.
- Unknown, disabled-module, or retired group references `MUST` fail closed. A resolver `MUST NOT`
  silently drop the reference, treat an empty expansion as "all permissions", or fall back to `*`.

### Group, Role, Policy, And Principal Group

| Concept | What it is | What it is not |
| --- | --- | --- |
| Permission group | Module-owned named bundle of atomic permissions; the unit of catalog composition and deploy-application linking. | Not a principal, not a role, not a policy condition, not a resource group. |
| Role | Assignable permission bundle with scope, assignability, and sensitivity metadata. | Not an assumable identity; permission groups inside it only contribute effective permissions. |
| Policy / data scope | Server-evaluated conditions and row scopes that narrow an allow. | Not a place to list capabilities; cannot grant a permission by itself. |
| User group (`iam_group`) | Directory collection of subjects for membership/administration. | Not a permission group; never referenced by `permissionGroups` or `accessPermissionGroups`. |
| Resource type | Domain resource identity named by the permission code's capability path. | Not a permission group, even if the same wording is used. |

## 2. Authority Map

| Concern | Authority |
| --- | --- |
| Atomic permission grammar, roles, assignability, actor surfaces, authorization tiers | `PERMISSION_STANDARD_SPEC.md` |
| Group model, naming, expansion, group-reference semantics | this standard |
| Group declaration and membership fields in an IMF module manifest | `IAM_MODULE_MANIFEST_SPEC.md` §Permission Entries |
| Materialized catalog, authorization epoch, cache invalidation | `IAM_RBAC_FEDERATION_SPEC.md`, `AUTHORIZATION_STATE_SPEC.md` |
| Role persistence and runtime `permission_scope` resolution | `IAM_SPEC.md` §7 |
| Deploy application ↔ installation anchor and access scope storage | `IAM_APPLICATION_BOOTSTRAP_SPEC.md`, `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` |
| Installation access permission intersection on token issuance | `APP_ACCESS_TOKEN_SPEC.md` §8.8 |
| Permission catalog inheritance in consuming applications | `APP_PERMISSION_COMPOSITION_SPEC.md` |
| Group lifecycle, replacement, deprecation, release gates | `IAM_CATALOG_GOVERNANCE_SPEC.md` |

## 3. Group Identity And Naming

Format: `{domain}.{group}`

| Segment | Rule |
| --- | --- |
| `domain` | Exactly the owning module's manifest `domain`; lower kebab-case as defined by `NAMING_SPEC.md` (hyphens allowed, for example `terminal-local-runtime.devices`). |
| `group` | Lower snake_case: `^[a-z][a-z0-9_]*$`. Describes a capability area, not a UI menu and not a technical table name. |

Examples: `iam.consumer_baseline`, `commerce.catalog`, `iot.devices`, `shop.orders`.

Rules:

- A group code has exactly two dot-separated segments and no wildcard character. Its type comes
  from the field that carries it, never from its segment count or a string prefix.
  Implementations `MUST NOT` accept a group code in `x-sdkwork-permission`, route-manifest
  `required_permission`, frontend `requiredPermission`, role `permissionPatterns`, token
  `permission_scope`, OAuth scope, or any other field defined as accepting a permission code or
  pattern. A validator reports such a value as an invalid permission code, not as a group.
- A group code `MUST NOT` equal any atomic permission code in the merged catalog. It may use the
  same wording as a resource type key (for example the group `iot.devices` bundles permissions
  under the resource type `iot.devices`); the fields are distinct and a group code is never
  substituted for a resource type key in a route or a data query.
- Group codes are globally unique across the merged catalog. Two modules `MUST NOT` declare the
  same group code.
- A module `MUST NOT` declare, rename, deprecate, or reference another module's group as its own.
- A module owns its group codes. Renaming a group code is a breaking change: retire the old group
  and add the new one with `replacementGroup` per §9.

## 4. Module Manifest Declaration

The owning module declares group metadata under `permissions.groups[]` and assigns each
permission through `permissions.catalog[].group`. The full field table lives in
`IAM_MODULE_MANIFEST_SPEC.md`; the normative shape is:

```json
{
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
    ]
  }
}
```

Rules:

- `permissions.groups` is authoritative for group identity, display metadata, kind, and lifecycle.
  `permissions.catalog[].group` is authoritative for membership. A group object `MUST NOT` also
  carry `permissionCodes`, patterns, or nested group references; duplicating membership in two
  places is forbidden because the copies drift.
- When a manifest declares `permissions.groups`, every permission in its catalog with status
  `active` or `deprecated` `MUST` declare a `group` that exists in that manifest's
  `permissions.groups`. A permission whose `group` names an undeclared group, another module's
  group, or a group of a different domain is invalid.
- A `retired` permission `MAY` keep its historical `group` value or set it to `null`; it never
  contributes to an expansion.
- An `active` group `MUST` have at least one `active` or `deprecated` member permission. If all
  members are retired, the group `MUST` be `deprecated` or `retired` instead of silently expanding
  to an empty set.
- `kind` is one of:

  | Kind | Meaning | Reference rules |
  | --- | --- | --- |
  | `baseline` | The owning surface's ordinary authenticated capability set (for example the consumer baseline behind the standard `app_user` role). | May be referenced by standard baseline roles and by deploy-application access scope. |
  | `feature` | A capability bundle enabled, assigned, or linked explicitly. | May be referenced by assignable roles and by deploy-application access scope. |
  | `platform` | Platform-staff-only operational capability. | Only platform-scope roles in `iam-kernel` may reference it. Organization/tenant roles and deployment `accessPermissionGroups` `MUST NOT` reference it. |

- `status` is `active`, `deprecated`, or `retired`. `since` is the catalog version that introduced
  the group. A `deprecated` group `MUST` name an existing `replacementGroup` (or a governance
  exception recorded in `IAM_CATALOG_GOVERNANCE_SPEC.md`). An `active` group `MUST NOT` carry a
  non-null `replacementGroup`.
- Migration: existing module manifests that omit `permissions.groups` remain valid legacy
  catalogs and their permissions remain enforceable, but they expose no groups and no group
  reference may resolve to them. A new module `MUST` declare groups from its first published
  catalog. A manifest `MUST` add complete groups before any group reference is introduced; a
  manifest that declares only some groups or only some `permission.group` values is invalid.
- Group declarations are platform/module-authored catalog data. Tenant-authored custom roles `MAY`
  reference active groups but `MUST NOT` create, edit, or delete a group.

## 5. Membership Expansion

`expandPermissionGroups(refs, mergedCatalog)` resolves a list of group references:

```text
for each ref in refs:
  group = mergedCatalog.groups[ref]
  if group is missing, belongs to a disabled module, or status == "retired":
    fail closed (error naming ref)          # never skip, never widen
  for each permission in mergedCatalog.permissions where permission.group == ref:
    if permission.status in { "active", "deprecated" }:
      add permission.code to result
result = sorted, de-duplicated permission code set
```

Rules:

- Expansion is evaluated against the current merged catalog and current module enablement at the
  moment a scope is resolved. It is not frozen into role rows, installation rows, or credentials.
- Expansion is a set union with any explicit permission patterns or codes in the same scope. It
  never removes or weakens explicit entries, and an explicit entry never replaces group
  membership.
- A group reference resolves to the same set for every subject. The result is then subject to the
  ordinary role binding, login scope, ownership/ACL, tenant/organization isolation, and
  caller ∩ installation intersection rules.
- A deprecated member permission remains in the expansion with its existing code until it is
  retired; its `replacementCode` guides migration, not automatic substitution into a grant.
- Adding or removing a member permission changes every role and installation that references the
  group. That is intended: the group is a live binding. The catalog change `MUST` advance the
  authorization epoch and invalidate affected scope caches as required by
  `AUTHORIZATION_STATE_SPEC.md`; the effective change `MUST` apply without re-login or
  re-provisioning.
- Scope resolution `MUST` surface a failed expansion (for example a referenced group was retired
  or its module was disabled) as an authorization failure, not as an empty permission set that
  could be mistaken for "no restriction". Operators repair the reference to a replacement group.

## 6. Role References

Role entries and role grant extensions may add an optional `permissionGroups` array next to
`permissionPatterns`:

```json
{
  "roleCode": "org_operations",
  "permissionGroups": ["iot.devices", "iot.alerts"],
  "patterns": ["iot.reports.read"]
}
```

Rules:

- A role's effective permission scope is the union of its explicit `permissionPatterns` and the
  expanded group references. For a tenant/organization role, both sources `MUST` stay inside the
  owning module's domain unless a cross-domain exception is declared through
  `dependencies.requiresModules` and governance, exactly as for explicit patterns.
- A role whose scope is `organization` or `tenant` `MUST NOT` reference a `platform` group. A
  platform-scope role may reference `baseline`, `feature`, and `platform` groups that resolve in
  the merged catalog.
- `permissionGroups` does not replace `permissionPatterns` and does not change wildcard
  semantics. A wildcard pattern still matches only atomic permission codes.
- Role assignability, `grantableBy`, `sensitive`, separation-of-duty exclusions, and MFA/reauth
  requirements `MUST` be derived from the role's effective permissions after expansion. A group
  reference never bypasses them.
- `roleGrantExtensions` may add group references with the same ownership, domain, and assignability
  rules. Omitting a field means empty; a group reference entry that cannot resolve is invalid.
- Custom tenant roles may reference active groups in their permission editor. The server `MUST`
  expand the references server-side and `MUST NOT` accept client-supplied expanded code arrays as
  a substitute for the referenced groups.

## 7. Deploy Application Association

A deploy application's permission-group association is the `accessPermissionGroups` list on its
IAM installation. The deploy application and its installation are 1:1 anchored by
`deploy_application_id` (`APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`); therefore this list is the
deploy application's permission-group association without creating a second authority.

Rules:

- `iam_application_installation` (wire name "installation") `MUST` persist `accessPermissionGroups`
  as a list of group codes, distinct from the existing explicit `accessPermissions` list. The
  canonical storage field and the provisioning/update request/response field is
  `accessPermissionGroups` (snake-case storage `access_permission_groups`); responses for
  `installations.retrieve`, `installations.list`, and management reads include it.
- `deploy_app` and Deploy-owned tables `MUST NOT` store a copy of the group list or its expanded
  permissions. Deploy reads the association from the IAM installation and displays it; the
  installation remains the write authority. A deploy application/installation mismatch is a
  reconciliation defect, not a fallback.
- Provision (`installations.create`, `installations.provision`,
  `installations.management.create`) and update (`installations.update`,
  `installations.management.update`, `installations.management.enable`) commands accept
  `accessPermissionGroups` as a string array, defaulting to `[]` when omitted. An explicit `[]`
  means "no group-derived scope" and `MUST NOT` be replaced by a default.
- `agent.app.config.json` `backend.accessPermissionGroups` declares the default references that
  bootstrap maps into the installation. Bootstrap `MUST` fail closed naming an unresolved group
  instead of dropping it. Existing `backend.accessTokenPermissionScope` / `backend.permissionScope`
  and installation `accessPermissions` remain the explicit residual permission list.
- Effective installation access set:

  ```text
  effectiveAccessPermissions = explicit accessPermissions
                             ∪ expandPermissionGroups(accessPermissionGroups, mergedCatalog)
  ```

  An explicit code that is already a group member is de-duplicated; a group member `MUST NOT` be
  copied into `accessPermissions` merely to "materialize" the group.
- On create, update, or enable, every referenced group `MUST` resolve to an `active` group in an
  enabled module, be owned by its declared module, and `MUST NOT` have kind `platform`. An unknown,
  retired, deprecated-as-new, foreign-domained, or platform group fails the command with a
  validation/conflict error naming the group code; the installation is not silently created or
  widened.
- A reference already stored on an installation when its group is later deprecated remains
  resolvable until that group is retired. A retired referenced group fails closed during
  resolution and the installation `MUST` be updated to a replacement group before it can issue
  new credentials. Validation of new manifests and update requests rejects a newly introduced
  reference to a deprecated or retired group.
- Group-link changes are sensitive administrative changes: they require the existing
  installation management permission (`iam.installations.update` or its assigned operation
  permission), and they emit an audit event with the installation id, deploy application anchor,
  actor, before/after group codes, and catalog version. Adding or removing a group reference does
  not grant roles to any user and does not widen a user's session scope.
- Token issuance uses the effective installation access set as the "installation `access_permissions`"
  input of `APP_ACCESS_TOKEN_SPEC.md` §8.8: issued `permission_scope` is still the intersection
  of the caller's session scopes and the effective set. `access_permission_groups` is not copied
  into a credential; only the resolved intersection is resolved server-side for the session.
- The app-facing contract and any admin UI `MUST` read the effective codes from IAM (or from a
  generated IAM response), not from a locally maintained array. Frontend route/menu `can()` checks
  still test atomic permission codes.

## 8. Composition Inheritance

- `APP_PERMISSION_COMPOSITION_SPEC.md` catalog inheritance includes each referenced manifest's
  `permissions.groups` and membership (`permission.group`). `inheritPermissions = true` inherits
  both the group metadata and its atomic permissions.
- A consuming application `MUST` reference inherited groups by code in its manifest's
  `backend.accessPermissionGroups` or in its own module manifest role entries. It `MUST NOT`
  restate the group's permission codes or declare a parallel local group catalog for a
  dependency-owned domain.
- Application-owned groups live only in the application's own `specs/iam.module.manifest.json`.
  Overrides may replace a permission code or route hint as before; an override `MUST NOT` silently
  change group membership, introduce a grandfathered wildcard group, or bypass server enforcement.
- A group reference in a consumer manifest `MUST` resolve against the inherited dependency
  catalogs or the application-owned catalog. An unresolvable reference fails composition
  validation.
- OpenAPI `x-sdkwork-permission` and route-manifest `required_permission` stay atomic permission
  codes; a group code is never a route permission declaration.

## 9. Lifecycle And Governance

- Group creation, metadata changes, membership changes, deprecation, and retirement follow
  `IAM_CATALOG_GOVERNANCE_SPEC.md`. Adding or removing a member permission, renaming a group code,
  or changing a group's `kind` is catalog-breaking and `MUST` bump `catalogVersion` and produce a
  new registry lock snapshot.
- `deprecated` groups remain resolvable for existing role and installation references and are
  listed with their `replacementGroup`. They `MUST NOT` be newly referenced by a manifest,
  provisioning, or update command. A group with no remaining references and no replacement path
  `MAY` be retired only under the governance retirement gate; its references then fail closed
  instead of silently disappearing.
- Removing a permission from a group is a breaking change for every role and installation that
  references the group. It `MUST` be reviewed as a scope-narrowing catalog change; adding a
  permission to an existing group is a scope-widening change and `MUST` be reviewed as such.
  Neither change requires editing role or installation rows.
- Before a group membership, kind, status, or reference change is published, the catalog tooling
  `MUST` produce a change-impact report naming every affected role and every affected
  installation (by deploy application anchor), the before/after expanded permission set, and
  whether the change widens or narrows each scope. The report is advisory evidence for the
  approving operator; it does not replace runtime enforcement or the epoch/cache rules.
- The IAM admin surface `MUST` provide an effective-permission inspection for a principal scope
  and for an installation access scope: the resolved atomic permissions, the role bindings and
  group references that produced them, and any explicit deny/exclusion that removed one.
  Untraceable permissions are a defect. Frontends `MUST NOT` compute this list from local
  constants.
- `iam-kernel` owns no permission group on behalf of another module except platform-owned groups
  it declares itself. Modules own their groups; `iam` materialization only mirrors the declaring
  catalog.
- Cross-domain role composition `MUST` use the existing `dependencies.requiresModules` plus
  governance exception and `roleGrantExtensions` mechanisms. There is no cross-module group
  composition object.

## 10. Persistence And Caching

- IAM persists the materialized group catalog from the IMF registry (group code, owning module id
  and domain, name/description, kind, status, since, replacement group). Membership derives from
  the materialized permission rows' `group` field; `IAM_SPEC.md` §7 owns the physical schema.
- The physical authority is `iam_permission_group` plus membership column
  `iam_permission.group_code`; localized labels live in `iam_permission_group_translation`
  keyed by `(group_code, locale)` with `iam_permission_group.name` as the canonical fallback.
  Translation rows are display data and do not advance the authorization epoch.
- The installation stores `accessPermissionGroups` separately from its explicit
  `accessPermissions` (physical `access_permission_groups_json` /
  `access_permissions_json`). Provision/update payloads and installation read projections use the
  same `accessPermissionGroups` field. Persisting only the expanded code list is forbidden because
  it loses the live group binding and drifts when membership changes.
- Resolved scopes (roles, session `permission_scope`, installation effective access) are cacheable
  only under the authorization scope and epoch rules of `AUTHORIZATION_STATE_SPEC.md`. A group
  catalog or membership change, module enablement change, or installation group-link change
  advances the epoch and invalidates affected entries. A cached expansion `MUST NOT` outlive
  `catalogVersion`/epoch changes.
- An installation or role `MUST NOT` store the expanded group result as its only source. If a
  materialized cache exists it is derived data tagged with the catalog version/epoch and is
  rebuildable from the group references.

## 11. Forbidden Patterns

- Copying a group's permission codes into `accessPermissions`, a role's `permissionPatterns`, a
  consumer local constants file, or a local group catalog.
- Declaring a second group-membership list on the group object or on an application manifest.
- Accepting a two-segment group code where a permission code or pattern is required, or matching
  a group code with `*` / `{domain}.*` / `*.{action}` wildcards.
- Letting a tenant `org_admin`, a tenant role, a tenant custom role, or a deploy-application
  access scope reference a `platform` group.
- Resolving a missing, disabled, or retired group as an empty contribution, or treating an empty
  expansion as `*`.
- Storing role or deployment group association only in the deploy application, frontend cache,
  or compiled artifact, or using deploy application metadata as a parallel authority.
- Expanding groups on the client and sending the expanded code list as the grant authority.

## 12. Validation

Module and application repositories `MUST` be checked with:

```bash
node <sdkwork-specs>/tools/check-permission-groups.mjs --root <repo-root>
node <sdkwork-specs>/tools/check-permission-groups.mjs --workspace <sdkwork-space-root>
```

Use `--workspace` whenever a manifest references groups owned by dependency modules; group
resolution spans module repositories. `--root` checks a self-contained repository.
New or migrated module repositories `MUST` add `--require-groups`, which rejects a catalog with
active permissions but no `permissions.groups`; legacy repositories may omit the flag during
migration.

For the initial workspace migration, `node <sdkwork-specs>/tools/align-permission-groups.mjs
--workspace <sdkwork-space-root> [--write]` deterministically derives one group per owning module
and capability path for manifests that declare no groups. It leaves manifests with existing
groups untouched; curated group boundaries are never rewritten by the migration helper.

The checker validates, for every `specs/iam.module.manifest.json` and `agent.app.config.json`
it discovers:

| Id | Rule |
| --- | --- |
| PG1 | Group code syntax is `{domain}.{group}` and the domain equals the manifest `domain`. |
| PG2 | Group codes are unique in the manifest (and across a checked workspace); permission codes stay distinct from group codes. |
| PG3 | When `permissions.groups` is declared, every `active`/`deprecated` permission declares exactly one existing `group`; the module declares all groups or none. |
| PG4 | Group `kind` and `status` are valid; active groups have at least one active/deprecated member; deprecated groups name an existing replacement group; active groups have no replacement group. |
| PG5 | `permissionGroups` on role entries and role grant extensions resolve to groups; static references target active groups; platform groups are referenced only by platform-scope roles. |
| PG6 | `agent.app.config.json` `backend.accessPermissionGroups` entries resolve to active non-platform groups in enabled module manifests. |
| PG7 | No group declares `permissionCodes`, patterns, or nested groups; membership appears only via `permissions.catalog[].group`. |

Runtime checks (expansion fail-closed, epoch/cache invalidation, installation intersection,
auditability) are normative acceptance criteria for the IAM and Deploy implementations; the
static checker does not replace the required runtime tests in `AUTHORIZATION_STATE_SPEC.md` and
`APP_ACCESS_TOKEN_SPEC.md`.

## 13. Acceptance Checklist

- [ ] Every new or migrated module declares `permissions.groups[]` and sets `group` on every
      active/deprecated permission; membership is not duplicated anywhere else.
- [ ] Group codes use the two-segment `{domain}.{group}` namespace and never appear in
      permission-only fields, wildcards, or tokens.
- [ ] Roles and role grant extensions reference groups via `permissionGroups`; scheme, kind,
      ownership, and assignability rules are enforced after expansion.
- [ ] Deploy application association is persisted on its installation as
      `accessPermissionGroups`; Deploy stores no copy; the effective set is the union of explicit
      codes and expanded groups, and token issuance still intersects caller and installation scope.
- [ ] Missing/disabled/retired group references fail closed; catalog/membership changes advance
      the authorization epoch and apply without re-login or re-provisioning.
- [ ] `tools/check-permission-groups.mjs` passes for every touched module and application, and
      runtime expansion/epoch tests cover the touched path.
