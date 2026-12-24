#!/usr/bin/env node
/**
 * Open API base URL / vendor path compatibility gate.
 *
 * Authority: ../OPEN_API_BASE_URL_COMPATIBILITY_SPEC.md
 *
 * For every vendor-compatibility open-api operation that declares an official
 * root path and/or a legacy contract path, verify that:
 *   - the declaration shape is coherent and collision free;
 *   - the owning open-api route manifest JSON registers both effective paths
 *     with one operation identity, auth mode, and wire protocol;
 *   - the generated Rust route manifest registers the legacy path too;
 *   - the gateway open-api dependency surface prefixes cover the paths.
 *
 * Read-only. Exit code 0 clean, 1 with a list of violations, 2 usage/IO error.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const HTTP_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
]);
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "target",
  "dist",
  ".next",
  ".turbo",
  ".venv",
  "vendor",
]);

function parseArgs(argv) {
  let workspace = "";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--workspace" || arg === "-w") {
      workspace = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node check-openapi-base-url-compatibility.mjs --workspace <sdkwork-workspace-root>",
      );
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (!workspace) {
    console.error("--workspace <sdkwork-workspace-root> is required");
    process.exit(2);
  }
  return { workspace: path.resolve(workspace) };
}

function walkFiles(root, predicate, found = []) {
  if (!existsSync(root)) return found;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(full, predicate, found);
    } else if (entry.isFile() && predicate(full, entry.name)) {
      found.push(full);
    }
  }
  return found;
}

function isDirectory(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function routeKey(method, routePath) {
  return `${String(method).toUpperCase()} ${routePath}`;
}

function pathCoveredByPrefix(routePath, prefix) {
  if (!prefix) return false;
  const normalized = prefix.replace(/\/+$/, "");
  return routePath === normalized || routePath.startsWith(`${normalized}/`);
}

/**
 * A generated Rust route entry has the shape
 *   HttpRoute::<builder>(\n HttpMethod::Post,\n "/legacy/path",\n
 *   "Tag",\n "operationId",\n )
 * so the path literal must be followed by the operation id literal in the same
 * entry. Generated files can be large; the search is a plain substring scan.
 */
function rustManifestContains(markdown, routePath, operationId) {
  const pathLiteral = `"${routePath}"`;
  let from = 0;
  while (true) {
    const index = markdown.indexOf(pathLiteral, from);
    if (index < 0) return false;
    const window = markdown.slice(index, index + 600);
    if (window.includes(`"${operationId}"`)) return true;
    from = index + pathLiteral.length;
  }
}

function loadGatewayOpenPrefixes(workspace) {
  const gatewaySpec = path.join(
    workspace,
    "sdkwork-api-cloud-gateway",
    "specs",
    "component.spec.json",
  );
  if (!existsSync(gatewaySpec)) return null;
  const document = readJson(gatewaySpec);
  const surfaces = Array.isArray(document.apiSurfaces)
    ? document.apiSurfaces
    : [];
  return surfaces
    .filter((surface) => surface?.surface === "open")
    .map((surface) => ({ prefix: surface.prefix, serviceId: surface.dependencyServiceId }))
    .filter((entry) => typeof entry.prefix === "string" && entry.prefix);
}

function main() {
  const { workspace } = parseArgs(process.argv.slice(2));
  if (!isDirectory(workspace)) {
    console.error(`workspace directory does not exist: ${workspace}`);
    process.exit(2);
  }
  const gatewayPrefixes = loadGatewayOpenPrefixes(workspace);
  const repos = readdirSync(workspace, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !SKIP_DIRS.has(entry.name))
    .map((entry) => entry.name)
    .filter((name) => existsSync(path.join(workspace, name, ".git")));

  const violations = [];
  const warnings = [];
  const scanned = [];
  let checkedOperations = 0;

  for (const repo of repos) {
    const repoRoot = path.join(workspace, repo);
    const openApiFiles = [
      ...walkFiles(
        path.join(repoRoot, "apis"),
        (_full, name) => name.endsWith(".openapi.json"),
      ),
      ...walkFiles(
        path.join(repoRoot, "sdks"),
        (_full, name) => name.endsWith(".openapi.json"),
      ),
    ];
    if (openApiFiles.length === 0) continue;

    const manifestFiles = walkFiles(
      path.join(repoRoot, "sdks", "_route-manifests", "open-api"),
      (_full, name) => name.endsWith(".route-manifest.json"),
    );
    const routeMap = new Map();
    for (const file of manifestFiles) {
      let document;
      try {
        document = readJson(file);
      } catch (error) {
        violations.push(`${repo}: invalid route manifest JSON ${path.relative(workspace, file)}: ${error.message}`);
        continue;
      }
      for (const route of document.routes ?? []) {
        const key = routeKey(route.method, route.path);
        if (routeMap.has(key)) {
          violations.push(`${repo}: duplicate route manifest entry ${key}`);
        }
        routeMap.set(key, { ...route, _file: path.relative(workspace, file) });
      }
    }

    const rustManifestFiles = walkFiles(
      path.join(repoRoot, "crates"),
      (_full, name) =>
        name === "generated_open_http_route_manifest.rs" ||
        name === "http_route_manifest.rs",
    );
    const rustManifests = rustManifestFiles.map((file) => readFileSync(file, "utf8"));

    let repoChecked = 0;
    for (const openApiFile of openApiFiles) {
      let document;
      try {
        document = readJson(openApiFile);
      } catch (error) {
        violations.push(`${repo}: invalid OpenAPI JSON ${path.relative(workspace, openApiFile)}: ${error.message}`);
        continue;
      }
      const relativeDoc = path.relative(workspace, openApiFile);
      const legacyOwners = new Map();

      for (const [routePath, pathItem] of Object.entries(document.paths ?? {})) {
        if (!pathItem || typeof pathItem !== "object") continue;
        for (const [method, operation] of Object.entries(pathItem)) {
          if (!HTTP_METHODS.has(method) || !operation || typeof operation !== "object") continue;
          const officialPath = operation["x-sdkwork-official-path"];
          const legacyPath = operation["x-sdkwork-legacy-contract-path"];
          const officialCandidate = operation["x-sdkwork-official-path-candidate"];
          const namespace =
            operation["x-sdkwork-vendor-namespace"] ??
            pathItem["x-sdkwork-vendor-namespace"];
          const vendorNative = namespace !== undefined || officialCandidate !== undefined;
          if (officialPath === undefined && legacyPath === undefined && !vendorNative) continue;
          repoChecked += 1;
          checkedOperations += 1;
          const operationId = operation.operationId ?? "(missing operationId)";
          const label = `${repo} ${relativeDoc} ${method.toUpperCase()} ${routePath} [${operationId}]`;

          if (namespace !== undefined) {
            if (typeof namespace !== "string" || !namespace.trim()) {
              violations.push(`${label}: x-sdkwork-vendor-namespace must be a non-empty string`);
            }
            if (officialPath === undefined && officialCandidate === undefined) {
              violations.push(
                `${label}: vendor-native operation must declare x-sdkwork-official-path or x-sdkwork-official-path-candidate`,
              );
            }
          }
          if (officialCandidate !== undefined) {
            if (typeof officialCandidate !== "string" || !officialCandidate.startsWith("/")) {
              violations.push(`${label}: x-sdkwork-official-path-candidate must be an absolute path`);
            }
            if (namespace === undefined) {
              violations.push(
                `${label}: x-sdkwork-official-path-candidate requires x-sdkwork-vendor-namespace`,
              );
            }
            // A shared official root (for example /v1/files shared by OpenAI
            // and Anthropic) is resolved by the runtime's model/header/sticky
            // alias mapping. It is not a distinct manifest route; the
            // canonical namespaced path must stay registered with the same
            // operation identity.
            const canonicalRoute = routeMap.get(routeKey(method, routePath));
            if (!canonicalRoute) {
              violations.push(
                `${label}: canonical vendor-native path ${routePath} is missing from the open-api route manifest`,
              );
            } else if (canonicalRoute.operationId !== operationId) {
              violations.push(
                `${label}: route manifest operationId (${canonicalRoute.operationId}) differs from the OpenAPI operationId (${operationId})`,
              );
            }
            if (gatewayPrefixes) {
              const openPrefixes = gatewayPrefixes.filter((entry) =>
                entry.serviceId === "" ||
                entry.serviceId?.includes("cloudrouter"),
              );
              for (const effectivePath of [routePath, officialCandidate]) {
                if (typeof effectivePath !== "string") continue;
                if (!openPrefixes.some((entry) => pathCoveredByPrefix(effectivePath, entry.prefix))) {
                  violations.push(
                    `${label}: gateway open-api surface prefixes do not cover the runtime official/legacy path ${effectivePath}`,
                  );
                }
              }
            }
          }

          if (legacyPath !== undefined) {
            if (typeof officialPath !== "string" || !officialPath) {
              violations.push(`${label}: x-sdkwork-legacy-contract-path requires x-sdkwork-official-path`);
            } else if (officialPath !== routePath) {
              violations.push(
                `${label}: x-sdkwork-official-path (${officialPath}) must equal the operation path (${routePath})`,
              );
            }
            if (typeof legacyPath !== "string" || !legacyPath.startsWith("/")) {
              violations.push(`${label}: x-sdkwork-legacy-contract-path must be an absolute path`);
              continue;
            }
            if (legacyPath === routePath) {
              violations.push(`${label}: legacy path equals the operation path`);
            }
            const legacyKey = routeKey(method, legacyPath);
            const otherOwner = legacyOwners.get(legacyKey);
            if (otherOwner) {
              violations.push(`${label}: legacy path ${legacyKey} collides with ${otherOwner}`);
            }
            legacyOwners.set(legacyKey, operationId);
            const collidingOperation = document.paths?.[legacyPath]?.[method];
            if (collidingOperation) {
              violations.push(
                `${label}: legacy path ${legacyKey} is already a canonical path (operation ${collidingOperation.operationId ?? "unknown"})`,
              );
            }

            if (manifestFiles.length === 0) {
              violations.push(`${label}: no open-api route manifest JSON exists to register ${legacyPath}`);
            } else {
              const canonicalRoute = routeMap.get(routeKey(method, routePath));
              const legacyRoute = routeMap.get(legacyKey);
              if (!canonicalRoute) {
                violations.push(`${label}: canonical path ${routePath} is missing from the open-api route manifest`);
              }
              if (!legacyRoute) {
                violations.push(
                  `${label}: legacy path ${legacyKey} is missing from the open-api route manifest (OpenAPI annotation alone is not routable)`,
                );
              }
              if (canonicalRoute && legacyRoute) {
                for (const field of [
                  "operationId",
                  "x-sdkwork-wire-protocol",
                  "x-sdkwork-external-protocol-id",
                ]) {
                  if (canonicalRoute[field] !== legacyRoute[field]) {
                    violations.push(
                      `${label}: legacy route ${field}=${JSON.stringify(legacyRoute[field])} differs from canonical ${JSON.stringify(canonicalRoute[field])}`,
                    );
                  }
                }
                if ((canonicalRoute.auth?.mode ?? "") !== (legacyRoute.auth?.mode ?? "")) {
                  violations.push(
                    `${label}: legacy route auth.mode (${legacyRoute.auth?.mode}) differs from canonical (${canonicalRoute.auth?.mode})`,
                  );
                }
                if (canonicalRoute.operationId !== operationId) {
                  violations.push(
                    `${label}: route manifest operationId (${canonicalRoute.operationId}) differs from the OpenAPI operationId (${operationId})`,
                  );
                }
              }
            }

            if (rustManifests.length > 0) {
              const present = rustManifests.some((text) =>
                rustManifestContains(text, legacyPath, operationId),
              );
              if (!present) {
                violations.push(
                  `${label}: generated Rust route manifest has no entry for ${legacyPath} with operationId ${operationId}`,
                );
              }
            } else if (manifestFiles.length > 0) {
              warnings.push(`${label}: no generated Rust route manifest found to cross-check ${legacyPath}`);
            }

            if (gatewayPrefixes) {
              const openPrefixes = gatewayPrefixes.filter((entry) =>
                repo === "sdkwork-api-cloud-gateway" ||
                entry.serviceId === "" ||
                entry.serviceId?.includes("cloudrouter"),
              );
              if (!openPrefixes.some((entry) => pathCoveredByPrefix(routePath, entry.prefix))) {
                violations.push(
                  `${label}: gateway open-api surface prefixes do not cover the canonical path ${routePath}`,
                );
              }
              if (!openPrefixes.some((entry) => pathCoveredByPrefix(legacyPath, entry.prefix))) {
                violations.push(
                  `${label}: gateway open-api surface prefixes do not cover the legacy path ${legacyPath}`,
                );
              }
            }
          }
        }
      }
    }
    if (repoChecked > 0) scanned.push(`${repo}: ${repoChecked} annotated operations`);
  }

  for (const line of scanned) console.log(`[openapi-compat] ${line}`);
  for (const warning of warnings) console.warn(`[openapi-compat] WARN ${warning}`);
  if (violations.length > 0) {
    console.error(`\n[openapi-compat] ${violations.length} violation(s):`);
    for (const violation of violations) console.error(`  - ${violation}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `[openapi-compat] OK: ${checkedOperations} official/legacy annotated operations verified`,
  );
}

main();
