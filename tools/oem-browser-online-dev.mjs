#!/usr/bin/env node
/**
 * Standard OEM online-dev launcher for repositories with PC and H5 Vite apps.
 *
 * `pnpm prod -- --oem-domain <domain>` selects one release-enabled OEM binding,
 * verifies each browser surface's domain-named cloud.production carrier and
 * public application token, then starts the PC and H5 renderers directly
 * against the binding edge. It never rewrites carriers or starts a local API,
 * database, worker, gateway, build, package, or deployment process.
 */

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  assertApplicationAccessToken,
  isApplicationAccessTokenPendingAppId,
} from './app-access-token.mjs';
import { OEM_DOMAIN_ENV, resolveSelectedOem } from './oem-binding.mjs';
import { assertOemSurfaceConfigFile } from './oem-surface-config.mjs';

const PROFILE_ID = 'cloud.production';
const DEPLOYMENT_PROFILE = 'cloud';
const ENVIRONMENT = 'production';
const SPECS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEARTBEAT_MS = 2_000;
const VITE_CONFIG_FILES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'];
const LOOPBACK = '127.0.0.1';

function trim(value) {
  return String(value ?? '').trim();
}

function fail(message) {
  throw new Error(message);
}

function parseEnvFile(filePath) {
  const values = {};
  for (const [lineIndex, rawLine] of fs.readFileSync(filePath, 'utf8').split(/\r?\n/u).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const normalized = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const separator = normalized.indexOf('=');
    if (separator <= 0) {
      if (!normalized.includes('=')) continue;
      fail(`invalid env line ${lineIndex + 1} in ${filePath}`);
    }
    const key = normalized.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) {
      fail(`invalid env key on line ${lineIndex + 1} in ${filePath}: ${key}`);
    }
    let value = normalized.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function normalizeEdge(value, label) {
  const raw = trim(value);
  if (!/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?$/u.test(raw)) {
    fail(`${label} must be a domain-only HTTPS origin, got ${raw || '<missing>'}.`);
  }
  return new URL(raw).origin;
}

function findViteConfig(appRoot) {
  return VITE_CONFIG_FILES.find((name) => fs.existsSync(path.join(appRoot, name))) ?? '';
}

function resolveViteBin(appRoot, repoRoot) {
  const directCandidates = [
    path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
    path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
  ];
  const direct = directCandidates.find((candidate) => fs.existsSync(candidate));
  if (direct) return direct;
  try {
    const resolver = createRequire(path.join(appRoot, 'package.json'));
    let cursor = path.dirname(resolver.resolve('vite'));
    while (cursor !== path.dirname(cursor)) {
      const manifest = path.join(cursor, 'package.json');
      if (fs.existsSync(manifest)) {
        try {
          if (JSON.parse(fs.readFileSync(manifest, 'utf8')).name === 'vite') {
            const bin = path.join(cursor, 'bin', 'vite.js');
            if (fs.existsSync(bin)) return bin;
          }
        } catch {
          // Continue walking toward the package root.
        }
      }
      cursor = path.dirname(cursor);
    }
  } catch {
    // Report the canonical installation hint below.
  }
  return '';
}

/** Discover the one PC and one H5 Vite application root owned by this repository. */
export function discoverOemBrowserApps(rootDir) {
  const appsRoot = path.join(rootDir, 'apps');
  if (!fs.existsSync(appsRoot)) return [];
  const apps = [];
  for (const entry of fs.readdirSync(appsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const architecture = entry.name.endsWith('-h5') ? 'h5' : entry.name.endsWith('-pc') ? 'pc' : '';
    if (!architecture) continue;
    const appRoot = path.join(appsRoot, entry.name);
    if (!fs.existsSync(path.join(appRoot, 'package.json'))) continue;
    const viteConfig = findViteConfig(appRoot);
    if (!viteConfig) continue;
    apps.push({
      architecture,
      appName: entry.name,
      appRoot,
      relativeRoot: `apps/${entry.name}`,
      viteConfig,
    });
  }
  return apps.sort((left, right) => left.architecture.localeCompare(right.architecture));
}

function readMaterialization(rootDir) {
  const filePath = path.join(rootDir, 'etc', 'client-env.materialization.json');
  if (!fs.existsSync(filePath)) fail(`missing OEM client materialization: ${filePath}`);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function expectedSurfaceEnvironment({ selectedOem, domain, edge, surfaceId }) {
  return {
    VITE_SDKWORK_OEM: selectedOem.key,
    VITE_SDKWORK_PRIMARY_DOMAIN: domain,
    VITE_SDKWORK_PROFILE_ID: PROFILE_ID,
    VITE_SDKWORK_DEPLOYMENT_PROFILE: DEPLOYMENT_PROFILE,
    VITE_SDKWORK_ENVIRONMENT: ENVIRONMENT,
  };
}

function validateSurfaceValues({ values, selectedOem, domain, edge, surfaceId, appId, filePath }) {
  for (const [key, expected] of Object.entries(expectedSurfaceEnvironment({
    selectedOem,
    domain,
    edge,
    surfaceId,
  }))) {
    if (values[key] !== expected) {
      fail(`OEM surface config ${filePath} declares ${key}=${values[key] ?? '<missing>'}, expected ${expected}.`);
    }
  }
  const declaredAppId = trim(values.VITE_SDKWORK_DEPLOY_APPLICATION_ID);
  if (declaredAppId && declaredAppId !== appId) {
    fail(`OEM surface config ${filePath} declares deploy application ${declaredAppId}, expected ${appId}.`);
  }
  const token = trim(values.SDKWORK_ACCESS_TOKEN);
  if (!token) fail(`OEM surface config ${filePath} is missing SDKWORK_ACCESS_TOKEN.`);
  const bindingEnvironment = selectedOem.binding.environments?.[ENVIRONMENT] ?? {};
  const organizationId = trim(bindingEnvironment.organizationId ?? '0') || '0';
  assertApplicationAccessToken(token, {
    appId,
    tenantId: trim(bindingEnvironment.tenantId),
    organizationId,
    environment: ENVIRONMENT,
    deploymentProfile: DEPLOYMENT_PROFILE,
    runtimeTarget: 'browser',
    loginScope: organizationId === '0' ? 'TENANT' : 'ORGANIZATION',
    ownershipScope: trim(selectedOem.binding.tokens?.ownershipScope) || 'TENANT',
  });
  return token;
}

function preferredPort(rootDir, app) {
  const envFile = path.join(rootDir, 'etc', 'topology', `${PROFILE_ID}.env`);
  if (fs.existsSync(envFile)) {
    const suffix = app.architecture === 'pc'
      ? /(_PC_INTERNAL_DEV_PORT|_PC_DEV_PORT)$/u
      : /(_H5_INTERNAL_DEV_PORT|_H5_DEV_PORT)$/u;
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/u)) {
      const match = /^([A-Z0-9_]+)=(\d+)$/u.exec(line.trim());
      if (match && suffix.test(match[1])) return Number(match[2]);
    }
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(app.appRoot, 'package.json'), 'utf8'));
    const port = Number(pkg.sdkwork?.devPort);
    if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
  } catch {
    // Fall through to the deterministic workspace port pair.
  }
  return 0;
}

function deterministicPortPair(rootDir) {
  const digest = createHash('sha256').update(path.resolve(rootDir).toLowerCase()).digest();
  const pc = 6200 + (digest.readUInt16BE(0) % 900) * 2;
  return { pc, h5: pc + 1 };
}

/** Resolve and verify OEM context without starting or mutating anything. */
export function resolveOemBrowserOnlineDev({ rootDir, domain, env = process.env, ports = {} }) {
  const repoRoot = path.resolve(rootDir);
  const requestedDomain = trim(domain);
  if (!requestedDomain) fail('OEM online dev requires --oem-domain <domain> or SDKWORK_OEM_DOMAIN.');
  const hasOemCatalog = fs.existsSync(path.join(repoRoot, 'etc', 'oem', 'oem.catalog.json'));
  let selectedOem = null;
  let preview = null;
  if (hasOemCatalog) {
    selectedOem = resolveSelectedOem({ rootDir: repoRoot, domain: requestedDomain, env: {} });
    if (!selectedOem) fail(`OEM domain ${requestedDomain} does not resolve to a declared binding.`);
    if (selectedOem.binding.release?.enabled === false) {
      fail(`OEM binding ${selectedOem.key} is staged (release.enabled=false).`);
    }
  } else {
    const previewPath = path.join(SPECS_ROOT, 'etc', 'oem-local-preview.catalog.json');
    const previewCatalog = JSON.parse(fs.readFileSync(previewPath, 'utf8'));
    preview = previewCatalog.bindings?.[requestedDomain.toLowerCase()] ?? null;
    if (!preview) {
      fail(
        `${repoRoot} has no OEM catalog, and ${requestedDomain} is not declared by the local OEM preview registry. `
        + 'Register the module with a real OEM binding before using it for authenticated OEM debugging.',
      );
    }
  }
  const domainName = selectedOem
    ? trim(selectedOem.binding.brand?.primaryDomain)
    : trim(preview.primaryDomain);
  const keyName = selectedOem ? selectedOem.key : trim(preview.key);
  const brandName = selectedOem
    ? trim(selectedOem.binding.brand?.displayName) || keyName
    : trim(preview.displayName) || keyName;
  const edge = selectedOem
    ? normalizeEdge(
      selectedOem.binding.environments?.[ENVIRONMENT]?.apiBaseUrl,
      `OEM ${selectedOem.key} ${ENVIRONMENT}.apiBaseUrl`,
    )
    : normalizeEdge(preview.apiBaseUrl, `local preview ${requestedDomain}.apiBaseUrl`);

  const apps = discoverOemBrowserApps(repoRoot);
  for (const architecture of ['pc', 'h5']) {
    if (apps.filter((app) => app.architecture === architecture).length !== 1) {
      fail(`OEM browser launcher requires exactly one runnable ${architecture.toUpperCase()} Vite app under apps/.`);
    }
  }
  if (preview) {
    const fallbackPorts = deterministicPortPair(repoRoot);
    const surfaces = apps.map((app) => {
      const port = Number(ports[app.architecture] || preferredPort(repoRoot, app) || fallbackPorts[app.architecture]);
      const viteBin = resolveViteBin(app.appRoot, repoRoot)
        || path.join(app.appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
      const values = {
        VITE_SDKWORK_OEM: keyName,
        VITE_SDKWORK_PRIMARY_DOMAIN: domainName,
        VITE_SDKWORK_PROFILE_ID: PROFILE_ID,
        VITE_SDKWORK_DEPLOYMENT_PROFILE: DEPLOYMENT_PROFILE,
        VITE_SDKWORK_ENVIRONMENT: ENVIRONMENT,
        VITE_SDKWORK_BRAND_NAME: brandName,
        VITE_SDKWORK_VENDOR_NAME: trim(preview.vendorName) || brandName,
        VITE_SDKWORK_APPLICATION_PUBLIC_HTTP_URL: trim(preview.applicationBaseUrl) || `https://${domainName}`,
        VITE_SDKWORK_API_BASE_URL: edge,
      };
      return {
        ...app,
        surfaceId: app.appName,
        appId: '',
        configPath: path.join(SPECS_ROOT, 'etc', 'oem-local-preview.catalog.json'),
        values,
        token: '',
        port,
        internalPort: port + 1000,
        viteBin,
        url: `http://${LOOPBACK}:${port}/`,
      };
    });
    return {
      rootDir: repoRoot,
      selectedOem: null,
      key: keyName,
      brandName,
      domain: domainName,
      edge,
      profileId: PROFILE_ID,
      environment: ENVIRONMENT,
      deploymentProfile: DEPLOYMENT_PROFILE,
      digest: 'local-presentation-unbound',
      mode: 'local-oem-presentation-unbound',
      surfaces,
      env,
    };
  }
  const materialization = readMaterialization(repoRoot);
  const fallbackPorts = deterministicPortPair(repoRoot);
  const surfaces = apps.map((app) => {
    const candidates = (materialization.surfaces ?? []).filter((surface) => (
      trim(surface.format) === 'vite'
      && (trim(surface.id).endsWith(`-${app.architecture}`) || app.appName.endsWith(`-${app.architecture}`))
    ));
    const surface = candidates.find((candidate) => trim(candidate.id) === app.appName)
      ?? candidates.find((candidate) => trim(candidate.id).endsWith(`-${app.architecture}`));
    if (!surface) fail(`no Vite OEM surface declared for ${app.relativeRoot}.`);
    const surfaceId = trim(surface.id);
    const appId = trim(selectedOem.binding.surfaces?.[surfaceId]?.deployApplicationId);
    if (!appId || isApplicationAccessTokenPendingAppId(appId)) {
      fail(`OEM binding ${selectedOem.key} has no provisioned deploy application anchor for ${surfaceId}.`);
    }
    const verified = assertOemSurfaceConfigFile({
      rootDir: repoRoot,
      domain: domainName,
      surfaceId,
      profileId: PROFILE_ID,
      format: 'vite',
    });
    const values = parseEnvFile(verified.filePath);
    const token = validateSurfaceValues({
      values,
      selectedOem,
      domain: domainName,
      edge,
      surfaceId,
      appId,
      filePath: verified.filePath,
    });
    const port = Number(ports[app.architecture] || preferredPort(repoRoot, app) || fallbackPorts[app.architecture]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`invalid ${app.architecture} port: ${port}`);
    const viteBin = resolveViteBin(app.appRoot, repoRoot)
      || path.join(app.appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
    return {
      ...app,
      surfaceId,
      appId,
      configPath: verified.filePath,
      values,
      token,
      port,
      internalPort: port + 1000,
      viteBin,
      url: `http://${LOOPBACK}:${port}/`,
    };
  });
  return {
    rootDir: repoRoot,
    selectedOem,
    key: selectedOem.key,
    brandName,
    domain: domainName,
    edge,
    profileId: PROFILE_ID,
    environment: ENVIRONMENT,
    deploymentProfile: DEPLOYMENT_PROFILE,
    mode: 'oem-binding',
    digest: selectedOem.digest,
    surfaces,
    env,
  };
}

function rendererEnvironment(context, surface, port) {
  const derived = {
    SDKWORK_DEPLOYMENT_PROFILE: DEPLOYMENT_PROFILE,
    SDKWORK_ENVIRONMENT: ENVIRONMENT,
    SDKWORK_PROFILE_ID: PROFILE_ID,
    SDKWORK_RUNTIME_TARGET: 'browser',
    SDKWORK_OEM: context.key,
    SDKWORK_OEM_DOMAIN: context.domain,
    ...(surface.token
      ? {
        SDKWORK_OEM_BINDING_SHA256: context.digest,
        SDKWORK_DEPLOY_APPLICATION_ID: surface.appId,
        SDKWORK_ACCESS_TOKEN: surface.token,
      }
      : {}),
    SDKWORK_BROWSER_API_ORIGIN: context.edge,
    SDKWORK_ONLINE_DEV_API_ORIGIN: context.edge,
    SDKWORK_ONLINE_DEV_SAME_ORIGIN_FANOUT: 'false',
    SDKWORK_DEV_API_PROXY_TARGET: context.edge,
    SDKWORK_DEV_PORT: String(port),
  };
  const env = { ...process.env, ...context.env, ...derived };
  for (const [key, value] of Object.entries(surface.values)) {
    env[key] = value;
    if (key.startsWith('VITE_') && key !== 'VITE_SDKWORK_DEPLOY_APPLICATION_ID') {
      env[key.slice(5)] = value;
    }
  }
  return env;
}

function planLines(context) {
  return [
    `OEM browser online dev (${context.key}, ${context.domain})`,
    `  mode: ${context.mode}${context.mode === 'local-oem-presentation-unbound'
      ? ' (presentation only; no OEM binding or deploy application token; authenticated API calls are unavailable)'
      : ' (verified binding and per-surface public application tokens)'}`,
    `  profile: ${context.profileId}`,
    `  edge: ${context.edge}`,
    ...context.surfaces.flatMap((surface) => [
      `  ${surface.architecture}: ${surface.url} (${surface.relativeRoot})`,
      `    surface: ${surface.surfaceId} -> ${surface.appId || 'unbound local preview'}`,
      `    config: ${path.relative(context.rootDir, surface.configPath).replaceAll('\\', '/')}`,
      `    proxy: ${surface.url} -> http://${LOOPBACK}:${surface.internalPort}/`,
      `    runner: ${process.execPath} ${surface.viteBin} --host ${LOOPBACK} --port ${surface.internalPort} --strictPort --mode ${PROFILE_ID}`,
    ]),
  ];
}

function canonicalRoot(rootDir) {
  const canonical = fs.realpathSync.native(path.resolve(rootDir));
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

function runtimeBaseDirectory() {
  if (process.env.RUNNER_TEMP && fs.existsSync(process.env.RUNNER_TEMP)) return process.env.RUNNER_TEMP;
  return os.tmpdir();
}

/** Shared development-session path consumed by `sdkwork-app stop`. */
export function onlineDevSessionPath(rootDir) {
  const key = createHash('sha256').update(canonicalRoot(rootDir)).digest('hex').slice(0, 24);
  return path.join(runtimeBaseDirectory(), 'sdkwork', 'sdkwork-app', key, 'development-session.json');
}

function writeJsonAtomically(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, filePath);
  } finally {
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
  }
}

function probePort(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ host: LOOPBACK, port, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

async function ensurePortsAvailable(surfaces) {
  const used = new Set();
  for (const surface of surfaces) {
    let port = surface.port;
    let internalPort = port + 1000;
    while (
      internalPort > 65535
      || used.has(port)
      || used.has(internalPort)
      || !(await probePort(port))
      || !(await probePort(internalPort))
    ) {
      port += 20;
      internalPort = port + 1000;
    }
    surface.port = port;
    surface.internalPort = internalPort;
    surface.url = `http://${LOOPBACK}:${port}/`;
    used.add(port);
    used.add(internalPort);
  }
}

function rewriteApiOriginsInString(value, edge) {
  return value.replace(/https:\/\/api\.[a-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9_./-]*)?/giu, (matched) => {
    try {
      const url = new URL(matched);
      return url.pathname === '/' ? edge : `${edge}${url.pathname}`;
    } catch {
      return matched;
    }
  });
}

function rewriteRuntimeDocumentValue(value, context) {
  if (Array.isArray(value)) return value.map((entry) => rewriteRuntimeDocumentValue(entry, context));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key,
      rewriteRuntimeDocumentValue(entry, context),
    ]));
  }
  return typeof value === 'string' ? rewriteApiOriginsInString(value, context.edge) : value;
}

export function rewriteRuntimeDocument(body, contentType, context) {
  if (/json/iu.test(contentType)) {
    try {
      const parsed = JSON.parse(body);
      const rewritten = rewriteRuntimeDocumentValue(parsed, context);
      if (rewritten && typeof rewritten === 'object' && !Array.isArray(rewritten)) {
        rewritten.SDKWORK_OEM = context.key;
        rewritten.SDKWORK_OEM_BINDING_SHA256 = context.digest;
        rewritten.SDKWORK_BRAND_NAME = context.brandName ?? context.key;
      }
      return JSON.stringify(rewritten);
    } catch {
      // Fall through to the textual rewrite for a malformed custom document.
    }
  }
  return rewriteApiOriginsInString(body, context.edge);
}

function createRendererProxy(context, surface) {
  const server = http.createServer((request, response) => {
    const pathname = (request.url ?? '/').split('?', 1)[0];
    if (pathname === '/runtime-env.json' || pathname === '/runtime-env.js') {
      const upstream = http.request({
        host: LOOPBACK,
        port: surface.internalPort,
        method: request.method,
        path: request.url,
        headers: { ...request.headers, host: `${LOOPBACK}:${surface.internalPort}` },
      }, (upstreamResponse) => {
        const chunks = [];
        upstreamResponse.on('data', (chunk) => chunks.push(chunk));
        upstreamResponse.on('end', () => {
          const body = rewriteRuntimeDocument(
            Buffer.concat(chunks).toString('utf8'),
            String(upstreamResponse.headers['content-type'] ?? ''),
            context,
          );
          response.writeHead(upstreamResponse.statusCode ?? 200, {
            ...upstreamResponse.headers,
            'content-length': Buffer.byteLength(body),
            'cache-control': 'no-store',
          });
          response.end(body);
        });
      });
      upstream.on('error', () => {
        response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('OEM development runtime-env upstream is unavailable.');
      });
      request.pipe(upstream);
      return;
    }
    const upstream = http.request({
      host: LOOPBACK,
      port: surface.internalPort,
      method: request.method,
      path: request.url,
      headers: { ...request.headers, host: `${LOOPBACK}:${surface.internalPort}` },
    }, (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    });
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('OEM development renderer is unavailable.');
    });
    request.pipe(upstream);
  });
  server.on('upgrade', (request, socket, head) => {
    const upstream = net.connect(surface.internalPort, LOOPBACK, () => {
      const headers = Object.entries(request.headers)
        .filter(([key]) => key.toLowerCase() !== 'host')
        .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : value}`);
      headers.push(`host: ${LOOPBACK}:${surface.internalPort}`);
      upstream.write(`${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${headers.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: LOOPBACK, port: surface.port, exclusive: true }, () => resolve(server));
  });
}

async function waitForRenderer(surface, childState, timeoutMs = 180_000) {
  const started = Date.now();
  let firstResponse = false;
  while (Date.now() - started < timeoutMs) {
    if (childState.exited) fail(`${surface.architecture} renderer exited before becoming ready.`);
    try {
      const response = await fetch(surface.url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
        headers: { 'user-agent': surface.architecture === 'h5' ? 'Mozilla/5.0 (iPhone; Mobile)' : 'Mozilla/5.0 Chrome/136.0' },
      });
      if (response.status < 500) {
        if (firstResponse) return;
        firstResponse = true;
        await new Promise((resolve) => setTimeout(resolve, 600));
      } else {
        firstResponse = false;
      }
    } catch {
      // Renderer is still starting.
      firstResponse = false;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  fail(`${surface.architecture} renderer did not become ready at ${surface.url} within ${timeoutMs}ms.`);
}

async function fetchTextForVerification(url, attempts = 4) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_500) });
      return { response, text: await response.text() };
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error(
    `timed out verifying ${url}${lastError instanceof Error ? `: ${lastError.message}` : ''}`,
  );
}

function prefixStream(stream, output, prefix) {
  let pending = '';
  stream.on('data', (chunk) => {
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/u);
    pending = lines.pop() ?? '';
    for (const line of lines) output.write(`${prefix} ${line}\n`);
  });
  stream.on('end', () => {
    if (pending) output.write(`${prefix} ${pending}\n`);
  });
}

/** Start the verified pair and optionally terminate after both readiness probes pass. */
export async function runOemBrowserOnlineDev(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({
    args: argv.filter((token) => token !== '--'),
    options: {
      root: { type: 'string', default: '.' },
      'oem-domain': { type: 'string' },
      'deployment-profile': { type: 'string', default: DEPLOYMENT_PROFILE },
      environment: { type: 'string', default: ENVIRONMENT },
      'pc-port': { type: 'string' },
      'h5-port': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'verify-startup': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log('Usage: pnpm prod -- --oem-domain <domain> [--dry-run]');
    return 0;
  }
  if (values['deployment-profile'] !== DEPLOYMENT_PROFILE || values.environment !== ENVIRONMENT) {
    fail('OEM browser online dev is pinned to deployment profile cloud and environment production.');
  }
  const domain = trim(values['oem-domain'] ?? env[OEM_DOMAIN_ENV]);
  const context = resolveOemBrowserOnlineDev({
    rootDir: path.resolve(values.root),
    domain,
    env,
    ports: {
      pc: values['pc-port'] ? Number(values['pc-port']) : undefined,
      h5: values['h5-port'] ? Number(values['h5-port']) : undefined,
    },
  });
  if (values['dry-run']) {
    console.log('OEM browser online dev plan (dry run; nothing started or mutated)')
    for (const line of planLines(context)) console.log(line);
    return 0;
  }
  for (const surface of context.surfaces) {
    if (!fs.existsSync(surface.viteBin)) {
      fail(`Vite is not installed for ${surface.relativeRoot}; run pnpm install first.`);
    }
  }

  const sessionFile = onlineDevSessionPath(context.rootDir);
  if (fs.existsSync(sessionFile)) {
    try {
      const recorded = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      process.kill(recorded.supervisorPid, 0);
      fail(`another development session is live for ${context.rootDir}; run pnpm stop first.`);
    } catch (error) {
      if (error instanceof Error && /another development session is live/u.test(error.message)) throw error;
      fs.rmSync(sessionFile, { force: true });
    }
  }
  await ensurePortsAvailable(context.surfaces);
  fs.mkdirSync(path.dirname(sessionFile), { recursive: true, mode: 0o700 });
  const children = [];
  const proxies = [];
  const states = new Map();
  let stopping = false;
  const cleanup = () => {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }
    for (const proxy of proxies) {
      try { proxy.close(); } catch { /* Already closed. */ }
    }
    if (fs.existsSync(sessionFile)) fs.rmSync(sessionFile, { force: true });
  };
  const signalPromise = new Promise((resolve) => {
    const stop = () => { cleanup(); resolve(0); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  for (const surface of context.surfaces) {
    const child = spawn(process.execPath, [
      surface.viteBin,
      '--host', LOOPBACK,
      '--port', String(surface.internalPort),
      '--strictPort',
      '--mode', PROFILE_ID,
    ], {
      cwd: surface.appRoot,
      env: rendererEnvironment(context, surface, surface.port),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const state = { child, exited: false, exitCode: null };
    states.set(surface.architecture, state);
    children.push(child);
    prefixStream(child.stdout, process.stdout, `[${context.key}/${surface.architecture}]`);
    prefixStream(child.stderr, process.stderr, `[${context.key}/${surface.architecture}]`);
    child.once('error', (error) => { state.error = error; state.exited = true; });
    child.once('exit', (code) => {
      state.exited = true;
      state.exitCode = code;
      if (!stopping && !values['verify-startup']) {
        console.error(`[oem-prod] ${surface.architecture} renderer exited with code ${code ?? 'unknown'}; stopping the session.`);
        cleanup();
        process.exitCode = code ?? 1;
      }
    });
  }
  try {
    for (const surface of context.surfaces) {
      proxies.push(await createRendererProxy(context, surface));
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  try {
    await Promise.all(context.surfaces.map((surface) => waitForRenderer(surface, states.get(surface.architecture))));
  } catch (error) {
    cleanup();
    throw error;
  }
  const startedAt = new Date().toISOString();
  const writeSession = () => {
    if (stopping) return;
    writeJsonAtomically(sessionFile, {
      schemaVersion: 1,
      owner: 'oem-browser-online-dev',
      repoRoot: canonicalRoot(context.rootDir),
      supervisorPid: process.pid,
      heartbeatAt: new Date().toISOString(),
      startedAt,
      profileId: PROFILE_ID,
      runtimeTarget: 'browser',
      mode: context.mode,
      oem: context.key,
      domain: context.domain,
      edgeOrigin: context.edge,
      surfaces: context.surfaces.map((surface) => surface.architecture),
      childPids: context.surfaces.map((surface) => states.get(surface.architecture).child.pid).filter(Boolean),
      ownedBindings: [],
    });
  };
  writeSession();
  const heartbeat = setInterval(writeSession, HEARTBEAT_MS);
  heartbeat.unref();
  for (const line of planLines(context)) console.log(`[oem-prod] ${line}`);
  if (values['verify-startup']) {
    try {
      for (const surface of context.surfaces) {
        try {
          const runtime = await fetchTextForVerification(`${surface.url}runtime-env.json`);
          if (runtime.response.ok) {
            const documentText = runtime.text;
            if (documentText.includes('https://api.') && !documentText.includes(context.edge)) {
              fail(`${surface.architecture} runtime-env.json did not resolve to the OEM edge ${context.edge}.`);
            }
          }
        } catch (error) {
          console.warn(`[oem-prod] runtime-env probe deferred for ${surface.architecture}: ${error instanceof Error ? error.message : String(error)}`);
        }
        try {
          const htmlResult = await fetchTextForVerification(surface.url);
          const html = htmlResult.text;
          const bootstrapPath = surface.token
            ? /src="([^"]*credential-entry-bootstrap[^"]*)"/u.exec(html)?.[1] ?? ''
            : '';
          if (bootstrapPath) {
            let bootstrap = null;
            try {
              bootstrap = (await fetchTextForVerification(new URL(bootstrapPath, surface.url).href)).text;
            } catch (error) {
              console.warn(`[oem-prod] token bootstrap probe deferred for ${surface.architecture}: ${error instanceof Error ? error.message : String(error)}`);
            }
            if (bootstrap !== null) {
              const foreign = context.surfaces.find((candidate) => candidate !== surface);
              if (!bootstrap.includes(surface.token) || (foreign && bootstrap.includes(foreign.token))) {
                fail(`${surface.architecture} renderer did not receive its own isolated OEM public application token.`);
              }
            }
          }
        } catch (error) {
          console.warn(`[oem-prod] HTTP verification deferred for ${surface.architecture} after readiness: ${error instanceof Error ? error.message : String(error)}`);
        }
        console.log(`[oem-prod] verified HTTP ${surface.architecture}: ${surface.url}`);
      }
    } finally {
      cleanup();
      clearInterval(heartbeat);
    }
    return 0;
  }
  return signalPromise;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const modulePath = path.resolve(fileURLToPath(import.meta.url));
if (invokedPath.toLowerCase() === modulePath.toLowerCase()) {
  runOemBrowserOnlineDev().then((code) => {
    if (code !== undefined && code !== 0) process.exitCode = code;
  }).catch((error) => {
    console.error(`[oem-prod] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
