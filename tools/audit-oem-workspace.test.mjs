import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'audit-oem-workspace.mjs');

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function workspaceFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sdkwork-oem-audit-'));
  // OEM-hosting module with one staged customer-managed binding.
  const alpha = path.join(root, 'sdkwork-alpha');
  writeJson(path.join(alpha, 'agent.app.config.json'), { app: { id: 'sdkwork-alpha' } });
  writeJson(path.join(alpha, 'etc', 'oem', 'oem.catalog.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.oem.catalog',
    default: 'acme',
    oems: { acme: { label: 'Acme', binding: 'acme/oem.json' } },
  });
  writeJson(path.join(alpha, 'etc', 'oem', 'acme', 'oem.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: 'acme',
    release: { enabled: false },
    brand: {
      displayName: 'Acme Workspace',
      vendorName: 'Acme',
      primaryDomain: 'acme.dev',
      domainClass: 'customer-managed',
    },
    cluster: {
      id: 'acme-cloud-production',
      databaseProfileRef: 'acme_prod',
      tokenIssuer: {
        kind: 'sdkwork-iam',
        service: 'sdkwork-iam',
        appAccessTokenPath: '/app/v3/api/iam/app_access_tokens',
      },
    },
    environments: {
      development: {
        apiBaseUrl: 'https://api-dev.acme.dev',
        deployBaseUrl: 'https://api-dev.acme.dev',
        iamBaseUrl: 'https://api-dev.acme.dev',
        tenantId: '200001',
        organizationId: '0',
        publicHosts: ['acme.dev'],
      },
      test: {
        apiBaseUrl: 'https://api-test.acme.dev',
        deployBaseUrl: 'https://api-test.acme.dev',
        iamBaseUrl: 'https://api-test.acme.dev',
        tenantId: '200001',
        organizationId: '0',
        publicHosts: ['acme.dev'],
      },
      staging: {
        apiBaseUrl: 'https://api-staging.acme.dev',
        deployBaseUrl: 'https://api-staging.acme.dev',
        iamBaseUrl: 'https://api-staging.acme.dev',
        tenantId: '200001',
        organizationId: '0',
        publicHosts: ['acme.dev'],
      },
      demo: {
        apiBaseUrl: 'https://api-demo.acme.dev',
        deployBaseUrl: 'https://api-demo.acme.dev',
        iamBaseUrl: 'https://api-demo.acme.dev',
        tenantId: '200001',
        organizationId: '0',
        publicHosts: ['acme.dev'],
      },
      production: {
        apiBaseUrl: 'https://api.acme.dev',
        deployBaseUrl: 'https://api.acme.dev',
        iamBaseUrl: 'https://api.acme.dev',
        tenantId: '200001',
        organizationId: '0',
        publicHosts: ['acme.dev'],
      },
    },
  });
  writeFileSync(
    path.join(alpha, 'AGENTS.md'),
    '<!-- SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->\n',
    'utf8',
  );
  mkdirSync(path.join(alpha, '.github', 'workflows'), { recursive: true });
  writeFileSync(
    path.join(alpha, '.github', 'workflows', 'package.yml'),
    'name: Package\non: workflow_dispatch\njobs:\n  package:\n    with:\n      oem_domain: x\n',
    'utf8',
  );
  // Single-identity application module with one browser surface.
  const beta = path.join(root, 'sdkwork-beta');
  writeJson(path.join(beta, 'agent.app.config.json'), { app: { id: 'sdkwork-beta' } });
  writeJson(path.join(beta, 'etc', 'sdkwork.deployment.config.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.deployment.config',
    environments: {},
  });
  writeJson(
    path.join(beta, 'apps', 'sdkwork-beta-pc', 'etc', 'browser', 'runtime-env.standalone.development.json'),
    { environment: 'development', deploymentProfile: 'standalone' },
  );
  // Platform module (no app surfaces, no catalog).
  const gamma = path.join(root, 'sdkwork-gamma');
  writeJson(path.join(gamma, 'agent.app.config.json'), { app: { id: 'sdkwork-gamma' } });
  return root;
}

function runAudit(root, extraArgs = []) {
  // The test runner sets NODE_TEST_CONTEXT for its children; a spawned CLI that
  // inherits it behaves as a test child and exits with the runner's protocol
  // status instead of the tool's own code.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [TOOL, '--workspace', root, '--json', ...extraArgs], {
    encoding: 'utf8',
    env,
  });
  assert.ok(result.stdout, `audit printed no report: ${result.stderr}`);
  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout,
    report: JSON.parse(result.stdout),
  };
}

test('classifies modules and validates the OEM directory as one set', (t) => {
  const root = workspaceFixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const { status, stderr, report, stdout } = runAudit(root);
  assert.equal(status, 0, `stderr=${stderr}\nstdout=${String(stdout).slice(-400)}`);
  const byName = Object.fromEntries(report.modules.map((module) => [module.name, module]));
  assert.equal(byName['sdkwork-alpha'].kind, 'oem-hosting');
  assert.equal(byName['sdkwork-beta'].kind, 'application');
  assert.equal(byName['sdkwork-gamma'].kind, 'infrastructure');
  assert.equal(report.summary.errors, 0);
  assert.deepEqual(byName['sdkwork-alpha'].details.staged, ['acme']);
  // A staged default is reported but is not an error.
  assert.ok(byName['sdkwork-alpha'].findings.some((entry) => entry.level === 'warning'));
});

test('an uncatalogued binding directory and a broken binding are errors', (t) => {
  const root = workspaceFixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const alpha = path.join(root, 'sdkwork-alpha');
  writeJson(path.join(alpha, 'etc', 'oem', 'orphan', 'oem.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.oem.binding',
    key: 'orphan',
  });

  const { status, report } = runAudit(root, ['--strict']);
  assert.equal(status, 1);
  assert.ok(report.summary.errors >= 1);
  const messages = report.modules
    .flatMap((module) => module.findings)
    .map((entry) => entry.message)
    .join('\n');
  assert.match(messages, /not declared in etc\/oem\/oem\.catalog\.json/u);
});

test('an invalid brand family is reported instead of crashing the audit', (t) => {
  const root = workspaceFixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const alpha = path.join(root, 'sdkwork-alpha');
  // acme.dev is a customer-managed domain, so it cannot be added to the
  // registered brand family; the audit must report the invalid registry.
  writeJson(path.join(alpha, 'etc', 'brand-domains.json'), {
    schemaVersion: 1,
    kind: 'sdkwork.brand-domains',
    primary: 'acme.dev',
    bases: ['acme.dev'],
  });

  const { status, report } = runAudit(root, ['--strict']);
  assert.equal(status, 1);
  const messages = report.modules
    .flatMap((module) => module.findings)
    .map((entry) => entry.message)
    .join('\n');
  assert.match(messages, /is not a registered framework base domain/u);
});
