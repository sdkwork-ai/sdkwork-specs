# Expert Catalog

Canonical SDKWork expert catalog: 22 divisions, 331 experts and 57 expert teams (5 upstream built-in teams plus 52 SDKWork role playbooks), with both Chinese and English display content and a persona body per expert. Every division is covered by at least one team.

Authority: [`EXPERTS_CATALOG_SPEC.md`](../../EXPERTS_CATALOG_SPEC.md).

## Files

| Path | Content |
| --- | --- |
| `expert-catalog.v1.json` | The machine authority: taxonomy, experts and teams. |
| `teams/extension.v1.json` | SDKWork-authored teams merged after the authoring package's builtin teams. |
| `personas/zh-CN/<division>/<slug>.md` | Chinese persona body and frontmatter per expert. |
| `personas/en-US/<division>/<slug>.md` | English persona body and frontmatter per expert. |

## Regenerate

The catalog is generated from the authoring package (`packages/client/ui-sdkwork-experts` in the BirdCoder checkout) so the roster, display names and team content stay byte-identical to what the expert market ships:

```sh
node tools/expert-catalog/generate.mjs                    # default sibling checkout
node tools/expert-catalog/generate.mjs --source <package> # another checkout
node tools/expert-catalog/check.mjs                       # validate + drift check
```

`check.mjs` runs structural checks without the authoring checkout and adds the drift comparison when it exists.

Team content is authored in two tiers. The authoring package owns The Agency's
builtin teams; `teams/extension.v1.json` owns the SDKWork role playbooks. The
generator merges the extension after the builtin set and rejects a colliding
id, an unknown member, a missing locale or an out-of-bounds field, so an
upstream sync can never drop or shadow an authored team.

## Consumers

- `sdkwork-agents` renders the expert tables and seeds from `expert-catalog.v1.json` (see the spec's database mapping).
- The DSH expert market package reads the same divisions, experts and teams; its bundled assets are an offline copy of these persona bodies, not a second catalog.

## Editing

1. Change the data here (or regenerate it from an updated authoring package); a new team goes into `teams/extension.v1.json`.
2. Run `generate.mjs` when the authoring package moved, then `check.mjs`.
3. Regenerate the consuming repository's seeds and run its database gates.
4. Commit the catalog, the persona bodies and the regenerated seeds together.

Slug and division-code renames are migrations: they change the stable keys every consumer joins on.
