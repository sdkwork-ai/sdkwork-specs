# Application Built-in Skills Standard

- Version: 1.0
- Scope: applications that package domain-owned agent skills into their default built-in skill catalog
- Related: `AGENT_SKILLS_SPEC.md`, `SKILL_CAPABILITY_PROTOCOL_SPEC.md`, `SDKWORK_WORKSPACE_SPEC.md`, `API_SPEC.md`, `SECURITY_SPEC.md`, `TEST_SPEC.md`

An application may ship a domain-owned skill as a **built-in skill snapshot** so users can use the
capability without installing it. This standard separates ownership from distribution: the
capability owner maintains the skill; the integrating application packages an exact, traceable
copy and registers it in its bundled catalog.

## 1. Ownership And Snapshot Boundary

Rules:

- The capability owner `MUST` author and maintain the source skill in its owning module at
  `<module-root>/skills/<skill-name>/`. Its `SKILL.md`, references, scripts, and assets are the
  source of truth.
- The integrating application `MUST NOT` edit, fork, or reinterpret a domain-owned skill while
  bundling it. Any product-specific workflow belongs in an application-owned skill that invokes the
  owner's runtime capabilities.
- The application copies the complete skill directory into its distributable skill assets. This
  copy is a **snapshot**, not a second authoritative source. It `MUST` preserve every relative
  path and file byte.
- A built-in snapshot `MUST` remain usable from the application's installed skill directory. It
  `MUST NOT` depend on the owner repository, generated SDK source, or authoring-only files at
  runtime. Its documented runtime bridge and other declared runtime tools are its external
  dependencies.
- The application `MUST` retain the owner's frontmatter `name`, `description`, license or
  attribution, references, and scripts unchanged. It `MUST NOT` rename a domain-owned snapshot;
  a product display label may localize the presentation without changing the skill name.

## 2. Default Catalog And Aggregate Routing

Rules:

- For domain-owned built-in snapshots, the default set `MUST` expose the product-level entry that
  users should discover, not every internal decomposition. When such an aggregate skill exists for
  one outcome family, the default set `MUST` include that aggregate and `MUST NOT` also include
  its domain-owned decomposed variants. App-authored scene skills remain governed by their own
  product catalog decisions.
- The canonical aggregate for SDKWork media creation is `multimodal-generations`, owned by
  `sdkwork-generations`. An application that bundles this aggregate `MUST NOT` bundle
  `image-generation`, `image-editing`, `video-generation`, or equivalent modality fragments by
  default. Those fragments may remain in the owner repository for composition or explicit
  installation.
- This rule limits the **default built-in catalog**, not the owner repository's skill set. An
  application may offer a granular skill through an explicit optional installation path.
- App-authored scene skills and domain-owned aggregate skills may coexist in one built-in catalog
  only when their names and user outcomes are distinct. The catalog `MUST NOT` contain two skills
  that claim the same default outcome.
- Built-in registration keeps the runtime's documented precedence: project, custom, and user
  skills may override a packaged entry. Packaging `MUST NOT` promote a built-in ahead of them.

## 3. Built-in Skill Lock

An application that bundles a domain-owned skill `MUST` ship a lock file at
`<builtin-package-root>/assets/builtin-skills.lock.json`:

```json
{
  "schemaVersion": 1,
  "kind": "sdkwork.app-builtin-skills",
  "bindings": [
    {
      "name": "multimodal-generations",
      "default": true,
      "source": {
        "repository": "sdkwork-generations",
        "path": "skills/multimodal-generations"
      },
      "snapshotPath": "assets/skills/multimodal-generations",
      "files": [
        { "path": "SKILL.md", "sha256": "<lowercase hex digest>" },
        { "path": "references/request-contract.md", "sha256": "<lowercase hex digest>" }
      ],
      "digest": "<lowercase hex digest>"
    }
  ]
}
```

Rules:

- `schemaVersion` is `1`; `kind` is `sdkwork.app-builtin-skills`; `bindings` is an array with
  unique skill names.
- `default` states whether the snapshot is part of the shipped default built-in set. A binding
  in the lock with `default: true` `MUST` be present in the packaged catalog. A binding with
  `default: false` `MUST NOT` be discoverable as an enabled built-in skill.
- `source.repository` is the owning repository/application identity and `source.path` is the
  repository-relative source skill directory using `/` separators.
- `snapshotPath` is the integrated package-relative skill directory. It `MUST` resolve inside the
  integrating package's distributable assets and point at the exact copied directory.
- `files` lists every regular file under the source skill directory, sorted by `path`. Paths are
  `/`-separated, relative to both the source and snapshot skill roots, and `MUST NOT` be absolute
  or contain `.` or `..` segments. `sha256` is the lowercase SHA-256 of the exact file bytes.
- `digest` is the lowercase SHA-256 of the UTF-8 concatenation of each sorted line
  `<sha256><two spaces><path><newline>` from `files`. It identifies the complete snapshot.
- The lock `MUST NOT` include symlinks, generated dependency directories, or files outside the
  skill directory. A directory with extra packaged files not listed in `files` fails verification.
- A committing change that updates a snapshot, its source, or default inclusion `MUST` update the
  corresponding lock entry in the same change.

## 4. Packaging And Synchronization

Rules:

- The packaging owner `MUST` copy the source directory to `snapshotPath` before building the
  distributable artifact. The packaged artifact `MUST` include the lock file and snapshot bytes.
- A synchronization command `MAY` copy the source and generate the lock. It `MUST` fail on an
  unknown source, a path escape, an extra or missing file, or an existing snapshot conflict. It
  `MUST NOT` silently merge unrelated files from the destination.
- A runtime download is not a built-in snapshot. If the application fetches a skill at runtime, it
  follows that product's install contract and does not claim this built-in guarantee.
- The provider `MUST` register the snapshot under its usual built-in precedence and report its
  packaged instructions path and resource base. A missing packaged directory is an empty or
  failing catalog for that deployment; it `MUST NOT` silently fall back to a different skill.
- The application's default catalog list, the lock's `default: true` bindings, and the packaged
  assets `MUST` agree. A skill present only in one of them is a release defect.

## 5. Verification

At minimum, the integrating application `MUST` prove with tests that:

- every `default: true` lock binding is listed in the default built-in catalog and every packaged
  built-in asset is either an app-authored skill or a lock binding;
- every snapshot file matches its `sha256`, the computed digest equals `digest`, and neither an
  extra nor a missing file exists;
- when the owner source checkout is available, each source file byte matches its snapshot and the
  source directory has the same file set;
- the default catalog contains `multimodal-generations` and does not contain its decomposed
  image/video fragments;
- a packaged skill's resource base and instruction path resolve under the installed built-in
  assets, and the runtime still lets project, custom, and user skills take precedence.

The application's verification belongs in its build/test pipeline, not inside the skill package.

## 6. Acceptance Checklist

- [ ] Every bundled domain-owned skill has a lock binding and an exact packaged snapshot.
- [ ] The lock records source identity, sorted file hashes, and the complete digest.
- [ ] The default catalog includes the aggregate entry and excludes its decomposed variants.
- [ ] Built-in snapshots preserve owner content and remain runnable from the installed directory.
- [ ] The build verifies the lock, the packaged files, and the default catalog together.
