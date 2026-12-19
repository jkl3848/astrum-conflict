import type { Ability, Character, Upgrade } from '../types.js'

export interface DerivedUnitStats {
  character: Character
  hp: number
  energy: number
  defense: number
  points: number
  keywords: string[]
  abilities: Ability[]
}

/**
 * The upgrade a character's passive lets it equip for no points ("ON SETUP, YOU MAY EQUIP
 * ADRENALINE OR POISON FOR FREE": the first of those it has), or null.
 */
export function freeUpgradeId(character: Character, upgradeIds: readonly string[]): string | null {
  const m = /EQUIP ([A-Z' -]+?) OR ([A-Z' -]+?) FOR FREE/i.exec(character.passive ?? '')
  if (!m) return null
  const names = [m[1], m[2]].map((n) => n.trim().toLowerCase().replace(/\s+/g, '-'))
  return upgradeIds.find((id) => names.includes(id)) ?? null
}

export function deriveUnitStats(
  character: Character,
  upgrades: Upgrade[],
): DerivedUnitStats {
  let hp = character.hp
  let energy = character.energy
  let defense = character.defense
  let points = character.points
  let keywords = [...character.keywords]
  const abilities: Ability[] = character.abilities.map((a) => ({ ...a, range: { ...a.range } }))

  const free = freeUpgradeId(
    character,
    upgrades.map((u) => u.id),
  )
  for (const u of upgrades) {
    if (u.id !== free) points += u.points
    for (const effect of u.effects) {
      if (effect.type === 'stat') {
        if (effect.stat === 'hp') hp += effect.delta
        if (effect.stat === 'energy') energy += effect.delta
        if (effect.stat === 'defense') defense += effect.delta
        if (effect.stat === 'points') points += effect.delta
      } else if (effect.type === 'keyword') {
        if (!keywords.includes(effect.keyword)) keywords.push(effect.keyword)
      } else if (effect.type === 'loseKeyword') {
        keywords = keywords.filter((k) => k.toLowerCase() !== effect.keyword.toLowerCase())
      } else if (effect.type === 'grantAbility') {
        abilities.push({ ...effect.ability, range: { ...effect.ability.range } })
      } else if (effect.type === 'modifyAbility') {
        const ab = abilities.find((a) => a.id === effect.abilityId)
        if (ab) {
          if (effect.dice !== undefined) ab.dice = effect.dice
          if (effect.energy !== undefined) ab.energy = effect.energy
          if (effect.modifier !== undefined) ab.modifier = (ab.modifier ?? 0) + effect.modifier
          if (effect.range) ab.range = { ...effect.range }
        }
      }
    }
  }

  return { character, hp, energy, defense, points, keywords, abilities }
}
