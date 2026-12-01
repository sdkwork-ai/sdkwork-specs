# ADR-20261201 Brand Domain Family Registry

Status: accepted
Requirement: REQ-2026-1201
Owner: SDKWork platform
Date: 2026-12-01
Specs: `OEM_DEPLOYMENT_SPEC.md` §2.1, `APP_RUNTIME_TOPOLOGY_NAMING.md` §9.3, `ENVIRONMENT_SPEC.md` §5.1.0.1, `DEPLOYMENT_SPEC.md`

## Context

One repository serves sixteen registrable base domains. The family was repeated in four
independent authorities — `tools/webserver/host-registry.mjs` `DEFAULT_PRODUCT_BASE_DOMAINS`,
`specs/topology.spec.json` `cloudPublicHosts`, `etc/sdkwork.deployment.config.json`
`cloudApiBaseUrl`, and the topology CORS layers — each with its own order. The OEM binding model
(`OEM_DEPLOYMENT_SPEC.md`) owns the *server* per lifecycle but deliberately says nothing about the
family order, so a BirdCoder-branded build shipped `api.sdkwork.com` as its default gateway while
its own brand was second, and a hand edit to the deployment index was overwritten by the next
aligner run. No gate compared the authorities, so the drift was invisible.

## Decision

The base-domain family is declared once per repository, ordered own-brand first, in
`etc/brand-domains.json` (`kind: sdkwork.brand-domains`, schema
`schemas/sdkwork.brand-domains.schema.v1.json`).

- `primary` names the repository's own registrable base; `bases` lists the family; an optional
  `environments.<lifecycle>.primary` override keeps one tier on another base without changing
  membership.
- Membership stays a framework decision: a base domain is valid only when
  `APP_RUNTIME_TOPOLOGY_NAMING.md` §9.3 and `DEFAULT_PRODUCT_BASE_DOMAINS` both list it. A repository
  orders and selects; it does not invent a base. The nginx/certificate registry resolves every host,
  so an unregistered base would be silently dropped by the webserver filter.
- Derived surfaces order the family primary-first: the deployment index `cloudApiBaseUrl`, topology
  `cloudPublicHosts` `httpHosts`, and every runtime document materialized from them.
- `tools/align-brand-domains.mjs` rewrites the order (membership preserved) and
  `tools/check-brand-domains.mjs` (`check:brand-domains`) proves alignment, refuses a topology host
  on an unregistered base, and keeps every `etc/oem` binding inside the family. Both exit 0 as
  skipped when the file is absent, so a repository without a family is byte-identical.
- The OEM binding remains the server authority: `apiBaseUrl`, `deployBaseUrl`, `iamBaseUrl`,
  tenant, and anchors per customer. Family and binding multiply — one family, one selected binding.

## Alternatives

- Keep the order in the deployment index only: rejected because the build-time topology path
  (`preferTopology`) bypasses it, which is exactly how the default endpoint regressed.
- Let a repository extend the framework registry inline: rejected because the webserver and
  certificate registries would still not resolve the new host, and two authorities would drift again.
- Make the family a deployment profile dimension: rejected because profile ids stay two-segment
  (`ENVIRONMENT_SPEC.md` §5.1); the family is a property of the repository's brand, not of a
  lifecycle.

## Consequences

- A rebrand or an added deployment base is one ordered list; alignment and the gate keep every
  generated surface consistent.
- A new registrable base still requires the framework registry update, reviewable as a standards
  change together with DNS and certificate intent.
- Repositories without `etc/brand-domains.json` are unaffected; adopting it changes only order,
  never membership or profile ids.
