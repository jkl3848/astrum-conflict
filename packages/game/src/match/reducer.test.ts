import { describe, expect, it } from 'vitest'
import { gameConstants } from '../content/bundle.js'
import type { MatchAction } from './actions.js'
import { applyAction, type ApplyResult, type MatchContext } from './reducer.js'
import {
  canPlayEpicNow,
  canSeeEpicHand,
  canStart,
  findUnit,
  reachCellsFor,
  reachableFor,
} from './selectors.js'
import { placementError, DEFAULT_BUILDINGS } from './board.js'
import { sampleLists } from './setup.js'
import { createMatchState, type MatchState } from './state.js'

// ---------------------------------------------------------------------------
// Helpers

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** RNG that returns the given values in order (then repeats the last). */
function sequenceRng(values: number[]): () => number {
  let i = 0
  return () => values[Math.min(i++, values.length - 1)]
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value)) deepFreeze(v)
  }
  return value
}

function makeCtx(overrides: Partial<MatchContext> = {}): MatchContext {
  let t = 1000
  // Local hotseat by default: no actor restrictions.
  return { rng: mulberry32(42), now: () => t++, actor: null, ...overrides }
}

/** Apply with a deep-frozen input so any mutation of the input throws. */
function apply(state: MatchState, action: MatchAction, ctx: MatchContext = makeCtx()): ApplyResult {
  return applyAction(deepFreeze(state), action, ctx)
}

function ok(state: MatchState, action: MatchAction, ctx?: MatchContext): MatchState {
  const res = apply(state, action, ctx)
  if (!res.ok) throw new Error(`${action.type} rejected: ${res.error}`)
  return res.state
}

function lobby(): MatchState {
  return createMatchState({ code: 'TEST01', hostName: 'Alice', now: 0 })
}

function inSetup(): MatchState {
  const lists = sampleLists()
  let s = lobby()
  s = ok(s, { type: 'assignTeam', seat: 'A', list: lists.A })
  s = ok(s, { type: 'assignTeam', seat: 'B', list: lists.B })
  return ok(s, { type: 'startMatch' })
}

function playing(ctx?: MatchContext): MatchState {
  return ok(inSetup(), { type: 'confirmSetup' }, ctx)
}

const EAGLE = 'A-eagle-0'
const JACK = 'A-mountain-jack-1'
const DIVINITY = 'A-divinity-2'
const WOLFFE = 'B-wolffe-0'

function unit(s: MatchState, id: string) {
  const u = findUnit(s, id)
  if (!u) throw new Error(`no unit ${id}`)
  return u
}

// ---------------------------------------------------------------------------

describe('lobby', () => {
  it('assigning a list sets faction for both seats and readies the seat', () => {
    const s = ok(lobby(), { type: 'assignTeam', seat: 'A', list: sampleLists().A })
    expect(s.players.A.faction).toBe('heroes')
    expect(s.players.B.faction).toBe('villains')
    expect(s.players.A.ready).toBe(true)
    expect(s.lists.A?.units.map((u) => u.characterId)).toEqual(['eagle', 'mountain-jack', 'divinity'])
    expect(canStart(s)).toBe(false)
  })

  it('rejects a list whose faction does not match the seat, with a log entry', () => {
    const s = ok(lobby(), { type: 'assignTeam', seat: 'A', list: sampleLists().A })
    const res = apply(s, { type: 'assignTeam', seat: 'B', list: sampleLists().A })
    expect(res.ok).toBe(false)
    expect(res.state.lists.B).toBeNull()
    expect(res.state.log[0].text).toMatch(/is a heroes list — seat B is villains/)
  })

  it('switching to online clears seat B; switching back restores a local seat B', () => {
    let s = ok(lobby(), { type: 'assignTeam', seat: 'B', list: sampleLists().B })
    s = ok(s, { type: 'setPlayMode', playMode: 'online' })
    expect(s.players.B).toMatchObject({ uid: null, name: '', ready: false })
    expect(s.lists.B).toBeNull()
    s = ok(s, { type: 'setPlayMode', playMode: 'local' })
    expect(s.players.B).toMatchObject({ uid: 'local-b', name: 'Player B' })
  })

  it('setFaction drops lists that no longer match', () => {
    let s = ok(lobby(), { type: 'assignTeam', seat: 'A', list: sampleLists().A })
    s = ok(s, { type: 'assignTeam', seat: 'B', list: sampleLists().B })
    s = ok(s, { type: 'setFaction', seat: 'A', faction: 'villains' })
    expect(s.players.B.faction).toBe('heroes')
    expect(s.lists.A).toBeNull()
    expect(s.lists.B).toBeNull()
  })

  it('cannot start until both seats have a list', () => {
    const s = ok(lobby(), { type: 'assignTeam', seat: 'A', list: sampleLists().A })
    expect(apply(s, { type: 'startMatch' }).ok).toBe(false)
  })

  it('startMatch deploys units into each starting zone', () => {
    const s = inSetup()
    expect(s.status).toBe('setup')
    expect(s.units.map((u) => [u.id, u.pos.x, u.pos.y])).toEqual([
      ['A-eagle-0', 0, 0],
      ['A-mountain-jack-1', 1, 0],
      ['A-divinity-2', 2, 0],
      ['B-wolffe-0', 21, 21],
      ['B-blaze-1', 22, 21],
      ['B-siphon-2', 23, 21],
    ])
    const eagle = unit(s, EAGLE)
    expect(eagle).toMatchObject({ hp: 5, maxHp: 5, energy: 6, freeMoveRemaining: gameConstants.freeMovement })
  })

  it('quickStart assigns sample lists and starts', () => {
    const s = ok(lobby(), { type: 'quickStart' })
    expect(s.status).toBe('setup')
    expect(s.units).toHaveLength(6)
    expect(s.log[0].text).toBe('Practice lists deployed.')
  })
})

describe('setup', () => {
  it('moves a building when placement is legal', () => {
    const s = ok(inSetup(), { type: 'moveBuilding', buildingId: 'b1', x: 8, y: 9 })
    expect(s.buildings.find((b) => b.id === 'b1')).toMatchObject({ x: 8, y: 9 })
  })

  it('rejects illegal placements and explains why in the log', () => {
    const edge = apply(inSetup(), { type: 'moveBuilding', buildingId: 'b1', x: 0, y: 8 })
    expect(edge.ok).toBe(false)
    expect(edge.state.buildings.find((b) => b.id === 'b1')).toMatchObject({ x: 8, y: 8 })
    expect(edge.state.log[0].text).toMatch(/map edge/)

    const overlap = apply(inSetup(), { type: 'moveBuilding', buildingId: 'b1', x: 12, y: 8 })
    expect(overlap.ok).toBe(false)
    expect(overlap.state.log[0].text).toBe('Buildings cannot overlap.')
  })

  it('rotates the entrance clockwise', () => {
    let s = ok(inSetup(), { type: 'rotateBuildingEntrance', buildingId: 'b1' })
    expect(s.buildings[0].entrance).toBe('W')
    s = ok(s, { type: 'rotateBuildingEntrance', buildingId: 'b1' })
    expect(s.buildings[0].entrance).toBe('N')
  })

  it('confirmSetup starts play with seeded, deterministic epic decks', () => {
    const s1 = playing(makeCtx({ rng: mulberry32(7) }))
    const s2 = playing(makeCtx({ rng: mulberry32(7) }))
    expect(s1.status).toBe('playing')
    expect(s1.activeSeat).toBe('A')
    expect(s1.epics.A.deck).toHaveLength(gameConstants.epicDeckSize)
    expect(s1.epics.B.deck).toHaveLength(gameConstants.epicDeckSize)
    expect(s1.epics).toEqual(s2.epics)
    expect(apply(s1, { type: 'moveBuilding', buildingId: 'b1', x: 8, y: 9 }).ok).toBe(false)
  })

  it('default buildings are legal', () => {
    for (const b of DEFAULT_BUILDINGS) {
      expect(placementError(b, DEFAULT_BUILDINGS.filter((o) => o.id !== b.id))).toBeNull()
    }
  })
})

describe('movement', () => {
  it('spends free movement first, then energy', () => {
    let s = playing()
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 })
    expect(unit(s, EAGLE)).toMatchObject({ pos: { x: 0, y: 2 }, freeMoveRemaining: 0, energy: 6 })
    expect(s.activation).toMatchObject({ unitId: EAGLE, origin: { x: 0, y: 0 }, freeBudget: 2, energyBudget: 6 })

    // Re-move during the same activation is measured from the origin.
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 5 })
    expect(unit(s, EAGLE)).toMatchObject({ pos: { x: 0, y: 5 }, freeMoveRemaining: 0, energy: 3 })
    expect(s.log[0].text).toBe('Eagle moved to 0,5 (2 free + 3 EN from start)')
  })

  it('re-moving closer to the origin refunds budget', () => {
    let s = playing()
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 5 })
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 1 })
    expect(unit(s, EAGLE)).toMatchObject({ pos: { x: 0, y: 1 }, freeMoveRemaining: 1, energy: 6 })
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 0 })
    expect(s.log[0].text).toMatch(/back to start/)
  })

  it('rejects moves beyond the budget and moves onto allies', () => {
    const s = playing()
    // free 2 + 6 energy = 8 squares
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 9 }).ok).toBe(false)
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 1, y: 0 }).ok).toBe(false)
    expect(reachableFor(s, EAGLE).has('0,8')).toBe(true)
    expect(reachableFor(s, EAGLE).has('1,0')).toBe(false)
  })

  it('only one unit of the active seat may act per activation', () => {
    let s = playing()
    expect(apply(s, { type: 'moveUnit', unitId: WOLFFE, x: 20, y: 20 }).ok).toBe(false)
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 })
    expect(apply(s, { type: 'moveUnit', unitId: JACK, x: 1, y: 2 }).ok).toBe(false)
    expect(reachableFor(s, JACK).size).toBe(0)
  })

  it('building walls block movement, even for Flight units; the doorway lets units in', () => {
    // b1 covers 8..10 x 8..10 with its doorway on the south side at (9,10).
    let s = playing()
    s = { ...s, units: s.units.map((u) => (u.id === EAGLE ? { ...u, pos: { x: 9, y: 7, elev: 0 } } : u)) }
    const reach = reachableFor(s, EAGLE)
    expect(reach.has('9,6')).toBe(true)
    expect(reach.has('9,8')).toBe(false) // Eagle has Flight, but walls are not Terrain
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 9, y: 8 }).ok).toBe(false)

    s = { ...s, units: s.units.map((u) => (u.id === EAGLE ? { ...u, pos: { x: 9, y: 12, elev: 0 } } : u)) }
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 9, y: 9 })
    expect(unit(s, EAGLE).pos).toMatchObject({ x: 9, y: 9 })
  })

  it('reach cells mark free vs energy squares from the anchor', () => {
    const cells = reachCellsFor(playing(), EAGLE)
    const at = (x: number, y: number) => cells.find((c) => c.x === x && c.y === y)
    expect(at(0, 2)).toMatchObject({ cost: 2, energyCost: 0, free: true })
    expect(at(0, 4)).toMatchObject({ cost: 4, energyCost: 2, free: false })
  })
})

describe('abilities', () => {
  it('spends energy, begins the activation and rolls with the injected RNG', () => {
    // Eagle basic-attack: 2 dice, 2 energy. 0.99 -> 6 (crit), 0.0 -> 1 (miss vs defense 3).
    const s = ok(playing(), { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack' }, makeCtx({ rng: sequenceRng([0.99, 0.0]) }))
    expect(unit(s, EAGLE).energy).toBe(4)
    expect(s.activation).toMatchObject({ unitId: EAGLE, abilityEnergySpent: 2 })
    expect(s.lastRoll).toMatchObject({ faces: [6, 1], hits: 1, damage: 1, crits: [0], formula: '2d6', energySpent: 2 })
  })

  it('ability energy reduces the movement energy budget for the activation', () => {
    let s = ok(playing(), { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack' })
    // budget now 2 free + (6 - 2) energy = 6
    expect(reachableFor(s, EAGLE).has('0,6')).toBe(true)
    expect(reachableFor(s, EAGLE).has('0,7')).toBe(false)
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 6 })
    expect(unit(s, EAGLE)).toMatchObject({ energy: 0, freeMoveRemaining: 0 })
  })

  it('heal abilities count successes above the heal threshold', () => {
    // Divinity grace: heal, 2 dice, 4 energy. 0.5 -> 4, 0.2 -> 2 (threshold 2 => one success)
    const s = ok(playing(), { type: 'useAbility', unitId: DIVINITY, abilityId: 'grace' }, makeCtx({ rng: sequenceRng([0.5, 0.2]) }))
    expect(s.lastRoll).toMatchObject({ kind: 'heal', faces: [4, 2], hits: 1, damage: 1 })
    expect(unit(s, DIVINITY).energy).toBe(2)
  })

  it('rejects abilities the unit cannot afford, and unknown abilities', () => {
    let s = playing()
    s = ok(s, { type: 'adjustStat', unitId: EAGLE, stat: 'energy', delta: -5 })
    const res = apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack' })
    expect(res.ok).toBe(false)
    expect(res.state.log[0].text).toMatch(/Not enough energy for .* \(need 2\)/)
    expect(res.state.activation).toBeNull()
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'nope' }).ok).toBe(false)
  })

  it('rollAttack rolls without spending energy', () => {
    const s = ok(playing(), { type: 'rollAttack', unitId: EAGLE, dice: 3, modifier: 1 })
    expect(s.lastRoll?.faces).toHaveLength(3)
    expect(s.lastRoll?.formula).toBe('3d6+1')
    expect(unit(s, EAGLE).energy).toBe(6)
  })
})

describe('activation alternation', () => {
  it('alternates seats and rolls over to a new round when everyone has activated', () => {
    let s = playing()
    const order = ['A-eagle-0', 'B-wolffe-0', 'A-mountain-jack-1', 'B-blaze-1', 'A-divinity-2']
    for (const id of order) {
      expect(s.activeSeat).toBe(id[0])
      const res = apply(s, { type: 'endActivation', unitId: id })
      expect(res.ok).toBe(true)
      s = res.state
      expect(unit(s, id)).toMatchObject({ activated: true, freeMoveRemaining: 0 })
    }
    expect(s.activeSeat).toBe('B')
    const last = apply(s, { type: 'endActivation', unitId: 'B-siphon-2' })
    expect(last.events).toContainEqual({ type: 'activationEnded', unitId: 'B-siphon-2', nextSeat: 'A', newRound: true })
    s = last.state
    expect(s.round).toBe(2)
    expect(s.activeSeat).toBe('A')
    for (const u of s.units) {
      expect(u).toMatchObject({ activated: false, energy: u.maxEnergy, freeMoveRemaining: gameConstants.freeMovement })
    }
  })

  it('ends the unit that is mid-activation even if another is passed', () => {
    let s = ok(playing(), { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 })
    s = ok(s, { type: 'endActivation', unitId: JACK })
    expect(unit(s, EAGLE).activated).toBe(true)
    expect(unit(s, JACK).activated).toBe(false)
    expect(s.activation).toBeNull()
    expect(s.activeSeat).toBe('B')
  })

  it('keeps the same seat active when the other seat has no ready units', () => {
    let s = playing()
    for (const id of ['B-wolffe-0', 'B-blaze-1', 'B-siphon-2']) {
      s = ok(s, { type: 'adjustStat', unitId: id, stat: 'hp', delta: -99 })
    }
    s = ok(s, { type: 'endActivation', unitId: EAGLE })
    expect(s.activeSeat).toBe('A')
  })

  it('rejects ending with no eligible unit', () => {
    const res = apply(playing(), { type: 'endActivation', unitId: WOLFFE })
    expect(res.ok).toBe(false)
    expect(res.state.log[0].text).toMatch(/Choose one of your unactivated units/)
  })
})

describe('downed units and epics', () => {
  it('downing a unit awards points and draws an epic, skipping cards for downed characters', () => {
    let s = playing()
    s = { ...s, epics: { ...s.epics, B: { deck: ['no-one-escapes-me', 'forward'], hand: [], discard: [] } } }
    const res = apply(s, { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: -10 })
    expect(res.ok).toBe(true)
    s = res.state
    expect(unit(s, WOLFFE)).toMatchObject({ hp: 0, downed: true })
    expect(s.scores.A).toBe(130)
    expect(s.epics.B).toEqual({ deck: ['no-one-escapes-me'], hand: ['forward'], discard: [] })
    expect(res.events).toContainEqual({ type: 'unitDowned', unitId: WOLFFE, scoringSeat: 'A', points: 130 })
    expect(res.events).toContainEqual({ type: 'epicDrawn', seat: 'B', cardId: 'forward' })

    // Healing back up revives without re-scoring.
    s = ok(s, { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: 2 })
    expect(unit(s, WOLFFE)).toMatchObject({ hp: 2, downed: false })
    expect(s.scores.A).toBe(130)
  })

  it('drawing from an empty deck only logs', () => {
    const s = ok(playing(), { type: 'drawEpic', seat: 'A' })
    expect(s.epics.A.hand).toHaveLength(1)
    let empty = { ...s, epics: { ...s.epics, A: { deck: [], hand: [], discard: [] } } }
    empty = ok(empty, { type: 'drawEpic', seat: 'A' })
    expect(empty.log[0].text).toMatch(/no Epic Cards left/)
  })

  function afterEagleActivated(): MatchState {
    let s = playing()
    s = ok(s, { type: 'endActivation', unitId: EAGLE })
    s = ok(s, { type: 'endActivation', unitId: WOLFFE })
    return { ...s, epics: { ...s.epics, A: { deck: [], hand: ['forward', 'fight-on-friends'], discard: [] } } }
  }

  it('a generic epic readies the chosen ally', () => {
    const s0 = afterEagleActivated()
    expect(unit(s0, EAGLE).activated).toBe(true)
    const res = apply(s0, { type: 'playEpic', cardId: 'forward', targetUnitId: EAGLE })
    expect(res.ok).toBe(true)
    const s = res.state
    expect(unit(s, EAGLE)).toMatchObject({ activated: false, energy: 6, freeMoveRemaining: gameConstants.freeMovement })
    expect(s.epics.A).toEqual({ deck: [], hand: ['fight-on-friends'], discard: ['forward'] })
    expect(res.events).toContainEqual({ type: 'epicPlayed', seat: 'A', cardId: 'forward', targetUnitId: EAGLE })
  })

  it('a generic epic needs an ally target', () => {
    const res = apply(afterEagleActivated(), { type: 'playEpic', cardId: 'forward', targetUnitId: WOLFFE })
    expect(res.ok).toBe(false)
    expect(res.state.epics.A.hand).toContain('forward')
  })

  it('a character epic targets its character regardless of selection', () => {
    const s = ok(afterEagleActivated(), { type: 'playEpic', cardId: 'fight-on-friends', targetUnitId: JACK })
    expect(unit(s, EAGLE).activated).toBe(false)
  })

  it('epics cannot be played mid-activation or by the inactive seat online', () => {
    let s = afterEagleActivated()
    const mid = ok(s, { type: 'moveUnit', unitId: JACK, x: 1, y: 2 })
    expect(canPlayEpicNow(mid, 'A')).toBe(false)
    expect(apply(mid, { type: 'playEpic', cardId: 'forward', targetUnitId: EAGLE }).ok).toBe(false)

    s = { ...s, playMode: 'online' }
    expect(apply(s, { type: 'playEpic', cardId: 'forward', targetUnitId: EAGLE }, makeCtx({ actor: 'B' })).ok).toBe(false)
    expect(apply(s, { type: 'playEpic', cardId: 'forward', targetUnitId: EAGLE }, makeCtx({ actor: 'A' })).ok).toBe(true)
  })

  it('epic hand visibility depends on play mode and viewer', () => {
    const s = playing()
    expect(canSeeEpicHand(s, 'A', 'B')).toBe(true) // local: active seat's hand is shown
    expect(canSeeEpicHand(s, 'B', 'B')).toBe(false)
    const online = { ...s, playMode: 'online' as const }
    expect(canSeeEpicHand(online, 'B', 'B')).toBe(true)
    expect(canSeeEpicHand(online, 'A', 'B')).toBe(false)
  })
})

describe('purity', () => {
  it('never mutates the input state (deep-frozen inputs across a whole match flow)', () => {
    // Every helper call above already deep-freezes its input; here we also check that
    // the returned state is a distinct object and the original is unchanged.
    const before = playing()
    const snapshot = JSON.stringify(before)
    const after = ok(before, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 3 })
    expect(after).not.toBe(before)
    expect(JSON.stringify(before)).toBe(snapshot)
    expect(unit(before, EAGLE).pos).toEqual({ x: 0, y: 0, elev: 0 })
  })

  it('is deterministic for the same RNG seed and clock', () => {
    const run = () => {
      const ctx = makeCtx({ rng: mulberry32(99) })
      let s = ok(lobby(), { type: 'quickStart' }, ctx)
      s = ok(s, { type: 'confirmSetup' }, ctx)
      return ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'soaring-strike' }, ctx)
    }
    expect(run()).toEqual(run())
  })

  it('mints unique, increasing log ids', () => {
    let s = playing()
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 })
    s = ok(s, { type: 'endActivation' })
    const ids = s.log.map((l) => Number(l.id))
    expect(new Set(ids).size).toBe(ids.length)
    expect([...ids].sort((a, b) => b - a)).toEqual(ids)
    expect(s.logSeq).toBe(ids[0])
  })

  it('state is JSON round-trippable', () => {
    const s = ok(playing(), { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack' })
    expect(JSON.parse(JSON.stringify(s))).toEqual(s)
  })
})

describe('moving to an unreachable square', () => {
  it('does not begin an activation', () => {
    const res = apply(playing(), { type: 'moveUnit', unitId: EAGLE, x: 0, y: 20 })
    expect(res.ok).toBe(false)
    expect(res.state.activation).toBeNull()
    expect(res.events).toEqual([])
    // Another unit can still be chosen afterwards.
    expect(apply(res.state, { type: 'moveUnit', unitId: JACK, x: 1, y: 2 }).ok).toBe(true)
  })

  it('does not begin an activation when the square is occupied', () => {
    const res = apply(playing(), { type: 'moveUnit', unitId: EAGLE, x: 1, y: 0 })
    expect(res.ok).toBe(false)
    expect(res.state.activation).toBeNull()
  })
})

describe('action guards', () => {
  const online = (s: MatchState): MatchState => ({ ...s, playMode: 'online' })

  it('only the active seat may take turn actions when the actor is known', () => {
    const s = online(playing())
    const asB = makeCtx({ actor: 'B' })
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 }, asB)).toMatchObject({ ok: false, error: "It is Player A's turn." })
    expect(apply(s, { type: 'endActivation', unitId: EAGLE }, asB).ok).toBe(false)
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 }, makeCtx({ actor: 'A' })).ok).toBe(true)
  })

  it('local hotseat works with a null actor or the active seat', () => {
    let s = ok(playing(), { type: 'endActivation', unitId: EAGLE }, makeCtx({ actor: null }))
    expect(s.activeSeat).toBe('B')
    s = ok(s, { type: 'moveUnit', unitId: WOLFFE, x: 20, y: 20 }, makeCtx({ actor: 'B' }))
    expect(unit(s, WOLFFE).pos).toMatchObject({ x: 20, y: 20 })
  })

  it('online players may only edit their own lobby seat; the host controls the room', () => {
    const s = ok(lobby(), { type: 'setPlayMode', playMode: 'online' })
    expect(apply(s, { type: 'assignTeam', seat: 'B', list: sampleLists().B }, makeCtx({ actor: 'A' })).ok).toBe(false)
    expect(apply(s, { type: 'assignTeam', seat: 'A', list: sampleLists().A }, makeCtx({ actor: 'A' })).ok).toBe(true)
    expect(apply(s, { type: 'setReady', seat: 'A', ready: true }, makeCtx({ actor: 'B' })).ok).toBe(false)
    expect(apply(s, { type: 'setPlayMode', playMode: 'local' }, makeCtx({ actor: 'B' })).ok).toBe(false)
    expect(apply(s, { type: 'startMatch' }, makeCtx({ actor: 'B' })).ok).toBe(false)
    const joined = ok(s, { type: 'joinSeat', seat: 'B', uid: 'u-b', name: 'Bob' }, makeCtx({ actor: 'B' }))
    expect(apply(joined, { type: 'joinSeat', seat: 'B', uid: 'u-c', name: 'Carol' }, makeCtx({ actor: 'B' })).ok).toBe(false)
  })

  it('checks match status for lobby, setup and play actions', () => {
    expect(apply(inSetup(), { type: 'startMatch' }).ok).toBe(false)
    expect(apply(inSetup(), { type: 'assignTeam', seat: 'A', list: sampleLists().A }).ok).toBe(false)
    expect(apply(playing(), { type: 'confirmSetup' }).ok).toBe(false)
    expect(apply(inSetup(), { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 }).ok).toBe(false)
    expect(apply(inSetup(), { type: 'adjustStat', unitId: EAGLE, stat: 'hp', delta: -1 }).ok).toBe(false)
    expect(apply(lobby(), { type: 'drawEpic', seat: 'A' }).ok).toBe(false)
  })

  it('players can only draw Epic Cards for their own seat', () => {
    expect(apply(playing(), { type: 'drawEpic', seat: 'B' }, makeCtx({ actor: 'A' })).ok).toBe(false)
    expect(apply(playing(), { type: 'drawEpic', seat: 'B' }, makeCtx({ actor: 'B' })).ok).toBe(true)
  })
})
