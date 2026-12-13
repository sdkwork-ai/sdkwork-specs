import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RETIRED_LETSENCRYPT_CERT_ROOT,
  SDKWORK_CERT_ROOT,
  certPaths,
  certificateBlock,
  isCanonicalCertPath,
  isCoverageKey,
  isLegacyCertPath,
  isRetiredCertPath,
} from './cert-paths.mjs';

test('certPaths uses the canonical inventory root', () => {
  assert.deepEqual(certPaths('im.sdkwork.com'), {
    certFile: '/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem',
    certKeyFile: '/etc/sdkwork/certs/im.sdkwork.com/privkey.pem',
    chainFile: '/etc/sdkwork/certs/im.sdkwork.com/chain.pem',
  });
});

test('certificateBlock returns the canonical files without OCSP assumptions', () => {
  const block = certificateBlock('sdkwork.com');
  assert.equal(block.certFile, '/etc/sdkwork/certs/sdkwork.com/fullchain.pem');
  assert.equal(block.ocspStapling, undefined);
});

test('isRetiredCertPath rejects the bootstrap live root', () => {
  assert.equal(isRetiredCertPath(`${RETIRED_LETSENCRYPT_CERT_ROOT}/im.sdkwork.com/fullchain.pem`), true);
  assert.equal(isRetiredCertPath('/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem'), false);
});

test('isLegacyCertPath detects the legacy letsencrypt segment', () => {
  assert.equal(isLegacyCertPath('/etc/sdkwork/certs/letsencrypt/im.sdkwork.com/fullchain.pem'), true);
  assert.equal(isLegacyCertPath('/etc/sdkwork/certs/im.sdkwork.com/fullchain.pem'), false);
});

test('isCanonicalCertPath accepts exactly coverage-key directories', () => {
  assert.equal(isCanonicalCertPath(`${SDKWORK_CERT_ROOT}/app.sdkwork.com/fullchain.pem`), true);
  assert.equal(isCanonicalCertPath(`${SDKWORK_CERT_ROOT}/_ca/internal/chain.pem`), false);
  assert.equal(isCanonicalCertPath(`${SDKWORK_CERT_ROOT}/_ca/chain.pem`), true);
  assert.equal(isCanonicalCertPath(`${SDKWORK_CERT_ROOT}/_ca/clients.pem`), true);
  assert.equal(isCanonicalCertPath(`${SDKWORK_CERT_ROOT}/_ca/crl.pem`), true);
  assert.equal(isCanonicalCertPath(`${SDKWORK_CERT_ROOT}/app.sdkwork.com/versions/20261213T143000Z-3f9a1c2b/fullchain.pem`), false);
  assert.equal(isCanonicalCertPath(`${SDKWORK_CERT_ROOT}/app.sdkwork.com/key.pem`), false);
  assert.equal(isCanonicalCertPath('/etc/ssl/certs/app.sdkwork.com/fullchain.pem'), false);
});

test('isCoverageKey rejects wildcard, uppercase, underscore, and ports', () => {
  assert.equal(isCoverageKey('app.sdkwork.com'), true);
  assert.equal(isCoverageKey('*.sdkwork.com'), false);
  assert.equal(isCoverageKey('App.sdkwork.com'), false);
  assert.equal(isCoverageKey('_ca'), false);
  assert.equal(isCoverageKey('app.sdkwork.com:443'), false);
  assert.equal(isCoverageKey('letsencrypt'), false);
});
