# Certificate Generation And Verification

Authority: `CERTIFICATE_SPEC.md` sections 2, 3, 5, 6, and 11.

These tools issue, import, publish, renew, and verify certificates in the canonical
inventory:

```text
/etc/sdkwork/certs/<coverage-key>/
  cert.pem  chain.pem  fullchain.pem  privkey.pem  current  meta.json  versions/
```

The certificate is published as a new immutable generation and `current` is
switched with one rename. An existing generation is never overwritten.

## Requirements

- Node.js 18+.
- `openssl` on `PATH` for self-signed, private-CA, and certificate inspection.
- `lego` on `PATH` only for `--ca acme` (https://go-acme.github.io/lego/).

## Generate

Wildcard (production, `dns-01`):

```sh
# Persistent lego storage is mandatory for renewal reuse (CERTIFICATE_SPEC.md §5.3):
bin/cert-generate.sh \
  --domain '*.sdkwork.com' \
  --ca acme \
  --email ops@example.com \
  --dns-provider cloudflare \
  --lego-path /etc/sdkwork/certs/_acme/accounts/letsencrypt
```

TencentCloud DNSPod zones use `--dns-provider tencentcloud` with
`TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY` from
`/etc/sdkwork/certs/_acme/dns/tencentcloud.secret` (`0600`, dotenv).
Add `--dns-propagation-disable-rns` when a stub resolver has cached a
stale `_acme-challenge` TXT answer. Staging runs must use a scratch
`--certs-root` and a separate `--lego-path`.

`--force` requests a fresh ACME certificate through lego v5
`--renew-force` even when lego's own renewal window has not opened. The
host renewal worker forwards its `--force` to this option. Publication
fails without creating a generation if lego returns the active
certificate or reuses the active private key.

lego v5 is invoked with `--no-random-sleep`: the systemd timer already
provides the required randomized schedule, while lego's additional sleep
can exceed the oneshot service timeout.

`--dns-provider manual` prints a DNS TXT challenge and waits for confirmation.
For an exact host, `--ca acme` uses `http-01` with `--webroot`
(default `/var/lib/sdkwork/acme`):

```sh
bin/cert-generate.sh --domain api.sdkwork.com --ca acme --email ops@example.com
```

Local development (never production):

```sh
bin/cert-generate.sh \
  --domain '*.example.com' \
  --ca self-signed \
  --certs-root "$HOME/.sdkwork/certs"
```

Private CA:

```sh
bin/cert-generate.sh \
  --domain '*.internal.example' \
  --ca private-ca \
  --ca-cert /etc/sdkwork/certs/_ca/chain.pem \
  --ca-key /etc/sdkwork/certs/_ca/ca.key
```

Import an existing certificate (certbot, purchased certificate, or another
ACME client):

```sh
bin/cert-generate.sh --domain '*.sdkwork.com' --import-dir /root/imported-cert
```

The import directory must contain `privkey.pem` plus either `fullchain.pem` or
`cert.pem` and optional `chain.pem`.

## Renew (host worker)

`bin/cert-renew.sh` is the daily renewal check (`CERTIFICATE_SPEC.md` §6.2/§6.8):
coverage-key lock, `renewAfter` due gate, failure backoff
(30m → 1h → 2h → 4h → 6h), SNI probe with rollback, and generation
retention pruning. It runs on the host as root, never in a container:

```sh
bin/cert-renew.sh --coverage-key sdkwork.com --email ops@example.com \
  --dns-provider cloudflare
bin/cert-renew.sh --coverage-key sdkwork.com --email ops@example.com --dry-run
```

Install `tools/certificates/systemd/sdkwork-certificate-renew.{service,timer}`
on the host and override the `Environment=` values per coverage key
(drop-in), then `systemctl enable --now sdkwork-certificate-renew.timer`.

Multi-coverage-key hosts (one edge serving several base domains, for
example `birdcoder.com` plus `sdkwork.com`) use the templated units
`sdkwork-certificate-renew@.{service,timer}` instead: one timer instance
per coverage key (`systemctl enable --now
sdkwork-certificate-renew@sdkwork.com.timer`), with per-key values in
`/etc/sdkwork/certificate-renew/<coverage-key>.env` (`0600 root:root`:
`SDKWORK_CERT_EMAIL`, `SDKWORK_CERT_DOMAIN`, `SDKWORK_CERT_DNS_PROVIDER`,
optional `SDKWORK_CERT_NO_APEX=1` and `SDKWORK_CERT_DNS_RESOLVERS` — the
latter for zones whose stub resolver cannot find the SOA, see
`CERTIFICATE_SPEC.md` §5.2). DNS credentials stay only in
`_acme/dns/<provider>.secret`. Never enable the plain timer and a template
instance for the same coverage key (`CERTIFICATE_SPEC.md` §6.8).

## Verify

```sh
bin/cert-verify.sh --certs-root /etc/sdkwork/certs
bin/cert-verify.sh --certs-root /etc/sdkwork/certs --require-wildcard
node tools/check-certificate-standard.mjs --root <module-root> \
  --certs-root /etc/sdkwork/certs --require-wildcard
```

`--require-wildcard` fails unless every coverage key's `meta.json` declares the
wildcard SAN `*.<coverage-key>`. Use it for platform base-domain inventories.

## Reload And Safety

- `--reload` invokes `sdkwork-webserver tls reload --coverage-key <key>` when
  the binary is on `PATH`; on host-nginx edges it falls back to
  `nginx -t && nginx -s reload` (CERTIFICATE_SPEC.md §6.5).
- ACME runs on the host, never inside a container.
- `--dry-run` prints the ACME command or the publication plan without writing
  the inventory.
- A wildcard ACME request requires `--dns-provider`; `http-01` cannot issue a
  wildcard.
- `--staging` uses the Let's Encrypt staging directory; it must use a
  scratch `--certs-root` and a separate `--lego-path` so a staging
  certificate can never be published to or mistaken for production.

## Align Module Documentation

Apply the canonical certificate paths and the progressive-loading links to
every module in a workspace:

```sh
node tools/certificates/align-module-docs.mjs --workspace ../sdkwork-space
node tools/certificates/align-module-docs.mjs --workspace ../sdkwork-space --apply
```

It rewrites `deployments/`, `docs/`, and `bin/` legacy cert paths, adds the
`deployments/webserver/README.md` Certificates section, adds one routing bullet
to `AGENTS.md`, and adds `CERTIFICATE_SPEC.md` to
`specs/component.spec.json` `canonicalSpecs` when that array exists.
