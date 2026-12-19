# bin/ — deployment assessment and the standard deployment path

Two operator scripts live here. They are fleet-level (any module, any
environment, any host), so they live in the standards root rather than inside a
single module repository.

| Script | Purpose |
| --- | --- |
| `deploy-assess.sh` | Read-only preflight: bundle identity, local image, target capacity, backup retention, published surface, and a duration estimate. Verdict `OK` / `WARN` / `BLOCK`. |
| `deploy-standard.sh` | The one deployment path: preflight gate → build only when the build changed → delta transfer → module entrypoint upgrade → health gate → automatic rollback → backup retention. |
| `cert-generate.sh` | Issue/import a certificate into `/etc/sdkwork/certs/<coverage-key>/`: ACME (`lego`), self-signed development, private CA, or import. Wraps `tools/certificates/generate.mjs`. |
| `cert-verify.sh` | Verify SAN coverage, key match, fullchain, `meta.json`, expiry, fixed symlinks, and optional `--require-wildcard`. Wraps `tools/certificates/verify.mjs`. |

Both wrap the module contract rather than replacing it
(`MODULE_BIN_SPEC.md` §2.1). `deploy-standard.sh` calls the module's own
`bin/docker-deploy.sh upgrade`, which owns the pre-change backup gate
(`OPERATIONS_SPEC.md` §5.2).

## Quick use

```sh
# 1. Always prove it locally first.
deploy-assess.sh --module-root ../../sdkwork-api-cloud-gateway --host local --environment production
deploy-standard.sh --module-root ../../sdkwork-api-cloud-gateway --environment production --host local

# 2. Only then cut over production.
deploy-standard.sh --module-root ../../sdkwork-api-cloud-gateway \
    --environment production --host ssh://ubuntu@api.birdcoder.com \
    --domain api.birdcoder.com --yes

# 3. A new OEM customer on a new server.
deploy-standard.sh --module-root . --environment production \
    --host ssh://ops@10.0.0.9 --oem-domain acme.com --yes
```

`deploy-assess.sh --json` emits the same checks for CI.

## Why deployments used to take so long

Measured on the reference workspace for `sdkwork-api-cloud-gateway` 0.1.170
(Linux x86_64, Docker 29.7.2, ~6.1 MB/s uplink to the production host). Numbers
marked *estimated* are derived from the measured ones; the rest are observed.

| Stage | Before | After | What it actually is |
| --- | --- | --- | --- |
| Cargo release link, cold | 13 m 38 s | — | full workspace compile of a ~500 MB binary |
| Cargo release link, warm target dir | — | 4 m 03 s | only the changed crates relink |
| Container image build | 6 m 49 s | 3 m 59 s | `RUN chown -R` over the whole 600 MB install root |
| Image on disk | 2.81 GB | 1.44 GB | the `chown -R` layer duplicated the tree |
| Bundle `image.tar.gz` (gzip) | 48 s / 587 MB | 30 s / 309 MB | gzip of the image |
| Upload at 6.1 MB/s | 96 s | 51 s | the whole tarball, every time |
| Target `docker load` | ~120 s *est.* | ~60 s *est.* | gunzip + unpack on the target |
| `compose up` + migrations + seeds | ~120 s | ~120 s | 13 501 plugins, a 75 MB seed file |

A deploy after a source change went from roughly **23 minutes to 11**, and a
deploy with no source change (image already on the target, which is what most
"just restart it" runs are) is about **2 minutes** because the upload and load
are both skipped.

Four root causes, each now removed by a specific change:

1. **Rebuilding when nothing changed.** The bundle packager short-circuits on
   *tag existence*, so a rebuild that only produced `:local` left the release
   tag pointing at the previous build — the bundle silently shipped stale code,
   and the failure was then blamed on the next stage. `deploy-standard.sh`
   compares image **ids**, retags, and refuses to package when they differ.
2. **`chown -R` over the install root.** Recursive `chown` rewrites ownership
   metadata for every file, including the 500 MB binary, and materializes a
   second layer that duplicates the whole tree (2.81 GB → 1.44 GB).
   `COPY --chown=sdkwork:sdkwork` gives the files the right owner as they land.
3. **Uploading the image unconditionally.** When the target already holds the
   exact image, both the transfer and the load are pure waste. The assessment
   reports this as `T05` and the driver skips both.
4. **Calling `docker compose up` a success.** The gateway bootstraps migrations
   and seeds *after* the container starts, so a broken seed or a route collision
   appears as a restart loop minutes later, after the expensive stages have been
   paid for again. The health gate waits for `/readyz` and checks the running
   image tag and restart count; a failure rolls back to the previously running
   tag automatically.

A fifth cause is not a duration problem but a *repeat* problem: when bootstrap
fails, every retry re-runs the whole bootstrap, so one broken migration can turn
into a dozen identical attempts. Failing fast in the preflight, and gating on
`/readyz`, is what stops that loop.

## Stage timings are printed, not guessed

`deploy-standard.sh` prints a per-stage timing table at the end of every run.
That is deliberate: the question "why did that take 20 minutes" should be
answered by the run's own output, not by a new investigation.

## Exit codes

`deploy-assess.sh`: `0` OK · `3` WARN · `4` BLOCK · `64` usage.
`deploy-standard.sh`: `0` deployed and healthy · `4` blocked by preflight ·
`5` deploy failed (rolled back) · `6` deployed, health gate failed, and rollback
also failed · `64` usage.

## Overriding the duration model

The assessment's ETA uses the measured constants above. Override them per host:

```sh
UPLOAD_BYTES_PER_SECOND=12000000 deploy-assess.sh ...
COLD_RELEASE_LINK_SECONDS=300 WARM_RELEASE_LINK_SECONDS=60 deploy-assess.sh ...
```

## Known limits

- `deploy-standard.sh --host local` runs the module entrypoint against the local
  Docker daemon; the entrypoint's own `--host` vocabulary is `wsl` or
  `ssh://…`. Use `--host local` for parity runs and `ssh://` for remote hosts.
- The ETA models the upload, load, and deploy stages. A source change pays the
  cargo link and image build *before* the assessment can run, which is why those
  two are reported separately rather than folded into the total.
- `--oem-domain <domain>` resolves the binding by its primary domain and never writes it back;
  writing anchors belongs to the registrar (`APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`
  §14.3).
