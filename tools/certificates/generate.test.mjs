import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const GENERATE = path.join(import.meta.dirname, 'generate.mjs');
const VERIFY = path.join(import.meta.dirname, 'verify.mjs');
const CHECKER = path.join(import.meta.dirname, '..', 'check-certificate-standard.mjs');
const hasOpenSSL = spawnSync('openssl', ['version'], { stdio: 'ignore' }).status === 0;

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-certgen-'));
}

function run(tool, args) {
  return spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' });
}

function cleanup(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    // Windows junctions can keep a temporary tree locked; the OS cleans it up.
  }
}

test('self-signed wildcard publishes the canonical inventory', { skip: !hasOpenSSL }, () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const result = run(GENERATE, [
    '--domain', '*.example.com',
    '--ca', 'self-signed',
    '--certs-root', certsRoot,
    '--days', '2',
    '--owner', 'tester',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /wildcard\s+:\s+\*\.example\.com/u);

  const meta = JSON.parse(fs.readFileSync(path.join(certsRoot, 'example.com', 'meta.json'), 'utf8'));
  assert.equal(meta.coverageKey, 'example.com');
  assert.deepEqual(meta.wildcards, ['*.example.com']);
  assert.ok(meta.sans.includes('*.example.com'));
  assert.ok(meta.sans.includes('example.com'));
  assert.equal(meta.source, 'operator');
  assert.equal(meta.ca, 'local-dev');
  for (const name of ['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem', 'current', 'meta.json']) {
    assert.ok(fs.existsSync(path.join(certsRoot, 'example.com', name)), `missing ${name}`);
  }

  const verified = run(VERIFY, ['--certs-root', certsRoot, '--require-wildcard']);
  assert.equal(verified.status, 0, verified.stderr);
  assert.match(verified.stdout, /1\/1 coverage key\(s\) valid/u);

  const checked = run(CHECKER, [
    '--root', root,
    '--certs-root', certsRoot,
    '--require-wildcard',
  ]);
  assert.equal(checked.status, 0, checked.stderr);
  cleanup(root);
});

test('exact-host inventory fails --require-wildcard', { skip: !hasOpenSSL }, () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const generated = run(GENERATE, [
    '--domain', 'api.example.com',
    '--ca', 'self-signed',
    '--certs-root', certsRoot,
    '--days', '2',
  ]);
  assert.equal(generated.status, 0, generated.stderr);
  assert.ok(fs.existsSync(path.join(certsRoot, 'api.example.com', 'meta.json')));
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(certsRoot, 'api.example.com', 'meta.json'), 'utf8')).wildcards.length,
    0,
  );

  const verified = run(VERIFY, ['--certs-root', certsRoot, '--require-wildcard']);
  assert.equal(verified.status, 1);
  assert.match(verified.stderr, /require-wildcard/u);

  const checked = run(CHECKER, [
    '--root', root,
    '--certs-root', certsRoot,
    '--require-wildcard',
  ]);
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /inventory\.wildcard-required/u);
  cleanup(root);
});

test('--dry-run writes nothing to the inventory root', { skip: !hasOpenSSL }, () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const result = run(GENERATE, [
    '--domain', '*.example.com',
    '--ca', 'self-signed',
    '--certs-root', certsRoot,
    '--dry-run',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /would issue example\.com/u);
  assert.equal(fs.existsSync(path.join(certsRoot, 'example.com')), false);
  assert.equal(fs.existsSync(path.join(certsRoot, '_ca')), false);
  cleanup(root);
});

test('imports a fullchain and private key', { skip: !hasOpenSSL }, () => {
  const root = makeRoot();
  const sourceRoot = path.join(root, 'source');
  const generated = run(GENERATE, [
    '--domain', '*.example.com',
    '--ca', 'self-signed',
    '--certs-root', sourceRoot,
    '--days', '2',
  ]);
  assert.equal(generated.status, 0, generated.stderr);

  const importDir = path.join(root, 'import');
  fs.mkdirSync(importDir, { recursive: true });
  fs.copyFileSync(
    path.join(sourceRoot, 'example.com', 'fullchain.pem'),
    path.join(importDir, 'fullchain.pem'),
  );
  fs.copyFileSync(
    path.join(sourceRoot, 'example.com', 'privkey.pem'),
    path.join(importDir, 'privkey.pem'),
  );

  const targetRoot = path.join(root, 'target');
  const imported = run(GENERATE, [
    '--domain', '*.example.com',
    '--import-dir', importDir,
    '--certs-root', targetRoot,
  ]);
  assert.equal(imported.status, 0, imported.stderr);
  const meta = JSON.parse(fs.readFileSync(path.join(targetRoot, 'example.com', 'meta.json'), 'utf8'));
  assert.equal(meta.source, 'operator');
  assert.equal(meta.ca, 'imported');
  assert.deepEqual(meta.wildcards, ['*.example.com']);

  const verified = run(VERIFY, ['--certs-root', targetRoot, '--require-wildcard']);
  assert.equal(verified.status, 0, verified.stderr);
  cleanup(root);
});

test('readLegoOutput splits a bundled lego .crt into leaf and chain', { skip: !hasOpenSSL }, async () => {
  const { readLegoOutput, parseCertificate } = await import('./lib.mjs');
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const generated = run(GENERATE, [
    '--domain', '*.example.com',
    '--ca', 'self-signed',
    '--certs-root', certsRoot,
    '--days', '2',
  ]);
  assert.equal(generated.status, 0, generated.stderr);

  // lego (v5) writes certificates/<cert-name>.crt bundling leaf + issuer
  // chain, a separate .issuer.crt, and the .key — flat files, not a
  // subdirectory, and the .crt is NOT the leaf alone.
  const legoDir = path.join(root, 'lego');
  const certDir = path.join(legoDir, 'certificates');
  fs.mkdirSync(certDir, { recursive: true });
  const inventory = path.join(certsRoot, 'example.com');
  fs.copyFileSync(path.join(inventory, 'fullchain.pem'), path.join(certDir, '_.example.com.crt'));
  fs.copyFileSync(path.join(inventory, 'chain.pem'), path.join(certDir, '_.example.com.issuer.crt'));
  fs.copyFileSync(path.join(inventory, 'privkey.pem'), path.join(certDir, '_.example.com.key'));

  const output = readLegoOutput(legoDir);
  assert.equal(output.certPem.split('BEGIN CERTIFICATE').length - 1, 1);
  assert.equal(output.chainPem.split('BEGIN CERTIFICATE').length - 1, 1);
  assert.deepEqual(parseCertificate(output.certPem).wildcards, ['*.example.com']);
  cleanup(root);
});

test('ACME dry-run with --lego-path prints the persistent lego run command', () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const legoPath = path.join(root, 'lego-store');
  const result = run(GENERATE, [
    '--domain', '*.example.com',
    '--ca', 'acme',
    '--email', 'ops@example.com',
    '--dns-provider', 'tencentcloud',
    '--lego-path', legoPath,
    '--certs-root', certsRoot,
    '--dry-run',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--path /u);
  assert.ok(result.stdout.includes(legoPath), result.stdout);
  assert.match(result.stdout, /--dns tencentcloud/u);
  cleanup(root);
});

test('ACME dry-run prints the wildcard dns-01 command without lego', () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const result = run(GENERATE, [
    '--domain', '*.example.com',
    '--ca', 'acme',
    '--email', 'ops@example.com',
    '--certs-root', certsRoot,
    '--dry-run',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /lego/u);
  assert.match(result.stdout, /--dns manual/u);
  assert.equal(fs.existsSync(path.join(certsRoot, 'example.com')), false);
  cleanup(root);
});
