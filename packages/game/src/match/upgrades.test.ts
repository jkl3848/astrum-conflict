import { describe, expect, it } from 'vitest'
import { allUpgrades, gameConstants, getCharacter, getUpgrade } from '../content/bundle.js'
import { upgradeAllowed } from '../engine/listValidation.js'
import { deriveUnitStats } from '../engine/stats.js'
import type { StatusId, UnitState } from '../types.js'
import type { MatchAction } from './actions.js'
import { DEFAULT_BUILDINGS } from './board.js'
import { applyAction, type MatchContext } from './reducer.js'
import { unitTraits } from './rules.js'
import { currentReaction, dieControls, effectiveDefense, findUnit, reachableFor, reactionMoveCells } from './selectors.js'
import { sampleLists } from './setup.js'
import { createMatchState, type MatchState } from './state.js'
import { parseMatchAction } from './validate.js'

const EAGLE = 'A-eagle-0'
const JACK = 'A-mountain-jack-1'
const DIVINITY = 'A-divinity-2'
const WOLFFE = 'B-wolffe-0'
const BLAZE = 'B-blaze-1'
const SIPHON = 'B-siphon-2'

/** Dice come up as these faces, in order (then repeat the last). */
function dice(...faces: number[]): MatchContext {
  let i = 0
  return { rng: () => (faces[Math.min(i++, faces.length - 1)] - 0.5) / 6, now: () => 0, actor: null }
}

function run(s: MatchState, action: MatchAction, ctx: MatchContext = dice(1)) {
  return applyAction(s, action, ctx)
}
function ok(s: MatchState, action: MatchAction, ctx?: MatchContext): MatchState {
  const res = run(s, action, ctx)
  if (!res.ok) throw new Error(`${action.type} rejected: ${res.error}`)
  return res.state
}
const unit = (s: MatchState, id: string) => findUnit(s, id)!
function patch(s: MatchState, id: string, p: Partial<UnitState>): MatchState {
  return { ...s, units: s.units.map((u) => (u.id === id ? { ...u, ...p } : u)) }
}
const at = (x: number, y: number) => ({ x, y, elev: 0 })

/** Ready to deploy, with everything else placed. */
function deploying(): MatchState {
  const lists = sampleLists()
  let s = createMatchState({ code: 'TEST01', hostName: 'Alice', now: 0 })
  s = ok(s, { type: 'rollOpening', seat: 'A' }, dice(6))
  s = ok(s, { type: 'rollOpening', seat: 'B' }, dice(1))
  s = ok(s, { type: 'assignTeam', seat: 'A', list: lists.A })
  s = ok(s, { type: 'assignTeam', seat: 'B', list: lists.B })
  s = ok(s, { type: 'startMatch' })
  for (const b of DEFAULT_BUILDINGS) s = ok(s, { type: 'placeBuilding', x: b.x, y: b.y, entrance: b.entrance })
  s = ok(s, { type: 'finishTerrain' })
  s = ok(s, { type: 'finishTerrain' })
  for (const [x, y] of [[8, 8], [13, 8], [8, 13]]) s = ok(s, { type: 'placeObjective', x, y })
  return ok(s, { type: 'finishDeploy', seat: 'A' })
}

/** Round 1, A to act, on open ground: Eagle faces Wolffe at range 0; everyone else is far away. */
function playing(seat: 'A' | 'B' = 'A'): MatchState {
  let s = ok(deploying(), { type: 'finishDeploy', seat: 'B' })
  const spots: [string, number, number][] = [
    [EAGLE, 0, 1],
    [WOLFFE, 0, 2],
    [JACK, 20, 0],
    [DIVINITY, 22, 0],
    [BLAZE, 0, 20],
    [SIPHON, 0, 22],
  ]
  for (const [id, x, y] of spots) s = patch(s, id, { pos: at(x, y) })
  return { ...s, activeSeat: seat }
}
const equip = (s: MatchState, id: string, ...upgradeIds: string[]) => patch(s, id, { upgradeIds })
const hit = (unitId: string, targetUnitId: string): MatchAction => ({ type: 'useAbility', unitId, abilityId: 'basic-attack', targetUnitId })
const react = (s: MatchState, use: boolean, extra: Partial<Extract<MatchAction, { type: 'react' }>> = {}): MatchAction => {
  const r = currentReaction(s)!
  return { type: 'react', unitId: r.unitId, kind: r.kind, use, ...extra }
}
const apply: MatchAction = { type: 'resolveRoll' }
const status = (s: MatchState, id: string, st: StatusId) => unit(s, id).statuses[st] ?? 0
const end = (unitId: string): MatchAction => ({ type: 'endActivation', unitId })

/** Last activation of the round, so ending it runs the Recovery Phase. */
function lastToAct(s: MatchState, id: string): MatchState {
  return { ...s, units: s.units.map((u) => ({ ...u, activated: u.id !== id })), activeSeat: unit(s, id).seat }
}

describe('every upgrade has an effect', () => {
  it('none is text only, apart from Cardio Training (its movement is read from the text)', () => {
    const textOnly = allUpgrades.filter((u) => u.effects.every((e) => e.type === 'text')).map((u) => u.id)
    expect(textOnly).toEqual(['cardio-training'])
  })
})

describe('standing Defense bonuses', () => {
  it('At All Costs: +1 within Range 2 of an objective token', () => {
    const s = equip(playing(), JACK, 'at-all-costs')
    const base = unit(s, JACK).defense
    const near = (x: number) => effectiveDefense(patch({ ...s, objectives: [{ id: 'o', buildingId: null, x: 10, y: 0 }] }, JACK, { pos: at(x, 0) }), unit(patch(s, JACK, { pos: at(x, 0) }), JACK))
    expect(near(13)).toBe(base + 1)
    expect(near(14)).toBe(base)
  })

  it('Last Stand: +1 for each Downed ally', () => {
    let s = equip(playing(), EAGLE, 'last-stand')
    const base = unit(s, EAGLE).defense
    expect(effectiveDefense(s, unit(s, EAGLE))).toBe(base)
    s = patch(patch(s, JACK, { downed: true, hp: 0 }), DIVINITY, { downed: true, hp: 0 })
    expect(effectiveDefense(s, unit(s, EAGLE))).toBe(base + 2)
  })

  it('Nice Try: +1 while it has Bleed, however many', () => {
    const s = patch(playing(), SIPHON, { characterId: 'reaper', upgradeIds: ['nice-try'], statuses: { bleed: 3 } })
    expect(effectiveDefense(s, unit(s, SIPHON))).toBe(unit(s, SIPHON).defense + 1)
  })

  it('Unstable Form: +1 against ranged attacks only', () => {
    const s = equip(playing(), WOLFFE, 'unstable-form')
    const base = unit(s, WOLFFE).defense
    const melee = ok(s, hit(EAGLE, WOLFFE), dice(1))
    expect(melee.lastRoll?.targets?.[0].defense).toBe(base)
    const ranged = ok(patch(s, EAGLE, { characterId: 'divinity' }), hit(EAGLE, WOLFFE), dice(1))
    expect(ranged.lastRoll?.targets?.[0].defense).toBe(base + 1)
  })
})

describe('Shield tokens', () => {
  it('Caution: gains a Shield when an ally is Downed', () => {
    let s = patch(equip(playing(), BLAZE, 'caution'), WOLFFE, { hp: 1 })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6)), apply)
    expect(unit(s, WOLFFE).downed).toBe(true)
    expect(status(s, BLAZE, 'shield')).toBe(1)
    expect(status(s, SIPHON, 'shield')).toBe(0)
  })

  it('Focused Energy: once, on reaching 2 HP or less', () => {
    let s = patch(equip(playing(), WOLFFE, 'focused-energy'), WOLFFE, { hp: 4 })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)), apply)
    expect([unit(s, WOLFFE).hp, status(s, WOLFFE, 'shield')]).toEqual([3, 0])
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)), apply)
    expect([unit(s, WOLFFE).hp, status(s, WOLFFE, 'shield')]).toEqual([2, 1])
    s = patch(patch(s, WOLFFE, { statuses: {} }), EAGLE, { energy: 6 })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)), apply)
    expect([unit(s, WOLFFE).hp, status(s, WOLFFE, 'shield')]).toEqual([1, 0])
  })
})

describe('Frozen Aura', () => {
  it('slows enemies in Range 3 at the start of each round, including the first', () => {
    let d = deploying()
    d = patch(patch(d, EAGLE, { upgradeIds: ['frozen-aura'], pos: at(0, 0) }), WOLFFE, { pos: at(0, 4) })
    const s = ok(d, { type: 'finishDeploy', seat: 'B' })
    expect(status(s, WOLFFE, 'slow')).toBe(1)
    expect(status(s, JACK, 'slow')).toBe(0)

    let r = patch(equip(playing(), EAGLE, 'frozen-aura'), WOLFFE, { statuses: { slow: 1 } })
    r = patch(r, BLAZE, { pos: at(0, 3) })
    r = ok(lastToAct(r, SIPHON), end(SIPHON))
    expect(r.round).toBe(2)
    expect(status(r, WOLFFE, 'slow')).toBe(1)
    // Blaze is immune to Slow; Siphon is out of range.
    expect([status(r, BLAZE, 'slow'), status(r, SIPHON, 'slow')]).toEqual([0, 0])
  })
})

describe('Fire Boost', () => {
  const ready = () => patch({ ...playing('B') }, BLAZE, { upgradeIds: ['fire-boost'], pos: at(12, 0), energy: 1, statuses: { heat: 3 } })

  it('adds Heat to the movement budget and spends Energy first by default', () => {
    const s = ready()
    expect(reachableFor(s, BLAZE).get('6,0')).toBe(6)
    expect(reachableFor(s, BLAZE).has('5,0')).toBe(false)
    const far = ok(s, { type: 'moveUnit', unitId: BLAZE, x: 7, y: 0 })
    expect([unit(far, BLAZE).energy, status(far, BLAZE, 'heat')]).toEqual([0, 1])
    // Stepping back to the start refunds both.
    const back = ok(far, { type: 'moveUnit', unitId: BLAZE, x: 12, y: 0 })
    expect([unit(back, BLAZE).energy, status(back, BLAZE, 'heat')]).toEqual([1, 3])
  })

  it('spends Heat first when asked, and Heat spent before acting is gone', () => {
    let s = ok(ready(), { type: 'moveUnit', unitId: BLAZE, x: 9, y: 0, useTokens: true })
    expect([unit(s, BLAZE).energy, status(s, BLAZE, 'heat')]).toEqual([1, 2])
    s = ok(s, { type: 'rollAttack', unitId: BLAZE, dice: 1 })
    expect(Math.max(...reachableFor(s, BLAZE).values())).toBe(3)
  })

  it('other units cannot move with Heat', () => {
    const s = patch(ready(), BLAZE, { upgradeIds: [] })
    expect(Math.max(...reachableFor(s, BLAZE).values())).toBe(3)
  })
})

describe('attack effects', () => {
  it('Serrated Knife: melee hits add 1 Bleed; misses and ranged attacks do not', () => {
    const s = equip(playing(), EAGLE, 'serrated-knife')
    expect(status(ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 6)), apply), WOLFFE, 'bleed')).toBe(1)
    expect(status(ok(ok(s, hit(EAGLE, WOLFFE), dice(1)), apply), WOLFFE, 'bleed')).toBe(0)
    const ranged = patch(s, EAGLE, { characterId: 'divinity' })
    expect(status(ok(ok(ranged, hit(EAGLE, WOLFFE), dice(6)), apply), WOLFFE, 'bleed')).toBe(0)
  })

  it('Stunning Strike: a melee crit stuns and drains Energy', () => {
    const s = equip(playing(), EAGLE, 'stunning-strike')
    const crit = ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)), apply)
    expect([status(crit, WOLFFE, 'stunned'), unit(crit, WOLFFE).energy]).toEqual([1, 0])
    expect(status(ok(ok(s, hit(EAGLE, WOLFFE), dice(5)), apply), WOLFFE, 'stunned')).toBe(0)
  })

  it('a Counter that stuns the acting unit also ends its paid movement', () => {
    let s = patch(equip(playing(), WOLFFE, 'stunning-strike'), WOLFFE, { characterId: 'reaper' })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(1)), apply, dice(6))
    expect(status(s, EAGLE, 'stunned')).toBe(1)
    expect(Math.max(...reachableFor(s, EAGLE).values())).toBeLessThanOrEqual(3)
  })

  it('Spiked Hammer: +1 damage on a crit, before Armor', () => {
    const s = equip(playing(), EAGLE, 'spiked-hammer')
    expect(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)).lastRoll?.damage).toBe(2)
    expect(ok(s, hit(EAGLE, WOLFFE), dice(6, 6)).lastRoll?.damage).toBe(3)
    expect(ok(s, hit(EAGLE, WOLFFE), dice(5, 5)).lastRoll?.damage).toBe(2)
    const armored = patch(s, WOLFFE, { characterId: 'mountain-jack' })
    expect(ok(armored, hit(EAGLE, WOLFFE), dice(6, 1)).lastRoll?.damage).toBe(1)
  })
})

describe('changing dice', () => {
  it('Damage Boost: +1 to 1 die for 1 Energy, once per roll, and not a crit', () => {
    let s = ok(equip(playing(), EAGLE, 'damage-boost'), hit(EAGLE, WOLFFE), dice(3, 1))
    expect(s.lastRoll?.damage).toBe(0)
    const energy = unit(s, EAGLE).energy
    s = ok(s, { type: 'changeDie', mode: 'boost', index: 0 })
    expect(s.lastRoll).toMatchObject({ faces: [3, 1], modified: [4, 1], damage: 1, crits: [] })
    expect(unit(s, EAGLE).energy).toBe(energy - 1)
    expect(run(s, { type: 'changeDie', mode: 'boost', index: 1 }).ok).toBe(false)
  })

  it('Scope: 1 free reroll per round, offered even with no Energy left', () => {
    let s = patch(equip(playing(), EAGLE, 'scope'), EAGLE, { energy: 2 })
    s = ok(s, hit(EAGLE, WOLFFE), dice(1, 1))
    expect(s.lastRoll?.pending).toBe(true)
    s = ok(s, { type: 'changeDie', mode: 'reroll', index: 1 }, dice(6))
    // Nothing left to decide, so the roll applies itself.
    expect(s.lastRoll).toMatchObject({ faces: [1, 6], pending: false })
    expect(unit(s, EAGLE).exhausted).toContain('scope')
    s = ok(patch(s, EAGLE, { energy: 4 }), hit(EAGLE, WOLFFE), dice(1))
    expect(dieControls(s)).toEqual([])
  })

  it('Syun-Te: turns a die to 6, which is a crit', () => {
    let s = ok(equip(playing(), EAGLE, 'syun-te'), hit(EAGLE, WOLFFE), dice(1))
    s = ok(s, { type: 'changeDie', mode: 'six', index: 0 })
    expect(s.lastRoll).toMatchObject({ faces: [6, 1], crits: [0], damage: 1 })
  })

  it('units without the upgrade cannot change dice', () => {
    const s = ok(playing(), hit(EAGLE, WOLFFE), dice(1))
    expect(run(s, { type: 'changeDie', mode: 'six', index: 0 }).ok).toBe(false)
  })
})

describe('Quick Step', () => {
  const attacked = () => ok(ok(equip(playing(), WOLFFE, 'quick-step'), hit(EAGLE, WOLFFE), dice(6, 6)), apply)

  it('the defender picks a die to reroll after the attacker is done', () => {
    let s = attacked()
    expect(currentReaction(s)).toMatchObject({ kind: 'reroll', unitId: WOLFFE })
    expect(unit(s, WOLFFE).hp).toBe(4)
    expect(run(s, { type: 'rerollDice', indices: [0] }).ok).toBe(false)
    s = ok(s, react(s, true, { index: 0 }), dice(1))
    expect(s.lastRoll).toMatchObject({ faces: [1, 6], pending: false })
    expect(unit(s, WOLFFE).hp).toBe(3)
    // Exhausted: the next attack goes straight through.
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)), apply)
    expect(currentReaction(s)).toBeNull()
  })

  it('can be declined, and is not offered on a miss', () => {
    let s = attacked()
    s = ok(s, react(s, false))
    expect(unit(s, WOLFFE).hp).toBe(2)
    expect(unit(s, WOLFFE).exhausted).toEqual([])
    const miss = ok(ok(equip(playing(), WOLFFE, 'quick-step'), hit(EAGLE, WOLFFE), dice(1)), apply)
    expect(currentReaction(miss)).toBeNull()
  })

  it('needs a die', () => {
    const s = attacked()
    expect(run(s, react(s, true)).ok).toBe(false)
    expect(run(s, react(s, true, { index: 5 })).ok).toBe(false)
  })
})

describe('Guardian', () => {
  const near = (dist: number) => {
    const s = patch(equip(playing(), BLAZE, 'guardian'), BLAZE, { pos: at(1 + dist, 2) })
    return ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 6)), apply)
  }

  it('takes 1 damage so an ally in Range 2 takes 1 less', () => {
    let s = near(2)
    const hp = unit(s, BLAZE).hp
    expect(currentReaction(s)).toMatchObject({ kind: 'guard', unitId: BLAZE, targetId: WOLFFE })
    s = ok(s, react(s, true))
    expect([unit(s, WOLFFE).hp, unit(s, BLAZE).hp]).toEqual([3, hp - 1])
  })

  it('is not offered out of range or when nothing is dealt', () => {
    expect(currentReaction(near(3))).toBeNull()
    const s = patch(equip(playing(), BLAZE, 'guardian'), BLAZE, { pos: at(1, 2) })
    expect(currentReaction(ok(ok(s, hit(EAGLE, WOLFFE), dice(1)), apply))).toBeNull()
  })

  it('can Down the guardian, which scores as usual', () => {
    let s = patch(near(0), BLAZE, { hp: 1 })
    s = ok(s, react(s, true))
    expect(unit(s, BLAZE).downed).toBe(true)
    expect(s.scores.A).toBeGreaterThan(0)
    expect(unit(s, WOLFFE).hp).toBe(3)
  })
})

describe('Not On My Watch', () => {
  it('raises a Downed ally to 1 HP, once per game; the points stay scored', () => {
    let s = patch(equip(playing(), BLAZE, 'not-on-my-watch'), WOLFFE, { hp: 1 })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6)), apply)
    expect(currentReaction(s)).toMatchObject({ kind: 'raise', unitId: BLAZE, targetId: WOLFFE })
    const { A } = s.scores
    s = ok(s, react(s, true))
    expect(unit(s, WOLFFE)).toMatchObject({ downed: false, hp: 1 })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6)), apply)
    expect(unit(s, WOLFFE).downed).toBe(true)
    expect(currentReaction(s)).toBeNull()
    expect(s.scores.A).toBe(A)
  })

  it('an ally raised after bleeding out is refreshed for the new round', () => {
    let s = patch(equip(playing(), BLAZE, 'not-on-my-watch'), WOLFFE, { hp: 1, energy: 0, statuses: { bleed: 1 } })
    s = ok(lastToAct(s, SIPHON), end(SIPHON))
    expect(s.round).toBe(2)
    s = ok(s, react(s, true))
    expect(unit(s, WOLFFE)).toMatchObject({ downed: false, hp: 1, activated: false, energy: unit(s, WOLFFE).maxEnergy })
    expect(status(s, WOLFFE, 'bleed')).toBe(0)
  })
})

describe('Overwatch', () => {
  const watched = (y: number) => {
    const s = patch(playing(), BLAZE, { characterId: 'wolffe', upgradeIds: ['overwatch'], pos: at(0, y) })
    return ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)), apply, dice(6))
  }

  it('shoots an attacker that damages an ally within Range 5', () => {
    // Wolffe stands between them in column 0, so watch from the side.
    let s = patch(playing(), BLAZE, { upgradeIds: ['overwatch'], pos: at(4, 1) })
    const hp = unit(s, EAGLE).hp
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 1)), apply, dice(6))
    expect(s.lastRoll).toMatchObject({ abilityId: 'overwatch', modifier: -1, faces: [6], pending: false })
    expect(unit(s, EAGLE).hp).toBe(hp - 1)
  })

  it('needs Line of Sight to the attacker and an ally in range', () => {
    expect(watched(4).lastRoll?.abilityId).toBe('basic-attack')
    expect(watched(12).lastRoll?.abilityId).toBe('basic-attack')
  })

  it('does not shoot when no damage is dealt', () => {
    let s = patch(playing(), BLAZE, { upgradeIds: ['overwatch'], pos: at(4, 1) })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(1)), apply, dice(6))
    expect(s.lastRoll?.abilityId).toBe('basic-attack')
  })
})

describe('Quick Escape', () => {
  it('moves up to 2 after damage, then is exhausted', () => {
    let s = ok(ok(equip(playing(), WOLFFE, 'quick-escape'), hit(EAGLE, WOLFFE), dice(6, 1)), apply)
    expect(currentReaction(s)).toMatchObject({ kind: 'move', unitId: WOLFFE, spaces: 2 })
    expect(run(s, react(s, true, { square: { x: 0, y: 9 } })).ok).toBe(false)
    s = ok(s, react(s, true, { square: { x: 0, y: 4 } }))
    expect(unit(s, WOLFFE)).toMatchObject({ pos: { x: 0, y: 4 }, exhausted: ['quick-escape'] })
    expect(s.activation?.unitId).toBe(EAGLE)
  })

  it('during its own activation, later movement starts from the new square', () => {
    let s = patch(equip(playing(), EAGLE, 'quick-escape'), WOLFFE, { characterId: 'reaper' })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(1)), apply, dice(6))
    s = ok(s, react(s, true, { square: { x: 2, y: 1 } }))
    expect(reachableFor(s, EAGLE).get('3,1')).toBe(1)
    expect(s.activation?.origin).toEqual({ x: 2, y: 1 })
  })

  it('after Bleed, the use is not carried into the new round', () => {
    let s = patch(equip(playing(), WOLFFE, 'quick-escape'), WOLFFE, { statuses: { bleed: 1 } })
    s = ok(lastToAct(s, SIPHON), end(SIPHON))
    s = ok(s, react(s, true, { square: { x: 0, y: 3 } }))
    expect(unit(s, WOLFFE).exhausted).toEqual([])
  })
})

describe('Charge and Reposition', () => {
  it('Reposition: 1 move as the activation ends, then the turn passes', () => {
    let s = ok(equip(playing(), EAGLE, 'reposition'), end(EAGLE))
    expect(s.activeSeat).toBe('A')
    expect(reactionMoveCells(s).every((c) => c.cost <= 1)).toBe(true)
    expect(run(s, { type: 'moveUnit', unitId: EAGLE, x: 1, y: 1 }).ok).toBe(false)
    s = ok(s, react(s, true, { square: { x: 1, y: 1 } }))
    expect(unit(s, EAGLE)).toMatchObject({ activated: true, pos: { x: 1, y: 1 } })
    expect([s.activeSeat, s.activation]).toEqual(['B', null])
  })

  it('can be skipped, and also follows Defend', () => {
    let s = ok(equip(playing(), EAGLE, 'reposition'), { type: 'defend', unitId: EAGLE })
    s = ok(s, react(s, false))
    expect([s.activeSeat, unit(s, EAGLE).activated]).toEqual(['B', true])
  })

  it('Charge: 2 moves, only if the unit did not attack this round', () => {
    const s = equip(playing(), EAGLE, 'charge')
    const idle = ok(s, end(EAGLE))
    expect(currentReaction(idle)).toMatchObject({ kind: 'move', spaces: 2 })
    const fought = ok(ok(ok(s, hit(EAGLE, WOLFFE), dice(1)), apply), end(EAGLE))
    expect(currentReaction(fought)).toBeNull()
    expect(fought.activeSeat).toBe('B')
  })

  it('works on the last activation of a round', () => {
    let s = ok(lastToAct(equip(playing(), EAGLE, 'reposition'), EAGLE), end(EAGLE))
    expect(s.round).toBe(1)
    s = ok(s, react(s, false))
    expect(s.round).toBe(2)
  })
})

describe('who answers a reaction', () => {
  it('online, only the player whose unit has the upgrade; everything else waits', () => {
    const s: MatchState = { ...ok(ok(equip(playing(), WOLFFE, 'quick-step'), hit(EAGLE, WOLFFE), dice(6, 6)), apply), playMode: 'online' }
    const answer = react(s, true, { index: 0 })
    expect(run(s, answer, { ...dice(1), actor: 'A' }).ok).toBe(false)
    for (const a of [apply, end(EAGLE), { type: 'adjustStat', unitId: EAGLE, stat: 'hp', delta: 1 }] as MatchAction[]) {
      const res = run(s, a, { ...dice(1), actor: 'A' })
      expect(res.ok ? '' : res.error).toMatch(/Quick Step/)
    }
    expect(run(s, answer, { ...dice(1), actor: 'B' }).ok).toBe(true)
  })

  it('several reactions to one attack resolve in order', () => {
    let s = patch(equip(playing(), WOLFFE, 'quick-step', 'quick-escape'), BLAZE, { upgradeIds: ['guardian'], pos: at(2, 2) })
    s = ok(ok(s, hit(EAGLE, WOLFFE), dice(6, 6)), apply)
    const kinds: string[] = []
    while (currentReaction(s)) {
      kinds.push(currentReaction(s)!.kind)
      s = ok(s, react(s, false))
    }
    expect(kinds).toEqual(['reroll', 'guard', 'move'])
    expect(unit(s, WOLFFE).hp).toBe(2)
  })
})

describe("Starlight Defender's once-per-game Stealth", () => {
  const star = (s: MatchState) => patch(s, EAGLE, { characterId: 'starlight-defender' })

  it('is offered each Recovery Phase until used, and the token lasts through the next round', () => {
    let s = ok(lastToAct(star(playing()), EAGLE), end(EAGLE))
    expect(s.round).toBe(2)
    expect(currentReaction(s)).toMatchObject({ kind: 'gain', unitId: EAGLE, status: 'stealth' })
    s = ok(s, react(s, false))
    expect(status(s, EAGLE, 'stealth')).toBe(0)

    s = ok(lastToAct(s, EAGLE), end(EAGLE))
    s = ok(s, react(s, true))
    expect(status(s, EAGLE, 'stealth')).toBe(1)
    expect(s.round).toBe(3)

    s = ok(lastToAct(s, EAGLE), end(EAGLE))
    expect(status(s, EAGLE, 'stealth')).toBe(0)
    expect(currentReaction(s)).toBeNull()
  })

  it('is not offered to a Downed unit, or once the match is over', () => {
    const downed = ok(lastToAct(patch(star(playing()), EAGLE, { downed: true, hp: 0 }), JACK), end(JACK))
    expect(currentReaction(downed)).toBeNull()
    const last = ok(lastToAct({ ...star(playing()), round: gameConstants.maxRounds }, EAGLE), end(EAGLE))
    expect(last.status).toBe('finished')
    expect(currentReaction(last)).toBeNull()
  })

  it('online, only its own player answers', () => {
    const s: MatchState = { ...ok(lastToAct(star(playing()), EAGLE), end(EAGLE)), playMode: 'online' }
    const answer = react(s, true)
    expect(parseMatchAction(answer)).toMatchObject({ ok: true })
    expect(run(s, answer, { ...dice(1), actor: 'B' }).ok).toBe(false)
    expect(run(s, answer, { ...dice(1), actor: 'A' }).ok).toBe(true)
  })
})

describe('Illicit Substance', () => {
  it('raises max HP by 1 and removes the Mortal keyword', () => {
    const plain = { characterId: 'wolffe', upgradeIds: [] }
    const dosed = { characterId: 'wolffe', upgradeIds: ['illicit-substance'] }
    expect(unitTraits(plain).keywords).toContain('MORTAL')
    expect(unitTraits(dosed).keywords).not.toContain('MORTAL')
    const hp = (ids: string[]) => deriveUnitStats(getCharacter('wolffe')!, ids.map((id) => getUpgrade(id)!)).hp
    expect(hp(['illicit-substance'])).toBe(hp([]) + 1)
  })

  it('rules out upgrades only Mortal units may equip', () => {
    const wolffe = getCharacter('wolffe')!
    const [illicit, adrenaline] = [getUpgrade('illicit-substance')!, getUpgrade('adrenaline')!]
    expect(upgradeAllowed(wolffe, adrenaline, [adrenaline])).toBe(true)
    expect(upgradeAllowed(wolffe, adrenaline, [adrenaline, illicit])).toBe(false)
    expect(upgradeAllowed(wolffe, illicit, [adrenaline, illicit])).toBe(true)
  })
})
