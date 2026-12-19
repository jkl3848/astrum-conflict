import { allStatuses, gameConstants, getCharacter, getUpgrade } from '../content/bundle.js'
import { distance } from '../engine/distance.js'
import { deriveUnitStats } from '../engine/stats.js'
import type { Ability, Pos, StatusId, Upgrade, UpgradeEffect, UpgradeLimits, UnitState } from '../types.js'

/** Rules-derived facts about a unit that are written on its card (keywords and passive text). */
export interface UnitTraits {
  /** Upper-cased keywords from the card, upgrades, and keyword-like passive sentences. */
  keywords: string[]
  flight: boolean
  /** Armor:X — reduces incoming attack damage by X (rules 15-keywords). */
  armor: number
  /** Immune:_ — statuses the unit cannot be affected by. */
  immune: StatusId[]
  /** Counter — after being attacked, makes a basic attack against the attacker. */
  counter: boolean
  /** A Corrupted unit: removed from the board at 0 HP rather than Downed. */
  corrupted: boolean
}

export const CORRUPTED_ID = 'corrupted'

export function upgradesOf(u: Pick<UnitState, 'upgradeIds'>): Upgrade[] {
  return u.upgradeIds.map((id) => getUpgrade(id)).filter((up): up is Upgrade => Boolean(up))
}

export interface UpgradeRule<T extends UpgradeEffect['type']> {
  /** Upgrade id: also the key its Exhaust and Usage are tracked under. */
  id: string
  name: string
  effect: Extract<UpgradeEffect, { type: T }>
}

/** The unit's upgrade effects of one type. */
export function upgradeRules<T extends UpgradeEffect['type']>(
  u: Pick<UnitState, 'upgradeIds'>,
  type: T,
): UpgradeRule<T>[] {
  return upgradesOf(u).flatMap((up) =>
    up.effects
      .filter((e): e is Extract<UpgradeEffect, { type: T }> => e.type === type)
      .map((effect) => ({ id: up.id, name: up.name, effect })),
  )
}

/** Whether an upgrade effect is neither exhausted nor out of uses. */
export function upgradeReady(u: Pick<UnitState, 'exhausted' | 'usesSpent'>, rule: { id: string; effect: UpgradeLimits }): boolean {
  if (rule.effect.exhaust && u.exhausted.includes(rule.id)) return false
  return rule.effect.usage === undefined || (u.usesSpent?.[rule.id] ?? 0) < rule.effect.usage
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
  if (!c) return { keywords: [], flight: false, armor: 0, immune: [], counter: false, corrupted: false }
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
  // Reaper prints COUNTER as a passive ability rather than a keyword.
  const counter = keywords.includes('COUNTER') || stats.abilities.some((a) => a.id === 'counter' && a.passive)
  return {
    keywords,
    flight: keywords.includes('FLIGHT'),
    armor,
    immune,
    counter,
    corrupted: u.characterId === CORRUPTED_ID,
  }
}

/** "+X MOVEMENT" sentences, optionally "... WHILE THIS UNIT HAS <STATUS>". */
const MOVEMENT_BONUS = /^(?:GAIN\s+)?\+(\d+)\s+MOVEMENT(?:\s+WHILE THIS UNIT HAS\s+(\w+))?$/

/**
 * Free movement for a unit's activation: the base Free Movement plus "+X Movement" from its
 * passive and upgrades (rules 10-movement: bonus movement applies only to Free Movement).
 * Bonuses conditional on a status ("+1 MOVEMENT WHILE THIS UNIT HAS STEALTH") count only
 * while the unit has it. Slow is not applied here.
 */
export function freeMovementFor(
  u: Pick<UnitState, 'characterId' | 'upgradeIds' | 'statuses' | 'moveBonus'>,
): number {
  const c = getCharacter(u.characterId)
  const texts = [c?.passive ?? '', ...upgradesOf(u).map((up) => up.text)]
  let bonus = 0
  for (const text of texts) {
    for (const raw of text.split('.')) {
      const m = MOVEMENT_BONUS.exec(raw.trim().toUpperCase())
      if (!m) continue
      const status = m[2]?.toLowerCase() as StatusId | undefined
      if (status && !u.statuses[status]) continue
      bonus += Number(m[1])
    }
  }
  return gameConstants.freeMovement + bonus + (u.moveBonus ?? 0)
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

/** Attack and heal abilities that roll dice resolve against a declared target (area attacks pick their own). */
export function abilityNeedsTarget(ability: Ability): boolean {
  return (
    Boolean(ability.consume || ability.raise || ability.drain) ||
    (ability.dice > 0 &&
      !ability.area &&
      (ability.kind === 'melee' || ability.kind === 'ranged' || ability.kind === 'heal'))
  )
}

/** The ability's target is the unit it removes (Failed Subject, Consume, Corruption), not a heal target. */
export function consumesTarget(ability: Ability): boolean {
  return Boolean(ability.consume) && ability.kind !== 'heal'
}

/** Most status tokens an X-cost ability (Nova Burst) can spend: all the unit has. */
export function maxX(ability: Ability, u: Pick<UnitState, 'statuses'>): number {
  return ability.xFromStatus ? (u.statuses[ability.xFromStatus] ?? 0) : 0
}

/**
 * An X-cost ability (Nova Burst) resolved for spending `x` tokens (default: all of them):
 * X dice for X Energy. `x` is clamped to what the unit has.
 */
export function resolveX(ability: Ability, u: Pick<UnitState, 'statuses'>, x?: number | null): Ability {
  if (!ability.xFromStatus) return ability
  const max = maxX(ability, u)
  const n = Math.max(0, Math.min(max, x ?? max))
  return { ...ability, dice: n, energy: n }
}

/** Effects written in a character's passive text that the engine applies. */
export interface PassiveEffects {
  /** Eagle: at the start of the Recovery Phase, allies in range gain +N max Energy for the round. */
  recoveryEnergyAura?: { range: number; amount: number }
  /** Blaze: at the end of the Recovery Phase, gain N tokens of a status. */
  recoveryGain?: { status: StatusId; count: number }
  /** Starlight Defender: once per game, during the Recovery Phase, may gain N tokens of a status. */
  recoveryChoice?: { status: StatusId; count: number }
  /** Blaze: these statuses are not removed during the Remove Status Tokens step. */
  keepsStatuses: StatusId[]
  /** Wolffe: attacking a target at this range or farther ignores Armor. */
  ignoreArmorFromRange?: number
  /** Dr Ivanto: when healing a unit, if a crit is rolled, heal yourself for N HP. */
  healCritSelf?: number
  /** Divinity: when you heal a unit, you may remove 1 status token on that unit. */
  healCleanse: boolean
}

export function passiveEffects(u: Pick<UnitState, 'characterId'>): PassiveEffects {
  const text = (getCharacter(u.characterId)?.passive ?? '').toUpperCase()
  const out: PassiveEffects = { keepsStatuses: [], healCleanse: false }
  let m = /START OF THE RECOVERY PHASE, ALLY UNITS IN RANGE (\d+) GAIN \+(\d+) MAX ENERGY/.exec(text)
  if (m) out.recoveryEnergyAura = { range: Number(m[1]), amount: Number(m[2]) }
  m = /END OF THE RECOVERY PHASE, GAIN (\d+) (\w+?)( TOKENS?)?\./.exec(text)
  if (m && isStatus(m[2])) out.recoveryGain = { status: m[2].toLowerCase() as StatusId, count: Number(m[1]) }
  m = /ONCE PER GAME, DURING THE RECOVERY PHASE, THIS UNIT MAY GAIN (\d+) (\w+)/.exec(text)
  if (m && isStatus(m[2])) out.recoveryChoice = { status: m[2].toLowerCase() as StatusId, count: Number(m[1]) }
  for (const k of text.matchAll(/(\w+?)( TOKENS)? ARE NOT REMOVED DURING THE REMOVE STATUS TOKENS STEP/g)) {
    if (isStatus(k[1])) out.keepsStatuses.push(k[1].toLowerCase() as StatusId)
  }
  m = /TARGET AT RANGE (\d+) OR FARTHER, IGNORE ARMOR/.exec(text)
  if (m) out.ignoreArmorFromRange = Number(m[1])
  m = /WHEN HEALING A UNIT, IF A CRIT IS ROLLED, HEAL YOURSELF FOR (\d+) HP/.exec(text)
  if (m) out.healCritSelf = Number(m[1])
  out.healCleanse = /WHEN YOU HEAL A UNIT, YOU MAY REMOVE 1 EFFECT TOKEN/.test(text)
  return out
}

function isStatus(word: string): boolean {
  return allStatuses.some((st) => st.id === word.toLowerCase())
}

/** Single-target attacks can also target Breakable terrain (an Ice Wall). */
export function canTargetTerrain(ability: Ability): boolean {
  return (
    (ability.dice > 0 || Boolean(ability.xFromStatus)) &&
    !ability.area &&
    !ability.consume &&
    (ability.kind === 'melee' || ability.kind === 'ranged')
  )
}

/**
 * Passive "+N DEFENSE FOR EVERY CORRUPTED UNIT IN RANGE R" (Siphon): returns {per, range}, or
 * null if the unit has no such passive.
 */
export function corruptedDefenseAura(unit: Pick<UnitState, 'characterId'>): { per: number; range: number } | null {
  const text = getCharacter(unit.characterId)?.passive ?? ''
  const m = /\+(\d+) DEFENSE FOR EVERY CORRUPTED UNIT IN RANGE (\d+)/i.exec(text)
  return m ? { per: Number(m[1]), range: Number(m[2]) } : null
}

/** Why a unit cannot use `ability` again yet (Exhaust / Usage:X), or null. */
export function abilitySpentReason(u: Pick<UnitState, 'exhausted' | 'usesSpent'>, ability: Ability): string | null {
  if (ability.passive) return `${ability.name} is not an action.`
  if (ability.exhaust && u.exhausted.includes(ability.id)) return `${ability.name} is exhausted until the Recovery Phase.`
  if (ability.usage !== undefined && (u.usesSpent?.[ability.id] ?? 0) >= ability.usage) {
    return `${ability.name} has no uses left (Usage: ${ability.usage}).`
  }
  return null
}

export function formatRange(ability: Pick<Ability, 'range'>): string {
  const { min, max } = ability.range
  return min === max ? `${min}` : `${min}–${max}`
}
