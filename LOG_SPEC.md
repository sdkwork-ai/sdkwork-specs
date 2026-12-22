# Logging And Error Output Standard

- Version: 1.0
- Scope: diagnostic log records, structured error records, stable error codes, technical stack traces, correlation, redaction, and the logger/error-serializer contract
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
  use the same format. Services `MUST` run with a synchronized clock.
- Every record `MUST` be bounded in size. A logger `SHOULD` cap one record at 64 KiB by default; when
  a cap applies, it `MUST` preserve the required envelope and `error.code`/`error.type` first, then
  keep the first and last stack frames, set `error.stackTruncated` to `true`, and never silently
  drop the record. A logger `MUST NOT` truncate the value used as `error.code`.
- A logger `MUST` serialize user-controlled values as JSON strings or structured fields, never by
  concatenating them into a line or message. Log forging through embedded newlines, control
  characters, or terminal escape sequences is forbidden.

## 3. Required Record Fields

Every structured record `MUST` contain the fields below. "When applicable" means required on that
class of record and omitted otherwise; an unavailable optional field `MUST NOT` be invented.

| Field | Type | Requirement and meaning |
| --- | --- | --- |
| `timestamp` | string | RFC 3339 UTC event time; see §2. |
| `level` | string | Exactly `ERROR`, `WARN`, `INFO`, `DEBUG`, or `TRACE`; see `OPERATIONS_SPEC.md` §2.1. |
| `message` | string | Concise, single-line, human-readable summary. It is not a machine key. |
| `service` | string | Stable logical service/surface name, for example `sdkwork-cloudrouter-backend-api`. |
| `serviceVersion` | string | Built package/app version, plus commit/build id when available; never blank or a runtime timestamp. |
| `environment` | string | Standard environment name from the deployment config: `development`, `test`, `staging`, `demo`, or `production`. |
| `instance` | string | Stable process instance identity: pod/container id, hostname plus pid, or the run id for a short-lived tool. No user-controlled data. |
| `logger` | string | Component/logger/instrumentation-scope name such as a Rust module target or a JS package/logger name. |
| `event` | string | Stable lowercase dot-separated event identifier, for example `http.request.failed`, `datacenter.overview.load_failed`, or `job.run.failed`. Required for `WARN` and `ERROR`; `SHOULD` for all records. No dynamic ids in the name. |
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
  runtime permits, emit an `ERROR` record with `error.escaped: true`. A crash handler that cannot
  flush the record MUST be treated as a logging defect and covered by runtime-level capture.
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
| `error.type` | string | Required. The actual error/exception class or fully qualified type, for example `QueryError` or `sqlx::Error`. Never substitute the code or a localized message. |
| `error.message` | string | Required. Safe, concise, human-readable description of the failure. It MUST NOT contain secrets/PII, raw SQL/HTTP bodies, or an entire provider response. |
| `error.stack` | string | Required for `ERROR` when a stack/backtrace is obtainable; see §6.2. Non-empty when captured. |
| `error.stackState` | string | `unavailable` only when no stack can be obtained. An unavailable stack `MUST` be accompanied by `error.stackReason` naming the concrete runtime reason. This is a diagnostics gap, not a normal path. |
| `error.stackReason` | string | Required when `error.stackState` is `unavailable`; the concrete runtime reason from the stack-capture path. |
| `error.stackTruncated` | boolean | `true` when a configured limit truncated `error.stack`; omit or `false` when complete. |
| `error.causes` | array | Optional. Ordered from the outermost cause to the root cause. Each entry has `type`, `message`, and `code` when available; a root cause MUST be included when the runtime exposes one. Entries MUST NOT be cyclic. See §6.3. |
| `error.causesTruncated` | boolean | `true` when the cause chain was bounded; required when entries were omitted. |
| `error.retryable` | boolean | `SHOULD` be provided when the owning error catalog defines retryability. |
| `error.escaped` | boolean | `true` for an uncaught/unhandled exception or panic that escaped the process/request/job boundary; otherwise omit or `false`. Maps to OTel `exception.escaped`. |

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

### 6.4 Canonical Error Record Example

The example below is pretty-printed for readability; the wire record is one JSON object on one
physical line. The source paths and frames are illustrative; production stacks must be real,
symbolicated/source-mapped frames. No secret, raw request body, or raw SQL is present.

```json
{
  "timestamp": "2026-12-22T06:47:24.984Z",
  "level": "ERROR",
  "message": "datacenter overview query failed",
  "service": "sdkwork-cloudrouter-backend-api",
  "serviceVersion": "0.4.20+735329851",
  "environment": "production",
  "instance": "sdkwork-api-cloud-gateway-production-i1-gateway-1",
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

## 8. Redaction, Privacy, And Log Safety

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
- `tenantId`, `organizationId`, `userId`, and `sessionId` are opaque, server-resolved ids and follow
  `PRIVACY_SPEC.md`; they never include names, emails, phone numbers, or access tokens. Logs are not
  a security boundary: access, retention, export protection, and deletion follow `SECURITY_SPEC.md`
  and `OPERATIONS_SPEC.md` §2.3.
- Error logs `MUST NOT` be silently sampled away. If volume requires rate limiting, keep the first
  occurrence per code/type/operation fingerprint in the window, emit a summary record with
  `attributes.suppressedCount` and `attributes.suppressionWindowMs`, and increment a metric. A
  limiter MUST NOT drop a first-seen `ERROR` or a fatal escape without a counted summary.

## 9. Access, Background, Client, And Tooling Logs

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
  `error.type`, `error.message`, `error.stack`, `error.causes`, and `error.code` from the typed error
  mapping, redact at emission, and reject a missing code with a clear test failure. A call that only
  passes a string is allowed for a non-exception business note, not for an `ERROR` record.

## 10. Industry Alignment And Export Mapping

This standard combines the following industry contracts without replacing SDKWork's existing
external response fields:

- **OpenTelemetry Logs Data Model / Semantic Conventions** — structured timestamp, severity,
  body, resource, instrumentation scope, exception fields, trace context, and semantic attributes.
- **W3C Trace Context** — `traceparent`/`tracestate` propagation across services and the
  32-hex trace-id / 16-hex span-id / 2-hex flags format.
- **RFC 3339** — absolute UTC timestamps with offset.
- **RFC 5424** — syslog severity classes for gateways that export to syslog.
- **RFC 9457 Problem Details** — HTTP error responses; logs carry the same numeric code as a
  string while the response keeps the numeric `code`.
- **JSON Lines / NDJSON** — one UTF-8 JSON object per line for collection and streaming.

Exporter mapping (MUST apply when exporting to OTel; the SDKWork JSON shape remains canonical):

| SDKWork field | OpenTelemetry mapping |
| --- | --- |
| `timestamp` | Log record timestamp |
| `message` | Log record body (string) |
| `level` | `SeverityText`; severity number per §4 |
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
| `error.escaped` | `exception.escaped` |
| `error.code` | Custom attribute `sdkwork.error.code` |
| `route` / `method` / `status` | `http.route` / `http.request.method` / `http.response.status_code` where the HTTP semantic-convention version supports them |
| `rpc.*` attributes in `attributes` | OTel RPC semantic-convention attributes |
| `durationMs` | Custom attribute `sdkwork.duration.ms` (or the metric histogram; not a substitute for the record) |

The exporter `MUST` not overwrite the W3C `trace_id` with the SDKWork response `traceId`. Legacy
`requestId` is not a new log field per `OBSERVABILITY_SPEC.md` §2. OTel `SeverityNumber` values are
the mapping in §4, not a second SDKWork level.

## 11. Migration And Review Evidence

Rules:

- Existing unstructured logs are legacy. Any new or modified logging path, and every module that
  declares production readiness, `MUST` emit the canonical fields and the structured `error` object.
  Adding aliases while a collector migrates is permitted, but the canonical fields MUST be present;
  an alias-only bridge is not conformant indefinitely.
- Existing plain-text `error_envelope=<Display>` or `log.error(String(error))` diagnostics SHOULD be
  replaced first in gateways, embedded dependencies, and high-volume services because they block
  trace and source lookup. A module migration MUST keep error codes and response behavior unchanged.
- Review evidence for a logging change MUST include:
  - a captured JSONL error record for a forced failure, containing a stable `error.code`, a non-empty
    `error.stack` with a real source frame, `error.type`, `error.message`, the correlated `traceId`,
    and the cause chain when one exists;
  - the same record showing redaction of a secret-shaped value;
  - the error-catalog row (or API registry entry) for every new/changed code;
  - tests proving a handled 4xx does not become an `ERROR`, a 5xx does, and one failure emits one
    authoritative `ERROR` record;
  - for browser/native products, evidence that the release has a matching source-map/symbol artifact.
- The quality gate MUST run logger/error-serializer tests whenever a logger, error mapper, error
  code, exception class, or stack-capture path changes. A missing stack or missing code in a test
  fixture is a failure, not a warning.
- This spec is normative for logging and error output. Its affected implementation rules are linked
  from `OBSERVABILITY_SPEC.md` §2, `OPERATIONS_SPEC.md` §2.2, `API_SPEC.md` §15.3,
  `RUST_CODE_SPEC.md` §15, `TYPESCRIPT_CODE_SPEC.md` §5, `DART_CODE_SPEC.md` §5, and
  `SECURITY_SPEC.md` §6.

## 12. Acceptance Checklist

- [ ] Machine logs are JSONL: one UTF-8 JSON object per line, no ANSI, no raw newlines in values.
- [ ] Every record has `timestamp` (RFC 3339 UTC/Z), `level`, `message`, `service`,
      `serviceVersion`, `environment`, `instance`, and `logger`; `WARN`/`ERROR` have a stable
      `event`.
- [ ] Every `ERROR` has a non-empty `traceId`; request/task records carry the originating context
      across async/worker/queue boundaries; the HTTP `traceId` equals the response `traceId`.
- [ ] When OTel is active, `otelTraceId`/`otelSpanId`/`traceFlags` are present and use W3C formats;
      SDKWork `traceId` is not exported as `trace_id`.
- [ ] Every `ERROR` contains `error.code`, `error.type`, `error.message`, and a real `error.stack`
      (or an explicit `stackState: unavailable` plus reason); the stack has real source frames and is
      source-mapped/symbolicated where artifacts exist.
- [ ] Error `code` is the decimal string of `ProblemDetail.code` for HTTP boundary failures, or a
      registered stable symbolic code; driver/provider codes live only in the cause chain.
- [ ] Cause chains are ordered outer-to-root, include the root cause, are cycle-safe, and carry
      redacted messages.
- [ ] Error codes have registered catalog rows with owner, retryability, and operator remediation;
      new codes and mapping tests land with the change.
- [ ] A failed request/job emits one authoritative `ERROR` record; inner layers do not duplicate
      stacks; access/completion records link through `traceId` and do not repeat the stack.
- [ ] Expected 4xx/validation/auth/rate-limit failures are `WARN`/`INFO`, not `ERROR`; unexpected
      5xx and unstoppable failures are `ERROR`; fatal escapes carry `error.escaped: true`.
- [ ] Stacks, messages, causes, paths, and attributes contain no secrets, tokens, cookies, PII, raw
      bodies, raw SQL/bind values, or source excerpts; stack traces are never in HTTP responses.
- [ ] Loggers accept structured errors/throwables and redact at emission; libraries use the host
      logger and never configure a private sink or bypass the serializer.
- [ ] Error logs are not silently sampled; any rate limiter keeps first occurrences, emits a counted
      summary, and increments a metric.
- [ ] Captured error-log tests cover forced-error code/type/message/stack/cause, trace correlation,
      redaction, source maps/native symbols, and the no-duplicate/no-masking rules.
