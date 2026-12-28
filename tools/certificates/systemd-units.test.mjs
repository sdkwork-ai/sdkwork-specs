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

test('renewal probe defaults to a covered host, never the wildcard apex', () => {
  // CERTIFICATE_SPEC §6.5: a wildcard-only certificate does not cover the
  // apex, so probing SNI <coverage-key> observes the default-server
  // certificate and false-mismatches. The worker must derive
  // api.<key> for a wildcard and honour SDKWORK_CERT_PROBE_HOST.
  const renew = fs.readFileSync(path.join(import.meta.dirname, 'renew.sh'), 'utf8');
  assert.match(renew, /PROBE_HOST="\$\{SDKWORK_CERT_PROBE_HOST:-\}"/u);
  assert.match(renew, /PROBE_HOST="api\.\$COVERAGE_KEY"/u);
  assert.doesNotMatch(renew, /PROBE_HOST="\$COVERAGE_KEY"/u);
  const service = read('sdkwork-certificate-renew@.service');
  assert.match(service, /SDKWORK_CERT_PROBE_HOST=/u);
});

test('forced renewal reaches the ACME generator instead of only bypassing local gates', () => {
  const renew = fs.readFileSync(path.join(import.meta.dirname, 'renew.sh'), 'utf8');
  assert.match(renew, /\[ "\$FORCE" -eq 1 \] && gen_flags="\$gen_flags --force"/u);
  assert.match(renew, /--lego-path "\$LEGO_PATH" --reload \$gen_flags/u);
});

test('plain renewal units stay available for single-key hosts', () => {
  const service = read('sdkwork-certificate-renew.service');
  assert.match(service, /cert-renew\.sh --coverage-key \$\{SDKWORK_CERT_COVERAGE_KEY\}/u);
  const timer = read('sdkwork-certificate-renew.timer');
  assert.match(timer, /^Unit=sdkwork-certificate-renew\.service$/mu);
});
