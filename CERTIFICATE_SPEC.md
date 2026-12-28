# Certificate And TLS Lifecycle Standard

- Version: 1.6
- Scope: TLS certificate inventory layout, coverage-key (domain) directory naming for any public or customer domain, ACME issuance (including TencentCloud DNSPod `dns-01`), renewal worker and atomic publication, multi-coverage-key host renewal (one templated timer instance per coverage key), TLS serving policy, container and nginx assembly, expiry monitoring, migration from the retired `letsencrypt/` layout
- Related: `RUNTIME_DIRECTORY_SPEC.md`, `NGINX_SPEC.md`, `SDKWORK_WEBSERVER_SPEC.md`, `SDKWORK_DEPLOY_SPEC.md`, `DEPLOYMENT_SPEC.md`, `DOCKER_SPEC.md`, `PACKAGING_SPEC.md`, `SECURITY_SPEC.md`, `OPERATIONS_SPEC.md`, `OBSERVABILITY_SPEC.md`, `APP_RUNTIME_TOPOLOGY_NAMING.md`, `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`, `MIGRATION_SPEC.md`, `TEST_SPEC.md`

This standard is the single authority for where SDKWork stores TLS
certificates, how a certificate directory is named, how a certificate is
issued, renewed, published, reloaded, validated, and monitored. Other
standards reference this file and `MUST NOT` restate a competing path,
file-name, or lifecycle contract.

A certificate is treated as **runtime state owned by the host**, not as build
output, image content, or repository content. The only place certificate
material is authoritative is the host inventory described in section 2.

## 1. Terms

| Term | Meaning |
| --- | --- |
| Inventory root | Host directory `/etc/sdkwork/certs`, overridable with `SDKWORK_CERTS_DIR` for containers and tests. |
| Coverage key | The DNS name that names one certificate directory and identifies what the certificate covers. |
| Generation | One immutable issuance result stored under `<coverage-key>/versions/<generation>/`. |
| Publish | The atomic switch of `<coverage-key>/current` to a new generation. |
| Issuance worker | The host-side process that obtains, renews, validates, publishes, and reloads certificates. |
| Edge | The process terminating TLS for a public host (`sdkwork-webserver` or an equivalent front end). |
| COVERED | A host is covered by a certificate when its SAN set contains the exact host or a wildcard that matches it. |
| Legacy layout | The retired `/etc/sdkwork/certs/letsencrypt/<name>/` directory shape kept readable during migration. |

## 2. Inventory Layout

### 2.1 Root

The inventory root `MUST` be `/etc/sdkwork/certs`. `SDKWORK_CERTS_DIR`
`MAY` override it for containers and tests only; a public host `MUST` resolve
the root to `/etc/sdkwork/certs` so that configuration files are portable
between host and container.

Rules:

- One coverage key is one directory directly under the inventory root.
- No other level of nesting is allowed below the root except the reserved
  directories of section 2.5.
- Certificate material `MUST NOT` live in a repository, an image, a release
  bundle, or a container layer (`PACKAGING_SPEC.md`, `DOCKER_SPEC.md`).
- The inventory `MUST NOT` be a symlink to another directory; the domain
  directory `MUST NOT` be a symlink to another domain directory.

### 2.2 Per-Domain Layout

```text
/etc/sdkwork/certs/                          0750 root:sdkwork
├── sdkwork.com/                             0750 root:sdkwork
│   ├── cert.pem        -> current/cert.pem
│   ├── chain.pem       -> current/chain.pem
│   ├── fullchain.pem   -> current/fullchain.pem
│   ├── privkey.pem     -> current/privkey.pem
│   ├── current         -> versions/20261213T143000Z-3f9a1c2b
│   ├── meta.json
│   ├── .lock
│   └── versions/
│       ├── 20261213T143000Z-3f9a1c2b/
│       │   ├── cert.pem
│       │   ├── chain.pem
│       │   ├── fullchain.pem
│       │   └── privkey.pem
│       └── 20260914T030000Z-8b21ee07/
├── im.sdkwork.com/
├── app.sdkwork.com/                         COVERED: *.app.sdkwork.com
├── _acme/                                   ACME account keys and DNS credentials
└── _ca/                                     private CA and mTLS trust material
```

The four fixed file names in a coverage-key directory `MUST` be relative
symlinks into the active generation, and `current` `MUST` be the only pointer
that selects the generation. Because every fixed name resolves through
`current`, **one rename of `current` publishes all four files atomically**;
a reader never observes a new leaf certificate beside an old private key.

A generation directory `MUST` contain exactly these files:

| File | Content | Required |
| --- | --- | --- |
| `cert.pem` | Leaf certificate, PEM | yes |
| `chain.pem` | Issuer chain, PEM, without the leaf | yes |
| `fullchain.pem` | Leaf followed by the issuer chain, PEM | yes |
| `privkey.pem` | Private key matching the leaf, PKCS#8 PEM | yes |

Rules:

- `fullchain.pem` `MUST` be byte-identical to `cert.pem` concatenated with
  `chain.pem`; the publication check verifies this.
- A generation directory is immutable after publication. Re-issuance always
  creates a new generation; it `MUST NOT` modify an existing one.
- `meta.json` `MUST` follow `schemas/sdkwork.certificate.meta.schema.v1.json`
  and `MUST` describe the active generation.
- `.lock` is the worker mutex for the coverage key; it is never served.
- File names `key.pem` and `server.pem` are not canonical. `key.pem` is
  accepted only as a legacy name and produces a deprecation warning
  (section 10).

### 2.3 Permissions And Ownership

| Path | Mode | Owner | Rationale |
| --- | --- | --- | --- |
| inventory root, coverage-key directory, `versions/`, `versions/<generation>/` | `0750` | `root:sdkwork` | Only the worker writes; the edge group reads |
| `privkey.pem` in every location | `0640` | `root:sdkwork` | Never world-readable; the edge reads through its group |
| `cert.pem`, `chain.pem`, `fullchain.pem`, `meta.json` | `0644` | `root:sdkwork` | Public material |
| `.lock` | `0600` | `root:root` | Worker-only |
| `_acme/` | `0700` | `root:root` | Account keys and DNS credentials; worker-only |
| `_ca/` | `0750` | `root:sdkwork` | Private CA trust material the edge group must read |
| `_ca/crl.pem`, `_ca/clients.pem` | `0644` | `root:sdkwork` | Public trust and revocation material |
| `_ca/ca.key` | `0600` | `root:root` | Private CA signing key; never referenced by an edge |

Rules:

- The issuance worker `MUST` run as `root` (systemd unit, host timer, or a
  root-owned init step). The edge `MUST` run as a non-root user and `MUST`
  open the inventory read-only.
- A container edge `MUST` mount the inventory read-only and `MUST` be granted
  the inventory group through `group_add`, never through `chmod 0644`.
- Symbolic links `MUST NOT` be used to widen access: the resolved target of
  `privkey.pem` `MUST` keep `0640 root:sdkwork`.
- Private keys `MUST NOT` be world-readable at any point, including inside a
  temporary staging directory used during publication.

### 2.4 Generation Identity

A generation identifier `MUST` be `<UTC-basic-timestamp>Z-<8 lowercase hex>`,
for example `20261213T143000Z-3f9a1c2b`, where the timestamp is the
publication time and the hex suffix is the first eight characters of the
SHA-256 fingerprint of the leaf certificate. Identifiers sort chronologically
and are unique per coverage key.

### 2.5 Reserved Directories

Directory names beginning with `_` are reserved and `MUST NOT` be used as
coverage keys (a DNS label cannot begin with `_`, so the spaces cannot
collide):

| Directory | Purpose | Contents |
| --- | --- | --- |
| `_acme/` | ACME account and challenge credentials | `accounts/<ca>/` is the persistent lego storage root for that CA (lego layout: `accounts/<server>/<email>.json` + `<email>.key` (`0600`), `certificates/<cert-name>.{crt,key,issuer.crt,json}`), `dns/<provider>.secret` (`0600`, dotenv form sourced by the renewal worker), `renew-state/<coverage-key>.json` worker backoff state, staging state |
| `_ca/` | Private CA and mTLS trust material, group-readable by the edge | `chain.pem`, `crl.pem`, `clients.pem`; optional `ca.key` (`0600 root:root`) for signing; a development self-signed CA may use `dev-ca.pem`/`dev-ca.key` and `MUST NOT` be used in production |
| `_legacy/` | Optional read-only archive during migration | Never referenced by a live configuration |

## 3. Coverage Key And Directory Naming

### 3.1 Grammar

A coverage key `MUST` be a lowercase ASCII DNS name:

```text
label          = alnum / ( alnum *61 alnum )
coverage-key   = label *( "." label )
```

- Total length ≤ 253 bytes; each label ≤ 63 bytes; no empty label.
- Internationalized names `MUST` be stored as A-labels (`xn--…`).
- The key `MUST NOT` contain a scheme, port, path, trailing dot, whitespace,
  uppercase letter, or wildcard `*`.
- The key `MUST NOT` be `letsencrypt` or another retired layout segment.

### 3.2 Derivation

One certificate is one coverage key:

| Certificate shape | Coverage key |
| --- | --- |
| Single-host certificate for `im.sdkwork.com` | `im.sdkwork.com` |
| SAN certificate whose primary host is `sdkwork.com` | `sdkwork.com` |
| Wildcard `*.sdkwork.com` | `sdkwork.com` |
| Wildcard `*.app.sdkwork.com` | `app.sdkwork.com` |
| SAN certificate bound to a multi-base-domain site whose primary host is `router.sdkwork.com` | `router.sdkwork.com` |
| Customer-owned domain `shop.customer.example` | `shop.customer.example` |
| Wildcard for a customer suffix `*.shop.customer.example` | `shop.customer.example` |

Rules:

- The coverage key `MUST` either be COVERED by the certificate's SAN set or be
  the suffix of a wildcard SAN in that set (`*.app.sdkwork.com` → `app.sdkwork.com`).
- A key that is neither COVERED nor a wildcard suffix `MUST` fail validation.
- `expose.tls` in `deployments/deploy.yaml` is the reference name, and it
  `MUST` equal the coverage key (`SDKWORK_DEPLOY_SPEC.md` section 7).
- When `expose.tls` is omitted, the key is the site's primary `domain`. A
  shared certificate (for example `sdkwork.com` covering `api.sdkwork.com`
  and `www.sdkwork.com`) `MUST` be referenced explicitly; implicit sharing is
  forbidden.
- A private key `MUST` exist in exactly one coverage-key directory. Copying or
  symlinking one private key into a second directory is forbidden.
- Dynamic application hosts follow `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`:
  one wildcard certificate per lifecycle environment and base domain
  (`*.app.<suffix>`, `*.app-demo.<suffix>`, …), stored under the wildcard
  suffix key. Issuing one certificate per generated tenant host is forbidden.
- A certificate referenced by more than one public host on the same base
  domain `MUST` include the wildcard SAN `*.<base>`; a platform base-domain
  certificate `MUST` be wildcard. An exact-host certificate is allowed only
  for a single host or a customer host that explicitly does not want a
  wildcard. The apex `<base>` `MAY` be added as an extra SAN on the wildcard
  certificate; the coverage key remains the wildcard suffix.

### 3.3 Selection

When a host resolves its certificate, exactly one coverage key `MUST` win:

1. An exact coverage key equal to the host wins over a wildcard.
2. A wildcard key whose `*.<suffix>` pattern matches the host is used next.
3. Two wildcard keys matching one host, or two directories claiming the same
   SAN set, are a validation error; there is no "last one wins" behavior.
4. A host with no matching coverage key fails closed. The edge `MUST NOT`
   serve a certificate that does not cover the requested `server_name`.

An explicit certificate reference (the site's `tls` value or a
`[http.certificates]` name) is authoritative; the ordering above applies when
a host is resolved without one.

### 3.4 Any Domain And Customer Domains

The certificate layer is domain-agnostic: any syntactically valid DNS name is a
valid coverage key. Serving a new host `MUST NOT` require a code change, a
framework release, or a hard-coded base domain.

Rules:

- Customer-owned domains, deep subdomains (`app.eu.customer.example`), and
  internationalized names stored as A-labels are supported exactly like
  platform hosts. The directory name is the coverage key.
- The host `MUST` still be registered for the deployment: it appears in
  `deployments/deploy.yaml` `expose[].domain`/`aliases` or in
  `specs/topology.spec.json` `cloudPublicHosts`. That declaration is what
  `SDKWORK_WEBSERVER_SPEC.md` W24 accepts; an undeclared host is refused.
- A customer domain whose base is outside the framework base-domain registry
  is a deployment-level host, not a new brand-family base
  (`APP_RUNTIME_TOPOLOGY_NAMING.md` section 9.3). It `MUST NOT` be added to the
  brand family.
- Wildcard coverage for customer subdomains follows section 3.2 and requires
  `dns-01`; use one wildcard per customer suffix.
- The browser CORS allowlist is a separate authority: a custom host `MUST` also
  be allowlisted per `CORS_SPEC.md` before browser traffic is served.
- `.local`, `.internal.example`, and single-label names are not public hosts;
  they `MAY` use a private CA for internal services but `MUST NOT` be served on
  the public edge.
- The certificate inventory and `check-certificate-standard.mjs` do not consult
  a base-domain list; they validate the name grammar, coverage, and files only.

### 3.5 Shared Wildcard And Multiple Deployments

A wildcard certificate is shared infrastructure, not a per-deployment artifact.
One wildcard coverage key `MAY` be referenced by any number of deployments
(`sdkwork-api-cloud-gateway`, `sdkwork-cloudrouter`, an application edge, ...).

Rules:

- One wildcard suffix is issued once per base domain and environment and stored
  once in the inventory. Deployments `MUST NOT` request, copy, or store a
  second `*.example.com` certificate.
- Every deployment references the same coverage key explicitly (`expose.tls`,
  `[http.server.tls].cert`, or `certs://`). A deployment serving another base
  domain references that base's coverage key; it `MUST NOT` assume one base's
  wildcard covers another.
- `*.example.com` covers exactly one label (`api.example.com`,
  `router.example.com`, `api-dev.example.com`), not the apex `example.com` and
  not `foo.bar.example.com`. The apex `MAY` be added as a SAN to the same
  wildcard certificate; deeper labels need their own wildcard
  (`*.app.example.com` → coverage key `app.example.com`).
- Each deployment keeps its own `[[http.server]]`/sidecar and `server_name`
  set; only the certificate reference is shared. One coverage key can serve
  the vhosts of several services in one edge process, or one vhost per
  standalone deployment.
- After renewal, the worker `MUST` reload every edge that references the
  coverage key; one edge process reload covers all its vhosts. The deployment
  registry or runbook `MUST` list every consumer so no edge keeps the old
  generation.
- Validation is per reference: every `server_name` of every consuming
  deployment `MUST` be COVERED by the referenced certificate.

## 4. References

### 4.1 Accepted Forms

| Form | Example | Use |
| --- | --- | --- |
| `certs://` | `certs://app.sdkwork.com/fullchain.pem` | Preferred in module TOML |
| Absolute path | `/etc/sdkwork/certs/app.sdkwork.com/privkey.pem` | Rendered conf and operator config |
| `secret://` | `secret://tls/app.sdkwork.com` | External secret store; resolved to inventory files at start |

Rules:

- Both certificate-reference forms `MUST` resolve to the same file. A
  `certs://<key>/<file>` reference `MUST` reject a key outside the grammar of
  section 3.1 (except the reserved directories of section 2.5) and a file
  outside the canonical set.
- `secret://` references `MUST` materialize into the inventory before the edge
  starts; the edge `MUST NOT` read private keys directly from a secret store
  at request time.
- A missing file, a missing coverage key, or an unreadable private key `MUST`
  fail closed with a diagnostic naming the coverage key and the file.
- Relative paths are forbidden for certificate material.

### 4.2 Webserver Mapping

`[http.certificates.<name>]` uses `<name>` as the coverage key:

```toml
[http.certificates."app.sdkwork.com"]
certFile = "certs://app.sdkwork.com/fullchain.pem"
certKeyFile = "certs://app.sdkwork.com/privkey.pem"
chainFile = "certs://app.sdkwork.com/chain.pem"
```

The certificate name and the directory name `MUST` be identical. A name that
does not equal its path directory is a validation error, not a warning.

`acme = "<coverage-key>"` is a shorthand for the canonical inventory files of
that key: it is equivalent to
`certs://<coverage-key>/{fullchain,privkey,chain}.pem`. The value `MUST` be a
coverage key and `MUST` equal the table name. It does not grant the webserver
permission to run ACME; the host worker still issues and publishes
(section 6).

## 5. Issuance

### 5.1 Authority And CA Profiles

Issuance `MUST` use ACME v2 (RFC 8555) for public certificates. Manual CSR
uploads and interactive CA portals are break-glass operator paths only.

| Profile | CA | Use |
| --- | --- | --- |
| `letsencrypt` | Let's Encrypt production | Public production hosts |
| `letsencrypt-staging` | Let's Encrypt staging | Tests, CI, first-run bring-up |
| `zerossl` | ZeroSSL | Documented fallback when Let's Encrypt rate-limits a base domain |
| `private-ca` | SDKWork or operator private CA | Internal mTLS and private hosts |
| `operator` | Purchased or imported certificate | Migration and contractual certificates |

Rules:

- Staging and test environments `MUST NOT` consume production CA quota; they
  use `letsencrypt-staging` or a private CA.
- The issuing CA `MUST` be authorized by a CAA record (RFC 8659) for every
  covered name. A CAA change `MUST` be applied before the first issuance.
  Absence of a CAA record permits any CA, so a platform zone `SHOULD`
  publish `0 issue "letsencrypt.org"` together with
  `0 issuewild "letsencrypt.org"` before first issuance (adding a second
  issuer such as ZeroSSL to CAA is a deliberate, recorded change).
- A CA profile is a configuration value, never a path segment. The inventory
  layout is identical for every profile.

### 5.2 Challenges

| Coverage | Challenge | Preconditions |
| --- | --- | --- |
| Exact host | `http-01` | Edge port 80 serves `/.well-known/acme-challenge/` for that host |
| Wildcard | `dns-01` | DNS provider API credential under `_acme/dns/` |
| Exact host, port 80 unavailable | `tls-alpn-01` | Edge negotiates `acme-tls/1` for the host |

Rules:

- HTTP challenge files `MUST` be served from the edge's own challenge root and
  `MUST NOT` be redirected to another host.
- DNS credentials `MUST` be scoped to the minimal zone and stored `0600`.
- The issuance worker `MUST NOT` log DNS credentials, account keys, or
  challenge tokens.
- TencentCloud DNSPod zones use the lego `tencentcloud` provider with
  `--dns-provider tencentcloud`; credentials live in
  `_acme/dns/tencentcloud.secret` (`0600`) as dotenv lines
  `TENCENTCLOUD_SECRET_ID=…` / `TENCENTCLOUD_SECRET_KEY=…`, sourced by the
  renewal worker, never logged and never committed. The credential `MUST`
  be a sub-account scoped to DNSPod record create/describe/delete on the
  one zone (not a root/cloud-wide key). Provider propagation is checked
  against the authoritative nameservers; when a stub resolver has cached a
  stale `_acme-challenge` TXT answer, the worker passes
  `--dns-propagation-disable-rns` so authoritative evidence is sufficient
  (the CA still validates from its own vantage point). Leftover
  `_acme-challenge` TXT values from an interrupted run are inert (multiple
  TXT values coexist) and `MAY` be deleted by the operator through the
  provider API; a stale value from a manual attempt `MUST` be removed
  before first production issuance so propagation checks are unambiguous.
  A wildcard-plus-apex SAN pair presents two TXT values at the same
  `_acme-challenge` FQDN; when the provider's authoritative nodes sync
  unevenly the CA can observe "No TXT record found" for the second value
  even though the create API succeeded (observed on DNSPod 2026-12-14:
  wildcard validated, apex rejected). Unless an apex vhost actually
  exists, prefer the wildcard-only certificate (`--no-apex`, section 3.2
  makes the apex SAN optional); if the apex SAN is required, add a fixed
  propagation wait long enough for every authoritative node to sync.
  Zone discovery is a separate resolver dependency from propagation: lego
  finds the hosted zone by walking SOA lookups through the recursive
  resolvers before it calls the provider API. A zone whose apex is a `CNAME`
  (for example `sdkwork.com` → `console.noaper.com`, observed 2026-12-14)
  makes a stub resolver answer SOA/NS queries with only the CNAME chain, so
  zone discovery walks past the zone to the public suffix and the provider
  reports `zone com. not found` even though the create API would succeed.
  For such zones the worker `MUST` pass an explicit `--dns-resolvers` list
  whose resolvers return the real SOA (`223.5.5.5:53` on the reference host;
  `SDKWORK_CERT_DNS_RESOLVERS` in the per-key renewal env file, section 6.8)
  in addition to `--dns-propagation-disable-rns`. Verify resolver behaviour
  with `dig SOA <zone> @<resolver>` before first issuance on a new zone
  shape; the authoritative nameservers and public resolvers above return
  the SOA where the host stub resolver does not.

### 5.3 Keys And Certificates

- Certificate keys `MUST` be ECDSA P-256 by default. RSA-2048 is allowed only
  with a documented legacy-client reason; RSA-3072 is allowed for operator
  imports that already use it.
- Private keys `MUST` be PKCS#8 PEM (`BEGIN PRIVATE KEY`).
- Every renewal `MUST` use a new private key; key reuse is forbidden.
- The ACME account key `MUST` be ECDSA P-256, stored once per CA under
  `_acme/accounts/<ca>/` in the lego storage layout (`0600`), and never
  copied to another host. Renewal issuance `MUST` reuse that persistent
  lego path (`--lego-path`); a fresh temporary lego path per issuance
  creates a new ACME account every time and is forbidden for renewals
  (it also defeats lego's own duplicate-certificate guard).
- The CSR `MUST` request exactly the SAN set recorded in `meta.json`; extra
  SANs are a validation error.
- SAN consolidation is preferred over per-host certificates: one certificate
  per site, plus one wildcard per environment and base domain for dynamic
  application hosts.

### 5.4 Quota Discipline

- A base domain `MUST` stay within the CA's issuance limits by consolidating
  SANs and by using wildcards for dynamic hosts.
- CI `MUST NOT` request public certificates; it uses staging or fixtures.
- Repeated issuance failures `MUST` back off per section 6.2 instead of
  retrying in a tight loop.

### 5.5 Operator Uploads And Local Development

- An operator-uploaded certificate `MUST` use the same layout: validate the
  chain, the key match, the SAN set, and the lifetime, then create a
  generation and publish it. The file names do not change because the CA did.
- A private CA `MUST` publish its chain and, when client authentication is
  used, a CRL under `_ca/`.
- Development self-signed material `MUST` stay outside the repository, in a
  host directory selected by `SDKWORK_CERTS_DIR` (for example
  `~/.sdkwork/<code>/certs`), and `MUST NOT` be referenced by a production
  host. The former `deployments/webserver/certs/` location is retired:
  committing a private key is forbidden (`SECURITY_SPEC.md` section 6.2).
- Development trust is configured exactly as `SECURITY_SPEC.md` section 6.2
  describes. A browser or WebView `MUST NOT` be taught to ignore certificate
  errors.

## 6. Renewal, Publication, And Reload

### 6.1 Lifecycle

```text
check → issue (new generation) → validate → publish (rename current)
      → reload edge → probe HTTPS → success | rollback to previous generation
```

### 6.2 Schedule And Thresholds

| Parameter | Requirement |
| --- | --- |
| Check frequency | Once per day in a randomized window, per coverage key |
| Renew threshold | Remaining lifetime ≤ `max(30 days, 1/3 of total lifetime)` |
| Retry backoff | 30 min → 1 h → 2 h → 4 h → 6 h, at most 5 attempts per day |
| Alert after | Two consecutive renewal failures for one coverage key |
| Locking | One worker per coverage key, guarded by `.lock`; a stale lock older than 2 h may be reclaimed |
| Jitter | Randomized start to avoid a synchronized CA spike |

### 6.3 Pre-Publish Validation

A generation `MUST NOT` be published unless all checks pass:

1. Leaf and chain parse as PEM X.509.
2. `openssl verify -CAfile` (or equivalent) succeeds against the system trust
   store for public CAs, and against `_ca/chain.pem` for private CAs.
3. The private key matches the leaf (`openssl pkey -pubout` equality).
4. `fullchain.pem` equals `cert.pem` + `chain.pem` byte for byte.
5. Every coverage key host is COVERED by the SAN set, including the wildcard
   suffix rule.
6. Remaining lifetime after publication is at least 30 days, except for an
   operator-imported certificate whose shorter lifetime is recorded in
   `meta.json`.
7. The key algorithm and PEM form follow section 5.3.
8. `meta.json` matches the generation's fingerprint, serial, and dates.

### 6.4 Publication

- The worker writes a private staging directory on the **same filesystem**,
  `fsync`s every file, `chmod`s the final modes, then renames it into
  `versions/<generation>/`.
- Publication is one atomic `rename()` of a newly written `current` symlink
  over the existing one. In-place overwrite of `privkey.pem`,
  `fullchain.pem`, `chain.pem`, or `cert.pem` is forbidden: a partial write is
  an outage, and the fixed names are symlinks precisely so that it cannot
  happen.
- After the rename the worker updates `meta.json` and records an audit entry
  containing coverage key, generation, fingerprint, issuer, and expiry.
- A failed validation removes the uncommitted staging directory and leaves
  the previous generation active.

### 6.5 Reload Contract

Certificate changes `MUST` take effect without restarting the serving process
and without dropping connections:

| Deployment | Reload command |
| --- | --- |
| Host `sdkwork-webserver` | `sdkwork-webserver tls reload --coverage-key <key>` |
| Container `sdkwork-webserver` | `docker compose -f compose/docker-compose.bundle.yml exec -T webserver sdkwork-webserver tls reload --coverage-key <key>` |
| nginx-compatible sidecar | `nginx -t && nginx -s reload` |

Rules:

- Reload `MUST` be preceded by a configuration test and `MUST` be idempotent.
- The worker `MUST` verify the reloaded certificate by opening a TLS
  connection with SNI for a host COVERED by the published certificate and
  comparing the leaf fingerprint with the published generation. The probe
  SNI `MUST NOT` be the bare coverage key (apex) for a wildcard-only
  certificate (`*.example.com` with no apex SAN, section 3.5): the apex is
  not COVERED, so the edge answers with its default-server certificate and
  the comparison false-mismatches, rolling back a healthy generation
  (observed on `api.birdcoder.com` 2026-12-14: SNI `birdcoder.cn` presented
  the default `*.birdcoder.com` certificate). The shipped worker therefore
  derives the probe host as `api.<coverage-key>` for a wildcard domain and
  the exact domain for an exact-host certificate, overridable per coverage
  key with `--probe-host` / `SDKWORK_CERT_PROBE_HOST` (section 6.8); the
  override `MUST` name a real virtual host served by that coverage key on
  the edge being probed, and a wildcard host on an edge with no
  `api.<coverage-key>` vhost `MUST` set the override explicitly.
- A reload failure `MUST` roll back `current` to the previous generation,
  reload again, and alert. It `MUST NOT` leave the edge serving a certificate
  different from `meta.json`.
- The edge `MUST NOT` run ACME. Issuance happens on the host, outside the
  container, so two replicas cannot race for the same certificate.
- When several edges or standalone deployments reference one coverage key, the
  reload step `MUST` cover each of them; record the consumers in the runbook
  and run one successful SNI probe per consumer host.
- The shipped generator implements this table directly: `--reload` runs
  `sdkwork-webserver tls reload --coverage-key <key>` when that binary is
  present and otherwise falls back to the nginx row (`nginx -t`, then
  `nginx -s reload`) for host-nginx edges. The renewal worker (section 6.8)
  additionally SNI-probes the published fingerprint and rolls back on
  mismatch.

### 6.6 Worker Command Contract

The issuance worker `MUST` expose these operations, with
`sdkwork-webserver tls <command>` as the canonical command family:

| Command | Behavior |
| --- | --- |
| `tls status [--coverage-key <key>]` | Print coverage key, generation, issuer, SAN set, notAfter, remaining days, next renewal time |
| `tls issue --coverage-key <key> [--dry-run]` | Issue and publish a new generation |
| `tls renew [--coverage-key <key>] [--dry-run]` | Renew every due certificate, or one |
| `tls reload --coverage-key <key>` | Reload the edge for one coverage key |
| `tls revoke --coverage-key <key> --reason <reason>` | Revoke, publish the next generation, and mark the key compromised |
| `tls inventory [--json]` | Emit the inventory summary defined by section 6.4 |

For host-nginx edges without an `sdkwork-webserver` binary, the shipped
host worker (`bin/cert-renew.sh`, section 6.8) implements the `renew`
row (due check, issuance, publication, reload, probe, rollback, backoff)
and `bin/cert-verify.sh` implements the read side of `status`/`inventory`
from `meta.json`. The `sdkwork-webserver tls …` family remains the
edge-native form where that binary exists; both forms share the same
inventory and lifecycle rules.

### 6.7 Retention, Revocation, And Audit

- Keep the active generation plus the two previous generations, and never
  fewer than 90 days of history. The active generation `MUST NOT` be deleted.
- Deleting a generation is a destructive operation: enumerate exact paths per
  `DESTRUCTIVE_OPERATION_SPEC.md`; never delete by wildcard.
- Revocation `MUST` be followed by immediate re-issuance and reload. A revoked
  generation `MUST NOT` be reactivated by rollback.
- Audit entries `MUST` include revocation reason and must not include private
  key material.

### 6.8 Generation And Manual Operation

The standard ships a Node.js generator and POSIX shell entrypoints:

```bash
bin/cert-generate.sh --domain '*.sdkwork.com' --ca acme \
  --email ops@example.com --dns-provider cloudflare \
  --lego-path /etc/sdkwork/certs/_acme/accounts/letsencrypt
bin/cert-generate.sh --domain '*.birdcoder.com' --ca acme \
  --email ops@birdcoder.com --dns-provider tencentcloud \
  --lego-path /etc/sdkwork/certs/_acme/accounts/letsencrypt \
  --dns-propagation-disable-rns --reload
bin/cert-generate.sh --domain '*.example.com' --ca self-signed \
  --certs-root "$HOME/.sdkwork/certs"
bin/cert-verify.sh --certs-root /etc/sdkwork/certs --require-wildcard
bin/cert-renew.sh --coverage-key birdcoder.com \
  --email ops@birdcoder.com --dns-provider tencentcloud
bin/cert-renew.sh --coverage-key birdcoder.com \
  --email ops@birdcoder.com --dry-run
```

`tools/certificates/generate.mjs` and `tools/certificates/verify.mjs` provide
the same commands without the shell wrapper. Modes:

| Mode | Use |
| --- | --- |
| `--ca acme` | `lego` ACME; wildcard uses `dns-01`, exact host uses `http-01` |
| `--ca self-signed` | Local development CA and leaf; never production |
| `--ca private-ca` | Sign with `_ca/chain.pem` + `_ca/ca.key` |
| `--import-dir` | Import `fullchain.pem` + `privkey.pem` from certbot, a purchase, or another ACME client |

Every mode publishes a new `versions/<generation>/`; it `MUST NOT` overwrite an
existing generation. `--dry-run` prints the plan, `--reload` runs the edge
reload, and a wildcard ACME request without a DNS provider fails closed.

ACME details the generator handles (verified against lego v5; a v4 binary
is detected and called with the v4 global-flag shape):

- lego v5 takes every flag on the `run` subcommand
  (`lego run --path <dir> --accept-tos --email … --dns <provider>`); the
  generator detects the installed major version and builds the matching
  shape instead of assuming one.
- The host renewal worker requires lego v5. `--renew-force` and
  `--dns.propagation.disable-rns` are v5 flags; when v4 is detected and
  either is requested, the generator `MUST` fail before invoking lego.
  v4 remains usable only for manual commands that do not need those flags.
- Host renewal `--force` `MUST` be forwarded to the generator and lego v5
  as `--renew-force`. Every successful ACME renewal `MUST` produce a new
  leaf fingerprint and a new public key. The generator `MUST` compare the
  result with the active generation and fail without publishing when
  lego returned the unchanged certificate or reused the private key.
- lego v5 invocations from the generator `MUST` pass
  `--no-random-sleep`. The systemd timer owns the randomized schedule
  (section 6.2); a second long random sleep inside the oneshot process can
  exceed the service timeout and turn a valid renewal into a failure.
- `--lego-path` is the persistent lego storage root. Production issuance
  and every renewal `MUST` pass the per-CA path
  (`_acme/accounts/<ca>/`, section 5.3); omitting it keeps the historical
  throwaway temporary path, which is for one-off manual issuance only.
- lego's `<cert-name>.crt` bundles leaf + issuer chain. The generator
  splits it so `cert.pem` is the leaf alone and `fullchain.pem` is exactly
  `cert.pem` + `chain.pem`; taking the bundled `.crt` as the leaf would
  duplicate the chain.
- Staging is isolation, not a publishable generation: `--staging` runs
  `MUST` use a scratch `--certs-root` and a separate `--lego-path`. A
  staging certificate presented by a production edge is a defect, and a
  staging entry in the production lego storage can make the next
  production `lego run` mistake it for the live certificate.
- Publication writes a same-filesystem staging directory, `fsync`s the
  files, renames it to `versions/<generation>/`, and only then flips
  `current` (section 6.4); an already-existing generation is an error,
  never an overwrite.

Renewal worker (`tools/certificates/renew.sh`, wrapped by
`bin/cert-renew.sh`) — one invocation is one daily check for one coverage
key, implementing section 6.2 end to end:

1. `flock` on `<coverage-key>/.lock`; a held lock skips the run.
2. Due gate: skip while `meta.json` `renewAfter` is in the future
   (`--force` overrides).
3. Failure backoff from `_acme/renew-state/<coverage-key>.json`
   (30m → 1h → 2h → 4h → 6h, section 6.2); `--force` overrides.
4. Source `_acme/dns/<provider>.secret`, snapshot the previous `current`,
   issue via the generator with the persistent `--lego-path` and
   `--reload` (forwarding the worker's `--force` as lego's
   `--renew-force`), skipping the recursive-resolver propagation check
   (section 5.2, overridable with `--dns-resolvers`).
5. SNI-probe `127.0.0.1:443` with a COVERED host (section 6.5: default
   `api.<coverage-key>` for a wildcard domain, the exact domain otherwise;
   override with `--probe-host` / `SDKWORK_CERT_PROBE_HOST`, port with
   `--probe-port` / `SDKWORK_CERT_PROBE_PORT`, disable with `--no-probe`)
   and compare the presented fingerprint with `meta.json`; on mismatch
   roll `current` back to the previous generation, reload again, and
   record a failure. The probe is skipped on first issuance, when no
   consumer has switched to the new generation yet.
6. On success reset the backoff state and prune `versions/` to the active
   generation plus the two previous ones (section 6.7), enumerating exact
   generation paths.

Host installation: copy `bin/cert-{generate,verify,renew}.sh` and
`tools/certificates/` to `/usr/local/lib/sdkwork/certificate-tools`,
install `tools/certificates/systemd/sdkwork-certificate-renew.{service,timer}`
to `/etc/systemd/system/`, override the `Environment=` values per host
(drop-in `sdkwork-certificate-renew.service.d/override.conf`), then
`systemctl daemon-reload && systemctl enable --now sdkwork-certificate-renew.timer`.
The timer fires daily with `RandomizedDelaySec=2h` (section 6.2 jitter);
`Persistent=true` runs a missed check at boot.

Multi-coverage-key hosts: one edge host commonly serves several base
domains from one inventory (for example `birdcoder.com` and
`sdkwork.com` on `api.birdcoder.com`), and the plain unit renews exactly
one coverage key. Such a host `MUST` instead install the templated units
`tools/certificates/systemd/sdkwork-certificate-renew@.{service,timer}` and
enable one timer instance per coverage key, named by the coverage key
itself:

```bash
install -m 0644 tools/certificates/systemd/sdkwork-certificate-renew@.service \
  tools/certificates/systemd/sdkwork-certificate-renew@.timer /etc/systemd/system/
# /etc/sdkwork/certificate-renew/<coverage-key>.env, 0600 root:root, one per key:
#   SDKWORK_CERT_EMAIL=ops@birdcoder.com
#   SDKWORK_CERT_DOMAIN=*.sdkwork.com
#   SDKWORK_CERT_DNS_PROVIDER=tencentcloud
#   SDKWORK_CERT_NO_APEX=1
#   SDKWORK_CERT_PROBE_HOST=api.example.com # covered vhost on this edge (§6.5);
#                                             # default is api.<coverage-key> for
#                                             # a wildcard, set when that vhost
#                                             # is not served here
#   SDKWORK_CERT_DNS_RESOLVERS=223.5.5.5:53   # only for zones whose stub
#                                             # resolver cannot find the SOA (§5.2)
systemctl daemon-reload
systemctl enable --now sdkwork-certificate-renew@birdcoder.com.timer
systemctl enable --now sdkwork-certificate-renew@sdkwork.com.timer
```

Rules:

- The instance name (`%i`) is the coverage key; `cert-renew.sh` reads the
  remaining per-key values (`SDKWORK_CERT_EMAIL`, `SDKWORK_CERT_DOMAIN`,
  `SDKWORK_CERT_DNS_PROVIDER`, `SDKWORK_CERT_NO_APEX`,
  `SDKWORK_CERT_PROBE_HOST`, `SDKWORK_CERT_DNS_RESOLVERS`) from the
  environment file named `/etc/sdkwork/certificate-renew/%i.env`.
- The env file `MUST NOT` contain DNS provider credentials; those stay in
  `_acme/dns/<provider>.secret` (`0600`, section 2.5) and are sourced by the
  worker per issuance.
- A host whose inventory defines a coverage key `MUST` have exactly
  one enabled renewal timer for that key: either the plain timer (single-key
  hosts) or one template instance, never both, and never none. Migrating a
  host from the plain unit to template instances means disabling the plain
  timer and enabling one instance per coverage key in the same maintenance
  step, then dry-running every instance (`cert-renew.sh --coverage-key <key>
  --email <addr> --dry-run`).
- All instances on one host `MAY` share one ACME account email and the
  persistent lego path (`_acme/accounts/<ca>/`, section 5.3); each coverage
  key still locks (`<key>/.lock`), backs off (`_acme/renew-state/<key>.json`),
  and probes independently.

## 7. TLS Serving Policy

| Area | Requirement |
| --- | --- |
| Protocols | `TLSv1.2 TLSv1.3`; SSLv3, TLSv1.0, TLSv1.1 are forbidden |
| Cipher suites | Mozilla Server Side TLS "intermediate" set; no RC4, 3DES, DES-CBC, NULL, EXPORT, anonymous, or MD5 suites; no RSA key exchange |
| Session tickets | `ssl_session_tickets off`; shared `ssl_session_cache`, `ssl_session_timeout 1d` |
| OCSP | Optional. Let's Encrypt discontinued OCSP, so stapling `MUST NOT` be a release gate and `must-staple` is off by default |
| Certificate Transparency | Public CA certificates are CT-logged; private CA certificates are not served publicly |
| HSTS | `Strict-Transport-Security: max-age=31536000; includeSubDomains` on production HTTPS hosts only. `preload` requires a separate written approval because removal is slow |
| HTTP to HTTPS | Port 80 returns `301` to the same host, except `/.well-known/acme-challenge/` and the health probe |
| Unknown SNI | The default virtual host rejects the handshake; it `MUST NOT` present a certificate for a host it does not cover |
| HTTP/2 | ALPN negotiates `h2`; `h2c` is forbidden |
| HTTP/3 | Allowed only where the runtime declares QUIC certificate usage; it reuses the same inventory files |
| Forbidden | HPKP (`Public-Key-Pins`, RFC 7469 is deprecated), TLS compression, certificate pinning in shipped clients, self-signed certificates on production hosts, and private keys in configuration values |

Additional rules:

- A certificate `MUST NOT` be shared across unrelated registered base domains
  unless it is a SAN certificate that COVERS every bound `server_name`.
- Renaming or adding a host `MUST` re-run coverage validation before the
  configuration is accepted; an uncovered `server_name` fails the gate.
- HSTS is emitted by the edge only. A proxied upstream `MUST NOT` add or
  weaken it.

## 8. Deployment Assembly

### 8.1 One Edge Terminates TLS

TLS terminates once, at the edge, using the inventory. H5, PC, and static
surfaces are served by virtual hosts of that same edge and reuse the
site's certificate; they `MUST NOT` receive their own certificate.

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name app.sdkwork.com;

    ssl_certificate         /etc/sdkwork/certs/app.sdkwork.com/fullchain.pem;
    ssl_certificate_key     /etc/sdkwork/certs/app.sdkwork.com/privkey.pem;
    ssl_trusted_certificate /etc/sdkwork/certs/app.sdkwork.com/chain.pem;
    ssl_protocols           TLSv1.2 TLSv1.3;
    ssl_session_tickets     off;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    location /api/ { proxy_pass http://gateway; }
    location /     { root /usr/share/sdkwork/app/web/pc; try_files $uri /index.html; }
}
```

### 8.2 Adaptive Web PC, H5, And Static

- Root paths follow `RUNTIME_DIRECTORY_SPEC.md` section 4.1.1:
  `web/pc/`, `web/h5/`, `web/static/`.
- H5 requires a secure context: Service Worker, clipboard, and install prompts
  `MUST` run over `https`. Mixed content is forbidden, and every API origin
  referenced by a build `MUST` be `https`.
- `/.well-known/` paths (ACME challenge, `assetlinks.json`,
  `apple-app-site-association`) `MUST` be served over HTTPS and `MUST NOT` be
  redirected to another host.
- A build `MUST NOT` embed an `http://` origin for a production surface.

### 8.3 Containers

```yaml
services:
  webserver:
    volumes:
      - /etc/sdkwork/certs:/etc/sdkwork/certs:ro
    environment:
      SDKWORK_CERTS_DIR: /etc/sdkwork/certs
    group_add: ["${SDKWORK_CERTS_GID:-999}"]
```

Rules:

- The host path and the container path `MUST` be identical
  (`/etc/sdkwork/certs`), so rendered configuration is portable.
- The mount `MUST` be read-only. An image `MUST NOT` contain certificate or
  key material, and a compose file `MUST NOT` bind-mount a single generation.
- `SDKWORK_CERTS_DIR` `MUST` equal `/etc/sdkwork/certs` in a public
  deployment; it is a test override, not a production variant.
- The container `MUST NOT` run ACME. The host worker publishes; the container
  reload contract of section 6.5 applies.
- An edge that cannot read `privkey.pem` through its group `MUST` fail at
  startup with a diagnostic naming the group and the file. It `MUST NOT`
  relax file modes.

### 8.4 First Boot Order

1. DNS `A`/`AAAA` and CAA records resolve for every covered host.
2. Port 80 serves only `/.well-known/acme-challenge/` and the health probe.
3. The worker issues and publishes the first generation.
4. The TLS virtual host is enabled and reloaded.
5. `/healthz` reports the active generation and expiry.

Until step 3 completes, the TLS listener `MUST NOT` start in production and
`MUST NOT` fall back to a self-signed certificate. A missing certificate is a
blocking bootstrap failure, not a degraded mode.

### 8.5 Client Trust

- H5 and PC browser surfaces use the platform trust store.
- Desktop hosts (Tauri, Electron) use the system trust store and `MUST NOT`
  pin certificates or disable verification. Update channels `MUST` be HTTPS.
- Mobile and mini-program clients use platform trust; a pinning exception
  requires a security exception under `SECURITY_SPEC.md`.
- Development trust follows `SECURITY_SPEC.md` section 6.2 only.

## 9. Observability

Every edge `MUST` expose these signals (metric names are normative):

| Metric | Type | Meaning |
| --- | --- | --- |
| `sdkwork_tls_cert_remaining_seconds{coverage_key,issuer}` | gauge | Seconds until `notAfter` |
| `sdkwork_tls_cert_not_after_timestamp_seconds{coverage_key}` | gauge | Absolute expiry |
| `sdkwork_tls_renewal_success_timestamp_seconds{coverage_key}` | gauge | Last successful publish |
| `sdkwork_tls_reload_failures_total{coverage_key}` | counter | Failed reloads |
| `sdkwork_tls_handshake_errors_total{coverage_key,reason}` | counter | Handshake failures |

Alert thresholds:

| Condition | Warn | Page |
| --- | --- | --- |
| Remaining lifetime | ≤ 21 days | ≤ 7 days |
| Renewal failures | 1 consecutive | 2 consecutive |
| Reload failures | any | 2 in 1 h |
| Coverage mismatch after a host change | any | any in production |

`/healthz` `MAY` include the active coverage key and expiry. `/readyz` `MUST
NOT` fail merely because a certificate is close to expiry: traffic is still
served, and expiry is an alerting concern.

## 10. Migration And Compatibility

The legacy layout is retired but readable during the compatibility window:

| Legacy | Canonical |
| --- | --- |
| `/etc/sdkwork/certs/letsencrypt/<name>/fullchain.pem` | `/etc/sdkwork/certs/<coverage-key>/fullchain.pem` |
| `/etc/sdkwork/certs/letsencrypt/<name>/privkey.pem` | `/etc/sdkwork/certs/<coverage-key>/privkey.pem` |
| `/etc/sdkwork/certs/letsencrypt/<name>/chain.pem` | `/etc/sdkwork/certs/<coverage-key>/chain.pem` |
| `/etc/sdkwork/certs/<key>/key.pem` | `/etc/sdkwork/certs/<key>/privkey.pem` |
| `/opt/certs/letsencrypt/live/` | Removed: hard error, never read |

Rules:

- The validator emits a **warning** for the legacy `letsencrypt/` segment and
  a **warning** for `key.pem`, and an **error** for
  `/opt/certs/letsencrypt/live/` and for any other certificate root.
- The compatibility window is two consecutive releases. After it, the legacy
  segment is an error (`MIGRATION_SPEC.md` records the window and rollback).
- Migration is additive: create the canonical directory and generation,
  switch configuration references, reload, verify, then remove the legacy
  directory with explicitly enumerated paths.
- New configuration `MUST NOT` introduce the legacy segment, even while it
  remains readable.
- `deployments/webserver/certs/` is retired; move development self-signed
  material to a host directory selected by `SDKWORK_CERTS_DIR`.

## 11. Verification

Authoritative gate:

```bash
node tools/check-certificate-standard.mjs --root <module-root>
node tools/check-certificate-standard.mjs --root <module-root> --certs-root /etc/sdkwork/certs
node tools/check-certificate-standard.mjs --root <module-root> \
  --certs-root /etc/sdkwork/certs --require-wildcard
bin/cert-verify.sh --certs-root /etc/sdkwork/certs --require-wildcard
bin/cert-renew.sh --coverage-key <key> --email <addr> --dry-run
node --test tools/check-certificate-standard.test.mjs
node --test tools/certificates/generate.test.mjs
node --test tools/certificates/systemd-units.test.mjs
systemd-analyze verify /etc/systemd/system/sdkwork-certificate-renew*@*.service \
  /etc/systemd/system/sdkwork-certificate-renew*@*.timer
```

The checker validates:

1. every certificate reference uses the canonical root and file set;
2. every coverage key follows section 3.1 and equals its directory;
3. the legacy segment and `key.pem` warn, retired roots error;
4. compose mounts are read-only and use the canonical path;
5. HPKP, TLS 1.0/1.1, forbidden ciphers, and enabled session tickets error or warn;
6. no private key material is committed anywhere;
7. every `acme = "<coverage-key>"` shorthand is a coverage key and equals its
   table name;
8. an optional `--certs-root` inventory has a valid `meta.json` with the
   schema's required fields, fixed symlinks that resolve through `current`, a
   resolvable `current`, and a key file matching the generation.
9. with `--require-wildcard`, every inventory coverage key declares the
   wildcard SAN `*.<coverage-key>`.

Webserver configuration still runs its own gate
(`SDKWORK_WEBSERVER_SPEC.md` section 14, tool
`check-webserver-toml-standard.mjs`), which reuses the same path contract.
Custom-host registration is enforced by the webserver W24 gate and the deploy
topology gate; the certificate checker validates the certificate side only.

## 12. Acceptance Checklist

- [ ] Certificate material exists only under `/etc/sdkwork/certs/` (or the
      documented development root), never in a repository, image, or bundle.
- [ ] Every coverage-key directory is named by a valid DNS name and contains
      `cert.pem`, `chain.pem`, `fullchain.pem`, `privkey.pem`, `current`,
      `meta.json`, and `versions/`.
- [ ] The fixed file names are symlinks resolved through `current`; no file is
      overwritten in place.
- [ ] `privkey.pem` is `0640 root:sdkwork`; directories are `0750`; the worker
      runs as root and the edge reads read-only.
- [ ] Every certificate name equals its directory and every `server_name` of
      the site is COVERED by the referenced certificate.
- [ ] Any domain is served without a code change: platform hosts, customer-owned
      domains, deep subdomains, and IDN A-labels all use the same coverage-key
      layout; custom hosts are declared in `deploy.yaml`/`cloudPublicHosts` and
      allowlisted for CORS where browsers are served.
- [ ] An `acme = "<coverage-key>"` shorthand equals its table name and resolves
      to the canonical inventory files without granting the webserver ACME
      execution.
- [ ] Wildcard certificates are stored under the wildcard suffix and use
      `dns-01`; dynamic application hosts use one wildcard per environment and
      base domain.
- [ ] A certificate referenced by multiple hosts on one base domain, and every
      platform base-domain certificate, includes `*.<base>`; `--require-wildcard`
      passes for the platform inventory.
- [ ] Public issuance uses ACME v2 with a documented CA profile; tests use
      staging or a private CA.
- [ ] Renewal triggers at `max(30 days, 1/3 lifetime)`, backs off on failure,
      and publishes through one atomic `current` rename.
- [ ] On a multi-coverage-key host, exactly one renewal timer instance is
      enabled per coverage key (plain unit or template instance, never both),
      each dry-run passes, and DNS credentials exist only in
      `_acme/dns/<provider>.secret`, never in a systemd env file.
- [ ] Reload is configuration-tested, idempotent, and verified by a TLS probe;
      failure rolls back to the previous generation.
- [ ] TLS 1.0/1.1, HPKP, forbidden ciphers, and session tickets are absent;
      HSTS is production-only and preload has written approval.
- [ ] Container mounts are read-only at `/etc/sdkwork/certs`; images contain no
      certificate material; the container does not run ACME.
- [ ] Expiry, renewal, and reload metrics are exported with the alert
      thresholds of section 9.
- [ ] No legacy `letsencrypt/` segment is introduced; the compatibility window
      and removal are recorded in `MIGRATION_SPEC.md`.
- [ ] Issuance is reproducible with `bin/cert-generate.sh` (ACME, self-signed,
      private CA, or import) and verifiable with `bin/cert-verify.sh`.
