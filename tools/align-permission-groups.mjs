#!/usr/bin/env node
/**
 * Deterministically derive initial `permissions.groups` declarations for
 * ungrouped IMF manifests, per PERMISSION_GROUP_SPEC.md and
 * IAM_MODULE_MANIFEST_SPEC.md.
 *
 * This is a one-time migration helper, not a runtime authority. Manifests that
 * already declare groups are left untouched so curated group boundaries are
 * never rewritten. New or ungrouped manifests receive one group per owning
 * module and capability path, using `{domain}.{moduleId}_{resourcePath}` so
 * modules sharing a domain never collide.
 *
 * Usage:
 *   node tools/align-permission-groups.mjs --workspace <root> [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function toSegment(value) {
  const normalized = String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  const safe = normalized || 'general';
  return /^[a-z]/.test(safe) ? safe : `g_${safe}`;
}

function titleCase(value) {
  return String(value)
    .split(/[._\-\s]+/g)
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function resourcePath(permission, domain) {
  let resource = typeof permission.resource === 'string' ? permission.resource.trim() : '';
  if (!resource) {
    const parts = String(permission.code ?? '').split('.');
    resource = parts.length > 1 ? parts.slice(0, -1).join('.') : 'all';
  }
  if (resource === '*') resource = 'all';
  if (domain && resource.startsWith(`${domain}.`)) {
    resource = resource.slice(domain.length + 1);
  }
  return resource || 'general';
}

function alignManifest(manifest) {
  const permissions = manifest?.permissions;
  if (!permissions || !Array.isArray(permissions.catalog)) return { changed: false, added: 0 };
  const domain = typeof manifest.domain === 'string' ? manifest.domain.trim() : '';
  const moduleId = typeof manifest.moduleId === 'string' ? manifest.moduleId.trim() : '';
  if (!domain || !moduleId) return { changed: false, added: 0 };

  const existingGroups = Array.isArray(permissions.groups) ? permissions.groups : [];
  const groupsByCode = new Map(
    existingGroups
      .filter((group) => group && typeof group.code === 'string')
      .map((group) => [group.code, group]),
  );
  const assignments = new Map();
  let addedGroups = 0;
  for (const permission of permissions.catalog) {
    if (!permission || typeof permission !== 'object' || typeof permission.code !== 'string') continue;
    if (permission.status === 'retired') continue;
    let capabilityPath = resourcePath(permission, domain);
    let groupCode;
    if (typeof permission.group === 'string' && permission.group.trim() !== '') {
      groupCode = permission.group;
    } else {
      groupCode = `${domain}.${toSegment(moduleId)}_${toSegment(capabilityPath)}`;
      assignments.set(permission, groupCode);
    }
    if (!groupsByCode.has(groupCode)) {
      const suffix = groupCode.includes('.') ? groupCode.slice(groupCode.indexOf('.') + 1) : capabilityPath;
      groupsByCode.set(groupCode, {
        code: groupCode,
        name: titleCase(suffix),
        description: `Permission bundle owned by ${moduleId} for ${suffix}`,
        kind: 'feature',
        status: 'active',
        since: manifest.catalogVersion || '1.0.0',
        replacementGroup: null,
      });
      addedGroups += 1;
    }
  }
  if (groupsByCode.size === 0) return { changed: false, added: 0, skipped: true };
  if (addedGroups === 0 && assignments.size === 0) {
    return { changed: false, added: 0, skipped: true };
  }

  const orderedGroups = [...groupsByCode.values()].sort((a, b) => a.code.localeCompare(b.code));
  const next = { ...manifest, permissions: { ...permissions, groups: orderedGroups, catalog: [] } };
  let assigned = 0;
  for (const permission of permissions.catalog) {
    const groupCode = assignments.get(permission);
    if (groupCode) {
      next.permissions.catalog.push({ ...permission, group: groupCode });
      assigned += 1;
    } else {
      next.permissions.catalog.push(permission);
    }
  }
  return { changed: true, added: addedGroups, assigned, next };
}

function collectManifestPaths(workspace) {
  const files = [];
  for (const entry of fs.readdirSync(workspace, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('sdkwork-')) continue;
    if (entry.name === 'sdkwork-specs') continue;
    if (entry.name === 'sdkwork-iam') {
      const modulesRoot = path.join(workspace, entry.name, 'iam/modules');
      if (!fs.existsSync(modulesRoot)) continue;
      for (const moduleEntry of fs.readdirSync(modulesRoot, { withFileTypes: true })) {
        if (!moduleEntry.isDirectory()) continue;
        const manifestPath = path.join(modulesRoot, moduleEntry.name, 'iam.module.manifest.json');
        if (fs.existsSync(manifestPath)) files.push(manifestPath);
      }
      continue;
    }
    const manifestPath = path.join(workspace, entry.name, 'specs/iam.module.manifest.json');
    if (fs.existsSync(manifestPath)) files.push(manifestPath);
  }
  return files.sort();
}

function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string', default: path.resolve(SPECS_ROOT, '..') },
      write: { type: 'boolean', default: false },
    },
  });
  const workspace = path.resolve(values.workspace);
  if (!fs.existsSync(workspace)) {
    console.error(`align-permission-groups: workspace not found: ${workspace}`);
    process.exit(2);
  }
  const files = collectManifestPaths(workspace);
  let changedFiles = 0;
  let addedGroups = 0;
  let skippedGrouped = 0;
  for (const filePath of files) {
    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      console.error(`skip unreadable ${filePath}: ${error.message}`);
      continue;
    }
    let manifest;
    try {
      manifest = JSON.parse(raw);
    } catch (error) {
      console.error(`skip invalid JSON ${filePath}: ${error.message}`);
      continue;
    }
    const result = alignManifest(manifest);
    if (result.skipped) {
      skippedGrouped += 1;
      continue;
    }
    if (!result.changed) continue;
    changedFiles += 1;
    addedGroups += result.added;
    if (values.write) {
      const eol = detectEol(raw);
      const text = `${JSON.stringify(result.next, null, 2).replace(/\n/g, eol)}${eol}`;
      fs.writeFileSync(filePath, text, 'utf8');
    }
  }
  const verb = values.write ? 'updated' : 'would update';
  console.log(
    `permission groups align: ${verb} ${changedFiles} manifest(s), add ${addedGroups} group(s); ${skippedGrouped} already grouped; scanned ${files.length} manifest(s)`,
  );
}

main();
