import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  discoverOemBrowserApps,
  onlineDevSessionPath,
  resolveOemBrowserOnlineDev,
  rewriteRuntimeDocument,
  runOemBrowserOnlineDev,
} from './oem-browser-online-dev.mjs';

function createPreviewRepo() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-browser-dev-'));
  for (const [architecture, port] of [['pc', 6410], ['h5', 6411]]) {
    const appRoot = path.join(root, 'apps', `demo-${architecture}`);
    mkdirSync(path.join(appRoot, 'node_modules', 'vite', 'bin'), { recursive: true });
    writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({
      name: `demo-${architecture}`,
      sdkwork: { devPort: port },
    }));
    writeFileSync(path.join(appRoot, 'vite.config.ts'), 'export default {};\n');
    writeFileSync(path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js'), '');
  }
  mkdirSync(path.join(root, 'apps', 'demo-common'), { recursive: true });
  return root;
}

test('discovers only runnable PC and H5 Vite application roots', () => {
  const root = createPreviewRepo();
  try {
    mkdirSync(path.join(root, 'apps', 'placeholder-h5'), { recursive: true });
    assert.deepEqual(discoverOemBrowserApps(root).map((app) => app.architecture), ['h5', 'pc']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('unregistered scaffold modules resolve an explicitly labelled local OEM presentation context', () => {
  const root = createPreviewRepo();
  try {
    const context = resolveOemBrowserOnlineDev({ rootDir: root, domain: 'birdcoder.com', env: {} });
    assert.equal(context.mode, 'local-oem-presentation-unbound');
    assert.equal(context.key, 'birdcoder');
    assert.equal(context.domain, 'birdcoder.com');
    assert.equal(context.edge, 'https://api.birdcoder.com');
    assert.equal(context.selectedOem, null);
    assert.deepEqual(context.surfaces.map((surface) => surface.architecture), ['h5', 'pc']);
    for (const surface of context.surfaces) {
      assert.equal(surface.token, '');
      assert.equal(surface.appId, '');
      assert.equal(surface.values.VITE_SDKWORK_OEM, 'birdcoder');
      assert.equal(surface.values.VITE_SDKWORK_BRAND_NAME, 'BirdCoder');
      assert.equal(surface.values.VITE_SDKWORK_API_BASE_URL, context.edge);
    }
    assert.equal(new Set(context.surfaces.map((surface) => surface.port)).size, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an unknown domain fails even when the module is an unregistered preview scaffold', async () => {
  const root = createPreviewRepo();
  try {
    assert.throws(
      () => resolveOemBrowserOnlineDev({ rootDir: root, domain: 'not-birdcoder.example', env: {} }),
      /not declared by the local OEM preview registry/u,
    );
    await assert.rejects(
      () => runOemBrowserOnlineDev(['--root', root, '--oem-domain', 'not-birdcoder.example', '--dry-run'], {}),
      /not declared by the local OEM preview registry/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the local renderer proxy rewrites runtime documents to the selected OEM edge', () => {
  const context = {
    key: 'birdcoder',
    brandName: 'BirdCoder',
    digest: 'local-presentation-unbound',
    edge: 'https://api.birdcoder.com',
  };
  const document = JSON.stringify({
    appApiBaseUrl: 'https://api.sdkwork.com;https://api.aidaxuesheng.com',
    cloudApiBaseUrls: ['https://api.sdkwork.com', 'https://api.birdcoder.com'],
    openApiBaseUrl: 'https://api.sdkwork.com/open/v3/api',
  });
  const rewritten = JSON.parse(rewriteRuntimeDocument(document, 'application/json', context));
  assert.equal(rewritten.appApiBaseUrl, 'https://api.birdcoder.com;https://api.birdcoder.com');
  assert.deepEqual(rewritten.cloudApiBaseUrls, [context.edge, context.edge]);
  assert.equal(rewritten.openApiBaseUrl, 'https://api.birdcoder.com/open/v3/api');
  assert.equal(rewritten.SDKWORK_OEM, 'birdcoder');
  assert.equal(rewritten.SDKWORK_BRAND_NAME, 'BirdCoder');
});

test('the development session uses the standard private repository state location', () => {
  const first = onlineDevSessionPath(process.cwd());
  const second = onlineDevSessionPath(path.resolve(process.cwd(), '.'));
  assert.equal(first, second);
  assert.match(first.replaceAll('\\', '/'), /\/sdkwork\/sdkwork-app\/[0-9a-f]{24}\/development-session\.json$/u);
});
