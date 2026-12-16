# REVIEW-20261216 — Permission, Permission Group, And Resource Standards

- Owner: sdkwork-platform
- Status: standards published; runtime adoption tracked below (open)
- Scope: `PERMISSION_STANDARD_SPEC.md`, `PERMISSION_GROUP_SPEC.md`,
  `IAM_MODULE_MANIFEST_SPEC.md`, `IAM_SPEC.md`, `IAM_APPLICATION_BOOTSTRAP_SPEC.md`,
  `APP_ACCESS_TOKEN_SPEC.md`, `APP_PERMISSION_COMPOSITION_SPEC.md`,
  `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`, `IAM_RBAC_FEDERATION_SPEC.md`,
  `IAM_CATALOG_GOVERNANCE_SPEC.md`, `AUTHORIZATION_STATE_SPEC.md`, `README.md`

## 1. Trigger And Goal

The permission catalog is too large to maintain by repeating explicit code lists in roles,
deploy application access scopes, and consuming applications. The design also lacked an explicit
resource model, an industry-aligned authorization decision order, and a single permission
grouping authority. This review records the regression pass, the design iterations, and the
remaining implementation work needed for commercial delivery.

## 2. Regression Evidence (workspace baseline, 2026-12-16)

Measured over discovered `iam.module.manifest.json` files in `D:/sdkwork-space`:

| Measure | Value | Consequence |
| --- | --- | --- |
| Module manifests | 209 (75 module ids) | Catalog is federated across many repositories. |
| Permissions | 2760 (2399 active) | Explicit per-code maintenance does not scale. |
| Manifests declaring `permissions.groups` | 0 | Grouping is a new standard; no existing contract is silently reinterpreted. |
| Permissions without `action` (and without `resource`) | 361 | Manifest `resource`/`action` fields drift from the code; code must be the authorization identity. |
| Permission codes not prefixed by the manifest `domain` | 136 | Domain aliases (`deploy.*` under `domain: deployment`) exist; migration debt must be visible, not hidden by a parser. |
| Code segment distribution | 1: 4, 2: 31, 3: 1853, 4: 819, 5: 53 | `{domain}.{resource}.{action}` is the minimal convention, not a universal shape. |
| Role `permissionGroups` references | 0 | No consumer breaks when the group model is introduced. |
| Application `backend.accessPermissionGroups` references | 0 | No existing app manifest is reinterpreted. |
| Standard roles missing from `PERMISSION_STANDARD_SPEC.md` | 1 (`org_seat_admin`) | The spec claimed eight immutable roles while IAM code and `iam-kernel` role grants define nine. Fixed in this change. |

The grouping checker passes over the workspace because legacy ungrouped catalogs are explicitly
grandfathered: 0 group declarations and 0 group references means no new failure. The 361
action-less entries and 136 domain-prefixed mismatches remain migration debt recorded here, not
introduced or concealed by this change.

## 3. Design Iterations

### Iteration 1 — Permission grouping and deploy-application association

- Added `PERMISSION_GROUP_SPEC.md`: a permission group is a module-owned bundle of atomic
  permissions, not a principal group, not a role, not a policy, and not a resource group.
- Group code: `{domain}.{group}`; membership is declared only by `permissions.catalog[].group`.
  Groups are a flat partition (no nested groups, no second member list).
- Roles reference groups through `permissionGroups`; role grant extensions can do the same.
- A deploy application's group association is the IAM installation's
  `accessPermissionGroups` (1:1 with `deploy_app`), never a copy on Deploy-owned data. Effective
  app access scope = explicit `accessPermissions` ∪ expanded `accessPermissionGroups`.
- Expansion is live, one level, deterministic, and fail-closed for missing/disabled/retired
  group references. It never uses wildcards and never becomes a permission code in a token.
- Added `kind` (`baseline`, `feature`, `platform`); platform groups are not linkable from tenant
  roles or deploy applications.
- Added `tools/check-permission-groups.mjs` and its library/tests.

### Iteration 2 — Regression against real catalogs

- Replaced the one-shape code grammar with a dotted capability identifier: domain prefix,
  capability/resource path, final action. Deeper resource paths are valid.
- Made the code the sole authorization identity. Manifest `resource`/`action` are canonical only
  for new/migrated catalogs; legacy display values are normalized and never used to match.
- Clarified wildcard matching as `*`, `{prefix}.*` (domain or resource path), and `*.{action}`,
  matching only atomic permission codes. Added literal action semantics: `write`/`manage` do not
  implicitly cover finer actions.
- Added `org_seat_admin` to the standard role table and assignability rules.
- Reconciled the tenant-default organization context with the organization-only login policy
  rule in `IAM_SPEC.md` §5.1 / `API_SPEC.md` §10.4.

### Iteration 3 — Industry cloud alignment

Added an explicit comparison against common cloud IAM constructs (identity-based policy, role
binding, permission set/custom role, policy condition, explicit deny, permission boundary/SCP,
resource hierarchy, resource-based policy, policy simulator) and defined deliberate boundaries
instead of copying another vendor's JSON policy language.

New normative sections in `PERMISSION_STANDARD_SPEC.md`:

- **Resource Model** — permission names a resource type, never an instance; instances are guarded
  by server-resolved isolation keys plus ownership/ACL; `iam_permission_resource` is a display
  catalog and not a permission group or cloud resource group.
- **Authorization Decision Semantics** — resolution order: authenticate/scope → explicit deny →
  allow from server-resolved effective scope → resource-instance/data-scope checks → default deny.
  Tiers 0–2 skip only the allow-permission step.
- **Industry Alignment And Deliberate Boundaries** — no assume-role/STS flow in v1, no tenant
  JSON resource-policy language, no separate SCP, no resource-group axis.
- Effective-permission inspection and group-change impact preview are required governance
  capabilities; the preview is advisory, server enforcement remains authoritative.

## 4. Changed Authorities

| File | Change |
| --- | --- |
| `PERMISSION_GROUP_SPEC.md` | New normative standard: group model, naming, manifest declaration, expansion, role/deployment references, lifecycle, persistence, forbidden patterns, validation, acceptance. |
| `PERMISSION_STANDARD_SPEC.md` | Version 1.1: authority map, grouping, code grammar, resource model, decision semantics, industry alignment, `org_seat_admin`, tenant/organization login reconciliation. |
| `IAM_MODULE_MANIFEST_SPEC.md` | Version 1.1: `permissions.groups`, `permission.group`, `permissionGroups` on roles/extensions, rules R12–R18, canonical resource/action guidance. |
| `IAM_SPEC.md` | Version 1.3: group catalog/persistence, installation `access_permission_groups`, `permissionGroups.list`, effective scope rules. |
| `IAM_APPLICATION_BOOTSTRAP_SPEC.md` | Version 1.5: `accessPermissionGroups` on provision/update/enable/read and manifest mapping. |
| `APP_ACCESS_TOKEN_SPEC.md` | Version 1.2: issuance intersects caller scope with effective installation access scope. |
| `APP_PERMISSION_COMPOSITION_SPEC.md` | Version 1.1: groups inherit with the catalog; consumer references by code; group codes never route permissions. |
| `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` | Version 1.1: enable step accepts group links; Deploy stores no copy. |
| `IAM_RBAC_FEDERATION_SPEC.md` | Version 1.1: materializes `iam_permission_group` / membership; group vs directory group distinction. |
| `IAM_CATALOG_GOVERNANCE_SPEC.md` | Version 1.1: group membership/kind lifecycle and checker. |
| `AUTHORIZATION_STATE_SPEC.md` | Group membership/reference changes advance the epoch and need no re-login/re-provisioning. |
| `README.md` | Index and task-matrix rows for grouping/deploy association and the checker. |
| `tools/check-permission-groups.mjs`, `tools/lib/permission-groups.mjs`, `tools/check-permission-groups.test.mjs` | New validator (including `--require-groups` migration gate) and 10 tests. |

## 5. Verification

```bash
# New grouping checker tests: 10 pass
node --test tools/check-permission-groups.test.mjs

# Existing permission gates regression: 15 pass
node --test tools/check-permission-composition.test.mjs tools/check-app-permission-tiers.test.mjs tools/align-permission-composition.test.mjs

# Full workspace (209 manifests, 75 modules): pass; legacy ungrouped catalogs allowed
node tools/check-permission-groups.mjs --workspace D:/sdkwork-space
# -> permission group check passed
# After migration, the per-repository gate adds: --require-groups
```

Operational note: `--workspace` is required when a manifest references groups owned by a
dependency module; `--root` checks a self-contained repository. The workspace scan currently
takes roughly one minute and passes with 0 group declarations.

## 6. Commercial-Readiness Gaps (Runtime Adoption)

This change is a standards and static-validator change. The following are **not yet implemented**
and gate commercial operation. Treat this list as the delivery backlog, not as optional polish:

| Priority | Gap | Owner |
| --- | --- | --- |
| P0 | `sdkwork-iam` schema/materialization for `iam_permission_group` and `permission.group`; migrations and backfill. | sdkwork-iam |
| P0 | Provision/update/enable/read APIs accept and return `accessPermissionGroups`; token issuance consumes the effective union; audit events include group diffs. | sdkwork-iam (+ generated SDKs) |
| P0 | Runtime expansion resolver: one-level, literal codes, fail-closed, epoch/cache invalidation, no client-side expansion. | sdkwork-iam, web framework |
| P0 | Add groups to module manifests and move long role/application lists to group references. Current baseline: 0 of 209 manifests declare groups; 361 permissions lack `action`; 136 codes do not match their manifest domain. | every module owner |
| P1 | `permissionGroups.list`, effective-permission inspection, group-change impact preview and admin UI. | sdkwork-iam + admin console |
| P1 | Normalize legacy manifest `resource`/`action` fields and migrate domain aliases before the next breaking catalog release. | every module owner |
| P1 | Add runtime tests for explicit-deny precedence, fail-closed expansion, caller ∩ installation intersection with groups, and epoch changes. | sdkwork-iam |
| P2 | Decide the long-term policy-type roadmap (resource policy, boundary/SCP, assume-role) through ADRs; do not add vendor JSON syntax ad hoc. | sdkwork-platform |

## 7. Review Decision

The standard set is internally consistent and aligned with the shared cloud IAM model at the
contract level: default deny, explicit deny precedence, least privilege, scoped role bindings,
permission bundles, resource-type/instance separation, tenant/organization isolation, auditable
change, and fail-closed group expansion. It is **not** yet a commercial runtime delivery until
the P0 items above land and the workspace catalog migration completes. Subsequent feature work
`MUST` cite this review and close the corresponding gap before claiming the permission system is
commercially delivered.
