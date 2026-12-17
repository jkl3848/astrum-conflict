import { gameConstants, getCharacter } from '../content/bundle.js'
import { hasLineOfSight, reachableSquares, type BoardBlockers } from '../engine/distance.js'
import type { Ability, UnitState } from '../types.js'
import { buildingWallKeys, cellKey, MAP_SIZE, type SeatId } from './board.js'
import { abilityNeedsTarget, formatRange, freeMovementFor, rangeBetween, unitAbilities, unitTraits } from './rules.js'
import type { DiceRollView, MatchState } from './state.js'

export interface ReachCell {
  key: string
  x: number
  y: number
  /** Total movement cost from the activation origin. */
  cost: number
  /** Portion of `cost` that must be paid with energy (beyond the free budget). */
  energyCost: number
  free: boolean
}

/** Where movement is measured from, and what budgets remain, for a unit. */
export interface MoveAnchor {
  x: number
  y: number
  free: number
  energy: number
}

export function findUnit(state: MatchState, unitId: string | null | undefined): UnitState | null {
  if (!unitId) return null
  return state.units.find((u) => u.id === unitId) ?? null
}

/** Whether the unit may move / use abilities right now (ignores who is viewing). */
export function canActWith(state: MatchState, unit: UnitState | null | undefined): boolean {
  if (!unit || state.status !== 'playing' || unit.downed || unit.activated) return false
  if (unit.seat !== state.activeSeat) return false
  if (state.activation && state.activation.unitId !== unit.id) return false
  return true
}

/**
 * During its own activation a unit's movement is measured from where it started, with the
 * budgets it started with (minus energy spent on abilities). Otherwise from where it stands.
 */
export function moveAnchor(state: MatchState, unit: UnitState): MoveAnchor {
  const act = state.activation
  if (act && act.unitId === unit.id) {
    return {
      x: act.origin.x,
      y: act.origin.y,
      free: act.freeBudget,
      energy: act.energyBudget,
    }
  }
  // Slow: cannot take free movement.
  const free = unit.statuses.slow ? 0 : unit.activated ? 0 : freeMovementFor(unit)
  return { x: unit.pos.x, y: unit.pos.y, free, energy: unit.energy }
}

export function emptyBlockers(): BoardBlockers {
  return {
    blocked: new Set<string>(),
    enemy: new Set<string>(),
    ally: new Set<string>(),
    terrain: new Set<string>(),
    walls: new Set<string>(),
    elevation: new Map<string, number>(),
  }
}

/** Wall segments of every building on the board. */
export function boardWalls(state: Pick<MatchState, 'buildings'>): Set<string> {
  const walls = new Set<string>()
  for (const b of state.buildings) for (const k of buildingWallKeys(b)) walls.add(k)
  return walls
}

/**
 * Movement / Line of Sight blockers as seen by `unit`: building walls, and other standing
 * units as allies or enemies. (Downed units' tokens stay on the board but do not block.)
 */
export function blockersFor(state: MatchState, unit: UnitState): BoardBlockers {
  const blockers = emptyBlockers()
  blockers.walls = boardWalls(state)
  for (const t of state.terrain ?? []) {
    const k = cellKey(t.x, t.y)
    blockers.terrain.add(k)
    blockers.elevation.set(k, t.height)
  }
  for (const other of state.units) {
    if (other.downed || other.id === unit.id) continue
    const k = cellKey(other.pos.x, other.pos.y)
    if (other.seat === unit.seat) blockers.ally.add(k)
    else blockers.enemy.add(k)
  }
  return blockers
}

/** Map of "x,y" -> movement cost from the unit's move anchor. Empty if the unit cannot act. */
export function reachableFor(state: MatchState, unitId: string | null | undefined): Map<string, number> {
  const u = findUnit(state, unitId)
  if (!u || !canActWith(state, u)) return new Map<string, number>()
  const hasFlight = unitTraits(u).flight
  const origin = moveAnchor(state, u)
  return reachableSquares({
    from: origin,
    budget: origin.free + origin.energy,
    mapSize: MAP_SIZE,
    hasFlight,
    blockers: blockersFor(state, u),
    constants: gameConstants,
  })
}

/** Reachable squares annotated with how much of the cost is free vs. energy. */
export function reachCellsFor(state: MatchState, unitId: string | null | undefined): ReachCell[] {
  const u = findUnit(state, unitId)
  const free = u ? moveAnchor(state, u).free : 0
  const cells: ReachCell[] = []
  for (const [k, cost] of reachableFor(state, unitId)) {
    if (cost < 0) continue
    const [x, y] = k.split(',').map(Number)
    const energyCost = Math.max(0, cost - free)
    cells.push({ key: k, x, y, cost, energyCost, free: energyCost === 0 })
  }
  return cells
}

/**
 * Whether Epic hands for `seat` are visible to `viewer`. In local hotseat only the active
 * player's hand is shown; online each player sees only their own.
 */
export function canSeeEpicHand(state: MatchState, seat: SeatId, viewer: SeatId | null): boolean {
  if (state.playMode === 'local') return seat === state.activeSeat
  return seat === viewer
}

/** Epic Cards are played at the start of a turn, before any unit activates. */
export function canPlayEpicNow(state: MatchState, viewer: SeatId | null): boolean {
  if (state.status !== 'playing') return false
  if (state.activation) return false
  if (state.playMode === 'local') return true
  return viewer === state.activeSeat
}

export function canEditSeat(state: MatchState, seat: SeatId, viewer: SeatId | null): boolean {
  if (state.playMode === 'local') return true
  return seat === viewer
}

/** Both seats have a non-empty list. */
export function canStart(state: MatchState): boolean {
  return Boolean(state.lists.A?.units.length && state.lists.B?.units.length)
}

export function hasReadyUnit(state: MatchState, seat: SeatId): boolean {
  return state.units.some((x) => x.seat === seat && !x.activated && !x.downed)
}

/** First unit of `seat` that can still activate this round (for auto-selection). */
export function firstReadyUnit(state: MatchState, seat: SeatId): UnitState | null {
  return state.units.find((x) => x.seat === seat && !x.activated && !x.downed) ?? null
}

/**
 * Why `attacker` cannot declare `target` for `ability`, or null if it can (rules
 * 11-combat "Target" and "Line of Sight", 16-status-effects Stealth).
 */
export function targetingError(
  state: MatchState,
  attacker: UnitState,
  ability: Ability,
  target: UnitState | null | undefined,
): string | null {
  if (!target) return 'Choose a target.'
  const name = getCharacter(target.characterId)?.name ?? target.characterId
  if (target.downed) return `${name} is Downed.`
  if (target.id === attacker.id) return 'A unit cannot target itself.'
  const isHeal = ability.kind === 'heal'
  if (!isHeal && target.statuses.stealth) return `${name} has Stealth and cannot be targeted by attacks.`
  if (ability.kind === 'melee' && (attacker.pos.elev ?? 0) !== (target.pos.elev ?? 0)) {
    return 'Melee attacks cannot target units on a different elevation.'
  }
  const range = rangeBetween(attacker.pos, target.pos)
  if (range < ability.range.min || range > ability.range.max) {
    return `${name} is out of range (range ${range}; ${ability.name} reaches ${formatRange(ability)}).`
  }
  if (target.seat !== attacker.seat && !hasLineOfSight(attacker.pos, target.pos, blockersFor(state, attacker))) {
    return `No line of sight to ${name}.`
  }
  return null
}

export interface TargetOption {
  unitId: string
  /** Null when the unit is a legal target; otherwise the reason it is not. */
  reason: string | null
}

/** Every other standing unit, with whether `unitId` can target it with `abilityId` now. */
export function abilityTargets(state: MatchState, unitId: string | null | undefined, abilityId: string): TargetOption[] {
  const u = findUnit(state, unitId)
  if (!u) return []
  const ability = unitAbilities(u).find((a) => a.id === abilityId)
  if (!ability || !abilityNeedsTarget(ability)) return []
  return state.units
    .filter((t) => t.id !== u.id && !t.downed)
    .map((t) => ({ unitId: t.id, reason: targetingError(state, u, ability, t) }))
}

/** Units an area ability would hit from where `unit` stands (rules 11-combat "Multi-target"). */
export function areaTargets(state: MatchState, unit: UnitState, ability: Ability): UnitState[] {
  if (!ability.area) return []
  return state.units.filter(
    (t) =>
      t.id !== unit.id &&
      !t.downed &&
      (ability.area === 'all' || t.seat !== unit.seat) &&
      !targetingError(state, unit, ability, t),
  )
}

/** Hit targets still standing after damage: who a roll's `choose` effect (Timber!) can go to. */
export function chooseCandidates(state: MatchState, roll: DiceRollView | null | undefined): string[] {
  if (!roll?.choose) return []
  const status = roll.choose.status
  return (roll.targets ?? [])
    .filter((t) => {
      const u = findUnit(state, t.unitId)
      return t.hits > 0 && u && !u.downed && u.hp - t.damage > 0 && !unitTraits(u).immune.includes(status)
    })
    .map((t) => t.unitId)
}

/** A rolled attack/heal waiting for rerolls or resolution. */
export function pendingRoll(state: MatchState) {
  return state.lastRoll?.pending ? state.lastRoll : null
}
