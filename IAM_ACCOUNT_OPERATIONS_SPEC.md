# IAM Account Operations Standard

- Version: 1.0
- Scope: server-side registration, account-type provisioning, password reset,
  role assignment, and the first-credential installation path for deployed
  SDKWork backends.
- Related: `IAM_SPEC.md`, `SECURITY_SPEC.md`, `APP_ACCESS_TOKEN_SPEC.md`,
  `OPERATIONS_SPEC.md`, `MODULE_BIN_SPEC.md`, and `TEST_SPEC.md`.

This standard makes deployed-backend account operations a reusable server-side
capability. It applies to standalone and cloud backends and MUST NOT require a
new image build or deployment for each account.

## 1. Ownership And Topology

- `sdkwork-iam` owns the account-operation contract and the reusable
  implementation under `tools/account-operations/iam-account/`.
- An application backend deployment owns only the thin adapter that maps its
  deployed configuration to the generic operation inputs and installs it on
  the server.
- The operation MUST use the IAM app-api and backend-api authorities. It MUST
  NOT insert users, password hashes, credentials, memberships, or role bindings
  directly with SQL.
- The operation MUST NOT depend on a database topology. Standalone deployments
  can use their server-local gateway URL; cloud deployments can use a
  loopback, private-network, or internal HTTPS endpoint. The implementation
  consumes the generic deployment profile rather than gateway-owned database
  connection details.
- Every backend integration MUST expose the deployed environment and database
  name in its non-secret operation profile so the account administrator can
  prove which production target is receiving the change. Those values are
  evidence, not authorization selectors.

## 2. Command Contract

The canonical server command name is `iam-account`. It MUST provide:

- `register` — create an account or idempotently resolve an existing identity,
  assign roles, and verify the resulting login;
- `reset-password` — set a replacement password through the IAM user update
  authority, clear lockout through that authority, and verify a real login;
- `assign-role` — resolve exact active role codes and grant them;
- `list-account-types` — print the effective declarative account-type catalog.

`register` MUST accept an explicit `--password-stdin` path or an interactive
password prompt. Password values MUST NOT be accepted in argv.

Registering an existing identity MUST NOT silently replace its password.
Password replacement requires the explicit `reset-password` operation.
Repeating an existing role binding is idempotent; separation-of-duties and
invalid-scope conflicts MUST remain failures.

## 3. Extensible Account Types

- Account types MUST be data, not control-flow branches in the provisioning
  implementation.
- The catalog is versioned JSON with `schemaVersion: 1` and maps each type to a
  non-empty array of IAM role codes.
- The built-in catalog lives with the implementation
  (`tools/account-operations/iam-account/account-types.json`) and MUST cover
  `admin`, `developer`, and `ops`, plus the
  shipped privileged and operational subjects (`manager`, `open_developer`,
  `finance`, `content_operator`, `publisher`). The retired `operator` account
  type MUST NOT exist: it fails closed with a retirement message instead of
  selecting another account type.
- A deployment MUST be able to merge an external catalog overlay without
  editing or redeploying the executable. Future account types therefore need
  only a declaration plus valid IAM roles.
- Unknown account types MUST fail closed before any user or role mutation.
- `--role` remains an additive low-level mechanism for exceptional grants; it
  MUST NOT remove or replace the account-type contract.

The canonical executable rejects a catalog that has an invalid schema, type
name, empty role list, or non-string role.

## 4. Password Reset And First Credential

Normal password reset uses the authenticated IAM backend user-update authority.
The account administrator MUST already hold a real administrative IAM session. The handler
is responsible for Argon2 hashing, lockout clearing, audit, and status reasons;
the command MUST NOT reproduce that logic.

When the canonical bootstrap administrator has no password yet, the
deployment MAY use the backend's shipped, server-local deployment-account
command (`--account-set-password <kind>` for the gateway binary) to bootstrap
that one credential. This is a controlled installation path and MUST:

- run only on the deployment server inside the deployed application runtime;
- receive the password through a protected environment variable or protected
  file descriptor, never argv, shell history, or logs;
- operate against the deployed production configuration, never a manually
  reconstructed database URL;
- be followed by creation of the dedicated account and rotation/removal of the
  temporary bootstrap credential.

Automatic super-admin password provisioning from a service startup environment
is forbidden outside explicit development IAM deployments.

## 5. Server-Only Execution And Secret Handling

- The installed command MUST be a file on the deployment server. It MUST NOT be
  exposed through HTTP, CGI, a web route, an agent capability, or a listening
  socket.
- The adapter MUST require production scope explicitly and reuse the deployed
  production configuration, OEM identity, public host, and IAM endpoint.
- Passwords and tokens MUST NOT enter argv, process titles, generated profiles,
  committed files, or command output.
- Interactive input MUST suppress echo. Non-interactive input MUST use stdin or
  a protected file descriptor/file readable only by the account administrator. Output MUST
  contain only safe ids, states, role codes, counts, and evidence.
- The credential-entry bootstrap MUST use the documented `Access-Token`
  contract from `APP_ACCESS_TOKEN_SPEC.md` and `IAM_CREDENTIAL_ENTRY_SPEC.md`.
  A public application token is isolation input only; it never grants IAM
  permissions and never becomes a user session.
- Every backend credential-entry bridge MUST accept the verified application
  service principal on credential-entry routes. It MUST keep numeric
  `TrustedRequestSubject` projection fail-closed on all other authenticated
  routes.

## 6. Verification

An account operation is complete only when evidence proves all applicable
checks:

- the deployment environment and database name match the intended target;
- role codes resolve to active IAM roles;
- tenant roles bind at tenant scope and organization roles bind an actual
  organization membership inside that organization;
- no user, password hash, credential, membership, or role binding was written
  by raw SQL;
- `register` verifies a real login and current-session role codes unless the
  account administrator explicitly selected the constrained verification escape hatch;
- `reset-password` verifies the replacement password with a real login;
- repeated registration does not overwrite the existing password;
- the command has no listening socket and is unavailable as a remote HTTP API;
- `admin`, `developer`, and `ops` resolve from the declarative catalog, the
  retired `operator` type fails closed, and an overlay can add a new type
  without code changes.

Required focused gates:

```bash
node /path/to/sdkwork-iam/tools/account-operations/iam-account/iam-account.test.mjs
node tools/sync-agent-iam-account-operations-standard.mjs --root <repo> --check
```

The first command is the canonical IAM account-operations test suite. The second proves
that the application's agent entrypoint still routes to this standard.
