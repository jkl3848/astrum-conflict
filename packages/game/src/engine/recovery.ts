import type { GameConstants, StatusDef, StatusId, UnitState } from '../types.js'

/** Statuses that lose a token each Refresh, when no status definitions are supplied. */
const REFRESH_REMOVABLE: StatusId[] = ['bleed', 'slow', 'stunned', 'stealth', 'heat', 'exposed']

export interface BleedResult {
  unitId: string
  damage: number
  hp: number
  /** True if this bleed took the unit to 0 HP. */
  downed: boolean
}

/**
 * Bleed: "At the start of the Refresh Phase, take 1 damage" (16-status-effects). Bleed
 * stacks, so each Bleed token deals 1. Damage from status effects ignores Armor. Units
 * immune to Bleed take none (`isImmune`).
 */
export function applyBleedDamage(
  units: UnitState[],
  isImmune: (u: UnitState) => boolean = () => false,
): { units: UnitState[]; results: BleedResult[] } {
  const results: BleedResult[] = []
  const next = units.map((u) => {
    if (u.downed) return u
    const bleed = u.statuses.bleed ?? 0
    if (bleed <= 0 || isImmune(u)) return u
    const hp = Math.max(0, u.hp - bleed)
    results.push({ unitId: u.id, damage: u.hp - hp, hp, downed: hp === 0 })
    return { ...u, hp, downed: hp === 0 ? true : u.downed }
  })
  return { units: next, results }
}

/**
 * Recovery phase steps 1, 2 and 4 (07-gameplay-overview) for standing units: unexhaust,
 * replenish Energy (a Stunned unit cannot gain Energy, so it recovers with 0), ready for the
 * next round with fresh free movement, then remove 1 of each status token. Shield tokens
 * are not removed (16-status-effects). Downed units are left untouched.
 */
export function refreshPhase(
  units: UnitState[],
  opts: {
    constants: Pick<GameConstants, 'freeMovement'>
    statusDefs?: readonly StatusDef[]
    /** Free movement for a unit (with its "+X Movement" bonuses); defaults to the constant. */
    freeMovement?: (u: UnitState) => number
  },
): UnitState[] {
  const removable = opts.statusDefs
    ? opts.statusDefs.filter((d) => d.removedOnRefresh).map((d) => d.id)
    : REFRESH_REMOVABLE
  return units.map((u) => {
    if (u.downed) return u
    const statuses = { ...u.statuses }
    for (const id of removable) {
      if (id === 'shield') continue
      const n = statuses[id]
      if (n === undefined) continue
      if (n <= 1) delete statuses[id]
      else statuses[id] = n - 1
    }
    const next = {
      ...u,
      energy: u.statuses.stunned ? 0 : u.maxEnergy,
      activated: false,
      exhausted: [],
      freeMoveRemaining: opts.constants.freeMovement,
      statuses,
    }
    if (opts.freeMovement) next.freeMoveRemaining = opts.freeMovement(next)
    return next
  })
}
