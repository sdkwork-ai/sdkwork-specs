/**
 * Contract tests for the expert-catalog validator: every structural rule must
 * reject the shape it exists to catch, and the committed catalog must pass.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { structuralViolations } from './check.mjs'
import { ARTIFACTS } from './generate.mjs'

/** The committed catalog, deep-cloned per test so a case cannot leak. */
function committed() {
  return JSON.parse(readFileSync(ARTIFACTS.CATALOG_PATH, 'utf8'))
}

/**
 * Mutate one catalog property and return the violations.
 * @param mutate - receives the cloned catalog.
 * @returns the structural violations.
 */
function violationsAfter(mutate) {
  const catalog = committed()
  mutate(catalog)
  return structuralViolations(catalog)
}

describe('expert catalog', () => {
  it('accepts the committed catalog', () => {
    const catalog = committed()
    assert.equal(catalog.experts.length, 331)
    assert.equal(catalog.taxonomy.divisions.length, 22)
    // 5 upstream builtin teams plus the SDKWork extension teams; the floor keeps
    // a truncated catalog failing while the extension can keep growing.
    assert.ok(catalog.teams.length >= 5, `expected at least 5 teams, got ${catalog.teams.length}`)
    assert.deepEqual(structuralViolations(catalog), [])
  })

  it('rejects a duplicate expert slug', () => {
    assert.ok(violationsAfter(catalog => catalog.experts.push(catalog.experts[0])).some(message => message.startsWith('duplicate expert slug')))
  })

  it('rejects an unknown division reference', () => {
    assert.ok(violationsAfter(catalog => { catalog.experts[0].divisionCode = 'nonexistent' }).some(message => message.includes('unknown division')))
  })

  it('rejects a team member outside the roster', () => {
    assert.ok(violationsAfter(catalog => { catalog.teams[0].members[0].expertSlug = 'ghost-expert' }).some(message => message.includes('unknown expert')))
  })

  it('rejects a team with fewer than two members', () => {
    assert.ok(violationsAfter(catalog => { catalog.teams[0].members = catalog.teams[0].members.slice(0, 1) }).some(message => message.includes('2-8 members')))
  })

  it('rejects a missing locale description', () => {
    assert.ok(violationsAfter(catalog => { delete catalog.experts[0].descriptionEn }).some(message => message.includes('has no descriptionEn')))
  })

  it('rejects a missing persona locale', () => {
    assert.ok(violationsAfter(catalog => { delete catalog.experts[0].personas['en-US'] }).some(message => message.includes('persona locale')))
  })

  it('rejects a duplicate team id', () => {
    assert.ok(violationsAfter(catalog => catalog.teams.push(catalog.teams[0])).some(message => message.startsWith('duplicate team id')))
  })

  it('rejects a team id outside the business-key alphabet', () => {
    assert.ok(
      violationsAfter(catalog => { catalog.teams[0].id = 'team-Bad_Id' })
        .some(message => message.startsWith('team id is invalid')),
    )
  })

  it('rejects a custom coordinator without a prompt', () => {
    assert.ok(
      violationsAfter(catalog => {
        catalog.teams[0].coordinator = { mode: 'custom', templateId: 'general', templateVersion: 1 }
      }).some(message => message.includes('custom coordinator has no prompt')),
    )
  })

  it('rejects a division with no covering team', () => {
    const covered = new Set(
      violationsAfter(catalog => {
        catalog.teams = catalog.teams.filter(team => team.divisionCode !== 'testing')
      }),
    )
    assert.ok([...covered].some(message => message === 'no team covers division testing'))
  })

  it('rejects a changed schema version', () => {
    assert.ok(violationsAfter(catalog => { catalog.schemaVersion = '2.0.0' }).some(message => message.includes('schemaVersion')))
  })
})
