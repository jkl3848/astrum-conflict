import { describe, expect, it } from 'vitest'
import { onlineListError, parseMatchAction } from './validate.js'
import { sampleLists } from './setup.js'

describe('parseMatchAction', () => {
  it('accepts well-formed actions and strips unknown keys', () => {
    const r = parseMatchAction({ type: 'moveUnit', unitId: 'A-eagle-0', x: 3, y: 4, evil: true })
    expect(r).toEqual({ ok: true, action: { type: 'moveUnit', unitId: 'A-eagle-0', x: 3, y: 4 } })
    expect(parseMatchAction({ type: 'assignTeam', seat: 'A', list: sampleLists().A }).ok).toBe(true)
    expect(parseMatchAction({ type: 'useAbility', unitId: 'u', abilityId: 'a', targetUnitId: null }).ok).toBe(true)
    expect(parseMatchAction({ type: 'endActivation' }).ok).toBe(true)
    // Callables send undefined optional fields as null.
    const list = parseMatchAction({ type: 'assignTeam', seat: 'A', list: { ...sampleLists().A, contentVersion: null } })
    expect(list).toMatchObject({ ok: true, action: { list: { contentVersion: undefined } } })
    expect(parseMatchAction({ type: 'rollAttack', unitId: 'u', dice: 2, modifier: null })).toEqual({ ok: true, action: { type: 'rollAttack', unitId: 'u', dice: 2, modifier: undefined } })
  })

  it('rejects malformed payloads', () => {
    const bad: unknown[] = [
      null,
      'moveUnit',
      [],
      {},
      { type: 'nope' },
      { type: 'moveUnit', unitId: 'u', x: 1.5, y: 2 },
      { type: 'moveUnit', unitId: 'u', x: '1', y: 2 },
      { type: 'moveUnit', unitId: '', x: 1, y: 2 },
      { type: 'moveUnit', unitId: 'x'.repeat(65), x: 1, y: 2 },
      { type: 'setFaction', seat: 'C', faction: 'heroes' },
      { type: 'setFaction', seat: 'A', faction: 'robots' },
      { type: 'rerollDice', indices: [] },
      { type: 'rerollDice', indices: [-1] },
      { type: 'rollAttack', unitId: 'u', dice: 1000 },
      { type: 'adjustStat', unitId: 'u', stat: 'points', delta: 1 },
      { type: 'toggleStatus', unitId: 'u', status: 'invincible' },
      { type: 'assignTeam', seat: 'A', list: { name: 'x', faction: 'heroes', units: [], epicIds: [] } },
      { type: 'assignTeam', seat: 'A', list: { ...sampleLists().A, epicIds: ['a', 'b', 'c', 'd', 'e', 'f'] } },
    ]
    for (const input of bad) {
      const r = parseMatchAction(input)
      expect(r.ok, JSON.stringify(input)).toBe(false)
    }
    expect(parseMatchAction({ type: 'moveUnit', unitId: 'u', x: 'a', y: 1 })).toMatchObject({
      ok: false,
      error: expect.stringContaining('at x'),
    })
  })
})

describe('onlineListError', () => {
  it('accepts a legal list with an empty epic deck', () => {
    expect(onlineListError(sampleLists().A)).toBeNull()
  })

  it('rejects unknown characters and wrong factions', () => {
    const l = sampleLists().A
    expect(onlineListError({ ...l, units: [{ characterId: 'nobody', upgradeIds: [] }] })).toMatch(/Unknown character/)
    expect(onlineListError({ ...l, faction: 'villains' })).toMatch(/not a villains unit/)
  })

  it('rejects partial epic decks', () => {
    expect(onlineListError({ ...sampleLists().A, epicIds: ['x'] })).toMatch(/Epic deck/)
  })
})
