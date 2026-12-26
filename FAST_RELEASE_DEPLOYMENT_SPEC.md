# Fast Release And Deployment Standard

- Version: 1.0
- Scope: one-shot production release, preflight, immutable image build, bundle packaging, local production-parity verification, remote deployment, rollback-safe database checks, and release evidence
- Related: `RELEASE_SPEC.md`, `DEPLOYMENT_SPEC.md`, `OEM_DEPLOYMENT_SPEC.md`, `DOCKER_SPEC.md`, `MODULE_BIN_SPEC.md`, `OPERATIONS_SPEC.md`, `MIGRATION_SPEC.md`, `DATABASE_SPEC.md`, `QUALITY_GATE_SPEC.md`, `TEST_SPEC.md`, `ROLLBACK_RESTRICTION_SPEC.md`

This standard turns a production release into one bounded pipeline. It exists
because rerunning the same build or deployment while separately discovering
dependency, migration, schema, and environment faults is slow, obscures the
source identity, and can extend downtime. This standard narrows release
execution; it does not waive any security, migration, testing, or deployment
requirement in the related standards.

## 1. Invariants

Rules:

- A release request names exactly one environment, version, source snapshot,
  OEM domain, and artifact identity. A production request `MUST NOT` execute or
  deploy a development, test, staging, or demo implementation.
- One release attempt has one dependency-sync pass, one fast preflight, one
  immutable image build, one bundle package, one local parity verification, and
  one remote deployment. Repeating a command for the same healthy immutable
  release is a verified no-op.
- Release identity `MUST` be committed and pushed before packaging. A
  production artifact `MUST NOT` contain uncommitted source or an unpushed
  release commit.
- Once an image tag is published or handed to deployment, it is immutable. A
  post-build source, dependency, configuration, migration, or packaging change
  requires a new version; it `MUST NOT` retag, overwrite, or reuse the old tag.
- Problems are fixed before the next phase. A defect is fixed forward according
  to `ROLLBACK_RESTRICTION_SPEC.md`; version-control history is not rewound.
- The release operator `MUST NOT` start a full workspace build while a fast
  unit, contract, schema, freshness, or migration gate is failing. Full
  merge-ready suites remain merge and CI authorities and do not replace the
  fast release preflight.

## 2. One-Shot Pipeline

Every production release follows these phases in order.

| Phase | Required action | Exit condition |
| --- | --- | --- |
| 0. Resolve | Resolve environment, OEM, version, source commits, target host, production database identity, public domains, and release command. | Every identity is explicit and unambiguous. |
| 1. Sync once | Update the application and each declared dependency once using their repository authority. Preserve unrelated dirty sibling work. Commit and push every release-affecting change. | Application and declared dependencies are clean, on `main`, and exactly at their audited remote heads. |
| 2. Fast gate | Run the repository's fast release preflight, fast unit tests and schema/API contract checks, the readiness checker below, and a production migration-ledger comparison. | All fast gates pass before any image build. |
| 3. Build once | Build one immutable image from the frozen source snapshot in a new process-unique staging directory with source timestamps normalized and the canonical OEM Cargo target directory. | Image tag, version, OEM identity, digest, and metadata are recorded and verified. |
| 4. Package once | Create a fresh domain-isolated install bundle from the verified image. | Bundle manifest and checksum bind the same image digest; no rebuild occurs. |
| 5. Local parity | Deploy exactly that image and bundle into an isolated local production-parity project using the production database role/name, verifying an upgrade and, when baselines changed, a fresh empty-database baseline install. | Health, readiness, migrations, logs, runtime configuration, and schema ownership/duplication gates pass. |
| 6. Deploy remote | Run the production deploy entrypoint with the resolved host, OEM, version, dependency mode, and immutable image. Use a preflight dry-run first and explicit production confirmation. | Remote loads/reuses the exact image digest, backs up controls, recreates the service without replacing healthy dependencies, and passes health/readiness. |
| 7. Verify | Verify image digest, restart count, logs, service processes, public domains, Nginx configuration, database schema, and backup policy. | Evidence is complete and the requested production service is healthy. |

Rules:

- Phase 2 is intentionally fast. It `MUST` be one narrow, fail-closed invocation
  or one bounded aggregate; it `MUST NOT` expand into a full Rust workspace
  build, complete multi-feature compile, or every platform packaging matrix.
- A slow failure discovered in phase 2 is fixed and verified there. The
  pipeline does not “build once to find out.”
- Phase 3 starts only after the clean/pushed identity and database gates pass.
- Phase 4 consumes the phase-3 image. Running the image builder again is a
  contract violation unless the previous image was never produced or its
  identity verification failed.
- Phase 5 is a deployment gate, not a substitute for unit tests. It catches
  packaged migrations, runtime configuration, startup ordering, and
  production-database compatibility that unit tests cannot prove.
- Phase 6 uses `bin/` release/deploy entrypoints. Raw image builds, Compose
  mutations, and hand-edited deployed bundles are forbidden by
  `MODULE_BIN_SPEC.md` and `DOCKER_SPEC.md`.

## 3. Fast Failure Budget

Rules:

- A deterministic gate failure stops the pipeline at that phase. The operator
  diagnoses the reported invariant, applies one narrow fix, commits and pushes
  it, bumps the version when a prior immutable artifact was produced, and
  resumes only at the first invalidated phase.
- The same failure class `MUST NOT` be retried repeatedly with unchanged
  evidence. A second failure after the one allowed repair requires an explicit
  decision and a revised root-cause hypothesis before further edits.
- Test, lint, schema, migration, checksum, health, and readiness commands are
  not retried as transient failures. Only bounded, jittered retries for
  genuinely transient transport operations are allowed.
- Documentation-only or unrelated test changes made after phase 3 do not
  invalidate an immutable artifact. Any change to packaged source,
  configuration, dependency lock input, migration, baseline, or build recipe
  invalidates it.
- An automatic deploy loop, unbounded “fix and redeploy” loop, or repeated
  packaging under one version is forbidden.

## 4. Dependency And Source Freeze

Rules:

- Synchronize dependencies once from their declared branch and repository
  authority. Do not fetch or switch individual dependencies again during
  packaging or deployment.
- Record the application commit and every dependency commit at the freeze
  point. The built image `MUST` be attributable to that recorded snapshot.
- Unrelated sibling work is preserved. Cleanliness applies to the application
  and its declared release dependencies, not by discarding other workspace
  changes.
- Release metadata `currentVersion`, package version, workflow default version,
  and versioned artifact paths `MUST` agree. The checker in section 8 enforces
  this before packaging.

## 5. Immutable Build And Packaging

Rules:

- Every build invocation `MUST` allocate a new process-unique staging directory.
  It `MUST NOT` copy into or package over a previous staging directory.
- Packaging `MUST NOT` preserve source filesystem timestamps. Use normalized
  archive/image timestamps or reproducible timestamp normalization; do not use
  timestamp-preserving copy/archive behavior for release content.
- For OEM hosting, `CARGO_TARGET_DIR` `MUST` be explicitly
  `/home/<OEM-domain>/cargo-target`. Do not use the repository default target
  directory or a temporary directory that causes sandbox ownership errors.
- The OEM domain is a mandatory input to image build, bundle packaging, local
  parity, and remote deployment. It `MUST NOT` be inferred from a prior
  materialized environment file.
- The image build records full image reference, immutable digest, build source
  identity, OEM binding digest, version, and platform. The install bundle
  records the same digest and its own SHA-256.
- If a target already holds an image under the requested immutable tag, its
  image ID `MUST` match the locally verified image ID before the archive may be
  omitted. Tag name alone is not proof of identity.

## 6. Database And Schema Safety

### 6.1 Historical migration immutability

Rules:

- A migration that has been introduced in repository history is immutable.
  Current bytes `MUST` match the bytes that first introduced that migration.
  Editing an applied migration to repair fresh-install behavior changes its
  checksum and breaks production upgrades.
- Fresh-install schema safety repairs belong in the consolidated baseline or a
  new forward migration. They `MUST NOT` rewrite an existing checksum-covered
  migration.
- The production database migration ledger is authority for applied migration
  versions and checksums during a production release. Export only module id,
  version, and checksum into ephemeral secret-free evidence and compare it
  before the image build.
- A missing current migration file is permitted only when the module's
  consolidated baseline has been executed successfully on an empty database
  and proven to contain the removed migration's end state.

### 6.2 Fresh baseline completeness

Rules:

- When a baseline or any authoritative PostgreSQL schema changes, execute the
  consolidated baseline against an empty isolated PostgreSQL instance using
  the exact production database name and schema role. A unit that only scans
  SQL text does not satisfy this gate.
- The local upgrade-parity instance must mirror the production migration
  ledger, including applied versions and checksums. A stale local ledger is
  test evidence and cannot be cited as production parity until aligned.
- Upgrade-parity startup uses the production database name, an isolated local
  network/volume/project, and seed-on-boot disabled unless the phase is
  explicitly testing seeds. It `MUST NOT` point at or mutate the real
  production database.
- Every business table `MUST` reside in the selected schema. A table name
  appearing in more than one non-system schema is a release blocker.
- If the local parity database has diverged from the production migration
  ledger, repair or recreate only the isolated test database. Never rewrite
  production migration history to match a test database.

## 7. Local And Remote Deployment

### 7.1 Local parity

Rules:

- Verify the exact image digest intended for production, not merely the same
  tag. Use the production database name and schema role on isolated storage.
- Verify `/healthz`, `/readyz`, container health, restart count, startup logs,
  migration completion, and schema ownership/duplication before remote sync.
- A local checksum mismatch, missing migration, startup error, or unhealthy
  process blocks remote deployment. Do not transfer an unverified bundle.

### 7.2 Production deployment

Rules:

- Passwordless SSH uses the operator-selected host and verifies host identity.
  Secrets are not placed in command arguments or logs.
- Run a production dry-run when the target/command is not already proven by the
  same immutable release, then execute the production mutation with explicit
  confirmation.
- The pre-deployment backup contains Docker installer/control packages only.
  It excludes databases, database dumps, Redis snapshots, and application
  volumes, and retains only the newest five installer packages.
- Prefer bundle `upgrade`. Do not stop or recreate healthy external database,
  cache, or RPC dependencies when their image and configuration did not
  change. Recreate the minimum affected service and retain its restart policy.
- Service feasibility and readiness are continuous gates. A failed candidate
  must not be left in a restart loop; forward-fix or an explicitly authorized
  rollback follows the owning operations and rollback standards.

### 7.3 Public domains

Rules:

- Every domain requested for the deployed application `MUST` appear in the
  public edge configuration and resolve to the deployed edge. The release
  verifies TLS, `/healthz`, and `/readyz` for every requested domain.
- When an operator workstation or sandbox uses synthetic DNS/proxy routing
  that blocks a domain, verify from the deployment host against the domain's
  real public address and record the workstation limitation separately. A
  sandbox-only routing failure is not waived, but it is not misdiagnosed as an
  Nginx or certificate failure when server-side public-edge verification
  passes.
- Nginx/webserver configuration syntax `MUST` pass after any edge change.
  Public proxying must preserve the requested host and forward to the deployed
  gateway, not to another environment.

## 8. Mechanical Readiness Gate

Before phase 3, run:

```bash
node ../sdkwork-specs/tools/check-fast-release-readiness.mjs \
  --root . \
  --oem-domain <OEM-domain> \
  --production-ledger <production-ledger.json>
```

The checker is read-only and verifies:

- application release version consistency;
- clean `main` at `origin/main` for the application and declared dependencies;
- current migration checksums against exported production ledger rows;
- historical migration bytes against the commit that first introduced each
  migration when no production ledger is supplied;
- the explicit OEM Cargo target directory.

Use `--allow-dirty` or `--allow-unpushed` only for local diagnosis. Their use is
in release evidence and forbids proceeding to production packaging.

The checker complements, and does not replace:

- fast unit and schema/contract tests from repository scripts;
- `tools/verify-database-initialization-state.mjs` and database standard gates;
- an executed empty-database baseline test for changed baselines;
- local upgrade parity and remote health verification.

The tool `MUST` have unit tests for version drift, dirty/unpushed source,
historical migration mutation, ledger mismatch, and a valid release snapshot.

## 9. Release Evidence

The release record or command transcript `MUST` contain:

- environment, OEM domain, version, source commits, target host, and root cause
  of any repair made during the release;
- fast preflight duration and pass/fail result;
- image reference, immutable digest, bundle SHA-256, and local/remote image
  identity comparison;
- local parity database name, isolated project identity, health/readiness,
  migration result, startup error scan, and schema duplication result;
- dry-run plan, installer-only backup path and retained count;
- remote process status, image digest, restart count, startup log scan,
  `/healthz`, `/readyz`, Nginx result, public-domain results, and production
  schema result;
- whether repeat execution was a verified no-op.

Evidence must not include credentials, database dumps, tokens, private keys, or
raw production data.

## 10. Acceptance Checklist

- [ ] Exactly the requested production environment and OEM were resolved.
- [ ] Dependencies were synchronized once; application and declared
  dependencies are clean, committed, pushed, and frozen.
- [ ] Fast unit/schema contracts and the readiness checker passed before build.
- [ ] Historical migrations, production ledger checksums, and changed
  baselines passed their database gates.
- [ ] One immutable image was built from a new staging directory without
  preserved timestamps and with `/home/<OEM>/cargo-target`.
- [ ] One bundle was packaged from that image and the digests match.
- [ ] The exact image started locally with the production database identity on
  isolated storage and passed health, readiness, logs, migrations, and schema.
- [ ] The production backup contains installer controls only and retains at
  most five packages.
- [ ] Remote deployment used the owning `bin/` entrypoint, kept healthy
  dependencies intact, and passed process, health, readiness, domain, Nginx,
  and schema verification.
- [ ] No repeated build or unbounded fix/deploy loop occurred.
- [ ] Any code or standard change was committed and pushed.
