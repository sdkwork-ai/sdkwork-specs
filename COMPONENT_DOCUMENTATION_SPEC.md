# React Component Documentation Standard

Status: v1.0

Applies to every publishable React component library discovered by
`sdkwork-specs/tools/lib/sdk-publish/discover-publishable-components.mjs` (`kind: component`).
App-internal packages under `apps/`, `plugins/`, and `services/` are out of scope and MUST remain
private per `PACKAGE_PUBLISH_SPEC.md` §3.1.

## 1. Purpose

A React component library is a commercial npm package. Its consumers need an installable
package plus a durable human guide that matches the exact published version, peer dependencies,
and public subpaths. Generated metadata MUST be deterministic and checked before publication;
stale version or export metadata is a release blocker.

## 2. Required Files

- `README.md` at the component package root. It is the human-facing integration guide and MUST
  remain included in the published tarball.
- `specs/component.spec.json` per `COMPONENT_SPEC.md`, with `kind: sdkwork.component.spec` and a
  `component` object.
- `package.json` with a public `@sdkwork/*` name, `exports`, `peerDependencies.react` and
  `peerDependencies.react-dom` (or the React-runtime token rule of `PACKAGE_PUBLISH_SPEC.md`
  §3.1), and built `dist` entrypoints.

## 3. README Structure

The README MUST contain these headings exactly once:

- `## SDKWork Documentation Contract`
- `### Public API`
- `### Configuration`
- `### Security`
- `### Verification`
- `### Owner And Status`

Outside the generated block, the README MUST contain at least one fenced code block showing an
installation or usage example. Headings and examples are human-authored and MUST NOT be replaced
by the generated block.

## 4. Generated Metadata Block

The README MUST contain exactly one managed block delimited by:

```text
<!-- sdkwork-component-docs:start -->
<!-- sdkwork-component-docs:hash=<16 hex characters> -->
... generated metadata ...
<!-- sdkwork-component-docs:end -->
```

The block is generated from `package.json`, `specs/component.spec.json`, and the existence of
local documentation files. It records at least:

- package name and exact version;
- description and `npm install <package>` command;
- sorted peer dependencies and ranges;
- every public export subpath with its `types`, `import`, `require`, and `default` targets;
- component contract metadata (domain, capability, status, type);
- links to the README, documentation site/index, component contract, spec index, and agent guide
  when present;
- the generator command and a SHA-256 metadata fingerprint.

Any change to package version, description, peer dependencies, public exports, component
contract metadata, or linked documentation changes the fingerprint. Hand-editing the block is
forbidden.

## 5. Component Spec Freshness

`specs/component.spec.json` `component.name` MUST equal `package.json#name`.
`specs/component.spec.json` `component.version` MUST equal `package.json#version`.
`component.kind` MUST be `sdkwork.component.spec`.
The synchronizer MAY update only these package-derived fields; all other contract fields remain
authored and MUST be reviewed through `COMPONENT_SPEC.md`.

## 6. Tooling And Publish Gate

```bash
node sdkwork-specs/tools/sync-component-docs.mjs --workspace . [--package <name[,name...]>] --apply
node sdkwork-specs/tools/check-component-docs-standard.mjs --workspace .
```

- `sync-component-docs.mjs` is dry-run by default; `--apply` updates README blocks and
  `component.spec.json` name/version. It does not invent a missing README or component spec.
- `check-component-docs-standard.mjs` fails on a missing README, missing required headings, no
  human usage code example, missing or stale generated block, missing/invalid component spec,
  or name/version drift.
- Every real publish run MUST check component documentation before building. On failure the
  orchestrator runs `sync-component-docs.mjs --apply`, re-checks, and aborts if errors remain.
- After an automatic or explicit version bump, the orchestrator MUST resynchronize that
  component's README and `component.spec.json` before packing. A tarball MUST NOT ship a README
  whose generated block names an older version.
- `--dry-run` and `--list` do not write documentation.

## 7. Acceptance Checklist

- [ ] README exists and contains the required six headings and at least one usage code block.
- [ ] README contains exactly one generated component metadata block with a current fingerprint.
- [ ] `specs/component.spec.json` exists, is valid JSON, and its `component.name` and
      `component.version` match `package.json`.
- [ ] README is included in the published tarball.
- [ ] The package builds, packs, imports every exported JS subpath from a clean consumer, and
      type-checks declarations under NodeNext and Bundler before release.
- [ ] `check-component-docs-standard.mjs` passes before publication.

## 8. References

- `PACKAGE_PUBLISH_SPEC.md` — package classes, publish gates, versioning, and consumer verification.
- `COMPONENT_SPEC.md` — `specs/component.spec.json` schema and component ownership contract.
- `SDK_DOCUMENTATION_SPEC.md` — equivalent generated-documentation contract for SDK families.
- `DOCUMENTATION_SPEC.md` — repository documentation and human-facing guide rules.

