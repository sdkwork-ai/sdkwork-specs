#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import { auditWebBundleBudget } from './audit-web-app-bundle-budget.mjs';

function writeAsset(distRoot, relativePath, content, { sidecars = true } = {}) {
  const filePath = path.join(distRoot, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const bytes = Buffer.from(content);
  fs.writeFileSync(filePath, bytes);
  if (sidecars && bytes.length >= 1024) {
    fs.writeFileSync(`${filePath}.gz`, zlib.gzipSync(bytes, { level: 9 }));
    fs.writeFileSync(`${filePath}.br`, zlib.brotliCompressSync(bytes));
  }
}

function createDistFixture({
  jsPayload = 'console.log("entry");',
  cssPayload = 'body{color:#111}',
  withLazyRoute = true,
  sidecars = true,
} = {}) {
  const distRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-web-budget-'));
  writeAsset(
    distRoot,
    'index.html',
    '<!doctype html><html><head>'
      + '<link rel="modulepreload" href="/assets/vendor-react-abc.js">'
      + '<link rel="stylesheet" href="/assets/index-abc.css">'
      + '</head><body><div id="root"></div>'
      + '<script type="module" crossorigin src="/assets/index-abc.js"></script>'
      + '</body></html>',
    { sidecars: false },
  );
  writeAsset(
    distRoot,
    'assets/index-abc.js',
    `import "./vendor-react-abc.js";\n${jsPayload}`,
    { sidecars },
  );
  writeAsset(distRoot, 'assets/vendor-react-abc.js', 'export const react = true;', { sidecars });
  writeAsset(distRoot, 'assets/index-abc.css', cssPayload, { sidecars });
  if (withLazyRoute) {
    writeAsset(distRoot, 'assets/route-home-xyz.js', 'export default function Home() { return null; }', { sidecars });
  }
  return distRoot;
}

test('passes a web-desktop entry within budget and with sidecars and lazy route chunks', () => {
  const distRoot = createDistFixture();
  const result = auditWebBundleBudget({ distRoot, pageClass: 'web-desktop' });
  assert.deepEqual(result.failures, []);
  assert.equal(result.summary.initialAssetCount, 3);
  assert.equal(result.summary.lazyRouteChunkCount, 1);
});

test('fails when the initial JS budget is exceeded', () => {
  const distRoot = createDistFixture({ jsPayload: 'x'.repeat(4096) });
  const result = auditWebBundleBudget({
    distRoot,
    pageClass: 'web-desktop',
    budgetOverrides: { initialJsGzipBytes: 16 },
  });
  assert.ok(result.failures.some((failure) => /initial JS/u.test(failure)));
});

test('fails when a precompressed sidecar is missing or mismatched', () => {
  const distRoot = createDistFixture({ jsPayload: 'y'.repeat(4096) });
  fs.rmSync(path.join(distRoot, 'assets/index-abc.js.br'));
  let result = auditWebBundleBudget({ distRoot, pageClass: 'web-desktop' });
  assert.ok(result.failures.some((failure) => /missing precompressed sidecar assets\/index-abc\.js\.br/u.test(failure)));

  const mismatchRoot = createDistFixture({ jsPayload: 'z'.repeat(4096) });
  fs.writeFileSync(path.join(mismatchRoot, 'assets/index-abc.js.gz'), zlib.gzipSync(Buffer.from('different')));
  result = auditWebBundleBudget({ distRoot: mismatchRoot, pageClass: 'web-desktop' });
  assert.ok(result.failures.some((failure) => /sidecar mismatch assets\/index-abc\.js\.gz/u.test(failure)));
});

test('fails when an SPA entry emits no lazy route chunks', () => {
  const distRoot = createDistFixture({ withLazyRoute: false });
  const result = auditWebBundleBudget({ distRoot, pageClass: 'web-mobile' });
  assert.ok(result.failures.some((failure) => /expected at least 1 lazy route chunks/u.test(failure)));
});

test('transactional entries enforce the smaller budget', () => {
  const distRoot = createDistFixture({ jsPayload: 't'.repeat(2048) });
  const result = auditWebBundleBudget({
    distRoot,
    pageClass: 'transactional',
    budgetOverrides: { initialJsGzipBytes: 32 },
  });
  assert.ok(result.failures.some((failure) => /initial JS/u.test(failure)));
});

test('static-web entries do not require a module entry script', () => {
  const distRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-web-static-'));
  writeAsset(
    distRoot,
    'index.html',
    '<!doctype html><html><head><link rel="stylesheet" href="/assets/site-abc.css"></head><body><main>Hello</main></body></html>',
    { sidecars: false },
  );
  writeAsset(distRoot, 'assets/site-abc.css', 'body{margin:0}', { sidecars: false });
  const result = auditWebBundleBudget({ distRoot, pageClass: 'static-web' });
  assert.deepEqual(result.failures, []);
});

test('unknown page class fails closed', () => {
  const distRoot = createDistFixture();
  const result = auditWebBundleBudget({ distRoot, pageClass: 'unknown-class' });
  assert.ok(result.failures.some((failure) => /unknown page class/u.test(failure)));
});
