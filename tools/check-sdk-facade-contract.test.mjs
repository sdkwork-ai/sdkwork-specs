import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { detectGeneratedContract, facadeBodyForConsumer } from './lib/materialize-composed-sdk-facades.mjs';

test('facade aliases actual generated client and config names', () => {
  const body = facadeBodyForConsumer('@sdkwork/example-sdk', {
    clientName: 'SdkworkExampleClient',
    configName: 'SdkworkExampleConfig',
  });
  assert.match(body, /SdkworkExampleClient as SdkworkClient/u);
  assert.match(body, /SdkworkExampleConfig as SdkworkConfig/u);
  assert.match(body, /export function createClient/u);
});

test('backend and internal facades keep the stable backend names', () => {
  for (const name of ['@sdkwork/example-backend-sdk', '@sdkwork/example-internal-sdk']) {
    const body = facadeBodyForConsumer(name, {
      clientName: 'SdkworkLlmBackendClient',
      configName: 'SdkworkBackendConfig',
    });
    assert.match(body, /SdkworkLlmBackendClient as SdkworkBackendClient/u);
    assert.match(body, /export type \{ SdkworkBackendConfig \}/u);
  }
});

test('detectGeneratedContract reads generated source layouts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-facade-contract-'));
  try {
    const generated = path.join(root, 'generated', 'server-openapi');
    fs.mkdirSync(path.join(generated, 'src', 'types'), { recursive: true });
    fs.writeFileSync(path.join(generated, 'src', 'index.ts'), "export { SdkworkCustomClient, createClient } from './sdk';\n", 'utf8');
    fs.writeFileSync(path.join(generated, 'src', 'types', 'common.ts'), 'export interface SdkworkCustomConfig { baseUrl: string; }\n', 'utf8');
    assert.deepEqual(detectGeneratedContract(root), {
      clientName: 'SdkworkCustomClient',
      configName: 'SdkworkCustomConfig',
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
