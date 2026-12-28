#!/usr/bin/env node

/**
 * Canonical web entry-graph bundle budget gate.
 *
 * Authority: PERFORMANCE_SPEC.md section 4.1, APP_PERFORMANCE_ARCHITECTURE_SPEC.md.
 *
 * Measures the real initial static graph from a built HTML entry: entry module
 * script + module preloads + referenced CSS + the recursive static import
 * closure of emitted JS. Lazy route chunks are excluded from initial totals but
 * must exist for SPA entries. Payloads >= 1 KiB must have valid .gz and .br
 * sidecars (or pass --no-sidecars when the edge compresses dynamically).
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import zlib from 'node:zlib';

export const WEB_BUNDLE_BUDGETS = Object.freeze({
  'web-desktop': Object.freeze({
    initialJsGzipBytes: 400 * 1024,
    initialCssGzipBytes: 48 * 1024,
    initialTotalGzipBytes: 448 * 1024,
    largestInitialChunkGzipBytes: 160 * 1024,
    initialAssetCount: 96,
    minLazyRouteChunks: 1,
  }),
  'web-mobile': Object.freeze({
    initialJsGzipBytes: 260 * 1024,
    initialCssGzipBytes: 40 * 1024,
    initialTotalGzipBytes: 300 * 1024,
    largestInitialChunkGzipBytes: 150 * 1024,
    initialAssetCount: 64,
    minLazyRouteChunks: 1,
  }),
  transactional: Object.freeze({
    initialJsGzipBytes: 120 * 1024,
    initialCssGzipBytes: 10 * 1024,
    initialTotalGzipBytes: 130 * 1024,
    largestInitialChunkGzipBytes: 32 * 1024,
    initialAssetCount: 32,
    minLazyRouteChunks: 0,
  }),
  'static-web': Object.freeze({
    initialJsGzipBytes: 50 * 1024,
    initialCssGzipBytes: 60 * 1024,
    initialTotalGzipBytes: 110 * 1024,
    largestInitialChunkGzipBytes: 50 * 1024,
    initialAssetCount: 24,
    minLazyRouteChunks: 0,
  }),
  'admin-dense': Object.freeze({
    initialJsGzipBytes: 400 * 1024,
    initialCssGzipBytes: 48 * 1024,
    initialTotalGzipBytes: 448 * 1024,
    largestInitialChunkGzipBytes: 160 * 1024,
    initialAssetCount: 96,
    minLazyRouteChunks: 1,
  }),
});

const ASSET_REFERENCE_PATTERN = /(?:src|href)="(\/?assets\/[^"]+\.(?:js|css))"/gu;
const SCRIPT_TAG_PATTERN = /<script\b[^>]*>/gu;
const STATIC_IMPORT_PATTERN = /(?:^|[;\n])\s*(?:import|export)\s*(?:[\w*{},\s$]+?\sfrom\s*)?["'](\.[^"']+)["']/gu;

function normalizeAssetReference(reference) {
  const withoutLeadingSlash = reference.replace(/^\/+/u, '');
  return withoutLeadingSlash.startsWith('assets/') ? withoutLeadingSlash : null;
}

function collectHtmlAssetReferences(html) {
  const assets = new Set();
  for (const match of html.matchAll(ASSET_REFERENCE_PATTERN)) {
    const normalized = normalizeAssetReference(match[1]);
    if (normalized) {
      assets.add(normalized);
    }
  }
  return assets;
}

function collectEntryScripts(html) {
  const entries = [];
  for (const match of html.matchAll(SCRIPT_TAG_PATTERN)) {
    const tag = match[0];
    if (!/\btype=["']module["']/u.test(tag)) {
      continue;
    }
    const srcMatch = /\bsrc=["']([^"']+\.js)["']/u.exec(tag);
    if (!srcMatch) {
      continue;
    }
    const normalized = normalizeAssetReference(srcMatch[1])
      ?? (srcMatch[1].startsWith('/') ? srcMatch[1].slice(1) : srcMatch[1]);
    entries.push(normalized);
  }
  return entries;
}

function collectStaticAssetImports(distRoot, relativePath) {
  if (!relativePath.endsWith('.js')) {
    return [];
  }
  const source = fs.readFileSync(path.join(distRoot, relativePath), 'utf8');
  const imports = new Set();
  for (const match of source.matchAll(STATIC_IMPORT_PATTERN)) {
    const specifier = match[1];
    if (!/\.(?:js|css)$/u.test(specifier)) {
      continue;
    }
    imports.add(path.posix.normalize(
      path.posix.join(path.posix.dirname(relativePath), specifier),
    ));
  }
  return [...imports];
}

function formatKiB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

/**
 * Audit one built HTML entry against a page-class budget.
 *
 * @param {object} options
 * @param {string} options.distRoot built output directory
 * @param {string} [options.html='index.html'] HTML entry file relative to distRoot
 * @param {keyof typeof WEB_BUNDLE_BUDGETS} [options.pageClass='web-desktop']
 * @param {boolean} [options.requireSidecars=true]
 * @param {Partial<typeof WEB_BUNDLE_BUDGETS['web-desktop']>} [options.budgetOverrides]
 */
export function auditWebBundleBudget({
  distRoot,
  html = 'index.html',
  pageClass = 'web-desktop',
  requireSidecars = true,
  budgetOverrides = {},
}) {
  const budgets = WEB_BUNDLE_BUDGETS[pageClass];
  if (!budgets) {
    return {
      failures: [`unknown page class "${pageClass}" (expected one of ${Object.keys(WEB_BUNDLE_BUDGETS).join(', ')})`],
      summary: null,
    };
  }
  const limits = { ...budgets, ...budgetOverrides };
  const failures = [];
  const htmlPath = path.join(distRoot, html);
  if (!fs.existsSync(htmlPath)) {
    return {
      failures: [`missing HTML entry ${htmlPath}`],
      summary: null,
    };
  }

  const htmlSource = fs.readFileSync(htmlPath, 'utf8');
  const initialAssets = collectHtmlAssetReferences(htmlSource);
  const entryScripts = collectEntryScripts(htmlSource);
  if (entryScripts.length === 0 && pageClass !== 'static-web') {
    failures.push(`${html} has no <script type="module" src="..."> entry`);
  }

  const queue = [...entryScripts];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      continue;
    }
    if (!initialAssets.has(current)) {
      initialAssets.add(current);
    }
    if (!fs.existsSync(path.join(distRoot, current))) {
      failures.push(`initial asset is missing on disk: ${current}`);
      continue;
    }
    for (const imported of collectStaticAssetImports(distRoot, current)) {
      if (!initialAssets.has(imported)) {
        initialAssets.add(imported);
        queue.push(imported);
      }
    }
  }

  let jsRaw = 0;
  let jsGzip = 0;
  let cssRaw = 0;
  let cssGzip = 0;
  let largestInitialChunk = { name: 'none', raw: 0, gzip: 0 };

  for (const relativePath of [...initialAssets].sort()) {
    const assetPath = path.join(distRoot, relativePath);
    if (!fs.existsSync(assetPath)) {
      failures.push(`initial asset is missing on disk: ${relativePath}`);
      continue;
    }
    const bytes = fs.readFileSync(assetPath);
    const gzip = zlib.gzipSync(bytes, { level: 9 }).length;
    if (requireSidecars && relativePath.startsWith('assets/') && bytes.length >= 1024) {
      for (const [suffix, decode] of [
        ['.gz', zlib.gunzipSync],
        ['.br', zlib.brotliDecompressSync],
      ]) {
        const sidecarPath = `${assetPath}${suffix}`;
        if (!fs.existsSync(sidecarPath)) {
          failures.push(`missing precompressed sidecar ${relativePath}${suffix}`);
          continue;
        }
        try {
          if (!decode(fs.readFileSync(sidecarPath)).equals(bytes)) {
            failures.push(`precompressed sidecar mismatch ${relativePath}${suffix}`);
          }
        } catch {
          failures.push(`unreadable precompressed sidecar ${relativePath}${suffix}`);
        }
      }
    }
    if (relativePath.endsWith('.css')) {
      cssRaw += bytes.length;
      cssGzip += gzip;
    } else if (relativePath.endsWith('.js')) {
      jsRaw += bytes.length;
      jsGzip += gzip;
      if (gzip > largestInitialChunk.gzip) {
        largestInitialChunk = { name: relativePath, raw: bytes.length, gzip };
      }
    }
  }

  const assetsDir = path.join(distRoot, 'assets');
  const assetNames = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
  const initialBaseNames = new Set([...initialAssets].map((relativePath) => path.posix.basename(relativePath)));
  const lazyRouteChunkCount = assetNames.filter((name) => (
    name.endsWith('.js')
    && !name.startsWith('vendor-')
    && !initialBaseNames.has(name)
    && fs.statSync(path.join(assetsDir, name)).size > 0
  )).length;

  const totalGzip = jsGzip + cssGzip;
  if (initialAssets.size > limits.initialAssetCount) {
    failures.push(`initial asset count ${initialAssets.size} > ${limits.initialAssetCount}`);
  }
  if (jsGzip > limits.initialJsGzipBytes) {
    failures.push(`initial JS ${formatKiB(jsGzip)} > ${formatKiB(limits.initialJsGzipBytes)} gzip`);
  }
  if (cssGzip > limits.initialCssGzipBytes) {
    failures.push(`initial CSS ${formatKiB(cssGzip)} > ${formatKiB(limits.initialCssGzipBytes)} gzip`);
  }
  if (totalGzip > limits.initialTotalGzipBytes) {
    failures.push(`initial total ${formatKiB(totalGzip)} > ${formatKiB(limits.initialTotalGzipBytes)} gzip`);
  }
  if (largestInitialChunk.gzip > limits.largestInitialChunkGzipBytes) {
    failures.push(
      `largest initial chunk ${largestInitialChunk.name} ${formatKiB(largestInitialChunk.gzip)} `
        + `> ${formatKiB(limits.largestInitialChunkGzipBytes)} gzip`,
    );
  }
  if (lazyRouteChunkCount < limits.minLazyRouteChunks) {
    failures.push(
      `expected at least ${limits.minLazyRouteChunks} lazy route chunks; found ${lazyRouteChunkCount}`,
    );
  }

  return {
    failures,
    summary: {
      html,
      pageClass,
      initialAssetCount: initialAssets.size,
      initialAssets: [...initialAssets].sort(),
      jsRawBytes: jsRaw,
      jsGzipBytes: jsGzip,
      cssRawBytes: cssRaw,
      cssGzipBytes: cssGzip,
      totalGzipBytes: totalGzip,
      largestInitialChunk,
      lazyRouteChunkCount,
    },
  };
}

function printHelp() {
  console.log(`Usage: node audit-web-app-bundle-budget.mjs --dist <dir> [options]

Options:
  --dist <dir>        Built output directory containing the HTML entry.
  --html <file>       HTML entry relative to --dist (default: index.html).
  --class <class>     Page class: ${Object.keys(WEB_BUNDLE_BUDGETS).join(' | ')}.
  --no-sidecars       Do not require .gz/.br sidecars (edge compresses dynamically).
  -h, --help          Show this help.
`);
}

function runCli() {
  const { values } = parseArgs({
    options: {
      dist: { type: 'string' },
      html: { type: 'string', default: 'index.html' },
      class: { type: 'string', default: 'web-desktop' },
      'no-sidecars': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    printHelp();
    return;
  }
  if (!values.dist) {
    console.error('audit-web-app-bundle-budget: --dist <dir> is required');
    process.exitCode = 2;
    return;
  }
  const distRoot = path.resolve(values.dist);
  const result = auditWebBundleBudget({
    distRoot,
    html: values.html,
    pageClass: values.class,
    requireSidecars: !values['no-sidecars'],
  });
  if (!result.summary) {
    for (const failure of result.failures) {
      console.error(`FAIL ${failure}`);
    }
    process.exitCode = 1;
    return;
  }
  if (result.failures.length > 0) {
    for (const failure of result.failures) {
      console.error(`FAIL ${failure}`);
    }
    process.exitCode = 1;
    return;
  }
  const { summary } = result;
  console.log(
    `Bundle budget passed [${summary.pageClass}] ${summary.html}: `
      + `${summary.initialAssetCount} initial assets, `
      + `JS ${formatKiB(summary.jsRawBytes)} raw / ${formatKiB(summary.jsGzipBytes)} gzip, `
      + `CSS ${formatKiB(summary.cssRawBytes)} raw / ${formatKiB(summary.cssGzipBytes)} gzip, `
      + `largest initial chunk ${summary.largestInitialChunk.name} `
      + `(${formatKiB(summary.largestInitialChunk.raw)} raw / ${formatKiB(summary.largestInitialChunk.gzip)} gzip), `
      + `${summary.lazyRouteChunkCount} lazy route chunks`,
  );
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
