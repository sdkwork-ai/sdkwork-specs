# Logging And Error Output Standard

- Version: 1.2
- Scope: diagnostic log records, structured error records, stable error codes, technical stack traces, correlation, redaction, schema versioning, error fingerprinting, database slow-query log records, diagnostic context packs for human and LLM-assisted triage, and the logger/error-serializer contract
- Related: `OBSERVABILITY_SPEC.md`, `OPERATIONS_SPEC.md`, `API_SPEC.md`, `WEB_BACKEND_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `RUST_CODE_SPEC.md`, `TYPESCRIPT_CODE_SPEC.md`, `DART_CODE_SPEC.md`, `TEST_SPEC.md`

This standard makes a production failure diagnosable from its log record alone: the record must identify
what failed, which stable error code represents the failure, where in the source or runtime it failed,
and how the record correlates to the user-visible response and the distributed trace.

`OBSERVABILITY_SPEC.md` owns correlation, metrics, traces, and the general redaction list.
`OPERATIONS_SPEC.md` owns severity semantics, transport, rotation, retention, and the log CLI.
`API_SPEC.md` §15 owns `SdkWorkApiResponse` and RFC 9457 `ProblemDetail`.
`SECURITY_SPEC.md` and `PRIVACY_SPEC.md` own the security and privacy boundaries.
This document is authoritative for the record envelope, the `error` object, error-code use in logs,
stack-trace output, and the logger/error-serializer contract. Where rules overlap, the stricter
security/privacy rule wins; otherwise this document's log-specific rules govern.

`MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` follow RFC 2119 / RFC 8174.

This v1.1 revision adds schema versioning, structured error frames, deterministic error
fingerprints, and a bounded, redacted diagnostic context pack for human and LLM-assisted triage.
The context pack is derived from the canonical records; it never replaces them or relaxes their
rules.

## 1. Scope And Non-Goals

Rules:

- This standard applies to diagnostic and operational logs emitted by services, gateways, workers,
  schedulers, jobs, CLIs, desktop/mobile clients, shared libraries emitting on behalf of a host, and
  build/release/deployment tooling that supports machine logs.
- This standard applies in every environment whose logs are shipped, stored, or used for triage:
  `test`, `staging`, `demo`, and `production`. Human-friendly console output in `development` MAY use
  the same fields in a readable form, but it MUST NOT change which fields are captured.
- Audit records, security events, and application business histories are NOT diagnostic logs. They
  retain their own schemas and retention rules; they MUST still correlate through the identifiers in
  this standard where their owning contract requires correlation.
- The `sdkwork-log` application's stored request-log data is business data, not the process's
  stdout/stderr diagnostic log. It MUST NOT become an unredacted dump of diagnostic or secret data.
- Metrics and traces are not a substitute for a log record, and a log record is not a substitute for
  a metric, trace, audit event, or security event.

## 2. Serialization And Transport

Rules:

- Machine logs `MUST` be JSON Lines (NDJSON): one UTF-8 JSON object per physical line, terminated by
  LF, with no BOM, no pretty-printing, no banner text, and no ANSI escape sequences.
- A service `MUST` send logs only to the process's stdout/stderr per `OPERATIONS_SPEC.md` §2.2.
  `ERROR` and `WARN` `SHOULD` use stderr; `INFO` and below `SHOULD` use stdout. A runtime with one
  stream MAY use stdout for all levels when the collector merges both streams.
- Human-readable, multi-line, or colored console output `MAY` be used only on an interactive TTY
  selected explicitly by the caller. It `MUST NOT` be the only format available: every server,
  gateway, worker, job, client, and CLI `MUST` expose a JSONL mode when logs are collected or
  exported.
- A log message `MUST NOT` contain raw CR/LF. A stack trace or other multi-line value `MUST` be one
  JSON string field with escaped newlines; it `MUST NOT` be split into several log records.
- `timestamp` `MUST` be RFC 3339 in UTC with a `Z` suffix and at least millisecond precision, for
  example `2026-12-22T06:47:24.984Z`. `observedTimestamp`, when a collector adds ingestion time, MUST
  use the same format. Services `MUST` run with a synchronized clock. A client or offline source
  whose clock cannot be trusted `MUST` still emit its source `timestamp` and `MUST` have the
  receiving collector add `observedTimestamp`; the source timestamp remains untrusted evidence.
- JSON object member order is not semantically significant on the wire. For deterministic hashing or
  context-pack generation, canonicalize with RFC 8785 JCS before hashing; ordinary NDJSON records
  need not be JCS-ordered. JSON objects `MUST NOT` contain duplicate member names.
- Every record `MUST` be bounded in size. A logger `SHOULD` cap one record at 64 KiB by default; when
  a cap applies, it `MUST` preserve the required envelope and `error.code`/`error.type` first, then
  keep the first and last stack frames, set `error.stackTruncated` to `true`, and never silently
  drop the record. A logger `MUST NOT` truncate the value used as `error.code`.
- A logger `MUST` serialize user-controlled values as JSON strings or structured fields, never by
  concatenating them into a line or message. Log forging through embedded newlines, control
  characters, or terminal escape sequences is forbidden.

## 3. Required Record Fields

Every structured record `MUST` contain the required fields below; fields described as optional or
conditional are included only when applicable. An unavailable optional field `MUST NOT` be
invented.

| Field | Type | Requirement and meaning |
| --- | --- | --- |
| `timestamp` | string | RFC 3339 UTC event time; see §2. |
| `schemaVersion` | string | `SHOULD` be `sdkwork.log.v1` on individual records; the diagnostic context pack contract (§8) separately requires `sdkwork.log-context.v1`. |
| `observedTimestamp` | string | Optional collector observation time in the format of §2; required when the source clock is untrusted or a collector rewrites ingestion timing. |
| `level` | string | Exactly `ERROR`, `WARN`, `INFO`, `DEBUG`, or `TRACE`; see `OPERATIONS_SPEC.md` §2.1. |
| `message` | string | Concise, single-line, human-readable summary. It is not a machine key. |
| `service` | string | Stable logical service/surface name, for example `sdkwork-cloudrouter-backend-api`. |
| `serviceVersion` | string | Built package/app version, plus commit/build id when available; never blank or a runtime timestamp. |
| `environment` | string | Standard environment name from the deployment config: `development`, `test`, `staging`, `demo`, or `production`. |
| `instance` | string | Opaque stable instance id unique within the service, preferably a UUID per OTel `service.instance.id`; a pod/container/hostname-derived id is allowed only when treated as potentially confidential. No user-controlled data. |
| `logger` | string | Component/logger/instrumentation-scope name such as a Rust module target or a JS package/logger name. |
| `event` | string | Stable lowercase dot-separated event identifier, for example `http.request.failed`, `datacenter.overview.load_failed`, or `job.run.failed`; maps to OTel `EventName`. Required for `WARN` and `ERROR`; `SHOULD` for all records. For an exception event of an instrumented operation, prefer an operation-qualified `.exception` suffix (for example `http.server.request.exception`). No dynamic ids in the name. |
| `traceId` | string | SDKWork server-owned request/operation correlation id; see §5. Required for every `ERROR` and for request/task-scoped records. |
| `otelTraceId` | string | W3C/OpenTelemetry trace-id, 32 lowercase hex characters, when an OTel trace is active. |
| `otelSpanId` | string | W3C/OpenTelemetry span-id, 16 lowercase hex characters, when an OTel span is active. |
| `traceFlags` | string | W3C trace-flags, two lowercase hex characters such as `01`, when an OTel trace is active. |
| `operationId` | string | Matched HTTP/RPC operation id. Required on API records when the route matched; MUST NOT be fabricated for an unmatched route. |
| `route` | string | Route template, for example `/app/v3/api/products/{productId}`; never a raw path containing object, user, tenant, file, or token identifiers. |
| `method` | string | HTTP method (or the transport's request verb) on an access/failure record. |
| `status` | integer | HTTP status or transport completion status on a request-completion/failure record. |
| `apiSurface` | string | `app-api`, `backend-api`, `open-api`, or the canonical RPC surface (`rpc-internal`, `rpc-backend`, `rpc-app`, `rpc-common`) when applicable. |
| `durationMs` | number | Elapsed milliseconds for a completed request/job; non-negative. |
| `error` | object | Required on every `ERROR`; `MAY` be present on `WARN`; omitted when the record does not report an error. See §6. |
| `attributes` | object | Optional safe structured context, for example OTel `db.*`, `rpc.*`, `http.*` attributes. It MUST NOT duplicate a reserved top-level field or contain a secret/PII value. |
| `tenantId`, `organizationId`, `userId`, `sessionId` | string | Optional safe, server-resolved opaque ids. They MUST be strings, never JSON numbers, and MUST NOT carry names, emails, phone numbers, raw tokens, or other PII. |

Additional context `SHOULD` use `attributes` with stable, bounded keys. An implementation `MUST NOT`
put high-cardinality values into `event`, metric labels, or record keys that were not designed for
them. `traceId` and safe opaque ids are permitted in log records because logs, unlike metrics, are
expected to carry correlation values.

Custom SDKWork attribute keys `MUST` use the `sdkwork.` namespace. Use OpenTelemetry registry names
for standard concepts instead of inventing lookalike keys; do not shadow a reserved top-level field
inside `attributes`. Attribute values `MUST` be bounded JSON primitives, arrays, or maps with
bounded depth and size; deep unclassified objects are not a dumping ground.

`message`, `logger`, `event`, and `service` are ASCII-oriented stable identifiers where practical.
Localized user-facing text belongs in the UI; log messages and stack traces `MUST NOT` be used as
translation keys.

## 4. Severity And Error Selection

Rules:

- The five SDKWork levels and their operational meanings are defined in `OPERATIONS_SPEC.md` §2.1.
  The following mapping is normative for exporters; it does not add a sixth level:

| SDKWork `level` | OpenTelemetry `SeverityText` | OTel `SeverityNumber` | RFC 5424 severity |
| --- | --- | --- | --- |
| `ERROR` | `ERROR` | `17` | `3` (error) |
| `WARN` | `WARN` | `13` | `4` (warning) |
| `INFO` | `INFO` | `9` | `6` (informational) |
| `DEBUG` | `DEBUG` | `5` | `7` (debug) |
| `TRACE` | `TRACE` | `1` | `7` (debug; syslog has no trace level) |

- An `ERROR` record with `error.fatal: true` maps to OTel `SeverityNumber: 21` (`FATAL`) and
  `SeverityText: FATAL`, while SDKWork `level` remains `ERROR`; all other `ERROR` records map to
  `17`. This preserves the five SDKWork levels in `OPERATIONS_SPEC.md` while following OTel's
  fatal-severity semantics for process-terminating failures.
- Severity reflects expected impact, not merely the presence of an exception. A handled, recovered
  failure is `WARN`; an unhandled non-fatal exception is `ERROR`; a process-terminating failure is
  `ERROR` with `error.fatal: true`.
- Exception events `SHOULD` be emitted as log records carrying the exception fields. Do not rely
  solely on span exception events: OTel has deprecated the span exception-event conventions in favor
  of exception logs. Do not create artificial exceptions for ordinary expected 4xx/contract
  rejections; OTel explicitly recommends against recording such artificial exceptions.
- `ERROR` `MUST` be used for an operation that failed and needs investigation: an unhandled
  exception, a panic/abort, an unexpected 5xx response, a failed background job or scheduled run, a
  failed startup/readiness gate, an invariant violation, or a persistence/provider failure that the
  caller cannot recover from.
- `WARN` is for degraded-but-serving behavior, a retry/fallback that succeeded, or an expected
  client/contract rejection (4xx) that the owning component chooses to record. A `5xx` response
  `MUST` be recorded at `ERROR`, not hidden at `WARN`.
- Expected input validation, authentication, authorization, not-found, and rate-limit rejections
  `MUST NOT` be promoted to `ERROR` merely because they return a non-2xx status. They are `WARN` or
  `INFO` (or access-log-only) unless they reveal an unexpected internal fault.
- One failed operation `MUST` produce one authoritative `ERROR` record at the boundary that owns the
  failure. Inner layers `MUST NOT` emit duplicate `ERROR` records for the same failure; they may add
  context to a span, event, or `DEBUG` record, or propagate the typed error. The access/completion
  log is a separate record and MUST NOT repeat the stack; it links to the error record through
  `traceId`.
- A process-fatal panic/abort/unhandled rejection `MUST`, before the process disappears if the
  runtime permits, emit an `ERROR` record with `error.fatal: true` and `error.escaped: true`. A crash
  handler that cannot flush the record MUST be treated as a logging defect and covered by
  runtime-level capture.
- `DEBUG`/`TRACE` MUST be off by default in `production` unless a time-boxed change record enables
  them per `OPERATIONS_SPEC.md` §2.1. They MUST NOT carry secrets even when enabled.

## 5. Correlation And Context

Rules:

- `traceId` is the SDKWork server-owned correlation id generated at the HTTP or job boundary. It
  `MUST` equal the `traceId` returned in `SdkWorkApiResponse` or `ProblemDetail` for the same
  request. It is not the W3C trace-id and `MUST NOT` be exported to OTel as `trace_id`.
- Every `ERROR` `MUST` carry `traceId`. If an error occurs where no request/job context exists, the
  logging boundary `MUST` create a server-owned trace id for that failed operation and use it for
  all related records. A logger `MUST NOT` create a new id per log line.
- A request/job `MUST` carry its context into asynchronous tasks, thread pools, queues, and worker
  continuations. A worker or async callback that logs an error without the originating request/job
  context is non-conformant.
- When OpenTelemetry tracing is active, the record `MUST` also carry `otelTraceId`, `otelSpanId`,
  and `traceFlags` in the formats of §3. Cross-process propagation `MUST` use W3C Trace Context
  (`traceparent`/`tracestate`). The SDKWork `traceId` and the W3C trace-id are separate values and
  both are preserved until the backing systems can join them.
- Every HTTP request/failure log `MUST` carry the matched `operationId`, `route` template, `method`,
  `status`, `apiSurface`, and `durationMs` where known. Logging a raw path with resource ids is
  forbidden by `OBSERVABILITY_SPEC.md` §2. An unmatched route `MUST` not fabricate an `operationId`.
- RPC records `SHOULD` carry the OTel RPC attributes `rpc.system`, `rpc.service`, `rpc.method`,
  `rpc.grpc.status_code`, the deadline, and duration. The same redaction and error-object rules
  apply.
- Background jobs `MUST` include a stable job name/id and the attempt number in `attributes` when
  applicable. A logical retry `MUST` reuse the same `traceId` and `operationId` and increment
  `attempt`; each attempt MAY have its own span. This lets operators see "retry 3 of 5 failed" as
  one operation.
- `tenantId`, `organizationId`, `userId`, and `sessionId` are optional safe ids subject to
  `OBSERVABILITY_SPEC.md`, `PRIVACY_SPEC.md`, and the tenant-identity standard. They `MUST` come from
  the server-resolved request context, never from an unvalidated query/body value. Never log PII,
  credentials, full headers, cookies, bodies, or signed URLs in their place.

## 6. Error Object And Error Codes

Every `ERROR` record `MUST` contain an `error` object with at least the following fields.

| Field | Type | Requirement and meaning |
| --- | --- | --- |
| `error.code` | string | Required. Stable machine-readable error code; see §6.1. Always a JSON string, never a number. |
| `error.type` | string | Required. The actual error/exception class or fully qualified type, for example `QueryError` or `sqlx::Error`. Prefer the dynamic type; if a wrapper type is not meaningful for classification, use the inner type and keep the wrapper in `causes`. Never substitute the code or a localized message. |
| `error.message` | string | Required. Safe, concise, human-readable description of the failure. It MUST NOT contain secrets/PII, raw SQL/HTTP bodies, or an entire provider response. |
| `error.stack` | string | Required for `ERROR` when a stack/backtrace is obtainable; see §6.2. Non-empty when captured. |
| `error.stackState` | string | `unavailable` only when no stack can be obtained. An unavailable stack `MUST` be accompanied by `error.stackReason` naming the concrete runtime reason. This is a diagnostics gap, not a normal path. |
| `error.stackReason` | string | Required when `error.stackState` is `unavailable`; the concrete runtime reason from the stack-capture path. |
| `error.stackTruncated` | boolean | `true` when a configured limit truncated `error.stack`; omit or `false` when complete. |
| `error.causes` | array | Optional. Ordered from the outermost cause to the root cause. Each entry has `type`, `message`, and `code` when available; a root cause MUST be included when the runtime exposes one. Entries MUST NOT be cyclic. See §6.3. |
| `error.causesTruncated` | boolean | `true` when the cause chain was bounded; required when entries were omitted. |
| `error.retryable` | boolean | `SHOULD` be provided when the owning error catalog defines retryability. |
| `error.escaped` | boolean | `true` for an uncaught/unhandled exception or panic that escaped the request/job/task boundary (even if a top-level handler caught it); otherwise omit or `false`. This is an SDKWork field and is not mapped to OTel's deprecated `exception.escaped`. |
| `error.fatal` | boolean | `true` only for a process-terminating or process-unavailable failure (panic, abort, unrecoverable startup failure). If `true`, `error.escaped` MUST also be `true`. Maps to OTel FATAL severity per §4. |
| `error.frames` | array | Optional structured frames matching `error.stack`; each entry has `inApp` plus available `function`, `file`, `line`, and `column`; see §6.4. |
| `error.framesTruncated` | boolean | `true` when `error.frames` was bounded; required when entries were omitted. |
| `error.fingerprint` | string | Optional deterministic grouping id matching `v1:[0-9a-f]{64}`; see §6.4. It never replaces `error.code`. |

Rules for the `error` object:

- A `WARN` record that reports an error `MUST` include `error.code`, `error.type`, and
  `error.message`. It `SHOULD` include `error.stack` when it logs a caught exception, a failed
  provider/IO attempt, or a fallback failure. It `MAY` omit the stack for an expected 4xx/contract
  rejection with no exception.
- A successful `INFO`/`DEBUG`/`TRACE` record `MUST NOT` carry an `error` object. Do not use an error
  object to attach arbitrary context to success logs.
- `error.message` is for operators. Localized user-facing error text belongs in the HTTP
  `ProblemDetail`/UI path, not in `error.message` or `error.code`.
- The stack trace is diagnostic data. It `MUST NOT` be returned in `ProblemDetail`, an SDK error
  message, a UI error toast, or any client-visible response. Clients receive safe fields such as
  `traceId`, numeric `code`, `title`, and `detail` per `API_SPEC.md` §15.
- `error` is serialized from the actual typed error/throwable through the shared logger/serializer.
  `log.error(String(error))`, manual string concatenation, and `error_envelope=<Display>` dumps are
  not conformant error records. A logger `MUST` accept the error object and context and derive the
  `error` fields itself.
- `error.frames`, `error.fingerprint`, and `error.fatal` are derived from the actual error, stack,
  and process outcome. They `MUST NOT` be fabricated to cover a missing stack or error code.

### 6.1 `error.code`

Rules:

- `error.code` identifies the failure class for search, alerts, code catalogs, and runbooks. It `MUST`
  be stable across releases and platforms, and `MUST NOT` be derived from a message, stack, URL,
  request/trace id, timestamp, localized text, HTTP status alone, or a one-off random id.
- For an error that is returned as HTTP `ProblemDetail`, `error.code` `MUST` be the decimal string of
  the response's numeric `ProblemDetail.code`, for example `"50001"` or `"40001"`; the record `MUST`
  carry the matching top-level `status`, `traceId`, `operationId`, `route`, `method`, and `apiSurface`
  where they exist. The numeric wire code and the log code are one code in two representations.
- For an internal/domain error that never crosses an HTTP boundary, `error.code` `MUST` be a
  registered symbolic code matching `^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$`. Use the owning module's
  stable prefix where names collide, for example `CLOUDROUTER_DATACENTER_AUDIT_QUERY_FAILED`.
- For an RPC/gRPC failure, use the mapped SDKWork numeric code when one exists; otherwise use a
  registered `RPC_<GRPC_STATUS>` symbolic code and include `rpc.grpc.status_code` in `attributes`.
- Reserved last-resort codes are `SDKWORK_PANIC`, `SDKWORK_UNHANDLED_EXCEPTION`, and
  `SDKWORK_UNCLASSIFIED_ERROR`. `SDKWORK_PANIC`/`SDKWORK_UNHANDLED_EXCEPTION` are for fatal escapes
  with no domain mapping; `SDKWORK_UNCLASSIFIED_ERROR` is a defect signal. A first-party error that
  reaches the unclassified path MUST be covered by a test and a follow-up fix, and an HTTP boundary
  MUST still expose `50001` rather than an internal symbolic code.
- Underlying driver/OS/provider codes MAY appear in `error.causes[].code` (for example a database
  SQLSTATE), but they `MUST NOT` replace the stable top-level `error.code`. Do not emit a raw
  exception message as `error.code`.
- Every module that emits a code `MUST` maintain an error catalog with: stable code, symbol/type,
  meaning or trigger, owning component, retryability, operator action/remediation, and API mapping
  where applicable. Wire-visible codes MUST match the owning OpenAPI authority and
  `API_SPEC.md` §15.3. A code change and its catalog row `MUST` land together.

### 6.2 Technical Stack Trace

`error.stack` is the actual technical stack/backtrace of the failure. It is the field that lets an
operator or engineer go from a log record to the failing source line without reproducing the
incident.

Rules:

- Capture the stack at the failure site or at the owning catch boundary from the real runtime error.
  Do not synthesize it from `error.message`, reconstruct only the handler name, or leave it as an
  empty string. A logger `MUST` capture a backtrace/stack for an `ERROR` even when the error is a
  typed domain error; when the runtime needs an explicit capture API, the logger `MUST` call it.
- Preserve the original stack when wrapping or rethrowing. JavaScript/TypeScript must preserve the
  original `stack` and `cause`; Rust must expose the `source()` chain and a captured backtrace/span
  trace; Java/Kotlin, C#/.NET, and Dart must preserve the caught throwable and its inner/cause chain.
  Do not create a new error with only a new message at each layer.
- The stack string follows the runtime's native shape: generally a first line of
  `<Type>: <message>`, then frames in the runtime's normal order, each with symbol/function, file,
  line, and column where available. It `MUST` contain real frame data, not placeholder text. The
  `error.type` and `error.message` are separate fields so triage does not need to parse the first
  line.
- Frames `MUST` not include source-code excerpts, full source files, environment variables,
  command-line arguments, request/response bodies, query strings, tokens, or PII. Normalize
  developer-machine absolute paths to workspace-relative paths; redact tokens and user names that
  could otherwise appear in an error's message/path.
- For browser, desktop, or transpiled TypeScript bundles, the production `error.stack` `MUST` be
  source-mapped when source maps or symbol files exist. A stack containing only minified bundle
  names is not acceptable if the release has symbols. Release pipelines `MUST` retain the matching
  source-map/symbol artifact for every `serviceVersion` that can log.
- For compiled/native services, retain or publish symbol information for the shipped build
  (debuginfo or a symbol server keyed by `serviceVersion`). An addresses-only stack `MUST` include
  enough build identity to resolve it; never emit an unresolvable native address as the only
  diagnostic.
- Do not truncate the first frames or the root cause. If a configured record limit requires
  truncation, preserve the first and last frames, include an explicit truncation marker, and set
  `error.stackTruncated: true`. Prefer limiting other fields to dropping frames.
- When a stack is genuinely unavailable, `error.stackState: "unavailable"` and `error.stackReason`
  MUST explain the concrete runtime cause. COM interop, stripped binaries, or a logger that never
  captures stacks are defects to fix, not acceptable defaults. `error.stack` MUST NOT contain a fake
  or reconstructed string.
- Language/runtime sources of truth (non-exhaustive; adapters must preserve the same fields):
  Rust — `std::backtrace::Backtrace::capture()` or a documented `tracing_error::SpanTrace` at the
  error boundary; TypeScript/JavaScript — `Error.stack` plus the `Error.cause` chain, with source-map
  symbolication; Dart — `StackTrace` plus the exception's cause; Java/Kotlin — `Throwable` stack plus
  `getCause()`; C#/.NET — `Exception.ToString()` with `InnerException`; Go —
  `runtime/debug.Stack()` at the recovery boundary; Python — `traceback` with `__cause__`.

### 6.3 Cause Chain

Rules:

- `error.causes` is ordered from the outermost cause to the root cause. The final entry MUST be the
  deepest available cause. Example: an application wrapper, then a client error, then a database
  error.
- Each cause entry `MUST` contain `type` and `message`; it SHOULD contain `code` when the runtime
  exposes a stable code, and MAY contain its own `stack` when a distinct stack exists. Cause
  messages/stacks must obey the same redaction rules as top-level error fields.
- Traverse `source()`/`cause`/`getCause()`/`InnerException` defensively to prevent cycles. A bounded
  chain MUST set `error.causesTruncated: true` when entries are omitted; logging must never hang or
  recurse without limit on a self-referential cause.
- The root cause is mandatory for diagnosis. Do not replace the chain with a single `error.message`
  that says only "operation failed", and do not duplicate all cause messages into the top-level
  `message`.

### 6.4 Structured Frames And Error Fingerprint

`error.frames` is an optional normalized view of the same stack as `error.stack`. It makes source
lookup and context-pack generation deterministic without parsing a free-form stack string.

Rules:

- When `error.frames` is present, entries are ordered from the throw/failure site outward, matching
  the runtime stack's application order. Each entry `MUST` have `inApp` (boolean) and `SHOULD` have
  `function`, `file`, `line`, and `column` when the runtime supplies them. A missing value is `null`
  or omitted, never guessed. `file` is workspace/app-relative. Additional fields are allowed only
  with namespaced keys and safe values.
- `inApp: true` marks a first-party application/service/repository frame, not a runtime, framework,
  standard-library, or third-party frame. Keep the first in-app frame and the deepest frame even when
  a configured limit trims the middle; set `error.framesTruncated: true` when frames are omitted.
- `error.frames` MUST agree with `error.stack`: do not add, remove, or reorder frames in a way that
  makes the two inconsistent. If `error.stack` is unavailable, `error.frames` is absent or empty and
  `error.stackState`/`error.stackReason` follow §6.2.
- `error.fingerprint` is an optional grouping/deduplication id. Log producers `SHOULD` emit it, and a
  diagnostic context pack (§8) `MUST` include it when the error has a code/type or frames. Version 1
  is `v1:` plus lowercase SHA-256 hex of the UTF-8 RFC 8785 canonical JSON of
  `[error.code, error.type, operationId or null, firstInAppFrame ? [function or null, file or null, line or null] : null]`.
  Use the first frame with `inApp: true` (or the first frame when none is marked in-app). Do not
  include message text, trace/request ids, timestamps, tenant ids, or exception values. The
  fingerprint `MUST NOT` contain secrets.
- A fingerprint is for grouping, suppression windows, alert grouping, and LLM cache identity; it is
  not an error code, not a wire response code, and `MUST NOT` replace `error.code`. Changing the
  algorithm requires a new prefix (`v2:`) and a migration note.

### 6.5 Canonical Error Record Example

The example below is pretty-printed for readability; the wire record is one JSON object on one
physical line. The source paths and frames are illustrative; production stacks must be real,
symbolicated/source-mapped frames. No secret, raw request body, or raw SQL is present.

```json
{
  "timestamp": "2026-12-22T06:47:24.984Z",
  "schemaVersion": "sdkwork.log.v1",
  "level": "ERROR",
  "message": "datacenter overview query failed",
  "service": "sdkwork-cloudrouter-backend-api",
  "serviceVersion": "0.4.20+735329851",
  "environment": "production",
  "instance": "7f3c8b7e-2e43-4e2a-9e5e-9c2a1d3f4b6a",
  "logger": "sdkwork_cloudrouter_admin_data_center::postgres",
  "event": "datacenter.overview.load_failed",
  "traceId": "a7a462ed-6c34-42d8-9cf7-165b7f40ebc4",
  "otelTraceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "otelSpanId": "00f067aa0ba902b7",
  "traceFlags": "01",
  "operationId": "datacenter.overview.retrieve",
  "route": "/backend/v3/api/datacenter/overview",
  "method": "GET",
  "status": 500,
  "apiSurface": "backend-api",
  "durationMs": 12.4,
  "error": {
    "code": "50001",
    "type": "sdkwork_cloudrouter_admin_data_center::RepositoryError",
    "message": "failed to load datacenter overview",
    "stack": "sdkwork_cloudrouter_admin_data_center::RepositoryError: failed to load datacenter overview\n    at sdkwork_cloudrouter_admin_data_center::postgres::load_overview (crates/sdkwork-cloudrouter-admin-data-center-repository-sqlx/src/postgres.rs:123:9)\n    at sdkwork_cloudrouter_admin_data_center::service::load (crates/sdkwork-cloudrouter-admin-data-center-service/src/lib.rs:88:5)",
    "retryable": true,
    "escaped": false,
    "fatal": false,
    "frames": [
      {
        "function": "sdkwork_cloudrouter_admin_data_center::postgres::load_overview",
        "file": "crates/sdkwork-cloudrouter-admin-data-center-repository-sqlx/src/postgres.rs",
        "line": 123,
        "column": 9,
        "inApp": true
      },
      {
        "function": "sdkwork_cloudrouter_admin_data_center::service::load",
        "file": "crates/sdkwork-cloudrouter-admin-data-center-service/src/lib.rs",
        "line": 88,
        "column": 5,
        "inApp": true
      }
    ],
    "fingerprint": "v1:7d3f0b0689b11d025acf9f888d6decf3f6d19ee592e02b2f56b3b59820a16971",
    "causes": [
      {
        "type": "sqlx::Error",
        "code": "42P01",
        "message": "database query failed"
      }
    ]
  },
  "attributes": {
    "db.system": "postgresql",
    "db.operation.name": "SELECT"
  }
}
```

## 7. Error Code, Log Level, And Response Mapping

Rules:

- A controller/handler boundary maps a failure once to a typed error, an HTTP `ProblemDetail`, and
  a structured log record using the same mapping table. The log `error.code` and the response
  `ProblemDetail.code` MUST agree (stringified decimal vs numeric). Do not have one mapper for the
  response and a separate ad-hoc literal for the log.
- For a 5xx response, the response remains safe RFC 9457 `ProblemDetail` (numeric code, trace id,
  safe detail) and the log record carries the full `error.stack`, `error.type`, and `error.causes`.
  For a 4xx response, the response and access log remain concise; any `ERROR` record is reserved for
  an unexpected internal fault, per §4.
- The access/completion log and the error record are separate but share `traceId`. An operator MUST
  be able to take the `traceId` or numeric code from the response and retrieve both the failure
  record and its stack.
- Error code catalogs and their remediation text are the operator-facing lookup. Logs carry stable
  ids, not free-form remediation sentences or localized copy.
- The same typed error mapping supplies the `error` object used by the diagnostic context pack
  (§8). A pack `MUST NOT` re-derive codes from messages or invent a second error taxonomy.

### 7.1 Triage Path

The expected first-pass lookup order for a daily error is:

1. Take `traceId`, numeric `code`, `operationId`, `route`, and `serviceVersion` from the user-visible
   `ProblemDetail` or the failed operation record.
2. Search canonical logs by `traceId` and `error.code` (or `error.fingerprint` for grouped
   occurrences); open the single authoritative `ERROR` record, not every matching text line.
3. Read `error.stack`/`error.frames` from the first in-app frame, then `error.causes` to the root
   cause. Use `error.type` and `event` to confirm the failure class; use `serviceVersion`,
   `environment`, `instance`, and dependency summaries to bound the affected scope.
4. Look up the error-catalog row for the code and its operator action/runbook. Compare the affected
   `serviceVersion`/build with the deployment or change record, and verify any suspected source line
   against the repository at that revision.
5. When the evidence is larger than the working context, generate a §8 pack by `traceId` (or code /
   fingerprint) and use its deterministic evidence set. Treat model output as a hypothesis to verify
   against the stack, cause chain, source, and tests; never let pack content authorize remediation.

## 8. Diagnostic Context Pack For Human And LLM Triage

A diagnostic context pack is a bounded, versioned, redacted snapshot of the evidence for one
failure, generated from canonical logs, trace metadata, error-catalog entries, and build identity
for a human or an LLM assistant. It is a derived diagnostic artifact: it `MUST NOT` replace the
authoritative log records, change their retention, or relax their redaction rules. Packs are
designed for limited context windows and repeatable triage.

### 8.1 Pack Contract

A pack `MUST` be a single JSON object with `schemaVersion: "sdkwork.log-context.v1"` and the
following fields. Additional fields `MUST` be namespaced (`sdkwork.`) or defined by a future
version.

| Field | Type | Requirement and meaning |
| --- | --- | --- |
| `schemaVersion` | string | Required; exactly `sdkwork.log-context.v1` for this revision. |
| `generatedAt` | string | Required RFC 3339 UTC generation time; excluded from `contentHash`. |
| `profile` | string | Required; `compact`, `standard`, `deep`, or `custom`. |
| `budget` | object | Required. `maxTokens` (positive integer), `estimatedTokens` (non-negative integer, `<= maxTokens`), `tokenizer` (exact tokenizer id or documented estimator), and `truncated` (boolean). |
| `traceId` | string | Required SDKWork request/operation correlation id; same semantics as §5. |
| `incident` | object | Required. `event` (the authoritative error event name), `error` (sanitized §6 error object), `fingerprint` (required when the error has code/type or frames; §6.4), and optional `occurrences` (`count`, `firstSeen`, `lastSeen` RFC 3339 UTC). |
| `serviceContext` | object | Required. `service`, `serviceVersion`, `environment`, `instance`; optional `serviceNamespace`, `runtime`, `buildId`, `vcsRevision`. |
| `correlation` | object | Required. `otelTraceId`/`otelSpanId`/`traceFlags` when OTel is active, plus `operationId`, `route`, `method`, `status`, `apiSurface` when known. |
| `evidence` | object | Required. `window` (`from`, `to` RFC 3339 UTC), `events` (chronological safe projections), `includedCount`, and `omittedCount` (non-negative integers). |
| `dependencies` | array | Optional. Safe dependency summaries: `service`, `operation`, `status`, `errorCode`, `durationMs`. No raw payloads. |
| `remediation` | object | Optional. Safe error-catalog fields: `code`, `owner`, `operatorAction`, `runbook`. |
| `redaction` | object | Required. `applied: true` (always), `policyVersion`, and optional `omittedPaths` (paths only, never values). |
| `provenance` | object | Required. `source`, `generatedBy`, and `contentTrust: "untrusted-data"`. |
| `contentHash` | string | Required; `sha256:` followed by 64 lowercase hex characters over the canonical pack content per §8.2. |

Rules:

- The pack `MUST` be generated by server, collector, or support tooling through the shared redactor
  and canonical log/error mapping. A hand-built concatenation of raw log lines into a prompt is not
  a diagnostic context pack. `redaction.applied` `MUST` be `true`; no pack may carry raw secrets,
  PII, raw bodies, raw SQL, or unredacted provider messages.
- `incident.error` `MUST` use the §6 schema and remain the primary diagnostic payload. The pack
  `MUST` not reduce it to a message string. `incident.error.stack`/`frames` must be real,
  source-mapped or symbolicated per §6.2/§6.4, or carry the explicit `stackState` reason.
- `traceId` `MUST` equal the authoritative error record's `traceId`; when both
  `incident.fingerprint` and `incident.error.fingerprint` are present they `MUST` be identical.
- `evidence.events` are sanitized projections of canonical records in the incident window. Each
  event `MUST` include `timestamp`, `level`, `event`, and `message`, and `SHOULD` include safe
  `attributes` and applicable `operationId`/`status`/`durationMs`. An event is data, not a new log
  record; it `MUST NOT` contain secrets or duplicate the authoritative full stack.
- `dependencies` and `remediation` are summaries, not raw provider responses or commands. Never put
  secrets, signed URLs, credentials, or unbounded free text in either.
- `redaction.omittedPaths` lists only field paths (for example `evidence.events[3].attributes.query`),
  never the omitted value. `provenance.contentTrust` `MUST` be exactly `untrusted-data`.

### 8.2 Budgets, Selection, Determinism, And LLM Safety

Rules:

- The pack is for LLM context windows as well as human readers. The producer `MUST` enforce the
  declared token budget; `budget.estimatedTokens` `MUST NOT` exceed `budget.maxTokens`. When no exact
  tokenizer is available, use a conservative documented estimator and identify it in
  `budget.tokenizer` (for example `estimate:chars4`). Default profile ceilings are:

| Profile | Maximum context tokens |
| --- | --- |
| `compact` | 2,000 |
| `standard` | 8,000 |
| `deep` | 32,000 |
| `custom` | caller-supplied `budget.maxTokens` |

  The ceilings are upper bounds, not targets. A `custom` profile `MUST` record its caller-supplied
  ceiling. `budget.truncated` `MUST` be `true` whenever any content was omitted to fit; omitted
  content `MUST` be counted, not silently lost.

- Selection priority is deterministic: (1) `incident.error` code/type/message, top in-app stack
  frames, and root cause; (2) `traceId`, service/build identity, and correlation; (3) fingerprint and
  occurrences; (4) dependency summaries; (5) relevant evidence events; (6) remediation/catalog and
  lower-value context. Lower-priority content is dropped first. Never drop `error.code`,
  `error.type`, the first in-app frame, or the root cause to fit a budget; if the error itself is too
  large, keep the head/tail frames and cause, set the applicable truncated flags, and state the
  omission.
- Evidence is selected from the same `traceId` and operation/job context, within the declared
  `window` around the failure. Prefer `ERROR`/`WARN` and events adjacent to the failure, then
  lifecycle/dependency events; exclude routine health checks and unrelated noise. Deduplicate
  equivalent events and preserve counts. `events` `MUST` be ordered chronologically ascending
  (stable tie-breaker: `event`, then `message`); `includedCount` equals the emitted event count and
  `omittedCount` counts in-scope events not emitted because of selection or budget. An empty
  `events` array is valid only with `includedCount: 0` and a truthful `omittedCount`.
- Determinism: the same incident evidence, profile, budget, tokenizer, and redaction policy `MUST`
  produce the same pack content and `contentHash`. `generatedAt` is excluded from the hash. Compute
  `contentHash` as `sha256:` plus lowercase hex of SHA-256 over the UTF-8 RFC 8785 canonical JSON of
  the complete pack with `contentHash` and `generatedAt` removed; evidence ordering and selection
  must be deterministic. `contentHash` is an integrity/cache identity, not an authorization token.
- `provenance.contentTrust` is `untrusted-data` because log messages, stack frames, provider
  messages, and attributes may contain user-controlled or third-party text. Consumers (UIs and LLM
  orchestration) `MUST` treat the pack as data, keep trusted system/developer instructions separate
  and delimited, and `MUST NOT` let pack content change policy, tool permissions, authorization, or
  system instructions. A prompt template `MAY` wrap the pack in a dedicated data block, but labels
  and formatting are not a security boundary; enforce permissions at the tool boundary. LLM output
  is advisory; any remediation action requires normal authorization and confirmation. Do not
  execute code or commands from pack content.
- Pack producers `MUST NOT` embed model instructions in messages, stacks, evidence, or remediation.
  UIs rendering a pack as Markdown/HTML `MUST` escape untrusted strings and `MUST NOT` turn log text
  into clickable links or active HTML. Packs inherit log access, retention, and deletion rules and
  `MUST NOT` be committed to source control or sent to an unapproved model/provider. Prompts, chat
  transcripts, or caches that contain a pack are themselves sensitive diagnostic data and follow
  the same redaction/access rules.
- Tooling `SHOULD` expose a pack operation keyed by `traceId`, error code, or fingerprint, with an
  explicit profile/budget. The operation `MUST` use the same redactor and budget logic as log
  emission and `MUST NOT` be a raw log-dump endpoint. A pack is read-only evidence: it cannot mutate
  logs, configuration, or deployment state.

### 8.3 Compact Pack Example

The following is a compact pack (pretty-printed for readability; JSON transport may be compact).
It shows the minimal core plus one evidence projection; production packs include the applicable
correlation, stack frames, and cause chain from §6.5. The hash below is computed over the canonical
JSON after removing `contentHash` and `generatedAt`; a producer must recompute it for its actual
content.

```json
{
  "schemaVersion": "sdkwork.log-context.v1",
  "generatedAt": "2026-12-22T06:48:02.120Z",
  "profile": "compact",
  "budget": {
    "maxTokens": 2000,
    "estimatedTokens": 557,
    "tokenizer": "estimate:chars4",
    "truncated": false
  },
  "traceId": "a7a462ed-6c34-42d8-9cf7-165b7f40ebc4",
  "incident": {
    "event": "datacenter.overview.load_failed",
    "fingerprint": "v1:7d3f0b0689b11d025acf9f888d6decf3f6d19ee592e02b2f56b3b59820a16971",
    "error": {
      "code": "50001",
      "type": "sdkwork_cloudrouter_admin_data_center::RepositoryError",
      "message": "failed to load datacenter overview",
      "stack": "sdkwork_cloudrouter_admin_data_center::RepositoryError: failed to load datacenter overview\n    at sdkwork_cloudrouter_admin_data_center::postgres::load_overview (crates/sdkwork-cloudrouter-admin-data-center-repository-sqlx/src/postgres.rs:123:9)",
      "frames": [
        {
          "function": "sdkwork_cloudrouter_admin_data_center::postgres::load_overview",
          "file": "crates/sdkwork-cloudrouter-admin-data-center-repository-sqlx/src/postgres.rs",
          "line": 123,
          "column": 9,
          "inApp": true
        }
      ],
      "causes": [
        {
          "type": "sqlx::Error",
          "code": "42P01",
          "message": "database query failed"
        }
      ]
    },
    "occurrences": {
      "count": 3,
      "firstSeen": "2026-12-22T06:45:10.000Z",
      "lastSeen": "2026-12-22T06:47:24.984Z"
    }
  },
  "serviceContext": {
    "service": "sdkwork-cloudrouter-backend-api",
    "serviceVersion": "0.4.20+735329851",
    "environment": "production",
    "instance": "7f3c8b7e-2e43-4e2a-9e5e-9c2a1d3f4b6a"
  },
  "correlation": {
    "otelTraceId": "4bf92f3577b34da6a3ce929d0e0e4736",
    "otelSpanId": "00f067aa0ba902b7",
    "traceFlags": "01",
    "operationId": "datacenter.overview.retrieve",
    "route": "/backend/v3/api/datacenter/overview",
    "method": "GET",
    "status": 500,
    "apiSurface": "backend-api"
  },
  "evidence": {
    "window": {
      "from": "2026-12-22T06:47:24.000Z",
      "to": "2026-12-22T06:47:25.000Z"
    },
    "events": [
      {
        "timestamp": "2026-12-22T06:47:24.981Z",
        "level": "WARN",
        "event": "db.query.slow",
        "message": "datacenter overview query exceeded the latency warning threshold",
        "attributes": {
          "db.system": "postgresql",
          "db.operation.name": "SELECT"
        }
      }
    ],
    "includedCount": 1,
    "omittedCount": 2
  },
  "redaction": {
    "applied": true,
    "policyVersion": "2026-12"
  },
  "provenance": {
    "source": "log-store",
    "generatedBy": "sdkwork-log-context/1.0",
    "contentTrust": "untrusted-data"
  },
  "contentHash": "sha256:1d85e93c01693194024a5228546c0612028360889b6d77a03084458cd8a094d0"
}
```

Here `omittedCount: 2` reflects selection of routine/irrelevant events, not budget truncation; if
the budget itself removes content, set `budget.truncated: true` and count the omission.

## 9. Schema Versioning And Compatibility

Rules:

- `LOG_SPEC.md` v1.1 defines log envelope `sdkwork.log.v1` and context pack
  `sdkwork.log-context.v1`. Individual records `SHOULD` carry `schemaVersion: "sdkwork.log.v1"`; a
  context pack `MUST` carry `schemaVersion: "sdkwork.log-context.v1"`. Consumers `MUST` ignore
  unknown fields and `MUST NOT` reject a record solely for an unrecognized extension field.
- Minor versions may add optional fields, optional attributes, and new enum values where the
  consuming contract allows them. Removing or renaming a field, changing a required field's type or
  meaning, or making an optional field required is a major change and `MUST` use a new schema
  identifier (`sdkwork.log.v2` or `sdkwork.log-context.v2`).
- Deprecating a field requires a replacement, a migration note, and at least one minor release of
  read compatibility. Producers `MUST NOT` reuse an existing field name with a new meaning. Error
  codes are immutable identifiers, not schema versions; changing the meaning of a code requires a
  new code. Fingerprint algorithms use an explicit version prefix (`v1:`, `v2:`).
- Custom top-level fields are forbidden in v1; extension data belongs in `attributes` under the
  `sdkwork.` namespace or a registered OTel name. Consumers must ignore unknown attributes. New
  required top-level fields are a major-version change.
- OpenTelemetry exporters `MUST` pin and record the semantic-conventions version they target. If a
  mapped OTel attribute is development/experimental, the exporter `MUST` retain the canonical
  SDKWork field and map it as an extension/fallback; dashboards `MUST NOT` depend only on an
  unstable OTel attribute. This revision was reviewed against OpenTelemetry Specification 1.64.0
  and Semantic Conventions 1.46.0.

## 10. Redaction, Privacy, And Log Safety

Rules:

- Logs and error diagnostics `MUST NOT` contain raw tokens, API keys, access tokens, passwords,
  verification codes, private keys, cookies, authorization headers, signed URLs, environment
  variables, full request/response bodies, raw SQL or bind values, source-file contents, or PII.
  This applies to `message`, `error.message`, every `error.causes[].message`, stack strings, and
  `attributes`.
- Redaction `MUST` be enforced at emission by a shared allowlist-based redactor, not only in the log
  viewer or shipper. An unclassified object `MUST` not be spread blindly into `attributes`; select
  safe keys and values. When in doubt, omit the value. Reversible encodings or hashes of secrets
  are not safe substitutes.
- Stack frames may contain source paths and function names; they `MUST` be normalized to
  workspace-relative/app-relative paths and `MUST NOT` expose home directories, build-host paths,
  repository tokens, or embedded source lines. Stack traces are internal diagnostics and `MUST NOT`
  be returned to untrusted clients.
- Error messages from external providers/drivers are untrusted input. Sanitize them before placing
  them in `error.message`/`causes[].message`; use `error.type`/`code` for provider identity and a
  safe summary for operators. Never dump the entire provider body.
- A failure in the logger, redactor, serializer, or shipper `MUST NOT` change the business outcome or
  crash the request. The fallback `MUST` remain bounded and `MUST NOT` emit unredacted raw values;
  the failure `MUST` be observable (metric/error) and `MUST NOT` silently drop security-critical
  events.
- Where logs leave the process or trust boundary, transport and collector access `MUST` be
  authenticated/authorized and protected in transit and at rest, with integrity monitoring per
  `SECURITY_SPEC.md` and `OPERATIONS_SPEC.md`. Logs `MUST NOT` be exposed through an unauthenticated
  web endpoint. The NIST SP 800-92 lifecycle—generation, transmission, storage, analysis, and
  disposal—applies to the log and context-pack pipeline.
- Diagnostic context packs and any prompts, chat transcripts, or caches containing them are
  sensitive logs in scope. They `MUST` be redacted before model use, inherit log access/retention,
  and `MUST NOT` include raw log lines, secrets, or PII.
- `tenantId`, `organizationId`, `userId`, and `sessionId` are opaque, server-resolved ids and follow
  `PRIVACY_SPEC.md`; they never include names, emails, phone numbers, or access tokens. Logs are not
  a security boundary: access, retention, export protection, and deletion follow `SECURITY_SPEC.md`
  and `OPERATIONS_SPEC.md` §2.3.
- Error logs `MUST NOT` be silently sampled away. If volume requires rate limiting, keep the first
  occurrence per `error.fingerprint` (or code/type/operation when no fingerprint exists) in the
  window, emit a summary record with
  `attributes.suppressedCount` and `attributes.suppressionWindowMs`, and increment a metric. A
  limiter MUST NOT drop a first-seen `ERROR` or an `error.fatal` record without a counted summary.

## 11. Access, Background, Client, And Tooling Logs

Rules:

- HTTP access/completion records `MUST` use the envelope and the request context fields from §3/§5.
  They record status and duration once; they `MUST NOT` duplicate the full error stack. A 5xx access
  record responds to the same `traceId` query as its `ERROR` record.
- Background workers, scheduler runs, queue consumers, and migrations use the same envelope and
  error object. A job boundary that creates its own correlation id `MUST` include it on every
  record of that job attempt; enqueue/dequeue MUST propagate it. Retry attempts increments
  `attributes.attempt` without losing the root trace id.
- CLI, build, release, and deployment tools `MUST` support JSONL diagnostic output when logs are
  collected, and `MUST` on failure write an `ERROR` record with `error.code`, `error.type`,
  `error.message`, and `error.stack` (or the tool's actual command-trace equivalent) to stderr before
  returning a non-zero exit code. The stable process exit code remains authoritative. Echo-only
  failure text is not a conformant machine error record. Interactive human output MAY remain the
  default for a TTY.
- A shared library `MUST` use the host's logger/context and error serializer. It `MUST NOT` configure
  its own stdout sink, global file, or private JSON format that bypasses the host's redaction and
  correlation. It `MUST` expose a way for the host to supply the logger and must not stringify
  exceptions itself when a structured error is available.
- The shared logger/serializer `MUST` accept a real error/throwable plus structured context, populate
  `error.type`, `error.message`, `error.stack`, `error.frames`, `error.causes`, `error.fingerprint`,
  and `error.code` from the typed error mapping when deterministically derivable, set
  `error.escaped`/`error.fatal` truthfully, redact at emission, and reject a missing code with a
  clear test failure. A call that only passes a string is allowed for a non-exception business note,
  not for an `ERROR` record.
- Tooling `SHOULD` expose a read-only diagnostic-context-pack operation keyed by `traceId`, error
  code, or fingerprint with an explicit profile/budget. It `MUST` use the same redactor and budget
  logic as §8 and `MUST NOT` be a raw log-dump endpoint.

### 11.1 Database Slow-Query Records

A database slow-query record is a standard `sdkwork.log.v1` diagnostic record emitted by the
database framework/pool/repository adapter per `DATABASE_SPEC.md` section 10.6. It uses the five
levels of `OPERATIONS_SPEC.md` §2.1 / §4 and never invents a sixth level. Its purpose is tuning
and incident localization—not a business audit record and not a raw SQL dump.

Required output contract:

- **Emission.** Every SQL statement with `durationMs > threshold` (default 500 ms) `MUST` emit one
  `db.query.slow` record at `WARN` when completed, regardless of latency tier; successful slow
  statements are degraded-but-serving `WARN`, never `ERROR` merely for latency. Threshold values
  may be lowered; a tier boundary/level changes only according to the configured thresholds and
  the table below.
- **Failed/timed-out/cancelled statements.** A failed, timed-out, or cancelled statement that
  exceeded the slow threshold `MUST` emit a `db.query.failed` diagnostic record carrying the
  `error` object plus slow-tier/threshold attributes. In a request/job path where an outer boundary
  owns the single authoritative `ERROR` (`§4`), the database diagnostic is `WARN` and correlates by
  `traceId`; the outer `ERROR` must not be duplicated. When the database call is itself the failure
  boundary (CLI, migration, standalone worker), it `MUST` emit `ERROR` with the complete error
  object of §6. A failed statement below the threshold uses the ordinary `ERROR`/`WARN` path of
  §4/§6 and is not a slow-query record.
- **Graded tiers.** Default tiers are `slow` (`> 500 ms` and `<= 1000 ms`), `severe`
  (`> 1000 ms` and `<= 5000 ms`), and `critical` (`> 5000 ms`), using configured values when
  stricter. The tier is carried in `attributes["sdkwork.db.slow_query.tier"]`; `level` remains
  `WARN` for successful queries. Critical-tier records also drive the metric/alert path of
  `DATABASE_SPEC.md` section 10.6 and `OBSERVABILITY_SPEC.md` §3.

| Condition (default thresholds) | `level` | `event` |
| --- | --- | --- |
| Completed statement `> 500 ms` (tier `slow`/`severe`/`critical`) | `WARN` | `db.query.slow` |
| Failed/timed-out/cancelled statement `> 500 ms` in request/job with outer authoritative `ERROR` | `WARN` diagnostic | `db.query.failed` |
| Failed/timed-out/cancelled statement `> 500 ms` at the authoritative failure boundary | `ERROR` | `db.query.failed` |
| Failed statement `<= 500 ms` | ordinary error path | existing error event / `db.query.failed` (not slow) |

Base record requirements:

- Use the JSONL envelope and required fields of §2–§3: `timestamp` (RFC 3339 UTC `Z`),
  `schemaVersion` (`sdkwork.log.v1`), `level`, `event`, `message`, `service`, `serviceVersion`,
  `environment`, `instance`, `logger`, `durationMs` (non-negative number, milliseconds),
  `traceId`/`operationId` when request/job context exists (`traceId` required for `ERROR` and
  correlated request/task records), and optional `otel*` fields when tracing is active.
- `logger` `MUST` identify the database framework/adapter component (for example
  `sdkwork_database_sqlx::slow_query`). `message` `MUST` be a fixed, non-localized, single-line
  diagnostic summary (for example `"database query exceeded slow-query threshold"`), never SQL,
  table/column text, values, or PII.
- One record per statement by default. The framework `MUST NOT` sample away slow-query records;
  volume protection follows §10: preserve the first occurrence per
  `(fingerprint, tier, workload_class)` per window, emit a `db.query.slow` summary record with
  `attributes.suppressedCount` and `attributes.suppressionWindowMs`, increment a suppression metric,
  and never suppress `critical` without that counted summary and alert.

Required/optional `attributes`:

| Attribute | Requirement |
| --- | --- |
| `db.system` | Required. `postgresql` or `sqlite` (bounded enum, never a DSN/product string). |
| `db.namespace` | Required. Bounded allowlisted logical database/schema name; never host, URL, username, password, or tenant data. |
| `db.operation.name` | Required. Normalized statement class (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `COPY`, `DDL`, `TRANSACTION`, `OTHER`); never raw SQL. |
| `db.collection.name` | Optional single primary table identifier from normalized schema metadata/quoted SQL; omit when multi-table or unknown; never user-controlled dynamic identifier. |
| `sdkwork.db.query_fingerprint` | Required. `sha256:<64 lowercase hex>` of the normalized parameterized SQL (comments/whitespace/literals normalized; bind values excluded; stable across retries/instances/parameter values). `"unavailable"` only when the driver cannot expose parameterized text, with a counted metric; never a hash of a secret value. |
| `sdkwork.db.query_template` | Optional (default enabled through a safe normalizer). Normalized parameterized SQL using `$n` placeholders, literals/replaced comments stripped, whitespace collapsed, `<= 1024` UTF-8 bytes, no bind values/secrets/raw input. Omit rather than emit unnormalized raw SQL. |
| `sdkwork.db.workload_class` | Required. `interactive`, `batch`, `migration`, `maintenance`, or `health`. |
| `sdkwork.db.slow_query.tier` | Required for slow/failed-slow records: `slow`, `severe`, or `critical`. |
| `sdkwork.db.slow_query.threshold_ms` | Required numeric threshold applied (for example `500`). |
| `sdkwork.db.rows_returned` | Optional non-negative integer when known. |
| `sdkwork.db.pool_acquire_wait_ms` | Optional non-negative number; pool wait is measured separately from statement duration. |
| `sdkwork.db.plan_fingerprint` / `sdkwork.db.plan_summary` | Optional only when redacted plan capture is declared; `sha256:` fingerprint or bounded redacted summary of query plan shape, without literals/PII/secrets/full raw plan dump. |
| `attributes.suppressedCount`, `attributes.suppressionWindowMs` | Present only on a counted rate-limit summary record per §10. |
| `tenantId`, `organizationId` | Optional safe server-resolved opaque ids under §3/§5/§10 and `PRIVACY_SPEC.md`; never necessary for logging, never in metric labels, never names/emails/tokens. |

Redaction, transport, and safety:

- Slow-query records `MUST NOT` contain raw SQL text, bind values, literals, SQL comments, DSNs,
  credentials, tokens, result rows, payloads, PII, or signed URLs. Normalization/redaction `MUST`
  run at emission through the shared allowlist redactor (§10). `db.query_template` is permitted
  only as the normalized parameterized template above, never as the executed raw statement.
- Records use the host logger and single NDJSON stream of §2: `WARN`/`ERROR` to stderr, one UTF-8
  JSON object per line, LF terminated, no ANSI/multi-line/pretty-print, bounded record size per §2.
  A library/framework `MUST NOT` open a separate private slow-query file, custom stream, or private
  JSON schema; host configuration supplies sink, rotation, retention, and access controls.
- Logger/redactor/shipper failure `MUST NOT` fail or roll back a query or change its result, `MUST`
  be observable through metric/error, and `MUST NOT` emit raw unredacted fallback content. The
  slow-query writer's own diagnostics `MUST NOT` be instrumented as database slow-query records
  (no recursion).
- Every slow-query record `MUST` be countable by the framework metrics contract
  (`OBSERVABILITY_SPEC.md` §3) before/independently of transport, so a log-sink outage does not
  erase observability.

Example (illustrative values only):

```json
{"timestamp":"2026-12-27T10:12:33.482Z","schemaVersion":"sdkwork.log.v1","level":"WARN","service":"sdkwork-cloudrouter-backend-api","serviceVersion":"1.8.3+commit.a1b2c3d","environment":"production","instance":"8f1e0c9a-6d1e-4c58-a0ad-6d4b9f6f0e11","logger":"sdkwork_database_sqlx::slow_query","event":"db.query.slow","traceId":"01J9Z0T2V3W4X5Y6Z7A8B9C0D1","operationId":"listCloudRouterUpstreamAccounts","durationMs":842,"message":"database query exceeded slow-query threshold","attributes":{"db.system":"postgresql","db.namespace":"sdkwork_ai_prod","db.operation.name":"SELECT","db.collection.name":"cloudrouter_upstream_account","sdkwork.db.query_fingerprint":"sha256:2f6a1d8c9b7e4f3a5c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b","sdkwork.db.query_template":"SELECT id, name, status FROM cloudrouter_upstream_account WHERE tenant_id = $1 AND organization_id = $2 AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT $3","sdkwork.db.workload_class":"interactive","sdkwork.db.slow_query.tier":"slow","sdkwork.db.slow_query.threshold_ms":500,"sdkwork.db.rows_returned":20,"sdkwork.db.pool_acquire_wait_ms":1}}
```

## 12. Industry Alignment And Export Mapping

This standard combines and maps to the following industry contracts without replacing SDKWork's
existing external response fields:

- **OpenTelemetry Logs Data Model 1.64.0 / Semantic Conventions 1.46.0** — structured timestamps,
  severity, body, resource, instrumentation scope, event name, exception logs, trace context, and
  semantic attributes. OTel recommends recording exceptions as log records and has deprecated span
  exception events; this standard follows that direction. OTel `exception.escaped` is deprecated
  and is not used here.
- **W3C Trace Context** — `traceparent`/`tracestate` propagation across services and the
  32-hex trace-id / 16-hex span-id / 2-hex flags format.
- **RFC 3339** — absolute UTC timestamps with offset.
- **RFC 5424** — syslog severity classes for gateways that export to syslog.
- **RFC 8785 (JSON Canonicalization Scheme)** — deterministic JSON for content hashes and context
  pack identity.
- **RFC 9457 Problem Details** — HTTP error responses; logs carry the same numeric code as a
  string while the response keeps the numeric `code`.
- **OWASP Logging Cheat Sheet** — sanitize untrusted event data, prevent log injection, protect log
  data, test logging, and avoid logging sensitive data/source code.
- **OWASP LLM Prompt Injection Prevention Cheat Sheet** — log-derived context is untrusted data;
  keep it separate from trusted instructions, enforce tool permissions, and treat model output as
  untrusted.
- **NIST SP 800-92** — log management lifecycle (generation, transmission, storage, analysis,
  disposal), time synchronization, protection, and retention.
- **JSON Lines / NDJSON** — one UTF-8 JSON object per line for collection and streaming.
- **OpenTelemetry database semantic conventions** — `db.system`, `db.namespace`,
  `db.operation.name`, and `db.collection.name` for bounded slow-query attributes without logging
  raw SQL or bind values; custom SDKWork fields use the `sdkwork.db.*` namespace.
- **PostgreSQL slow-query diagnostics** — framework-normalized slow-query records and metrics are
  authoritative for tuning; server-side `log_min_duration_statement`/`auto_explain` are
  supplementary only and subject to redaction/access rules (`DATABASE_SPEC.md` section 10.6).

Exporter mapping (MUST apply when exporting to OTel; the SDKWork JSON shape remains canonical):

| SDKWork field | OpenTelemetry mapping |
| --- | --- |
| `timestamp` | Log record timestamp |
| `observedTimestamp` | Log record `ObservedTimestamp` |
| `schemaVersion` | Custom attribute `sdkwork.log.schema_version` (OTel resource schema URL remains exporter-owned) |
| `message` | Log record body (string) |
| `level` | `SeverityText`; severity number per §4 |
| `event` | `EventName` |
| `service` | Resource `service.name` |
| `serviceVersion` | Resource `service.version` |
| `environment` | Resource `deployment.environment.name` |
| `instance` | Resource `service.instance.id` |
| `logger` | Instrumentation scope name |
| `otelTraceId` / `otelSpanId` / `traceFlags` | `trace_id` / `span_id` / `trace_flags` on the log record |
| `traceId` | Custom attribute `sdkwork.trace.id` (NOT `trace_id`) |
| `operationId` | Custom attribute `sdkwork.operation.id` |
| `error.type` | `exception.type` |
| `error.message` | `exception.message` |
| `error.stack` | `exception.stacktrace` |
| `error.frames` | Custom attribute `sdkwork.error.frames` (structured attribute; may be omitted on targets without structured attributes) |
| `error.fingerprint` | Custom attribute `sdkwork.error.fingerprint` |
| `error.escaped` | Custom attribute `sdkwork.error.escaped` (not the deprecated OTel `exception.escaped`) |
| `error.fatal` | OTel severity `FATAL` (21) per §4; not an `exception.escaped` attribute |
| `error.code` | Custom attribute `sdkwork.error.code` |
| `route` / `method` / `status` | `http.route` / `http.request.method` / `http.response.status_code` where the HTTP semantic-convention version supports them |
| `rpc.*` attributes in `attributes` | OTel RPC semantic-convention attributes |
| `durationMs` | Custom attribute `sdkwork.duration.ms` (or the metric histogram; not a substitute for the record) |

The exporter `MUST` not overwrite the W3C `trace_id` with the SDKWork response `traceId`. Legacy
`requestId` is not a new log field per `OBSERVABILITY_SPEC.md` §2. OTel `SeverityNumber` values are
the mapping in §4, not a second SDKWork level. Exception records `SHOULD` be emitted as log records
with exception attributes rather than solely as span events; do not create artificial exceptions
for expected 4xx/contract rejections. Custom attributes use the `sdkwork.` namespace.

External references reviewed for this revision:

- [OpenTelemetry Logs Data Model](https://opentelemetry.io/docs/specs/otel/logs/data-model/)
- [OpenTelemetry Semantic Conventions for exceptions in logs](https://opentelemetry.io/docs/specs/semconv/exceptions/exceptions-logs/)
- [OpenTelemetry Recording errors](https://opentelemetry.io/docs/specs/semconv/general/recording-errors/)
- [W3C Trace Context](https://www.w3.org/TR/trace-context/)
- [RFC 3339](https://www.rfc-editor.org/rfc/rfc3339), [RFC 5424](https://www.rfc-editor.org/rfc/rfc5424), [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)
- [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [OWASP LLM Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)
- [NIST SP 800-92](https://csrc.nist.gov/pubs/sp/800/92/final)

## 13. Migration And Review Evidence

Rules:

- Existing unstructured logs are legacy. Any new or modified logging path, and every module that
  declares production readiness, `MUST` emit the canonical fields and the structured `error` object.
  Adding aliases while a collector migrates is permitted, but the canonical fields MUST be present;
  an alias-only bridge is not conformant indefinitely.
- Existing plain-text `error_envelope=<Display>` or `log.error(String(error))` diagnostics SHOULD be
  replaced first in gateways, embedded dependencies, and high-volume services because they block
  trace and source lookup. A module migration MUST keep error codes and response behavior unchanged.
- v1.0 mapped `error.escaped` to OTel `exception.escaped`; v1.1 removes that mapping because OTel
  deprecated the attribute. `error.escaped` remains an SDKWork field for an unhandled boundary
  escape; add `error.fatal: true` (and `error.escaped: true`) for process-terminating failures.
  Early adopters that emitted only `error.escaped` for process-fatal events MUST add `error.fatal`.
- Review evidence for a logging change MUST include:
  - a captured JSONL error record for a forced failure, containing a stable `error.code`, a non-empty
    `error.stack` with a real source frame, `error.type`, `error.message`, the correlated `traceId`,
    `error.frames`/`error.fingerprint` where derivable, and the cause chain when one exists;
  - the same record showing redaction of a secret-shaped value;
  - the error-catalog row (or API registry entry) for every new/changed code;
  - tests proving a handled 4xx does not become an `ERROR`, a 5xx does, and one failure emits one
    authoritative `ERROR` record;
  - for browser/native products, evidence that the release has a matching source-map/symbol artifact;
  - a diagnostic context pack generated from a forced failure, showing `schemaVersion`, budget,
    authoritative error, chronological evidence, `redaction.applied: true`,
    `provenance.contentTrust: "untrusted-data"`, and a `contentHash` that recomputes with the
    documented JCS/SHA-256 rule; repeated generation from the same inputs must produce the same hash;
  - tests for budget truncation counts, core-field retention, deterministic evidence ordering, and
    unknown-field tolerance;
  - a prompt-injection-shaped string in a message/evidence field that remains data: consumer tests
    must show it cannot override system instructions, tool permissions, or authorization.
- The quality gate MUST run logger/error-serializer tests whenever a logger, error mapper, error
  code, exception class, stack-capture path, context-pack builder, or redactor changes. A missing
  stack or missing code in a test fixture is a failure, not a warning.
- This spec is normative for logging and error output. Its affected implementation rules are linked
  from `OBSERVABILITY_SPEC.md` §2, `OPERATIONS_SPEC.md` §2.2, `API_SPEC.md` §15.3,
  `RUST_CODE_SPEC.md` §15, `TYPESCRIPT_CODE_SPEC.md` §5, `DART_CODE_SPEC.md` §5, and
  `SECURITY_SPEC.md` §6.

## 14. Acceptance Checklist

- [ ] Machine logs are JSONL: one UTF-8 JSON object per line, no ANSI, no raw newlines, no duplicate
      member names; duplicate/unknown fields and field-order differences do not break consumers.
- [ ] Every record has `timestamp` (RFC 3339 UTC/Z), `level`, `message`, `service`,
      `serviceVersion`, `environment`, `instance`, and `logger`; `WARN`/`ERROR` have a stable
      `event`; the envelope carries `schemaVersion: "sdkwork.log.v1"` per §9, and clock-untrusted
      sources carry `observedTimestamp`.
- [ ] Every `ERROR` has a non-empty `traceId`; request/task records carry the originating context
      across async/worker/queue boundaries; the HTTP `traceId` equals the response `traceId`.
- [ ] When OTel is active, `otelTraceId`/`otelSpanId`/`traceFlags` are present and use W3C formats;
      SDKWork `traceId` is not exported as `trace_id`. OTel `event` maps to `EventName`; exceptions
      are emitted as log records, not only as deprecated span exception events.
- [ ] Every `ERROR` contains `error.code`, `error.type`, `error.message`, and a real `error.stack`
      (or an explicit `stackState: unavailable` plus reason); the stack and `error.frames` have real
      source frames and are source-mapped/symbolicated where artifacts exist.
- [ ] Error `code` is the decimal string of `ProblemDetail.code` for HTTP boundary failures, or a
      registered stable symbolic code; driver/provider codes live only in the cause chain.
- [ ] Cause chains are ordered outer-to-root, include the root cause, are cycle-safe, and carry
      redacted messages. `error.frames` matches `error.stack`; in-app/truncation flags are accurate.
- [ ] `error.fingerprint` (when present) uses the `v1:` algorithm, excludes secrets/messages/ids,
      and is stable across instances; it is never used as an error code or wire response code.
- [ ] Error codes have registered catalog rows with owner, retryability, and operator remediation;
      new codes and mapping tests land with the change.
- [ ] A failed request/job emits one authoritative `ERROR` record; inner layers do not duplicate
      stacks; access/completion records link through `traceId` and do not repeat the stack.
- [ ] Expected 4xx/validation/auth/rate-limit failures are `WARN`/`INFO`, not `ERROR`; unexpected
      5xx and unrecoverable failures are `ERROR`; process-fatal failures carry `error.fatal: true`
      and `error.escaped: true` and map to OTel severity 21 (`FATAL`). `error.escaped` is not mapped
      to the deprecated OTel `exception.escaped`; no artificial exception events are created for
      ordinary 4xx responses.
- [ ] Stacks, messages, causes, paths, and attributes contain no secrets, tokens, cookies, PII, raw
      bodies, raw SQL/bind values, or source excerpts; stack traces are never in HTTP responses.
- [ ] Loggers accept structured errors/throwables and redact at emission; libraries use the host
      logger and never configure a private sink or bypass the serializer. Logger/redactor/shipper
      failures do not change the business outcome, crash the request, or emit unredacted fallback
      data.
- [ ] Error logs are not silently sampled; any rate limiter keeps first occurrences, emits a counted
      summary, and increments a metric.
- [ ] Diagnostic context packs are `sdkwork.log-context.v1`, generated through the shared redactor
      and canonical error mapping, with the §8.1 required fields, `redaction.applied: true`,
      `provenance.contentTrust: "untrusted-data"`, and a truthful `budget`/truncation count.
      `budget.estimatedTokens <= budget.maxTokens`; evidence is chronological and deterministic;
      `contentHash` recomputes with RFC 8785 + SHA-256 after removing `contentHash`/`generatedAt`.
- [ ] LLM/context-pack consumers isolate trusted instructions from the pack, treat all log content
      as untrusted data, and never allow pack content to change tool permissions, authorization, or
      policy. Pack content is not executed; remediation requires normal authorization/confirmation;
      packs/prompts/caches are redacted, access-controlled, and not committed to source control.
- [ ] Captured error-log tests cover forced-error code/type/message/stack/frames/cause/fingerprint,
      trace correlation, redaction, source maps/native symbols, budget truncation, deterministic
      context-pack hashing, prompt-injection isolation, and the no-duplicate/no-masking rules.
- [ ] Database slow-query records (§11.1) emit only after the configured threshold (default 500 ms)
      with the correct `db.query.slow`/`db.query.failed` event, graded tier, `WARN` for completed
      slow statements, and no duplicate authoritative `ERROR`; tests cover threshold/tier
      configuration validation, normalized fingerprint/template without raw SQL or bind values,
      redaction of DSN/secrets/PII, required `attributes`, rate-limit counted summaries, no silent
      sampling, logger-failure isolation/no recursion, and stderr JSONL sizing/format.
