import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkPermissionGroups } from './lib/permission-groups.mjs';

const CHECKER = path.resolve(import.meta.dirname, 'check-permission-groups.mjs');

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function workspaceRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-permission-groups-'));
}

function manifest(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'sdkwork.iam.module',
    moduleId: 'iot',
    domain: 'iot',
    permissions: {
      groups: [
        {
          code: 'iot.devices',
          name: 'IoT devices',
          description: 'Device inventory and command capabilities',
          kind: 'feature',
          status: 'active',
          since: '1.0.0',
          replacementGroup: null,
        },
      ],
      catalog: [
        {
          code: 'iot.devices.read',
          name: 'Read IoT devices',
          resource: 'iot.devices',
          action: 'read',
          status: 'active',
          since: '1.0.0',
          replacementCode: null,
          group: 'iot.devices',
        },
      ],
    },
    ...overrides,
  };
}

function addIotModule(root, value = manifest()) {
  writeJson(path.join(root, 'sdkwork-iot/specs/iam.module.manifest.json'), value);
}

function addAppConfig(root, accessPermissionGroups, repoName = 'sdkwork-iot-app') {
  writeJson(path.join(root, repoName, 'agent.app.config.json'), {
    applicationCode: 'iot-app',
    backend: { accessPermissionGroups },
  });
}

function addOrgRoleManifest(root, role) {
  const value = manifest();
  value.roles = { domainStandardRoles: [role] };
  writeJson(path.join(root, 'sdkwork-iot/specs/iam.module.manifest.json'), value);
}

function runCli(...args) {
  return spawnSync(process.execPath, [CHECKER, ...args], { encoding: 'utf8' });
}

test('valid manifest, role reuse, and deployment group link pass in workspace mode', () => {
  const root = workspaceRoot();
  const value = manifest({
    roles: {
      domainStandardRoles: [
        {
          code: 'iot_field_operator',
          scope: 'organization',
          permissionGroups: ['iot.devices'],
          permissionPatterns: ['iot.devices.read'],
        },
      ],
      roleGrantExtensions: [{ roleCode: 'org_operations', permissionGroups: ['iot.devices'] }],
    },
  });
  addIotModule(root, value);
  addAppConfig(root, ['iot.devices']);

  const issues = checkPermissionGroups({ workspace: root });
  assert.deepEqual(issues, []);

  const result = runCli('--workspace', root);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /permission group check passed/u);
});

test('legacy ungrouped manifest remains valid when no group or role group reference is used', () => {
  const root = workspaceRoot();
  addIotModule(root, {
    schemaVersion: 1,
    kind: 'sdkwork.iam.module',
    moduleId: 'iot',
    domain: 'iot',
    permissions: {
      catalog: [
        {
          code: 'iot.devices.read',
          name: 'Read IoT devices',
          resource: 'devices',
          action: 'read',
          status: 'active',
          since: '1.0.0',
          replacementCode: null,
        },
      ],
    },
  });

  assert.deepEqual(checkPermissionGroups({ workspace: root }), []);
});

test('declaring groups requires every active or deprecated permission to reference a declared group', () => {
  const root = workspaceRoot();
  const value = manifest();
  delete value.permissions.catalog[0].group;
  addIotModule(root, value);

  const issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('must declare group')));

  const unknown = manifest();
  unknown.permissions.catalog[0].group = 'iot.missing';
  addIotModule(root, unknown);
  const unknownIssues = checkPermissionGroups({ workspace: root });
  assert.ok(unknownIssues.some((issue) => issue.includes('iot.missing')));
});

test('group codes are two-segment, domain-owned, and cannot carry duplicated membership', () => {
  const root = workspaceRoot();
  const value = manifest();
  value.permissions.groups[0].code = 'iot.devices.group';
  value.permissions.groups[0].permissionCodes = ['iot.devices.read'];
  addIotModule(root, value);

  const issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('two-segment')));
  assert.ok(issues.some((issue) => issue.includes('permissionCodes')));

  const foreign = manifest();
  foreign.permissions.groups[0].code = 'shop.orders';
  addIotModule(root, foreign);
  const foreignIssues = checkPermissionGroups({ workspace: root });
  assert.ok(foreignIssues.some((issue) => issue.includes('owning manifest domain')));
});

test('duplicate group codes across modules and empty active groups are rejected', () => {
  const root = workspaceRoot();
  addIotModule(root, manifest());
  const second = manifest({
    moduleId: 'shop',
    domain: 'shop',
    permissions: {
      groups: [{ ...manifest().permissions.groups[0], code: 'iot.devices' }],
      catalog: [],
    },
  });
  writeJson(path.join(root, 'sdkwork-shop/specs/iam.module.manifest.json'), second);

  const issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('already declared')));
  assert.ok(issues.some((issue) => issue.includes('has no active or deprecated member')));

  const empty = manifest();
  empty.permissions.catalog[0].status = 'retired';
  addIotModule(root, empty);
  writeJson(path.join(root, 'sdkwork-shop/specs/iam.module.manifest.json'), manifest({
    moduleId: 'shop',
    domain: 'shop',
    permissions: {
      groups: [{ ...manifest().permissions.groups[0], code: 'shop.orders' }],
      catalog: [{ ...manifest().permissions.catalog[0], code: 'shop.orders.read', group: 'shop.orders' }],
    },
  }));
  const emptyIssues = checkPermissionGroups({ workspace: root });
  assert.ok(emptyIssues.some((issue) => issue.includes('active group iot.devices has no active or deprecated member')));
});

test('deprecated group lifecycle requires a replacement and active groups carry none', () => {
  const root = workspaceRoot();
  const value = manifest();
  value.permissions.groups[0].status = 'deprecated';
  value.permissions.groups[0].replacementGroup = 'iot.missing';
  value.roles = {
    domainStandardRoles: [
      { code: 'iot_reader', scope: 'organization', permissionGroups: ['iot.devices'] },
    ],
  };
  addIotModule(root, value);
  let issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('replacementGroup')));
  assert.ok(issues.some((issue) => issue.includes('status is deprecated')));

  const active = manifest({
    roles: {
      domainStandardRoles: [
        { code: 'iot_reader', scope: 'organization', permissionGroups: ['iot.devices'] },
      ],
    },
  });
  active.permissions.groups[0].replacementGroup = 'iot.devices';
  addIotModule(root, active);
  issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('must be null or absent')));
});

test('role group references resolve, avoid permissionPatterns, and platform groups stay platform-only', () => {
  const root = workspaceRoot();
  const value = manifest();
  value.permissions.groups.push({
    code: 'iot.platform_ops',
    name: 'Platform operations',
    kind: 'platform',
    status: 'active',
    since: '1.0.0',
    replacementGroup: null,
  });
  value.permissions.catalog.push({
    code: 'iot.platform_ops.manage',
    name: 'Manage platform operations',
    resource: 'platform_ops',
    action: 'manage',
    status: 'active',
    since: '1.0.0',
    replacementCode: null,
    group: 'iot.platform_ops',
  });
  value.roles = {
    domainStandardRoles: [
      {
        code: 'platform_iot_operator',
        scope: 'platform',
        permissionGroups: ['iot.platform_ops'],
      },
      {
        code: 'iot_org_operator',
        scope: 'organization',
        permissionGroups: ['iot.platform_ops'],
      },
    ],
    roleGrantExtensions: [
      { roleCode: 'org_operations', permissionGroups: ['iot.missing'] },
    ],
  };
  addIotModule(root, value);

  const issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('platform group iot.platform_ops')));
  assert.ok(issues.some((issue) => issue.includes('unknown group iot.missing')));
  assert.ok(!issues.some((issue) => issue.includes('platform_iot_operator') && issue.includes('platform group')));

  const patternValue = manifest({
    roles: {
      domainStandardRoles: [
        { code: 'iot_reader', scope: 'organization', permissionPatterns: ['iot.devices'] },
      ],
    },
  });
  addIotModule(root, patternValue);
  const patternIssues = checkPermissionGroups({ workspace: root });
  assert.ok(patternIssues.some((issue) => issue.includes('permissionPatterns contains group code')));
});

test('deploy application association accepts active non-platform groups and rejects invalid links', () => {
  const root = workspaceRoot();
  addIotModule(root, manifest());
  addAppConfig(root, ['iot.devices']);
  assert.deepEqual(checkPermissionGroups({ workspace: root }), []);

  addAppConfig(root, ['iot.devices', 'iot.unknown']);
  let issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('unknown group iot.unknown')));

  addAppConfig(root, ['iot.devices', 'iot.platform_ops']);
  const platformManifest = manifest();
  platformManifest.permissions.groups.push({
    code: 'iot.platform_ops',
    name: 'Platform operations',
    kind: 'platform',
    status: 'active',
    since: '1.0.0',
    replacementGroup: null,
  });
  platformManifest.permissions.catalog.push({
    code: 'iot.platform_ops.manage',
    name: 'Manage platform operations',
    resource: 'platform_ops',
    action: 'manage',
    status: 'active',
    since: '1.0.0',
    replacementCode: null,
    group: 'iot.platform_ops',
  });
  addIotModule(root, platformManifest);
  issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('platform group iot.platform_ops')));

  const deprecatedManifest = manifest();
  deprecatedManifest.permissions.groups.push({
    code: 'iot.legacy',
    name: 'Legacy IoT',
    kind: 'feature',
    status: 'deprecated',
    since: '1.0.0',
    replacementGroup: 'iot.devices',
  });
  deprecatedManifest.permissions.catalog.push({
    code: 'iot.legacy.read',
    name: 'Read legacy IoT',
    resource: 'legacy',
    action: 'read',
    status: 'deprecated',
    since: '1.0.0',
    replacementCode: 'iot.devices.read',
    group: 'iot.legacy',
  });
  addIotModule(root, deprecatedManifest);
  addAppConfig(root, ['iot.legacy']);
  issues = checkPermissionGroups({ workspace: root });
  assert.ok(issues.some((issue) => issue.includes('status is deprecated')));
});

test('checker CLI fails with a non-zero status and names the issue', () => {
  const root = workspaceRoot();
  addIotModule(root, manifest());
  addAppConfig(root, ['iot.missing']);

  const result = runCli('--workspace', root);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /iot\.missing/u);
});

test('require-groups rejects a legacy catalog but accepts a grouped one', () => {
  const legacyRoot = workspaceRoot();
  addIotModule(legacyRoot, {
    schemaVersion: 1,
    kind: 'sdkwork.iam.module',
    moduleId: 'iot',
    domain: 'iot',
    permissions: {
      catalog: [
        {
          code: 'iot.devices.read',
          name: 'Read IoT devices',
          resource: 'iot.devices',
          action: 'read',
          status: 'active',
          since: '1.0.0',
          replacementCode: null,
        },
      ],
    },
  });
  assert.deepEqual(checkPermissionGroups({ workspace: legacyRoot }), []);
  assert.ok(
    checkPermissionGroups({ workspace: legacyRoot, requireGroups: true })
      .some((issue) => issue.includes('--require-groups')),
  );

  const groupedRoot = workspaceRoot();
  addIotModule(groupedRoot, manifest());
  assert.deepEqual(
    checkPermissionGroups({ workspace: groupedRoot, requireGroups: true }),
    [],
  );
});
