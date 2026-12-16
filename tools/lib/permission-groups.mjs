/**
 * Permission group validation helpers.
 * See PERMISSION_GROUP_SPEC.md and IAM_MODULE_MANIFEST_SPEC.md.
 */
import fs from 'node:fs';
import path from 'node:path';

export const GROUP_CODE_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9_]*)$/u;
export const GROUP_KINDS = new Set(['baseline', 'feature', 'platform']);
export const GROUP_STATUSES = new Set(['active', 'deprecated', 'retired']);
const FORBIDDEN_GROUP_FIELDS = [
  'permissionCodes',
  'permissions',
  'permissionPatterns',
  'patterns',
  'groups',
  'children',
  'members',
];
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'target',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  '.cache',
  'tmp',
  '.tmp',
  '.sdkwork',
  '.workbuddy',
  'sdks',
  'generated',
  'external',
  'third_party',
  'vendor',
  'templates',
  'examples',
  'fixtures',
]);
const MANIFEST_BASENAME = 'iam.module.manifest.json';
const APP_CONFIG_BASENAME = 'agent.app.config.json';

function walkJsonFiles(directory, basenames, results) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue;
      walkJsonFiles(fullPath, basenames, results);
      continue;
    }
    if (entry.isFile() && basenames.has(entry.name)) {
      results.push(fullPath);
    }
  }
}

function readJson(filePath, issues, label) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    issues.push(`${label}: cannot parse JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function relativeLabel(baseRoot, filePath) {
  return path.relative(baseRoot, filePath).replaceAll('\\', '/');
}

/**
 * Collect every IMF manifest and application manifest below one repository root.
 * @param {string} repoRoot
 * @param {(message: string) => void} [reportIssue]
 */
export function collectPermissionGroupInputs(repoRoot, reportIssue = () => {}) {
  const manifestFiles = [];
  const appConfigFiles = [];
  walkJsonFiles(repoRoot, new Set([MANIFEST_BASENAME]), manifestFiles);
  walkJsonFiles(repoRoot, new Set([APP_CONFIG_BASENAME]), appConfigFiles);
  const manifests = [];
  const appConfigs = [];
  for (const filePath of manifestFiles.sort()) {
    const label = relativeLabel(repoRoot, filePath);
    const data = readJson(filePath, { push: reportIssue }, label);
    if (data) manifests.push({ filePath, label, data });
  }
  for (const filePath of appConfigFiles.sort()) {
    const label = relativeLabel(repoRoot, filePath);
    const data = readJson(filePath, { push: reportIssue }, label);
    if (data) appConfigs.push({ filePath, label, data });
  }
  return { manifests, appConfigs };
}

/**
 * Validate the catalog shape for one manifest's own groups.
 * @param {{filePath: string, label: string, data: any}} manifest
 * @param {(message: string) => void} reportIssue
 */
function validateOwnGroups(manifest, reportIssue) {
  const { data, label } = manifest;
  const permissions = data?.permissions;
  if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) return;
  const rawGroups = permissions.groups;
  const declaredGroups = rawGroups !== undefined;
  if (declaredGroups && !Array.isArray(rawGroups)) {
    reportIssue(`${label}: permissions.groups must be an array`);
    return;
  }
  if (!declaredGroups) return;
  const domain = typeof data.domain === 'string' ? data.domain : '';
  const groups = [];
  const byCode = new Map();
  for (const [index, group] of rawGroups.entries()) {
    const where = `${label}: permissions.groups[${index}]`;
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      reportIssue(`${where} must be an object`);
      continue;
    }
    for (const field of FORBIDDEN_GROUP_FIELDS) {
      if (group[field] !== undefined) {
        reportIssue(
          `${where} must not declare ${field}; group membership comes only from permissions.catalog[].group`,
        );
      }
    }
    const code = group.code;
    if (typeof code !== 'string' || !GROUP_CODE_PATTERN.test(code)) {
      reportIssue(`${where}.code must use the two-segment {domain}.{group} group namespace`);
      continue;
    }
    if (!domain) {
      reportIssue(`${where}: manifest domain is required when permissions.groups is declared`);
    } else if (!code.startsWith(`${domain}.`)) {
      reportIssue(`${where}.code ${code} must start with the owning manifest domain "${domain}."`);
    }
    if (byCode.has(code)) {
      reportIssue(`${where}.code duplicates group ${code}`);
      continue;
    }
    if (typeof group.name !== 'string' || group.name.trim().length === 0) {
      reportIssue(`${where}.name must be a non-empty string`);
    }
    if (!GROUP_KINDS.has(group.kind)) {
      reportIssue(`${where}.kind must be one of baseline, feature, platform`);
    }
    if (!GROUP_STATUSES.has(group.status)) {
      reportIssue(`${where}.status must be one of active, deprecated, retired`);
    }
    if (group.since !== undefined && (typeof group.since !== 'string' || group.since.trim().length === 0)) {
      reportIssue(`${where}.since must be a non-empty string when present`);
    }
    if (group.status === 'active' && group.replacementGroup !== null && group.replacementGroup !== undefined) {
      reportIssue(`${where}.replacementGroup must be null or absent for an active group`);
    }
    if (group.status === 'deprecated') {
      if (typeof group.replacementGroup !== 'string' || !GROUP_CODE_PATTERN.test(group.replacementGroup)) {
        reportIssue(`${where}.replacementGroup is required for a deprecated group`);
      } else if (group.replacementGroup === code) {
        reportIssue(`${where}.replacementGroup must not reference the group itself`);
      }
    }
    const record = { ...group, __manifestLabel: label };
    byCode.set(code, record);
    groups.push(record);
  }

  const catalog = Array.isArray(permissions.catalog) ? permissions.catalog : [];
  const members = new Map();
  for (const [index, permission] of catalog.entries()) {
    if (!permission || typeof permission !== 'object' || Array.isArray(permission)) continue;
    const code = permission.code;
    if (typeof code !== 'string' || code.trim().length === 0) continue;
    const status = permission.status;
    if (status === 'retired') continue;
    if (!permission.group) {
      reportIssue(
        `${label}: permission ${code} (status ${String(status)}) must declare group because this manifest declares permissions.groups`,
      );
      continue;
    }
    if (typeof permission.group !== 'string' || !byCode.has(permission.group)) {
      reportIssue(
        `${label}: permission ${code} references group ${String(permission.group)} which is not declared by this manifest`,
      );
      continue;
    }
    const memberSet = members.get(permission.group) ?? new Set();
    memberSet.add(code);
    members.set(permission.group, memberSet);
  }
  for (const group of groups) {
    const memberCount = members.get(group.code)?.size ?? 0;
    if (group.status === 'active' && memberCount === 0) {
      reportIssue(
        `${label}: active group ${group.code} has no active or deprecated member permission`,
      );
    }
    if (
      group.status === 'deprecated'
      && typeof group.replacementGroup === 'string'
      && !byCode.has(group.replacementGroup)
    ) {
      reportIssue(
        `${label}: deprecated group ${group.code} replacementGroup ${group.replacementGroup} is not declared in the merged catalog`,
      );
    }
  }
}

function roleScopeOf(roleCode, roleIndex) {
  const role = roleIndex.get(roleCode);
  if (role?.scope) return role.scope;
  if (typeof roleCode !== 'string') return null;
  if (roleCode.startsWith('platform_')) return 'platform';
  if (roleCode.startsWith('org_')) return 'organization';
  if (roleCode === 'app_user') return 'tenant';
  return null;
}

function validateGroupReferenceList({
  list,
  owner,
  field,
  groupIndex,
  roleScope,
  reportIssue,
}) {
  if (!Array.isArray(list)) {
    reportIssue(`${owner}: ${field} must be an array of group codes`);
    return;
  }
  const seen = new Set();
  for (const code of list) {
    if (typeof code !== 'string' || !GROUP_CODE_PATTERN.test(code)) {
      reportIssue(`${owner}: ${field} contains invalid group code ${String(code)}`);
      continue;
    }
    if (seen.has(code)) {
      reportIssue(`${owner}: ${field} repeats group ${code}`);
      continue;
    }
    seen.add(code);
    const group = groupIndex.get(code);
    if (!group) {
      reportIssue(`${owner}: ${field} references unknown group ${code}`);
      continue;
    }
    if (group.status !== 'active') {
      reportIssue(
        `${owner}: ${field} references group ${code} whose status is ${group.status}; static references must target active groups`,
      );
    }
    if (group.kind === 'platform' && roleScope !== 'platform') {
      reportIssue(
        `${owner}: ${field} references platform group ${code}, which only platform-scope roles may reference`,
      );
    }
  }
}

/**
 * Validate discovered manifests against the given merged group catalog.
 * @param {{manifest: {filePath: string, label: string, data: any}, groupIndex: Map<string, any>, roleIndex: Map<string, any>}} input
 * @param {(message: string) => void} reportIssue
 */
export function validatePermissionGroupManifest(input, reportIssue) {
  const { manifest, groupIndex, roleIndex } = input;
  const { data, label } = manifest;
  validateOwnGroups(manifest, reportIssue);

  const roles = data?.roles;
  if (!roles || typeof roles !== 'object') return;

  const domainRoles = Array.isArray(roles.domainStandardRoles) ? roles.domainStandardRoles : [];
  for (const [index, role] of domainRoles.entries()) {
    if (!role || typeof role !== 'object') continue;
    const owner = `${label}: roles.domainStandardRoles[${index}]${role.code ? ` (${role.code})` : ''}`;
    if (role.permissionGroups !== undefined) {
      validateGroupReferenceList({
        list: role.permissionGroups,
        owner,
        field: 'permissionGroups',
        groupIndex,
        roleScope: role.scope,
        reportIssue,
      });
    }
    if (Array.isArray(role.permissionPatterns)) {
      for (const pattern of role.permissionPatterns) {
        if (typeof pattern === 'string' && groupIndex.has(pattern)) {
          reportIssue(
            `${owner}: permissionPatterns contains group code ${pattern}; use permissionGroups for groups`,
          );
        }
      }
    }
  }

  const extensions = Array.isArray(roles.roleGrantExtensions) ? roles.roleGrantExtensions : [];
  for (const [index, extension] of extensions.entries()) {
    if (!extension || typeof extension !== 'object') continue;
    const owner = `${label}: roles.roleGrantExtensions[${index}]${extension.roleCode ? ` (${extension.roleCode})` : ''}`;
    if (extension.permissionGroups === undefined) continue;
    validateGroupReferenceList({
      list: extension.permissionGroups,
      owner,
      field: 'permissionGroups',
      groupIndex,
      roleScope: roleScopeOf(extension.roleCode, roleIndex),
      reportIssue,
    });
  }
}

function validateAppConfig(entry, groupIndex, reportIssue) {
  const { data, label } = entry;
  const refs = data?.backend?.accessPermissionGroups;
  if (refs === undefined) return;
  validateGroupReferenceList({
    list: refs,
    owner: `${label}: backend`,
    field: 'accessPermissionGroups',
    groupIndex,
    roleScope: null,
    reportIssue,
  });
}

function buildIndexes(manifests) {
  const groupIndex = new Map();
  const roleIndex = new Map();
  const groupOwners = new Map();
  for (const manifest of manifests) {
    const data = manifest.data;
    const groups = Array.isArray(data?.permissions?.groups) ? data.permissions.groups : [];
    for (const group of groups) {
      if (!group || typeof group !== 'object' || typeof group.code !== 'string') continue;
      const record = {
        code: group.code,
        kind: group.kind,
        status: group.status,
        replacementGroup: group.replacementGroup ?? null,
        moduleId: data.moduleId,
        domain: data.domain,
        manifestLabel: manifest.label,
      };
      if (groupOwners.has(group.code)) {
        // Reported below when the duplicate belongs to a different module. Two
        // repositories or a synced bundle copy declaring the same module id is a
        // module-ownership concern, not a second group namespace.
        record.__duplicateOf = groupOwners.get(group.code);
      } else {
        groupOwners.set(group.code, { label: manifest.label, moduleId: data.moduleId });
      }
      groupIndex.set(group.code, record);
    }
    const roles = Array.isArray(data?.roles?.domainStandardRoles) ? data.roles.domainStandardRoles : [];
    for (const role of roles) {
      if (role && typeof role === 'object' && typeof role.code === 'string') {
        roleIndex.set(role.code, { scope: role.scope, manifestLabel: manifest.label });
      }
    }
  }
  return { groupIndex, roleIndex };
}

/**
 * Validate every discovered manifest and application manifest.
 * @param {{root: string, workspace?: string}} options
 * @returns {string[]} issues
 */
export function checkPermissionGroups(options) {
  const issues = [];
  const reportIssue = (message) => issues.push(message);
  const workspaceRoot = options.workspace ? path.resolve(options.workspace) : null;
  const repoRoots = [];
  let baseRoot = options.root ? path.resolve(options.root) : null;

  if (workspaceRoot) {
    if (!fs.existsSync(workspaceRoot)) return [`workspace root not found: ${workspaceRoot}`];
    baseRoot = workspaceRoot;
    for (const entry of fs.readdirSync(workspaceRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue;
      const repoRoot = path.join(workspaceRoot, entry.name);
      if (fs.existsSync(repoRoot)) repoRoots.push(repoRoot);
    }
  } else {
    if (!baseRoot || !fs.existsSync(baseRoot)) {
      return [`root not found: ${baseRoot ?? '<missing>'}`];
    }
    repoRoots.push(baseRoot);
  }

  const collected = [];
  for (const repoRoot of repoRoots) {
    const collectedRepo = collectPermissionGroupInputs(repoRoot, reportIssue);
    collected.push({ repoRoot, ...collectedRepo });
  }
  const allManifests = collected.flatMap((repo) => repo.manifests);
  // `sdkwork-iam/iam/modules/<id>` is the synced bundle copy of a sibling
  // module's authoritative `specs/iam.module.manifest.json`. In a workspace
  // scan validate the source once and ignore the mirror copy when its source
  // is present; an IAM-owned module that exists only in the bundle is validated.
  const sourceModuleIds = new Set(
    allManifests
      .filter((manifest) => !manifest.label.startsWith('iam/modules/'))
      .map((manifest) => manifest.data?.moduleId)
      .filter((moduleId) => typeof moduleId === 'string' && moduleId.length > 0),
  );
  const manifests = allManifests.filter(
    (manifest) =>
      !(
        manifest.label.startsWith('iam/modules/')
        && sourceModuleIds.has(manifest.data?.moduleId)
      ),
  );
  const activeManifests = new Set(manifests);
  const { groupIndex, roleIndex } = buildIndexes(manifests);
  const permissionCodes = new Set();
  for (const manifest of manifests) {
    const catalog = Array.isArray(manifest.data?.permissions?.catalog)
      ? manifest.data.permissions.catalog
      : [];
    for (const permission of catalog) {
      if (permission && typeof permission === 'object' && typeof permission.code === 'string') {
        permissionCodes.add(permission.code);
      }
    }
  }
  for (const [code, group] of groupIndex) {
    if (group.__duplicateOf && group.__duplicateOf.moduleId !== group.moduleId) {
      reportIssue(
        `${group.manifestLabel}: group ${code} is already declared by ${group.__duplicateOf.label}`,
      );
    }
    if (permissionCodes.has(code)) {
      reportIssue(
        `${group.manifestLabel}: group code ${code} conflicts with an atomic permission code; group and permission namespaces must stay distinct`,
      );
    }
  }

  for (const repo of collected) {
    for (const manifest of repo.manifests) {
      if (!activeManifests.has(manifest)) continue;
      validatePermissionGroupManifest({ manifest, groupIndex, roleIndex }, reportIssue);
      if (options.requireGroups) {
        const groups = manifest.data?.permissions?.groups;
        const catalog = Array.isArray(manifest.data?.permissions?.catalog)
          ? manifest.data.permissions.catalog
          : [];
        const hasActivePermission = catalog.some(
          (permission) => permission && permission.status !== 'retired' && permission.code,
        );
        if (hasActivePermission && (!Array.isArray(groups) || groups.length === 0)) {
          reportIssue(
            `${manifest.label}: permissions.groups is required when --require-groups is enabled and the catalog has active permissions`,
          );
        }
      }
    }
    for (const appConfig of repo.appConfigs) {
      validateAppConfig(appConfig, groupIndex, reportIssue);
    }
  }
  return issues;
}
