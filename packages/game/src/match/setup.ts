import { allCharacters, allEpics, allUpgrades, gameConstants, getCharacter } from '../content/bundle.js'
import { deriveUnitStats } from '../engine/stats.js'
import type { TeamList, Upgrade, UnitState } from '../types.js'
import { clampCell, startingSquares, type SeatId } from './board.js'
import { freeMovementFor } from './rules.js'

export type Rng = () => number

function upgradesFor(ids: readonly string[]): Upgrade[] {
  return ids
    .map((id) => allUpgrades.find((u) => u.id === id))
    .filter((u): u is Upgrade => Boolean(u))
}

/** Points a unit is worth (character + upgrades), 0 if the character is unknown. */
export function unitEliminationPoints(unit: Pick<UnitState, 'characterId' | 'upgradeIds'>): number {
  const char = getCharacter(unit.characterId)
  return char ? deriveUnitStats(char, upgradesFor(unit.upgradeIds)).points : 0
}

export function makeUnit(
  id: string,
  seat: SeatId,
  characterId: string,
  x: number,
  y: number,
  upgradeIds: readonly string[] = [],
): UnitState {
  const c = getCharacter(characterId)
  if (!c) throw new Error(`Unknown character ${characterId}`)
  const stats = deriveUnitStats(c, upgradesFor(upgradeIds))
  const unit: UnitState = {
    id,
    seat,
    characterId,
    upgradeIds: [...upgradeIds],
    pos: { x: clampCell(x), y: clampCell(y), elev: 0 },
    hp: stats.hp,
    maxHp: stats.hp,
    energy: stats.energy,
    maxEnergy: stats.energy,
    defense: stats.defense,
    statuses: {},
    activated: false,
    exhausted: [],
    downed: false,
    freeMoveRemaining: gameConstants.freeMovement,
  }
  unit.freeMoveRemaining = freeMovementFor(unit)
  return unit
}

/** Deploy a list into its seat's starting zone, filling row by row. Unit ids are `${seat}-${characterId}-${index}`. */
export function placeList(seat: SeatId, list: TeamList): UnitState[] {
  const squares = startingSquares(seat)
  return list.units.map((u, i) => {
    const spot = squares[i % squares.length]
    const extra = Math.floor(i / squares.length)
    return makeUnit(`${seat}-${u.characterId}-${i}`, seat, u.characterId, spot.x + extra, spot.y, u.upgradeIds)
  })
}

/** Fisher-Yates shuffle using the injected RNG. Does not mutate input. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Build a shuffled Epic deck for a list: its chosen epics, or (if none chosen) a random
 * selection of generic epics plus epics tied to characters on the list.
 */
export function epicDeckForList(list: TeamList, rng: Rng): string[] {
  if (list.epicIds.length) return shuffle(list.epicIds, rng)
  const unitIds = new Set(list.units.map((u) => u.characterId))
  const pool = allEpics.filter((e) => !e.characterId || unitIds.has(e.characterId)).map((e) => e.id)
  return shuffle(pool, rng).slice(0, gameConstants.epicDeckSize)
}

/** The practice lists used by "quick start": first three draftable characters per faction. */
export function sampleLists(): { A: TeamList; B: TeamList } {
  const heroes = allCharacters.filter((c) => c.faction === 'heroes' && c.draftable !== false).slice(0, 3)
  const villains = allCharacters.filter((c) => c.faction === 'villains' && c.draftable !== false).slice(0, 3)
  return {
    A: {
      name: 'Sample Heroes',
      faction: 'heroes',
      units: heroes.map((c) => ({ characterId: c.id, upgradeIds: [] })),
      epicIds: [],
    },
    B: {
      name: 'Sample Villains',
      faction: 'villains',
      units: villains.map((c) => ({ characterId: c.id, upgradeIds: [] })),
      epicIds: [],
    },
  }
}
