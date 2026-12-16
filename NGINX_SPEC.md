# NGINX Compatibility And Public Edge Standard

- Version: 2.0
- Scope: nginx-compatible configuration dialect, Adaptive Web emission rules, TLS certificate paths, and migration handoff into `sdkwork-webserver`
- Related: `SDKWORK_WEBSERVER_SPEC.md`, `SDKWORK_DEPLOY_SPEC.md`, `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`, `DEPLOYMENT_SPEC.md`, `ENVIRONMENT_SPEC.md`, `SECURITY_SPEC.md`, `OBSERVABILITY_SPEC.md`

## 0. Authority Transfer (Normative)

SDKWork **public reverse proxy** is owned exclusively by **`sdkwork-webserver`**
(`SDKWORK_WEBSERVER_SPEC.md`). That process is **nginx-configuration
compatible**: module `deployments/webserver/` TOML and rendered
`nginx.<profile>.<environment>.conf` sidecars are the dialect; the Rust data
plane (`serve-imports` / Adaptive Web) is the execution plane.

Rules:

- Operators `MUST NOT` install, enable, or run stock OpenResty/nginx,
  `/etc/nginx`, or host `sites-enabled` as the public edge for SDKWork
  domains (`api*.brand`, `im-*.brand`, `server-*.brand`, module hosts, …).
- Operators `MUST NOT` use Windows `netsh interface portproxy` (or equivalent)
  to forward public `:80`/`:443` to a host nginx listener (for example
  `:8088`). Development publishes Docker host `:80`/`:443` from
  `sdkwork-webserver`; test/production publish the documented import ports.
- `pnpm nginx:deploy`, `sudo nginx -t`, and `systemctl reload nginx` are
  **retired** as live public-edge procedures. New operator handoff `MUST`
  start, reload, and verify `sdkwork-webserver` (container or package) only.
- This file remains the dialect/Adaptive Web emission contract for rendered
  nginx-shaped sidecars and for one-time migration of legacy site files into
  `deployments/webserver/`. It is **not** authority to run stock nginx.

Local WSL retirement entrypoints (repository `sdkwork-webserver`):

```sh
sudo bash deployments/docker/scripts/uninstall-wsl-nginx.sh
# install-wsl-nginx.sh is retired and only invokes uninstall
```

Verify the public plane through the webserver publish ports:

```sh
curl --noproxy '*' -H 'Host: api-dev.birdcoder.cn' http://127.0.0.1/healthz
curl --noproxy '*' -H 'Host: api-dev.sdkwork.com' http://127.0.0.1/healthz
```

## 1. Compatibility Artifact Path Contract

Legacy / migration staging paths (not a live stock-nginx install root):

```text
target/nginx/sites-enabled/sdkwork/<domain>.conf
deployments/webserver/nginx.<profile>.<environment>.conf
```

`<domain>` is the complete public hostname and is always the file name stem
when a per-domain staging file is rendered. It is not a directory.

Examples (staging / documentation only):

```text
target/nginx/sites-enabled/sdkwork/api.sdkwork.com.conf
target/nginx/sites-enabled/sdkwork/api-dev.sdkwork.com.conf
target/nginx/sites-enabled/sdkwork/im-test.sdkwork.com.conf
```

The retired live path `/etc/nginx/sites-enabled/sdkwork/<domain>.conf`
`MUST NOT` be written by new automation as a production edge. Existing files
under `/etc/nginx` `MUST` be removed (`uninstall-wsl-nginx.sh` or equivalent)
before claiming public-edge readiness.

Environment hosts follow the registry in `APP_RUNTIME_TOPOLOGY_NAMING.md`
section 9: non-production hosts carry a suffix (`api-dev.sdkwork.com`,
`im-test.sdkwork.com`, `im-staging.sdkwork.com`), production carries none
(`api.sdkwork.com`, `im.sdkwork.com`). Prefix-style hosts such as
`staging-im.sdkwork.com` are retired and `MUST NOT` be deployed.

Multi-domain sites (`SDKWORK_DEPLOY_SPEC.md` section 7.2) bind the primary
registered host as the site `domain` and additional registered hosts of the
same profile environment as `aliases`. Generated `server_name` lists the
primary domain plus every alias. Aliases share the primary certificate and
upstream; each alias is never a separate live site process.

Rules:

- The site-family directory name in staging trees is `sdkwork` unless an
  operator explicitly chooses another safe directory name.
- The rendered file name must be the full domain plus `.conf` when emitting
  per-domain staging artifacts.
- Do not emit `domain/api.sdkwork.com.conf`, `api.conf`, or `sdkwork.com.conf`
  for an `api.sdkwork.com` virtual host.
- Generated config comments must include the domain, site family, upstream,
  and certificate root.
- `server_name` values are the expose `domain` plus every `aliases` entry,
  joined by spaces.

The canonical repository template (compatibility sample only) is:

```text
apps/sdkwork-cloudrouter/etc/nginx/NGINX_SAMPLE.conf
```

`API_SAMPLE.conf` is retained only as a compatibility sample. New
documentation and operator handoff must point to module
`deployments/webserver/` (`SDKWORK_WEBSERVER_SPEC.md`) as the live authority.

## 2. Upstream Contract

Platform API and module import planes proxy to the packaged gateway / module
upstream declared in webserver TOML. For the platform cloud gateway the
default in-process / sibling target is:

```text
gateway:3900   # Docker attach / compose DNS
# or host-mapped direct probe:
http://127.0.0.1:3910
```

Rules:

- The old sample upstream `http://127.0.0.1:8080` is obsolete.
- Declarative webserver TOML uses the reserved upstream name `gateway` for the
  primary API/application reverse-proxy target (`SDKWORK_WEBSERVER_SPEC.md`
  §8.1, W30). Rendered sidecars emit `upstream gateway { … }` once per
  effective process configuration; every virtual host references the same
  name. Module checkouts reuse the name `gateway`; isolation comes from
  separate webserver processes or composer deduplication when multiple
  modules share one container runtime.
- The edge owns the portal, vendor compatibility open-api gateway surfaces
  (for example OpenAI `/v1/*` declared per `API_SPEC.md` section 4.5.2),
  business open-api, backend/admin API, app API, OpenAPI documents,
  `/healthz`, and `/readyz` as declared by imported module configs.
- The proxy must preserve `Host`, real client IP, `X-Forwarded-*`, and
  websocket upgrade headers.
- Streaming and generation routes must not be broken by proxy buffering;
  generated configs set `proxy_buffering off` and use long read/send
  timeouts. The Rust data plane honors the equivalent bounded streaming
  defaults (`SDKWORK_WEBSERVER_SPEC.md` §13.4).
- `client_max_body_size` must not be lower than the Cloud Router upload body
  limits. The default generated value is `1100m`.

## 3. Certificate Path Contract

Certificate inventory layout, coverage-key naming, issuance, renewal, atomic
publication, reload, and TLS policy are owned by `CERTIFICATE_SPEC.md`. This
section states only what the nginx dialect references.

```nginx
ssl_certificate         /etc/sdkwork/certs/<coverage-key>/fullchain.pem;
ssl_certificate_key     /etc/sdkwork/certs/<coverage-key>/privkey.pem;
ssl_trusted_certificate /etc/sdkwork/certs/<coverage-key>/chain.pem;
```

Rules:

- `<coverage-key>` is the certificate name declared by the module
  configuration and `MUST` be the DNS name it covers
  (`CERTIFICATE_SPEC.md` section 3). It is a directory name, not an arbitrary
  path.
- `certs://<coverage-key>/<file>` is the preferred TOML reference form;
  rendered sidecars use the absolute path form. Both resolve to the same file.
- `api.sdkwork.com` and `www.sdkwork.com` `MAY` share `sdkwork.com` only
  through an explicit `tls`/`cert` reference; implicit host-to-base-domain
  inheritance is forbidden.
- Multi-base-domain sites (for example `router.sdkwork.com` +
  `router.birdcoder.com`) `MUST` reference a certificate that covers every
  bound host: one SAN certificate listing all hosts, or one wildcard/SAN
  certificate per base domain.
- Non-production environment hosts SHOULD use one wildcard per environment
  and base domain (`CERTIFICATE_SPEC.md` section 3.2).
- The retired bootstrap path `/opt/certs/letsencrypt/live/` `MUST NOT` appear
  in webserver TOML, rendered sidecars, deployment scripts, or documentation.
- TLS protocols, ciphers, HSTS, and the forbidden list follow
  `CERTIFICATE_SPEC.md` section 7.

## 4. Generated Command Contract

Compatibility render / plan commands may still exist in application
workspaces for migration and review:

```sh
pnpm nginx:plan -- --domain api.sdkwork.com
pnpm nginx:render -- --domain api.sdkwork.com --output-root target/nginx
```

Command behavior:

- `nginx:plan` prints the canonical staging path, upstream, certificate
  files, and rendered config without writing files.
- `nginx:render` writes a local staging file under
  `target/nginx/sites-enabled/sdkwork/<domain>.conf` (or `--output` /
  `--output-root`).
- `nginx:deploy` to `/etc/nginx/...` is **retired**. Automation that still
  exposes the name `MUST` either refuse or write only to a non-live staging
  root and instruct operators to load the equivalent
  `deployments/webserver/` material into `sdkwork-webserver`.
- Multi-domain sites are rendered by invoking the commands once per host or
  via `deployctl plan/nginx render` (`SDKWORK_DEPLOY_SPEC.md` section 12)
  which emits one staging site file per expose item with shared
  `server_name` aliases.
- `--platform linux|windows|macos` lets operators produce a platform-specific
  plan from any workstation.

Live reload / verification is webserver-owned:

```sh
# container example (development owns host :80 / :443)
bash bin/docker-deploy.sh install --environment development   # from the sdkwork-webserver checkout
curl --noproxy '*' -H 'Host: api-dev.sdkwork.com' http://127.0.0.1/healthz
curl --noproxy '*' -H 'Host: api-dev.birdcoder.cn' http://127.0.0.1/healthz
```

## 5. Ubuntu Release Build, Install, Start, And Public Edge

Build and install the application package, then publish domains through
`sdkwork-webserver` (package service or Docker compose). Do not install stock
nginx as part of the public edge.

```sh
sudo apt install ./cloudrouter-linux-x64-service-<version>.deb
# configure application TOML / secrets per DEPLOYMENT_SPEC.md
sudo systemctl start cloudrouter          # application / gateway process
# public domains: start sdkwork-webserver (imports.d loads module sidecars)
curl --noproxy '*' -H 'Host: api.sdkwork.com' http://127.0.0.1/healthz
```

## 6. Local Operator Workstations

On WSL/Ubuntu and Windows:

- Point hosts for registered domains at `127.0.0.1`.
- Publish `sdkwork-webserver` Docker `:80`/`:443` (development) or the
  documented test/production import ports.
- Clear stale Windows `portproxy` rules that forward `:80` to host nginx
  (`setup-windows-port-forwarding-admin.ps1` resets portproxy).
- Uninstall host nginx (`uninstall-wsl-nginx.sh`). Never reinstall for domain
  routing.

## 7. Adaptive Web PC / H5 Emission

### 7.0 Public Ownership Verification Files — Implementation Checklist

> **Normative status:** this section describes the target contract and acceptance
> tests; it is not a conformance claim for the current generator. The emitted
> `domain-verification.dispatch.conf` is not a complete installable include yet.
> In particular, an earlier validator emitted ordinary directives in `http.raw`
> twice; the duplicate output has been removed, but a successful parse still
> does not prove that the maps and named location were emitted in the correct scope. Do not deploy the checklist
> snippets as though the universal standard had been delivered.

Applies to every public hostname serving PC, H5, `static-fallback`, or a
combined web/API surface. A proof file can be required on the **apex or its
exact subdomain**; placing it only on the other hostname does not satisfy a
platform. The rendered server configuration MUST preserve this chain even
when a SPA catch-all `/index.html` exists:

1. For `GET` and `HEAD` of a valid **single-segment root path**
   `/<file>.txt` (a filename, not an arbitrary `*.txt` URL, API route, or
   directory traversal), check the **selected surface's local static root**
   first. Regular non-empty files of at most 4096 bytes are served as that
   surface normally serves them. Missing, directory, symlink-escaping, or
   oversized local files do not authorize reading the fallback resource.
   Preserve surface selection for PC/H5; never return the other renderer's
   file in place of the chosen one.
2. If the local file is absent, proxy **only that read** to
   `GET /app/v3/api/domain_verification_files/<file>` on `http://gateway`.
   This is the canonical anonymous `sdkwork-deployments` app-API read: no
   credentials or Access-Token are required or forwarded. The public endpoint
   uses the original request `Host` (strip its port; never trust an external
   `X-Forwarded-Host` for lookup), rejects wildcards, and matches the file to
   that exact public hostname. Query-string/body input must not change the
   resolved host, path, MIME, or owner. Do not expose an internal control-plane
   origin (`3900/3905`), admin list API, or a wildcard CORS read to browsers.
3. The fetched body is a plain UTF-8 token/association document, returned
   verbatim with `Content-Type: application/x-sdkwork-verification-token;
   charset=utf-8` and `Cache-Control: no-store`. The dedicated media type
   prevents an old JSON/text gateway response from passing as a WeChat token.
   Nginx rewrites only the response media type (not the body). Restrict allowed
   HTTP verbs, block path normalization/rewrites from changing the anonymous
   endpoint, and do not send cookies/auth. A proxy 404 passes through; upstream
   outage/timeouts/oversized responses MUST become `502`/`504`/`502`, never a
   `200` HTML SPA page. A missing local file plus missing proof is `404`.
   Serve no directory listing, do not cache a negative answer indefinitely,
   and never proxy an arbitrary filename to an attacker-selected upstream.

`web` delivery MUST retain independent `/` exactly while the verification
location has **lower precedence**. Do not reuse a broad root `location /` for
raw `try_files` (which can resolve to the SPA fallback before a named
location): emit a dedicated static-file location before the `/` dispatch, or
use a PC/H5 branch that tries its fixed local file first and only then invokes
the exact verification proxy. The latter MUST NOT advance to `/index.html`
when the API returns 404/5xx. An API-only server remains unaffected; a
combined `web+api` server uses this precedence for its static surface, not a
blanket proxy of every `.txt` request.

All renderers MUST consume one canonical snippet/formatter
(`tools/webserver/domain-verification.mjs`) with an nginx-valid immutable
resolver and finite timeouts. Keep its executable scope explicit when assembling
the emitted files: maps and named locations are siblings of `server`, not text
inserted into arbitrary server/location blocks. Preserve the resolved `gateway` upstream;
using variables in `proxy_pass`, `resolver`, and upstream certificates needs
the appropriate nginx version/package and `host`, `proxy_ssl_name`,
`proxy_ssl_server_name`, `proxy_http_version 1.1`, exact `Host`, no HTTPS-to-HTTP
visitor downgrade, and no dynamic/in-cache proof injection. Do not assume
`localhost` resolution works in every container, or use a public DNS resolver
for an internal upstream without a validated certificate/host policy.
Apply the emitted snippet to PC-only, H5-only, adaptive PC/H5, static fallback,
and proxy/web+API profiles, including API-cloud-gateway static assets and
generic deploy plans. A hand-authored equivalent is not sufficient when its
location ordering, host selection, or fallback media type disagrees. Renderers
and validators MUST reject a SPA catch-all, unconditional `.txt` proxy, wide
`*.txt` regex, wrong `location /` replacement, or upstream on `/` that bypasses
the local-first rule.

This is file association verification, **not a TXT DNS-query API and not
evidence of platform approval**. DNS control is verified separately;
re-publishing/deleting a file revokes its own published copy, changing a
hostname retires its old proof, and one hostname's file never authorizes
another hostname. The proof body has no executable script semantics. Test
local PC/H5 wins, absence then public API returns, exact apex/subdomain
isolation, HEAD, non-root paths, wrong verbs/media types, 404 from API, and
local-vs-upstream failure precedence. Inspect the built config and execute a
compatibility check with the version used in production; a config that merely
contains the right words is not an `nginx -t` pass.

Every independent module that exposes browser UI on a public `web` or
`web+api` origin `MUST` package both browser surfaces by default:

| Surface | Application root | Installed root (`binary-package`) |
| --- | --- | --- |
| PC | `apps/sdkwork-<application-code>-pc/` | `/usr/share/sdkwork/<runtimeCode>/web/pc/` |
| H5 | `apps/sdkwork-<application-code>-h5/` | `/usr/share/sdkwork/<runtimeCode>/web/h5/` |

### 7.1 Request Selection

Rendered sidecars and the webserver Adaptive Web data plane `MUST` select the
SPA surface with this contract:

| Client class | Preferred surface | If preferred is not packaged |
| --- | --- | --- |
| Mobile (`Sec-CH-UA-Mobile: ?1` or mobile User-Agent) | H5 | serve PC (`collapse-pc`) |
| Desktop / other | PC | serve H5 (`collapse-h5`) |
| Tablet | PC (or H5 when `overrides.web.tablet: h5`) | other available surface |
| Neither PC nor H5 packaged | — | `static-fallback` |

Detection order (shared with the website data plane):

1. Deploy / delivery device-override rules
2. `Sec-CH-UA-Mobile: ?1`
3. Tablet User-Agent (`iPad`) → PC (or H5 when `overrides.web.tablet: h5`)
4. Default mobile User-Agent regex from `SDKWORK_DEPLOY_SPEC.md` §8
5. Default desktop → PC

`iPad` defaults to PC unless tablet override selects H5. Emit the `iPad` map
entry **before** the mobile regex so UA strings that contain both `iPad` and
`Mobile` stay on the tablet surface.

### 7.2 Sidecar Emission (nginx-shaped)

Adaptive Web on rendered nginx-compatible sidecars `MUST` emit:

1. `http`-level `map` blocks that set `$sdkwork_<appId>_surface_final` to
   `pc` or `h5`.
2. A `location /` dispatch that jumps to a named location selected by that
   map (for example
   `try_files /__sdkwork_adaptive_dispatch__ @$sdkwork_<appId>_surface_final;`).
3. Sibling named locations `@pc` and `@h5` (and optionally `@static`) with
   fixed `root` under `/usr/share/sdkwork/<runtimeCode>/web/{pc,h5,static}/`
   plus SPA or ordinary static `try_files`.

The Rust Adaptive Web plane executes the same selection contract without
requiring a stock nginx process.

Forbidden:

- Variable `include` paths such as
  `include …/web.$sdkwork_<appId>_surface_final.conf;`
- A single `location /` with variable `root` that invents a missing SPA shell

Adaptive maps and `@pc` / `@h5` named locations `MUST NOT` be emitted in
`static-fallback` mode. When no static root is configured for the public
domain, plan validation `MUST` fail.

## 8. Acceptance Checklist

- [ ] No stock OpenResty/nginx process serves SDKWork public domains.
- [ ] `/etc/nginx` is absent or empty of SDKWork live site configs on operator
      hosts that claim public-edge readiness.
- [ ] Public `:80`/`:443` (or documented env import ports) are published by
      `sdkwork-webserver`.
- [ ] Module configs live under `deployments/webserver/` and validate with
      `SDKWORK_WEBSERVER_SPEC.md` tools.
- [ ] Upstream name `gateway` is used for the primary API/application target.
- [ ] TLS certificate paths use `/etc/sdkwork/certs/<coverage-key>/`
      (`CERTIFICATE_SPEC.md` section 2).
- [ ] Configs preserve forwarded headers and streaming behavior.
- [ ] `/healthz` and `/readyz` pass through the public domain via webserver.
- [ ] Public Adaptive Web hosts use named-location PC/H5 dispatch (or plan-time
      `collapse-*` / `static-fallback`) per §7; variable `include` paths are absent.
- [ ] All public web profiles apply §7.0: exact-host proof files are local-first,
      then anonymous gateway lookup; missing proofs/Spa history/other subdomains
      never mask a 404 and upstream errors never become an HTML `200`.
