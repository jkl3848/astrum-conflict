import { describe, expect, it } from 'vitest'
import { gameConstants } from '../content/bundle.js'
import type { MatchAction } from './actions.js'
import { applyAction, type ApplyResult, type MatchContext } from './reducer.js'
import {
  abilityTargets,
  canPlayEpicNow,
  canSeeEpicHand,
  canStart,
  findUnit,
  reachCellsFor,
  reachableFor,
} from './selectors.js'
import { placementError, suggestBuilding, DEFAULT_BUILDINGS, type BoardBuilding } from './board.js'
import { sampleLists } from './setup.js'
import { freeMovementFor } from './rules.js'
import { createMatchState, type MatchState } from './state.js'
import type { UnitState } from '../types.js'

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

function newLobby(): MatchState {
  return createMatchState({ code: 'TEST01', hostName: 'Alice', now: 0 })
}

const face = (n: number) => makeCtx({ rng: () => (n - 0.5) / 6 })

/** Both players roll for Player A. */
function rollFor(s: MatchState, a: number, b: number): MatchState {
  s = ok(s, { type: 'rollOpening', seat: 'A' }, face(a))
  return ok(s, { type: 'rollOpening', seat: 'B' }, face(b))
}

/** A lobby whose opening roll left the host as Player A. */
function lobby(): MatchState {
  return rollFor(newLobby(), 6, 1)
}

/** Place the standard buildings, alternating players. */
function placeBuildings(s: MatchState): MatchState {
  for (const b of DEFAULT_BUILDINGS) s = ok(s, { type: 'placeBuilding', x: b.x, y: b.y, entrance: b.entrance })
  return s
}

function inSetup(): MatchState {
  const lists = sampleLists()
  let s = lobby()
  s = ok(s, { type: 'assignTeam', seat: 'A', list: lists.A })
  s = ok(s, { type: 'assignTeam', seat: 'B', list: lists.B })
  return ok(s, { type: 'startMatch' })
}

/** Control Point setup: B, A, B place tokens in buildings b1, b2, b3 (their centers). */
function placeControlPoints(s: MatchState, ctx?: MatchContext): MatchState {
  s = ok(s, { type: 'placeObjective', x: 8, y: 8 })
  s = ok(s, { type: 'placeObjective', x: 13, y: 8 })
  return deployDefaults(ok(s, { type: 'placeObjective', x: 8, y: 13 }), ctx)
}

/** Keep the default deployment (A in the NW corner, B in the SE corner). */
function deployDefaults(s: MatchState, ctx?: MatchContext): MatchState {
  s = ok(s, { type: 'finishDeploy', seat: 'A' })
  return ok(s, { type: 'finishDeploy', seat: 'B' }, ctx)
}

/** Place the buildings and skip the terrain step (both players place none). */
function lockedNoTerrain(s: MatchState = inSetup()): MatchState {
  s = placeBuildings(s)
  s = ok(s, { type: 'finishTerrain' })
  return ok(s, { type: 'finishTerrain' })
}

function playing(ctx?: MatchContext): MatchState {
  return placeControlPoints(lockedNoTerrain(), ctx)
}

const EAGLE = 'A-eagle-0'
const JACK = 'A-mountain-jack-1'
const DIVINITY = 'A-divinity-2'
const WOLFFE = 'B-wolffe-0'

/** Move units directly (test setup), e.g. `placeAt(s, [WOLFFE, 0, 2])`. */
function placeAt(s: MatchState, ...moves: [string, number, number][]): MatchState {
  return {
    ...s,
    units: s.units.map((u) => {
      const m = moves.find(([id]) => id === u.id)
      return m ? { ...u, pos: { x: m[1], y: m[2], elev: 0 } } : u
    }),
  }
}

function patchUnit(s: MatchState, id: string, patch: Partial<UnitState>): MatchState {
  return { ...s, units: s.units.map((u) => (u.id === id ? { ...u, ...patch } : u)) }
}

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
    let s = ok(lobby(), { type: 'assignTeam', seat: 'A', list: sampleLists().A })
    s = ok(s, { type: 'assignTeam', seat: 'B', list: sampleLists().B })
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
    // Eagle's passive: +1 MOVEMENT.
    expect(eagle).toMatchObject({ hp: 5, maxHp: 5, energy: 6, freeMoveRemaining: gameConstants.freeMovement + 1 })
  })

  it('quickStart assigns sample lists and starts', () => {
    const s = ok(lobby(), { type: 'quickStart' })
    expect(s.status).toBe('setup')
    expect(s.units).toHaveLength(6)
    expect(s.log[0].text).toBe('Practice lists deployed.')
  })

  it('quickStart skips an unmade opening roll and keeps the side Player A picked', () => {
    expect(ok(newLobby(), { type: 'quickStart' })).toMatchObject({ status: 'setup', opening: null })
    const s = ok(ok(lobby(), { type: 'setFaction', seat: 'A', faction: 'villains' }), { type: 'quickStart' })
    expect(s.status).toBe('setup')
    expect(s.lists.A?.faction).toBe('villains')
    expect(s.lists.B?.faction).toBe('heroes')
  })
})

describe('opening roll', () => {
  it('teams wait for the roll, and each player rolls once', () => {
    const s = newLobby()
    expect(apply(s, { type: 'setFaction', seat: 'A', faction: 'heroes' }).error).toMatch(/Roll/)
    expect(apply(s, { type: 'assignTeam', seat: 'A', list: sampleLists().A }).error).toMatch(/Roll/)
    const one = ok(s, { type: 'rollOpening', seat: 'A' }, face(4))
    expect(one.opening).toEqual({ rolls: { A: 4, B: null }, tie: null })
    expect(apply(one, { type: 'rollOpening', seat: 'A' }).ok).toBe(false)
    expect(apply(one, { type: 'assignTeam', seat: 'A', list: sampleLists().A }).ok).toBe(false)
    expect(apply(lobby(), { type: 'rollOpening', seat: 'B' }).ok).toBe(false)
  })

  it('the host stays Player A with the higher roll', () => {
    const s = rollFor(newLobby(), 5, 2)
    expect(s).toMatchObject({ hostSeat: 'A', opening: { rolls: { A: 5, B: 2 } } })
    expect(s.players.A.name).toBe('Alice')
  })

  it('a tie is rolled again', () => {
    const s = rollFor(newLobby(), 3, 3)
    expect(s.opening).toEqual({ rolls: { A: null, B: null }, tie: 3 })
    expect(rollFor(s, 4, 1).opening).toEqual({ rolls: { A: 4, B: 1 }, tie: null })
  })

  it('the players trade seats when Player B rolls higher; the host keeps running the room', () => {
    let s = ok(newLobby(), { type: 'setPlayMode', playMode: 'online' })
    s = { ...s, players: { ...s.players, A: { ...s.players.A, uid: 'u-a' } } }
    s = ok(s, { type: 'joinSeat', seat: 'B', uid: 'u-b', name: 'Bob' })
    s = ok(s, { type: 'rollOpening', seat: 'A' }, makeCtx({ actor: 'A', rng: () => 0.2 }))
    expect(apply(s, { type: 'rollOpening', seat: 'B' }, makeCtx({ actor: 'A' })).ok).toBe(false)
    const res = apply(s, { type: 'rollOpening', seat: 'B' }, makeCtx({ actor: 'B', rng: () => 0.9 }))
    expect(res.events).toContainEqual({ type: 'seatsDecided', swapped: true })
    s = res.state
    expect(s).toMatchObject({ hostSeat: 'B', opening: { rolls: { A: 6, B: 2 } } })
    expect(s.players).toMatchObject({ A: { uid: 'u-b', name: 'Bob' }, B: { uid: 'u-a', name: 'Alice' } })
    s = ok(s, { type: 'assignTeam', seat: 'A', list: sampleLists().A }, makeCtx({ actor: 'A' }))
    s = ok(s, { type: 'assignTeam', seat: 'B', list: sampleLists().B }, makeCtx({ actor: 'B' }))
    expect(apply(s, { type: 'startMatch' }, makeCtx({ actor: 'A' })).error).toMatch(/host/)
    expect(apply(s, { type: 'startMatch' }, makeCtx({ actor: 'B' })).ok).toBe(true)
  })

  it('placeholder names follow the seat', () => {
    const s = rollFor(createMatchState({ code: 'TEST02', hostName: 'Player A', now: 0 }), 1, 6)
    expect([s.players.A.name, s.players.B.name]).toEqual(['Player A', 'Player B'])
  })

  it('only Player A chooses the side', () => {
    expect(apply(lobby(), { type: 'setFaction', seat: 'B', faction: 'heroes' }).ok).toBe(false)
    expect(apply(lobby(), { type: 'assignTeam', seat: 'B', list: sampleLists().B }).error).toMatch(/Player A chooses/)
  })
})

describe('setup', () => {
  const place = (x: number, y: number, entrance: 'N' | 'S' | 'E' | 'W' = 'S'): MatchAction => ({ type: 'placeBuilding', x, y, entrance })

  it('players take turns placing buildings, Player A first, then terrain starts', () => {
    let s = inSetup()
    expect(s).toMatchObject({ setupStep: 'buildings', setupSeat: 'A', buildings: [] })
    const online: MatchState = { ...s, playMode: 'online' }
    expect(apply(online, place(8, 8), makeCtx({ actor: 'B' })).error).toMatch(/Player A's turn to place a building/)
    expect(apply(online, place(8, 8), makeCtx({ actor: 'A' })).ok).toBe(true)
    const turns: (string | null | undefined)[] = []
    for (const [x, y, e] of [[7, 8, 'S'], [13, 8, 'E'], [8, 13, 'N'], [13, 13, 'N']] as const) {
      turns.push(s.setupSeat)
      expect(s.setupStep).toBe('buildings')
      s = ok(s, place(x, y, e))
    }
    expect(turns).toEqual(['A', 'B', 'A', 'B'])
    expect(s).toMatchObject({ setupStep: 'terrain', setupSeat: 'A' })
    expect(s.buildings.map((b) => [b.id, b.x, b.y, b.entrance])).toEqual([
      ['b1', 7, 8, 'S'],
      ['b2', 13, 8, 'E'],
      ['b3', 8, 13, 'N'],
      ['b4', 13, 13, 'N'],
    ])
    expect(apply(s, place(8, 8)).ok).toBe(false)
  })

  it('keeps buildings out of the 2 squares in front of another building entrance', () => {
    // The first doorway faces south, with its wall on row 11; row 13 is within 2 squares.
    const res = apply(ok(inSetup(), place(8, 9)), place(8, 13, 'N'))
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/entrance/)
  })

  it('an illegal building is refused, explained, and does not use up the turn', () => {
    const edge = apply(inSetup(), place(0, 8))
    expect(edge).toMatchObject({ ok: false, state: { buildings: [], setupSeat: 'A' } })
    expect(edge.state.log[0].text).toMatch(/map edge/)
    const overlap = apply(ok(inSetup(), place(13, 8)), place(12, 8))
    expect(overlap).toMatchObject({ ok: false, state: { setupSeat: 'B' } })
    expect(overlap.state.log[0].text).toBe('Buildings cannot overlap.')
  })

  it('always suggests a legal spot for the next building', () => {
    expect(suggestBuilding([])).toMatchObject(DEFAULT_BUILDINGS[0])
    let placed: BoardBuilding[] = [{ id: 'b1', x: 10, y: 10, w: 3, h: 3, entrance: 'S' }]
    while (placed.length < DEFAULT_BUILDINGS.length) {
      const next = suggestBuilding(placed)!
      expect(placementError(next, placed)).toBeNull()
      placed = [...placed, next]
    }
  })

  it('setup leads to play with seeded, deterministic epic decks', () => {
    const s1 = playing(makeCtx({ rng: mulberry32(7) }))
    const s2 = playing(makeCtx({ rng: mulberry32(7) }))
    expect(s1.status).toBe('playing')
    expect(s1.activeSeat).toBe('A')
    expect(s1.epics.A.deck).toHaveLength(gameConstants.epicDeckSize)
    expect(s1.epics.B.deck).toHaveLength(gameConstants.epicDeckSize)
    expect(s1.epics).toEqual(s2.epics)
    expect(apply(s1, place(8, 9)).ok).toBe(false)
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
    // Eagle has 3 free movement (2 + its +1 MOVEMENT passive).
    expect(unit(s, EAGLE)).toMatchObject({ pos: { x: 0, y: 2 }, freeMoveRemaining: 1, energy: 6 })
    expect(s.activation).toMatchObject({ unitId: EAGLE, origin: { x: 0, y: 0 }, freeBudget: 3, energyBudget: 6 })

    // Re-move during the same activation is measured from the origin.
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 5 })
    expect(unit(s, EAGLE)).toMatchObject({ pos: { x: 0, y: 5 }, freeMoveRemaining: 0, energy: 4 })
    expect(s.log[0].text).toBe('Eagle moved to 0,5 (3 free + 2 EN from start)')
  })

  it('re-moving closer to the origin refunds budget', () => {
    let s = playing()
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 5 })
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 1 })
    expect(unit(s, EAGLE)).toMatchObject({ pos: { x: 0, y: 1 }, freeMoveRemaining: 2, energy: 6 })
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 0 })
    expect(s.log[0].text).toMatch(/back to start/)
  })

  it('acting commits movement: moving afterwards is paid from where the unit stands', () => {
    let s = placeAt(playing(), [WOLFFE, 0, 3])
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 })
    expect(unit(s, EAGLE)).toMatchObject({ freeMoveRemaining: 1, energy: 6 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, makeCtx({ rng: sequenceRng([0, 0]) }))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, EAGLE).energy).toBe(4)
    expect(s.activation).toMatchObject({ origin: { x: 0, y: 2 }, freeBudget: 1, energyBudget: 4 })
    // Stepping back to the start square is no longer free: 1 free + 1 EN.
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 0 })
    expect(unit(s, EAGLE)).toMatchObject({ pos: { x: 0, y: 0 }, freeMoveRemaining: 0, energy: 3 })
    expect(reachableFor(s, EAGLE).has('0,3')).toBe(false)
  })

  it('acting before moving keeps the free movement', () => {
    let s = placeAt(playing(), [WOLFFE, 0, 1])
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, makeCtx({ rng: sequenceRng([0, 0]) }))
    s = ok(s, { type: 'resolveRoll' })
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 2, y: 1 })
    expect(unit(s, EAGLE)).toMatchObject({ freeMoveRemaining: 1, energy: 4 })
  })

  it('a Slowed unit gets no free movement after acting either', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 1]), EAGLE, { statuses: { slow: 1 } })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, makeCtx({ rng: sequenceRng([0, 0]) }))
    s = ok(s, { type: 'resolveRoll' })
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 1, y: 1 })
    expect(unit(s, EAGLE).energy).toBe(3)
  })

  it('rejects moves beyond the budget and moves onto allies', () => {
    const s = playing()
    // free 3 + 6 energy = 9 squares
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 10 }).ok).toBe(false)
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 1, y: 0 }).ok).toBe(false)
    expect(reachableFor(s, EAGLE).has('0,9')).toBe(true)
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
    expect(at(0, 3)).toMatchObject({ cost: 3, energyCost: 0, free: true })
    expect(at(0, 4)).toMatchObject({ cost: 4, energyCost: 1, free: false })
  })
})

describe('abilities', () => {
  it('spends energy, begins the activation and rolls with the injected RNG', () => {
    // Eagle basic-attack: melee 2 dice, 2 energy. 0.99 -> 6 (crit), 0.0 -> 1 (miss vs Wolffe's Defense 3).
    const s0 = placeAt(playing(), [WOLFFE, 0, 2])
    const s = ok(s0, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, makeCtx({ rng: sequenceRng([0.99, 0.0]) }))
    expect(unit(s, EAGLE).energy).toBe(4)
    expect(s.activation).toMatchObject({ unitId: EAGLE, abilityEnergySpent: 2 })
    expect(s.lastRoll).toMatchObject({ faces: [6, 1], hits: 1, damage: 1, crits: [0], formula: '2d6', energySpent: 2, defense: 3, pending: true })
  })

  it('ability energy reduces the movement energy budget for the activation', () => {
    let s = placeAt(playing(), [WOLFFE, 1, 1])
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE })
    s = ok(s, { type: 'resolveRoll' })
    // budget now 3 free + (6 - 2) energy = 7
    expect(reachableFor(s, EAGLE).has('0,7')).toBe(true)
    expect(reachableFor(s, EAGLE).has('0,8')).toBe(false)
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 7 })
    expect(unit(s, EAGLE)).toMatchObject({ energy: 0, freeMoveRemaining: 0 })
  })

  it('heal abilities count successes above the heal threshold and heal the target', () => {
    // Divinity grace: heal, 3 dice, 4 energy. 0.5 -> 4, 0.2 -> 2 (threshold 2 => one success)
    let s = patchUnit(playing(), JACK, { hp: 3 })
    s = ok(s, { type: 'useAbility', unitId: DIVINITY, abilityId: 'grace', targetUnitId: JACK }, makeCtx({ rng: sequenceRng([0.5, 0.2, 0.2]) }))
    expect(s.lastRoll).toMatchObject({ kind: 'heal', faces: [4, 2, 2], hits: 1, damage: 1, pending: true })
    expect(unit(s, DIVINITY).energy).toBe(2)
    const res = apply(s, { type: 'resolveRoll' })
    expect(res.ok).toBe(true)
    expect(unit(res.state, JACK).hp).toBe(4)
    expect(res.events).toContainEqual({ type: 'unitHealed', unitId: JACK, sourceUnitId: DIVINITY, amount: 1, hp: 4 })
  })

  it('rejects abilities the unit cannot afford, and unknown abilities', () => {
    let s = placeAt(playing(), [WOLFFE, 0, 2])
    s = ok(s, { type: 'adjustStat', unitId: EAGLE, stat: 'energy', delta: -5 })
    const res = apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE })
    expect(res.ok).toBe(false)
    expect(res.state.log[0].text).toMatch(/Not enough energy for .* \(need 2\)/)
    expect(res.state.activation).toBeNull()
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'nope' }).ok).toBe(false)
  })

  it('rollAttack rolls without spending energy or targeting', () => {
    const s = ok(playing(), { type: 'rollAttack', unitId: EAGLE, dice: 3, modifier: 1 })
    expect(s.lastRoll?.faces).toHaveLength(3)
    expect(s.lastRoll?.formula).toBe('3d6+1')
    expect(s.lastRoll?.pending).toBe(false)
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
    expect(last.events).toContainEqual({ type: 'activationEnded', unitId: 'B-siphon-2', nextSeat: 'B', newRound: true })
    s = last.state
    expect(s.round).toBe(2)
    // Players alternate who starts each round: A started round 1, so B starts round 2.
    expect(s.activeSeat).toBe('B')
    expect(last.events).toContainEqual({ type: 'roundStarted', round: 2, startingSeat: 'B' })
    for (const u of s.units) {
      // Eagle's passive: allies within Range 3 of her get +1 Energy for the round.
      const eagleAura = u.seat === 'A' && u.id !== EAGLE ? 1 : 0
      expect(u).toMatchObject({ activated: false, energy: u.maxEnergy + eagleAura, freeMoveRemaining: freeMovementFor(u) })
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
    s = ok(s, { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: -99 })
    for (const id of ['B-blaze-1', 'B-siphon-2']) s = patchUnit(s, id, { activated: true })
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
    expect(unit(s, EAGLE)).toMatchObject({ activated: false, energy: 6, freeMoveRemaining: 3 })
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
      s = placeControlPoints(lockedNoTerrain(s), ctx)
      s = placeAt(s, [WOLFFE, 2, 2])
      return ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'soaring-strike', targetUnitId: WOLFFE }, ctx)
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
    const s = ok(placeAt(playing(), [WOLFFE, 0, 2]), { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE })
    expect(JSON.parse(JSON.stringify(s))).toEqual(s)
  })
})

// ---------------------------------------------------------------------------
// Rules enforcement

/** End activations (first ready unit of the active seat) until the round rolls over or the game ends. */
function finishRound(s: MatchState): { state: MatchState; events: ApplyResult['events'] } {
  const round = s.round
  const events: ApplyResult['events'] = []
  while (s.status === 'playing' && s.round === round) {
    const next = s.units.find((u) => u.seat === s.activeSeat && !u.activated && !u.downed)
    const res = apply(s, { type: 'endActivation', unitId: next?.id ?? null })
    if (!res.ok) throw new Error(`endActivation rejected: ${res.error}`)
    events.push(...res.events)
    s = res.state
  }
  return { state: s, events }
}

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
    const s = rollFor(ok(newLobby(), { type: 'setPlayMode', playMode: 'online' }), 6, 1)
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
    expect(apply(playing(), { type: 'placeBuilding', x: 8, y: 8, entrance: 'S' }).ok).toBe(false)
    expect(apply(inSetup(), { type: 'moveUnit', unitId: EAGLE, x: 0, y: 2 }).ok).toBe(false)
    expect(apply(inSetup(), { type: 'adjustStat', unitId: EAGLE, stat: 'hp', delta: -1 }).ok).toBe(false)
    expect(apply(lobby(), { type: 'drawEpic', seat: 'A' }).ok).toBe(false)
  })

  it('players can only draw Epic Cards for their own seat', () => {
    expect(apply(playing(), { type: 'drawEpic', seat: 'B' }, makeCtx({ actor: 'A' })).ok).toBe(false)
    expect(apply(playing(), { type: 'drawEpic', seat: 'B' }, makeCtx({ actor: 'B' })).ok).toBe(true)
  })

  it('online, players only adjust their own units', () => {
    const s = online(playing())
    const asB = makeCtx({ actor: 'B' })
    expect(apply(s, { type: 'adjustStat', unitId: EAGLE, stat: 'hp', delta: -1 }, asB).ok).toBe(false)
    expect(apply(s, { type: 'toggleStatus', unitId: EAGLE, status: 'bleed' }, asB).ok).toBe(false)
    expect(apply(s, { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: -1 }, asB).ok).toBe(true)
    // Local hotseat keeps the manual trackers unrestricted.
    expect(apply(playing(), { type: 'adjustStat', unitId: EAGLE, stat: 'hp', delta: -1 }, asB).ok).toBe(true)
  })
})

describe('targeted abilities', () => {
  const attack = (targetUnitId: string | null, abilityId = 'basic-attack', unitId = EAGLE): MatchAction => ({
    type: 'useAbility',
    unitId,
    abilityId,
    targetUnitId,
  })

  it('requires a target for attack and heal abilities', () => {
    const res = apply(playing(), attack(null))
    expect(res.ok).toBe(false)
    expect(res.state.log[0].text).toBe('Choose a target for BASIC ATTACK.')
    expect(res.state.activation).toBeNull()
  })

  it('rejects targets out of range (range 0 = adjacent) without spending energy', () => {
    // Eagle basic attack reaches 0–2: adjacent, or up to 2 squares between the bases.
    expect(apply(placeAt(playing(), [WOLFFE, 0, 3]), attack(WOLFFE)).ok).toBe(true) // 2 squares between
    const res = apply(placeAt(playing(), [WOLFFE, 0, 4]), attack(WOLFFE))
    expect(res.ok).toBe(false)
    expect(res.state.log[0].text).toBe('Wolffe is out of range (range 3; BASIC ATTACK reaches 0–2).')
    expect(unit(res.state, EAGLE).energy).toBe(6)
    expect(res.state.activation).toBeNull()
    // Diagonals alternate 1, 2: (0,0) -> (2,2) is distance 3, range 2.
    expect(apply(placeAt(playing(), [WOLFFE, 2, 2]), attack(WOLFFE)).ok).toBe(true)
    expect(apply(placeAt(playing(), [WOLFFE, 3, 3]), attack(WOLFFE)).ok).toBe(false)
  })

  it('respects a minimum range', () => {
    // Wolffe sniper-shot: range 3–7.
    let s = ok(playing(), { type: 'endActivation', unitId: EAGLE })
    s = placeAt(s, [WOLFFE, 5, 0])
    expect(apply(s, attack(DIVINITY, 'sniper-shot', WOLFFE)).state.log[0].text).toMatch(/out of range \(range 2; SNIPER SHOT reaches 3–7\)/)
  })

  it('needs Line of Sight to enemies: units and building walls block it', () => {
    // Divinity (2,0) basic attack range 0–3 at Wolffe (2,4) with Mountain Jack in between.
    let s = placeAt(playing(), [JACK, 2, 2], [WOLFFE, 2, 4])
    let res = apply(s, attack(WOLFFE, 'basic-attack', DIVINITY))
    expect(res.ok).toBe(false)
    expect(res.state.log[0].text).toBe('No line of sight to Wolffe.')
    s = placeAt(s, [JACK, 3, 2])
    expect(apply(s, attack(WOLFFE, 'basic-attack', DIVINITY)).ok).toBe(true)

    // Wolffe inside building b1 (8..10, door south at (9,10)); Divinity north of the wall.
    s = placeAt(playing(), [DIVINITY, 9, 6], [WOLFFE, 9, 9])
    res = apply(s, attack(WOLFFE, 'basic-attack', DIVINITY))
    expect(res.state.log[0].text).toBe('No line of sight to Wolffe.')
    // Through the doorway from the south it is fine.
    s = placeAt(playing(), [DIVINITY, 9, 12], [WOLFFE, 9, 9])
    expect(apply(s, attack(WOLFFE, 'basic-attack', DIVINITY)).ok).toBe(true)
  })

  it('allies can be targeted without Line of Sight (the rule names enemies)', () => {
    let s = placeAt(playing(), [DIVINITY, 9, 6], [JACK, 9, 9])
    s = patchUnit(s, JACK, { hp: 3 })
    expect(apply(s, attack(JACK, 'grace', DIVINITY)).ok).toBe(true)
  })

  it('cannot target itself, Downed units, or units with Stealth', () => {
    let s = placeAt(playing(), [WOLFFE, 0, 2])
    expect(apply(s, attack(EAGLE)).state.log[0].text).toBe('A unit cannot target itself.')
    s = patchUnit(s, WOLFFE, { statuses: { stealth: 1 } })
    expect(apply(s, attack(WOLFFE)).state.log[0].text).toBe('Wolffe has Stealth and cannot be targeted by attacks.')
    s = patchUnit(s, WOLFFE, { statuses: {}, hp: 0, downed: true })
    expect(apply(s, attack(WOLFFE)).state.log[0].text).toBe('Wolffe is Downed.')
  })

  it('attacking removes the attacker\'s Stealth', () => {
    const s = ok(patchUnit(placeAt(playing(), [WOLFFE, 0, 2]), EAGLE, { statuses: { stealth: 1 } }), attack(WOLFFE))
    expect(unit(s, EAGLE).statuses.stealth).toBeUndefined()
  })

  it('uses the target\'s Defense, spends its Shield for +1, and subtracts Armor', () => {
    // Faces 5, 5. Wolffe Defense 3 -> 2 hits. With a Shield, Defense 4 -> still 2 hits (5 > 4).
    const fives = () => makeCtx({ rng: sequenceRng([0.7, 0.7]) })
    let s = ok(placeAt(playing(), [WOLFFE, 0, 2]), attack(WOLFFE), fives())
    expect(s.lastRoll).toMatchObject({ faces: [5, 5], defense: 3, hits: 2, damage: 2 })

    // Faces 4, 4 vs Shielded Wolffe: Defense 4 -> 0 hits; the Shield is spent.
    const fours = () => makeCtx({ rng: sequenceRng([0.55, 0.55]) })
    s = ok(patchUnit(placeAt(playing(), [WOLFFE, 0, 2]), WOLFFE, { statuses: { shield: 1 } }), attack(WOLFFE), fours())
    expect(s.lastRoll).toMatchObject({ faces: [], awaitingShield: [WOLFFE] })
    s = ok(s, { type: 'chooseShield', unitId: WOLFFE, spend: true }, fours())
    expect(s.lastRoll).toMatchObject({ faces: [4, 4], defense: 4, hits: 0, damage: 0 })
    expect(unit(s, WOLFFE).statuses.shield).toBeUndefined()

    // Mountain Jack has ARMOR: 1 in its passive. Two crits = 2 hits - 1 armor = 1 damage.
    s = ok(placeAt(playing(), [JACK, 0, 2]), attack(JACK), makeCtx({ rng: sequenceRng([0.99, 0.99]) }))
    expect(s.lastRoll).toMatchObject({ faces: [6, 6], defense: 4, armor: 1, hits: 2, damage: 1 })
  })

  it('applies damage on resolve, downs the target and awards its points', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 2]), WOLFFE, { hp: 1 })
    s = { ...s, epics: { ...s.epics, B: { deck: ['forward'], hand: [], discard: [] } } }
    s = ok(s, attack(WOLFFE), makeCtx({ rng: sequenceRng([0.99, 0.0]) }))
    expect(unit(s, WOLFFE).hp).toBe(1) // pending until resolved (rerolls allowed)
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 0, y: 1 }).ok).toBe(false)
    expect(apply(s, { type: 'endActivation' }).ok).toBe(false)
    const res = apply(s, { type: 'resolveRoll' })
    expect(res.ok).toBe(true)
    expect(unit(res.state, WOLFFE)).toMatchObject({ hp: 0, downed: true, eliminationScored: true })
    expect(res.state.scores.A).toBe(130)
    expect(res.state.epics.B.hand).toEqual(['forward'])
    expect(res.events).toContainEqual({ type: 'unitDamaged', unitId: WOLFFE, sourceUnitId: EAGLE, damage: 1, hp: 0, cause: 'attack' })
    expect(res.events).toContainEqual({ type: 'unitDowned', unitId: WOLFFE, scoringSeat: 'A', points: 130 })
    expect(res.state.lastRoll?.pending).toBe(false)
  })

  it('heals never exceed max HP', () => {
    let s = patchUnit(playing(), JACK, { hp: 6 })
    s = ok(s, attack(JACK, 'grace', DIVINITY), makeCtx({ rng: sequenceRng([0.99, 0.99]) }))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, JACK).hp).toBe(7)
  })

  it('resolves immediately when the attacker cannot afford a reroll', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 2]), EAGLE, { energy: 2 })
    s = ok(s, attack(WOLFFE), makeCtx({ rng: sequenceRng([0.99, 0.99]) }))
    expect(s.lastRoll?.pending).toBe(false)
    expect(unit(s, WOLFFE).hp).toBe(2)
  })

  it('rerolls chosen dice for 1 Energy each, then resolves', () => {
    let s = ok(placeAt(playing(), [WOLFFE, 0, 2]), attack(WOLFFE), makeCtx({ rng: sequenceRng([0.0, 0.0]) }))
    expect(s.lastRoll).toMatchObject({ faces: [1, 1], damage: 0, pending: true })
    const res = apply(s, { type: 'rerollDice', indices: [1, 1] }, makeCtx({ rng: sequenceRng([0.99]) }))
    expect(res.ok).toBe(true)
    s = res.state
    expect(s.lastRoll).toMatchObject({ faces: [1, 6], damage: 1, crits: [1], rerolls: 1, energySpent: 3, pending: true })
    expect(unit(s, EAGLE).energy).toBe(3)
    expect(s.activation?.abilityEnergySpent).toBe(3)
    expect(apply(s, { type: 'rerollDice', indices: [5] }).ok).toBe(false)
    expect(apply(s, { type: 'rerollDice', indices: [0, 1, 0] }, makeCtx({ actor: 'B' })).ok).toBe(false)
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, WOLFFE).hp).toBe(3)
    expect(apply(s, { type: 'rerollDice', indices: [0] }).ok).toBe(false)
  })

  it('lists valid targets with reasons for the UI', () => {
    const s = placeAt(playing(), [WOLFFE, 0, 2])
    const targets = abilityTargets(s, EAGLE, 'basic-attack')
    expect(targets.find((t) => t.unitId === WOLFFE)?.reason).toBeNull()
    expect(targets.find((t) => t.unitId === 'B-blaze-1')?.reason).toMatch(/out of range/)
    expect(abilityTargets(s, EAGLE, 'nope')).toEqual([])
  })

  it('Defend spends 2 Energy for a Shield and ends the activation', () => {
    const res = apply(playing(), { type: 'defend', unitId: EAGLE })
    expect(res.ok).toBe(true)
    expect(unit(res.state, EAGLE)).toMatchObject({ energy: 4, activated: true, statuses: { shield: 1 } })
    expect(res.state.activeSeat).toBe('B')
  })
})

describe('downed units score once', () => {
  it('raising and downing a unit again does not award its points twice', () => {
    let s = ok(playing(), { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: -10 })
    expect(s.scores.A).toBe(130)
    s = ok(s, { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: 1 })
    expect(unit(s, WOLFFE)).toMatchObject({ hp: 1, downed: false })
    const res = apply(s, { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: -1 })
    expect(res.state.scores.A).toBe(130)
    expect(unit(res.state, WOLFFE).downed).toBe(true)
    expect(res.events).toContainEqual({ type: 'unitDowned', unitId: WOLFFE, scoringSeat: 'A', points: 0 })
  })

  it('an attack downing a previously raised unit does not re-score either', () => {
    let s = ok(playing(), { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: -10 })
    s = ok(s, { type: 'adjustStat', unitId: WOLFFE, stat: 'hp', delta: 1 })
    s = placeAt(s, [WOLFFE, 0, 2])
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, makeCtx({ rng: sequenceRng([0.99, 0.99]) }))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, WOLFFE).downed).toBe(true)
    expect(s.scores.A).toBe(130)
  })

  it('stacking statuses hold several tokens; others are capped at 1', () => {
    let s = ok(playing(), { type: 'adjustStatus', unitId: EAGLE, status: 'bleed', delta: 1 })
    s = ok(s, { type: 'adjustStatus', unitId: EAGLE, status: 'bleed', delta: 2 })
    expect(unit(s, EAGLE).statuses.bleed).toBe(3)
    s = ok(s, { type: 'adjustStatus', unitId: EAGLE, status: 'bleed', delta: -1 })
    expect(unit(s, EAGLE).statuses.bleed).toBe(2)
    s = ok(s, { type: 'adjustStatus', unitId: EAGLE, status: 'heat', delta: 6 })
    expect(unit(s, EAGLE).statuses.heat).toBe(6)
    s = ok(s, { type: 'adjustStatus', unitId: EAGLE, status: 'shield', delta: 1 })
    expect(apply(s, { type: 'adjustStatus', unitId: EAGLE, status: 'shield', delta: 1 }).ok).toBe(false)
    s = ok(s, { type: 'adjustStatus', unitId: EAGLE, status: 'bleed', delta: -5 })
    expect(unit(s, EAGLE).statuses.bleed).toBeUndefined()
    expect(apply(s, { type: 'adjustStatus', unitId: JACK, status: 'bleed', delta: 1 }).ok).toBe(false)
    s = ok(s, { type: 'adjustStatus', unitId: EAGLE, status: 'stunned', delta: 1 })
    expect(unit(s, EAGLE).energy).toBe(0)
  })

  it('stacked Bleed deals 1 damage per token in Recovery', () => {
    let s = ok(playing(), { type: 'adjustStatus', unitId: EAGLE, status: 'bleed', delta: 2 })
    const { state } = finishRound(s)
    expect(unit(state, EAGLE)).toMatchObject({ hp: 3, statuses: { bleed: 1 } })
  })

  it('manual stats respect Stunned and Immune', () => {
    let s = ok(playing(), { type: 'toggleStatus', unitId: EAGLE, status: 'stunned' })
    expect(unit(s, EAGLE).energy).toBe(0)
    expect(apply(s, { type: 'adjustStat', unitId: EAGLE, stat: 'energy', delta: 1 }).ok).toBe(false)
    const res = apply(s, { type: 'toggleStatus', unitId: JACK, status: 'bleed' })
    expect(res.ok).toBe(false)
    expect(res.state.log[0].text).toBe('Mountain Jack is immune to bleed.')
  })
})

describe('recovery phase', () => {
  it('bleeds, refreshes, removes one of each status and emits an event', () => {
    let s = playing()
    s = patchUnit(s, EAGLE, { statuses: { bleed: 2, stunned: 1, shield: 1 }, exhausted: ['soaring-strike'] })
    s = patchUnit(s, JACK, { statuses: { bleed: 1 } }) // immune to bleed (passive)
    s = patchUnit(s, DIVINITY, { statuses: { slow: 1 } })
    const { state, events } = finishRound(s)
    expect(state.round).toBe(2)
    expect(state.phase).toBe('action')
    expect(unit(state, EAGLE)).toMatchObject({ hp: 3, energy: 0, exhausted: [], activated: false, statuses: { bleed: 1, shield: 1 } })
    expect(unit(state, EAGLE).freeMoveRemaining).toBe(3)
    expect(unit(state, JACK).hp).toBe(7)
    expect(unit(state, DIVINITY).statuses).toEqual({})
    expect(events).toContainEqual({ type: 'recoveryResolved', round: 1, bleed: [{ unitId: EAGLE, damage: 2, downed: false }], objectiveTokens: { A: 0, B: 0 } })
    expect(state.log.map((l) => l.text)).toContain('Eagle bleeds for 2 (3/5 HP).')
  })

  it('slowed units get no free movement', () => {
    const s = patchUnit(playing(), EAGLE, { statuses: { slow: 1 } })
    expect(reachableFor(s, EAGLE).has('0,6')).toBe(true) // 6 energy
    expect(reachableFor(s, EAGLE).has('0,7')).toBe(false)
  })

  it('a unit downed by Bleed scores for the opponent', () => {
    const s = patchUnit(playing(), WOLFFE, { hp: 1, statuses: { bleed: 1 } })
    const { state, events } = finishRound(s)
    expect(unit(state, WOLFFE)).toMatchObject({ hp: 0, downed: true })
    expect(state.scores.A).toBe(130)
    expect(events).toContainEqual({ type: 'unitDowned', unitId: WOLFFE, scoringSeat: 'A', points: 130 })
  })
})

describe('control point scenario', () => {
  it('places 3 objective tokens in building centers at setup', () => {
    const s = playing()
    expect(s.objectives).toEqual([
      { id: 'obj-1', buildingId: 'b1', x: 9, y: 9 },
      { id: 'obj-2', buildingId: 'b2', x: 14, y: 9 },
      { id: 'obj-3', buildingId: 'b3', x: 9, y: 14 },
    ])
  })

  it('awards a token (50 pts) per controlled objective building at the end of each Refresh Phase', () => {
    let s = placeAt(playing(), [EAGLE, 9, 9], [JACK, 14, 8], [WOLFFE, 15, 10], [DIVINITY, 13, 13])
    // b1: Eagle alone -> A. b2: Jack and Wolffe -> contested. b4 (13,13) has no objective.
    const { state, events } = finishRound(s)
    expect(state.objectiveTokens).toEqual({ A: 1, B: 0 })
    expect(state.scores).toEqual({ A: 50, B: 0 })
    expect(events.find((e) => e.type === 'recoveryResolved')).toMatchObject({ objectiveTokens: { A: 1, B: 0 } })
    s = finishRound(state).state
    expect(s.scores.A).toBe(100)
  })
})

describe('end of game', () => {
  it('ends after the last round with the higher score winning, and rejects further actions', () => {
    let s = placeAt(playing(), [EAGLE, 9, 9])
    const events: ApplyResult['events'] = []
    for (let r = 0; r < gameConstants.maxRounds; r++) {
      const out = finishRound(s)
      s = out.state
      events.push(...out.events)
    }
    expect(s.status).toBe('finished')
    expect(s.round).toBe(gameConstants.maxRounds)
    expect(s).toMatchObject({ winner: 'A', endReason: 'rounds', scores: { A: 50 * gameConstants.maxRounds, B: 0 } })
    expect(events).toContainEqual({ type: 'matchFinished', winner: 'A', reason: 'rounds', scores: { A: 400, B: 0 } })
    expect(apply(s, { type: 'moveUnit', unitId: EAGLE, x: 9, y: 8 })).toMatchObject({ ok: false, error: 'The match is over.' })
    expect(apply(s, { type: 'adjustStat', unitId: EAGLE, stat: 'hp', delta: -1 }).ok).toBe(false)
  })

  it('is a draw on equal scores', () => {
    let s = playing()
    for (let r = 0; r < gameConstants.maxRounds; r++) s = finishRound(s).state
    expect(s).toMatchObject({ status: 'finished', winner: 'draw' })
  })

  it('ends immediately when a team is wiped out', () => {
    let s = playing()
    s = ok(s, { type: 'adjustStat', unitId: 'B-blaze-1', stat: 'hp', delta: -99 })
    s = ok(s, { type: 'adjustStat', unitId: 'B-siphon-2', stat: 'hp', delta: -99 })
    s = patchUnit(placeAt(s, [WOLFFE, 0, 2]), WOLFFE, { hp: 1 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, makeCtx({ rng: sequenceRng([0.99, 0.99]) }))
    const res = apply(s, { type: 'resolveRoll' })
    expect(res.state).toMatchObject({ status: 'finished', winner: 'A', endReason: 'wipeout', activation: null })
    expect(res.events).toContainEqual({ type: 'matchFinished', winner: 'A', reason: 'wipeout', scores: { A: 390, B: 0 } })
  })

  it('round 1 starts with the scenario starting player and alternates after', () => {
    const s = playing()
    expect(s.activeSeat).toBe('A')
    expect(finishRound(s).state.activeSeat).toBe('B')
    expect(finishRound(finishRound(s).state).state.activeSeat).toBe('A')
  })
})

describe('movement bonuses', () => {
  const base = { upgradeIds: [] as string[], statuses: {} }
  it('reads +X MOVEMENT from passives and upgrades', () => {
    expect(freeMovementFor({ ...base, characterId: 'eagle' })).toBe(3)
    expect(freeMovementFor({ ...base, characterId: 'glaciera' })).toBe(3)
    expect(freeMovementFor({ ...base, characterId: 'wolffe' })).toBe(2)
    expect(freeMovementFor({ ...base, characterId: 'reaper', upgradeIds: ['cardio-training'] })).toBe(3)
  })

  it('counts a status-conditional bonus only while the unit has that status', () => {
    expect(freeMovementFor({ ...base, characterId: 'starlight-defender' })).toBe(2)
    expect(freeMovementFor({ ...base, characterId: 'starlight-defender', statuses: { stealth: 1 } })).toBe(3)
  })

  it('Slow still removes free movement', () => {
    const s = patchUnit(playing(), EAGLE, { statuses: { slow: 1 } })
    const cells = reachCellsFor(s, EAGLE)
    expect(cells.find((c) => c.x === 0 && c.y === 1)).toMatchObject({ energyCost: 1, free: false })
  })
})

describe('scenarios', () => {
  const online = (st: MatchState): MatchState => ({ ...st, playMode: 'online' })
  const setupWith = (scenarioId: string) => ok(inSetup(), { type: 'setScenario', scenarioId })

  it('Player B chooses the scenario during setup', () => {
    const s = online(inSetup())
    expect(apply(s, { type: 'setScenario', scenarioId: 'bomb-threat' }, makeCtx({ actor: 'A' })).ok).toBe(false)
    const res = apply(s, { type: 'setScenario', scenarioId: 'bomb-threat' }, makeCtx({ actor: 'B' }))
    expect(res.ok && res.state.scenarioId).toBe('bomb-threat')
    expect(apply(s, { type: 'setScenario', scenarioId: 'nope' }).ok).toBe(false)
  })

  it('Control Point: B, A, B place tokens at building centers; one per building', () => {
    let s = lockedNoTerrain()
    expect(s).toMatchObject({ status: 'setup', setupStep: 'objectives', setupSeat: 'B' })
    expect(apply(s, { type: 'placeBuilding', x: 9, y: 8, entrance: 'S' }).ok).toBe(false)
    expect(apply(s, { type: 'placeObjective', x: 8, y: 8 }, makeCtx({ actor: 'A' })).ok).toBe(false)
    expect(apply(s, { type: 'placeObjective', x: 0, y: 0 }).ok).toBe(false)
    s = ok(s, { type: 'placeObjective', x: 8, y: 8 })
    expect(s.objectives[0]).toMatchObject({ buildingId: 'b1', x: 9, y: 9 })
    expect(s.setupSeat).toBe('A')
    expect(apply(s, { type: 'placeObjective', x: 10, y: 10 }).ok).toBe(false)
    s = ok(s, { type: 'placeObjective', x: 15, y: 15 })
    s = ok(s, { type: 'placeObjective', x: 13, y: 8 })
    expect(s.setupStep).toBe('deploy')
    s = deployDefaults(s)
    expect(s.status).toBe('playing')
    expect(s.setupStep).toBeUndefined()
    expect(s.objectives.map((o) => o.buildingId)).toEqual(['b1', 'b4', 'b2'])
  })

  it('Bomb Threat: the Villain player places one token in each building, then Villains start', () => {
    let s = lockedNoTerrain(setupWith('bomb-threat'))
    expect(s.setupSeat).toBe('B') // Sample villains are seat B
    for (const [x, y] of [[8, 8], [13, 8], [8, 13], [14, 14]]) s = ok(s, { type: 'placeObjective', x, y })
    s = deployDefaults(s)
    expect(s.status).toBe('playing')
    expect(s.objectives).toHaveLength(4)
    expect(s.objectives[3]).toMatchObject({ x: 14, y: 14 })
    expect(s.activeSeat).toBe('B')
  })

  function bombThreatPlaying(): MatchState {
    let s = lockedNoTerrain(setupWith('bomb-threat'))
    for (const [x, y] of [[8, 8], [13, 8], [8, 13], [14, 14]]) s = ok(s, { type: 'placeObjective', x, y })
    return deployDefaults(s)
  }

  it('Objective Action: 2 Energy to claim a token in Range 1; it follows the carrier', () => {
    let s = placeAt(bombThreatPlaying(), ['B-wolffe-0', 9, 9])
    expect(apply(s, { type: 'objectiveAction', unitId: 'B-wolffe-0', objectiveId: 'obj-2' }).ok).toBe(false) // out of range
    s = ok(s, { type: 'objectiveAction', unitId: 'B-wolffe-0', objectiveId: 'obj-1' })
    expect(unit(s, 'B-wolffe-0').energy).toBe(unit(bombThreatPlaying(), 'B-wolffe-0').energy - 2)
    expect(s.objectives[0]).toMatchObject({ carrierUnitId: 'B-wolffe-0' })
    s = ok(s, { type: 'moveUnit', unitId: 'B-wolffe-0', x: 9, y: 10 })
    expect(s.objectives[0]).toMatchObject({ x: 9, y: 10 })
  })

  it('a Downed carrier drops its token; its player may place it within Range 1', () => {
    let s = placeAt(bombThreatPlaying(), ['B-wolffe-0', 9, 9])
    s = ok(s, { type: 'objectiveAction', unitId: 'B-wolffe-0', objectiveId: 'obj-1' })
    const res = apply(s, { type: 'adjustStat', unitId: 'B-wolffe-0', stat: 'hp', delta: -20 })
    expect(res.events).toContainEqual({ type: 'objectiveDropped', objectiveId: 'obj-1', unitId: 'B-wolffe-0' })
    s = res.state
    expect(s.objectives[0]).toMatchObject({ carrierUnitId: null, x: 9, y: 9 })
    expect(s.pendingDrops).toEqual([{ objectiveId: 'obj-1', seat: 'B', from: { x: 9, y: 9 } }])
    expect(apply(s, { type: 'dropObjective', objectiveId: 'obj-1', x: 9, y: 12 }).ok).toBe(false)
    expect(apply(online(s), { type: 'dropObjective', objectiveId: 'obj-1', x: 9, y: 11 }, makeCtx({ actor: 'A' })).ok).toBe(false)
    s = ok(s, { type: 'dropObjective', objectiveId: 'obj-1', x: 9, y: 11 })
    expect(s.objectives[0]).toMatchObject({ x: 9, y: 11 })
    expect(s.pendingDrops).toEqual([])
  })

  it('Bomb Threat scores at the end: inside a building for Villains, outside for Heroes', () => {
    let s = placeAt(bombThreatPlaying(), ['B-wolffe-0', 9, 9])
    s = ok(s, { type: 'objectiveAction', unitId: 'B-wolffe-0', objectiveId: 'obj-1' })
    s = ok(s, { type: 'moveUnit', unitId: 'B-wolffe-0', x: 9, y: 11 }) // out the south doorway
    s = { ...s, round: gameConstants.maxRounds }
    const { state } = finishRound(s)
    expect(state.status).toBe('finished')
    expect(state.objectiveTokens).toEqual({ A: 1, B: 3 })
    expect(state.scores).toEqual({ A: 100, B: 300 })
    expect(state.winner).toBe('B')
  })

  it('Special Target: each player marks one of their units; downing it scores 300 for the other', () => {
    let s = lockedNoTerrain(setupWith('special-target'))
    expect(s.setupSeat).toBe('A')
    expect(apply(s, { type: 'placeObjective', unitId: 'B-wolffe-0' }).ok).toBe(false)
    s = ok(s, { type: 'placeObjective', unitId: EAGLE })
    s = ok(s, { type: 'placeObjective', unitId: 'B-wolffe-0' })
    s = deployDefaults(s)
    expect(s.status).toBe('playing')
    expect(s.objectives.map((o) => o.carrierUnitId)).toEqual([EAGLE, 'B-wolffe-0'])
    const res = apply(s, { type: 'adjustStat', unitId: 'B-wolffe-0', stat: 'hp', delta: -20 })
    expect(res.events).toContainEqual({ type: 'objectiveScored', objectiveId: 'obj-2', seat: 'A', points: 300 })
    expect(res.state.objectives).toHaveLength(1)
    expect(res.state.objectiveTokens.A).toBe(1)
    expect(res.state.scores.A).toBe(130 + 300)
  })
})

describe('terrain', () => {
  it('players alternate placing terrain, A first, and may finish early', () => {
    let s = placeBuildings(inSetup())
    expect(s).toMatchObject({ setupStep: 'terrain', setupSeat: 'A' })
    expect(apply(online(s), { type: 'placeTerrain', x: 5, y: 12 }, makeCtx({ actor: 'B' })).ok).toBe(false)
    s = ok(s, { type: 'placeTerrain', x: 5, y: 12 })
    expect(s.setupSeat).toBe('B')
    s = ok(s, { type: 'finishTerrain' }) // B done
    expect(s.setupSeat).toBe('A')
    s = ok(s, { type: 'placeTerrain', x: 5, y: 13 }) // adjacent terrain is fine
    expect(s.setupSeat).toBe('A')
    s = ok(s, { type: 'finishTerrain' })
    expect(s.setupStep).toBe('objectives')
    expect(s.terrain).toEqual([
      { id: 't-1', x: 5, y: 12, height: 1, owner: 'A' },
      { id: 't-2', x: 5, y: 13, height: 1, owner: 'A' },
    ])
  })

  const online = (st: MatchState): MatchState => ({ ...st, playMode: 'online' })

  it('rejects terrain near edges, starting zones, inside buildings and in front of entrances', () => {
    const s = placeBuildings(inSetup())
    for (const [x, y, why] of [
      [1, 12, /edge/],
      [4, 4, /starting zone/],
      [9, 9, /inside a building/],
      [9, 11, /entrance/], // b1's doorway faces south
    ] as const) {
      const res = apply(s, { type: 'placeTerrain', x, y })
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(why)
    }
    const once = ok(s, { type: 'placeTerrain', x: 5, y: 12 })
    expect(apply(ok(once, { type: 'placeTerrain', x: 18, y: 5 }), { type: 'placeTerrain', x: 5, y: 12 }).ok).toBe(false)
  })

  it('each player places at most TERRAIN_PER_PLAYER pieces, then the step ends', () => {
    let s = placeBuildings(inSetup())
    for (let i = 0; i < 6; i++) {
      s = ok(s, { type: 'placeTerrain', x: 5, y: 6 + i })
      s = ok(s, { type: 'placeTerrain', x: 18, y: 6 + i })
    }
    expect(s.setupStep).toBe('objectives')
    expect(s.terrain).toHaveLength(12)
  })

  function withTerrain(...cells: [number, number][]): MatchState {
    const s = playing()
    return { ...s, terrain: cells.map(([x, y], i) => ({ id: `t-${i}`, x, y, height: 1, owner: 'A' as const })) }
  }

  it('terrain blocks movement and Line of Sight; Flight units fly over and can land on top', () => {
    // Wall of terrain across column 3 from y 0..6.
    const cells: [number, number][] = Array.from({ length: 7 }, (_, y) => [3, y])
    let s = withTerrain(...cells)
    s = placeAt(s, [WOLFFE, 5, 0], [JACK, 0, 4])
    // Mountain Jack (no Flight) cannot cross; Eagle (Flight) can, and can stop on top.
    expect(reachableFor(s, EAGLE).has('3,0')).toBe(true)
    s = ok(s, { type: 'moveUnit', unitId: EAGLE, x: 3, y: 1 })
    expect(unit(s, EAGLE).pos).toEqual({ x: 3, y: 1, elev: 1 })
    // Melee from the top of terrain cannot reach a unit on the ground.
    const melee = apply(placeAt(s, [WOLFFE, 4, 1]), { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE })
    expect(melee.ok).toBe(false)
    expect(melee.error).toMatch(/elevation/)
  })

  it('a unit without Flight cannot move through terrain', () => {
    let s = withTerrain(...Array.from({ length: 7 }, (_, y): [number, number] => [3, y]))
    s = ok(s, { type: 'endActivation', unitId: EAGLE }) // B's turn
    s = ok(s, { type: 'endActivation', unitId: WOLFFE }) // A's turn again
    s = placeAt(s, [JACK, 2, 1])
    const reach = reachableFor(s, JACK)
    expect(reach.has('3,1')).toBe(false)
    expect(reach.has('4,1')).toBe(false)
  })

  it('terrain between attacker and target blocks Line of Sight', () => {
    const s = placeAt(withTerrain([1, 3]), [WOLFFE, 1, 5], [EAGLE, 1, 1])
    const res = apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'soaring-strike', targetUnitId: WOLFFE })
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/line of sight/i)
  })
})

describe('deployment', () => {
  const online = (st: MatchState): MatchState => ({ ...st, playMode: 'online' })
  function deploying(): MatchState {
    let s = lockedNoTerrain()
    for (const [x, y] of [[8, 8], [13, 8], [8, 13]]) s = ok(s, { type: 'placeObjective', x, y })
    return s
  }

  it('starts with units in the default corners and lets players use any unclaimed corner', () => {
    let s = deploying()
    expect(s.setupStep).toBe('deploy')
    s = ok(s, { type: 'deployUnit', unitId: EAGLE, x: 22, y: 1 }) // NE corner
    expect(unit(s, EAGLE).pos).toEqual({ x: 22, y: 1, elev: 0 })
    // B cannot enter a zone A has used (NW still has Jack and Divinity; NE now has Eagle).
    expect(apply(s, { type: 'deployUnit', unitId: WOLFFE, x: 23, y: 0 }).ok).toBe(false)
    expect(apply(s, { type: 'deployUnit', unitId: WOLFFE, x: 2, y: 2 }).ok).toBe(false)
    s = ok(s, { type: 'deployUnit', unitId: WOLFFE, x: 0, y: 22 }) // SW corner is free
    expect(apply(s, { type: 'deployUnit', unitId: EAGLE, x: 12, y: 12 }).ok).toBe(false) // not a zone
  })

  it('moving onto an ally swaps them; only your own units; both must finish', () => {
    let s = deploying()
    const jack = unit(s, JACK).pos
    s = ok(s, { type: 'deployUnit', unitId: EAGLE, x: jack.x, y: jack.y })
    expect(unit(s, JACK).pos).toEqual({ x: 0, y: 0, elev: 0 })
    expect(apply(online(s), { type: 'deployUnit', unitId: EAGLE, x: 1, y: 1 }, makeCtx({ actor: 'B' })).ok).toBe(false)
    expect(apply(online(s), { type: 'finishDeploy', seat: 'A' }, makeCtx({ actor: 'B' })).ok).toBe(false)
    s = ok(s, { type: 'finishDeploy', seat: 'A' })
    s = ok(s, { type: 'deployUnit', unitId: EAGLE, x: 2, y: 2 }) // moving again un-readies A
    expect(s.deployReady).toEqual([])
    s = ok(s, { type: 'finishDeploy', seat: 'B' })
    expect(s.status).toBe('setup')
    s = ok(s, { type: 'finishDeploy', seat: 'A' })
    expect(s.status).toBe('playing')
  })

  it('a Special Target token moves with its unit during deployment', () => {
    let s = lockedNoTerrain(ok(inSetup(), { type: 'setScenario', scenarioId: 'special-target' }))
    s = ok(s, { type: 'placeObjective', unitId: EAGLE })
    s = ok(s, { type: 'placeObjective', unitId: WOLFFE })
    s = ok(s, { type: 'deployUnit', unitId: EAGLE, x: 22, y: 2 })
    expect(s.objectives[0]).toMatchObject({ carrierUnitId: EAGLE, x: 22, y: 2 })
  })
})

describe('on-hit statuses', () => {
  // Seat A's Eagle swapped for Reaper (Basic Attack: melee, "TARGET GAINS +1 BLEED.").
  const reaperVs = (target: string) =>
    placeAt(patchUnit(playing(), EAGLE, { characterId: 'reaper' }), [target, 0, 1])
  const attack = (s: MatchState, target: string, rng: number[]) => {
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: target }, makeCtx({ rng: sequenceRng(rng) }))
    return s.lastRoll?.pending ? ok(s, { type: 'resolveRoll' }) : s
  }

  it('a hit applies the ability status to the target', () => {
    const s = attack(reaperVs(WOLFFE), WOLFFE, [0.99])
    expect(unit(s, WOLFFE).statuses.bleed).toBe(1)
  })

  it('a miss applies nothing', () => {
    const s = attack(reaperVs(WOLFFE), WOLFFE, [0])
    expect(unit(s, WOLFFE).statuses.bleed).toBeUndefined()
  })

  it('Immune targets are unaffected', () => {
    const s = attack(reaperVs(JACK), JACK, [0.99]) // Mountain Jack: IMMUNE: BLEED
    expect(unit(s, JACK).statuses.bleed).toBeUndefined()
  })

  it('Glaciera Slows on a hit', () => {
    let s = placeAt(patchUnit(playing(), EAGLE, { characterId: 'glaciera' }), [WOLFFE, 0, 3])
    s = attack(s, WOLFFE, [0.99, 0.99])
    expect(unit(s, WOLFFE).statuses.slow).toBe(1)
  })
})

describe('multi-target, Counter, Usage and Exhaust', () => {
  const BLAZE = 'B-blaze-1'
  const six = (n: number) => makeCtx({ rng: sequenceRng(Array(n).fill(0.99)) })
  const miss = (n: number) => makeCtx({ rng: sequenceRng(Array(n).fill(0)) })
  const withUpgrade = (s: MatchState, id: string, upgrade: string) => patchUnit(s, id, { upgradeIds: [upgrade] })

  it('Timber! rolls once against every enemy in range; the attacker picks who is Stunned', () => {
    let s = placeAt(playing(), [WOLFFE, 0, 1], [BLAZE, 2, 1])
    s = ok(s, { type: 'useAbility', unitId: JACK, abilityId: 'timber' }, six(3))
    expect(s.lastRoll?.targets?.map((t) => t.unitId).sort()).toEqual([BLAZE, WOLFFE].sort())
    expect(s.lastRoll?.pending).toBe(true)
    const noChoice = apply(s, { type: 'resolveRoll' })
    expect(noChoice.ok).toBe(false)
    expect(noChoice.error).toMatch(/stunned/i)
    s = ok(s, { type: 'resolveRoll', chosenUnitId: BLAZE })
    expect(unit(s, BLAZE).statuses.stunned).toBe(1)
    expect(unit(s, WOLFFE).statuses.stunned).toBeUndefined()
    expect(unit(s, WOLFFE).hp).toBeLessThan(unit(playing(), WOLFFE).hp)
    expect(unit(s, BLAZE).hp).toBeLessThan(unit(playing(), BLAZE).hp)
  })

  it('Timber! with one enemy in range resolves without a choice; with none it is refused', () => {
    expect(apply(playing(), { type: 'useAbility', unitId: JACK, abilityId: 'timber' }).ok).toBe(false)
    let s = placeAt(playing(), [WOLFFE, 1, 1])
    s = ok(s, { type: 'useAbility', unitId: JACK, abilityId: 'timber' }, six(3))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, WOLFFE).statuses.stunned).toBe(1)
  })

  it('Hammer Spin hits every unit in range, allies included, each against its own Defense', () => {
    let s = withUpgrade(placeAt(playing(), [WOLFFE, 0, 1]), EAGLE, 'hammer-spin')
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'hammer-spin' }, six(2))
    expect(s.lastRoll?.targets?.map((t) => t.unitId).sort()).toEqual([DIVINITY, JACK, WOLFFE].sort())
    // Mountain Jack has Armor 1.
    expect(s.lastRoll?.targets?.find((t) => t.unitId === JACK)).toMatchObject({ hits: 2, damage: 1 })
  })

  it('Scythe hits enemies only and a crit applies Bleed', () => {
    let s = withUpgrade(placeAt(playing(), [WOLFFE, 0, 1]), EAGLE, 'scythe')
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'scythe' }, makeCtx({ rng: sequenceRng([0.99, 0, 0]) }))
    expect(s.lastRoll?.targets?.map((t) => t.unitId)).toEqual([WOLFFE])
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, WOLFFE).statuses.bleed).toBe(1)
  })

  it('Burning Splash rolls a follow-up attack against units in range 1 of the target, and gains Heat', () => {
    let s = withUpgrade(placeAt(playing(), [WOLFFE, 0, 3], [BLAZE, 1, 4]), EAGLE, 'burning-splash')
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'burning-splash', targetUnitId: WOLFFE }, six(3))
    expect(unit(s, EAGLE).statuses.heat).toBe(1)
    s = ok(s, { type: 'resolveRoll' }, six(3))
    expect(s.lastRoll).toMatchObject({ followUp: 'splash', pending: true, targetUnitId: BLAZE })
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, BLAZE).hp).toBeLessThan(unit(playing(), BLAZE).hp)
    expect(s.lastRoll?.pending).toBe(false)
  })

  it('Counter: an attacked unit with COUNTER makes a free basic attack back', () => {
    // Wolffe becomes Reaper (COUNTER; Basic Attack melee 1 die, range 0-2, +1 Bleed).
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 1]), WOLFFE, { characterId: 'reaper' })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, miss(2))
    const res = apply(s, { type: 'resolveRoll' }, six(1))
    expect(res.ok).toBe(true)
    s = res.state
    expect(s.lastRoll).toMatchObject({ followUp: 'counter', unitId: WOLFFE, targetUnitId: EAGLE, pending: false })
    expect(unit(s, EAGLE)).toMatchObject({ hp: 4, statuses: { bleed: 1 } })
    expect(unit(s, WOLFFE).energy).toBe(unit(playing(), WOLFFE).energy) // free
  })

  it('a COUNTER upgrade grants Counter; Ka-Sheh Strikes does not trigger it', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 1]), WOLFFE, { characterId: 'starlight-defender', upgradeIds: ['et-kwah-re'] })
    s = patchUnit(s, EAGLE, { characterId: 'starlight-defender' })
    let a = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'ka-sheh-strikes', targetUnitId: WOLFFE }, miss(4))
    a = ok(a, { type: 'resolveRoll' })
    expect(a.lastRoll?.followUp).toBeUndefined()
    let b = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, miss(2))
    b = ok(b, { type: 'resolveRoll' })
    expect(b.lastRoll?.followUp).toBe('counter')
  })

  it('Counter attacks do not trigger Counter', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 1]), WOLFFE, { characterId: 'reaper' })
    s = patchUnit(s, EAGLE, { characterId: 'reaper' })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, miss(1))
    s = ok(s, { type: 'resolveRoll' }, miss(1))
    expect(s.log.filter((l) => /\(Counter\)/.test(l.text))).toHaveLength(1)
  })

  it('the COUNTER reminder on a card is not an action', () => {
    const s = patchUnit(playing(), EAGLE, { characterId: 'reaper' })
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'counter' }).ok).toBe(false)
  })

  it('Usage: 1 abilities can be used once per game', () => {
    let s = withUpgrade(placeAt(playing(), [WOLFFE, 0, 1]), EAGLE, 'poison')
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'poison', targetUnitId: WOLFFE }, six(3))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, WOLFFE).statuses).toMatchObject({ stunned: 1, bleed: 1 })
    expect(unit(s, EAGLE).usesSpent).toEqual({ poison: 1 })
    const again = apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'poison', targetUnitId: WOLFFE })
    expect(again.ok).toBe(false)
    expect(again.error).toMatch(/no uses left/)
    const { state } = finishRound(s)
    expect(unit(state, EAGLE).usesSpent).toEqual({ poison: 1 })
  })

  it('Exhaust abilities refresh in the Recovery Phase; self effects apply', () => {
    let s = patchUnit(withUpgrade(playing(), EAGLE, 'revitalize'), EAGLE, { hp: 3 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'revitalize' })
    expect(unit(s, EAGLE)).toMatchObject({ hp: 4, exhausted: ['revitalize'] })
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'revitalize' }).error).toMatch(/exhausted/)
    const { state } = finishRound(s)
    expect(unit(state, EAGLE).exhausted).toEqual([])
  })

  it('Reckless grants Energy usable for movement this activation', () => {
    let s = withUpgrade(playing(), EAGLE, 'reckless')
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'reckless' })
    expect(unit(s, EAGLE)).toMatchObject({ energy: 8, statuses: { bleed: 1 } })
    expect(reachableFor(s, EAGLE).has('0,11')).toBe(true) // 3 free + 8 EN
  })

  it('Heat Up gives Blaze 3 Heat', () => {
    let s = ok(playing(), { type: 'endActivation', unitId: EAGLE })
    s = ok(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'heat-up' })
    expect(unit(s, BLAZE).statuses.heat).toBe(3)
  })
})

describe('Breakable terrain, Ice Wall and Corrupted units', () => {
  const BLAZE = 'B-blaze-1'
  const six = (n: number) => makeCtx({ rng: sequenceRng(Array(n).fill(0.99)) })
  const miss = (n: number) => makeCtx({ rng: sequenceRng(Array(n).fill(0)) })
  const glaciera = () => patchUnit(playing(), EAGLE, { characterId: 'glaciera', energy: 6 })
  const siphon = (s = playing()) => patchUnit(s, EAGLE, { characterId: 'siphon', energy: 7, defense: 3 })
  const corrupted = (s: MatchState) => s.units.filter((u) => u.characterId === 'corrupted' && !u.removed)
  const barrier = (s: MatchState, x: number, y: number) =>
    apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'frozen-barrier', targetSquare: { x, y } })

  it('Frozen Barrier creates a Breakable 4 Ice Wall on an empty square in range', () => {
    const s = ok(glaciera(), { type: 'useAbility', unitId: EAGLE, abilityId: 'frozen-barrier', targetSquare: { x: 3, y: 0 } })
    expect(s.terrain).toEqual([expect.objectContaining({ x: 3, y: 0, kind: 'ice-wall', breakable: 4, owner: 'A' })])
    expect(barrier(glaciera(), 6, 0).error).toMatch(/out of range/)
    expect(barrier(glaciera(), 1, 0).error).toMatch(/unit is on that square/)
    expect(apply(glaciera(), { type: 'useAbility', unitId: EAGLE, abilityId: 'frozen-barrier' }).ok).toBe(false)
  })

  it('a new Ice Wall destroys the old one', () => {
    let s = ok(glaciera(), { type: 'useAbility', unitId: EAGLE, abilityId: 'frozen-barrier', targetSquare: { x: 3, y: 0 } })
    s = patchUnit(s, EAGLE, { energy: 6 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'frozen-barrier', targetSquare: { x: 0, y: 3 } })
    expect(s.terrain?.map((t) => [t.x, t.y])).toEqual([[0, 3]])
  })

  it('an Ice Wall blocks Line of Sight until attacks break it (Defense 4)', () => {
    let s = ok(glaciera(), { type: 'useAbility', unitId: EAGLE, abilityId: 'frozen-barrier', targetSquare: { x: 0, y: 2 } })
    s = placeAt(ok(s, { type: 'endActivation', unitId: EAGLE }), [WOLFFE, 0, 4])
    s = ok(s, { type: 'endActivation', unitId: 'B-wolffe-0' })
    s = patchUnit(s, JACK, { pos: { x: 0, y: 1, elev: 0 } })
    expect(apply(s, { type: 'useAbility', unitId: JACK, abilityId: 'basic-attack', targetUnitId: WOLFFE }).ok).toBe(false)
    const wallId = s.terrain![0].id
    expect(apply(s, { type: 'useAbility', unitId: JACK, abilityId: 'timber', targetTerrainId: wallId }).error).toMatch(/cannot target terrain/)
    s = { ...s, terrain: s.terrain!.map((t) => ({ ...t, breakable: 1 })) }
    s = ok(s, { type: 'useAbility', unitId: JACK, abilityId: 'basic-attack', targetTerrainId: wallId }, six(1))
    expect(s.lastRoll?.targets).toEqual([expect.objectContaining({ unitId: wallId, terrain: true, defense: 4 })])
    s = ok(s, { type: 'resolveRoll' })
    expect(s.terrain).toEqual([])
  })

  it('a partly broken Ice Wall keeps its remaining Breakable value', () => {
    let s = ok(glaciera(), { type: 'useAbility', unitId: EAGLE, abilityId: 'frozen-barrier', targetSquare: { x: 0, y: 2 } })
    s = patchUnit(s, EAGLE, { energy: 6, characterId: 'eagle' })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetTerrainId: s.terrain![0].id }, six(2))
    s = ok(s, { type: 'resolveRoll' })
    expect(s.terrain![0].breakable).toBe(4 - s.lastRoll!.targets![0].damage)
    expect(s.terrain![0].breakable).toBeGreaterThan(0)
  })

  it("Siphon's attack replaces a unit it Downs with a Corrupted unit", () => {
    let s = siphon(placeAt(playing(), [WOLFFE, 0, 2]))
    s = patchUnit(s, WOLFFE, { hp: 1 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, six(1))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, WOLFFE)).toMatchObject({ downed: true, removed: true })
    expect(s.scores.A).toBeGreaterThan(0)
    const [c] = corrupted(s)
    expect(c).toMatchObject({ seat: 'A', pos: { x: 0, y: 2 }, hp: 2, activated: true })
  })

  it('a Corrupted unit at 0 HP is removed, scoring no points and drawing no Epic', () => {
    let s = siphon(placeAt(playing(), [WOLFFE, 0, 2]))
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = patchUnit(s, EAGLE, { upgradeIds: ['corruption'] })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE })
    const c = corrupted(s)[0]
    s = ok(s, { type: 'endActivation', unitId: EAGLE })
    s = patchUnit(placeAt(s, [BLAZE, 1, 2]), c.id, { hp: 1 })
    const handBefore = s.epics.A.hand.length
    const scoreBefore = s.scores.B
    s = ok(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'basic-attack', targetUnitId: c.id }, six(2))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, c.id)).toMatchObject({ removed: true, hp: 0 })
    expect(s.scores.B).toBe(scoreBefore)
    expect(s.epics.A.hand.length).toBe(handBefore)
  })

  it('Corruption removes a Downed unit in range 1 and puts a Corrupted unit there', () => {
    let s = siphon(placeAt(playing(), [WOLFFE, 0, 3]))
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = patchUnit(s, EAGLE, { upgradeIds: ['corruption'] })
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE }).error).toMatch(/out of range/)
    s = placeAt(s, [WOLFFE, 0, 2])
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: JACK }).error).toMatch(/Downed/)
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE })
    expect(unit(s, WOLFFE).removed).toBe(true)
    expect(corrupted(s).map((c) => c.pos)).toEqual([{ x: 0, y: 2, elev: 0 }])
  })

  it('Siphon gains +1 Defense for each of its Corrupted units in range 3', () => {
    let s = siphon(placeAt(playing(), [WOLFFE, 0, 2]))
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = patchUnit(s, EAGLE, { upgradeIds: ['corruption'] })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE })
    s = ok(s, { type: 'endActivation', unitId: EAGLE })
    s = placeAt(s, [EAGLE, 3, 3], [BLAZE, 5, 3])
    s = ok(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'basic-attack', targetUnitId: EAGLE }, miss(2))
    expect(s.lastRoll?.defense).toBe(4)
  })

  it('Failed Subject removes a Corrupted unit and rolls 1d6+2 against every unit in range 2 of it', () => {
    let s = siphon(placeAt(playing(), [WOLFFE, 0, 2]))
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = patchUnit(s, EAGLE, { upgradeIds: ['corruption'], energy: 20 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE })
    const c = corrupted(s)[0]
    s = placeAt(s, [BLAZE, 2, 3], [EAGLE, 9, 9])
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'failed-subject', targetUnitId: c.id }, six(1))
    expect(unit(s, c.id).removed).toBe(true)
    const hit = s.lastRoll!.targets!.map((t) => t.unitId).sort()
    expect(hit).toEqual([BLAZE, DIVINITY, JACK].sort())
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, BLAZE).hp).toBeLessThan(unit(playing(), BLAZE).hp)
  })

  it('Consume removes a Corrupted unit in range 2 and heals Siphon 3', () => {
    let s = siphon(placeAt(playing(), [WOLFFE, 0, 2]))
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = patchUnit(s, EAGLE, { upgradeIds: ['corruption', 'consume'], energy: 20, hp: 1 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE })
    const c = corrupted(s)[0]
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'consume', targetUnitId: c.id })
    expect(unit(s, c.id).removed).toBe(true)
    expect(unit(s, EAGLE).hp).toBeGreaterThanOrEqual(1)
  })

  it('Corrupted units do not keep a team in the game', () => {
    let s = siphon(placeAt(playing(), [WOLFFE, 0, 2]))
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = patchUnit(s, EAGLE, { upgradeIds: ['corruption'] })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE })
    for (const u of s.units) if (u.seat === 'A' && u.id !== JACK && u.characterId !== 'corrupted') s = patchUnit(s, u.id, { hp: 0, downed: true })
    s = ok(s, { type: 'adjustStat', unitId: JACK, stat: 'hp', delta: -99 })
    expect(s.status).toBe('finished')
    expect(s.winner).toBe('B')
  })
})

describe('card data from the printed cards', () => {
  it('Medkit can heal the unit itself', () => {
    let s = patchUnit(playing(), EAGLE, { upgradeIds: ['medkit'], hp: 2 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'medkit', targetUnitId: EAGLE }, makeCtx({ rng: sequenceRng([0.99]) }))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, EAGLE).hp).toBeGreaterThan(2)
  })

  it('Consume heals Siphon with a 3-dice heal roll', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 2]), EAGLE, { characterId: 'siphon', upgradeIds: ['corruption', 'consume'], energy: 20, hp: 1 })
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'corruption', targetUnitId: WOLFFE })
    const c = s.units.find((u) => u.characterId === 'corrupted')!
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'consume', targetUnitId: c.id }, makeCtx({ rng: sequenceRng([0.99]) }))
    expect(unit(s, EAGLE).hp).toBe(4) // 3 successes, capped at max HP 4
  })
})

describe('Rally, Revive, Reuse, Drain, Smash and Nova Burst', () => {
  const BLAZE = 'B-blaze-1'
  const six = (n: number) => makeCtx({ rng: sequenceRng(Array(n).fill(0.99)) })
  const downJack = (s: MatchState) => patchUnit(s, JACK, { hp: 0, downed: true, pos: { x: 0, y: 1, elev: 0 } })

  it('Rally raises a Downed ally in range 1 to 1 HP, and is Exhausted', () => {
    let s = downJack(patchUnit(playing(), EAGLE, { upgradeIds: ['rally'] }))
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'rally', targetUnitId: JACK })
    expect(unit(s, JACK)).toMatchObject({ downed: false, hp: 1 })
    expect(unit(s, EAGLE).exhausted).toEqual(['rally'])
  })

  it('Revive raises a Downed ally to 4 HP; out of range or standing allies are refused', () => {
    let s = downJack(patchUnit(playing(), EAGLE, { upgradeIds: ['revive'] }))
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'revive', targetUnitId: DIVINITY }).error).toMatch(/Downed/)
    const far = patchUnit(s, JACK, { pos: { x: 0, y: 4, elev: 0 } })
    expect(apply(far, { type: 'useAbility', unitId: EAGLE, abilityId: 'revive', targetUnitId: JACK }).error).toMatch(/out of range/)
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'revive', targetUnitId: JACK })
    expect(unit(s, JACK)).toMatchObject({ downed: false, hp: 4 })
  })

  it('Reuse removes a Downed unit in range 1, then rolls a 3-dice heal on a unit in range 3', () => {
    let s = placeAt(playing(), [WOLFFE, 0, 1])
    s = patchUnit(s, WOLFFE, { hp: 0, downed: true })
    s = patchUnit(s, EAGLE, { upgradeIds: ['reuse'] })
    s = patchUnit(s, DIVINITY, { hp: 2 })
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'reuse', targetUnitId: DIVINITY }).error).toMatch(/Downed unit/)
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'reuse', targetUnitId: DIVINITY, consumeUnitId: WOLFFE }, six(3))
    expect(unit(s, WOLFFE).removed).toBe(true)
    expect(s.units.some((u) => u.characterId === 'corrupted')).toBe(false)
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, DIVINITY).hp).toBe(5)
  })

  it('Drain removes all Bleed from an enemy this unit damaged, healing 1d6+1', () => {
    let s = placeAt(playing(), [WOLFFE, 0, 1])
    s = patchUnit(s, EAGLE, { upgradeIds: ['drain'], hp: 2 })
    s = patchUnit(s, WOLFFE, { statuses: { bleed: 2 } })
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'drain', targetUnitId: WOLFFE }).error).toMatch(/damaged/)
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }, six(2))
    s = ok(s, { type: 'resolveRoll' })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'drain', targetUnitId: WOLFFE }, six(1))
    expect(unit(s, WOLFFE).statuses.bleed).toBeUndefined()
    expect(unit(s, EAGLE).hp).toBe(3)
  })

  it('Smash removes a terrain piece within range 1', () => {
    let s = patchUnit(playing(), EAGLE, { upgradeIds: ['smash'] })
    s = { ...s, terrain: [{ id: 't1', x: 0, y: 2, height: 1 }, { id: 't2', x: 0, y: 5, height: 1 }] }
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'smash' }).ok).toBe(false)
    expect(apply(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'smash', targetTerrainId: 't2' }).error).toMatch(/out of range/)
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'smash', targetTerrainId: 't1' })
    expect(s.terrain?.map((t) => t.id)).toEqual(['t2'])
    expect(unit(s, EAGLE).energy).toBe(3)
  })

  it('Nova Burst spends X Heat (chosen) to roll X dice for X Energy against every unit in range', () => {
    let s = ok(playing(), { type: 'endActivation', unitId: EAGLE })
    s = patchUnit(placeAt(s, [WOLFFE, 9, 9], [BLAZE, 10, 9]), BLAZE, { upgradeIds: ['nova-burst'] })
    expect(apply(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'nova-burst' }).error).toMatch(/heat/)
    s = patchUnit(s, BLAZE, { statuses: { heat: 4 } })
    expect(apply(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'nova-burst', x: 5 }).error).toMatch(/1 to 4/)
    const before = unit(s, BLAZE).energy
    const two = ok(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'nova-burst', x: 2 }, six(2))
    expect(two.lastRoll?.faces).toHaveLength(2)
    expect(unit(two, BLAZE)).toMatchObject({ energy: before - 2, statuses: { heat: 2 } })
    s = patchUnit(s, BLAZE, { energy: 9 })
    s = ok(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'nova-burst' }, six(4))
    expect(s.lastRoll?.faces).toHaveLength(4)
    expect(s.lastRoll?.targets?.map((t) => t.unitId)).toEqual([WOLFFE])
    expect(unit(s, BLAZE).statuses.heat).toBeUndefined()
  })
})

describe('printed Basic Attack and passive effects', () => {
  const BLAZE = 'B-blaze-1'
  const six = (n: number) => makeCtx({ rng: sequenceRng(Array(n).fill(0.99)) })
  const miss = (n: number) => makeCtx({ rng: sequenceRng(Array(n).fill(0)) })
  const asB = (s: MatchState) => ok(s, { type: 'endActivation', unitId: EAGLE })

  it('Blaze keeps Heat through the Recovery Phase and gains 1 more', () => {
    let s = patchUnit(playing(), BLAZE, { statuses: { heat: 2, slow: 1 } })
    s = finishRound(s).state
    expect(unit(s, BLAZE).statuses).toEqual({ heat: 3 })
  })

  it('Blaze discards Heat for +1 per token on her Basic Attack', () => {
    let s = placeAt(asB(playing()), [BLAZE, 0, 3])
    s = patchUnit(s, BLAZE, { statuses: { heat: 3 } })
    expect(apply(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'basic-attack', targetUnitId: EAGLE, x: 4 }).ok).toBe(false)
    s = ok(s, { type: 'useAbility', unitId: BLAZE, abilityId: 'basic-attack', targetUnitId: EAGLE, x: 2 }, miss(2))
    expect(s.lastRoll).toMatchObject({ modifier: 0, formula: '2d6' }) // printed -2, +2 from Heat
    expect(unit(s, BLAZE).statuses.heat).toBe(1)
  })

  it("Eagle's allies within Range 3 get +1 Energy for the next round", () => {
    let s = placeAt(playing(), [DIVINITY, 9, 9])
    s = finishRound(s).state
    expect(unit(s, JACK).energy).toBe(unit(s, JACK).maxEnergy + 1)
    expect(unit(s, DIVINITY).energy).toBe(unit(s, DIVINITY).maxEnergy)
    expect(unit(s, EAGLE).energy).toBe(unit(s, EAGLE).maxEnergy)
  })

  it('Wolffe ignores Armor at Range 5 or farther', () => {
    let s = placeAt(asB(playing()), [WOLFFE, 1, 7])
    s = ok(s, { type: 'useAbility', unitId: WOLFFE, abilityId: 'sniper-shot', targetUnitId: JACK }, six(1))
    expect(s.lastRoll?.targets?.[0]).toMatchObject({ unitId: JACK, armor: 0 })
    let near = placeAt(asB(playing()), [WOLFFE, 1, 4])
    near = ok(near, { type: 'useAbility', unitId: WOLFFE, abilityId: 'sniper-shot', targetUnitId: JACK }, six(1))
    expect(near.lastRoll?.targets?.[0]).toMatchObject({ unitId: JACK, armor: 1 })
  })

  it('Bloodlust adds 1 die for each Bleed on the target', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 1]), EAGLE, { characterId: 'reaper' })
    s = patchUnit(s, WOLFFE, { statuses: { bleed: 3 } })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'bloodlust', targetUnitId: WOLFFE }, miss(5))
    expect(s.lastRoll?.faces).toHaveLength(5)
  })

  it('Ka-Sheh Strikes: a crit stops the target spending Shield', () => {
    let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 1]), EAGLE, { characterId: 'starlight-defender' })
    s = patchUnit(s, WOLFFE, { statuses: { shield: 1 } })
    const asked = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'ka-sheh-strikes', targetUnitId: WOLFFE })
    const spend = (ctx: MatchContext) => ok(asked, { type: 'chooseShield', unitId: WOLFFE, spend: true }, ctx)
    const crit = spend(makeCtx({ rng: sequenceRng([0.99, 0, 0]) }))
    expect(crit.lastRoll?.targets?.[0].defense).toBe(3)
    const after = ok(crit, { type: 'resolveRoll' })
    expect(unit(after, WOLFFE).statuses.shield).toBe(1)
    const plain = spend(miss(3))
    expect(plain.lastRoll?.targets?.[0].defense).toBe(4)
    expect(unit(ok(plain, { type: 'resolveRoll' }), WOLFFE).statuses.shield).toBeUndefined()
  })

  describe('Shield is the defender\'s choice', () => {
    const four = () => makeCtx({ rng: () => 0.55 })
    const basic: MatchAction = { type: 'useAbility', unitId: EAGLE, abilityId: 'basic-attack', targetUnitId: WOLFFE }
    const shielded = (s: MatchState, ...ids: string[]) => ids.reduce((acc, id) => patchUnit(acc, id, { statuses: { shield: 1 } }), s)

    it('keeping the Shield leaves Defense alone', () => {
      let s = ok(shielded(placeAt(playing(), [WOLFFE, 0, 2]), WOLFFE), basic, four())
      s = ok(s, { type: 'chooseShield', unitId: WOLFFE, spend: false }, four())
      expect(s.lastRoll).toMatchObject({ faces: [4, 4], defense: 3, hits: 2, pending: true })
      expect(unit(s, WOLFFE).statuses.shield).toBe(1)
      expect(s.lastRoll).not.toHaveProperty('awaitingShield')
    })

    it('only the defender decides, and play waits for them', () => {
      const s: MatchState = { ...ok(shielded(placeAt(playing(), [WOLFFE, 0, 2]), WOLFFE), basic), playMode: 'online' }
      const choose: MatchAction = { type: 'chooseShield', unitId: WOLFFE, spend: true }
      expect(apply(s, choose, makeCtx({ actor: 'A' })).ok).toBe(false)
      for (const a of [
        { type: 'resolveRoll' },
        { type: 'rerollDice', indices: [0] },
        { type: 'moveUnit', unitId: EAGLE, x: 0, y: 1 },
        { type: 'endActivation', unitId: EAGLE },
        { type: 'adjustStatus', unitId: EAGLE, status: 'bleed', delta: 1 },
      ] as MatchAction[]) {
        expect(apply(s, a, makeCtx({ actor: 'A' })).error).toMatch(/Shield/)
      }
      const after = ok(s, choose, makeCtx({ actor: 'B' }))
      expect(after.lastRoll?.faces).toHaveLength(2)
      expect(apply(after, choose, makeCtx({ actor: 'B' })).ok).toBe(false)
    })

    it('a splash attack asks every shielded target before rolling once', () => {
      let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 3], [BLAZE, 1, 4], ['B-siphon-2', 0, 4]), EAGLE, { upgradeIds: ['burning-splash'] })
      s = shielded(s, BLAZE, 'B-siphon-2')
      s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'burning-splash', targetUnitId: WOLFFE }, four())
      s = ok(s, { type: 'resolveRoll' }, four())
      expect(s.lastRoll).toMatchObject({ followUp: 'splash', faces: [], awaitingShield: [BLAZE, 'B-siphon-2'] })
      s = ok(s, { type: 'chooseShield', unitId: 'B-siphon-2', spend: true }, four())
      expect(s.lastRoll).toMatchObject({ faces: [], awaitingShield: [BLAZE] })
      s = ok(s, { type: 'chooseShield', unitId: BLAZE, spend: false }, four())
      expect(s.lastRoll?.faces).toEqual([4])
      expect(unit(s, BLAZE).statuses.shield).toBe(1)
      expect(unit(s, 'B-siphon-2').statuses.shield).toBeUndefined()
    })

    it('a Counter asks the attacker about their own Shield, then resolves', () => {
      let s = patchUnit(placeAt(playing(), [WOLFFE, 0, 1]), WOLFFE, { characterId: 'reaper' })
      s = shielded(s, EAGLE)
      s = ok(s, basic, makeCtx({ rng: () => 0 }))
      s = ok(s, { type: 'resolveRoll' })
      expect(s.lastRoll).toMatchObject({ followUp: 'counter', awaitingShield: [EAGLE] })
      const hp = unit(s, EAGLE).hp
      s = ok(s, { type: 'chooseShield', unitId: EAGLE, spend: true }, makeCtx({ rng: () => 0 }))
      expect(s.lastRoll).toMatchObject({ followUp: 'counter', pending: false })
      expect(unit(s, EAGLE)).toMatchObject({ hp, statuses: {} })
      expect(ok(s, { type: 'endActivation', unitId: EAGLE }).activeSeat).toBe('B')
    })
  })

  it("Divinity's Basic Attack heals her with 1 die when it deals damage", () => {
    let s = placeAt(playing(), [WOLFFE, 2, 2])
    s = ok(s, { type: 'endActivation', unitId: EAGLE })
    s = ok(s, { type: 'endActivation', unitId: 'B-wolffe-0' })
    s = patchUnit(s, DIVINITY, { hp: 2 })
    s = ok(s, { type: 'useAbility', unitId: DIVINITY, abilityId: 'basic-attack', targetUnitId: WOLFFE }, six(1))
    s = ok(s, { type: 'resolveRoll' }, six(1))
    expect(unit(s, DIVINITY).hp).toBe(3)
  })

  it('Divinity may remove 1 status token from the unit she heals', () => {
    let s = patchUnit(playing(), JACK, { hp: 3, statuses: { slow: 2, stunned: 1 } })
    s = ok(s, { type: 'endActivation', unitId: EAGLE })
    s = ok(s, { type: 'endActivation', unitId: 'B-wolffe-0' })
    s = patchUnit(s, DIVINITY, { energy: 0 })
    s = patchUnit(s, DIVINITY, { energy: 4 })
    s = ok(s, { type: 'useAbility', unitId: DIVINITY, abilityId: 'grace', targetUnitId: JACK }, six(3))
    // Out of Energy for rerolls, but the roll waits for the token choice.
    expect(s.lastRoll?.pending).toBe(true)
    s = ok(s, { type: 'resolveRoll', removeStatus: 'stunned' })
    expect(unit(s, JACK).statuses).toEqual({ slow: 2 })
  })

  it('Dr Ivanto heals himself 1 HP when a heal roll crits', () => {
    let s = patchUnit(playing(), EAGLE, { characterId: 'dr-ivanto', hp: 2 })
    s = patchUnit(s, JACK, { hp: 3 })
    s = ok(s, { type: 'useAbility', unitId: EAGLE, abilityId: 'quick-fix', targetUnitId: JACK }, six(3))
    s = ok(s, { type: 'resolveRoll' })
    expect(unit(s, EAGLE).hp).toBe(3)
  })
})
