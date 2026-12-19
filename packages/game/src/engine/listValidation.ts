import type {
  Character,
  EpicCard,
  GameConstants,
  TeamList,
  Upgrade,
  ValidationIssue,
} from '../types.js'
import { SLOT_TYPES } from '../types.js'
import { freeUpgradeId } from './stats.js'

export interface ListValidationContext {
  constants: GameConstants
  characters: Map<string, Character>
  upgrades: Map<string, Upgrade>
  epics: Map<string, EpicCard>
}

export function unitPoints(
  characterId: string,
  upgradeIds: string[],
  ctx: ListValidationContext,
): number {
  const c = ctx.characters.get(characterId)
  if (!c) return 0
  let pts = c.points
  const free = freeUpgradeId(c, upgradeIds)
  for (const uid of upgradeIds) {
    const u = ctx.upgrades.get(uid)
    if (u && uid !== free) pts += u.points
  }
  return pts
}

export function teamPoints(list: TeamList, ctx: ListValidationContext): number {
  return list.units.reduce((sum, u) => sum + unitPoints(u.characterId, u.upgradeIds, ctx), 0)
}

/**
 * Whether `character` may equip `upgrade` next to its other `equipped` upgrades. One of those
 * can take away a keyword the upgrade needs (Illicit Substance: no longer MORTAL).
 */
export function upgradeAllowed(character: Character, upgrade: Upgrade, equipped: readonly Upgrade[] = []): boolean {
  const r = upgrade.restrictions
  if (!r) return true
  const checks: boolean[] = []
  if (r.factions?.length) checks.push(r.factions.includes(character.faction))
  if (r.characters?.length) checks.push(r.characters.includes(character.id))
  if (r.keywords?.length) {
    const lost = equipped.flatMap((u) => u.effects.flatMap((e) => (e.type === 'loseKeyword' ? [e.keyword.toLowerCase()] : [])))
    const has = character.keywords.map((k) => k.toLowerCase()).filter((k) => !lost.includes(k))
    checks.push(r.keywords.some((k) => has.includes(k.toLowerCase())))
  }
  if (checks.length === 0) return true
  return checks.some(Boolean)
}

export function validateTeam(list: TeamList, ctx: ListValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const pts = teamPoints(list, ctx)
  if (pts > ctx.constants.teamPointCap) {
    issues.push({
      level: 'error',
      message: `Team is ${pts} points (max ${ctx.constants.teamPointCap}).`,
      path: 'points',
    })
  }

  const counts = new Map<string, number>()
  for (const unit of list.units) {
    const c = ctx.characters.get(unit.characterId)
    if (!c) {
      issues.push({ level: 'error', message: `Unknown character: ${unit.characterId}`, path: unit.characterId })
      continue
    }
    if (c.faction !== list.faction) {
      issues.push({
        level: 'error',
        message: `${c.name} is not a ${list.faction} unit.`,
        path: unit.characterId,
      })
    }
    if (c.draftable === false) {
      issues.push({
        level: 'error',
        message: `${c.name} cannot be added while building a team.`,
        path: unit.characterId,
      })
    }
    counts.set(unit.characterId, (counts.get(unit.characterId) ?? 0) + 1)

    for (const slot of SLOT_TYPES) {
      const used = unit.upgradeIds.filter((id) => ctx.upgrades.get(id)?.slot === slot).length
      if (used > c.slots[slot]) {
        issues.push({
          level: 'error',
          message: `${c.name} has ${used} ${slot} upgrades (slots: ${c.slots[slot]}).`,
          path: unit.characterId,
        })
      }
    }

    const seen = new Set<string>()
    const equipped = unit.upgradeIds.flatMap((id) => ctx.upgrades.get(id) ?? [])
    for (const uid of unit.upgradeIds) {
      if (seen.has(uid)) {
        issues.push({
          level: 'error',
          message: `${c.name} cannot have two copies of the same upgrade.`,
          path: uid,
        })
      }
      seen.add(uid)
      const u = ctx.upgrades.get(uid)
      if (!u) {
        issues.push({ level: 'error', message: `Unknown upgrade: ${uid}`, path: uid })
        continue
      }
      if (!upgradeAllowed(c, u, equipped)) {
        issues.push({
          level: 'error',
          message: `${c.name} cannot equip ${u.name}.`,
          path: uid,
        })
      }
    }
  }

  for (const [id, count] of counts) {
    const c = ctx.characters.get(id)!
    const max = c.copies ?? 1
    if (count > max) {
      issues.push({
        level: 'error',
        message: `Too many copies of ${c.name} (${count}/${max}).`,
        path: id,
      })
    }
  }

  if (list.epicIds.length !== ctx.constants.epicDeckSize) {
    issues.push({
      level: 'error',
      message: `Epic deck must have exactly ${ctx.constants.epicDeckSize} cards (has ${list.epicIds.length}).`,
      path: 'epics',
    })
  }

  const epicSeen = new Set<string>()
  for (const eid of list.epicIds) {
    if (epicSeen.has(eid)) {
      issues.push({ level: 'error', message: `Duplicate epic card: ${eid}`, path: eid })
    }
    epicSeen.add(eid)
    const e = ctx.epics.get(eid)
    if (!e) {
      issues.push({ level: 'error', message: `Unknown epic: ${eid}`, path: eid })
      continue
    }
    if (e.characterId && !list.units.some((u) => u.characterId === e.characterId)) {
      issues.push({
        level: 'error',
        message: `${e.name} requires ${e.characterId} on your team.`,
        path: eid,
      })
    }
  }

  return issues
}
