# Package Publish Standard

- Version: 1.1
- Scope: dynamic discovery and publishing of SDK consumer packages and React component libraries to npm, workspace dependency closure, tarball validation, auth isolation, and post-publish verification
- Related: `RELEASE_SPEC.md` §2/§4, `SDK_DOCUMENTATION_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, `SDK_PACKAGE_NAMING_SPEC.md`, `SDK_MANIFEST_SPEC.md`, `PNPM_WORKSPACE_DEPENDENCY_SPEC.md`, `DEPENDENCY_MANAGEMENT_SPEC.md`, `SUPPLY_CHAIN_SECURITY_SPEC.md`, `UI_ARCHITECTURE_SPEC.md`, `COMPONENT_SPEC.md`, `APP_PC_REACT_UI_SPEC.md`, `APP_MOBILE_REACT_UI_SPEC.md`

This standard defines how SDKWork SDK packages and React component libraries are discovered, validated, ordered, and published to npm so that **local workspace development and remote installs on any machine/directory behave identically**.

## 1. Authority And Tools

| Concern | Authority |
| --- | --- |
| SDK consumer vs transport naming | `SDK_PACKAGE_NAMING_SPEC.md` §1 |
| SDK family metadata | `SDK_MANIFEST_SPEC.md` |
| Local workspace protocol and sibling layout | `PNPM_WORKSPACE_DEPENDENCY_SPEC.md` |
| Release evidence and immutable versions | `RELEASE_SPEC.md` §3/§4 |
| Publish discovery, dependency closure, tarball validation, npm auth | This standard |

Canonical entrypoints:

```bash
node bin/publish-all-packages.mjs [options]     # SDKs + React components + closure
node bin/publish-all-sdks.mjs [options]         # default --scope sdk (use publish-all-packages for all)
node sdkwork-specs/tools/publish-sdk.mjs [options]
pnpm release:package:publish -- [options]       # from sdkwork-specs/
```

Tools live in `sdkwork-specs/tools/lib/sdk-publish/`:

| Module | Responsibility |
| --- | --- |
| `discover-publishable-sdks.mjs` | SDK families under `sdks/` and `apps/*/sdks/` |
| `discover-publishable-components.mjs` | React component libraries |
| `publish-plan.mjs` | Workspace package index, dependency closure, ordering |
| `auto-version.mjs` | Shared unpublished-version selection policy |
| `composed-release.mjs` | Release build for source-first composed SDK packages |
| `publishers/typescript.mjs` | pack → validate → publish → verify |
| `registry.mjs` / `semver.mjs` | Registry probes and range checks |
| `tar.mjs` | Tarball inspection |
| `sdkwork-specs/tools/sync-sdk-versions.mjs` | Generation-side consumer version synchronization |

## 2. Dynamic Discovery (New And Deleted Modules)

Discovery is **filesystem-driven and stateless**. No hand-maintained package list, workspace registry, or consumer file may gate publishing.

Rules:

- The workspace root is scanned for every repository directory (`listWorkspaceRepos`). A newly added repository/package is picked up on the next run with no code or config change.
- A deleted repository/package disappears from discovery automatically; publish reports must never reference paths that no longer exist.
- Hidden directories (`.*`), `node_modules`, `dist`, `build`, `out`, `coverage`, `target`, `vendor`, `third_party` are never scanned.
- Repository selection (`--repo`, `--filter`), repeatable family selection (`--family`), exact package selection (`--package` / `--packages`), scope (`--scope`) and language selection (`--language`) only narrow the discovered set; they never define it. Values inside one selector category form a union and categories intersect. For example `--package @sdkwork/a,@sdkwork/b` publishes both named packages, while `--repo sdkwork-ui --package @sdkwork/ui-pc-react` publishes only that package. An unmatched `--package` or `--family` value is a hard error before any build.
- The same npm package name discovered more than once is published once, preferring the copy owned by `sdk-manifest.json#sdkOwner`, then the public (non-private) copy.
- Generated transport packages (`*-generated-typescript`, `generated/server-openapi/**`) are never publishable (`SDK_PACKAGE_NAMING_SPEC.md` §1.1).

## 3. Publishable Package Classes

Three classes exist. Each discovered item carries a `kind` used in logs and reports.

| Kind | Definition | Location rule |
| --- | --- | --- |
| `sdk` | SDK consumer package declared by an SDK family manifest | `<repo>/sdks/<family>/<lang>` or `<repo>/apps/<app>/sdks/<family>/<lang>` |
| `component` | React component library | `<repo>/<pkg>` or `<repo>/packages/<pkg>` |
| `dependency` | Publishable workspace library needed at runtime by a selected `sdk`/`component` | Discovered by package name, anywhere in the workspace |

### 3.1 React component library rules

A package is a publishable React component library when **all** hold:

1. `package.json#name` is scoped `@sdkwork/*`.
2. It is not `private: true`.
3. It exposes an entry (`exports`, `main`, or `module`).
4. It declares `react` and/or `react-dom` in `peerDependencies`, or carries a `react` token in its package name together with a React runtime dependency.
5. Its directory is a workspace library package at a canonical library location:
   - `<repo>/<pkg>`,
   - `<repo>/packages/**/<pkg>` (grouped package trees), or
   - `<repo>/<workspace-container>/packages/**/<pkg>` (nested monorepo containers such as an app shell package owning feature component packages).
6. It is not under `apps/`, `sdks/`, `plugins/`, `services/`, `deployments/`, `examples/`, `tests/`, `scripts/`, `bin/`, `docs/`, `etc/`, `config/`. Application-internal component packages stay private and are never auto-published.

Rules:

- Nested feature packages inside a workspace container (for example `<repo>/<app>-pc-react/packages/<feature>`) are discovered like top-level component libraries. If a nested package is **not** independently consumable (it depends on `private: true` runtime packages, has no build output, or ships unbuildable sources), it `MUST` set `private: true`. This is the only supported opt-out: a non-private nested package with a private runtime dependency fails the publish plan before any build or upload.
- `react` and `react-dom` `MUST` be `peerDependencies`, never `dependencies` (duplicate React copies break hooks at consumer runtime).
- Publishable packages `MUST` ship built JavaScript: `main`/`module`/`types`/`exports` `MUST` point at files under `dist/` that are included in the tarball (`files`), and `exports` targets `MUST NOT` be `src/*.ts`/`.tsx`. A consumer with no bundler (`node --input-type=module -e "await import('<pkg>')"`, `require('<pkg>')`) `MUST` be able to import the root entry and every exported subpath, so each public subpath needs its own compiled JS entry (a root-only bundle does not satisfy subpath exports) and the build `MUST` keep module boundaries (preserved modules rather than one re-bundled chunk per entry) so shared runtime state stays a single instance across root and subpath imports. Preflight rejects tarballs whose entry points resolve to TypeScript sources.
- Emitted declaration files `MUST` carry explicit runtime extensions on every relative specifier (`export * from './env/index.js'`, `import { X } from '../internal/contracts.js'`). `tsc` emits extensionless relative imports, which are unresolvable under `moduleResolution: nodenext`/`node16` in a `type: module` package, making `export *` collapse to an empty module and stripping every root type. Builds that emit `.d.ts` `MUST` normalize these specifiers before packing, and the published package `MUST` type-check from a consumer project under both `nodenext` and `bundler` resolution.
- A build `MUST NOT` leave compiled JS/`.d.ts` artifacts next to `src/**/*.ts`. Bundlers resolve a stray `src/.../index.js` before `src/.../index.ts`, silently shadowing the real source and producing duplicate `index2` chunks in `dist/`. Build scripts `MUST` remove stray emit artifacts from `src/` before bundling.
- A source-first composed SDK (`src/` or `composed/` entrypoints) MUST be prepared by the canonical release build before packing: emit JS and declarations under `dist/`, compile or copy and normalize the generated transport runtime under `dist/` so the package has no runtime dependency on workspace `generated/**` sources, point the packed package entrypoints only at `dist/`, and ship only built files. The source `package.json` and development entrypoints MUST be restored after `pnpm pack`.
- A component library that is still local-only `MUST` stay `private: true`; removing `private` is the explicit opt-in to npm publication.
- A publishable React component library MUST satisfy `COMPONENT_DOCUMENTATION_SPEC.md`: a README with the required SDKWork Documentation Contract headings and usage example, exactly one generated package metadata block with a current fingerprint, and `specs/component.spec.json` whose `component.name` and `component.version` mirror `package.json`. `check-component-docs-standard.mjs` is a mandatory pre-publish gate; a component whose generated block or component spec is stale MUST NOT be published.
- Libraries referenced only by their own repository (for example a Vite build plugin) `MUST` list that dependency under `devDependencies`, not `dependencies`, when it must not be installed by consumers.

## 4. Dependency Contract: Local Workspace vs Published npm

Every package must be correct in both contexts.

### 4.0 Local Development And Third-Party npm Consumption Modes

Every publishable SDK package MUST maintain two projections of the same public contract:

| Aspect | Local workspace development | Third-party npm consumption |
| --- | --- | --- |
| Package manifest | `main`/`module`/`types`/`exports` point at existing `src`/`composed` TypeScript or prebuilt `dist` files as declared by the repository | The tarball manifest points only at built `dist` JavaScript and declarations; no TypeScript source entrypoint exists |
| Dependencies | `workspace:*`, `workspace:^`, `catalog:`, or concrete semver may be used according to the local dependency protocol | `workspace:`, `catalog:`, `file:`, `link:`, `portal:`, and `patch:` are forbidden; runtime dependencies are concrete registry ranges available to third-party npm |
| Build | Repository generation, local typecheck/build, and tests run against workspace sources; no publish is required | The release build is mandatory before pack; generated transport runtime is compiled or copied under `dist`, module boundaries and exported subpaths are preserved |
| Shipped files | `src`, `composed`, `generated`, and `dist` inputs may coexist | Only `dist` plus documentation/license and declared package metadata are shipped; source and generator trees are excluded |
| Verification | Local entry targets exist; the owning repository typecheck/tests import the package through workspace resolution | A clean temporary `npm install` from the tarball or registry imports the root and every exported subpath; declarations resolve under `nodenext` and `bundler`; registry visibility is verified |

Rules:

- Local development MUST NOT require a prior npm publication. Third-party npm consumption MUST NOT require pnpm workspace membership, sibling checkouts, or generated source trees inside the consuming repository.
- The two projections MUST keep the same package name, public exports, subpaths, TypeScript public names, and runtime behavior. Only entry target locations and dependency specifiers may differ.
- The release transition MUST be deterministic and non-destructive: build into owned `dist` output, stage the release manifest only for packing, and restore the source manifest and development entrypoints after `pnpm pack`, whether packing succeeds or fails.
- These dual-mode differences are normative checks (`check-sdk-dual-mode.mjs`) and publish gates, not optional conventions. A package that works only in the workspace or only after a partial build MUST NOT be published.

### 4.1 Local development

- Repository-root `pnpm-workspace.yaml` is the single owner of workspace membership and `catalog:` entries; a repository with TypeScript/React packages `MUST` own exactly one (no nested `pnpm-workspace.yaml`; the lockfile also lives at the repository root).
- SDKWork sibling packages are declared `workspace:*` (or `workspace:^`) in `dependencies`/`devDependencies`/`peerDependencies`; third-party versions come from `catalog:` or explicit ranges (`PNPM_WORKSPACE_DEPENDENCY_SPEC.md` §2).
- Every `workspace:` and `catalog:` specifier `MUST` resolve from a real workspace member; manual symlinks under `node_modules` are not an acceptable substitute for workspace membership.
- Build-script approval (`allowBuilds`) is recorded in the repository-root `pnpm-workspace.yaml`, not passed ad hoc.
- Source imports `MUST` use package specifiers (`@sdkwork/...`) for cross-package references, never relative paths that escape the package root. A relative import that leaves the package directory cannot resolve from a published tarball and therefore must be rewritten to a package specifier before publishing.

### 4.2 Published package

`pnpm pack` rewrites `workspace:*` / `workspace:^` to the referenced local version and resolves `catalog:` ranges. The published tarball therefore `MUST` satisfy:

- No `workspace:`, `catalog:`, `file:`, `link:`, `portal:`, `patch:`, `git+`, `github:` specifier remains in `dependencies`, `peerDependencies`, or `optionalDependencies`.
- Every runtime `@sdkwork/*` dependency is either:
  - published on npm at a version satisfying the declared range, or
  - included in the same publish plan and published **before** its dependents.
- A runtime dependency on a `private: true` or non-existent workspace package is a hard failure. Such a dependency `MUST` be moved to `devDependencies` (build/test-only) or the dependency itself made publishable.
- `peerDependencies` on host singletons (`react`, `react-dom`, `react-hook-form`, `i18next`, `react-i18next`, `react-router`) are not installed by the library; consumers provide them.
- Local-only or absolute-path links are forbidden, so a published package installs identically from any working directory or machine.

### 4.3 Dependency form matrix (local vs remote)

| Declaration in `package.json` | Local workspace behaviour | `pnpm pack` output | Published npm behaviour | Verdict |
| --- | --- | --- | --- | --- |
| `workspace:*` / `workspace:^` to a publishable sibling | Linked to the sibling workspace package | Rewritten to exact / `^` sibling version | Installed from registry; closure publishes sibling first | Allowed (default for SDKWork siblings) |
| `workspace:*` to a `private: true` sibling in `dependencies` | Works locally | Version leaked but sibling not on npm | Install fails for every consumer | Forbidden — move to `devDependencies` or make the sibling publishable |
| `catalog:` (third-party) | Resolved from repository-root `pnpm-workspace.yaml#catalog` | Resolved to the catalog range | Installed from npm by range | Allowed |
| `file:../...`, `link:...`, `portal:...` | Relative/filesystem link | Not rewritten | Broken on any other machine/directory | Forbidden in runtime/peer/optional dependency sections |
| Concrete semver `@sdkwork/foo: ^1.2.3` | Resolved from registry (or workspace link) | Unchanged | Installed from registry | Allowed only when preflight confirms a satisfying version exists on npm |
| `peerDependencies` on React/host singletons | Provided by host app | Unchanged | Provided by consumer (npm auto-installs where applicable) | Required for `react` / `react-dom`; never in `dependencies` |
| Relative source import crossing package/repo boundary | Resolves on that one machine only | File path/import points outside tarball | Build or runtime failure | Forbidden — use `@sdkwork/<pkg>` package specifier |

The tool enforces the published-side rows twice: `publish-plan.mjs` rejects private/missing workspace runtime dependencies before any build, and `validateArtifact` re-checks the packed tarball for leaked `workspace:` / `catalog:` / `file:` / relative / non-registry specifiers, duplicate React runtime dependencies, missing entry files, and unpublished runtime dependencies.

### 4.4 Dependency closure and ordering

- Selected `sdk`/`component` items are expanded with the transitive runtime `@sdkwork/*` workspace dependencies (`dependencies` + `optionalDependencies`). Concrete version dependencies are left to registry resolution.
- Closure packages are published as `kind: dependency` and `MUST` be publishable themselves.
- The plan is topologically ordered so dependencies precede dependents. A dependency cycle aborts the run before any build or publish.
- Closure packages whose current version already exists on npm are skipped like any other package.

## 5. Publish Pipeline

For each planned package, in order:

1. **Workspace release gates** — before the package loop, validate the SDK documentation set with `check-sdk-docs-standard.mjs`. If it reports stale or missing documentation, run `sync-sdk-docs.mjs --apply`, revalidate, and abort the publish when errors remain. Then validate React component documentation with `check-component-docs-standard.mjs`; on stale or incomplete component docs run `sync-component-docs.mjs --apply`, revalidate, and abort on remaining errors. Documentation MUST be current before any package is built. Then run `check-sdk-dual-mode.mjs` to verify that every publishable SDK has working local development entrypoints and a release manifest that targets built `dist` output without workspace paths. Then run `check-sdk-facade-contract.mjs` to verify that every facade import/re-export from a generated transport resolves to a real generated export; stale client or config names (for example `SdkworkClient` where the generator now emits `SdkworkCustomClient`) are a publish blocker because they pass install/declaration checks but fail at ESM import time. Finally run `check-sdk-standard.mjs` unless `--skip-standard-check` is explicit. `--skip-facade-contract` skips only the facade gate. `--dry-run` skips all workspace gates.
2. **Preflight checks** — apply the version policy (§7), pre-release gate (`--allow-pre-release`), credentials, and remote-version probe. Registry probes abort after 15 s. Under automatic versioning an inconclusive probe fails closed because a safe unpublished version cannot be selected. `--dry-run` performs discovery, dependency ordering, version selection probes, and reports the planned version without writing `package.json` or publishing.
3. **Build** — source-first composed SDKs use the canonical composed release build during packaging; packages that already target built `dist` run `pnpm run build` when declared (`--skip-build` bypasses package builds). Release builds MUST emit JavaScript and declarations under `dist` and MUST NOT ship TypeScript entrypoints.
4. **Pack** — `pnpm pack --pack-destination <temp>`; never pack inside the repository. For a source-first composed SDK, temporarily point the package manifest at `dist`, pack, and restore the source manifest even when packing fails.
5. **Declaration normalization** — before validation, every `.d.ts` inside the packed tarball has its extensionless relative specifiers rewritten to the emitted runtime file (`./env/index` → `./env/index.js`, `../internal/contracts` → `../internal/contracts.js`, `import('..')` → `import('../index.js')`). Specifiers that resolve to no `.d.ts`/`.ts` file in the tarball are left untouched and rejected by the next step. Packages may also normalize their own build output (preferred, so local `dist/` matches what is published).
6. **Tarball validation** — read the packed tarball and reject on any error:
   - tarball name/version matches the detected package;
   - no forbidden protocol or non-registry source in any dependency section (see §4.2);
   - `react` / `react-dom` are not in `dependencies`;
   - every `main` / `module` / `types` / `exports` target resolves to a file inside the tarball (wildcards must match at least one file);
   - every runtime `@sdkwork/*` dependency is available on npm at a satisfying version or planned earlier in this run;
   - entry targets resolve to built JavaScript, not TypeScript sources (§3.1);
   - no shipped `.d.ts` file contains an extensionless relative specifier (§3.1).
7. **Publish** — `npm publish <tarball> --access <access> --tag <tag> --registry https://registry.npmjs.org/`.
8. **Registry verification** — poll the registry until the published version is visible (fresh probe with a cache-busting query, never a cached 404). The npm registry is eventually consistent: visibility may lag several minutes after `npm publish` exits 0, so verification waits up to ~6 minutes before reporting failure. With `--defer-verification`, uploads finish first and the batch is verified afterward with bounded concurrency (at most six workers); every pending entry still receives the same visibility and optional install proof before the run can report success.
9. **Install and consumer verification** (optional `--verify-install`) — `npm install <name>@<version>` in an empty temporary directory with a clean npmrc and `--prefer-online`; the installed version must match. Because different registry replicas can disagree, propagation-shaped `E404` / `is not in this registry` / `ETARGET` ("No matching version found") results are retried (up to ~5 minutes) before failing; any other install error fails immediately and is never masked. After installation, import the package root and every exported JS subpath (both `import` and `require` conditions; CSS/JSON/non-JS assets and wildcard patterns are skipped). For React component libraries, additionally generate a TypeScript consumer that imports every exported JS subpath and type-check it with the workspace TypeScript compiler under both `NodeNext` and `Bundler` resolution. A missing subpath or declaration failure fails verification.

**Registry propagation rule:** A `failed` entry whose reason is `published but registry verification failed` or `published but install verification failed` where the failure is a registry `404` / `ETARGET` / propagation timeout does **not** mean the upload failed. Re-probe the registry after propagation settles; if the version is present and a fresh `npm install` succeeds, record it as verified (the release evidence must cite the registry version and install result).

Failures are isolated per package; the process exits non-zero when any package fails. No publish step may overwrite an immutable version.

## 6. Credentials And Registry Isolation

- Credentials come from the environment: `NPM_TOKEN` (preferred) or `NODE_AUTH_TOKEN`. Tokens `MUST NEVER` be written to manifests, repository files, or logs.
- When `NPM_TOKEN` is present, the publisher creates a temporary npmrc **outside the repository** and passes it via `--userconfig` and `npm_config_userconfig`, with an explicit `--registry https://registry.npmjs.org/`. A stale `//registry.npmjs.org/:_authToken` in `~/.npmrc` or a mirror default registry `MUST NOT` override the supplied token.
- Publish always targets `https://registry.npmjs.org/`; package-level `publishConfig.registry` is irrelevant to this tool.
- npm rejects tokens that require 2FA without a bypass. The token `MUST` be a granular access token with publish permission for `@sdkwork` (or the whole account) and **Bypass 2FA** enabled, or a classic automation token.
- An E403 response mentioning 2FA `MUST` be reported as a credential configuration defect, not retried.

## 7. Versioning, Idempotency, And Content Drift

- Version resolution has one shared policy in `auto-version.mjs`: an unpublished local version strictly ahead of the registry baseline is published as-is; otherwise the patch component is incremented from the highest local/registry version until an unpublished version is selected. npm versions are immutable and MUST NOT be reused.
- The default policy for selected npm TypeScript SDK and React component packages is `--bump auto`. Every publish run therefore selects the next new release version instead of silently skipping a repeated release. The resolved version is written to the package manifest and built before packing; the source tree is left at the version that was actually published.
- Automatic and explicit `--bump patch|minor|major` increments apply to the selected SDK/component targets. Workspace closure dependencies (`kind: dependency`) keep their local version and publish only when that version is absent from the registry; they are not silently bumped as a side effect of a single-package release. Use `--bump-dependencies` to include closure dependencies in the same auto/explicit bump policy (for example, a full release train that intentionally releases shared foundation libraries).
- `--bump none` (alias `--no-bump`) restores skip-if-published behavior for exact-version releases. Other registries keep skip-if-published behavior under `auto` unless an explicit increment is requested.
- With `--bump auto`, a registry probe failure MUST fail closed because the correct next immutable version cannot be chosen. A successful publication records the selected version and MUST leave it visible in the package manifest; no post-publish local-only bump is performed.
- Version bumps happen before build, pack, validation, and publication. The publish report and registry evidence record the released version.

## 8. CLI Surface And Reports

`node bin/publish-all-packages.mjs` options:

| Option | Meaning |
| --- | --- |
| `--scope all\|sdk\|component` | Package classes to consider (default `all`) |
| `--repo <name[,name]>`, `--filter <prefix>` | Repository selection |
| `--family <stem\|pkg>[,...]` | Repeatable SDK stem/family or component package/directory name selection; comma-separated values form a union |
| `--package <name[,name...]>`, `--packages ...` | Exact npm package name(s) to publish; repeatable and comma-separated. Supports single or multiple package selection across repositories; intersects with scope/repo/family filters |
| `--language <lang\|all>` | Language filter (`component` items are `typescript`) |
| `--list` | Print the discovered plan (classes, versions, paths) |
| `--dry-run` | Discovery + dependency ordering + version probe only |
| `--allow-pre-release` | Permit `0.x` and `-rc`/`-beta` versions |
| `--skip-build`, `--skip-standard-check`, `--skip-facade-contract` | Skip build / SDK standard gate / facade export contract gate |
| `--verify-install` | Fresh `npm install` smoke test after publish |
| `--defer-verification` | Upload the batch first, then verify registry visibility and installs concurrently |
| `--bump <auto\|none\|patch\|minor\|major>`, `--no-bump`, `--bump-dependencies` | Automatic unpublished version selection (default), skip existing versions, or one explicit increment per selected SDK/component. `--bump-dependencies` extends the bump policy to closure dependencies; without it closure dependencies keep their local version and only publish when missing |
| `--tag`, `--access`, `--report <path>` | Dist-tag, scoped access, JSON release evidence |

Reports (`--report`) record run id, mode, summary, and per-package `kind`, package name, version, status, registry, duration, and reason. They are release evidence (`RELEASE_SPEC.md` §4).

Re-verification: `node sdkwork-specs/tools/reverify-publish-report.mjs <report.json>` (or `pnpm release:package:reverify <report.json>` from `sdkwork-specs/`) re-checks every `failed` entry whose reason starts with `published but`, confirms registry visibility and a fresh `npm install`, and updates the report in place (`status: success`, `reason: verified after registry propagation`, `originalReason`, `reverifiedAt`). Use `--registry-only` to skip the install smoke test. Exit code is non-zero if any entry still fails.

## 9. Verification And Tests

```bash
# Plan for the whole workspace (no network side effects)
node bin/publish-all-packages.mjs --list

# Verify local development and npm-consumer projections without publishing
node sdkwork-specs/tools/check-sdk-dual-mode.mjs --workspace .
node sdkwork-specs/tools/check-sdk-facade-contract.mjs --workspace .
node sdkwork-specs/tools/check-sdk-docs-standard.mjs --workspace .
node sdkwork-specs/tools/check-component-docs-standard.mjs --workspace .
node sdkwork-specs/tools/check-sdk-standard.mjs --workspace .

# Validate the plan for SDKs / React components only
node bin/publish-all-packages.mjs --scope component --dry-run

# Select one exact package or several exact packages
node bin/publish-all-packages.mjs --language typescript --package @sdkwork/ui-pc-react --dry-run
node bin/publish-all-packages.mjs --language typescript --package @sdkwork/iam-app-sdk,@sdkwork/ui-pc-react --dry-run

# Full release train including shared closure dependencies
NPM_TOKEN=... node bin/publish-all-packages.mjs --language typescript --bump-dependencies --allow-pre-release --verify-install

# Publish with fresh-install proof
NPM_TOKEN=... node bin/publish-all-packages.mjs --scope all --allow-pre-release --verify-install \
  --report sdkwork-specs/publish-report.json

# Unit tests for discovery, closure, semver, tarball validation
node --test sdkwork-specs/tools/publish-package-flow.test.mjs sdkwork-specs/tools/publish-sdk.test.mjs sdkwork-specs/tools/publish-selection.test.mjs sdkwork-specs/tools/component-docs.test.mjs
```

Rules:

- A publish run `MUST` fail before any build when the plan has closure or cycle errors.
- A package whose tarball validation fails `MUST NOT` be published.
- A publish run `MUST` validate SDK documentation before building or publishing. Stale or incomplete documentation MUST be refreshed and revalidated; unresolved documentation errors abort the run.
- A source-first composed SDK MUST pass the composed release build and produce a tarball with built JavaScript entrypoints before publication.
- Real publication requires the report file and `--verify-install` evidence for any package that another repository consumes.

### npm staged-version residue

The npm registry can accept a normal `npm publish` request and leave that version in an invisible **staged** state: the public package manifest and `npm stage list` do not show it, yet a retry fails with `E409 Conflict — Cannot publish over previously staged version`. This is a registry-side processing defect, not a successful concurrent publish. The TypeScript publisher therefore fails that package immediately with an explicit message instead of reporting it as already published. Recovery is to increase the occupied version's patch level and publish the next patch; never treat a staged version as proof of a public release and never block the train on npm-side cleanup. The release report must list the staged version as failed and the replacement version as its own successful item.

## 10. Package Author Checklist

- [ ] Repository-root `pnpm-workspace.yaml` declares workspace members, catalog entries, and `allowBuilds`; lockfile at repository root.
- [ ] `dependencies` contain only runtime installs; build/test-only workspace links live in `devDependencies`.
- [ ] Runtime `@sdkwork/*` dependencies are either published or publishable (non-private) and resolvable after `pnpm pack`.
- [ ] React libraries declare `react` / `react-dom` in `peerDependencies` only.
- [ ] `exports` / `main` / `types` point at files present in the packed tarball (build before publish).
- [ ] Local workspace entrypoints exist and resolve through the repository toolchain without a registry install; npm tarballs do not require workspace membership or sibling checkouts.
- [ ] SDK documentation is current (`check-sdk-docs-standard.mjs`), the SDK standard gate passes, and every facade import/re-export from a generated transport resolves to a real generated export (`check-sdk-facade-contract.mjs`) before publishing.
- [ ] React component documentation is current (`check-component-docs-standard.mjs`) and `specs/component.spec.json` name/version matches `package.json` before publishing.
- [ ] Source-first composed SDKs ship built `dist` files; no `src/*.ts` entrypoint appears in the tarball.
- [ ] `private: true` on every package that must not be published.
- [ ] `publishConfig.access = public` for scoped public packages.
- [ ] Publish run reports `success` with registry verification; install verification also imports the root and every exported JS subpath, and component libraries type-check declarations under NodeNext and Bundler.
