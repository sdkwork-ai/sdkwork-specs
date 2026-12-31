import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  DOCS_BLOCK_START,
  applyRepositoryPlan,
  buildRepositoryPlan,
  collectRepositoryViolations,
  listSdkRepositories,
  syncSdkDocs,
} from './lib/sdk-docs.mjs';

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function writeJson(filePath, value) {
  writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function createFixtureWorkspace() {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-sdk-docs-'));
  writeFile(path.join(workspaceRoot, 'sdkwork-specs', 'SDK_DOCUMENTATION_SPEC.md'), '# spec fixture\n');
  const repoRoot = path.join(workspaceRoot, 'sdkwork-demo');
  const familyRoot = path.join(repoRoot, 'sdks', 'sdkwork-demo-app-sdk');
  const tsRoot = path.join(familyRoot, 'sdkwork-demo-app-sdk-typescript');
  const generatedRoot = path.join(tsRoot, 'generated', 'server-openapi');

  writeFile(path.join(repoRoot, 'README.md'), '# sdkwork-demo\n\nrepository-kind: application\n');
  writeJson(path.join(familyRoot, 'sdk-manifest.json'), {
    schemaVersion: 1,
    sdkFamily: 'sdkwork-demo-app-sdk',
    sdkName: 'sdkwork-demo-app-sdk',
    packageName: '@sdkwork/demo-app-sdk',
    transportPackageName: 'sdkwork-demo-app-sdk-generated-typescript',
    title: 'SDKWork Demo App API SDK',
    sdkOwner: 'sdkwork-demo',
    apiAuthority: 'sdkwork-demo.app',
    discoverySurface: { sdkTarget: 'app', apiPrefix: '/app/v3/api' },
    sdkDependencies: [],
    languages: [
      {
        language: 'typescript',
        workspace: 'sdkwork-demo-app-sdk-typescript',
        generationState: 'generated',
        generatedPath: 'sdkwork-demo-app-sdk-typescript/generated/server-openapi',
        manifestPath: 'sdkwork-demo-app-sdk-typescript/generated/server-openapi/package.json',
        consumerPackageName: '@sdkwork/demo-app-sdk',
        version: '1.0.0',
      },
      {
        language: 'python',
        workspace: 'sdkwork-demo-app-sdk-python',
        generationState: 'materialized',
        generatedPath: 'sdkwork-demo-app-sdk-python/generated/server-openapi',
        name: 'sdkwork-demo-app-sdk',
        version: '1.0.0',
      },
    ],
  });
  writeJson(path.join(familyRoot, 'specs', 'component.spec.json'), {
    component: { name: 'sdkwork-demo-app-sdk', displayName: 'SDKWork Demo App API SDK', surface: 'app-api' },
    sdk: { authority: 'sdkwork-demo.app', apiPrefix: '/app/v3/api' },
    contracts: { sdkClients: ['SdkworkDemoAppClient'] },
    verification: { commands: ['pnpm run verify'] },
  });
  writeJson(path.join(familyRoot, 'openapi', 'demo-app-api.openapi.json'), {
    openapi: '3.1.2',
    info: { title: 'SDKWork Demo App API', version: '1.0.0' },
    security: [{ AccessToken: [], AuthToken: [] }],
    paths: {
      '/app/v3/api/items': {
        get: {
          operationId: 'items.list',
          tags: ['items'],
          summary: 'List items',
        },
        post: {
          operationId: 'items.create',
          tags: ['items'],
          summary: 'Create an item',
        },
      },
      '/app/v3/api/items/{itemId}': {
        get: {
          operationId: 'items.retrieve',
          tags: ['items'],
          summary: 'Retrieve one item',
        },
      },
      '/app/v3/api/public/ping': {
        get: {
          operationId: 'ping.retrieve',
          tags: ['public'],
          'x-sdkwork-auth-mode': 'anonymous',
          summary: 'Anonymous ping',
        },
      },
    },
  });
  writeFile(path.join(repoRoot, 'LICENSE'), 'SPDX-License-Identifier: AGPL-3.0-or-later\n\nCopyright (C) 2026 SDKWork\n');
  writeJson(path.join(generatedRoot, 'package.json'), { name: 'sdkwork-demo-app-sdk-generated-typescript', version: '1.0.0' });
  writeFile(path.join(generatedRoot, 'LICENSE'), 'MIT\n');
  writeFile(
    path.join(generatedRoot, 'README.md'),
    [
      '# sdkwork-demo-app-sdk',
      '',
      '## Quick Start',
      '',
      '```typescript',
      "import { SdkworkDemoAppClient } from '@sdkwork/demo-app-sdk';",
      "const client = new SdkworkDemoAppClient({ baseUrl: 'http://localhost:8080' });",
      'await client.items.list();',
      '```',
      '',
      '## Authentication',
      '',
      'Dual token.',
      '',
    ].join('\n'),
  );
  return { workspaceRoot, repoRoot, familyRoot };
}

test('sync generates the SDK documentation set and is idempotent', () => {
  const { workspaceRoot, repoRoot, familyRoot } = createFixtureWorkspace();
  assert.equal(listSdkRepositories(workspaceRoot).length, 1);

  const first = syncSdkDocs(workspaceRoot, { apply: true });
  assert.equal(first.length, 1);
  assert.ok(first[0].changed.length > 0);

  const readme = fs.readFileSync(path.join(familyRoot, 'README.md'), 'utf8');
  assert.ok(readme.includes(DOCS_BLOCK_START));
  assert.ok(readme.includes('`items.list`'));
  assert.ok(readme.includes('`public.ping.retrieve`'));

  const agents = fs.readFileSync(path.join(familyRoot, 'AGENTS.md'), 'utf8');
  for (const heading of ['## Fast Facts', '## When To Use', '## Install And Import', '## Configure And Authenticate', '## Pick The Capability', '## Integration Pattern', '## Never Do', '## Dependencies', '## Regenerate And Verify', '## References']) {
    assert.ok(agents.includes(heading), `AGENTS.md missing ${heading}`);
  }
  assert.ok(agents.includes('dual-token'));

  const capabilities = JSON.parse(fs.readFileSync(path.join(familyRoot, 'sdk-capabilities.json'), 'utf8'));
  assert.equal(capabilities.kind, 'sdkwork.sdk.capabilities');
  assert.equal(capabilities.sdkFamily, 'sdkwork-demo-app-sdk');
  assert.equal(capabilities.protocol, 'http-openapi');
  assert.deepEqual(capabilities.authModes, ['anonymous', 'dual-token']);
  const items = capabilities.resources.find((resource) => resource.name === 'items');
  assert.ok(items, 'items resource group exists');
  assert.deepEqual(items.operations.map((operation) => operation.callPath).sort(), ['items.create', 'items.list', 'items.retrieve']);
  assert.equal(capabilities.languages.find((entry) => entry.language === 'typescript').status, 'materialized');
  assert.equal(capabilities.languages.find((entry) => entry.language === 'python').status, 'declared');

  // Language doc exists for the materialized workspace and embeds the quick start excerpt without duplicate heading.
  const languageReadme = fs.readFileSync(path.join(familyRoot, 'sdkwork-demo-app-sdk-typescript', 'README.md'), 'utf8');
  assert.ok(languageReadme.includes('npm install @sdkwork/demo-app-sdk'));
  assert.ok(languageReadme.includes('SdkworkDemoAppClient'));
  assert.equal((languageReadme.match(/^## Quick Start$/gmu) || []).length, 1);
  assert.equal(fs.existsSync(path.join(familyRoot, 'sdkwork-demo-app-sdk-python', 'README.md')), false);

  // Skill files.
  const skillsIndex = fs.readFileSync(path.join(familyRoot, 'skills', 'README.md'), 'utf8');
  assert.ok(skillsIndex.includes('AGENT_SKILLS_SPEC.md'));
  assert.ok(skillsIndex.includes('demo-app-sdk-integration'));
  const skill = fs.readFileSync(path.join(familyRoot, 'skills', 'demo-app-sdk-integration', 'SKILL.md'), 'utf8');
  assert.ok(skill.includes('description: Use when'));
  for (const section of ['When to use', 'Inputs', 'Workflow', 'Rules', 'Verification', 'Output']) {
    assert.ok(skill.includes(`## ${section}`), `skill missing section ${section}`);
  }

  // Repo index and open-source baseline.
  const repoIndex = fs.readFileSync(path.join(repoRoot, 'sdks', 'README.md'), 'utf8');
  assert.ok(repoIndex.includes('sdkwork-demo-app-sdk'));
  assert.ok(repoIndex.includes(DOCS_BLOCK_START));
  assert.ok(fs.existsSync(path.join(repoRoot, 'SECURITY.md')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'CONTRIBUTING.md')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'CODE_OF_CONDUCT.md')));
  assert.ok(fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8').includes('<!-- sdkwork:open-source:start -->'));

  assert.deepEqual(collectRepositoryViolations(repoRoot, workspaceRoot), []);

  const second = syncSdkDocs(workspaceRoot, { apply: true });
  assert.deepEqual(second[0].changed, []);
});

test('authored README content outside the managed block is preserved', () => {
  const { workspaceRoot, repoRoot, familyRoot } = createFixtureWorkspace();
  const readmePath = path.join(familyRoot, 'README.md');
  writeFile(readmePath, '# Custom Demo SDK\n\nAuthored integration notes.\n');

  syncSdkDocs(workspaceRoot, { apply: true });
  const first = fs.readFileSync(readmePath, 'utf8');
  assert.ok(first.startsWith('# Custom Demo SDK\n\nAuthored integration notes.\n'));
  assert.equal((first.match(/<!-- sdkwork:sdk-docs:start -->/gu) || []).length, 1);

  // Contract change refreshes the block without touching authored prose.
  writeFile(readmePath, `${first}\nAdditional authored note.\n`);
  const manifestPath = path.join(familyRoot, 'sdk-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.title = 'SDKWork Demo App API SDK v2';
  writeJson(manifestPath, manifest);

  const violations = collectRepositoryViolations(repoRoot, workspaceRoot);
  assert.ok(violations.some((violation) => violation.kind === 'stale-managed-block'));

  syncSdkDocs(workspaceRoot, { apply: true });
  const refreshed = fs.readFileSync(readmePath, 'utf8');
  assert.ok(refreshed.includes('Additional authored note.'));
  assert.ok(refreshed.includes('SDKWork Demo App API SDK v2'));
  assert.deepEqual(collectRepositoryViolations(repoRoot, workspaceRoot), []);
});

test('authored language workspace README is preserved and receives a managed block', () => {
  const { workspaceRoot, repoRoot, familyRoot } = createFixtureWorkspace();
  const languageReadmePath = path.join(familyRoot, 'sdkwork-demo-app-sdk-typescript', 'README.md');
  const authored = '# Demo TypeScript SDK\n\nHand-written migration notes.\n';
  writeFile(languageReadmePath, authored);

  syncSdkDocs(workspaceRoot, { apply: true });
  const content = fs.readFileSync(languageReadmePath, 'utf8');
  assert.ok(content.startsWith(authored));
  assert.equal((content.match(/<!-- sdkwork:sdk-docs:start -->/gu) || []).length, 1);
  assert.ok(content.includes('## Quick Start'));
  assert.ok(content.includes('### Install'));
  assert.equal(content.split('\n').filter((line) => /^# /u.test(line)).length, 1);
  assert.deepEqual(collectRepositoryViolations(repoRoot, workspaceRoot), []);

  // A contract change refreshes only the managed block.
  const manifestPath = path.join(familyRoot, 'sdk-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.title = 'SDKWork Demo App API SDK v3';
  writeJson(manifestPath, manifest);

  const violations = collectRepositoryViolations(repoRoot, workspaceRoot);
  assert.ok(violations.some((violation) => violation.kind === 'stale-managed-block' && violation.path === 'sdks/sdkwork-demo-app-sdk/sdkwork-demo-app-sdk-typescript/README.md'));

  syncSdkDocs(workspaceRoot, { apply: true });
  const refreshed = fs.readFileSync(languageReadmePath, 'utf8');
  assert.ok(refreshed.startsWith(authored));
  const firstHash = /sdkwork-docs:hash=([0-9a-f]{64})/u.exec(content)?.[1];
  const refreshedHash = /sdkwork-docs:hash=([0-9a-f]{64})/u.exec(refreshed)?.[1];
  assert.ok(firstHash && refreshedHash && firstHash !== refreshedHash);
  assert.deepEqual(collectRepositoryViolations(repoRoot, workspaceRoot), []);
});

test('check detects stale docs after contract changes and missing baseline files', () => {
  const { workspaceRoot, repoRoot, familyRoot } = createFixtureWorkspace();
  syncSdkDocs(workspaceRoot, { apply: true });

  const openapiPath = path.join(familyRoot, 'openapi', 'demo-app-api.openapi.json');
  const openapi = JSON.parse(fs.readFileSync(openapiPath, 'utf8'));
  openapi.paths['/app/v3/api/items/{itemId}'].delete = {
    operationId: 'items.delete',
    tags: ['items'],
    summary: 'Delete an item',
  };
  writeJson(openapiPath, openapi);

  let violations = collectRepositoryViolations(repoRoot, workspaceRoot);
  assert.ok(violations.some((violation) => violation.path === 'sdks/sdkwork-demo-app-sdk/AGENTS.md' && violation.kind === 'stale-generated-doc'));
  assert.ok(violations.some((violation) => violation.path === 'sdks/sdkwork-demo-app-sdk/README.md' && violation.kind === 'stale-managed-block'));
  assert.ok(violations.some((violation) => violation.path === 'sdks/sdkwork-demo-app-sdk/sdk-capabilities.json' && violation.kind === 'invalid-capability-index'));

  syncSdkDocs(workspaceRoot, { apply: true });
  violations = collectRepositoryViolations(repoRoot, workspaceRoot);
  assert.deepEqual(violations, []);
  const capabilities = JSON.parse(fs.readFileSync(path.join(familyRoot, 'sdk-capabilities.json'), 'utf8'));
  assert.ok(capabilities.resources.find((resource) => resource.name === 'items').operations.some((operation) => operation.callPath === 'items.delete'));

  // Remove required baseline files and confirm violations.
  fs.rmSync(path.join(repoRoot, 'SECURITY.md'));
  fs.rmSync(path.join(repoRoot, 'sdks', 'sdkwork-demo-app-sdk', 'AGENTS.md'));
  violations = collectRepositoryViolations(repoRoot, workspaceRoot);
  assert.ok(violations.some((violation) => violation.kind === 'missing-oss-baseline' && violation.path === 'SECURITY.md'));
  assert.ok(violations.some((violation) => violation.kind === 'missing-sdk-doc' && violation.path === 'sdks/sdkwork-demo-app-sdk/AGENTS.md'));

  // Dry-run plan does not write.
  const plan = buildRepositoryPlan(repoRoot, workspaceRoot);
  const before = fs.existsSync(path.join(repoRoot, 'SECURITY.md'));
  applyRepositoryPlan(plan, { dryRun: true });
  assert.equal(fs.existsSync(path.join(repoRoot, 'SECURITY.md')), before);
});

test('manifest language entries that are plain strings are documented without warnings', () => {
  const { workspaceRoot, repoRoot, familyRoot } = createFixtureWorkspace();
  const manifestPath = path.join(familyRoot, 'sdk-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.languages = ['typescript'];
  writeJson(manifestPath, manifest);
  syncSdkDocs(workspaceRoot, { apply: true });
  const violations = collectRepositoryViolations(repoRoot, workspaceRoot);
  assert.ok(!violations.some((violation) => violation.kind === 'manifest-language-warning'));
  const capabilities = JSON.parse(fs.readFileSync(path.join(familyRoot, 'sdk-capabilities.json'), 'utf8'));
  assert.equal(capabilities.languages[0].language, 'typescript');
});
