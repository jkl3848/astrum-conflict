import { allScenarios } from '../content/bundle.js'
import type { Scenario } from '../types.js'
import { buildingAt, buildingCenter, otherSeat, type SeatId } from './board.js'
import { rangeBetween } from './rules.js'
import { findUnit } from './selectors.js'
import type { MatchState, ObjectiveMarker } from './state.js'

/** Scenario rules the engine implements (rules 18-scenarios). */
export const CONTROL_POINT = 'control-point'
export const BOMB_THREAT = 'bomb-threat'
export const SPECIAL_TARGET = 'special-target'

/** Control Point places this many tokens (or one per building, if there are fewer). */
export const CONTROL_POINT_TOKENS = 3

export function scenarioById(id: string | null | undefined): Scenario | null {
  return allScenarios.find((sc) => sc.id === id) ?? null
}

export function currentScenario(s: Pick<MatchState, 'scenarioId'>): Scenario | null {
  return scenarioById(s.scenarioId)
}

/** The seat playing `faction`, if any. */
export function seatOfFaction(s: Pick<MatchState, 'players'>, faction: 'heroes' | 'villains'): SeatId | null {
  if (s.players.A.faction === faction) return 'A'
  if (s.players.B.faction === faction) return 'B'
  return null
}

/** How many objective tokens the scenario's setup places in total. */
export function objectivesToPlace(s: Pick<MatchState, 'scenarioId' | 'buildings'>): number {
  switch (s.scenarioId) {
    case CONTROL_POINT:
      return Math.min(CONTROL_POINT_TOKENS, s.buildings.length)
    case BOMB_THREAT:
      return s.buildings.length
    case SPECIAL_TARGET:
      return 2
    default:
      return 0
  }
}

/**
 * Who places the token after `placed` tokens are down. Control Point alternates starting
 * with Player B; Bomb Threat is all the Villain player; Special Target is A, then B.
 */
export function objectivePlacer(s: Pick<MatchState, 'scenarioId' | 'players'>, placed: number): SeatId {
  switch (s.scenarioId) {
    case CONTROL_POINT:
      return placed % 2 === 0 ? 'B' : 'A'
    case BOMB_THREAT:
      return seatOfFaction(s, 'villains') ?? 'B'
    case SPECIAL_TARGET:
      return placed === 0 ? 'A' : 'B'
    default:
      return 'A'
  }
}

/**
 * Why `seat` cannot place the next setup token at the given square / unit, or the token to
 * place if it can.
 */
export function objectivePlacement(
  s: MatchState,
  seat: SeatId,
  where: { x?: number | null; y?: number | null; unitId?: string | null },
): { error: string } | { token: Omit<ObjectiveMarker, 'id'> } {
  if (s.scenarioId === SPECIAL_TARGET) {
    const u = findUnit(s, where.unitId)
    if (!u) return { error: 'Choose one of your units to carry the objective token.' }
    if (u.seat !== seat) return { error: 'Place the objective token on one of your own units.' }
    if (u.downed) return { error: 'Choose a unit that is not Downed.' }
    return { token: { buildingId: null, x: u.pos.x, y: u.pos.y, carrierUnitId: u.id } }
  }
  if (where.x == null || where.y == null) return { error: 'Choose a building for the objective token.' }
  const b = buildingAt(s.buildings, where.x, where.y)
  if (!b) return { error: 'Objective tokens go inside a building.' }
  if (s.objectives.some((o) => o.buildingId === b.id)) return { error: 'That building already has an objective token.' }
  if (s.scenarioId === CONTROL_POINT) {
    const c = buildingCenter(b)
    return { token: { buildingId: b.id, x: c.x, y: c.y } }
  }
  return { token: { buildingId: b.id, x: where.x, y: where.y } }
}

/** Uncarried objective tokens `unitId` could claim with an Objective Action right now. */
export function claimableObjectives(s: MatchState, unitId: string | null | undefined): ObjectiveMarker[] {
  const u = findUnit(s, unitId)
  if (!u || s.scenarioId !== BOMB_THREAT) return []
  return s.objectives.filter((o) => !o.carrierUnitId && rangeBetween(u.pos, o) <= 1)
}

/** Squares where a dropped token may be placed: within Range 1 of where its carrier fell. */
export function dropSquareOk(from: { x: number; y: number }, x: number, y: number): boolean {
  return rangeBetween(from, { x, y }) <= 1
}

/**
 * Bomb Threat end-of-game count: tokens inside a building go to the Villain player, tokens
 * outside to the Hero player.
 */
export function bombThreatTally(s: MatchState): Record<SeatId, number> {
  const out: Record<SeatId, number> = { A: 0, B: 0 }
  const villains = seatOfFaction(s, 'villains') ?? 'B'
  const heroes = seatOfFaction(s, 'heroes') ?? otherSeat(villains)
  for (const o of s.objectives) {
    out[buildingAt(s.buildings, o.x, o.y) ? villains : heroes] += 1
  }
  return out
}
