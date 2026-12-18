import { describe, expect, it } from 'vitest'
import { allEpics, getCharacter } from '../content/bundle.js'
import type { StatusId, UnitState } from '../types.js'
import type { MatchAction } from './actions.js'
import { epicMoveCells, epicOptionsFor, type EpicChoices } from './epics.js'
import { applyAction, type MatchContext } from './reducer.js'
import { reachCellsFor } from './selectors.js'
import { makeUnit } from './setup.js'
import { createMatchState, type MatchState } from './state.js'
import { ONLINE_CLIENT_ACTIONS, parseMatchAction } from './validate.js'

/** Dice faces to roll in order; a 1 once they run out. */
const ctx = (...faces: number[]): MatchContext => {
  const q = [...faces]
  return { rng: () => ((q.shift() ?? 1) - 0.5) / 6, now: () => 0 }
}
const apply = (s: MatchState, a: MatchAction, c = ctx()) => applyAction(s, a, c)
function ok(s: MatchState, a: MatchAction, c = ctx()): MatchState {
  const r = apply(s, a, c)
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`)
  return r.state
}
const unit = (s: MatchState, id: string) => s.units.find((u) => u.id === id)!

type Spot = [id: string, character: string, x: number, y: number, patch?: Partial<UnitState>]
/** An open board on A's turn, with A holding `card`. Unit ids start with their seat. */
function board(card: string, spots: Spot[]): MatchState {
  const s = createMatchState({ code: 'EPIC01', now: 0 })
  return {
    ...s,
    status: 'playing',
    buildings: [],
    epics: { ...s.epics, A: { deck: [], hand: [card], discard: [] } },
    units: spots.map(([id, c, x, y, patch]) => ({ ...makeUnit(id, id[0] as 'A' | 'B', c, x, y), ...patch })),
  }
}
const play = (card: string, targetUnitId: string | null = null, choices?: EpicChoices): MatchAction => ({
  type: 'playEpic',
  cardId: card,
  targetUnitId,
  choices,
})

describe('Epic card data', () => {
  it('every card has effects, and No One Escapes Me names a real Wolffe ability', () => {
    expect(allEpics).toHaveLength(14)
    for (const e of allEpics) expect(e.effects.length, e.id).toBeGreaterThan(0)
    const shot = allEpics.flatMap((e) => e.effects).find((e) => e.type === 'finalShot')!
    expect(getCharacter('wolffe')!.abilities.map((a) => a.id)).toContain((shot as { abilityId: string }).abilityId)
  })
})

describe('Epic effects', () => {
  it('Calm Yourself heals Divinity 1 and removes 1 chosen token per ally', () => {
    const s = board('calm-yourself', [
      ['A1', 'divinity', 5, 5, { hp: 2, statuses: { slow: 1 } }],
      ['A2', 'eagle', 15, 15, { statuses: { bleed: 2, slow: 1 } }],
      ['B1', 'wolffe', 9, 9, { statuses: { slow: 1 } }],
    ])
    expect(epicOptionsFor(s, 'calm-yourself', null)?.tokens?.map((t) => t.unitId)).toEqual(['A1', 'A2'])
    const twice = [{ unitId: 'A2', status: 'bleed' as StatusId }, { unitId: 'A2', status: 'slow' as StatusId }]
    expect(apply(s, play('calm-yourself', null, { removeTokens: twice })).ok).toBe(false)
    expect(apply(s, play('calm-yourself', null, { removeTokens: [{ unitId: 'B1', status: 'slow' }] })).ok).toBe(false)
    const r = ok(s, play('calm-yourself', null, { removeTokens: [twice[0], { unitId: 'A1', status: 'slow' }] }))
    expect(unit(r, 'A1')).toMatchObject({ hp: 3, statuses: {} })
    expect(unit(r, 'A2').statuses).toEqual({ bleed: 1, slow: 1 })
    // "You may": no choice is fine.
    expect(unit(ok(s, play('calm-yourself')), 'A2').statuses).toEqual({ bleed: 2, slow: 1 })
  })

  it('Cosmic Boost gives unactivated allies +1 Energy for this round only', () => {
    const s = board('cosmic-boost', [
      ['A1', 'eagle', 5, 5, { activated: true, energy: 0 }],
      ['A2', 'divinity', 15, 15],
      ['A3', 'mountain-jack', 15, 1, { activated: true, energy: 0 }],
      ['A4', 'glaciera', 1, 15, { statuses: { stunned: 1 }, energy: 0 }],
      ['B1', 'wolffe', 9, 9, { activated: true }],
    ])
    let r = ok(s, play('cosmic-boost', 'A1'))
    expect(unit(r, 'A1').energy).toBe(unit(r, 'A1').maxEnergy + 1) // unactivated by the card first
    expect(unit(r, 'A2').energy).toBe(unit(r, 'A2').maxEnergy + 1)
    expect(unit(r, 'A3').energy).toBe(0)
    expect(unit(r, 'A4').energy).toBe(0)
    for (const id of ['A1', 'A2', 'A4']) r = ok(r, { type: 'endActivation', unitId: id })
    expect(r.round).toBe(2)
    expect(unit(r, 'A2').energy).toBe(unit(r, 'A2').maxEnergy)
    expect(unit(r, 'A2').energyBonus).toBeUndefined()
  })

  it('an Epic refresh keeps a round-long max Energy bonus', () => {
    const s = board('im-on-fire', [['A1', 'blaze', 5, 5, { energy: 0, energyBonus: 1 }], ['B1', 'wolffe', 9, 9]])
    const u = unit(ok(s, play('im-on-fire')), 'A1')
    expect(u.energy).toBe(u.maxEnergy + 1)
    expect(u.statuses.heat).toBe(6)
  })

  it('Fight For Me raises an ally Downed this round to 2 HP', () => {
    const down = { hp: 0, downed: true, eliminationScored: true }
    const s = board('fight-for-me', [
      ['A1', 'dr-ivanto', 5, 5],
      ['A2', 'reaper', 15, 15, { ...down, downedRound: 1 }],
      ['A3', 'siphon', 1, 1, { ...down, downedRound: 0 }],
      ['B1', 'eagle', 9, 9],
    ])
    expect(apply(s, play('fight-for-me')).ok).toBe(false) // there is one to select
    expect(apply(s, play('fight-for-me', null, { unitId: 'A3' })).ok).toBe(false)
    expect(unit(ok(s, play('fight-for-me', null, { unitId: 'A2' })), 'A2')).toMatchObject({ hp: 2, downed: false })
    const stood = { ...s, units: [...s.units, makeUnit('B2', 'B', 'divinity', 15, 15)] }
    expect(apply(stood, play('fight-for-me', null, { unitId: 'A2' })).ok).toBe(false)
    // Nobody can be raised: the card still refreshes Dr Ivanto.
    expect(apply(stood, play('fight-for-me')).ok).toBe(true)
  })

  it('a unit Downed by an attack can be raised by Fight For Me', () => {
    let s = board('fight-for-me', [['A1', 'dr-ivanto', 5, 5], ['A2', 'reaper', 15, 15], ['B1', 'eagle', 9, 9]])
    s = ok(s, { type: 'adjustStat', unitId: 'A2', stat: 'hp', delta: -50 })
    expect(unit(s, 'A2').downedRound).toBe(1)
    expect(unit(ok(s, play('fight-for-me', null, { unitId: 'A2' })), 'A2').hp).toBe(2)
  })

  it('Fight On Friends heals other allies within Range 5', () => {
    const s = board('fight-on-friends', [
      ['A1', 'eagle', 5, 5, { hp: 2 }],
      ['A2', 'divinity', 11, 5, { hp: 2 }], // range 5
      ['A3', 'mountain-jack', 12, 5, { hp: 2 }], // range 6
      ['B1', 'wolffe', 6, 5, { hp: 1 }],
    ])
    const r = ok(s, play('fight-on-friends'))
    expect(r.units.map((u) => u.hp)).toEqual([2, 3, 2, 1])
  })

  it('Forward lets every ally move 2 once before anything else happens', () => {
    const s = board('forward', [
      ['A1', 'divinity', 5, 5, { activated: true }],
      ['A2', 'mountain-jack', 15, 15, { activated: true, statuses: { slow: 1 } }],
      ['B1', 'wolffe', 7, 5],
    ])
    let r = ok(s, play('forward', 'A1'))
    expect(r.epicMoves?.unitIds).toEqual(['A1', 'A2'])
    expect(reachCellsFor(r, 'A1')).toEqual([])
    expect(apply(r, { type: 'moveUnit', unitId: 'A1', x: 5, y: 6 }).ok).toBe(false)
    expect(apply(r, { type: 'endActivation', unitId: 'A1' }).ok).toBe(false)
    expect(apply(r, { type: 'epicMove', unitId: 'A1', x: 5, y: 8 }).ok).toBe(false)
    expect(apply(r, { type: 'epicMove', unitId: 'A1', x: 7, y: 5 }).ok).toBe(false)
    const energy = unit(r, 'A1').energy
    r = ok(r, { type: 'epicMove', unitId: 'A1', x: 5, y: 7 })
    expect(unit(r, 'A1')).toMatchObject({ pos: { x: 5, y: 7 }, activated: false, energy })
    expect(apply(r, { type: 'epicMove', unitId: 'A1', x: 5, y: 8 }).ok).toBe(false)
    // Already activated and Slowed units move too: this is not Free Movement.
    const done = ok(r, { type: 'epicMove', unitId: 'A2', x: 15, y: 13 })
    expect(done.epicMoves).toBeNull()
    expect(unit(done, 'A2').activated).toBe(true)
    const skipped = ok(r, { type: 'finishEpicMoves' })
    expect(skipped.epicMoves).toBeNull()
    expect(reachCellsFor(skipped, 'A1').length).toBeGreaterThan(0)
  })

  it('Go Forth My Minions heals and moves Corrupted units', () => {
    const s = board('go-forth-my-minions', [
      ['A1', 'siphon', 5, 5],
      ['A2', 'corrupted', 15, 15, { hp: 1 }],
      ['B1', 'eagle', 9, 9],
    ])
    expect(epicOptionsFor(s, 'go-forth-my-minions', null)?.square).toBeUndefined()
    const r = ok(s, play('go-forth-my-minions'))
    expect(unit(r, 'A2').hp).toBe(unit(r, 'A2').maxHp)
    expect(r.epicMoves?.unitIds).toEqual(['A2'])
    expect(epicMoveCells(r, 'A1')).toEqual([])
    expect(epicMoveCells(r, 'A2').some((c) => c.x === 15 && c.y === 13)).toBe(true)
  })

  it('Go Forth My Minions may place a Corrupted unit if there are none', () => {
    const s = board('go-forth-my-minions', [['A1', 'siphon', 5, 5], ['B1', 'eagle', 6, 5]])
    expect(apply(s, play('go-forth-my-minions', null, { square: { x: 9, y: 5 } })).ok).toBe(false)
    expect(apply(s, play('go-forth-my-minions', null, { square: { x: 6, y: 5 } })).ok).toBe(false)
    const r = ok(s, play('go-forth-my-minions', null, { square: { x: 8, y: 5 } }))
    expect(r.units[2]).toMatchObject({ characterId: 'corrupted', seat: 'A', pos: { x: 8, y: 5 } })
    expect(r.epicMoves ?? null).toBeNull()
    expect(ok(s, play('go-forth-my-minions')).units).toHaveLength(2)
  })

  it('Immovable shields Mountain Jack and Stuns an enemy in Range 3', () => {
    const s = board('immovable', [
      ['A1', 'mountain-jack', 5, 5],
      ['B1', 'wolffe', 9, 5],
      ['B2', 'blaze', 10, 5],
    ])
    expect(apply(s, play('immovable')).ok).toBe(false)
    expect(apply(s, play('immovable', null, { unitId: 'B2' })).ok).toBe(false)
    const r = ok(s, play('immovable', null, { unitId: 'B1' }))
    expect(unit(r, 'A1').statuses.shield).toBe(1)
    expect(unit(r, 'B1')).toMatchObject({ energy: 0, statuses: { stunned: 1 } })
  })

  it('a refused card stays in hand and changes nothing', () => {
    const s = board('immovable', [['A1', 'mountain-jack', 5, 5, { activated: true }], ['B1', 'wolffe', 9, 5]])
    const r = apply(s, play('immovable'))
    expect(r.ok).toBe(false)
    expect(r.state.units).toEqual(s.units)
    expect(r.state.epics.A.hand).toEqual(['immovable'])
  })

  it('One With Shadows gives Stealth and +3 Free Movement for one activation', () => {
    const s = board('one-with-shadows', [
      ['A1', 'starlight-defender', 1, 1],
      ['A2', 'eagle', 15, 15],
      ['B1', 'wolffe', 15, 1],
    ])
    const before = unit(s, 'A1').freeMoveRemaining
    let r = ok(s, play('one-with-shadows'))
    expect(unit(r, 'A1').statuses.stealth).toBe(1)
    const free = unit(r, 'A1').freeMoveRemaining
    expect(free).toBeGreaterThanOrEqual(before + 3)
    r = ok(r, { type: 'moveUnit', unitId: 'A1', x: 1, y: 1 + free })
    expect(unit(r, 'A1').energy).toBe(unit(r, 'A1').maxEnergy)
    r = ok(r, { type: 'endActivation', unitId: 'A1' })
    expect(unit(r, 'A1').moveBonus).toBeUndefined()
  })

  it('Restore shares up to 3 HP and cannot overheal', () => {
    const s = board('restore', [
      ['A1', 'eagle', 5, 5, { hp: 1 }],
      ['A2', 'divinity', 15, 15],
      ['B1', 'wolffe', 9, 9],
    ])
    const max = unit(s, 'A2').maxHp
    s.units[1].hp = max - 1
    const heals = (a: number, b: number) => ({ heals: [{ unitId: 'A1', hp: a }, { unitId: 'A2', hp: b }] })
    expect(apply(s, play('restore', 'A1', heals(1, 2))).ok).toBe(false)
    expect(apply(s, play('restore', 'A1', heals(3, 1))).ok).toBe(false)
    const r = ok(s, play('restore', 'A1', heals(2, 1)))
    expect([unit(r, 'A1').hp, unit(r, 'A2').hp]).toEqual([3, max])
  })

  it('Sabotage removes all Energy from an enemy, even one with Stealth', () => {
    const s = board('sabotage', [
      ['A1', 'reaper', 5, 5],
      ['B1', 'eagle', 18, 18, { statuses: { stealth: 1 } }],
    ])
    expect(apply(s, play('sabotage', 'A1', { unitId: 'A1' })).ok).toBe(false)
    expect(unit(ok(s, play('sabotage', 'A1', { unitId: 'B1' })), 'B1').energy).toBe(0)
  })

  it('Suffer! Bleeds enemies in Range 2, then hurts every Bleeding enemy', () => {
    const s = board('suffer', [
      ['A1', 'reaper', 5, 5, { statuses: { bleed: 1 } }],
      ['B1', 'divinity', 8, 5], // range 2
      ['B2', 'eagle', 9, 5], // range 3, not Bleeding
      ['B3', 'glaciera', 18, 18, { hp: 1, statuses: { bleed: 1 } }],
      ['B4', 'mountain-jack', 5, 7], // immune to Bleed
    ])
    const res = apply(s, play('suffer'))
    const r = res.state
    expect(unit(r, 'B1')).toMatchObject({ hp: unit(s, 'B1').hp - 1, statuses: { bleed: 1 } })
    expect(unit(r, 'B2').hp).toBe(unit(s, 'B2').hp)
    expect(unit(r, 'B4').hp).toBe(unit(s, 'B4').hp)
    expect(unit(r, 'A1').hp).toBe(unit(s, 'A1').hp)
    expect(unit(r, 'B3').downed).toBe(true)
    expect(r.scores.A).toBeGreaterThan(0)
    expect(res.events).toContainEqual({ type: 'unitDamaged', unitId: 'B3', sourceUnitId: 'A1', damage: 1, hp: 0, cause: 'epic' })
  })

  it('Suffer! can win the game', () => {
    const s = board('suffer', [['A1', 'reaper', 5, 5], ['B1', 'divinity', 6, 5, { hp: 1 }]])
    expect(ok(s, play('suffer'))).toMatchObject({ status: 'finished', winner: 'A' })
  })

  it('White Out Slows enemies in Range 4 and may place an Ice Wall in Range 3', () => {
    const s = board('white-out', [
      ['A1', 'glaciera', 5, 5],
      ['B1', 'wolffe', 10, 5], // range 4
      ['B2', 'blaze', 11, 5],
    ])
    expect(apply(s, play('white-out', null, { square: { x: 10, y: 6 } })).ok).toBe(false)
    const r = ok(s, play('white-out', null, { square: { x: 9, y: 5 } }))
    expect(unit(r, 'B1').statuses.slow).toBe(1)
    expect(unit(r, 'B2').statuses.slow).toBeUndefined()
    expect(r.terrain).toMatchObject([{ x: 9, y: 5, kind: 'ice-wall', breakable: 4 }])
    expect(ok(s, play('white-out')).terrain ?? []).toEqual([])
  })
})

describe('No One Escapes Me', () => {
  const start = () =>
    board('no-one-escapes-me', [
      ['A1', 'wolffe', 5, 5],
      ['A2', 'blaze', 18, 1],
      ['B1', 'eagle', 10, 5],
      ['B2', 'divinity', 5, 10],
    ])
  const shoot = (targetUnitId: string, finalShot = false): MatchAction => ({
    type: 'useAbility',
    unitId: 'A1',
    abilityId: 'sniper-shot',
    targetUnitId,
    finalShot,
  })

  it('gives a free Sniper Shot at a unit already targeted, which ends the activation', () => {
    let s = ok(start(), play('no-one-escapes-me'))
    expect(apply(s, shoot('B1', true)).ok).toBe(false) // nothing targeted yet
    s = ok(s, shoot('B1'))
    s = ok(s, { type: 'resolveRoll' })
    expect(apply(s, shoot('B2', true)).ok).toBe(false)
    const energy = unit(s, 'A1').energy
    s = ok(s, shoot('B1', true), ctx(6))
    expect(unit(s, 'A1').energy).toBe(energy)
    expect(s.lastRoll?.pending).toBe(true)
    const hp = unit(s, 'B1').hp
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, 'B1').hp).toBeLessThan(hp)
    expect(unit(s, 'A1').activated).toBe(true)
    expect(unit(s, 'A1').finalShot).toBeUndefined()
    expect(s).toMatchObject({ activation: null, activeSeat: 'B' })
  })

  it('works with no Energy left', () => {
    let s = ok(start(), play('no-one-escapes-me'))
    s = ok(s, shoot('B1'))
    s = ok(s, { type: 'resolveRoll' })
    s = { ...s, units: s.units.map((u) => (u.id === 'A1' ? { ...u, energy: 0 } : u)) }
    s = ok(s, shoot('B1', true))
    expect(s.activeSeat).toBe('B')
  })

  it('is not available without the card, and is lost when the activation ends', () => {
    let s = ok(start(), shoot('B1'))
    s = ok(s, { type: 'resolveRoll' })
    expect(apply(s, shoot('B1', true)).ok).toBe(false)
    let t = ok(start(), play('no-one-escapes-me'))
    t = ok(t, { type: 'endActivation', unitId: 'A1' })
    expect(unit(t, 'A1').finalShot).toBeUndefined()
  })
})

describe('Epic actions online', () => {
  it('parses choices and accepts the new actions from clients', () => {
    const a = play('restore', 'A1', { heals: [{ unitId: 'A1', hp: 2 }], unitId: null, square: null, removeTokens: null })
    expect(parseMatchAction(a)).toEqual({ ok: true, action: a })
    expect(parseMatchAction(play('restore', 'A1', { heals: [{ unitId: 'A1', hp: 1.5 }] })).ok).toBe(false)
    expect(parseMatchAction({ type: 'epicMove', unitId: 'A1', x: 1, y: 2 }).ok).toBe(true)
    expect(ONLINE_CLIENT_ACTIONS).toEqual(expect.arrayContaining(['epicMove', 'finishEpicMoves']))
  })

  it('only the active player may take Epic movement', () => {
    const s = ok(board('forward', [['A1', 'eagle', 5, 5], ['B1', 'wolffe', 9, 9]]), play('forward', 'A1'))
    const a: MatchAction = { type: 'epicMove', unitId: 'A1', x: 5, y: 6 }
    expect(applyAction(s, a, { ...ctx(), actor: 'B' }).ok).toBe(false)
    expect(applyAction(s, a, { ...ctx(), actor: 'A' }).ok).toBe(true)
  })
})
