import { allStatuses, gameConstants, getCharacter, getUpgrade } from '../content/bundle.js'
import { distance } from '../engine/distance.js'
import { deriveUnitStats } from '../engine/stats.js'
import type { Ability, Pos, StatusId, Upgrade, UnitState } from '../types.js'

/** Rules-derived facts about a unit that are written on its card (keywords and passive text). */
export interface UnitTraits {
  /** Upper-cased keywords from the card, upgrades, and keyword-like passive sentences. */
  keywords: string[]
  flight: boolean
  /** Armor:X — reduces incoming attack damage by X (rules 15-keywords). */
  armor: number
  /** Immune:_ — statuses the unit cannot be affected by. */
  immune: StatusId[]
}

export function upgradesOf(u: Pick<UnitState, 'upgradeIds'>): Upgrade[] {
  return u.upgradeIds.map((id) => getUpgrade(id)).filter((up): up is Upgrade => Boolean(up))
}

/** Abilities a unit has after upgrades. */
export function unitAbilities(u: Pick<UnitState, 'characterId' | 'upgradeIds'>): Ability[] {
  const c = getCharacter(u.characterId)
  return c ? deriveUnitStats(c, upgradesOf(u)).abilities : []
}

const STATUS_IDS = new Set<string>(allStatuses.map((s) => s.id))

/**
 * Keywords come from the card's keyword line and upgrades, but several cards put keywords
 * in their passive text instead (e.g. Eagle's "FLIGHT.", Mountain Jack's "IMMUNE: BLEED.
 * ARMOR: 1."). Each passive sentence that is exactly a keyword is treated as one.
 */
export function unitTraits(u: Pick<UnitState, 'characterId' | 'upgradeIds'>): UnitTraits {
  const c = getCharacter(u.characterId)
  if (!c) return { keywords: [], flight: false, armor: 0, immune: [] }
  const stats = deriveUnitStats(c, upgradesOf(u))
  const sentences = (c.passive ?? '').split('.').map((t) => t.trim())
  const keywords = [...stats.keywords, ...sentences]
    .map((k) => k.trim().toUpperCase())
    .filter((k) => k.length > 0)
  let armor = 0
  const immune: StatusId[] = []
  for (const k of keywords) {
    const a = /^ARMOR\s*:\s*(\d+)$/.exec(k)
    if (a) armor = Math.max(armor, Number(a[1]))
    const im = /^IMMUNE\s*:\s*(.+)$/.exec(k)
    if (im) {
      for (const part of im[1].split(/[,/]| AND /)) {
        const id = part.trim().toLowerCase()
        if (STATUS_IDS.has(id) && !immune.includes(id as StatusId)) immune.push(id as StatusId)
      }
    }
  }
  return { keywords, flight: keywords.includes('FLIGHT'), armor, immune }
}

/**
 * Range between two units. Abilities list ranges like 0–2 and melee attacks of range 0–0,
 * and Eagle's Soaring Strike moves "to range 0 of the target" — since units cannot share a
 * square, range 0 must be base contact. So range is the number of squares between the two
 * units: the alternating-diagonal distance minus 1 (adjacent = 0, one square gap = 1).
 */
export function rangeBetween(a: Pos, b: Pos): number {
  return distance(a, b, gameConstants.diagonalAlternating) - 1
}

/** Attack and heal abilities that roll dice resolve against a declared target. */
export function abilityNeedsTarget(ability: Ability): boolean {
  return ability.dice > 0 && (ability.kind === 'melee' || ability.kind === 'ranged' || ability.kind === 'heal')
}

export function formatRange(ability: Pick<Ability, 'range'>): string {
  const { min, max } = ability.range
  return min === max ? `${min}` : `${min}–${max}`
}
