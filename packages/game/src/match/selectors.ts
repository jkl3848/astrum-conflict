import { gameConstants, getCharacter } from '../content/bundle.js'
import { hasLineOfSight, reachableSquares, type BoardBlockers } from '../engine/distance.js'
import type { Ability, AttackKind, DieControlMode, UnitState } from '../types.js'
import { buildingAt, buildingWallKeys, cellKey, MAP_SIZE, otherSeat, type SeatId, type TerrainPiece } from './board.js'
import {
  abilityNeedsTarget,
  canTargetTerrain,
  consumesTarget,
  corruptedDefenseAura,
  formatRange,
  freeMovementFor,
  rangeBetween,
  unitAbilities,
  unitTraits,
  upgradeReady,
  upgradeRules,
  type UpgradeRule,
} from './rules.js'
import { ABANDON_MS, type DiceRollView, type MatchState, type Reaction } from './state.js'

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
  /** Status tokens that can pay for movement too (Fire Boost: Heat). */
  tokens: number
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
      tokens: moveTokens(unit) + (act.moveTokens ?? 0),
    }
  }
  // Slow: cannot take free movement.
  const free = unit.statuses.slow ? 0 : unit.activated ? 0 : freeMovementFor(unit)
  return { x: unit.pos.x, y: unit.pos.y, free, energy: unit.energy, tokens: moveTokens(unit) }
}

/** Tokens the unit can spend on movement instead of Energy (Fire Boost: Heat). */
export function moveTokens(u: UnitState): number {
  const rule = upgradeRules(u, 'moveWithStatus')[0]
  return rule ? (u.statuses[rule.effect.status] ?? 0) : 0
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
  if (!u || !canActWith(state, u) || state.epicMoves || state.reactions?.length || state.activation?.ending) return new Map<string, number>()
  const hasFlight = unitTraits(u).flight
  const origin = moveAnchor(state, u)
  return reachableSquares({
    from: origin,
    budget: origin.free + origin.energy + origin.tokens,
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

/** Squares a unit can end on with `spaces` of granted movement (Epic Cards, Quick Escape, Charge...). */
export function grantedMoveCells(state: MatchState, u: UnitState, spaces: number): ReachCell[] {
  const reach = reachableSquares({
    from: u.pos,
    budget: spaces,
    mapSize: MAP_SIZE,
    hasFlight: unitTraits(u).flight,
    blockers: blockersFor(state, u),
    constants: gameConstants,
  })
  const cells: ReachCell[] = []
  for (const [key, cost] of reach) {
    const [x, y] = key.split(',').map(Number)
    if (cost <= 0 || state.units.some((o) => o.id !== u.id && !o.downed && o.pos.x === x && o.pos.y === y)) continue
    cells.push({ key, x, y, cost, energyCost: 0, free: true })
  }
  return cells
}

/** The optional upgrade effect waiting for an answer now, if any. */
export function currentReaction(state: MatchState): Reaction | null {
  return state.status === 'playing' ? (state.reactions?.[0] ?? null) : null
}

/** Squares the waiting reaction's movement can reach. */
export function reactionMoveCells(state: MatchState): ReachCell[] {
  const r = currentReaction(state)
  const u = findUnit(state, r?.unitId)
  return r?.kind === 'move' && u ? grantedMoveCells(state, u, r.spaces) : []
}

/** Upgrades the attacker can use on 1 die of the pending attack now (Damage Boost, Scope, Syun-Te). */
export function dieControls(state: MatchState): (UpgradeRule<'dieControl'> & { mode: DieControlMode })[] {
  const roll = state.lastRoll
  const u = findUnit(state, roll?.unitId)
  if (!roll?.pending || roll.awaitingShield || roll.locked || roll.followUp === 'counter' || !u || u.downed) return []
  if (roll.kind !== 'melee' && roll.kind !== 'ranged') return []
  return upgradeRules(u, 'dieControl')
    .filter((r) => upgradeReady(u, r) && u.energy >= (r.effect.energy ?? 0) && !roll.diceUpgrades?.includes(r.id))
    .map((r) => ({ ...r, mode: r.effect.mode }))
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
  if (state.activation || state.epicMoves || state.reactions?.length) return false
  if (state.playMode === 'local') return true
  return viewer === state.activeSeat
}

export function canEditSeat(state: MatchState, seat: SeatId, viewer: SeatId | null): boolean {
  if (state.playMode === 'local') return true
  return seat === viewer
}

/** The opening roll is settled (or this match skips it), so the seats are final. */
export function seatsDecided(state: Pick<MatchState, 'opening'>): boolean {
  const o = state.opening
  return !o || (o.rolls.A !== null && o.rolls.B !== null)
}

/** Names that only restate a seat. They follow the seat, not the person, after the roll. */
export function isDefaultName(name: string): boolean {
  return /^(|host|guest|player [ab])$/i.test(name.trim())
}

/** What to call the person in `seat` around the opening roll, when seat letters may change. */
export function rollerName(state: MatchState, seat: SeatId): string {
  const { name } = state.players[seat]
  if (!isDefaultName(name)) return name
  const host = seat === (state.hostSeat ?? 'A')
  if (state.playMode === 'online') return host ? 'Host' : 'Guest'
  return host ? 'First player' : 'Second player'
}

/** Units whose player still has to say whether they spend a Shield against the current attack. */
export function shieldChoices(state: MatchState): UnitState[] {
  return (state.lastRoll?.awaitingShield ?? []).map((id) => findUnit(state, id)).filter((u): u is UnitState => Boolean(u))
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
  if (consumesTarget(ability)) return consumeError(attacker, ability, target)
  if (ability.raise) {
    if (target.removed) return `${name} is not on the board.`
    if (!target.downed) return `${ability.name} needs a Downed ally.`
    if (target.seat !== attacker.seat) return `${ability.name} can only raise an ally.`
    if (state.units.some((o) => !o.downed && o.pos.x === target.pos.x && o.pos.y === target.pos.y)) {
      return `Another unit is standing on ${name}'s square.`
    }
    const r = rangeBetween(attacker.pos, target.pos)
    if (r < ability.range.min || r > ability.range.max) {
      return `${name} is out of range (range ${r}; ${ability.name} reaches ${formatRange(ability)}).`
    }
    return null
  }
  if (target.downed) return `${name} is Downed.`
  if (ability.drain) {
    if (target.seat === attacker.seat) return `${ability.name} needs an enemy.`
    if (!target.statuses.bleed) return `${name} has no Bleed.`
    if (!state.activation || state.activation.unitId !== attacker.id || !state.activation.damaged?.includes(target.id)) {
      return `${ability.name} needs a target this unit damaged this activation.`
    }
    return null
  }
  if (target.id === attacker.id) return ability.targetsSelf && ability.kind === 'heal' ? null : 'A unit cannot target itself.'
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
    .filter(
      (t) =>
        (t.id !== u.id || ability.targetsSelf) &&
        !t.removed &&
        ((consumesTarget(ability) && ability.consume?.kind === 'downed') || ability.raise ? t.downed : !t.downed),
    )
    .map((t) => ({ unitId: t.id, reason: targetingError(state, u, ability, t) }))
}

/** Why `target` cannot be removed by a consume ability (Failed Subject, Consume, Corruption). */
export function consumeError(u: UnitState, ability: Ability, target: UnitState): string | null {
  const consume = ability.consume!
  const name = getCharacter(target.characterId)?.name ?? target.characterId
  if (target.removed) return `${name} is not on the board.`
  if (consume.kind === 'corrupted') {
    if (!unitTraits(target).corrupted || target.seat !== u.seat || target.downed) {
      return `${ability.name} needs one of your Corrupted units.`
    }
  } else if (!target.downed) return `${ability.name} needs a Downed unit.`
  if (consume.range !== undefined && rangeBetween(u.pos, target.pos) > consume.range) {
    return `${name} is out of range (${ability.name} reaches range ${consume.range}).`
  }
  return null
}

/**
 * Standing "+1 Shield" bonuses from upgrades: At All Costs, Last Stand, Nice Try, and Unstable
 * Form (only against a `ranged` attack).
 */
function upgradeDefense(state: MatchState, u: UnitState, attack?: AttackKind): number {
  let bonus = 0
  for (const { effect: e } of upgradeRules(u, 'defenseBonus')) {
    switch (e.when) {
      case 'near-objective':
        if (state.objectives.some((o) => rangeBetween(u.pos, { x: o.x, y: o.y }) <= (e.range ?? 0))) bonus += e.amount
        break
      case 'per-downed-ally':
        bonus +=
          e.amount *
          state.units.filter((o) => o.seat === u.seat && o.id !== u.id && o.downed && !unitTraits(o).corrupted).length
        break
      case 'has-bleed':
        if (u.statuses.bleed) bonus += e.amount
        break
      case 'ranged-attack':
        if (attack === 'ranged') bonus += e.amount
        break
    }
  }
  return bonus
}

/**
 * Defense against an attack right now: printed Defense plus upgrade bonuses and Siphon's "+1
 * Defense for every Corrupted unit in Range 3" passive. `attack` is the kind of attack, if known.
 */
export function effectiveDefense(state: MatchState, u: UnitState, attack?: AttackKind): number {
  const base = u.defense + upgradeDefense(state, u, attack)
  const aura = corruptedDefenseAura(u)
  if (!aura) return base
  const near = state.units.filter(
    (o) => o.seat === u.seat && !o.downed && unitTraits(o).corrupted && rangeBetween(u.pos, o.pos) <= aura.range,
  ).length
  return base + near * aura.per
}

/** Corrupted units of `seat` on the board, and how many the Corrupted card allows (its copies). */
export function corruptedCount(state: MatchState, seat: SeatId): { onBoard: number; max: number } {
  return {
    onBoard: state.units.filter((o) => o.seat === seat && !o.downed && unitTraits(o).corrupted).length,
    max: getCharacter('corrupted')?.copies ?? 3,
  }
}

/** Why `attacker` cannot attack terrain piece `piece` with `ability`, or null. */
export function terrainTargetingError(
  state: MatchState,
  attacker: UnitState,
  ability: Ability,
  piece: TerrainPiece | null | undefined,
): string | null {
  if (!piece) return 'Choose a target.'
  if (ability.removeTerrain) {
    const r = rangeBetween(attacker.pos, { x: piece.x, y: piece.y })
    return r > ability.removeTerrain.range
      ? `That terrain is out of range (range ${r}; ${ability.name} reaches range ${ability.removeTerrain.range}).`
      : null
  }
  if (!canTargetTerrain(ability)) return `${ability.name} cannot target terrain.`
  if (piece.breakable === undefined) return 'Only Breakable terrain can be attacked.'
  const range = rangeBetween(attacker.pos, { x: piece.x, y: piece.y })
  if (range < ability.range.min || range > ability.range.max) {
    return `The ${terrainName(piece)} is out of range (range ${range}; ${ability.name} reaches ${formatRange(ability)}).`
  }
  if (!hasLineOfSight(attacker.pos, { x: piece.x, y: piece.y, elev: 0 }, blockersFor(state, attacker))) {
    return `No line of sight to the ${terrainName(piece)}.`
  }
  return null
}

export function terrainName(piece: Pick<TerrainPiece, 'kind'>): string {
  return piece.kind === 'ice-wall' ? 'Ice Wall' : 'terrain'
}

/** Breakable terrain pieces `unitId` could attack with `abilityId`, with the reason if not. */
export function terrainTargets(state: MatchState, unitId: string | null | undefined, abilityId: string): TargetOption[] {
  const u = findUnit(state, unitId)
  if (!u) return []
  const ability = unitAbilities(u).find((a) => a.id === abilityId)
  if (!ability || !(canTargetTerrain(ability) || ability.removeTerrain)) return []
  return (state.terrain ?? [])
    .filter((t) => ability.removeTerrain || t.breakable !== undefined)
    .map((t) => ({ unitId: t.id, reason: terrainTargetingError(state, u, ability, t) }))
}

/** Why an ability that creates terrain cannot put it on (x, y), or null. */
export function createTerrainError(state: MatchState, u: UnitState, ability: Ability, x: number, y: number): string | null {
  if (!ability.createTerrain) return `${ability.name} does not create terrain.`
  if (x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) return 'That square is off the board.'
  const range = rangeBetween(u.pos, { x, y })
  if (range < ability.range.min || range > ability.range.max) {
    return `That square is out of range (range ${range}; ${ability.name} reaches ${formatRange(ability)}).`
  }
  if (buildingAt(state.buildings, x, y)) return 'Terrain cannot be placed inside a Building.'
  // Creating a new Ice Wall destroys the old ones, so their squares are free.
  if ((state.terrain ?? []).some((t) => t.x === x && t.y === y && t.kind !== ability.createTerrain!.kind)) {
    return 'There is already terrain there.'
  }
  if (state.units.some((o) => !o.removed && o.pos.x === x && o.pos.y === y)) return 'A unit is on that square.'
  return null
}

/** Squares an ability that creates terrain could use now (for highlighting). */
export function createTerrainSquares(state: MatchState, unitId: string | null | undefined, abilityId: string): string[] {
  const u = findUnit(state, unitId)
  const ability = u ? unitAbilities(u).find((a) => a.id === abilityId) : null
  if (!u || !ability?.createTerrain) return []
  const out: string[] = []
  for (let x = 0; x < MAP_SIZE; x++) {
    for (let y = 0; y < MAP_SIZE; y++) {
      if (!createTerrainError(state, u, ability, x, y)) out.push(cellKey(x, y))
    }
  }
  return out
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

/** The player the match is waiting for, or null if it is nobody's (or both players') move. */
export function waitingSeat(state: MatchState): SeatId | null {
  if (state.status === 'setup') {
    if (state.setupStep !== 'deploy') return state.setupSeat ?? null
    const missing = (['A', 'B'] as const).filter((seat) => !state.deployReady?.includes(seat))
    return missing.length === 1 ? missing[0] : null
  }
  if (state.status !== 'playing') return null
  const decider = currentReaction(state)?.unitId ?? state.lastRoll?.awaitingShield?.[0]
  return findUnit(state, decider)?.seat ?? state.activeSeat
}

/**
 * When `seat` may claim the win because the other player has gone quiet (ms since epoch), or
 * null while the match is not waiting for the other player.
 */
export function claimWinAt(state: MatchState, seat: SeatId): number | null {
  if (state.playMode !== 'online' || state.lastActionAt === undefined) return null
  return waitingSeat(state) === otherSeat(seat) ? state.lastActionAt + ABANDON_MS : null
}
