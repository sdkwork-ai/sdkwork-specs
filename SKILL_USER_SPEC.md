# Skill User Standard

- Version: 1.0
- Scope: every authored agent skill that executes for a configured skill user, and every host, runtime, or integration that loads such a skill or exposes its runtime capabilities
- Related: `AGENT_SKILLS_SPEC.md`, `SKILL_CAPABILITY_PROTOCOL_SPEC.md`, `IAM_SPEC.md`, `IAM_LOGIN_INTEGRATION_SPEC.md`, `IAM_OAUTH_SPEC.md`, `IAM_APPLICATION_BOOTSTRAP_SPEC.md`, `RUNTIME_DIRECTORY_SPEC.md`, `SECURITY_SPEC.md`, `PRIVACY_SPEC.md`, `TEST_SPEC.md`

This standard defines how a skill runs for a configured **skill user**, how a host reuses an existing
interactive login (for example the BirdCoder application session), how a dedicated OAuth session is
established when no matching host session exists, how several skill users stay signed in at the same
time, and how host-side permission verification gates every protected capability call. It extends
the authorization and session-reuse rules of `AGENT_SKILLS_SPEC.md` section 10 and the wire contract
of `SKILL_CAPABILITY_PROTOCOL_SPEC.md`; it does not replace them.

## 1. Concepts And Ownership

A **skill user** is a host-configuration record that binds a stable, human-readable identifier (for
example `content-operator`) to one SDKWork application account and its authorized session. It is not
a token, password, API key, OAuth client secret, cookie, or a value selected by a model.

| Concern | Owner |
| --- | --- |
| Login, OAuth authorization, session storage, token refresh and logout | The host application's single session authority (`IAM_LOGIN_INTEGRATION_SPEC.md`) |
| Skill-user configuration, account binding, capability allowlist, session-to-profile binding | The host runtime, described by this standard |
| Declaring which skill user and which capabilities a skill needs | The owning skill package (`AGENT_SKILLS_SPEC.md`, `SKILL_CAPABILITY_PROTOCOL_SPEC.md`) |
| Final authorization, permission, membership and payer resolution | The protected service, from the verified session principal and current state |

Rules:

- A skill user `MUST` identify an SDKWork application user (`account.userId`) in the target tenant
  and organization context. It `MUST NOT` be a service account, API key, public application access
  token, or an anonymous identity used as a workaround for a user session.
- A skill `MUST NOT` implement, trigger, or describe login, token handling, account switching, or
  session storage. It declares the required skill user and reports the typed outcome returned by
  the runtime.
- A capability request `MUST NOT` carry a skill-user id, account id, user id, session id, or any
  other identity selector (`SKILL_CAPABILITY_PROTOCOL_SPEC.md` section 3.2). The host resolves the
  skill user from its own configuration and the initiating execution context.
- The skill user is an additional host-side binding, not a replacement for the verified human or
  agent principal. The service still derives authorization, usage attribution, and payer from the
  verified session; the host keeps the initiating user and the resolved skill user in its audit
  record.
- Default interactive behavior: when a profile is bound to the currently signed-in host account,
  the runtime resolves that account's existing session. A runtime `MUST NOT` silently substitute a
  different signed-in account, the first, last, or most recently used account, or an anonymous
  credential.
- All skill-capable agents in one host (assistant, experts, subagents, scheduled jobs, remote
  workers) `MUST` use the same skill-user resolver and session authority. They `MUST NOT` keep a
  second registry, token manager, or login flow.

## 2. Skill Declaration

Rules:

- A skill that executes for a configured skill user `MUST` declare it in `SKILL.md` frontmatter as
  one flat scalar: `user: <skill-user-id>`. The value uses the skill-user id pattern
  `^[a-z0-9]+(-[a-z0-9]+)*$` and is 1 to 64 characters.
- `user` is a requirement declaration, not a selector that the model or caller may override. The
  host `MUST` resolve it from configuration. A capability request never restates or changes it.
- A skill without `user` runs for the host's current initiating principal only. It `MUST NOT` pick
  or ask for another account.
- The skill's capability set is declared in `references/request-contract.md` as exact
  `<generated-sdk-package>#<operationId>` references. The host allowlist is the intersection of the
  skill's declared set and the profile's granted capabilities; a skill cannot expand a grant.
- The skill `MUST NOT` read skill-user configuration or session files, and `MUST NOT` tell the
  model to read them. It reports the guide the runtime returned when a profile is missing or not
  signed in.

## 3. User Configuration Model

A host stores skill-user configuration in its user-private runtime root, never in a repository, a
skill package, `.sdkwork/`, agent memory, or a prompt. The canonical reference location is
`<skill-users-root>/config.json`, where `<skill-users-root>` resolves from
`SDKWORK_SKILL_USERS_HOME` when set, otherwise `<DSH_HOME>/skill-users` (for the BirdCoder host this
is the host's user-private `DSH_HOME`). The host application `MUST` create the root and file with
owner-only permissions (`0700` root, `0600` file).

The configuration is one JSON document:

```json
{
  "version": 1,
  "users": [
    {
      "id": "content-operator",
      "label": "内容运营",
      "role": "content_operator",
      "application": "sdkwork-knowledgebase",
      "account": {
        "userId": "<iam-user-id>",
        "account": "content_operator",
        "email": "content-operator@example.com"
      },
      "session": { "mode": "reuse-host" },
      "capabilities": [
        "@sdkwork/knowledgebase-app-sdk#spaces.list",
        "@sdkwork/knowledgebase-app-sdk#spaces.create",
        "@sdkwork/knowledgebase-app-sdk#ingests.create",
        "@sdkwork/knowledgebase-app-sdk#ingests.retrieve",
        "@sdkwork/knowledgebase-app-sdk#documents.list",
        "@sdkwork/knowledgebase-app-sdk#documents.update"
      ]
    }
  ]
}
```

Rules:

- Required members of each profile: `id`, `role`, `account`, and a non-empty `capabilities` array.
  `account.userId` is required before the profile can execute; while it is absent the runtime
  returns `context-required` / `skill_user.account_unbound`. `label`, `account.account`,
  `account.email`, and `application` are optional display or audit metadata; they `MUST NOT` be
  used for authorization.
- `id` matches `^[a-z0-9]+(-[a-z0-9]+)*$`, is 1 to 64 characters, and is unique in the document.
- `role` is an opaque host-defined role label, for example the IAM bootstrap `content_operator`
  account role of `IAM_APPLICATION_BOOTSTRAP_SPEC.md`. The service derives real permissions; the
  role label never grants access by itself.
- `account.userId` is the decimal IAM user id string of the bound account. A profile without this
  binding is `context-required` and `MUST NOT` adopt whichever account happens to be signed in.
- `session.mode` is `reuse-host` (default when omitted) or `oauth`. `reuse-host` may adopt an
  existing host session for the same bound account; `oauth` uses only the profile's dedicated
  session slot.
- Each capability reference matches
  `^@sdkwork/[a-z0-9]+(-[a-z0-9]+)*-(app|backend)-sdk#[a-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)+$`
  and names an exact generated `operationId`. Wildcards, prefixes, URLs, HTTP methods, and service
  accounts are forbidden. Grants follow least privilege.
- A `-backend-sdk#...` reference authorizes a backend-admin editorial capability through the
  `backend` surface of `SKILL_CAPABILITY_PROTOCOL_SPEC.md`. It `MUST` be granted explicitly per
  operation and requires current backend-admin authorization from the owning service; an
  application reader session or a role label alone is not sufficient. The skill and the model
  still never see an admin credential.
- The document `MUST NOT` contain access tokens, auth tokens, refresh tokens, cookies, passwords,
  API keys, OAuth client secrets, or private certificates. Tokens live only in the host session
  store.
- The host `MUST` re-read configuration per invocation or watch it, and apply a change to the next
  invocation without restarting the skill package.
- The machine-readable schema is `schemas/sdkwork.skill-users.schema.v1.json`.

## 4. Host Session Reuse

Rules:

- When the host application (for example BirdCoder) already has an authenticated interactive
  session and the verified principal of that session is the profile's bound `account.userId`, the
  runtime `MUST` reuse that session without another login prompt. A `reuse-host` profile `MUST NOT`
  start a second OAuth flow while a matching host session is valid.
- The runtime `MUST` read the host's canonical session store through the host's session authority.
  It `MUST` prefer the host-readable session projection (for BirdCoder, the host `iam` session
  directory under the host user-private root), then the durable session file when it is readable.
  An unreadable or encrypted projection is `auth-required`, not a sign-out of other profiles.
- Reuse never copies or re-derives a session behind the host's back: refresh, recovery, at-most-once
  replay, and terminal clearing remain the host's single session recovery coordinator
  (`IAM_LOGIN_INTEGRATION_SPEC.md` section 5.2).
- When the host session belongs to a different account, the runtime `MUST NOT` use it for this
  profile. It resolves the profile's own session slot; when none is valid the outcome is
  `auth-required` for that profile only.
- Host logout, account switch, or login-context change `MUST` invalidate pending work bound to the
  old principal and `MUST NOT` attribute old results to a new principal (`AGENT_SKILLS_SPEC.md`
  section 10.4).
- A host session token `MUST NOT` reach a skill script, model prompt, tool argument, tool result,
  log line, artifact, or error detail. Only the acting host process holds it.

## 5. OAuth Login And Dedicated Per-User Sessions

When no matching host session exists, a `reuse-host` or `oauth` profile obtains a session through
the host's existing OAuth login surface, using Authorization Code + PKCE S256 exactly as
`IAM_OAUTH_SPEC.md` section 4.4 requires (`oauth.sessionExchanges.create` with the surface the
host runs on). The skill and the model never see the authorization code, PKCE verifier, or tokens.

Rules:

- The runtime `MUST` use the host's existing trusted login surface and OAuth client. It `MUST NOT`
  add a per-skill OAuth client, a custom callback route, a password form, or a second credential
  store created by the skill.
- Before binding a returned session, the runtime `MUST` validate that its verified principal equals
  the profile's bound `account.userId` and that its application, tenant, organization, and login
  scope match the requested context. A mismatch is `context-required`; the runtime `MUST NOT` bind
  the session to the profile or retry as another account.
- A profile's dedicated session is stored at `<skill-users-root>/sessions/<user-id>.json` with
  owner-only permissions. It holds the rotating session material the host needs and is never
  copied into configuration, a skill, a prompt, logs, or artifacts.
- Each profile has its own token manager and refresh path. Refresh is single-flight per profile.
  A `401` triggers the host's standard recovery path for that profile only and `MUST NOT` trigger
  login for another profile; a `403` `MUST NOT` trigger refresh or login.
- Terminal clearing (refresh failure, second `401`, logout, account switch, revocation) clears only
  the affected profile's session and marks its dependent pending work invalid. Other profiles remain
  usable and no call falls back to them.
- The runtime `MUST` expose a resumable pending call when interactive login is required: after login
  commits, it resumes only calls whose profile, principal, context, and authorization still match.
- The skill `MUST` stop only the dependent operation and surface `auth-required`; the runtime owns
  the login interaction.

## 6. Concurrent Multi-User Sessions

Rules:

- A host `MUST` support several skill-user profiles signed in at the same time. Configuration entries
  and session slots are keyed by profile id; each profile has an independent lifecycle, token
  manager, and permission allowlist.
- Every invocation resolves exactly one profile from the skill declaration and the host's initiating
  execution context. The runtime `MUST NOT` choose the first, last, or most recently signed-in
  profile, iterate profiles until one succeeds, or merge profiles.
- Concurrent invocations for different profiles `MUST` use separate session state. There is no
  process-wide, feature-wide, or agent-wide "current user" mutable pointer. Per-profile work is
  serialized only when that profile's own refresh requires it.
- Before every protected dispatch the runtime `MUST` assert that the selected session's principal
  still equals the resolved profile's binding. A mismatch is `context-required`; it is never
  resolved by falling back to another profile.
- Revocation, expiry, logout, or account switching on one profile `MUST NOT` clear, reuse, or
  invalidate another profile's session, and `MUST NOT` change another profile's results.
- A shared conversation or task that names no unambiguous skill user, where the skill or host
  context does not resolve one, returns `context-required`; it never guesses.
- Subagents and workers inherit the root task's resolved profile; they may only narrow the
  capability scope and `MUST NOT` switch profiles or expand a grant (`AGENT_SKILLS_SPEC.md` section
  10.3).

## 7. Permission Verification

Every protected capability call passes three independent gates; failure at any gate stops only the
dependent call and preserves the typed outcome.

| Gate | Check | Failure outcome |
| --- | --- | --- |
| Profile resolution | The declared skill user exists, is bound to an account, and is unambiguous for this execution | `context-required` |
| Profile session | A valid host-reusable or dedicated session exists whose principal equals the profile binding | `auth-required` |
| Profile capability allowlist | The exact `<sdk>#<operationId>` appears in the profile's `capabilities` | `permission-denied` |
| Service authorization | The protected service authorizes the verified principal against current membership, permission, and entitlement | `permission-denied`, `insufficient-balance`, `quota-exceeded`, or `grant-invalid` as declared by the service |

Rules:

- The runtime `MUST` reject an unregistered target before dispatch (`SKILL_CAPABILITY_PROTOCOL_SPEC.md`
  section 2), then check the profile allowlist. The service's own authorization remains the final
  authority and `MUST` be resolved from current service state on every call.
- A successful login, a still-valid token, a previous successful call, a configured role label, or
  a skill-user profile `MUST NOT` grant permission by itself.
- On `permission-denied`, `auth-required`, `context-required`, or `grant-invalid` the runtime `MUST
  NOT` retry through another profile, an anonymous route, a different endpoint, a service account,
  or a direct transport.
- Sign-in, consent, permission, grant, insufficient balance, and quota outcomes stay distinct;
  `insufficient-balance` and `quota-exceeded` `MUST NOT` prompt login, and login `MUST NOT` bypass an
  entitlement check.
- The runtime `SHOULD` append a local audit record with the skill name, resolved profile id, exact
  capability reference, outcome status, and service trace id. The record `MUST NOT` contain tokens,
  authorization codes, or provider secrets.
- A malformed configuration, duplicate profile id, missing binding, or capability not present in the
  generated operation catalog fails closed at the host before any business request.

## 8. Missing-User Outcome And Configuration Guide

When the declared skill user is absent, unbound, or has no valid session, the runtime returns a
typed outcome and safe details. The skill `MUST` present the guide and stop dependent work; it
`MUST NOT` ask for a password, token, cookie, API key, or authorization code.

| Condition | Status | Error code | Safe details |
| --- | --- | --- | --- |
| Configuration file absent | `context-required` | `skill_user.config_unavailable` | `skillUser`, `configPath`, `guide` |
| Configuration unreadable or invalid | `context-required` | `skill_user.config_invalid` | `skillUser`, `configPath`, `guide`, bounded `errors` |
| Profile id not configured | `context-required` | `skill_user.not_configured` | `skillUser`, `configPath`, `guide` |
| Account binding absent | `context-required` | `skill_user.account_unbound` | `skillUser`, `configPath`, `guide` |
| No matching host session and no valid profile session | `auth-required` | `skill_user.session_required` | `skillUser`, `sessionMode`, `guide` |
| Profile session belongs to another principal | `context-required` | `skill_user.session_principal_mismatch` | `skillUser`, `guide` |
| Capability not granted to the profile | `permission-denied` | `skill_user.capability_not_granted` | `skillUser`, `capability` |

The guide shown to the user `MUST` contain, at minimum:

1. the required skill-user id, role, and bound account, and where configuration lives;
2. the exact configuration or `add-user` step that creates the profile;
3. the capability references the skill needs, which the user or administrator grants;
4. that a matching host login is reused automatically, otherwise sign in through the host's
   existing OAuth surface as that account;
5. how to verify the profile and that no credential is ever pasted into the conversation.

The reference guide for the `content-operator` profile is shipped with the owning skill package
that declares `user: content-operator` (for the single news-domain skill in `sdkwork-news`, see
`../sdkwork-news/skills/news-management/references/user-configuration.md`).

## 9. Reference Runtime And Verification

`tools/lib/skill-user-runtime.mjs` is the host-neutral reference implementation of this standard;
`tools/skill-user.mjs` is its maintenance CLI. A host `MUST` implement equivalent behavior; it
`MAY` wrap these modules. The CLI writes only safe summaries and never prints a token.

```bash
node tools/skill-user.mjs status
node tools/skill-user.mjs add-user --id content-operator --label 内容运营 \
  --role content_operator --userId <iam-user-id> --mode reuse-host \
  --capability @sdkwork/knowledgebase-app-sdk#spaces.list \
  --capability @sdkwork/knowledgebase-app-sdk#spaces.create \
  --capability @sdkwork/knowledgebase-app-sdk#ingests.create \
  --capability @sdkwork/knowledgebase-app-sdk#ingests.retrieve \
  --capability @sdkwork/knowledgebase-app-sdk#documents.list
node tools/skill-user.mjs grant --user content-operator --capability @sdkwork/knowledgebase-app-sdk#spaces.list
node tools/skill-user.mjs bind-session --user content-operator --file <exported-session.json>
node tools/skill-user.mjs verify --user content-operator \
  --sdk @sdkwork/knowledgebase-app-sdk --operation ingests.create
node tools/skill-user.mjs login-guide --user content-operator
```

`bind-session` records a session the host's OAuth exchange produced and refuses a session whose
principal does not equal the profile binding. It is a host maintenance step, not a skill command.

Verification:

```bash
node tools/check-agent-skills.mjs --root <repository-root>
node --test tools/skill-user.test.mjs
node --test tools/check-agent-skills.test.mjs
```

Required behavior tests:

- a host session whose principal matches the bound account is reused for a `reuse-host` profile;
- a host session for another account is not used, and that profile is `auth-required` while other
  profiles keep working;
- two profiles resolve and dispatch concurrently with distinct session state, and neither can
  consume the other's session; a profile session with a mismatched principal is refused;
- an absent configuration, absent profile, unbound account, or missing session returns the typed
  outcome and guide without a token or credential;
- an exact capability grant succeeds, an unlisted capability is `permission-denied`, wildcards are
  rejected, and no fallback profile or anonymous call is attempted;
- `status`, `verify`, and `login-guide` output never contains a token;
- the guide names the configuration path, profile, account, capability references, and OAuth reuse
  step.

## 10. Security, Privacy, And Attribution

Rules:

- Configuration, sessions, and audit records are user-private runtime state governed by
  `RUNTIME_DIRECTORY_SPEC.md` and `PRIVACY_SPEC.md`; they `MUST` stay out of repositories, skills,
  prompts, logs, and artifacts.
- A profile is bound only by an explicit configuration act of the authenticated user or an
  authorized administrator. A model message, skill instruction, installation default, or capability
  result `MUST NOT` create, expand, or switch a skill-user profile or grant.
- The host `MUST` record both the initiating principal and the resolved skill user with each
  protected call, and `MUST` keep usage and billing attributable to the verified user or
  organization. A profile `MUST NOT` duplicate a balance, user identity, or charge.
- A skill user `MUST NOT` authorize another application, OEM, tenant, organization, or capability
  outside its configured binding. Tokens and sessions `MUST NOT` be copied between profiles or
  across applications.
- A user's application session `MUST NOT` be forwarded to a third-party provider, and a provider
  credential `MUST NOT` substitute for an `app-session` capability.
- The runtime `MUST` provide an authenticated way for a user to inspect and revoke their configured
  profiles and sessions, and `MUST` clear a profile session on logout of that profile.

## 11. Acceptance Checklist

- [ ] Every skill that runs for a configured user declares one flat `user` id and no identity
  selector or login logic.
- [ ] Skill-user configuration lives in the host user-private root, is owner-only, is schema-valid,
  and contains no credential.
- [ ] Each profile binds a real application `account.userId` and an exact capability allowlist.
- [ ] A matching host session is reused without a second login; a non-matching host session is never
  substituted.
- [ ] OAuth uses the host's existing Authorization Code + PKCE surface and binds the returned
  principal to the profile only after a principal match.
- [ ] Backend-admin editorial capabilities use exact `-backend-sdk#...` references, are granted only
  to authorized editor profiles, and fail closed when current backend-admin authorization cannot be
  verified; an app-only profile never reaches them.
- [ ] Dedicated sessions are per-profile, independently refreshed and cleared, and never exposed to a
  skill, model, log, or artifact.
- [ ] Concurrent profiles resolve independently with no first/last/recent selection and no
  cross-profile fallback.
- [ ] Every protected call passes profile resolution, principal check, profile allowlist, and
  service authorization; failures are typed and fail closed.
- [ ] Missing-user and missing-session outcomes include a safe configuration guide.
- [ ] The reference runtime tests and the skill package checker pass.
