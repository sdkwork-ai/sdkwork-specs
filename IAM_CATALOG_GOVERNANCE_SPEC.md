# IAM Catalog Governance Standard

- Version: 1.1
- Scope: permission and role catalog versioning, deprecation, registry snapshots, and migration control
- Related: `IAM_RBAC_FEDERATION_SPEC.md`, `PERMISSION_STANDARD_SPEC.md`, `PERMISSION_GROUP_SPEC.md`, `GOVERNANCE_SPEC.md`, `MIGRATION_SPEC.md`, `RELEASE_SPEC.md`, `SECURITY_SPEC.md`

## 1. Change Types

| Type | Examples | Requirement |
| --- | --- | --- |
| Clarification | Display name, docs | Validate only |
| Additive | New permission, new domain role, new dept template, new permission group | `iam:modules:validate` + materialize; adding a permission to an existing group widens every role/installation that links it and needs security review |
| Deprecating | Rename permission or group, narrow role grant, deprecate a group | `replacementCode` / `replacementGroup`, deprecation window, migration note |
| Breaking | Remove permission, change group membership or group kind, change binding semantics | ADR, migration plan, release gate, `catalogVersion` bump |

## 2. Registry Artifacts

Every materialization must produce:

- Database rows in `iam_module_registry_snapshot`
- Database rows in `iam_catalog_materialization`
- File artifact `iam/registry/iam-registry.lock.json` at the application root

Lock file minimum shape:

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.iam.registry.lock",
  "materializedAt": "2026-06-21T00:00:00Z",
  "profile": "operational",
  "modules": [
    { "moduleId": "iam-kernel", "catalogVersion": "1.0.0", "manifestSha256": "..." }
  ],
  "permissionCount": 0,
  "roleCount": 0
}
```

## 3. Deprecation Rules

- `status = deprecated` requires `replacementCode` or an approved exception.
- Deprecated permissions remain readable in authorization evaluation until the published retirement date.
- `status = retired` permissions must fail closed for new grants and should fail closed for evaluation after retirement unless an exception is recorded.
- Permission groups follow the same lifecycle under `PERMISSION_GROUP_SPEC.md` §9:
  `deprecated` requires `replacementGroup` (or a recorded exception) and remains resolvable for
  existing references; newly authored manifest/update references must target active groups; a
  retired group or a group owned by a disabled module fails closed. Unlike an atomic permission,
  group membership is live: adding or removing a member permission is a catalog-breaking
  change that must bump `catalogVersion`, refresh the registry lock, and advance the
  authorization epoch.
- A group's members are derived only from `permissions.catalog[].group`. Governance reviews the
  group object and the permission entries together; a separate member list in the group object
  is invalid.

## 4. Security Rules

- Catalog changes that broaden `platform_super_admin` grants require security review.
- Deny bindings take precedence over allow bindings.
- Materialization is not a substitute for bootstrap operator creation; credentials must not be synthesized by catalog seed.
- Role assignment APIs must reject `iam_role_exclusion` conflicts before persisting allow bindings.

## 5. Verification

Application roots with IMF must run:

```bash
pnpm run admin:iam-modules:validate
pnpm run test:iam-standard-governance
node ../sdkwork-specs/tools/check-permission-groups.mjs --workspace <sdkwork-space-root>
```

Release gates should include lock file drift checks when IMF is enabled.
