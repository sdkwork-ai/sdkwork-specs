# Agent Skills Standard

- Version: 1.2
- Scope: every authored SDKWork module, repository root, and application root that stores agent skills, and every agent, agent runtime, harness, or CI job that exposes or reads them
- Related: `SDKWORK_WORKSPACE_SPEC.md`, `COMPONENT_SPEC.md`, `AGENTS_SPEC.md`, `NAMING_SPEC.md`, `TEST_SPEC.md`, `DOCUMENTATION_SPEC.md`, `CODE_REVIEW_SPEC.md`, `GOVERNANCE_SPEC.md`, `DESTRUCTIVE_OPERATION_SPEC.md`, `SOUL.md`, `API_SPEC.md`, `APP_ACCESS_TOKEN_SPEC.md`, `AUTHORIZATION_STATE_SPEC.md`, `IAM_LOGIN_INTEGRATION_SPEC.md`, `IAM_SSO_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `SKILL_CAPABILITY_PROTOCOL_SPEC.md`, `SKILL_USER_SPEC.md`, `APP_BUILTIN_SKILLS_SPEC.md`

This standard defines where an SDKWork agent skill is authored, what a skill package contains, how
`SKILL.md` is written, how a skill is declared and discovered, how skill-authored work uses
application-authorized capabilities, and how it is verified.

A skill lives in the `skills/` directory of the module that owns it. A repository root and an
application root are themselves authored modules, so repository-wide skills live in
`<repo-or-application-root>/skills/`. The former `.sdkwork/skills/` location is retired.

The format follows the open Agent Skills format: a directory per skill, a `SKILL.md` entrypoint, and
YAML frontmatter carrying `name` and `description`. SDKWork narrows that format; it does not replace
it.

## 1. One Skill Container

Rules:

- An **SDKWork skill** is source-controlled agent knowledge: a reusable workflow that tells an agent
  when to use it, what it reads, what it may run, and which standards it follows.
- A skill `MUST` live at `<module-root>/skills/<skill-name>/SKILL.md`. There is exactly one
  authoritative container: the `skills/` directory of the owning module.
- A repository root and an application root are authored modules. Their `skills/` holds
  repository-wide or application-wide workflows: standards review, SDK generation, release,
  deployment, repository audit.
- A nested authored module — package, crate, service, SDK family, host adapter, static web root —
  holds its own workflows in its own `skills/` directory.
- A skill `MUST NOT` exist in two places at once. The authoritative copy is in the owning module;
  harness discovery paths are pointers only (section 8).
- `.sdkwork/` is repository/application workspace metadata: plugins, manifests, and local state. It
  `MUST NOT` contain agent skills. `.sdkwork/skills/` is a retired location; existing copies migrate
  to `<module-root>/skills/` (section 9).
- A product feature that ships skill packages as application data — a builtin skill catalog, a
  marketplace asset tree, or an app-managed pack under `assets/skills/` — is not an agent skill
  scope. It stays governed by the application asset and product contracts, and its index `MUST NOT`
  cite this standard (section 2). When such a catalog includes a domain-owned skill as a default
  built-in, its source copy, lock, and default routing follow `APP_BUILTIN_SKILLS_SPEC.md`.
- Skills `MUST NOT` become a second source of truth. A skill describes how to execute work;
  contracts stay in `sdkwork-specs/*_SPEC.md`, module `specs/`, and manifests.

## 2. Skills Directory

Every module that ships agent workflows `MUST` contain:

```text
<module-root>/
  specs/
    component.spec.json
  skills/
    README.md              # required when skills/ exists
    <skill-name>/
      SKILL.md             # required entrypoint
      references/          # optional, deep detail
      scripts/             # optional, deterministic helpers
      assets/              # optional, workflow-only assets
```

Rules:

- `skills/` sits beside `specs/` and has a distinct job: `specs/` declares the module contract,
  `skills/` declares how an agent works on the module. Neither replaces the other.
- `skills/README.md` is the declaration and index for the owning module. It `MUST` cite
  `AGENT_SKILLS_SPEC.md`, list every skill with its trigger and relative path, and `MUST NOT` copy
  skill bodies.
- A module `skills/` directory whose `README.md` does not cite this standard is read as product data,
  not as agent skills. The verifier reports a directory that holds `SKILL.md` entries without that
  declaration as a warning.
- A module with no agent workflows `MUST NOT` create an empty `skills/` directory.
- A module `MAY` ship several skills. Each skill directory is one job; a directory that bundles
  unrelated workflows `MUST` be split.
- Repository-wide and nested-module skills are each listed in their owning module
  `skills/README.md`. There is no separate workspace-level skills index.
- Generated SDK output, vendored upstream trees under `external/`, `third_party/`, or `vendor/`, and
  build output roots `MUST NOT` contain authored skills.

## 2.1 Skill Granularity And Domain Lifecycle

A skill is a domain workflow, not an API operation, a script, or a storage destination. Every skill adds
catalog entry and preload surface, and splitting one domain across many micro-skills fragments the
agent's understanding of that domain and inflates context.

Rules:

- A skill `MUST` own one complete user-visible domain job or lifecycle. Operations that act on the
  same domain object and outcome family `MUST` live in one skill: create, read, search, list, update,
  schedule, publish, archive, delete, personalize, engage, save, and do-not-save are phases or
  branches of the owning domain skill, not separate skills.
- A persistence destination (`save to the knowledge base`, `save to a file`, `do not persist`) `MUST`
  be an explicit option or branch inside the domain skill. It `MUST NOT` be the reason to create a
  sibling skill for the same domain object.
- A skill `MAY` split from its domain only when the work has a genuinely different user-visible
  outcome, a different role or authorization profile with independent risk (for example a reader
  skill versus a newsroom editorial skill), no shared domain object or user intent, or a different
  owning module or domain. Splitting by one operation, one script, one storage destination, or one
  implementation step is forbidden.
- A domain skill that composes another domain's capability `MUST` stay one package, name the primary
  domain owner, bind the exact operations of both owners, and map the secondary contract itself
  without forking the other owner's skill package (`SKILL_CAPABILITY_PROTOCOL_SPEC.md` section 1).
- A skill `MUST NOT` be a one-operation skill or a single-branch wrapper of another skill. Where a
  workflow spans phases, the entry skill routes all phases and keeps deep detail in `references/`
  loaded on demand; it does not create one sibling skill per reference.
- When adding or reviewing a skill, state the domain lifecycle it owns and the phases it covers. If
  it covers one operation or one branch of an existing domain skill, merge it into that skill instead
  of registering a new skill.

## 3. Skill Package Naming

Rules:

- A skill directory name is the skill name. It `MUST` match `^[a-z0-9]+(-[a-z0-9]+)*$`, `MUST` be 1 to
  64 characters, and `MUST` equal the frontmatter `name`.
- A skill name `MUST` be unique inside the owning repository or application across every module
  `skills/` directory. Ambiguous duplicates are a defect, not a specialization.
- A skill name `MUST` state the user-visible object and outcome in plain domain terms, so a reader
  can identify the work without knowing its owning package. `image-generation`, `knowledge-base-search`,
  `content-publishing`, and `news-management` are valid forms.
- A skill name `MUST` name the domain outcome, not one operation, one script, or one persistence
  destination. Names such as `news-knowledge-capture`, `news-save`, or `news-favorite` are too
  granular for the news domain; `news-management` owns the lifecycle and its phases are branches
  (`AGENT_SKILLS_SPEC.md` section 2.1).
- A new or renamed skill `MUST` be provider-neutral. A provider, model, OEM brand, internal
  codename, or module token `MUST NOT` be used only to distinguish an equivalent implementation;
  that variation belongs in provider binding or configuration. A domain token `MAY` qualify a name
  when the workflow is genuinely domain-specific, such as `cloudrouter-sdk-generation`, or when it
  resolves a collision, but it `MUST NOT` replace a clear outcome.
- A name `MUST NOT` use a marketing or quality adjective such as `smart`, `super`, or `powerful`
  instead of naming the result. Existing branded or module-prefixed names `MAY` remain until a
  governed rename under `NAMING_SPEC.md` §5.1; this rule is mandatory for every new or renamed
  skill.
- Forbidden names: `skill`, `skills`, `helper`, `utils`, `util`, `common`, `misc`, `module`, `agent`,
  and any single generic word that does not name an outcome.
- Renaming a skill is a public-discovery change. It follows `NAMING_SPEC.md` §5.1 and requires
  updating every `skills/README.md` that lists the old name in the same change.
- Naming authority: `NAMING_SPEC.md` §5.1. This section states the skill-specific application of
  that rule set.

## 4. SKILL.md Contract

`SKILL.md` `MUST` begin with a YAML frontmatter block delimited by `---` lines:

```yaml
---
name: cloudrouter-sdk-generation
description: Use when regenerating the SDKWork CloudRouter OpenAPI specs and generated TypeScript SDK packages from the project API contract manifest.
license: Apache-2.0
allowed-tools: Read, Grep, Glob, Bash
owner: cloudrouter-team
module: sdkwork-cloudrouter
standards: SDK_SPEC.md, SDK_WORKSPACE_GENERATION_SPEC.md
---
```

Rules:

- `name` is required. It `MUST` equal the skill directory name.
- `description` is required. It `MUST` be one line, at most 1024 characters, written in the third
  person, and `MUST` contain a `Use when` trigger sentence that states the situation and the outcome.
- `license`, `allowed-tools`, `owner`, `module`, `standards`, and `user` are optional.
  `allowed-tools` is a harness hint and carries no authority. `user` declares the configured
  skill-user id the skill executes for, using the pattern of `SKILL_USER_SPEC.md` section 2; the
  host resolves it and the value is never a capability input.
- Frontmatter `MUST` use flat `key: value` scalars only. Nested maps, YAML lists, block scalars,
  anchors, and multi-line values are forbidden, so that every harness and validator reads the same
  fields.
- Values `MAY` be quoted with single or double quotes. A value that contains `:` `#` or a leading `-`
  `MUST` be quoted.
- The body `MUST` start with a single level-1 heading naming the skill, followed by these level-2
  sections in this order: `When to use`, `Inputs`, `Workflow`, `Rules`, `Verification`, `Output`.
- `When to use` states the trigger and the situations where the skill `MUST NOT` be used.
- `Inputs` lists the request material, files, and configuration the skill reads.
- `Workflow` is an ordered, executable sequence. Steps that mutate files or run commands `MUST` name
  the exact paths or commands.
- `Rules` cites the governing root specs by relative path and lists the prohibitions specific to this
  workflow. It `MUST NOT` restate a root spec body.
- `Verification` lists the exact commands that prove the workflow completed.
- `Output` states what the agent reports and what artifacts, if any, it leaves behind.

## 5. Content, Size, And Progressive Disclosure

Rules:

- `SKILL.md` `MUST` stay at or below 500 lines and at or below 32 KiB. Frontmatter plus the level-1
  heading is what a harness may preload; the rest is loaded only after the skill triggers.
- Detail that would exceed the limit `MUST` move into `references/`. Each referenced file `MUST` be
  listed in `SKILL.md` with the condition that makes it worth reading. A reference may cover one
  lifecycle phase; that does not make the phase a separate skill, and one skill `MUST NOT` split
  into sibling skills per reference.
- `references/` holds prose and examples. It `MUST NOT` hold executable logic.
- `scripts/` holds deterministic helpers only: same input, same output, no hidden state, no
  interactive credential flow, and no protected or credential-bearing network call. A public
  network call is permitted only when `SKILL.md` documents the service, its non-secret access
  method, and a dry-run path. Authenticated work goes through the runtime capability boundary in
  section 10 and the protocol in `SKILL_CAPABILITY_PROTOCOL_SPEC.md`.
- Shell scripts under a skill's `scripts/` follow `PORTABILITY_SPEC.md`. Node scripts follow
  `TYPESCRIPT_CODE_SPEC.md`. Rust or Python helpers keep their file header comments and documented
  invocation.
- `assets/` holds files the workflow needs at run time: templates, prompt fragments, fixture inputs.
  It `MUST NOT` hold product media, generated SDK output, or build artifacts.
- A skill `MUST` be usable without reading any file outside the repository except the root
  `sdkwork-specs/` standards it cites.
- A skill `MUST NOT` copy a root spec body, a module README body, or a generated OpenAPI document. It
  cites the path and states only the decision the agent must make.

## 6. Safety And Boundary Rules

Rules:

- A skill `MUST NOT` contain secrets, tokens, API keys, private certificates, provider account IDs,
  local credential paths, or environment dumps.
- A skill `MUST NOT` contain machine-absolute paths. Repository-relative paths, documented SDKWork
  canonical paths, and `sdkwork-specs/` relative paths are the only allowed path forms.
- A skill `MUST NOT` contain product or application source code, generated SDK output, runtime
  databases, logs, caches, or user-private files.
- A skill `MUST NOT` weaken a root spec, bypass SDK generation, replace a generated SDK client with
  raw HTTP, or redefine API, security, privacy, runtime, deployment, or naming rules.
- A skill `MUST NOT` instruct an agent to run a destructive command outside
  `DESTRUCTIVE_OPERATION_SPEC.md`. When a workflow deletes files, it enumerates the exact paths and
  keeps the deletion separate from build, install, or publish steps.
- A skill `MUST NOT` instruct an agent to bypass a quality gate, hook, signature, review, or evidence
  requirement, or to use `--force`, `--no-verify`, or `--no-gpg-sign` to land a change.
- A skill that reads tenant, personal, or regulated data follows `PRIVACY_SPEC.md` and states the
  minimization and retention behavior in `Rules`.
- A skill `MUST NOT` assume a user-global skill, plugin, or machine-specific tool exists. Required
  tooling is declared in `Inputs`.
- A skill that invokes a protected business capability follows section 10. It `MUST NOT` contain
  login, session, token, account-selection, or payer logic.

## 7. Discovery And Precedence

Agents resolve skills in this order:

1. Nearest `AGENTS.md`.
2. `agent.app.config.json` when present.
3. Nearest module `specs/README.md` and `specs/component.spec.json` when the task touches an authored
   module.
4. Nearest owning module `skills/` when the task touches that module's workflow. At a repository or
   application root, this is the root `skills/` directory and it applies repository-wide.
5. Repository or application root `specs/`.
6. Global `sdkwork-specs/` standards referenced by relative path.
7. User-global skills or plugins.

Rules:

- Module-scope skills apply only inside their module. They `MUST NOT` override a repository-wide
  skill, and a repository-wide skill `MUST NOT` redefine a module-specific workflow.
- A skill `MUST` be listed in its owning module `skills/README.md`. A skill that no index points at
  is not discoverable and is a defect.
- `AGENTS.md` names the skill location generically, such as `skills/`. It does not enumerate every
  skill name, because skills change more often than entrypoints.
- When a task matches no indexed skill, the agent proceeds with the governing specs. A missing skill
  is not permission to invent a workflow.
- Two skills with the same name are an error, not a precedence rule. Resolve by renaming with a
  module token.
- `.sdkwork/skills/` is not a discovery layer. It is retired and must migrate.

## 8. Host Discovery Compatibility Layer

Some agent harnesses load skills only from a fixed repository-relative path such as
`.agents/skills/`, `.claude/skills/`, or `agent/skills/`.

Rules:

- Those paths are a **host discovery layer**, never an authoritative skill location. The
  authoritative copy remains `<module-root>/skills/`.
- A compatibility entry `MAY` exist at a host path. When it exists, its frontmatter `name` and
  `description` `MUST` match the authoritative skill exactly, and its body `MUST` be a short pointer,
  at most 12 non-empty lines, that names the authoritative repository-relative path.
- A compatibility entry `MUST NOT` carry a workflow body that the authoritative copy does not carry.
  Duplicated bodies drift and are treated as an unapproved second standard.
- A compatibility entry without a matching authoritative skill is an orphan and `MUST` be removed in
  the change that retires the skill.
- Repositories with pre-existing full-body mirrors get a migration window recorded through
  `GOVERNANCE_SPEC.md` §3. The verifier reports them as warnings during that window and as errors
  under `--strict` after it.
- The verifier checks the host layer only when `--host-layer` is passed, because a skills-marketplace
  product legitimately stores skill packages as application data.
- A repository `MUST NOT` introduce a new authoritative skill at a host path. New skills start at the
  canonical location.

## 9. Lifecycle, Ownership, And Migration

Rules:

- The module owner owns its skills. A repository-wide skill is owned by the repository or application
  maintainer named in `owner`.
- A skill `MUST` change in the same commit as the workflow it describes. A skill that contradicts the
  code it describes is a defect, not documentation debt.
- Review of a skill change follows `CODE_REVIEW_SPEC.md`. A skill that weakens a standard requires the
  same approval as the standard change.
- There is no `version` field. Git history is the version, and the frontmatter stays minimal so
  harnesses can preload it.
- Retiring a skill happens in the same change that removes its index entry, its compatibility entry,
  and its directory. Deletion follows `DESTRUCTIVE_OPERATION_SPEC.md` §5: enumerate exact paths,
  delete with `rm <exact/path>`, and commit the deletion separately.
- Migrating `.sdkwork/skills/<skill-name>/` to `<module-root>/skills/<skill-name>/` is one repository
  at a time. The migration moves the directory, updates the owning `skills/README.md`, removes the
  retired `.sdkwork/skills/README.md`, records the old and new paths, and runs the verifier.
- Migrating a full-body `.agents/skills/` mirror follows section 8: the authoritative body moves to
  `<module-root>/skills/` and the host path becomes a pointer.
- A migration `MUST NOT` leave the same skill at both the old and the new location.

## 10. Capability Authorization And Session Reuse

A skill is not an authentication boundary. A **runtime capability** is a typed operation exposed
to an agent by the runtime and backed by an SDKWork API/SDK operation. The capability owns its
input/output schema, authorization requirement, user-visible effect, and usage policy. A skill
selects capabilities and orders work; the runtime enforces authorization and the service resolves
the acting user.

### 10.1 Skill-Authored Boundary

Rules:

- A skill `MUST` invoke protected business work only through a runtime capability, including an
  approved generated SDK wrapper supplied by the runtime. It `MUST NOT` call the protected HTTP
  route directly, construct an API client, open a parallel transport, or switch endpoint,
  provider, or account after an authorization failure. Executable calls use
  `SKILL_CAPABILITY_PROTOCOL_SPEC.md`.
- A skill `MUST NOT` implement or prescribe login, registration, session validation, token
  refresh, logout, token storage, authorization-header assembly, token decoding, account
  selection, or login UI. These concerns belong to the application session authority described by
  `IAM_LOGIN_INTEGRATION_SPEC.md`.
- A skill, including its references, assets, scripts, examples, tool arguments, and generated
  command input, `MUST NOT` request, return, log, cache, or pass through a password, verification
  code, cookie, access token, auth token, refresh token, API key, authorization code, or private
  certificate. A skill `MUST NOT` ask the user to paste such material into the conversation.
- A skill `MAY` explain that a capability requires an authenticated account and what user-visible
  effect the account makes possible. User sign-in, consent, context selection, and step-up
  verification `MUST` happen through the application's existing trusted surface invoked by the
  runtime.
- `Inputs` and `Workflow` `MUST` name the required runtime capabilities or SDK operations, not
  protected endpoint URLs. Authorization requirement, permission scope, eligibility, price, and
  usage rules belong to the API/SDK/capability contract. A skill `MUST NOT` override them.
- When a capability returns a typed authorization, consent, context, or quota outcome, the skill
  `MUST` pause only the dependent call and let the runtime handle the user interaction. It `MAY`
  finish independent local or public work. It `MUST NOT` retry the denied call through another
  credential, account, provider, anonymous route, or direct request.
- A skill `MUST NOT` compute, supply, or alter the acting user, tenant, organization, app, or
  payer. It `MAY` display the usage and account summary returned by the runtime.
- A skill that executes for a configured skill user declares it with the flat `user` frontmatter
  scalar and follows `SKILL_USER_SPEC.md`. The host resolves that profile from its own user-private
  configuration, reuses a matching application session, supports several profiles signed in at
  once, and enforces the profile's exact capability allowlist. A missing, unbound, or unsigned
  profile returns a typed outcome with a safe setup guide; the skill displays the guide and stops
  dependent work.

### 10.2 Runtime Capability Authorization Requirement

Each runtime capability `MUST` declare exactly one of these requirements in its owning capability
or tool contract. A skill `MUST NOT` override the declaration.

| Requirement | Rule |
| --- | --- |
| `public` | No user session is required or used. The capability `MUST NOT` read or write user-owned data or attribute usage to a user. |
| `optional-session` | The declared anonymous path is allowed without a session. When a valid application session is present, the runtime `MUST` use it without a separate prompt. An anonymous result `MUST NOT` contain user-owned data. |
| `app-session` | An authenticated SDKWork/OEM application user principal is required, established by the live application session or a delegated grant under section 10.5. An API key, service account, public application access token, or cached profile is not a substitute. |
| `backend-admin` | The verified application user principal must additionally hold current backend-admin authorization on the owning service for the exact operation, granted to the resolved skill user through the host allowlist (`SKILL_USER_SPEC.md`) or a delegated grant whose scope explicitly includes it. An `app-session`, reader permission, or role label alone is not sufficient; the host and service re-check current authority on every call. |

Rules:

- A protected capability `MUST` fail closed when its requirement is not satisfied. It `MUST NOT`
  fall back to an anonymous request, a different credential class, or a lower-privilege endpoint
  that returns user data.
- The pre-login application access token used to resolve an application's tenant and environment
  is not a user session credential. It `MUST NOT` satisfy `app-session`; authority:
  `APP_ACCESS_TOKEN_SPEC.md`.
- The service still decides whether the authenticated principal is authorized. A declared
  requirement, a valid login, or a successful session refresh never grants permission by itself.
- A backend-admin capability is exposed to a skill only through the `backend` surface of
  `SKILL_CAPABILITY_PROTOCOL_SPEC.md`, with an exact operation grant in the skill-user profile.
  The host `MUST` fail closed when it cannot verify backend authorization; an app-only profile
  `MUST NOT` reach it, and a skill `MUST NOT` fall back to raw backend HTTP or an app endpoint.
- A skill that includes editorial/backend-admin actions `MUST` separate them from reader actions
  in its workflow and `MUST` obtain explicit user confirmation for publish, schedule, archive,
  feature, moderation, trust/correction, and delete actions before dispatching them.

### 10.3 One Session Authority For Every Skill-Capable Agent

Rules:

- This section applies to every agent execution that can invoke a runtime capability: the
  built-in assistant, experts, team members, subagents, workflow steps, scheduled or background
  jobs, cloud or remote agents, CLI or other hosts, and integrated third-party agents.
- All such agents in one application and identity domain `MUST` use the same application session
  authority and capability runtime. Agents `MUST NOT` keep separate login state, refresh tokens,
  token managers, account pickers, or per-agent authentication flows.
- The agent runtime `MUST NOT` receive raw user session tokens. When execution occurs outside the
  application process, the session authority or a trusted backend capability gateway performs the
  authorized call. Credentials `MUST NOT` enter the model prompt, agent memory, tool arguments or
  results, plugin storage, artifacts, or logs.
- An agent has an **agent execution identity** separate from the acting user: its agent identity,
  version, publisher, and root task, supplied by the runtime rather than by model-generated text.
  The gateway and service `MUST` validate both the agent execution identity and the verified user
  context. An agent identity `MUST NOT` become a user identity, payer, or permission bypass.
- Subagents and workers `MUST` inherit the root task's user and active login context. They may
  only narrow the available capability scope; they `MUST NOT` switch user, login context,
  organization, or payer or expand their grant.
- In a shared or multi-user conversation, each capability call `MUST` use the user who initiated
  that call. The runtime `MUST NOT` choose the first, last, or most recently signed-in account.
  If the initiating identity or context is ambiguous, the result is a typed context-required
  outcome, not an automatic account choice.
- An agent runtime or tool that cannot use this boundary `MUST` be limited to `public`
  capabilities. It `MUST NOT` receive application session tokens or a shared service credential
  as a workaround.

### 10.4 Interactive Session Reuse And Recovery

Rules:

- The runtime `MUST` resolve signed-in state from the application's canonical current session,
  not from the presence of a cached profile or locally readable token. A valid existing session
  `MUST` be reused across capabilities and agents without another login prompt.
- All skill-capable agents under the same authenticated session `MUST` share the application's
  global token manager and session recovery coordinator. A skill, agent, or subagent `MUST NOT`
  implement a refresh or token-error path of its own.
- Token expiry, concurrent `401` responses, refresh, at-most-once replay, and terminal clearing
  follow `IAM_LOGIN_INTEGRATION_SPEC.md` section 5.2. Concurrent calls and multiple agents
  `MUST` coalesce into one refresh or login challenge. HTTP `403` and an invalid or revoked
  delegated grant `MUST NOT` trigger token refresh.
- When sign-in is required, the runtime `MUST` withhold the protected call and return a typed
  login-required outcome after stopping only dependent work. It opens the application's existing
  login surface and preserves a resumable pending call. After login commits, the runtime `MUST`
  resume only calls whose user, context, and authorization constraints still match; otherwise it
  revalidates or asks again.
- A login or authorization challenge may state the action and its user-visible effect. It `MUST
  NOT` contain a credential, an authorization code, or a token-bearing continuation URL visible
  to the skill.
- Logout, account switch, or login-context change `MUST` invalidate pending interactive work
  bound to the old session and stop its future calls. Outputs from the old context `MUST NOT` be
  attributed to the new principal, and old pending calls `MUST NOT` automatically execute under
  the new login.
- The runtime `MUST` expose stable, typed outcomes sufficient to distinguish sign-in required,
  consent or context required, permission denied, invalid or expired grant, insufficient scope,
  insufficient balance, and retryable transport failure. A skill `MUST NOT` infer a login
  requirement from a generic error or raw HTTP status.

### 10.5 Delegated Grants For Unattended Agents

A **delegated grant** is a server-side authorization record, not a copy of a user access token.
It lets an unattended agent act for a user within explicitly approved limits. This section defines
the required authorization semantics; the IAM and capability-gateway contracts own the concrete
issuance, storage, revocation, and token-exchange protocol.

Rules:

- A scheduled, background, asynchronous, or remote agent `MUST NOT` rely on a copied interactive
  token, stale browser state, or an open client to make a protected call after the user has left.
  It `MUST` use an `app-session` capability through a valid delegated grant or pause until the
  user authorizes or signs in again.
- A grant `MUST` be created by an explicit authorization action of the user, or by an authorized
  administrator under an application policy that remains visible to the user, through a trusted
  runtime surface while authenticated. Before approval, that surface `MUST` identify the agent,
  user and active login context, capability set, validity or revocation condition, and
  applicable usage or cost policy. A model message, skill instruction, or installation default
  `MUST NOT` create or expand a grant.
- A grant `MUST` be bound to its application, user, login context, agent execution identity, and
  declared capabilities. It `MUST NOT` authorize another application, OEM, user, agent, or
  capability outside that set. The service `MUST` recheck the user's current authority on every
  call and may narrow or reject a grant when that authority has changed.
- A subagent or worker `MUST` use only an attenuated subset of its parent's grant under the same
  root task. A parent revocation `MUST` stop descendant calls. A grant `MUST NOT` be transferred
  between tasks or exposed as a portable bearer credential; any runtime-held reference is
  audience-bound and unusable outside the capability boundary.
- The application `MUST` provide an authenticated surface where a user can inspect grants acting
  for them and revoke every grant they are entitled to revoke. An administrator-managed grant
  `MUST` identify its policy owner and a revocation path. Expiry, explicit revocation, or a
  failed current-authority check `MUST` stop new calls with a typed grant-invalid outcome and
  notify the user when the paused task can no longer continue. It `MUST NOT` degrade to an
  anonymous or different-account call.
- A valid grant never satisfies a capability policy that requires fresh user presence, explicit
  confirmation, or step-up authentication for a sensitive action.
- Clearing an interactive session `MUST NOT` create, extend, or transfer a delegated grant. A
  grant has its own server-side lifetime and revocation behavior; clearing a client session alone
  does not prove that all grants were revoked.
- A session or grant is confined to its target application and audience. SSO may establish the
  same subject at another application, but the target application establishes its own session
  under `IAM_SSO_SPEC.md`. Tokens and grants `MUST NOT` be copied across applications or OEM
  deployments.

### 10.6 Server Attribution, Usage, And Billing

Rules:

- A capability gateway `MUST` validate the standard session or delegated grant before calling a
  protected API. The protected API `MUST` validate the standard session credential and derive the
  acting user, tenant, organization, application, and login context from verified context. User
  IDs, tenant IDs, organization IDs, or payer IDs supplied by a skill, model, tool argument, or
  request body `MUST NOT` become authorization context.
- Authorization `MUST` be resolved from current service state on every call, including current
  membership, permission, and grant scope. A successful login, a still-valid token, or a prior
  successful call `MUST NOT` be treated as standing authorization.
- The service and application billing policy `MUST` determine the payer from the verified
  principal and active context. The agent execution identity is attribution, not a payer or a
  new user. Team members, subagents, and retries `MUST NOT` create separate user identities or
  balances.
- Usage `MUST` remain attributable to the acting user or organization and traceable to the
  application, agent execution, root task, capability, and delegated grant when one is used.
  Retries across agents in one task `MUST` reuse the contract-authorized idempotency identity so
  a logical operation is not charged twice.
- Sign-in, permission or consent, and insufficient balance are independent outcomes. Insufficient
  balance `MUST NOT` prompt a login, and a login `MUST NOT` be used to bypass an entitlement or
  quota decision. A skill `MAY` present backend-returned usage or price information but `MUST NOT`
  declare it authoritative.
- A user's application token `MUST NOT` be forwarded to a third-party provider. Separate provider
  OAuth or API-key connections do not replace the application user session and `MUST NOT` cause a
  protected `app-session` capability to fall back to another credential.

## 10.7 Skill User Profiles And Multi-User Sessions

Rules:

- Skill-user configuration, account binding, session storage, host-session reuse, OAuth reuse, and
  the per-profile capability allowlist follow `SKILL_USER_SPEC.md`. The skill package declares the
  required `user` id and exact capability references; it never owns configuration, login, or
  session storage.
- A matching already-authenticated host application session `MUST` be reused without another
  login prompt. A host session that belongs to another account `MUST NOT` be substituted; the
  profile's own session slot is used instead.
- Several skill-user profiles `MAY` be signed in at the same time. Each invocation resolves one
  profile from the skill declaration and the initiating execution context; a runtime `MUST NOT`
  pick the first, last, most recent, or a fallback profile.
- Every protected call passes the profile resolution, session principal check, profile capability
  allowlist, and the service's own current authorization. Failure is typed and fails closed; no
  call retries under another profile, an anonymous credential, or a service account.
- Missing or unbound profiles return `context-required`; missing sessions return `auth-required`;
  both include safe guide details. Tokens, authorization codes, cookies, and provider secrets never
  enter a skill, model prompt, log, or artifact.
- `tools/lib/skill-user-runtime.mjs` is the host-neutral reference implementation and
  `tools/skill-user.mjs` its maintenance CLI; both are verified by `tools/skill-user.test.mjs`.

## 11. Verification

Verify a repository or application root:

```bash
node <sdkwork-specs>/tools/check-agent-skills.mjs --root .
```

Verify every repository root in a multi-repository checkout:

```bash
node <sdkwork-specs>/tools/check-agent-skills.mjs --workspace ..
```

The checker reports:

- A `skills/` directory with no `README.md` and no skill entries, or a `skills/` directory that holds
  `SKILL.md` entries without a `README.md` citing this standard. The first is an error; the second is
  a warning because the directory may be product data.
- A declared `skills/` directory with no `<skill-name>/SKILL.md` entries.
- A skill directory whose name is not lowercase kebab-case, that lacks `SKILL.md`, or whose name is
  used by another module.
- A `SKILL.md` with missing, malformed, or non-flat frontmatter, a `name` that differs from the
  directory, or a `description` without a `Use when` trigger.
- A `SKILL.md` over the line or byte limit, or missing a required section.
- A `skills/` directory under a root that is not an authored module.
- A declared `skills/` directory whose index omits a skill.
- A retired `.sdkwork/skills/` directory. This is a warning during the migration window and an error
  under `--strict`.
- `--host-layer`: a host compatibility entry that mismatches or orphans its authoritative skill.
- Prohibited content: secrets, machine-absolute paths, and vendored dependency, build, generated, or
  cache directories inside the skill package.

Exit code is `1` when any error is reported and `0` when only warnings are reported. `--strict`
promotes warnings to errors; use it after a recorded migration window in `GOVERNANCE_SPEC.md` §3 has
closed. `--json` prints the same result as machine-readable JSON.

The package checker verifies structure and prohibited content, not authorization behavior or
granularity. Reviewers verify section 2.1 by reading the skill list, names, and descriptions; the
session-reuse, delegated-grant, identity, and billing tests required by `TEST_SPEC.md` verify
section 10 for every skill-capable runtime.

## 12. Acceptance Checklist

- [ ] Every skill lives at `<module-root>/skills/<skill-name>/SKILL.md` in its owning module.
- [ ] No skill exists at `.sdkwork/skills/`, at a host discovery path as an authoritative copy, or in
  two modules at once.
- [ ] Every `skills/` directory that ships agent skills has a `README.md` citing this standard and
  listing every skill.
- [ ] A `skills/` directory used as product data has an index that says so and does not cite this
  standard.
- [ ] Every skill directory name is lowercase kebab-case, at most 64 characters, and equals its
  frontmatter `name`.
- [ ] No new skill is a one-operation skill or a single-branch wrapper of an existing domain skill;
  a skill that composes another domain stays one package and maps the secondary contract itself.
- [ ] Every new or renamed skill name states the user-visible outcome in provider-neutral terms;
  an OEM, provider, model, or internal codename is not used to duplicate an equivalent workflow.
- [ ] A new skill owns a complete user-visible domain lifecycle; no two skills differ only by
  operation, script, or persistence destination, and search/read/save/not-save/personalize/publish/
  archive phases are branches of the owning domain skill (`AGENT_SKILLS_SPEC.md` section 2.1).
- [ ] Every `SKILL.md` has flat frontmatter with `name` and a `Use when` description, plus the six
  required body sections.
- [ ] Every `SKILL.md` is at or below 500 lines and 32 KiB, with detail moved into `references/`.
- [ ] Every host compatibility entry is a pointer with matching frontmatter, and no orphan remains.
- [ ] No skill contains secrets, machine-absolute paths, generated output, runtime state, build
  artifacts, or product source.
- [ ] No skill weakens a root spec, bypasses SDK generation, or removes a quality gate.
- [ ] No skill implements login, token handling, account selection, or protected API calls outside
  the runtime capability boundary. Backend-admin editorial actions are reached only through the
  `backend` capability surface with explicit per-operation skill-user grants and user confirmation.
- [ ] Every skill script binds the owning module's generated app-api operation through
  `SKILL_CAPABILITY_PROTOCOL_SPEC.md`, ships its request-contract reference, and remains usable
  from its installed directory.
- [ ] Every protected capability uses the application session authority or a valid delegated
  grant; all skill-capable agents reuse one session rather than creating per-agent credentials.
- [ ] Background agents use inspectable, revocable delegated grants instead of copied interactive
  tokens, and revoked or expired grants stop work without anonymous fallback.
- [ ] User attribution and billing are server-derived, trace agent execution and root-task usage,
  and do not duplicate charges across retries or child agents.
- [ ] A skill that runs for a configured user declares one flat `user` id, and the host resolves it
  through `SKILL_USER_SPEC.md` with host-session reuse, per-profile OAuth sessions, concurrent
  multi-user support, a missing-user guide, and an exact capability allowlist.
- [ ] `node <sdkwork-specs>/tools/check-agent-skills.mjs --root .` passes.
