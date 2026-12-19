/**
 * What an Epic Card lets its player choose, and which choices are legal. The reducer validates
 * with these before applying a card, and the UI uses them to build its choice panel.
 */
import { gameConstants, getCharacter, getEpic } from '../content/bundle.js'
import { reachableSquares } from '../engine/distance.js'
import type { Ability, EpicCard, EpicEffect, StatusId, UnitState } from '../types.js'
import { cellKey, MAP_SIZE, type SeatId } from './board.js'
import { rangeBetween, unitTraits } from './rules.js'
import {
  blockersFor,
  corruptedCount,
  createTerrainError,
  findUnit,
  type ReachCell,
  type TargetOption,
} from './selectors.js'
import type { MatchState } from './state.js'

/** Choices sent with `playEpic`. Only those the card asks for are used. */
export interface EpicChoices {
  /** "Select a unit" cards: Immovable, Sabotage, Fight For Me. */
  unitId?: string | null
  /** Where to put White Out's Ice Wall or Go Forth My Minions' Corrupted unit. */
  square?: { x: number; y: number } | null
  /** Calm Yourself: at most 1 token per ally. */
  removeTokens?: { unitId: string; status: StatusId }[] | null
  /** Restore: how the healing is shared out. */
  heals?: { unitId: string; hp: number }[] | null
}

/** Choices a card offers right now, for the unit it is played on. */
export interface EpicOptions {
  /** Units a "select a unit" card could pick, with the reason if not. */
  unit?: { prompt: string; options: TargetOption[]; required: boolean }
  /** Squares for the optional Ice Wall or Corrupted unit ("x,y" keys). */
  square?: { prompt: string; keys: string[] }
  /** Allies with status tokens Calm Yourself could remove. */
  tokens?: { unitId: string; statuses: StatusId[] }[]
  /** Wounded allies Restore could heal, and how much each is missing. */
  heals?: { total: number; units: { unitId: string; missing: number }[] }
}

function nameOf(u: UnitState): string {
  return getCharacter(u.characterId)?.name ?? u.characterId
}

/** The unit a card is played on: its named character, or the chosen ally for generic cards. */
export function epicTarget(
  state: MatchState,
  seat: SeatId,
  card: EpicCard,
  targetUnitId: string | null | undefined,
): UnitState | null {
  if (card.characterId) {
    return state.units.find((u) => u.seat === seat && u.characterId === card.characterId && !u.downed) ?? null
  }
  const u = findUnit(state, targetUnitId)
  return u && u.seat === seat && !u.downed ? u : null
}

/**
 * Standing units an effect touches. "Ally units" are the whole team; "in Range X of this
 * unit" measures to other units, so it leaves out the unit itself (as Eagle's passive does).
 */
export function epicAffected(
  state: MatchState,
  self: UnitState,
  who: 'self' | 'allies' | 'corrupted' | 'enemies',
  range?: number,
): UnitState[] {
  if (who === 'self') return [self]
  return state.units.filter((u) => {
    if (u.downed) return false
    if (who === 'enemies' ? u.seat === self.seat : u.seat !== self.seat) return false
    if (who === 'corrupted' && !unitTraits(u).corrupted) return false
    return range === undefined || (u.id !== self.id && rangeBetween(self.pos, u.pos) <= range)
  })
}

/** Whether another standing unit is on a Downed unit's square, so it cannot be raised there. */
export function raiseBlocked(state: MatchState, u: UnitState): boolean {
  return state.units.some((o) => o.id !== u.id && !o.downed && o.pos.x === u.pos.x && o.pos.y === u.pos.y)
}

/** The Ice Wall part of an Epic, as the ability shape terrain creation works with. */
export function epicTerrainAbility(card: EpicCard, e: Extract<EpicEffect, { type: 'createTerrain' }>): Ability {
  return {
    id: card.id,
    name: card.name,
    kind: 'special',
    dice: 0,
    energy: 0,
    range: { min: 0, max: e.range },
    createTerrain: { kind: e.kind, breakable: e.breakable },
  }
}

function squareKeys(ok: (x: number, y: number) => boolean): string[] {
  const keys: string[] = []
  for (let x = 0; x < MAP_SIZE; x++) for (let y = 0; y < MAP_SIZE; y++) if (ok(x, y)) keys.push(cellKey(x, y))
  return keys
}

export function epicOptions(state: MatchState, card: EpicCard, self: UnitState): EpicOptions {
  const out: EpicOptions = {}
  const pickUnit = (prompt: string, units: UnitState[], reasonFor: (u: UnitState) => string | null) => {
    const options = units.map((u) => ({ unitId: u.id, reason: reasonFor(u) }))
    out.unit = { prompt, options, required: options.some((o) => !o.reason) }
  }
  for (const e of card.effects) {
    switch (e.type) {
      case 'status':
        if (e.who !== 'chosen-enemy') break
        pickUnit(`Enemy to gain ${e.count} ${e.status}`, epicAffected(state, self, 'enemies'), (u) => {
          const r = rangeBetween(self.pos, u.pos)
          if (e.range !== undefined && r > e.range) return `${nameOf(u)} is out of range (range ${r}, needs ${e.range}).`
          if (unitTraits(u).immune.includes(e.status)) return `${nameOf(u)} is immune to ${e.status}.`
          if (e.status === 'stunned' && u.statuses.stunned) return `${nameOf(u)} is already Stunned.`
          return null
        })
        break
      case 'removeEnergy':
        pickUnit('Enemy to lose all Energy', epicAffected(state, self, 'enemies'), () => null)
        break
      case 'raise':
        pickUnit(
          `Ally Downed this round to raise to ${e.hp} HP`,
          state.units.filter((u) => u.seat === self.seat && u.downed && !u.removed),
          (u) => {
            if (u.downedRound !== state.round) return `${nameOf(u)} was not Downed this round.`
            if (raiseBlocked(state, u)) return `Another unit is standing on ${nameOf(u)}'s square.`
            return null
          },
        )
        break
      case 'createTerrain': {
        const ability = epicTerrainAbility(card, e)
        out.square = {
          prompt: 'Square for the Ice Wall',
          keys: squareKeys((x, y) => !createTerrainError(state, self, ability, x, y)),
        }
        break
      }
      case 'spawnCorrupted':
        if (corruptedCount(state, self.seat).onBoard > 0) break
        out.square = {
          prompt: 'Square for a Corrupted unit',
          keys: squareKeys(
            (x, y) =>
              rangeBetween(self.pos, { x, y }) <= e.range &&
              !(state.terrain ?? []).some((t) => t.x === x && t.y === y) &&
              !state.units.some((u) => !u.removed && u.pos.x === x && u.pos.y === y),
          ),
        }
        break
      case 'removeTokens':
        out.tokens = epicAffected(state, self, 'allies')
          .map((u) => ({ unitId: u.id, statuses: (Object.keys(u.statuses) as StatusId[]).filter((k) => u.statuses[k]) }))
          .filter((t) => t.statuses.length)
        break
      case 'healShared':
        out.heals = {
          total: e.total,
          units: epicAffected(state, self, 'allies')
            .filter((u) => u.hp < u.maxHp)
            .map((u) => ({ unitId: u.id, missing: u.maxHp - u.hp })),
        }
        break
    }
  }
  return out
}

/** Why these choices are not legal for the card, or null. */
export function epicChoiceError(
  state: MatchState,
  card: EpicCard,
  self: UnitState,
  choices: EpicChoices,
): string | null {
  const opts = epicOptions(state, card, self)
  if (opts.unit) {
    if (choices.unitId) {
      const o = opts.unit.options.find((x) => x.unitId === choices.unitId)
      if (!o) return `${card.name}: that unit cannot be chosen.`
      if (o.reason) return o.reason
    } else if (opts.unit.required) return `${card.name}: choose a unit. ${opts.unit.prompt}.`
  }
  if (opts.square && choices.square && !opts.square.keys.includes(cellKey(choices.square.x, choices.square.y))) {
    return `${card.name}: that square is not available.`
  }
  if (opts.tokens && choices.removeTokens?.length) {
    const seen = new Set<string>()
    for (const r of choices.removeTokens) {
      if (seen.has(r.unitId)) return `${card.name} removes at most 1 token from each ally.`
      seen.add(r.unitId)
      if (!opts.tokens.find((t) => t.unitId === r.unitId)?.statuses.includes(r.status)) {
        return `${card.name}: there is no ${r.status} token to remove there.`
      }
    }
  }
  if (opts.heals && choices.heals?.length) {
    const seen = new Set<string>()
    let total = 0
    for (const h of choices.heals) {
      const u = opts.heals.units.find((x) => x.unitId === h.unitId)
      if (!u || seen.has(h.unitId) || !Number.isInteger(h.hp) || h.hp < 0 || h.hp > u.missing) {
        return `${card.name}: units cannot heal above their maximum HP.`
      }
      seen.add(h.unitId)
      total += h.hp
    }
    if (total > opts.heals.total) return `${card.name} heals up to ${opts.heals.total} HP in total.`
  }
  return null
}

/** Choices for `cardId` in the active player's hand, or null if it has no unit to affect. */
export function epicOptionsFor(
  state: MatchState,
  cardId: string,
  targetUnitId: string | null | undefined,
): EpicOptions | null {
  const card = getEpic(cardId)
  const self = card ? epicTarget(state, state.activeSeat, card, targetUnitId) : null
  return card && self ? epicOptions(state, card, self) : null
}

/** Squares a unit may take its Epic movement to (Forward, Go Forth My Minions). */
export function epicMoveCells(state: MatchState, unitId: string | null | undefined): ReachCell[] {
  const moves = state.epicMoves
  const u = findUnit(state, unitId)
  if (!moves || !u || u.downed || !moves.unitIds.includes(u.id)) return []
  const reach = reachableSquares({
    from: u.pos,
    budget: moves.spaces,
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
