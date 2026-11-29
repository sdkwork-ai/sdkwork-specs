# Unified Asset Standard

- Version: 1.0
- Scope: The unified asset model that every SDKWork application uses to own, organise, reference, and reuse user and AI assets (media, speakers, characters, props, and scenes), including the Drive-backed persistence projection, the HTTP contract, the asset-library user interface, and the cross-module rules that keep one catalog authoritative.
- Related: `MEDIA_RESOURCE_SPEC.md`, `DRIVE_SPEC.md`, `API_SPEC.md`, `PAGINATION_SPEC.md`, `DATABASE_SPEC.md`, `APP_SDK_INTEGRATION_SPEC.md`, `FRONTEND_SPEC.md`, `APP_PC_ARCHITECTURE_SPEC.md`, `I18N_SPEC.md`, `TEST_SPEC.md`, `APP_ASSETS_SPEC.md` (application catalog media, a different concern).
- Canonical location: `sdkwork-specs/ASSET_SPEC.md`

## 1. Normative Language

`MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` carry RFC 2119 meaning. A rule stated with a bolded module name binds that module. Section numbers are stable and are cited across module documentation.

## 2. Authority And Scope

1. **One catalog.** Every user-visible, reusable asset in an SDKWork application is a **global asset** in the asset catalog owned by `sdkwork-assets` at `/app/v3/api/assets*`. Applications MUST NOT create a second asset catalog, a parallel object table, or an application-local asset store.
2. **One storage.** Asset bytes live in `sdkwork-drive`. `sdkwork-assets` owns catalog semantics and HTTP authority; `sdkwork-drive` owns spaces, nodes, upload sessions, storage providers, and byte lifecycle. An asset has no bytes of its own.
3. **One project.** Applications consume the catalog through the composed `@sdkwork/assets-app-sdk` and the uploader through `@sdkwork/drive-app-sdk` (`APP_SDK_INTEGRATION_SPEC.md` section 9). Raw HTTP against either surface is forbidden.
4. **Media contract.** Every asset file reference follows `MEDIA_RESOURCE_SPEC.md`; every catalog byte reference is a `drive://spaces/{spaceId}/nodes/{nodeId}` URI (`DRIVE_SPEC.md` section 3.4).
5. **Out of scope.** This standard does not cover application-marketing media (`APP_ASSETS_SPEC.md`), Drive folder browsing (`DRIVE_SPEC.md`), or provider generation contracts (modality specs). It defines how their outputs become reusable assets.

## 3. Asset Model

### 3.1 Catalog projection

The catalog is a projection over Drive nodes. An **asset** is one `dr_drive_node` row of type `file` or `virtual_reference`, exposed through `/app/v3/api/assets`. Consequences that every implementer MUST honour:

- `assetId` **is** the Drive node id (`assetId === driveNodeId`). There is no separate asset table and no secondary identifier.
- An asset has no independent byte lifecycle; archiving and restoring act on catalog metadata, deleting bytes is Drive's operation.
- A `file` node asset represents an uploaded or generated file. A `virtual_reference` node asset represents a library entity (speaker, character, prop, scene) whose files are attached as **slots** (section 6).

### 3.2 Asset dimensions

Four orthogonal dimensions describe an asset. They MUST NOT be conflated.

| Dimension | Field | Authority | Meaning |
| --- | --- | --- | --- |
| Content kind | `assetKind` | `MEDIA_RESOURCE_SPEC.md`, derived | File content kind: `file`, `image`, `video`, `audio`, `document`, `model`, `other`. Derived from the node content type; never written by a client. |
| Library type | `assetType` | this spec | Business library: `media`, `voice`, `character`, `prop`, `scene`. Written by the client, defaults to `media`. |
| Origin | `sourceType` | `DRIVE_SPEC.md` | `upload`, `ai_generated`, `imported`, `edited`, `system`. Derived from the Drive `source` label. |
| Ownership | node ACL | `DRIVE_SPEC.md` section 12 | Tenant plus subject owner/reader/writer roles on the Drive space and node. |

`assetKind` answers "what is this file"; `assetType` answers "which library owns it, and which profile and slots apply". A character asset always reports `assetKind: other` because its node is a `virtual_reference`; its library files are reachable through slots, not through its own content type.

### 3.3 Lifecycle

Catalog lifecycle states are `active`, `archived`, `trashed`, and `deleted`:

- `active` is the only state returned by default listing.
- `archived` is a reversible catalog state (`POST .../archive`, `POST .../restore`) with an optional `reason`.
- `trashed` and `deleted` are Drive states and remove the asset from the catalog.
- Library entities (`voice`, `character`, `prop`, `scene`) write `lifecycleStatus` the same way as media assets; a library MUST NOT invent a private status vocabulary.

## 4. Asset Types

### 4.1 Type registry

| `assetType` | Node type | Library | Profile required fields | Slot roles |
| --- | --- | --- | --- | --- |
| `media` | `file` | Generated or uploaded media gallery | none | none |
| `voice` | `virtual_reference` | 我的发音人 (speaker library) | `voiceProfileId` | `cover`, `sample`, `preview` |
| `character` | `virtual_reference` | 我的角色 (character library) | none | `cover`, `face`, `three_view_front`, `three_view_side`, `three_view_back`, `costume`, `reference` |
| `prop` | `virtual_reference` | 道具 (prop library) | none | `cover`, `three_view_front`, `three_view_side`, `three_view_back`, `reference` |
| `scene` | `virtual_reference` | 场景 (scene library) | none | `cover`, `scene_image`, `reference` |

Rules:

1. The registry is closed. A new library type requires a version bump of this spec and a synchronized change to the Rust contract, the OpenAPI enum, and the generated SDK.
2. An unknown or misspelled `assetType` MUST fail with `400` (`ValidationError`); it MUST NOT be stored and MUST NOT silently fall back to `media`.
3. A library entity (`voice`, `character`, `prop`, `scene`) created from a virtual reference MUST carry a non-empty title. Creating one without a title fails with `400`.
4. `media` is the default: an asset with no `global.asset.type` property is `media`. Clearing an asset's type back to `media` removes the property.

### 4.2 Property storage

The catalog stores type metadata as Drive node properties (`DATABASE_SPEC.md`, `DRIVE_SPEC.md`):

| Property key | Value | Written when |
| --- | --- | --- |
| `global.asset.type` | Asset type wire name | Type is a library entity; removed for `media` |
| `global.asset.profile` | JSON object, serialized | A profile is supplied |
| `global.asset.slots` | JSON array of stored slot references | A non-empty slot set is supplied; removed for an empty set |
| `global.asset.description` | text | Description supplied |
| `global.asset.tags` | JSON array of strings | Tags supplied |
| `global.asset.visibility` | `private`, `organization`, `public` | Visibility supplied |
| `global.asset.archived` | `true` | Archive command |

New type metadata MUST use these keys. Applications MUST NOT add `global.asset.<type>.*` per-type key families; per-type structure lives inside `global.asset.profile`.

## 5. Asset Profiles

A profile is an extensible JSON object. The wire contract fixes its shape (object), its maximum serialized size (16 KiB), and the fields a type cannot operate without. Additional fields are permitted so a new creative attribute does not require a server release; unknown fields MUST be preserved on round-trip.

### 5.1 Common fields

| Field | Type | Meaning |
| --- | --- | --- |
| `summary` | string (≤512) | One-line description used by pickers and generation prompts |
| `language` | BCP 47 tag | Content language, for speakers and text-bearing assets |

### 5.2 Voice (发音人)

| Field | Type | Meaning |
| --- | --- | --- |
| `voiceProfileId` | string, **required** | Voice-domain profile id from `sdkwork-voice` |
| `providerVoiceId` | string | Vendor voice id returned by the provider after cloning |
| `providerCode` | string | Provider that performs synthesis, for example `elevenlabs` |
| `kind` | `cloned`, `uploaded`, `preset` | How the speaker was obtained |
| `status` | `training`, `ready`, `failed`, `disabled` | Clone state mirrored from the voice profile |
| `gender`, `ageRange`, `accent`, `timbre`, `style` | string | Speaker characteristics used to select voices for a role |
| `sampleDurationSeconds` | number | Total reference-audio duration |
| `cloneMode` | `recording`, `upload` | Capture path used in the library UI |
| `lastError` | string | Failure reason while `status` is `failed` |
| `consent` | object | Consent record mirrored from the voice profile (section 7.3) |

`status` is **mirrored**, never independently authored: the voice profile is the authority, and the asset copies its current state so a library can render without a second request per row.

### 5.3 Character (角色)

| Field | Type | Meaning |
| --- | --- | --- |
| `gender` | string | Character gender presentation |
| `ageRange` | string | Casting age band, for example `25-35` |
| `role` | string | Narrative role, for example `lead`, `antagonist` |
| `personality` | string[] | Traits used to condition dialogue and performance |
| `appearance` | string | Physical description: face, hair, build, distinguishing marks |
| `background` | string | Backstory and world context |
| `style` | string | Art style or rendering direction |
| `voiceAssetId` | string | `assetId` of a `voice` asset, linking the character to a speaker |
| `defaultCostumeSlot` | string | Slot label of the costume used by default |

The face image and the three-view sheet are **slots**, never profile fields (section 6). `voiceAssetId` is a soft reference: the asset catalog MUST NOT enforce referential integrity across assets, and a library MUST render a missing link as unlinked rather than failing the row.

### 5.4 Prop (道具)

| Field | Type | Meaning |
| --- | --- | --- |
| `category` | string | Prop class, for example weapon, vehicle, furniture |
| `material` | string | Dominant material |
| `dimensions` | string | Physical size description |
| `style` | string | Art style or rendering direction |
| `story` | string | Narrative significance |
| `scale` | string | Relative scale hint for scene composition |

### 5.5 Scene (场景)

| Field | Type | Meaning |
| --- | --- | --- |
| `location` | string | Place name or description |
| `timeOfDay` | string | `dawn`, `day`, `dusk`, `night`, free text |
| `weather` | string | Weather and atmosphere |
| `era` | string | Period or setting |
| `style` | string | Art style or rendering direction |
| `mood` | string | Emotional tone |

## 6. Asset Slots

### 6.1 Slot registry

A slot is an ordered, typed reference from a library entity to one Drive file node. The role vocabulary is closed per asset type (section 4.1). A slot reference reports `slot`, `driveSpaceId`, `driveNodeId`, `driveUri`, and optional `label` and `sortOrder`.

Rules:

1. A slot MUST reference a `file` node the caller can read. A write naming a missing node, a folder, or a node the caller cannot read fails with `400`/`404`, and the whole request MUST be rejected atomically.
2. The owning space is resolved by the server from the node. A client MUST NOT supply `driveSpaceId`.
3. One Drive node MUST NOT fill two slots of the same asset.
4. An asset MUST NOT carry more than 32 slot references.
5. A slot label MUST NOT exceed 64 characters.
6. Slot order is the array order; `sortOrder` only breaks ties for repeated roles.
7. A slot role not declared for the asset type fails with `400`.
8. Replacing slots replaces the whole set: `PATCH` with `slots: []` clears every reference.
9. Slot files are **not** catalog entries. Attaching a file to a character MUST NOT create a second media asset in the generation gallery.

### 6.2 Three-view sheets

A **three-view** (三视图, turnaround) sheet is the canonical identity anchor for characters and props:

- It consists of exactly the roles `three_view_front`, `three_view_side`, and `three_view_back`.
- Front, side, and back MUST depict the same subject in the same style, neutral pose, plain background, and consistent scale, so a generation pipeline can reconstruct the object from the three projections.
- A library MUST render a three-view editor with three labelled slots and MUST allow a partially filled sheet; an incomplete sheet is an authoring state, not a validation error.
- A scene MUST NOT declare three-view slots; scenes use `scene_image` plus `reference`.

### 6.3 Costumes and wardrobe sets

Character costumes use the `costume` role and MAY repeat:

- Each costume reference SHOULD carry a `label` naming the outfit.
- The costume set is the ordered subsequence of `costume` slots.
- `profile.defaultCostumeSlot` names the label used when a generation does not select one.
- An outfit change MUST NOT overwrite the face or three-view slots.

## 7. Voice Clone Integration

### 7.1 Ownership

Speakers are owned by `sdkwork-voice`. The voice domain owns clone tasks, provider calls, consent, and the profile `status`/`providerVoiceId` state machine. The asset catalog owns the speaker **library entry** that links the profile to its reference audio and makes it selectable across applications.

### 7.2 Capture modes

The speaker library MUST offer both capture modes and MUST NOT privilege one of them:

| Mode | Capture | Reference audio |
| --- | --- | --- |
| Recording | In-browser microphone capture of a prompted passage | Uploaded recording |
| Upload | Local audio file selection | Selected file |

Both modes produce Drive-backed reference audio and then create the voice profile. A library MUST NOT send inline base64 audio when a Drive-backed `MediaResource` is available.

### 7.3 Clone contract

Creating a cloned speaker MUST call the voice domain with `kind: cloned`, one or more `samples`, and a `consent` record:

- `samples` MUST contain 1 to 5 Drive-backed audio `MediaResource` values of clean speech, each 3 to 30 seconds.
- `consent` MUST carry `accepted: true`, the signer's `signerName`, and the verbatim `statement` the signer accepted. A clone request without accepted consent MUST be rejected by the voice domain; a library MUST collect consent before submitting and MUST NOT offer a bypass.
- The voice profile MUST be created in `training` state and polled until `ready` or `failed`.
- The resulting asset profile MUST store `voiceProfileId`, and once the clone completes, `providerVoiceId` and `status`.
- A `failed` clone MUST keep its asset visible with `lastError` and MUST offer a retry path; a library MUST NOT hide failed speakers.
- Deleting a speaker removes the catalog entry and the voice profile; provider-side voice deletion is the voice domain's responsibility.

### 7.4 Reference audio storage

Reference audio lives in Drive and is referenced through `sample` slots. A speaker asset SHOULD carry a `preview` slot holding a short clip for auditioning, so a picker can play audio without loading the full reference set.

## 8. HTTP Contract

Authority: `API_SPEC.md` section 4.5, 14, and 15. All operations use the `SdkWorkApiResponse` envelope and `ProblemDetail` errors.

### 8.1 Operations

| Method | Path | operationId | Notes |
| --- | --- | --- | --- |
| `GET` | `/app/v3/api/assets` | `assets.list` | Filters: `assetType`, `kind`, `sourceType`, `q`; offset-cursor pagination |
| `POST` | `/app/v3/api/assets` | `assets.create` | Either `driveNodeId` or `virtualReference`; optional `assetType`, `profile`, `slots` |
| `GET` | `/app/v3/api/assets/{assetId}` | `assets.retrieve` | Full item including profile and slots |
| `PATCH` | `/app/v3/api/assets/{assetId}` | `assets.update` | Type, profile, slots, title, description, tags, visibility |
| `POST` | `/app/v3/api/assets/{assetId}/archive` | `assets.archive` | Optional `reason` |
| `POST` | `/app/v3/api/assets/{assetId}/restore` | `assets.restore` | Clears archive state |

Collections and relations (`/assets/collections*`, `/assets/{assetId}/relations*`) group and link assets and are unchanged by this standard.

### 8.2 Read semantics

1. `GET /assets` MUST return catalog metadata for the whole page in a bounded number of queries; it MUST NOT issue one property query per asset.
2. List responses MUST include `assetType`, `profile`, and `slots` so a library renders without follow-up requests.
3. `assetType` filtering is server-side. `assetType=media` MUST match assets without a declared type.
4. A reference-free asset MUST omit `slots`; a profile-free asset MUST omit `profile`. Libraries MUST treat absence as empty.

### 8.3 Write semantics

1. Validation happens **before** any node is created: an invalid profile, slot role, slot node, or missing entity title MUST leave no orphan asset.
2. `PATCH` with `assetType` changes the library. If the resulting type cannot carry the asset's stored slots, the request MUST fail with `400` instead of silently dropping references.
3. Profiles are merged by full replacement of the `global.asset.profile` property; there is no field-level patch. A caller wanting to change one field MUST send the complete profile.
4. Every mutation requires `writer` on the asset node; reads require `reader`; each slot node requires `reader` for the caller.

### 8.4 Pagination

`GET /assets` follows `PAGINATION_SPEC.md`: server-side `LIMIT`/`OFFSET`, `page_size` default 20 and maximum 200, `data.items` plus `data.pageInfo`. A library MUST request one page at a time and MUST NOT download the full catalog to filter locally.

## 9. Frontend Contract

### 9.1 Library model

The asset surface of a SDKWork creative application MUST expose the catalog as libraries, in this order: generation history, speakers, characters, props, scenes. Applications with the previous `subject` and `canvas` tabs keep them after the libraries.

Rules:

1. Each library tab reads one `assetType` and one page at a time.
2. A library MUST render an explicit empty state naming what the library holds and the primary create action.
3. A library MUST render loading, error, and empty states as distinct surfaces; a failed request MUST NOT present as an empty library.
4. A library card MUST show the cover slot, the title, and the type-specific summary; a speaker card MUST expose playback and clone status, and a character card MUST expose face and three-view completeness.
5. Destructive actions (archive, delete) MUST require confirmation and MUST report the outcome through the application toast surface.

### 9.2 Authoring flows

1. Creating or editing a library entity uses one dialog per type. The dialog MUST validate required fields before submitting and MUST keep the draft on failure.
2. Image fields upload through the Drive uploader and store the returned node id in the slot; a form MUST NOT submit a blob URL, a `data:` URL, or a locally created object URL.
3. A three-view editor presents front, side, and back as one group with per-slot replace and clear actions.
4. A costume editor presents the ordered costume list with labels and supports add, relabel, and remove.
5. A speaker clone dialog MUST present capture mode (recording or upload), consent capture, and the clone progress state; it MUST stream status until the profile is `ready` or `failed`.

### 9.3 Upload boundary

`DRIVE_SPEC.md` section 18 governs every upload: the application declares `appResourceType`, `scene`, `source`, and `uploadProfileCode` in `specs/upload.declaration.json`, and call sites reference the declared constant. A library MUST reuse a declared image or audio purpose rather than inventing a new one; adding a purpose requires updating both the declaration file and the code constant in the same change.

## 10. Permissions And Visibility

1. Tenant isolation is mandatory: every query is bound to the request tenant.
2. Read and write authority come from Drive node ACLs; a catalog operation MUST enforce them in the operation that performs it, not only in the UI.
3. `visibility` is catalog metadata. It MUST NOT be presented as an access-control boundary until an authorization rule consumes it.
4. Library entities MUST NOT be shared across tenants; cross-tenant asset reuse is out of scope.

## 11. Storage And Drive Binding

1. Asset bytes use a Drive upload profile (`DRIVE_SPEC.md` section 8.1). Files uploaded for characters, props, and scenes SHOULD use the image profile; speaker reference audio SHOULD use the audio profile.
2. The catalog MUST NOT accept bytes. `POST /assets/upload`, `/assets/presign`, and `/assets/upload_sessions` are retired and MUST answer `410 Gone`.
3. Preview URLs are resolved from the canonical Drive URI through a download grant; a library MUST NOT persist a signed URL as asset state.
4. The `sdkwork-drive` standalone deployment embeds a copy of the catalog route surface because the two route crates cannot depend on each other directly. The **authority** remains `sdkwork-assets`. The embedded copy MUST NOT diverge on the fields it already serves, MUST NOT declare `/app/v3/api/assets*` in Drive's OpenAPI, and MUST NOT add catalog concepts of its own. When a Drive-hosted surface starts consuming a new catalog dimension (`assetType`, `profile`, or `slots`), the embedded copy MUST be extended in the same change; until then the federated gateway is the only surface that serves the new dimension, and the gap MUST be recorded as a known limitation of the embedding.

## 12. Cross-Module Rules

| Module | Rule |
| --- | --- |
| `sdkwork-assets` | Owns `/app/v3/api/assets*`, the canonical type/slot/profile contract, and the OpenAPI authority. No other module declares these paths. |
| `sdkwork-drive` | Owns bytes, spaces, nodes, upload sessions, ACLs, and download grants. It MUST NOT add asset library semantics. |
| `sdkwork-voice` | Owns voice profiles, clone tasks, consent, and provider voice ids. It MUST NOT own the speaker library entry. |
| Creative applications | Own the library UI and authoring flows. They MUST NOT store asset state outside the catalog. |
| Generation services | Attach generated outputs as `media` assets or as slots of a library entity; they MUST NOT invent a third placement. |

## 13. Validation

Run from a workspace root that contains the sibling repositories:

```bash
node <sdkwork-specs>/tools/check-asset-standard.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/check-api-response-envelope.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/check-api-operation-patterns.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/check-pagination.mjs --workspace <workspace-root>
node <sdkwork-specs>/tools/check-app-sdk-consumer-imports.mjs --workspace <workspace-root>
```

Module-level verification:

```bash
cargo test -p sdkwork-assets-contract
cargo test -p sdkwork-routes-assets-app-api
pnpm --filter @sdkwork/agents-pc typecheck
```

`tools/check-asset-standard.mjs` enforces the machine-checkable rules: the closed type and slot vocabularies agree between the Rust contract and the OpenAPI authority, profiles and slots are declared on create and update, the assets surface refuses byte uploads, and the speaker clone contract carries samples and consent.

## 14. Migration And Compatibility

1. An asset without `global.asset.type` is `media`; no backfill is required for existing catalogs.
2. `assetType`, `profile`, and `slots` are additive request and response fields. An older client that omits them continues to create and read `media` assets unchanged.
3. An older client that reads an item carrying `profile` or `slots` MUST ignore unknown fields rather than failing to parse.
4. The tool previously named `assetDomain` was never released to consumers; the wire field is `assetType`. A record carrying an unknown type value fails closed with `400` until the client is upgraded.

## 15. Review Checklist

- [ ] New asset behaviour lives in `sdkwork-assets`; no parallel catalog, table, or path family was added.
- [ ] `assetType`, `assetKind`, and `sourceType` were not conflated, and the type is stored in `global.asset.type`.
- [ ] Profiles stay JSON objects within 16 KiB; per-type fields are documented in section 5 and do not create per-type property families.
- [ ] Slots use the closed role vocabulary for the type; a three-view sheet uses the three view roles; slot nodes are `file` nodes validated with reader ACL.
- [ ] List responses carry type, profile, and slots; the page is loaded in a bounded number of queries.
- [ ] Create validates before creating; update rejects a type change that strands stored slots.
- [ ] Speaker clone collects consent, sends Drive-backed samples, and mirrors `status`/`providerVoiceId` from the voice profile.
- [ ] The library UI exposes the documented tab order with real loading, error, and empty states, and uploads only through the Drive uploader.
- [ ] The OpenAPI authority and the generated SDK were regenerated in the same change as the Rust contract.
- [ ] Module `AGENTS.md` files list this spec under required standards.
