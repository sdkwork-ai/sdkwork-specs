import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const CHECKER = path.join(import.meta.dirname, 'check-certificate-standard.mjs');

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sdkwork-cert-'));
}

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function run(root, ...extra) {
  return spawnSync(process.execPath, [CHECKER, '--root', root, ...extra], { encoding: 'utf8' });
}

function cleanup(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    // A Windows junction can keep a temporary tree locked; the OS cleans it up.
  }
}

function linkFixedNames(domainDir, versionDir) {
  for (const name of ['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem']) {
    const link = path.join(domainDir, name);
    if (process.platform === 'win32') {
      fs.copyFileSync(path.join(versionDir, name), link);
    } else {
      fs.symlinkSync(`current/${name}`, link);
    }
  }
}

const CANONICAL_TOML = `[http.certificates."im.sdkwork.com"]
certFile = "/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem"
certKeyFile = "/etc/sdkwork/certs/im.sdkwork.com/privkey.pem"
chainFile = "/etc/sdkwork/certs/im.sdkwork.com/chain.pem"
`;

test('canonical certificate reference passes', () => {
  const root = makeRoot();
  write(root, 'deployments/webserver/server.common.toml', CANONICAL_TOML);
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0 error\(s\)/u);
});

test('--scope limits the scan while keeping root-relative diagnostics', () => {
  const root = makeRoot();
  write(root, 'deployments/webserver/server.common.toml', CANONICAL_TOML);
  write(root, 'tests/fixtures/leak.pem', '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n');
  const full = run(root);
  assert.equal(full.status, 1);
  assert.match(full.stderr, /material\.private-key/u);
  const scoped = run(root, '--scope', 'deployments/webserver');
  cleanup(root);
  assert.equal(scoped.status, 0, scoped.stderr);
  assert.match(scoped.stdout, /0 error\(s\)/u);
});

test('retired bootstrap root fails', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    CANONICAL_TOML.replace(
      '/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem',
      '/opt/certs/letsencrypt/live/im.sdkwork.com/fullchain.pem',
    ),
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cert\.ref-retired/u);
});

test('legacy letsencrypt segment warns and fails only under --strict', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    CANONICAL_TOML.replace(
      '/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem',
      '/etc/sdkwork/certs/letsencrypt/im.sdkwork.com/fullchain.pem',
    ),
  );
  const relaxed = run(root);
  assert.equal(relaxed.status, 0, relaxed.stderr);
  assert.match(relaxed.stderr, /cert\.ref-legacy/u);
  const strict = run(root, '--strict');
  cleanup(root);
  assert.equal(strict.status, 1);
  assert.match(strict.stderr, /cert\.ref-legacy/u);
});

test('a foreign certificate root fails', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    CANONICAL_TOML.replace(
      '/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem',
      '/etc/ssl/certs/im.sdkwork.com/fullchain.pem',
    ),
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cert\.ref-root/u);
});

test('legacy key.pem file name warns', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    CANONICAL_TOML.replace('privkey.pem', 'key.pem'),
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /cert\.file-legacy/u);
});

test('certificate name must equal its coverage key', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    CANONICAL_TOML.replace('[http.certificates."im.sdkwork.com"]', '[http.certificates.im]'),
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cert\.name-mismatch/u);
});

test('certs:// references are accepted', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    CANONICAL_TOML.replace(
      '"/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem"',
      '"certs://im.sdkwork.com/fullchain.pem"',
    ).replace(
      '"/etc/sdkwork/certs/im.sdkwork.com/privkey.pem"',
      '"certs://im.sdkwork.com/privkey.pem"',
    ).replace(
      '"/etc/sdkwork/certs/im.sdkwork.com/chain.pem"',
      '"certs://im.sdkwork.com/chain.pem"',
    ),
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 0, result.stderr);
});

test('acme shorthand must be a coverage key matching the certificate name', () => {
  const root = makeRoot();
  const toml = (value) => `[http.certificates."shop.customer.example"]
acme = "${value}"
`;
  write(root, 'deployments/webserver/server.common.toml', toml('shop.customer.example'));
  const ok = run(root);
  assert.equal(ok.status, 0, ok.stderr);

  write(root, 'deployments/webserver/server.common.toml', toml('other.customer.example'));
  const mismatch = run(root);
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /cert\.name-mismatch/u);

  write(root, 'deployments/webserver/server.common.toml', toml('*.customer.example'));
  const invalid = run(root);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /cert\.acme-key/u);

  write(
    root,
    'deployments/webserver/server.common.toml',
    '[http.certificates."shop.customer.example"]\ncertFile = "certs://letsencrypt/fullchain.pem"\n',
  );
  const retired = run(root);
  cleanup(root);
  assert.equal(retired.status, 1);
  assert.match(retired.stderr, /cert\.key-retired/u);
});

test('private CA trust references are accepted without a coverage-key match', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    '[http.certificates."im.sdkwork.com"]\nchainFile = "certs://_ca/clients.pem"\n',
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 0, result.stderr);
});

test('compose certificate mount must be the canonical root and read-only', () => {
  const root = makeRoot();
  write(
    root,
    'compose/docker-compose.bundle.yml',
    `services:
  webserver:
    volumes:
      - /etc/sdkwork/certs:/etc/sdkwork/certs
    environment:
      SDKWORK_CERTS_DIR: /srv/certs
`,
  );
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /compose\.mount-rw/u);
  assert.match(result.stderr, /compose\.certs-dir/u);
  cleanup(root);

  const okRoot = makeRoot();
  write(
    okRoot,
    'compose/docker-compose.bundle.yml',
    `services:
  webserver:
    volumes:
      - /etc/sdkwork/certs:/etc/sdkwork/certs:ro
    environment:
      SDKWORK_CERTS_DIR: /etc/sdkwork/certs
`,
  );
  const ok = run(okRoot);
  cleanup(okRoot);
  assert.equal(ok.status, 0, ok.stderr);
});

test('nested inventory mount is rejected', () => {
  const root = makeRoot();
  write(
    root,
    'compose/docker-compose.bundle.yml',
    `services:
  webserver:
    volumes:
      - /etc/sdkwork/certs/im.sdkwork.com:/etc/sdkwork/certs/im.sdkwork.com:ro
`,
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /compose\.mount-nested/u);
});

test('HPKP and legacy TLS protocols fail', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/nginx/site.conf',
    `server {
  listen 443 ssl;
  ssl_certificate /etc/sdkwork/certs/im.sdkwork.com/fullchain.pem;
  ssl_certificate_key /etc/sdkwork/certs/im.sdkwork.com/privkey.pem;
  ssl_protocols TLSv1 TLSv1.1 TLSv1.2;
  ssl_session_tickets on;
  add_header Public-Key-Pins 'pin-sha256="x"; max-age=100';
  ssl_ciphers 'RC4:HIGH:!aNULL';
}
`,
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /tls\.hpkp/u);
  assert.match(result.stderr, /tls\.protocol/u);
  assert.match(result.stderr, /tls\.cipher/u);
  assert.match(result.stderr, /tls\.session-tickets/u);
});

test('committed private keys fail everywhere', () => {
  const root = makeRoot();
  write(root, 'deployments/webserver/leak.pem', '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n');
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /material\.private-key/u);
  cleanup(root);

  const devRoot = makeRoot();
  write(devRoot, 'deployments/webserver/certs/dev.pem', '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n');
  const dev = run(devRoot);
  cleanup(devRoot);
  assert.equal(dev.status, 1);
  assert.match(dev.stderr, /material\.private-key/u);
});

test('references to the retired in-repository development certificates fail', () => {
  const root = makeRoot();
  write(
    root,
    'deployments/webserver/server.common.toml',
    CANONICAL_TOML.replace(
      '"/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem"',
      '"deployments/webserver/certs/dev-fullchain.pem"',
    ),
  );
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cert\.ref-dev-material/u);
});

test('missing root is a usage error', () => {
  const result = spawnSync(process.execPath, [CHECKER, '--root', path.join(os.tmpdir(), 'sdkwork-cert-missing-root')], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
});

test('an empty repository reports no carriers without failing', () => {
  const root = makeRoot();
  const result = run(root);
  cleanup(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /no certificate carriers/u);
});

test('inventory validates meta, current, and key mode', () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const generation = '20261213T143000Z-3f9a1c2b';
  const domainDir = path.join(certsRoot, 'app.sdkwork.com');
  const versionDir = path.join(domainDir, 'versions', generation);
  fs.mkdirSync(versionDir, { recursive: true });
  for (const name of ['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem']) {
    fs.writeFileSync(path.join(versionDir, name), 'placeholder\n');
  }
  fs.chmodSync(path.join(versionDir, 'privkey.pem'), 0o640);
  fs.writeFileSync(
    path.join(domainDir, 'meta.json'),
    JSON.stringify({
      schemaVersion: 1,
      coverageKey: 'app.sdkwork.com',
      sans: ['app.sdkwork.com', '*.app.sdkwork.com'],
      wildcards: ['*.app.sdkwork.com'],
      generation,
      fingerprintSha256: 'a'.repeat(64),
      source: 'acme',
      ca: 'letsencrypt',
      keyAlgorithm: 'ecdsa-p256',
      notBefore: '2026-12-13T00:00:00Z',
      notAfter: '2027-03-13T00:00:00Z',
      issuedAt: '2026-12-13T00:00:00Z',
      renewAfter: '2027-02-11T00:00:00Z',
      owner: 'platform-edge',
    }),
  );
  if (process.platform === 'win32') {
    fs.symlinkSync(versionDir, path.join(domainDir, 'current'), 'junction');
  } else {
    fs.symlinkSync(path.join('versions', generation), path.join(domainDir, 'current'));
  }
  linkFixedNames(domainDir, versionDir);

  const ok = run(root, '--certs-root', certsRoot);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /1 inventory director/u);
  const wildcardOk = run(root, '--certs-root', certsRoot, '--require-wildcard');
  assert.equal(wildcardOk.status, 0, wildcardOk.stderr);

  fs.writeFileSync(
    path.join(domainDir, 'meta.json'),
    JSON.stringify({
      schemaVersion: 1,
      coverageKey: 'other.sdkwork.com',
      sans: ['other.sdkwork.com'],
      wildcards: ['*.wrong.sdkwork.com'],
      generation,
      fingerprintSha256: 'a'.repeat(64),
      source: 'acme',
      ca: 'letsencrypt',
      keyAlgorithm: 'ecdsa-p256',
      notBefore: '2026-12-13T00:00:00Z',
      notAfter: '2027-03-13T00:00:00Z',
      issuedAt: '2026-12-13T00:00:00Z',
      renewAfter: '2027-02-11T00:00:00Z',
      owner: 'platform-edge',
    }),
  );
  const broken = run(root, '--certs-root', certsRoot);
  cleanup(root);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /inventory\.meta-key/u);
  assert.match(broken.stderr, /inventory\.wildcard-key/u);
});

test('inventory requires the fixed symlinks through current', () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const generation = '20261213T143000Z-3f9a1c2b';
  const domainDir = path.join(certsRoot, 'shop.customer.example');
  const versionDir = path.join(domainDir, 'versions', generation);
  fs.mkdirSync(versionDir, { recursive: true });
  for (const name of ['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem']) {
    fs.writeFileSync(path.join(versionDir, name), 'placeholder\n');
  }
  fs.writeFileSync(
    path.join(domainDir, 'meta.json'),
    JSON.stringify({
      schemaVersion: 1,
      coverageKey: 'shop.customer.example',
      sans: ['shop.customer.example'],
      wildcards: [],
      generation,
      fingerprintSha256: 'b'.repeat(64),
      source: 'operator',
      ca: 'customer-ca',
      keyAlgorithm: 'rsa-2048',
      notBefore: '2026-12-13T00:00:00Z',
      notAfter: '2027-12-13T00:00:00Z',
      issuedAt: '2026-12-13T00:00:00Z',
      renewAfter: '2027-11-13T00:00:00Z',
      owner: 'customer-ops',
    }),
  );
  if (process.platform === 'win32') {
    fs.symlinkSync(versionDir, path.join(domainDir, 'current'), 'junction');
  } else {
    fs.symlinkSync(path.join('versions', generation), path.join(domainDir, 'current'));
  }

  const result = run(root, '--certs-root', certsRoot);
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /inventory\.link-missing/u);
  assert.match(result.stderr, /shop\.customer\.example/u);
});

test('--require-wildcard rejects an exact-only inventory', () => {
  const root = makeRoot();
  const certsRoot = path.join(root, 'certs');
  const generation = '20261213T143000Z-3f9a1c2b';
  const domainDir = path.join(certsRoot, 'api.example.com');
  const versionDir = path.join(domainDir, 'versions', generation);
  fs.mkdirSync(versionDir, { recursive: true });
  for (const name of ['cert.pem', 'chain.pem', 'fullchain.pem', 'privkey.pem']) {
    fs.writeFileSync(path.join(versionDir, name), 'placeholder\n');
  }
  fs.writeFileSync(
    path.join(domainDir, 'meta.json'),
    JSON.stringify({
      schemaVersion: 1,
      coverageKey: 'api.example.com',
      sans: ['api.example.com'],
      wildcards: [],
      generation,
      fingerprintSha256: 'c'.repeat(64),
      source: 'operator',
      ca: 'imported',
      keyAlgorithm: 'rsa-2048',
      notBefore: '2026-12-13T00:00:00Z',
      notAfter: '2027-12-13T00:00:00Z',
      issuedAt: '2026-12-13T00:00:00Z',
      renewAfter: '2027-11-13T00:00:00Z',
      owner: 'platform-edge',
    }),
  );
  if (process.platform === 'win32') {
    fs.symlinkSync(versionDir, path.join(domainDir, 'current'), 'junction');
  } else {
    fs.symlinkSync(path.join('versions', generation), path.join(domainDir, 'current'));
  }
  linkFixedNames(domainDir, versionDir);

  const result = run(root, '--certs-root', certsRoot, '--require-wildcard');
  cleanup(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /inventory\.wildcard-required/u);
});
