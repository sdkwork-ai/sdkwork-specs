#!/usr/bin/env node
/**
 * check-dependency-surface-prefixes.mjs — fail fast when an embedded module
 * contributes a route that no declared dependency API surface owns.
 *
 * Authority: `API_ASSEMBLY_SPEC.md` (a route is registered only when a declared
 * dependency surface actually serves it) and
 * `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §5 (endpoint surfaces).
 *
 * Why this exists
 * ---------------
 * `sdkwork-api-cloud-gateway` validates this at boot
 * (`exact_registry_for_modules` in `runtime.rs`): every route a module
 * contributes must fall under a `dependencyServiceId` prefix declared in
 * `specs/component.spec.json` for that module's workspace. When one does not,
 * the gateway panics while composing assemblies and the container enters a
 * restart loop — which is a full outage, discovered only after the cargo
 * release link, the image build, the bundle gzip and the upload have all been
 * paid for.
 *
 * This check reproduces the same comparison statically, from the generated Rust
 * route manifests, in about a second. It has caught real regressions:
 *
 *   - `sdkwork-mcp` served `GET /app/v3/api/featured_shelves` while its declared
 *     app prefix was `/app/v3/api/mcp`;
 *   - `sdkwork-agents` served `/backend/v3/api/experts/featured_shelves` after
 *     the expert admin routes were scoped under `/experts`, while its declared
 *     backend prefix was `/backend/v3/api/ai`.
 *
 * Both were introduced by a feature commit that added a route outside the
 * module's registered prefix and never registered the new prefix.
 *
 * Usage:
 *   node check-dependency-surface-prefixes.mjs --workspace ..            # report
 *   node check-dependency-surface-prefixes.mjs --workspace .. --strict   # exit 1
 *   node check-dependency-surface-prefixes.mjs --workspace .. --json
 *
 * Exit: 0 clean (or warnings without --strict), 1 violations with --strict,
 * 64 usage error.
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

const SURFACE_BY_ROUTE_PREFIX = [
  { routePrefix: "/app/v3/api", surface: "app" },
  { routePrefix: "/backend/v3/api", surface: "backend" },
  { routePrefix: "/agent/v3/api", surface: "open" },
];

function parseArgs(argv) {
  const options = { workspace: path.resolve(scriptDir, "..", ".."), json: false, strict: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--workspace") options.workspace = path.resolve(argv[++index] ?? ".");
    else if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") {
      console.log("usage: check-dependency-surface-prefixes.mjs --workspace <dir> [--strict] [--json]");
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(64);
    }
  }
  return options;
}

/** Every object in the spec that looks like `{prefix, surface}`. */
function collectPrefixEntries(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectPrefixEntries(item, out);
  } else if (node && typeof node === "object") {
    if (typeof node.prefix === "string" && typeof node.surface === "string") out.push(node);
    for (const value of Object.values(node)) collectPrefixEntries(value, out);
  }
  return out;
}

/** Every object in the spec that looks like `{serviceId, workspace}`. */
function collectServiceEntries(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectServiceEntries(item, out);
  } else if (node && typeof node === "object") {
    if (typeof node.serviceId === "string" && typeof node.workspace === "string") out.push(node);
    for (const value of Object.values(node)) collectServiceEntries(value, out);
  }
  return out;
}

const ROUTE_PATTERN =
  /HttpMethod::(Get|Post|Put|Patch|Delete)\s*,\s*\n?\s*"([^"]+)"/g;

function readRoutes(file) {
  const source = readFileSync(file, "utf8");
  const routes = [];
  for (const match of source.matchAll(ROUTE_PATTERN)) {
    routes.push({ method: match[1].toUpperCase(), route: match[2] });
  }
  return routes;
}

/** `sdkwork-<module>/crates/<crate>/src/http_route_manifest.rs` → module dir name. */
function moduleOf(file, workspace) {
  return path.relative(workspace, file).split(path.sep)[0];
}

function findRouteManifests(workspace) {
  const found = [];
  for (const entry of readdirSync(workspace)) {
    if (!entry.startsWith("sdkwork-")) continue;
    const cratesDir = path.join(workspace, entry, "crates");
    if (!existsSync(cratesDir)) continue;
    for (const crate of readdirSync(cratesDir)) {
      const candidate = path.join(cratesDir, crate, "src", "http_route_manifest.rs");
      if (existsSync(candidate) && statSync(candidate).isFile()) found.push(candidate);
    }
  }
  return found;
}

/**
 * Authored OpenAPI documents, as `{ module, route, method, source }`.
 *
 * Not every module keeps a checked-in `http_route_manifest.rs`: some generate
 * their route tables in a build script (`sdkwork-routes-agents-http-shared`
 * emits `agent_app_routes.rs` / `agent_backend_routes.rs` into OUT_DIR). For
 * those modules the authored OpenAPI is the only static record of the paths
 * they publish, so it must be scanned too or the very regression this tool
 * exists for is invisible.
 *
 * The directory layout is not uniform — `apis/<surface>/<domain>/x.openapi.json`
 * in most repositories, `apis/<domain>/x.openapi.json` in `sdkwork-agents` — so
 * the surface is derived from the route path itself (`surfaceForRoute`) rather
 * than from where the file happens to sit.
 */
function findAuthoredOpenApiRoutes(workspace) {
  const out = [];
  const walk = (dir, module) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, module);
      } else if (entry.name.endsWith(".openapi.json")) {
        let document;
        try {
          document = JSON.parse(readFileSync(full, "utf8"));
        } catch {
          continue;
        }
        for (const [route, operations] of Object.entries(document.paths ?? {})) {
          for (const method of Object.keys(operations ?? {})) {
            if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
            out.push({
              module,
              route,
              method: method.toUpperCase(),
              source: path.relative(workspace, full),
            });
          }
        }
      }
    }
  };
  for (const entry of readdirSync(workspace)) {
    if (!entry.startsWith("sdkwork-")) continue;
    const apisDir = path.join(workspace, entry, "apis");
    if (existsSync(apisDir)) walk(apisDir, entry);
  }
  return out;
}

function surfaceForRoute(route) {
  for (const candidate of SURFACE_BY_ROUTE_PREFIX) {
    if (route === candidate.routePrefix || route.startsWith(`${candidate.routePrefix}/`)) {
      return candidate.surface;
    }
  }
  return null;
}

/** A route belongs to a prefix when it is the prefix itself or a child of it. */
function belongsToPrefix(route, prefix) {
  return route === prefix || route.startsWith(`${prefix.replace(/\/+$/, "")}/`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const specPath = path.join(
    options.workspace,
    "sdkwork-api-cloud-gateway",
    "specs",
    "component.spec.json",
  );
  if (!existsSync(specPath)) {
    console.error(`missing gateway component spec: ${specPath}`);
    process.exit(64);
  }

  const spec = JSON.parse(readFileSync(specPath, "utf8"));
  const workspaceByService = new Map(
    collectServiceEntries(spec).map((entry) => [entry.serviceId, entry.workspace]),
  );

  const prefixesByWorkspaceSurface = new Map();
  for (const entry of collectPrefixEntries(spec)) {
    const workspace = workspaceByService.get(entry.dependencyServiceId);
    if (!workspace) continue;
    const key = `${workspace}::${entry.surface}`;
    if (!prefixesByWorkspaceSurface.has(key)) prefixesByWorkspaceSurface.set(key, []);
    prefixesByWorkspaceSurface.get(key).push(entry.prefix);
  }

  const violations = [];
  const skipped = [];
  const seen = new Set();
  let routeCount = 0;
  let sourceCount = 0;

  const candidates = [];
  for (const manifest of findRouteManifests(options.workspace)) {
    const module = moduleOf(manifest, options.workspace);
    const routes = readRoutes(manifest);
    if (routes.length === 0) continue;
    sourceCount += 1;
    for (const { method, route } of routes) {
      candidates.push({ module, method, route, source: path.relative(options.workspace, manifest) });
    }
  }
  const authored = findAuthoredOpenApiRoutes(options.workspace);
  sourceCount += authored.length > 0 ? 1 : 0;
  candidates.push(...authored);

  for (const { module, method, route, source } of candidates) {
    const dedupeKey = `${module}|${method}|${route}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    routeCount += 1;

    const surface = surfaceForRoute(route);
    if (!surface) {
      skipped.push({ module, method, route, reason: "not a versioned API surface path" });
      continue;
    }
    const declared = prefixesByWorkspaceSurface.get(`${module}::${surface}`);
    if (!declared || declared.length === 0) {
      violations.push({ module, surface, method, route, declared: [], source, reason: "no surface declared for this module+surface" });
      continue;
    }
    if (!declared.some((prefix) => belongsToPrefix(route, prefix))) {
      violations.push({ module, surface, method, route, declared, source, reason: "route outside every declared prefix" });
    }
  }

  // A module that is not embedded anywhere has no surfaces at all; those
  // modules are reported separately rather than as violations.
  const embeddedViolations = violations.filter((violation) => violation.declared.length > 0);
  const unregistered = violations.filter((violation) => violation.declared.length === 0);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          routes: routeCount,
          violations: embeddedViolations,
          unregisteredModules: unregistered,
          skipped: skipped.length,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`checked ${routeCount} distinct routes across generated manifests and authored OpenAPI`);
    if (embeddedViolations.length === 0) {
      console.log("no route falls outside its module's declared dependency surface prefixes");
    } else {
      for (const violation of embeddedViolations) {
        console.log(
          `COLLISION ${violation.module} ${violation.surface}-api ${violation.method} ${violation.route}`,
        );
        console.log(`  declared: ${violation.declared.join(", ")}`);
        console.log(`  source:   ${violation.source}`);
      }
    }
    if (unregistered.length > 0) {
      const modules = [...new Set(unregistered.map((entry) => entry.module))];
      console.log(
        `note: ${modules.length} module(s) contribute routes with no declared surface at all: ${modules.join(", ")}`,
      );
    }
  }

  if (options.strict && (embeddedViolations.length > 0 || unregistered.length > 0)) {
    process.exit(1);
  }
  process.exit(0);
}

main();
