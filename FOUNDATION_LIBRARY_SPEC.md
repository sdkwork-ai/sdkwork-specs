# SDKWork Foundation Library Module Standard

- Version: 1.0
- Scope: reusable, non-application foundation/common library repositories across programming languages: repository identity and layout, language package matrix, contract and conformance, public API behavior, security, verification, versioning, and release
- Related: `OPEN_LIBS_SPEC.md`, `SDKWORK_WORKSPACE_SPEC.md`, `REPOSITORY_BASELINE_SPEC.md`, `NAMING_SPEC.md`, `DOCUMENTATION_SPEC.md`, `TEST_SPEC.md`, `QUALITY_GATE_SPEC.md`, `GITHUB_WORKFLOW_SPEC.md`, `DEPENDENCY_MANAGEMENT_SPEC.md`, `SECURITY_SPEC.md`, `LOG_SPEC.md`, `RUST_CODE_SPEC.md`, `TYPESCRIPT_CODE_SPEC.md`, `JAVA_CODE_SPEC.md`, `DART_CODE_SPEC.md`

This standard defines the project-module layer for SDKWork foundation libraries: reusable, versioned
packages that implement one cross-cutting capability in several programming languages. Application
standards already govern runnable apps; this standard governs the library repository that apps and
other foundation modules consume. `sdkwork-utils` is the existing reference for the pattern;
`sdkwork-log` is the first library implemented under this standard, embedded at
`sdkwork-log/foundation/`.

`MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` follow RFC 2119 / RFC 8174.

## 1. Scope And Boundaries

Rules:

- A foundation library is a **dedicated reusable package family with no runnable application
  surface**. It implements a capability-neutral or cross-cutting capability for consumers in more
  than one language or runtime family.
- A foundation library has one of two hostings:
  - **Standalone foundation library repository**: the repository root declares
    `repository-kind: shared-package-family` in `README.md` and is organized as a repository-root
    `packages/` family per `SDKWORK_WORKSPACE_SPEC.md` §1.1.2. `sdkwork-utils` is the existing
    example.
  - **Embedded foundation library family**: a `<host>/foundation/` root inside an existing
    SDKWork foundation-module or application repository. The host keeps its own `repository-kind`,
    L1 baseline, git history, license, `.sdkwork/`, CI, and release surfaces; the embedded root
    owns the family's `README.md`, `CHANGELOG.md`, `specs/`, `packages/`, `scripts/`, and `docs/`.
    `sdkwork-log/foundation/` is the first embedded example. An embedded root `MUST NOT` be a
    nested git repository and `MUST NOT` add a second `agent.app.config.json` or application root.
- A standalone foundation library repository `MUST NOT` contain `agent.app.config.json`,
  application roots under `apps/`, API authorities under `apis/`, generated SDK trees under
  `sdks/`, deployable runtime configuration under `etc/`, application deployment bundles, or a
  module `bin/` deployment entrypoint family. Existing foundation repositories are migrated forward
  under the applicable governance record. A library may carry a CI-only `agent.workflow.json` and
  publish scripts in each package's native toolchain.
- An embedded family's host `README.md` and `AGENTS.md` `MUST` index the embedded root, its contract,
  and its verification command. The host's repository-root `packages/` remains governed by its own
  repository kind; an embedded family's packages live only under `foundation/packages/`.
- A foundation library `MUST NOT` depend on an application-specific feature module, application
  route/controller, application store, database schema, or generated app SDK. Application modules
  depend on foundation libraries, never the reverse.
- Capability-specific standards own the behavior of a library's domain (for example `LOG_SPEC.md`
  owns log records, errors, redaction, and diagnostic context packs). This standard owns the
  repository/module form, cross-language parity, package contract, and project quality gates.
- A generated transport SDK, an application, a module-owned service, and a narrow single-language
  helper are not foundation libraries. Do not use this standard to avoid an application or SDK
  standard.
- `sdkwork-open-libs` (third-party open platform clients: OAuth, payment, cloud, messaging,
  storage, webhooks) is a `foundation-dependency` workspace governed by `OPEN_LIBS_SPEC.md`, not
  a cross-language foundation library under this standard. When a repository integrates a third-party
  open platform, apply `OPEN_LIBS_SPEC.md` first.

## 2. Repository Identity And Layout

Rules:

- A standalone repository name `MUST` follow `sdkwork-<library>`, where `<library>` is a concrete
  capability token from `NAMING_SPEC.md`; `common`, `core`, `manager`, `backend`, and generic
  `runtime` are forbidden as the capability token. An embedded family lives at `<host>/foundation/`
  and uses the host's capability token as `<library>`. The approved name is immutable for consumers.
- The standalone repository root `README.md` (or the embedded `foundation/README.md`) `MUST` contain
  the `repository-kind` or `embedded-foundation-library` declaration, a one-paragraph purpose, the
  current version, the authoritative contract path, the fixture path, the agent entry, a package
  matrix, the module/operation summary, the repository layout, verification instructions, license,
  and documentation canon.
- A standalone foundation library repository `MUST` contain the L1 baseline files from
  `REPOSITORY_BASELINE_SPEC.md` and the following foundation-library files:

```text
<repo-root>/
  AGENTS.md
  README.md
  CLAUDE.md
  GEMINI.md
  CODEX.md
  LICENSE
  CHANGELOG.md
  .gitignore
  .sdkwork/README.md
  .sdkwork/.gitignore
  .sdkwork/plugins/README.md
  specs/
    README.md
    <library>.contract.json
    naming.aliases.json
    conformance/
      fixtures.json
      coverage-thresholds.json
  packages/
    sdkwork-<library>-<language>/
      README.md
      <language build manifest(s)>
      <source>
      <tests>
  scripts/
    verify-contract.mjs
    check-modules.mjs
    verify.mjs
    audit-conformance-coverage.mjs
  docs/
    README.md
    product/prd/PRD.md
    architecture/tech/TECH_ARCHITECTURE.md
  agent.workflow.json          # ci-only, when CI uses the shared workflow contract
  .github/workflows/verify.yml
```

- Root `Cargo.toml`, `package.json`, `pnpm-workspace.yaml`, and equivalent build coordination files
  `MAY` exist to build or test the package family. They are not application manifests and `MUST NOT`
  declare `apps/`, `apis/`, `sdks/`, or an application release target.
- An embedded family uses `foundation/` as its family root and places the same `README.md`,
  `CHANGELOG.md`, `specs/`, `packages/`, `scripts/`, `docs/`, and build coordination files there.
  It does not need a second `.git`, `.sdkwork/`, AGENTS/shim set, `LICENSE`, `.github/`, or
  `agent.workflow.json`; the host repository owns those baseline, license, and CI surfaces. A
  nested `.gitignore` MAY exist for build-output scoping. Its contract paths are relative to
  `foundation/`, and package paths are `foundation/packages/sdkwork-<library>-<language>/`.
- `specs/<library>.contract.json` and `specs/conformance/fixtures.json` are the cross-language
  authority. Package READMEs and examples are consumers of that authority and `MUST NOT` diverge
  from it.
- Each package directory `MUST` contain its own `README.md`, build manifest, source, tests, and
  version metadata. Package source and tests stay in the package; cross-package fixtures and gates
  stay under `specs/` and `scripts/`.
- Generated build output, dependency caches, virtual environments, package-manager stores, and
  compiler emit `MUST NOT` be tracked. Root `.gitignore` follows `REPOSITORY_BASELINE_SPEC.md`
  (including ignoring `*.js.map` and `*.d.ts.map` without hiding authored `.js`/`.d.ts` files).
- `docs/README.md`, `docs/product/prd/PRD.md`, and `docs/architecture/tech/TECH_ARCHITECTURE.md`
  are required for a new foundation library. They state the capability, consumers, supported
  languages, public contract, non-goals, dependency policy, security boundaries, and verification.

## 3. Language Support Matrix

Rules:

- The contract `supportedLanguages` array `MUST` equal the set of language packages under
  `packages/sdkwork-<library>-<language>/`. A language is either fully supported or not declared;
  placeholder packages, hidden language variants, and "tests skipped" support claims are
  forbidden.
- A declared language package `MUST` implement **every** contract operation with equivalent
  behavior and `MUST` pass every shared fixture. Language-idiomatic names and types are allowed;
  observable semantics, errors/results, ordering, and security behavior are not.
- A cross-language foundation library `MUST` declare at least two language families. For an
  SDKWork platform-wide foundation library, the reference language set is Rust, TypeScript,
  Python, Go, Java, C#, and PHP; a library MAY add Kotlin, Swift, Dart, or another language when a
  real consumer and a runnable toolchain gate exist. A language omitted from a release `MUST` be
  explicitly listed as not-supported in the contract release notes when it was previously declared;
  it `MUST NOT` be silently implied or silently removed.
- Adding a language is an additive minor release once all contract fixtures pass. Removing a
  declared language is a breaking change and `MUST` follow the major-version/deprecation rules in
  §9.
- In an embedded family, prepend `foundation/` to every package path, contract path, and build
  coordination path in this section; the public artifact identities and language tokens are
  unchanged.
- Canonical language tokens, package directories, and public artifact identities are:

| Token | Package directory | Public artifact / import |
| --- | --- | --- |
| `rust` | `packages/sdkwork-<library>-rust` | crate `sdkwork-<library>-rust` |
| `typescript` | `packages/sdkwork-<library>-typescript` | npm `@sdkwork/<library>` |
| `python` | `packages/sdkwork-<library>-python` | distribution `sdkwork-<library>-python`; import `sdkwork_<library>` |
| `go` | `packages/sdkwork-<library>-go` | module `github.com/sdkwork/sdkwork-<library>-go` |
| `java` | `packages/sdkwork-<library>-java` | Maven `com.sdkwork:sdkwork-<library>-java`; namespace `com.sdkwork.<library>` |
| `kotlin` | `packages/sdkwork-<library>-kotlin` | JVM artifact `com.sdkwork:<library>`; namespace `com.sdkwork.<library>` |
| `csharp` | `packages/sdkwork-<library>-csharp` | NuGet/namespace `Sdkwork.<LibraryPascal>` |
| `php` | `packages/sdkwork-<library>-php` | Composer `sdkwork/<library>-php`; namespace `Sdkwork\<LibraryPascal>` |
| `swift` | `packages/sdkwork-<library>-swift` | SwiftPM module `Sdkwork<LibraryPascal>` |
| `dart` | `packages/sdkwork-<library>-dart` | pub package `sdkwork_<library>` |

- `<LibraryPascal>` is the library token in UpperCamelCase (`logs` → `Logs`). Language-native
  package IDs are the only place a language suffix is allowed; TypeScript npm names `MUST NOT`
  carry a `-typescript` suffix (`@sdkwork/<library>`).
- `specs/naming.aliases.json` `MUST` declare the per-language public export names and any naming
  overrides for every contract operation. Operation identifiers in the contract are snake_case;
  public language exports use the language's idiomatic style and remain traceable to the contract.

## 4. Contract And Conformance

Rules:

- `specs/<library>.contract.json` `MUST` contain at least: `name` (repository name), `version`
  (the lockstep package version), `description`, `supportedLanguages`, `semantics`, and `modules`.
  `modules` maps module names to operations; each operation has a concise, language-neutral
  description of inputs, output, ordering, and failure behavior.
- Contract operation names `MUST` be stable snake_case identifiers. Behavior that is visible to a
  consumer — including normalization, redaction, validation violation order, canonical
  serialization, hash inputs, and null/empty behavior — `MUST` be specified in the contract or in
  the owning capability standard and exercised by fixtures.
- `specs/conformance/fixtures.json` `MUST` contain at least one fixture for every contract
  operation. Fixtures are language-neutral JSON; each fixture has `args` and `output` (or a
  documented alternate shape declared in the contract). Fixtures `MUST NOT` contain real secrets,
  tokens, PII, or customer data; canary secrets must be obviously fake and used only to prove
  redaction.
- `specs/conformance/coverage-thresholds.json` `MUST` list every declared language and the minimum
  fraction of fixture operations its conformance suite executes. A new library `MUST` start at
  100% for every declared language. Thresholds may not silently decline; lowering one requires a
  reviewable change and a gap record.
- `scripts/verify-contract.mjs` `MUST` validate contract/fixture structure, module and operation
  coverage, version consistency, and unknown fixture modules. `scripts/check-modules.mjs` `MUST`
  verify every declared language has a source entry for every contract module.
  `scripts/audit-conformance-coverage.mjs` `MUST` report per-language fixture coverage against the
  thresholds. `scripts/verify.mjs` `MUST` run the contract gates and the declared language suites.
- A change to a public contract `MUST` update the contract, fixtures, aliases, every declared
  language implementation, and all affected package READMEs in one change. A behavior change
  without a fixture is incomplete.
- Fixtures and contract `MUST` be shared, not copied per language. A package may add
  language-specific tests for native API idioms, but those tests `MUST NOT` replace or weaken
  fixture conformance.

## 5. Public API And Behavior

Rules:

- Foundation library functions `MUST` be deterministic and side-effect free unless an operation's
  contract explicitly declares otherwise. Time, random values, environment, locale, process id,
  network, filesystem, and application configuration `MUST NOT` silently influence a contract
  result; callers pass explicit timestamps, ids, locale, or policy inputs.
- A foundation library `MUST NOT` install a global logger, write to stdout/stderr, open log files,
  ship telemetry, create network connections, start background work, or mutate global state.
  Sinks, transport, rotation, retention, and application configuration belong to the host
  application per `LOG_SPEC.md` and `OPERATIONS_SPEC.md`.
- The library `MUST` be host-neutral: no application, framework, database, generated SDK, or
  deployment module imports. Dependencies `MUST` be minimal, declared per package, and justified
  by the capability; prefer the language standard library.
- Public APIs `MUST` handle invalid input by a documented result (typed error/result, nullable
  value, or violation list) rather than a panic, uncaught exception, process exit, or silent
  coercion. Native idioms may choose throw/Result, but every declared language must expose the
  fixture-equivalent failure behavior.
- Input values are untrusted. Library code `MUST NOT` execute, evaluate, interpolate into a
  command, or interpret log/message/stack content as instructions. Redaction and untrusted-data
  rules in `SECURITY_SPEC.md` and `LOG_SPEC.md` apply to every library that handles diagnostics.
- A library `MUST` be reentrant/thread-safe for stateless operations. Any cache or mutable state
  `MUST` be explicit, bounded, and owned by the caller; hidden process-wide caches are forbidden.
- Native naming, collection types, error types, and serialization adapters MAY differ by language,
  but public behavior, output values, and ordering `MUST` match the fixtures and the owning
  capability standard.

## 6. Language Package Requirements

Rules:

- Every package `MUST` have a `README.md` with install/import instructions, a minimal usage example,
  the contract version, the supported operation list or link, and the exact test command.
- Every package manifest `MUST` carry the same version as the contract, the repository/project
  metadata, and the license. Native publish metadata `MUST` be complete for the declared registry.
- No package may claim support for a contract module it does not implement. Native facade
  re-exports `MUST` be traceable to the contract operation names in `naming.aliases.json`.
- Language-specific requirements:

| Language | Required package shape |
| --- | --- |
| Rust | Workspace member at the repository root; `Cargo.toml` + `src/lib.rs` + focused modules; `cargo test`; no `unsafe` without an approved `// SAFETY:`; no panicking `unwrap`/`expect` on a public path. |
| TypeScript | `package.json` with `exports` for the root and every contract module; `tsconfig.json`; `tsc` build; `node --test` or an approved runner; no tracked compiler emit. |
| Python | `pyproject.toml`; import package `sdkwork_<library>`; standard-library runtime dependencies preferred; tests run with `python3 -m unittest` or an approved runner. |
| Go | `go.mod` with the canonical module path; package source at the package root or documented subpackages; `go test ./...`. |
| Java | Maven `pom.xml`; group `com.sdkwork`; Java 21 baseline; JUnit 5 tests; no application framework dependency. |
| Kotlin | Gradle build with a wrapper or an approved reproducible runner; JVM target consistent with Java baseline; JUnit/Kotlin test framework. |
| C# | SDK-style `.csproj`; `net8.0` baseline; NuGet package identity `Sdkwork.<LibraryPascal>`; test project with xUnit or an approved runner. |
| PHP | `composer.json`; PSR-4 namespace `Sdkwork\<LibraryPascal>\`; PHP 8.2+; tests via PHPUnit or a documented standalone PHP test runner. |
| Swift / Dart | Package manifest for the native registry; tests with the native test runner; only when a consumer and toolchain gate exist. |

- A package `MUST NOT` ship an application `bin/` deployment family, Dockerfile, deployment
  bundle, or `agent.app.config.json`. Publishing helpers, when needed, are language-native and
  remain inside the package; they do not replace the repository verification gates.
- Packages `MUST` use the owning language code standard (for example `RUST_CODE_SPEC.md`,
  `TYPESCRIPT_CODE_SPEC.md`, `JAVA_CODE_SPEC.md`) for code structure, formatting, linting, and test
  discipline.

## 7. Security And Data Handling

Rules:

- Fixtures, tests, examples, and docs `MUST NOT` contain real secrets, tokens, passwords, private
  keys, PII, or customer data. Redaction fixtures use obvious canaries.
- Libraries that accept or emit logs, errors, stack traces, diagnostic context packs, or LLM
  context `MUST` implement the redaction, provenance, untrusted-content, and no-instruction rules
  in `LOG_SPEC.md` and `SECURITY_SPEC.md`. They `MUST NOT` expose a raw-log dump as a safe pack.
- A foundation library `MUST` fail safely: a redaction/serialization failure must not leak the
  unredacted input or crash the host. Host applications own logging pipeline resilience.
- Public APIs `MUST` not widen data exposure: avoid logging raw inputs in error messages, debug
  output, or thrown exception messages; return structured, bounded violations.

## 8. Build, Verification, And CI

Rules:

- The repository root `MUST` expose one command, `pnpm verify` (or `node scripts/verify.mjs` when
  no Node root script is used), that runs: contract verification, module parity, conformance
  coverage, and every declared language suite available on the machine. The command `MUST` fail
  when a declared language's toolchain is available and its tests fail; it may skip an unavailable
  toolchain with an explicit message for local runs only.
- Release CI `MUST` run every declared language's build and conformance suite. Skipping a declared
  language, silently ignoring a failed fixture, or reducing coverage to make CI pass is forbidden.
- `.github/workflows/verify.yml` `MUST` run the same gates on push and pull requests. When present,
  `agent.workflow.json` `MUST` be `workflowRole: ci-only` with the repository identity and declared
  toolchains; it `MUST NOT` claim an application deployment target.
- Every contract change `MUST` run `node tools/check-agent-skills.mjs --root .` in
  `sdkwork-specs` when this standard or its indexes change, and the repository baseline checks in
  `REPOSITORY_BASELINE_SPEC.md` for a new repository.
- Required new-repository checks:
  - `node ../sdkwork-specs/tools/check-workspace-layout.mjs --root .`
  - `node ../sdkwork-specs/tools/check-workspace-packages-layout.mjs --root . --mode enforce`
  - `node ../sdkwork-specs/tools/audit-repository-baseline.mjs --root .`
  - `node ../sdkwork-specs/tools/check-agent-workflow-standard.mjs --root .` when
    `agent.workflow.json` is present
  - the repository's own `pnpm verify` (or `node scripts/verify.mjs`).

## 9. Versioning, Release, And Documentation

Rules:

- All language packages and the contract `MUST` carry the same version in a release (lockstep
  versioning). The version follows semantic versioning: breaking contract changes bump major;
  additive operations or languages bump minor; compatible fixes bump patch.
- Removing or renaming a contract operation, changing its meaning/ordering/failure behavior, or
  dropping a declared language is a breaking change. A deprecated operation `MUST` have a
  replacement, migration note, and at least one minor release of read compatibility.
- `CHANGELOG.md` `MUST` record the version, date, added/changed/fixed items, contract version, and
  language coverage. Package versions `MUST NOT` drift from the contract without a recorded
  release decision.
- Publication uses each language's native registry and the package's declared metadata. A
  foundation library `MUST NOT` be published as an SDKWork application, HTTP SDK family, or
  deployment bundle.
- Root `README.md` and each package README `MUST` be updated with contract/version changes.
  `AGENTS.md` `MUST` route agent work to `FOUNDATION_LIBRARY_SPEC.md`, the repository contract,
  fixtures, and the touched language spec; it `MUST NOT` copy this standard's body.

## 10. Acceptance Checklist

- [ ] Standalone: the repository root declares `repository-kind: shared-package-family` and has no
      application surface, app manifest, API authority, generated SDK tree, or deployment bundle.
      Embedded: the host keeps its own repository kind and baseline; `foundation/` contains the
      library README, CHANGELOG, specs, packages, scripts, and docs, is not a nested git repository,
      and does not add a second application root; the host README/AGENTS indexes it.
- [ ] L1 baseline files, foundation-library layout, docs canon, LICENSE, CHANGELOG, contract,
      aliases, fixtures, coverage thresholds, scripts, and CI workflow exist.
- [ ] `supportedLanguages` exactly matches the package directories; every declared language has a
      real package, README, build manifest, source, tests, and lockstep version.
- [ ] Embedded packages live under `foundation/packages/`; the host's root `packages/` was not
      created or widened for the family.
- [ ] Every contract operation has at least one fixture; every declared language executes every
      fixture; coverage thresholds are met (new library: 100%).
- [ ] Public behavior is deterministic, side-effect free, host-neutral, and free of hidden global
      state; no library-owned sinks, stdout/stderr output, network, or filesystem side effects.
- [ ] Invalid input behavior is documented and consistent across languages; no panics/uncaught
      exceptions on public invalid-input paths.
- [ ] Redaction/untrusted-content rules are tested with canary values; no real secrets or PII are
      present in fixtures, tests, examples, or docs.
- [ ] Contract/module/coverage gates, all declared language suites, and the repository baseline
      checks pass; release CI does not skip declared languages.
- [ ] README/package READMEs/CHANGELOG document version, contract, install, operations, and
      verification; AGENTS.md routes to this standard and the owning capability standard.
- [ ] New foundation libraries are added to the `sdkwork-specs` indexes and `NAMING_SPEC.md`
      foundation-library naming rules; capability-specific standards remain authoritative for
      behavior.
