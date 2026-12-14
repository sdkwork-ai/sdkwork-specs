import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const SYSTEMD = path.join(import.meta.dirname, 'systemd');

function read(name) {
  return fs.readFileSync(path.join(SYSTEMD, name), 'utf8');
}

test('templated renewal service renews one coverage key per instance', () => {
  const service = read('sdkwork-certificate-renew@.service');
  assert.match(service, /EnvironmentFile=-\/etc\/sdkwork\/certificate-renew\/%i\.env/u);
  assert.match(
    service,
    /ExecStart=\/usr\/local\/lib\/sdkwork\/certificate-tools\/bin\/cert-renew\.sh --coverage-key %i$/mu,
  );
  // DNS credentials never enter the per-key env file (CERTIFICATE_SPEC §2.5/§6.8).
  assert.match(service, /_acme\/dns\/<provider>\.secret[\s\S]*?MUST NOT/u);
  assert.doesNotMatch(service, /TENCENTCLOUD_SECRET/u);
});

test('templated renewal timer triggers the matching service instance daily', () => {
  const timer = read('sdkwork-certificate-renew@.timer');
  assert.match(timer, /^OnCalendar=daily$/mu);
  assert.match(timer, /^RandomizedDelaySec=2h$/mu);
  assert.match(timer, /^Persistent=true$/mu);
  assert.match(timer, /^Unit=sdkwork-certificate-renew@%i\.service$/mu);
});

test('plain renewal units stay available for single-key hosts', () => {
  const service = read('sdkwork-certificate-renew.service');
  assert.match(service, /cert-renew\.sh --coverage-key \$\{SDKWORK_CERT_COVERAGE_KEY\}/u);
  const timer = read('sdkwork-certificate-renew.timer');
  assert.match(timer, /^Unit=sdkwork-certificate-renew\.service$/mu);
});
