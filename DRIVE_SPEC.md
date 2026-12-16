# SDKWork Drive Standard

- Version: 1.1
- Scope: SDKWork Drive, Drive Uploader, file storage, object storage providers, spaces, nodes, upload sessions, download grants, storage metadata, file/media lifecycle, Drive-backed `MediaResource` mapping, client upload services, server-side Rust upload components, generated Drive SDKs, uploader attribution/statistics, application upload declaration contract, database references, RPC storage-control contracts
- Related: `DOMAIN_SPEC.md`, `API_SPEC.md`, `RPC_SPEC.md`, `RUST_RPC_SPEC.md`, `DATABASE_SPEC.md`, `MEDIA_RESOURCE_SPEC.md`, `REGION_SPEC.md`, `SDK_SPEC.md`, `SDK_WORKSPACE_GENERATION_SPEC.md`, `FRONTEND_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `CONFIG_SPEC.md`, `DEPLOYMENT_SPEC.md`, `OBSERVABILITY_SPEC.md`, `EVENT_SPEC.md`, `APP_MANIFEST_SPEC.md`, `COMPONENT_SPEC.md`, `TEST_SPEC.md`
- Canonical location: `specs/DRIVE_SPEC.md`
- Implementation family: `sdkwork-drive`

SDKWork Drive is the platform authority for files and object-storage-backed content. Application domains, including IM, commerce, knowledge base, AI studio, office, approval, and user profile modules, must use Drive for file storage instead of creating their own object storage tables, upload session state, provider registry, presign logic, local file stores, or media asset lifecycle.

`MediaResource` is the cross-domain representation of a usable media/file resource. Drive owns the storage lifecycle behind it. Business modules own only their business relation to a Drive resource and, when useful, a `MediaResource` snapshot for read models and transport.

Drive Uploader is the required upload capability for all SDKWork applications. Client applications such as PC browser/desktop/tablet, H5/Capacitor, Flutter, WeChat Mini Program, iOS, Android, and HarmonyOS clients use the generated `sdkwork-drive-app-sdk` high-level `client.uploader.*` surface. Server-side Rust services that generate, import, transform, or proxy bytes into SDKWork-owned storage use the Drive server-side uploader service, normally from the `sdkwork-drive-uploader-service` crate (`sdkwork_drive_uploader_service` in Rust imports) or an approved Drive server-side uploader facade. These two entry points share one Drive uploader core so tenant, organization, user, anonymous actor, app, resource, profile, retention, and usage statistics remain complete.

## 1. Normative Language

The words `MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` are used with RFC-style meaning.

## 2. Ownership Boundary

Drive owns all platform file-storage responsibilities:

- Storage providers, provider capabilities, endpoint policy, bucket binding, credential references, health, and admin lifecycle.
- Object locators, object keys, versions, etags, checksums, content length, content type, provider metadata, and reconciliation.
- Spaces, folders, files, shortcuts, virtual references, node lifecycle, node versions, and content state.
- Upload sessions, idempotency, multipart upload state, upload grants, completion, abort, expiry, retry safety, and garbage collection.
- Download grants, signed URLs, range reads, CDN handoff, content disposition, and temporary delivery headers.
- File scanning, MIME validation, checksum verification, quarantine, retention, legal hold, lifecycle policy, and deletion.
- Quotas, usage accounting, audit events, operational metrics, traces, and storage provider error normalization.

Business domains own only business meaning:

- Which business aggregate references the file.
- The business role, for example `attachment`, `avatar`, `main_image`, `sku_image`, `invoice_document`, `voice`, `generated_output`, or `message_part`.
- Business ordering, display labels, alt text, moderation state, and domain-specific visibility.
- A stable reference to Drive, normally `drive_space_id`, `drive_node_id`, and `drive_uri`.
- A `MediaResource` snapshot when the domain needs a read-model projection or immutable message payload view.

Business domains `MUST NOT` own object storage lifecycle. They must not store provider credentials, bucket policy, object keys, upload part state, presigned URL state, S3/OSS/MinIO client configuration, or provider-specific deletion rules outside Drive.

## 3. Canonical Drive Model

Drive exposes a resource model above object storage. Consumers should reason about spaces and nodes, not buckets and keys.

| Concept | Owner | Purpose |
| --- | --- | --- |
| `DriveSpace` | Drive | Tenant-scoped storage namespace with owner, type, policy, lifecycle, and quota boundary. |
| `DriveNode` | Drive | File/folder/shortcut/virtual-reference resource addressable inside a space. |
| `DriveStorageProvider` | Drive | Configured object-storage backend such as local filesystem, S3-compatible storage, OSS, Azure Blob, or GCS. |
| `DriveStorageObject` | Drive | Storage fact for a concrete object or object version behind a file node. |
| `DriveUploadSession` | Drive | Idempotent upload lifecycle that reserves a target node/object and grants upload capability. |
| `DriveDownloadGrant` | Drive | Short-lived delivery authorization, usually backed by presigned provider URLs or trusted streaming. |

### 3.1 Space Types

Drive standard space types:

| Space type | Purpose | Standard owner binding |
| --- | --- | --- |
| `personal` | User-owned files and folders. | user subject |
| `team` | Organization/team shared files. | organization or team subject |
| `knowledge_base` | Files managed for knowledge ingestion, indexing, and retrieval. | knowledge-base aggregate |
| `ai_generated` | AI-generated artifacts, model outputs, edited media, and generated documents. | AI task, workspace, or generation scope |
| `app_upload` | Application-owned uploads such as product media, profile avatars, approval documents, app manifests, and other non-IM app files. | app id plus app resource type/id |
| `im` | Instant-messaging files such as chat images, voice messages, videos, documents, and conversation attachments uploaded with `scene = im`. | IM conversation/resource attribution plus actor subject |

Specialized spaces must be represented by a Drive space profile table or equivalent Drive-owned metadata. Application modules must not create a separate storage root to bypass these profiles.

### 3.2 Node Types

Drive standard node types:

| Node type | Meaning |
| --- | --- |
| `file` | A resource with file content, metadata, and one or more storage object versions. |
| `folder` | A container for child nodes. |
| `shortcut` | A pointer to another Drive node without duplicating content. |
| `virtual_reference` | A logical resource projected from another system where Drive owns the reference policy but not necessarily original bytes. |

### 3.3 Upload Session States

Drive upload sessions use these states:

| State | Meaning |
| --- | --- |
| `created` | Session is reserved but no accepted upload progress is recorded. |
| `uploading` | Upload has started or at least one part/grant has been issued. |
| `completed` | Content is committed and the target node points to the resulting storage object/version. |
| `aborted` | Client or server canceled the upload and Drive must release temporary provider state. |
| `expired` | Session exceeded its expiry and cannot be completed. |

State transitions must be idempotent for the same `Idempotency-Key` and must reject conflicting retries.

### 3.4 Canonical URI

The stable external Drive URI is:

```text
drive://spaces/{spaceId}/nodes/{nodeId}
```

Rules:

- `drive_uri` is a stable reference to the Drive resource, not a delivery URL.
- `drive_uri` must not contain provider bucket names, object keys, credentials, or signed query strings.
- `drive_uri` is the preferred persisted reference when a domain stores only one string reference.
- A future content/object revision URI may be added by Drive, but business modules must still treat Drive as the authority for resolving it.

## 4. Storage Provider Contract

Drive provider adapters implement the `DriveObjectStore` contract. The standard provider kinds are:

- `local_filesystem`
- `s3_compatible`
- `azure_blob`
- `google_cloud_storage`
- `aliyun_oss`
- custom provider kinds owned by Drive provider extensions

The object-store contract includes:

- `put_object`
- `head_object`
- `delete_object`
- `create_multipart_upload`
- `presign_upload_part`
- `complete_multipart_upload`
- `abort_multipart_upload`
- `presign_download`
- `read_object_range`

Provider capabilities must be explicit:

- multipart upload
- presigned upload part
- presigned download
- range read
- server-side copy
- versioning

Rules:

- Provider credentials must be stored by reference and resolved only inside trusted Drive runtime composition.
- Provider-native errors must be normalized to Drive error kinds before crossing Drive service boundaries.
- Business services must not depend on provider-specific SDKs, provider bucket names, provider endpoints, or provider headers.
- Local filesystem storage is a Drive provider adapter for approved standalone
  desktop or server runtime targets. It is not a reason for app modules to
  write files directly.
- Presigned URLs are grants, not identity. They must expire and must never become persisted business state.

## 5. Database Contract

Drive database tables own storage facts. Business database tables own business references.

### 5.1 Drive-Owned Tables

The Drive schema owns these table families:

| Table | Responsibility |
| --- | --- |
| `drive_space` | Space identity, tenant, owner subject, space type, lifecycle, version, audit timestamps. |
| `drive_knowledge_space_profile` | Knowledge-base binding, ingestion policy, indexing policy, and knowledge-specific lifecycle. |
| `drive_ai_generation_space_profile` | AI generation scope, generated artifact retention policy, prompt/output retention policy. |
| `drive_app_upload_space_profile` | App upload binding by tenant, app id, app resource type/id, upload policy. |
| `drive_node` | Node identity, parent, node type, name, lifecycle, content state, version, audit timestamps. |
| `drive_storage_provider` | Provider kind, endpoint, bucket binding, credential reference, capabilities, status. |
| `drive_storage_object` | Concrete object/version facts: provider, bucket, object key, version, etag, checksum, size, content type, lifecycle. |
| `drive_upload_session` | Upload session identity, target space/node/object, idempotency key, state, expiry, policy. |
| `drive_upload_part` | Multipart part numbers, etags, size, checksum, state, and completion order when multipart is used. |
| `drive_download_grant` | Optional persisted audit/control record for signed download grants when policy requires it. |
| `drive_quota_usage` | Optional quota and usage accounting by tenant, space, provider, or policy scope. |
| `dr_drive_upload_item` | Drive Uploader task/content lifecycle fact: tenant, organization, actor, app/resource, profile, content group, size, retention, space/node/session, counters, and cleanup status. |
| `dr_drive_upload_part` | Drive Uploader resumable multipart fact: part number, offset, size, checksum, object target, etag, uploaded state, and idempotent mark-uploaded state. |
| `dr_drive_file_sensitive_operation` | Sensitive file operation ledger for upload completion, soft delete, hard delete, restore, share changes, permission changes, and download grants with required pre-operation snapshots. |

Drive implementation may split tables for performance, but the ownership boundary must not move into application modules.

Uploader statistic facts are Drive-owned. Application domains may keep read-model references or aggregate projections, but they must not create source-of-truth upload statistic tables, upload counter tables, or app-local upload part tables for SDKWork-owned files.

### 5.2 Business Reference Tables

When a domain needs to attach Drive resources to business state, it should use a relation table shaped like this:

```text
<domain>_<entity>_drive_ref
  id
  tenant_id
  organization_id
  owner_type
  owner_id
  owner_version
  drive_role
  drive_space_id
  drive_node_id
  drive_uri
  media_kind
  media_source
  mime_type
  size_bytes
  checksum_algorithm
  checksum_value
  media_resource_snapshot
  resource_hash
  sort_order
  lifecycle_status
  retention_policy_code
  created_at
  updated_at
```

For media-specific domains, `drive_role` may be named `media_role`.

Rules:

- Business tables `MUST NOT` store `bucket`, `object_key`, provider endpoint, provider credential reference, or presigned URL as the source of truth.
- Business tables `MUST` reference Drive by `drive_space_id + drive_node_id` or by `drive_uri`.
- Business tables `MAY` store a `MediaResource` snapshot for read performance, immutable message history, or search projection, but Drive remains the storage authority.
- Business tables `MAY` store a Drive storage object id only when Drive exposes it as a stable public or internal reference. They must not store raw object keys to simulate that id.
- Cross-tenant sharing must be represented by Drive access policy or explicit business authorization. It must not be inferred from a shared URL.

## 6. HTTP API Contract

Drive APIs follow `API_SPEC.md` and use the standard prefixes:

- App API: `/app/v3/api/drive`
- Backend API: `/backend/v3/api/drive`

### 6.1 App API

The app API exposes user/application file workflows:

| Resource | Required operations |
| --- | --- |
| `/drive/spaces` | Create/list spaces allowed for the caller. |
| `/drive/nodes` | Create folders/files, list children, retrieve metadata, update names, move, delete according to policy. |
| `/drive/uploader/uploads` | Prepare or resume a Drive Uploader task and resolve the upload space, attribution, retention, profile, upload session, and already uploaded parts. |
| `/drive/uploader/uploads/{uploadItemId}/parts/{partNo}` | Mark an uploaded Drive Uploader part as accepted; this operation is idempotent for retry and resumable upload recovery. |
| `/drive/upload_sessions` | Create idempotent upload sessions. |
| `/drive/upload_sessions/{sessionId}/parts/{partNo}` | Reserve or retrieve upload part grants when multipart is supported. |
| `/drive/upload_sessions/{sessionId}/complete` | Complete an upload and return the Drive resource plus `MediaResource` mapping when applicable. |
| `/drive/upload_sessions/{sessionId}/abort` | Abort an upload session. |
| `/drive/nodes/{nodeId}/download_grants` | Create a short-lived download grant or delivery URL. |
| `/drive/nodes/{nodeId}/content` | Read the bytes of one active file node on the same origin, without following a presigned provider URL. |

#### 6.1.1 Same-Origin Node Content Read

`nodes.content.retrieve` (`GET /app/v3/api/drive/nodes/{nodeId}/content`) `MUST` exist so an authenticated client that is confined to a single origin can read a Drive file's bytes without following a presigned storage-provider URL.

Rules:

- The operation `MUST` require the same reader role as `nodes.downloadUrls.retrieve` and `MUST` resolve the active node before reading.
- The success body `MUST` be the standard `SdkWorkApiResponse` envelope carrying a bounded content payload, following `API_SPEC.md` section 15.1.1. It `MUST NOT` return a raw `application/octet-stream` success body, because the `app-api` SDK family does not permit a non-JSON success schema. Model the payload on `sandboxFileContents.retrieve`.
- The payload `MUST` carry an explicit `encoding` (`utf8` or `base64`) so a binary artifact survives the JSON boundary, plus the artifact `sizeBytes`, the returned range, and a `hasMore` flag. A client `MUST` treat a short read against `sizeBytes` as a failure rather than publishing a truncated artifact.
- The response `MUST` be bounded. The contract `MUST` declare the bound, and the handler `MUST` reject an over-bound request with the payload-too-large result code instead of silently truncating.
- A caller that needs more than the bound `MUST` read successive ranges within the bound. This operation `MUST NOT` be treated as a bulk-download mechanism: large artifacts continue to use download grants, download packages, or range streaming per the transfer rules in this spec.
- The operation `MUST NOT` expose the storage provider, bucket, object key, credentials, or a signed provider URL across this boundary. It returns content bytes only.
- OperationIds must use SDKWork resource style, for example `spaces.create`, `nodes.children.list`, `uploader.uploads.create`, `uploader.uploads.parts.markUploaded`, `uploadSessions.parts.presign`, `uploadSessions.complete`, `nodes.content.retrieve`, and `downloadGrants.create`.

### 6.2 Backend API

The backend API exposes operator and admin workflows:

| Resource | Required operations |
| --- | --- |
| `/drive/storage_providers` | Register, list, update, disable, and health-check providers. |
| `/drive/spaces` | Admin list, inspect, quota control, policy assignment. |
| `/drive/nodes` | Admin inspect and lifecycle actions. |
| `/drive/storage_objects` | Reconciliation, quarantine, retention, deletion, provider diagnostics. |
| `/drive/upload_sessions` | Inspect, expire, abort, or repair sessions. |
| `/drive/policies` | Upload, download, retention, scanning, and quota policies. |

Rules:

- Upload/file/object-storage APIs belong to Drive. A business API may initiate a domain command that internally calls Drive, but it must not define a parallel upload session or object lifecycle contract.
- API responses that expose application-usable files should return a Drive resource DTO and, when the file is media-like, a `MediaResource` built from the Drive mapping in this spec.
- Presigned URLs may appear only in Drive upload/download grant responses. Business DTOs must not include presigned URLs as persisted identity.
- Provider bucket/object details are allowed only in Drive backend/admin DTOs or internal diagnostic DTOs with proper authorization.
- OperationIds must use SDKWork resource style, for example `spaces.create`, `nodes.children.list`, `uploader.uploads.create`, `uploader.uploads.parts.markUploaded`, `uploadSessions.parts.presign`, `uploadSessions.complete`, and `downloadGrants.create`.

### 6.3 Drive Uploader App API

Drive Uploader App API is the remote application upload adapter over the Drive server-side uploader service. It is required when browser, desktop renderer, H5/Capacitor, Flutter, mini-program, iOS, Android, HarmonyOS, or other non-in-process clients upload user-selected files into SDKWork-owned storage.

Required route contract:

| OperationId | Method and path | Purpose |
| --- | --- | --- |
| `uploader.uploads.create` | `POST /app/v3/api/drive/uploader/uploads` | Create or resume an upload task with verified tenant, organization, actor/operator, and app identity plus client-supplied resource, profile, file metadata, retention, and target-space intent. |
| `uploader.uploads.parts.markUploaded` | `PUT /app/v3/api/drive/uploader/uploads/{uploadItemId}/parts/{partNo}` | Record that a part was uploaded to the Drive-granted provider target. |
| `uploadSessions.parts.presign` | `PUT /app/v3/api/drive/upload_sessions/{uploadSessionId}/parts/{partNo}` | Return or refresh the short-lived upload grant for one part. |
| `uploadSessions.complete` | `POST /app/v3/api/drive/upload_sessions/{uploadSessionId}/complete` | Complete the Drive upload session and return stable Drive resource identity. |

Rules:

- Drive App API handlers `MUST` delegate to the Drive server-side uploader service or equivalent Drive-owned application service. They must not reimplement upload-space resolution, object-key planning, retention cleanup, part validation, or statistic recording in route code.
- The create request `MUST` carry only upload business intent: `appResourceType`, `appResourceId`, optional `scene`, optional `source`, `uploadProfileCode`, content metadata, target policy, and retention. `appId`, tenant, organization, actor, authenticated user, and operator attribution `MUST` come from the verified authenticated runtime and framework-injected `WebRequestContext`; an approved anonymous/share flow `MUST` use its verified anonymous principal and share context. These ambient identity values `MUST NOT` be accepted from client-writable body, query, header, or generated SDK method inputs.
- Raw `shareToken` is allowed only on prepare requests that target an explicit shared Drive folder. Drive must hash or otherwise protect the token before lookup and must not store or return the raw token.
- Business APIs that need an uploaded file `MUST` receive a Drive reference, Drive-backed `MediaResource`, or business relation id. They must not expose `/upload`, `/presign`, `/complete`, or file-part endpoints that duplicate Drive Uploader.
- Server-side Rust code in the same trusted backend should call the Drive server-side uploader service directly instead of calling these App API routes over HTTP.

## 7. RPC Contract

Drive RPC contracts follow `RPC_SPEC.md` and are peer adapters over the same Drive domain services used by HTTP.

Rules:

- Drive storage-control RPC may expose Drive-specific messages such as `DriveReference`, `DriveSpace`, `DriveNode`, `DriveUploadSession`, and `DriveDownloadGrant`.
- Business RPC services must use Drive references or `sdkwork.common.v1.MediaResource` for file/media payloads; they must not expose provider bucket/object identity unless they are Drive backend/internal services.
- Large file transfer should use Drive upload sessions, download grants, or range streaming. Business RPC services must not add ad hoc client streaming uploads unless Drive explicitly owns the stream.
- A bounded same-origin content read (`nodes.content.retrieve`) is for inspection and for clients that cannot leave their origin. It is not a substitute for the transfer mechanisms above; a caller that needs a large artifact uses download grants, download packages, or range streaming.
- Drive RPC methods must map to equivalent HTTP operationIds where both surfaces exist.

Recommended common reference:

```proto
message DriveReference {
  string drive_uri = 1;
  string space_id = 2;
  string node_id = 3;
  string node_version = 4;
}
```

## 8. SDK Contract

Drive SDKs are generated from Drive OpenAPI/proto contracts and follow `SDK_SPEC.md`. Drive SDK workspace layout, OpenAPI authority file placement, derived generator inputs, and generated artifact placement follow `SDK_WORKSPACE_GENERATION_SPEC.md` as the subordinate detail standard.

Standard packages:

| Surface | Package |
| --- | --- |
| App HTTP SDK | `sdkwork-drive-app-sdk` / `@sdkwork/drive-app-sdk` |
| Backend HTTP SDK | `@sdkwork/drive-backend-sdk` |
| App RPC SDK | `@sdkwork/drive-app-rpc-sdk` when RPC is enabled |
| Backend RPC SDK | `@sdkwork/drive-backend-rpc-sdk` when RPC is enabled |

Rules:

- Frontend upload services must use the generated Drive app SDK for upload sessions, completion, node metadata, and download grants.
- A frontend that is confined to a single origin must read Drive bytes through the generated `drive.nodes.content.retrieve` method rather than resolving a download URL and issuing a raw HTTP request to the provider origin. The read is bounded, so multiple ranges may be required for a large artifact.
- `backend-admin` consoles must use the generated Drive backend SDK for provider, policy, quota, and diagnostic workflows.
- Business SDKs such as IM, commerce, user profile, or app manifest SDKs should receive Drive references or `MediaResource` payloads. They must not duplicate Drive upload operations.
- Consumers must not patch missing Drive SDK methods with raw HTTP, manual auth headers, direct provider SDK calls, or local generated-client forks. Fix Drive OpenAPI/proto and regenerate.

### 8.1 Drive Uploader SDK Contract

`sdkwork-drive-app-sdk` must expose a high-level composed uploader surface. Generated transport operations remain generated output; composed uploader orchestration may live in the approved SDK composed layer.

Required high-level client methods:

```text
client.uploader.upload()
client.uploader.uploadByProfile()
client.uploader.uploadVideo()
client.uploader.uploadImage()
client.uploader.uploadAudio()
client.uploader.uploadDocument()
client.uploader.uploadArchive()
client.uploader.uploadText()
client.uploader.uploadDataset()
client.uploader.uploadAttachment()
client.uploader.uploadAvatar()
client.uploader.uploadThumbnail()
```

The composed client may internally use generated operations such as `uploader.uploads.create`, `uploader.uploads.parts.markUploaded`, `uploadSessions.parts.presign`, and `uploadSessions.complete`. It may also own local state-store, part-planner, checksum, fingerprint, queue, concurrency, and progress helpers. Feature code outside the Drive SDK must not duplicate that orchestration.

Standard upload profiles:

```text
generic
video
image
audio
document
archive
text
dataset
attachment
avatar
thumbnail
```

Profile selection controls validation, default retention, chunk size, concurrency, checksum rules, content-type grouping, and post-processing hints. It must not create a separate upload implementation. A new profile requires a Drive governance/API/SDK update, not an application-local enum.

Generated SDK output `MUST NOT` be hand-edited. If `client.uploader.*` cannot perform a required upload flow, update Drive OpenAPI, product service, App API adapter, and SDK composed layer, then regenerate and verify the SDK.

## 9. Application Upload Flow

All SDKWork application uploads enter Drive through one of these modes:

| Mode | Required entry point | Owns | Forbidden |
| --- | --- | --- | --- |
| Client upload from browser, desktop renderer, tablet, H5/Capacitor, Flutter, mini-program, iOS, Android, or HarmonyOS | `sdkwork-drive-app-sdk` high-level `client.uploader.*` | file picker integration, transient preview/progress, local resumable state, SDK calls | app-local presign code, raw Drive App API HTTP, provider SDK calls, object-key generation |
| Server-side Rust upload for generated/imported/transformed bytes | `sdkwork-drive-uploader-service` crate or approved Drive server-side uploader facade | server byte source, actor/resource attribution, retention/profile choice, Drive service call | calling `/app/v3/api/drive/uploader/*` over HTTP inside the same Rust backend, direct S3/OSS/MinIO/local file lifecycle |
| Business API command that associates a file with a domain aggregate | application-owned app/backend SDK command accepting Drive reference, Drive-backed `MediaResource`, or relation id | domain relation, business validation, authorization | duplicate `/upload`, `/presign`, `/complete`, upload-session, or file-part endpoints |
| `backend-admin` provider, quota, policy, and diagnostic work | Drive backend SDK or Drive backend service | provider/policy/quota/admin lifecycle | using app upload flow for operator storage management |

Every upload-capable application must declare its canonical `appId` in application identity and runtime contracts so the authenticated runtime and `WebRequestContext` resolve it authoritatively. Its local component spec, architecture spec, or runbook must define canonical `appResourceType`, `appResourceId`, `scene`, `source`, and allowed `uploadProfileCode` values. These names must be stable enough for tenant, user, app, resource, and profile usage reports.

Standard frontend flow:

```text
local File / picker asset
  -> sdkwork-drive-app-sdk client.uploader.* normalizes metadata
  -> Drive App API prepares or resumes uploader task
  -> SDK plans parts and requests Drive upload grants
  -> SDK uploads bytes to the granted provider URL or Drive streaming endpoint
  -> SDK marks each uploaded part through Drive Uploader
  -> Drive app SDK completes upload session
  -> Drive returns Drive resource + optional MediaResource
  -> business service submits Drive reference / MediaResource to business SDK
```

Rules:

- UI-local `File`, object URL previews, retry counters, and progress state are transient.
- Presigned upload/download URLs are service-local grants and must not enter business forms as identity.
- Business form state should carry `driveUri`, `driveSpaceId`, `driveNodeId`, or `MediaResource`, depending on the contract.
- Cache keys for persisted file/media resources should use `drive_uri`, `drive_node_id`, or `MediaResource.id`, not signed delivery URLs.
- Browser code must not construct provider object keys or call S3/OSS/MinIO SDKs directly.
- Feature code must not call raw `fetch`, `axios`, or generic request helpers against `/app/v3/api/drive/uploader/*`, `/app/v3/api/drive/upload_sessions/*`, S3, OSS, MinIO, or local object-storage endpoints. The only expected raw byte upload in browser/mobile code is the Drive SDK composed uploader's internal call to the short-lived provider upload URL returned by Drive.
- Feature service layers, not UI components, `MUST` supply only selected content and upload business intent: `appResourceType`, `appResourceId`, optional `scene`, optional `source`, `uploadProfileCode`, target policy, and retention. They `MUST NOT` pass `appId`, `tenantId`, `organizationId`, current `userId`, actor/operator identifiers, or equivalent ambient identity as generated SDK method inputs or client-writable request fields; the Drive SDK and App API derive those dimensions from the verified authenticated runtime and `WebRequestContext`. UI components may select files and display progress, but they do not invent statistic dimensions.
- The SDK may persist local resumable state such as fingerprint, task id, progress, and completed parts for acceleration. Drive server state remains authoritative and must be queried during prepare/resume. Without an explicit `taskId`, every new upload selection MUST get a fresh task identity, never one derived solely from file metadata; explicit retries MAY reuse the same `taskId` to resume an unfinished session. File fingerprint alone MUST NOT be used to reuse a completed session for a another selection of identical bytes.

### 9.1 Server-Side Rust Upload

Rust services that generate, import, transform, or receive trusted server-side bytes use the Drive server-side uploader service directly.

Required service boundary:

```rust
use sdkwork_drive_uploader_service::service::{
    DriveUploaderService, PrepareUploaderUploadCommand, MarkUploaderPartUploadedCommand,
    UploaderActor, UploaderRetention, UploaderTarget,
};
```

Rules:

- Rust upload callers `MUST` build `PrepareUploaderUploadCommand` or an approved facade command with tenant, optional organization, `UploaderActor`, `app_id`, `app_resource_type`, `app_resource_id`, optional `scene`, optional `source`, `upload_profile_code`, file fingerprint, original file name, content type, content length, chunk size, `UploaderTarget`, `UploaderRetention`, operator, and time.
- Use `UploaderActor::System` for background jobs and system imports, `UploaderActor::User` for user-initiated backend processing, and `UploaderActor::Anonymous` only for explicitly allowed anonymous upload flows.
- Use `UploaderTarget::AutoUploadSpace` by default. Explicit target-space uploads require Drive permission validation; anonymous/external explicit target uploads require an active writer share-link token.
- Use `UploaderRetention::LongTerm` for durable business files and `UploaderRetention::Temporary` for temporary imports, transient generated content, or expiring processing artifacts. Cleanup behavior is owned by Drive maintenance jobs.
- Profile helpers such as `prepare_video_upload`, `prepare_image_upload`, or approved `upload_*_bytes` helpers are shortcuts only. They must delegate to the same profile-driven Drive Uploader core.
- Rust services `MUST NOT` build object keys, create Drive upload sessions directly, maintain part facts, call storage providers directly, write app-local files as durable SDKWork content, or call Drive App API over HTTP when they can depend on the Drive server-side uploader service.
- External non-Rust services that cannot link the Drive server-side uploader service may use Drive App API or an approved generated Drive SDK, but they still follow the same attribution, profile, retention, and business-reference rules.

### 9.2 Cross-Module Content Storage Through Rust Crates

A Rust backend module that owns non-Drive business content but stores bytes in Drive
(`sdkwork-documents`, `sdkwork-knowledgebase`, CMS media, generated artifacts) `MUST`
integrate Drive by linking the Drive Rust crates in-process instead of calling Drive HTTP
APIs. The same-process crate boundary is the canonical integration path.

Required crates:

```rust
sdkwork_drive_workspace_service   // spaces, nodes, uploader service/store
sdkwork_drive_object_runtime      // storage provider resolution and object store
sdkwork_drive_config              // Drive database configuration
sdkwork_drive_storage_contract    // object store contract
```

Rules:

- The consuming module `MUST` create a dedicated Drive PostgreSQL pool from the same
  database URL through a Drive-owned bootstrap helper, install the Drive schema, and keep
  that pool separate from its own pool. It `MUST NOT` issue raw SQL against `dr_*` tables,
  and `MUST NOT` assume the Drive schema is installed by another process.
- Standalone/local deployments `MUST` seed an active Drive storage provider (the
  `local_filesystem` provider for the module bucket) through the same bootstrap path;
  cloud deployments `MUST` resolve an existing active provider. A missing or inactive
  provider fails the write rather than falling back to app-local files.
- Space creation `MUST` use `SqlDriveSpaceService` with a typed `DriveSpaceType`; a module
  that owns a dedicated content space declares its own type (for example `documents`) and
  persists the returned space id in its own metadata. It `MUST NOT` reuse `personal` or
  invent space ids outside the Drive contract.
- File and folder creation `MUST` use `SqlDriveWorkspaceService::ensure_nodes` with
  `DriveWorkspaceObjectRef` values produced by the Drive uploader/object store. Object keys,
  buckets, part facts, and provider credentials `MUST NOT` be constructed by the consuming
  module.
- Byte upload `MUST` use `DriveUploaderService::upload_bytes` (or an approved profile
  helper) with `PrepareUploaderUploadCommand`. `UploaderTarget::Space` requires a validated
  target space; `UploaderTarget::AutoUploadSpace` is the default when the module has no
  dedicated space.
- Every upload `MUST` carry tenant, `app_id`, `app_resource_type`, `app_resource_id`,
  actor, profile, retention, and operator attribution. Business modules persist only the
  returned Drive node id, space id, content version, content type, and checksum.
- Reads `MUST` resolve the Drive node through `SqlDriveWorkspaceService` and stream bytes
  through the Drive object store. A module `MUST NOT` open the provider bucket directly,
  trust a client-supplied node id without tenant scoping, or expose stored object keys.
- The consuming module `MUST NOT` call `/app/v3/api/drive/*` or any Drive HTTP surface from
  the same Rust backend when the crates above can be linked. HTTP is reserved for external
  non-Rust callers and for clients that cannot share the process boundary.
- Publishing `MUST` be transactional in the business database and idempotent in Drive:
  re-publishing replaces the node content through a new uploader task and bumps the
  stored content version; a failed Drive write leaves the previous published revision
  intact and returns a typed error.
- Deleting business content `MUST` delete or trash the Drive node through the Drive
  service boundary in the same operation or a recorded cleanup job. Orphaned Drive nodes
  are not an acceptable steady state.
- Cross-module Drive access is a trusted backend boundary. The consuming module `MUST`
  derive the tenant from its verified request context, never from a request body or
  projection header, and must scope every Drive query by that tenant.

### 9.3 Attribution And Statistics

Every Drive Uploader task must be attributable across these dimensions:

| Dimension | Required meaning |
| --- | --- |
| tenant | Tenant that owns or is charged for the upload. |
| organization | Optional organization/team attribution for analytics and quota. |
| actor | User, anonymous actor, or system/operator identity that initiated the upload. |
| app | Stable `appId` of the application or product module. |
| app resource | Stable `appResourceType` and `appResourceId` for the owning aggregate or draft task. |
| scene/source | Workflow and source labels such as `chat_message`, `catalog_image`, `avatar`, `admin_import`, `ai_generated`, or `migration_job`. |
| profile | Standard `uploadProfileCode`. |
| content | Content type, content type group, size, checksum, original filename, part count, and chunk size. |
| Drive target | Space, node, upload session, storage object, and target policy. |
| retention | Long-term or temporary retention mode, expiry, cleanup action, and hard-delete timing. |

Usage, quota, billing, tenant reports, user reports, and product analytics should aggregate from Drive uploader facts, not app-local counters. Application domains may keep denormalized read models for query performance, but Drive remains the source of truth for upload lifecycle and statistics.

### 9.4 Resumability, Retention, And Cleanup

Resumable upload is a Drive Uploader capability. The SDK may compute `fileFingerprint`, `taskId`, checksum, content type, original filename, `chunkSizeBytes`, and local progress state, but Drive owns task and part facts.

Required resumable sequence:

```text
1. SDK or server caller computes stable file/task metadata.
2. Drive Uploader prepare creates or resumes the task and resolves the Upload space.
3. Caller uploads only missing parts through Drive-granted upload targets.
4. Caller marks each uploaded part through Drive Uploader.
5. Drive validates part facts, checksum, size, target object, and policy.
6. Drive completes the upload session and returns stable Drive identity.
7. Business service persists only Drive reference or MediaResource relation.
```

Retention modes:

```text
long_term
temporary
```

Temporary retention must include TTL and cleanup behavior such as soft delete, hard delete, and optional second-stage hard-delete timing. Maintenance jobs such as `expired_upload_content_sweep` and `abandoned_upload_task_sweep` own cleanup. Automatic soft delete or hard delete must write audit records and `dr_drive_file_sensitive_operation` snapshots.

### 9.5 Upload Space Ownership

Drive Uploader uses the business display name `Upload`; the persisted Drive space type remains `app_upload` for generic application uploads. When the normalized upload `scene` is `im`, Drive Uploader must use the business display name `IM` and persisted Drive space type `im`.

Default space ownership:

- Anonymous uploads use an app-owned Upload space with owner subject similar to `app:{appId}:anonymous`.
- Logged-in user uploads use the user's Upload space.
- System uploads use an app-owned system Upload space with owner subject similar to `app:{appId}:system`.
- IM uploads use `scene = im`, source labels such as `chat_message`, and an `im` space. The same actor ownership rules apply: logged-in user IM uploads are user-owned, anonymous IM uploads are app-owned anonymous spaces, and system IM uploads are app-owned system spaces.
- Organization attribution is stored on uploader metadata and reporting facts. It does not require every user upload to be placed in an organization-owned space.

Explicit target-space uploads are allowed only when Drive validates the active target space and writer/owner permission for the caller. Anonymous or external explicit target uploads require an active writer share-link token accepted only by the prepare request; raw share tokens must not be stored or returned.

## 10. Drive-Backed MediaResource Profile

`MEDIA_RESOURCE_SPEC.md` defines the `MediaResource` shape. This section defines the Drive-backed mapping.

Required mapping for SDKWork-owned object-storage resources:

| `MediaResource` field | Drive-backed value |
| --- | --- |
| `id` | Stable Drive node id, or a Drive media projection id if Drive exposes one. |
| `kind` | Derived from Drive content type, domain role, or explicit caller metadata. |
| `source` | `drive`. |
| `uri` | `drive://spaces/{spaceId}/nodes/{nodeId}`. |
| `objectBlobId` | Stable Drive storage object/version id when Drive exposes one; otherwise omit and rely on `uri` plus Drive metadata. |
| `fileName` | Drive node display name or original filename policy result. |
| `mimeType` | Drive content type after validation/sniffing. |
| `sizeBytes` | Drive content length as a JSON string. |
| `checksum` | Drive checksum, preferably SHA-256. |
| `url` | Optional short-lived delivery hint from Drive download grant. |
| `access` | Visibility and expiry derived from Drive policy and business authorization. |
| `metadata.drive` | Drive metadata such as `spaceId`, `nodeId`, `spaceType`, `nodeVersion`, and policy codes. |

Drive-backed example:

```json
{
  "id": "node_01HR6P7ZJQ4A7M2CKA9F0P6R7S",
  "kind": "image",
  "source": "drive",
  "uri": "drive://spaces/space_app_upload_01/nodes/node_01HR6P7ZJQ4A7M2CKA9F0P6R7S",
  "fileName": "demo.png",
  "mimeType": "image/png",
  "sizeBytes": "424242",
  "checksum": {
    "algorithm": "sha256",
    "value": "3f786850e387550fdab836ed7e6dc881de23001b000000000000000000000000"
  },
  "access": {
    "visibility": "tenant"
  },
  "metadata": {
    "drive": {
      "spaceId": "space_app_upload_01",
      "nodeId": "node_01HR6P7ZJQ4A7M2CKA9F0P6R7S",
      "spaceType": "app_upload",
      "nodeVersion": "1"
    }
  }
}
```

Rules:

- Business APIs must not require `bucketId` or `objectKey` in a Drive-backed `MediaResource`.
- Drive internal/admin APIs may expose bucket/object fields for operations and diagnostics, but those fields must not be copied into business state.
- `url` in a Drive-backed `MediaResource` is optional and temporary. Clients must use Drive download grants when a fresh URL is needed.
- AI-generated or edited media must include `ai` provenance in addition to Drive metadata.

## 11. Special Space Profiles

### 11.1 Knowledge Base

Knowledge-base files use `knowledge_base` spaces. Ingestion, parsing, chunking, embedding, index status, source document identity, and reindex policy must be attached to the Drive space profile or a knowledge-domain relation that references Drive. The knowledge domain must not store duplicate file bytes or object keys.

### 11.2 AI Generated

Generated images, audio, video, documents, model artifacts, and edited media use `ai_generated` spaces unless a application-specific app upload policy is explicitly selected. AI provenance belongs in `MediaResource.ai` and/or Drive-linked generation records. Provider URLs that expire must be imported into Drive or represented as provider assets with explicit refresh rules before becoming SDKWork-owned business state.

### 11.3 App Upload

Application uploads use `app_upload` spaces bound by `app_id`, `app_resource_type`, and `app_resource_id`. Examples include product catalog media, user avatars, approval documents, app manifest screenshots, and exported reports.

### 11.4 IM

Instant-messaging uploads use `im` spaces when the Drive Uploader request has `scene = im`. IM business modules must still use Drive Uploader and persist only Drive references or Drive-backed `MediaResource` snapshots; they must not create IM-owned upload-session, object-blob, presign, bucket, or object-key storage.

## 12. Security And Privacy

Rules:

- Every Drive resource must be tenant-scoped.
- Authorization must be evaluated by Drive policy and the calling business context. A valid Drive node id alone is not authorization.
- Upload policy must define allowed MIME types, size limits, extension policy, checksum requirements, scanning rules, and retention.
- Drive must verify content length, checksum where supplied, and content type. File extension alone is not enough.
- Signed upload/download grants must be short-lived and auditable.
- Logs must not contain credentials, signed URL query strings, private headers, provider secrets, or raw user file content.
- File metadata may contain personal or sensitive data and must follow `PRIVACY_SPEC.md`.
- Public files still need owner, tenant, checksum, size, MIME type, lifecycle, and deletion policy.

## 13. Events And Observability

Drive events follow `EVENT_SPEC.md`. Standard event names should use the `drive.` prefix, for example:

- `drive.space.created`
- `drive.node.created`
- `drive.node.deleted`
- `drive.upload_session.created`
- `drive.upload_session.completed`
- `drive.uploader.upload_prepared`
- `drive.uploader.part_uploaded`
- `drive.uploader.upload_completed`
- `drive.uploader.content_expired`
- `drive.object.quarantined`
- `drive.download_grant.created`

Observability follows `OBSERVABILITY_SPEC.md`:

- Trace Drive upload/session/download operations across SDK, API, Drive service, and provider adapter.
- Record provider latency, error kind, retry count, object size, grant expiry, upload completion time, upload profile, content type group, part count, tenant, actor type, app id, app resource type, and source/scene where safe.
- Do not emit high-cardinality object keys or signed URLs as metric labels.

## 14. Forbidden Technical Debt

New SDKWork code `MUST NOT` introduce:

- App-owned object blob tables such as `<application_code>_object_blob`, `<domain>_media_asset`, or `<domain>_upload_session` when the purpose is file storage lifecycle.
- App-owned storage provider registries or provider credential tables.
- App-owned presign services, direct S3/OSS/MinIO browser SDK flows, or hidden raw HTTP upload endpoints.
- Long-term `url`, `file_url`, `image_url`, `thumbnail_url`, `asset_url`, or `download_url` columns for SDKWork-owned files/media.
- Bucket/object key storage in arbitrary business JSON.
- Dual-write compatibility mirrors between old media tables and Drive for new unpublished applications.
- Business APIs that return provider bucket/object identity as normal application DTOs.
- Frontend services that bypass Drive SDK because a generated method is missing.
- App-local uploader widgets, service facades, upload queues, resumable-state tables, or upload statistic counters that bypass `sdkwork-drive-app-sdk client.uploader.*`.
- Server-side Rust services that upload SDKWork-owned files by calling S3/OSS/MinIO/local filesystem provider APIs directly instead of `DriveUploaderService` or an approved Drive server-side uploader facade.
- Rust services in the same trusted backend that call `/app/v3/api/drive/uploader/*` over HTTP instead of using the Drive server-side uploader service.
- Business APIs that expose duplicate file upload, presign, upload-session, file-part, object-key, or completion endpoints for SDKWork-owned files.
- Application-local upload profile enums that diverge from Drive standard profiles.

If a capability is missing in Drive, the standard fix is to add it to `sdkwork-drive`, update the Drive API/RPC contract, regenerate the Drive SDK, and then consume it from the business module.

## 15. Adoption Rules

New SDKWork applications and unpublished modules must adopt Drive directly with no compatibility layer.

When removing a legacy app-local storage implementation:

1. Delete app-local storage provider, upload session, media asset, and presign lifecycle ownership.
2. Create or reuse a Drive `app_upload`, `im`, `knowledge_base`, or `ai_generated` space.
3. Upload/import files into Drive and resolve `drive_space_id`, `drive_node_id`, and `drive_uri`.
4. Store only business relation rows and optional `MediaResource` snapshots in the business domain.
5. Update API/RPC/SDK/frontend contracts to use Drive references and `MediaResource`.
6. Delete bare URL and raw object-key fields from business persistence and DTOs.

Legacy compatibility is allowed only for already published external contracts with a documented governance exception. It is not allowed as a convenience for new SDKWork-owned work.

## 16. Review Checklist

- [ ] File/upload/object-storage lifecycle is owned by Drive.
- [ ] Business schemas store `drive_space_id`, `drive_node_id`, `drive_uri`, or `MediaResource` snapshots, not provider object keys.
- [ ] Client upload services use `sdkwork-drive-app-sdk client.uploader.*` and keep `File`, object URLs, local progress, local resumable state, and presigned URLs transient.
- [ ] Server-side Rust uploads use `DriveUploaderService`, `PrepareUploaderUploadCommand`, or an approved Drive server-side uploader facade rather than HTTP App API calls or provider SDK calls.
- [ ] Upload session preparation, part presign, part mark-uploaded, completion, abort, and download grants use Drive APIs, Drive SDKs, Drive RPC, or Drive server-side components.
- [ ] Every upload derives tenant, organization when applicable, user/anonymous/system actor, operator, and `appId` from verified request/runtime context; callers supply only app-resource, scene/source, profile, content, target, and retention intent, with no ambient identity accepted as client-writable input.
- [ ] Upload profiles use Drive standard codes and do not fork application-local upload implementations.
- [ ] Usage/stat dashboards and quota reports aggregate from Drive uploader facts, not app-local counters.
- [ ] Drive-backed `MediaResource` values use `uri = drive://spaces/{spaceId}/nodes/{nodeId}`.
- [ ] Provider credentials, bucket names, object keys, and signed URLs do not leak into business DTOs or persisted business state.
- [ ] AI-generated media and knowledge-base files use the correct Drive special space profile.
- [ ] Security review covers tenant isolation, authorization, MIME/size/checksum validation, scanning, retention, signed URL expiry, and logging.
- [ ] Observability records provider and upload lifecycle metrics without exposing secrets or high-cardinality signed URLs.
- [ ] Missing Drive capabilities are fixed in Drive contracts and generated SDKs, not patched with app-local storage code.

## 17. Website Content Local Delivery Cache

Drive-backed published websites (drive website roots) are served by
`sdkwork-webserver` from storage-provider objects. Because published node
content is **immutable per version**, the webserver `MAY` keep a local disk
cache of the byte payloads so repeat requests avoid provider round trips.

### 17.1 Cache Identity And Immutability

- The cache key `MUST` be `SHA-256(tenant_scope_hash ‖ website_root_uuid ‖ logical_node_version_id)`.
  The key binds the logical content identity, so a new published version is a
  new key and stale entries become unreachable garbage, not a correctness risk.
- Cached entries `MUST` be treated as immutable. Writers `MUST NOT` modify an
  already-published entry in place; conflicting publishes of the same key are
  dropped (first writer wins).
- Authorization, conditional requests, and version pinning remain the
  responsibility of metadata resolution (`resolve_resource`), which runs on
  every request. Only the byte payload is cached.

### 17.2 Storage Layout And Atomic Publish

- Entries live under the environment-segmented root
  `<cache_root>/<environment>/<2-hex-shard>/<key>` where `<cache_root>`
  defaults to `/opt/deploy/drive/website-cache` (see
  `SDKWORK_WEBSERVER_SPEC.md` §17.5 for the host mount).
- The environment path segment `MUST` be sanitized to `[a-z0-9_-]+` to prevent
  path traversal from environment-derived configuration.
- Writes go to a process-unique staging path and publish by atomic rename.
  On Windows (developer environments) a rename onto an existing path fails;
  the implementation `MUST` treat that as first-writer-wins and discard its
  staging file.
- Orphaned staging fills (writer process died mid-fill) `MUST` be swept by
  age at cache open: `*.part` files last modified before a generous TTL (the
  reference implementation uses 6 hours) are removed from the staging
  directory. A crash loop or forced container recycle on a shared host mount
  must never leak staging disk indefinitely. Age is the only
  cross-instance-safe staleness signal (writer PIDs are not comparable
  across containers); a TTL long enough to outlive any live fill keeps the
  sweep safe for concurrent instances.
- Content is addressed by the key above; deduplication across tenants is not
  required and `MUST NOT` be assumed when the cache root is shared.

### 17.3 LRU Bounds And Multi-Instance Races

- The cache `MUST` enforce a total-byte budget and an entry-count budget
  (defaults are deployment inputs, see §17.5 configuration variables).
- An in-process index of live entries is `MUST`; it is rebuilt from the disk
  layout at startup, so caches survive restarts and instances see each
  other's published entries on the shared mount.
- Eviction removes least-recently-touched entries until both budgets hold.
  Eviction `MUST NOT` scan the whole index per victim: the reference
  implementation keeps a stamp-ordered map (`last_access stamp -> key`) and
  pops the minimum in O(log n), so the publish hot path stays cheap at the
  configured 100k-entry bound. Access-time tracking is in-process best
  effort; cross-instance access does not refresh another instance's recency.
  This is acceptable: eviction only affects hit rate, never correctness.
- Multi-instance races on a shared host mount `MUST` be benign:
  - concurrent publishes of the same key → one file wins, the loser discards;
  - an entry evicted between index hit and file open → the open `MUST` be
    treated as a miss and the request re-fetched from upstream.

### 17.4 Failure-Safe Degradation

- Cache open/write failures `MUST NOT` fail the request: staging write
  failures downgrade to pass-through streaming, open failures are misses.
- Only full (non-Range) requests `MUST` populate the cache. Range requests
  are served by slicing an already-cached full object; a Range miss streams
  upstream without backfilling.
- Upstream stream failure after staging started `MUST` discard the staging
  file and never publish a partial entry.

### 17.5 Configuration And Deployment Inputs

- `SDKWORK_DRIVE_WEBSITE_CACHE_ENABLED` (default `true` in the container image).
- `SDKWORK_DRIVE_WEBSITE_CACHE_ROOT` (default `/opt/deploy/drive/website-cache`).
- `SDKWORK_DRIVE_WEBSITE_CACHE_ENVIRONMENT` (deployment environment segment; defaults from the lifecycle environment).
- `SDKWORK_DRIVE_WEBSITE_CACHE_MAX_TOTAL_BYTES` (default `8589934592` = 8 GiB).
- `SDKWORK_DRIVE_WEBSITE_CACHE_MAX_ENTRIES` (default `100000`).

### 17.6 Open-Source Alternatives Evaluation (Normative Rationale)

Implementations `MUST` evaluate existing open-source local-cache libraries
before extending the in-process cache. The evaluation below is the recorded
baseline (2026-09) and `MUST` be re-run if the delivery requirements change.

| Candidate | Fit assessment |
| --- | --- |
| `cacache` (Rust) | Content-addressable store with atomic writes, integrity verification, dedup, and multi-process safety. **Not adopted**: no size-budget LRU eviction, and its public `Reader` has no seek, so HTTP Range serving of large files would require undocumented content-path derivation or O(offset) skip reads. |
| `foyer` (RisingWave) | Hybrid memory+disk block cache. **Not adopted**: entries are serialized into its own block-file format and read back into memory — no file-handle serving, no Range slicing, not multi-process. |
| `lru-disk-cache` (sccache lineage) | Size-budget LRU. **Not adopted**: unmaintained, no integrity guarantees, no entry-count budget, no multi-instance story. |
| `nginx proxy_cache` / Varnish / ATS | Industry-standard HTTP cache proxies. **Not applicable**: the standalone profile forbids stock nginx on the public edge (`NGINX_SPEC.md` §0, `SDKWORK_WEBSERVER_SPEC.md` §17.4) and drive content requires per-request authorization and version pinning inside the Rust data plane. |
| `moka` / `stretto` / `cached` | In-memory caches (the `cached` disk store wraps `cacache`). **Not adopted** for the disk layer. |

Decision: the standard implementation is the thin in-process adapter in
`sdkwork-webserver-drive-provider` (`DriveContentCache`). Its public API is
the replacement seam: `open_cached` / `open_cached_range` / `fill_stream`
hide the storage engine, so adopting a library later (for example `cacache`
for on-read integrity verification, accepting content-path derivation for
Range) is a contained change that does not touch routing or the provider
adapter.

### 17.7 Review Checklist

- [ ] Cache keys bind the logical node version identity, never a mutable path.
- [ ] The environment path segment is sanitized; no traversal from config.
- [ ] Publish is atomic; partial upstream streams never become cache entries.
- [ ] Both budgets (bytes and entries) are enforced and survive restarts.
- [ ] Multi-instance races degrade to misses, never to errors or torn reads.
- [ ] Cache failures downgrade to upstream streaming; logs do not spam.

## 18. Application Upload Declaration Contract

Upload is a **cross-cutting platform capability**, not an application feature. Section 9 states that every upload-capable application must declare canonical `appResourceType`, `appResourceId`, `scene`, `source`, and allowed `uploadProfileCode` values, but the obligation has been prose only: with no declared home and no declared shape, each application invented its own values, and the same repository shipped two conflicting `source` styles for the same capability.

This section makes the obligation executable. It defines where an application declares its upload identity, what the declaration must contain, how the values are named, and what verifies them.

### 18.1 Declaration Home And Format

Every application that performs an upload `MUST` declare its upload identity in one file:

```text
<application-root>/specs/upload.declaration.json
```

- The file is repository-owned authored content. It is not generated and `MUST NOT` be emitted by a materializer that would overwrite authored values.
- The file is the single authority for that application's upload identity. An application `MUST NOT` restate these values in a second local file as a competing authority.
- When a repository hosts several application roots, each root declares its own file. A repository-level declaration is not a substitute.
- `uploadProfileCode` and `appResourceType` values in `upload.declaration.json` and in the calling code `MUST` be identical. The declaration is not documentation of an intent; it is the value that code uses.

Required shape:

```json
{
  "schemaVersion": 1,
  "appId": "sdkwork-deployments-pc",
  "declarations": [
    {
      "appResourceType": "deploy.artifact",
      "appResourceIdKind": "application",
      "scene": "deployment-package",
      "source": "sdkwork-deployments-pc",
      "uploadProfileCode": "archive",
      "retention": "long_term",
      "purpose": "Application deployment package uploaded for release and deployment."
    }
  ]
}
```

The `appId` above is read from the application's own `agent.app.config.json`; it is illustrative of that file, not a fixed literal. An implementation `MUST NOT` copy a value from this example: copy the application's own `backend.appId`.

Field rules:

| Field | Requirement |
| --- | --- |
| `schemaVersion` | `MUST` be `1`. A new schema revision is a Drive-governed change. |
| `appId` | `MUST` equal the application's canonical `appId` from `agent.app.config.json`, which is the `backend.appId` field of that file. It is declared here for cross-checking only; Drive still derives the authoritative `appId` from the authenticated runtime. An application root with no `agent.app.config.json` of its own declares the `backend.appId` of the runnable application root that hosts it. |
| `declarations[]` | `MUST` contain one entry per distinct upload purpose. Two purposes that differ in `appResourceType`, `scene`, or `uploadProfileCode` `MUST` be two entries. Two surfaces of one application that differ **only** in `source` `MUST` also be two entries (see the `source` rule below), but they are one purpose: they share one identity triple. |
| `appResourceType` | `MUST` be a stable dotted business resource type. |
| `appResourceIdKind` | `MUST` be one of `application`, `entity`, or `draft`. It states what the `appResourceId` passed at call time identifies. |
| `scene` | `MUST` be a stable lowercase kebab-case workflow label. |
| `source` | `MUST` be a stable lowercase source label. It is the value sent as the Drive upload `source`; see the naming rules below. |
| `uploadProfileCode` | `MUST` be one of the standard profiles in section 8.1. |
| `retention` | `MUST` be `long_term` or `temporary`. A `temporary` entry `MUST` also declare `retentionTtlSeconds`. |
| `purpose` | `MUST` be a non-empty sentence. It is what a reviewer reads to judge whether the values are right. |

Unknown fields `MUST` be rejected rather than ignored, so a typo in a field name cannot silently drop a declaration dimension.

### 18.2 Naming Rules

These rules exist because unconstrained naming has already produced conflicting values inside one repository.

`appResourceType`:

- Format: `<domain>.<resource>` in lowercase, dot-separated, at least two segments.
- The first segment is the owning business domain, not the client surface and not the package name.
- The resource segment describes the business aggregate or artifact, not the transport: `deploy.artifact`, `catalog.product_image`, `profile.avatar`.

`source`:

- Format: lowercase kebab-case, ASCII letters, digits, and `-` only.
- `source` labels the **call origin** of the upload. It is a stable label, not a transport detail and not a free-form description.
- Choose one of these two forms, and use the same form consistently within one application:
  - the application code, for example `sdkwork-deploy` or `sdkwork-deployments-pc`; or
  - a business source label naming the upload surface, for example `listing-media`, `catalog-import`, `admin-import`.
- A package name, npm specifier, module path, import path, or scoped-identifier string is `FORBIDDEN` as `source`. These are already present in the fleet as debt: the same application shipped both `sdkwork-deployments-pc` and `@sdkwork/deployments-pc-console-publishing` for one capability, which splits one upload origin into two statistic rows.
- `source` `MUST NOT` be composed from a runtime value, the uploaded file's name or type, a user-provided string, or an unbounded enum. It is a declared constant.
- All upload call sites of one application `MUST` agree with the declaration. Where an application declares a business source label, that label is the single value for that surface, and a second surface with a different origin is a new declaration entry rather than a second label for the same entry.

`scene`:

- Format: lowercase kebab-case, ASCII letters, digits, and `-` only.
- `scene` names the workflow, not the file type and not the profile: `deployment-package`, `chat-message`, `catalog-image`, `admin-import`.
- `scene` `MUST NOT` be dynamically composed from a user-supplied value or from an unbounded enum. A per-kind suffix is allowed only when the kind set is closed and enumerated elsewhere in the application contract, and even then a fixed scene plus a separate dimension is preferred.
- Reserved scenes owned by Drive: `im` (section 9.5). An application `MUST NOT` declare or send `scene = im`.

`uploadProfileCode`:

- The profile is chosen by content shape, not by business purpose. A deployment package is `archive`; a product photo is `image`.
- An application `MUST NOT` declare a custom profile code, and `MUST NOT` fork an implementation because no profile fits. A genuinely new content shape is a Drive governance, API, and SDK change per section 8.1.
- When a caller omits `uploadProfileCode`, the Drive SDK applies the method-implied default (`uploadArchive` implies `archive`). Declaring the implied profile explicitly is preferred, because the declaration then states what the statistic will record.

### 18.3 Call-Time Rules

- The application service layer, not the UI component, `MUST` supply the declared values. An upload `MUST NOT` be initiated from a presentation component that composes `appResourceType`, `scene`, or `source` inline.
- The values passed at call time `MUST` come from the declaration. Hard-coding a string literal that duplicates a declared value is `FORBIDDEN`; import the declaration, or carry the derived constant, so the two cannot drift.
- The rules of section 9 remain in force: the caller supplies only app-resource, scene, source, profile, content, target, and retention intent. `appId`, `tenantId`, `organizationId`, `userId`, and operator identity `MUST NOT` be passed as inputs, and `appId` in the declaration is not a call argument.
- `appResourceId` `MUST` be the identifier of an existing entity. Where Drive upload requires an anchor, the creating flow `MUST` persist the application first and upload second, as section 9 already implies for draft-then-attach flows.

### 18.4 Verification

An application's declaration is verified structurally and against its call sites:

- The file exists at the declared path and parses as JSON.
- `schemaVersion` is `1`, `appId` matches `agent.app.config.json`, and every required field is present with the right type.
- Every `uploadProfileCode` is one of the section 8.1 profiles.
- Every `source` matches the lowercase kebab-case label rule, is not a package name or module path, and is identical across that application's call sites for the entry.
- Every `scene` matches the lowercase kebab-case rule and is not a reserved Drive scene.
- Every `appResourceType` matches the two-segment-or-more dotted lowercase rule.
- Every entry declares a distinct `(appResourceType, scene, uploadProfileCode)` triple, **except** for entries that are the same purpose seen from two different `source` surfaces: those `MUST` share the triple and `MUST` differ in `source`. An application `MUST NOT` use this exemption to give one purpose two names on one surface — the triple-and-`source` pair identifies one entry uniquely.

Call-site conformance is verified by the rule in section 18.3 that the declaration is imported rather than duplicated: a review or a repository gate confirms that no upload call site passes a `source`, `scene`, or `appResourceType` value absent from the declaration.

An upload feature is not complete when the declaration is missing. A missing or non-conforming declaration blocks completion under section 16 and the repository checklist in `README.md`.

### 18.5 Migration Of Existing Upload Call Sites

An application that already uploads without a declaration adopts this contract by declaring its current behavior truthfully, then converging the code:

1. Author `specs/upload.declaration.json` listing every existing upload purpose with the values the code actually sends.
2. Where two call sites disagree on `source`, `scene`, or `appResourceType` for one purpose, choose the rule-conforming value and converge both call sites to it.
3. Replace inline literals with the declaration-derived constant.
4. Delete any superseded local constant or comment that stated a different value.

Step 2 is the step that pays off: it is the only moment the conflicting values are visible side by side.

### 18.6 Review Checklist

- [ ] `specs/upload.declaration.json` exists for every application that uploads.
- [ ] Each `appResourceType` is a dotted lowercase business type owned by a business domain.
- [ ] Each `source` is a stable lowercase kebab-case label, identical across all of the application's call sites for that entry, and is not a package name or import path.
- [ ] Each `scene` is a stable lowercase kebab-case workflow label and no application declares or sends the reserved `im` scene.
- [ ] Each `uploadProfileCode` is a section 8.1 standard profile, and every declared profile matches what the call site sends.
- [ ] `retention` is declared, and a `temporary` entry declares its TTL.
- [ ] Upload call sites import the declaration instead of repeating its values.
- [ ] No upload is initiated from a presentation component that composes these values inline.
- [ ] Existing call sites were converged to one value per purpose, not left with two.
