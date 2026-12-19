import { z } from 'zod'

export const rangeSchema = z.object({
  min: z.number().int().min(0),
  max: z.number().int().min(0),
})

const statusIdSchema = z.enum(['bleed', 'slow', 'stunned', 'shield', 'stealth', 'heat', 'exposed'])

const statusGainSchema = z.object({
  status: z.enum(['bleed', 'slow', 'stunned', 'shield', 'stealth', 'heat', 'exposed']),
  count: z.number().int().min(1),
})

export const abilitySchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['melee', 'ranged', 'heal', 'special']),
  dice: z.number().int().min(0),
  energy: z.number().int().min(0),
  range: rangeSchema,
  modifier: z.number().int().optional(),
  text: z.string().optional(),
  exhaust: z.boolean().optional(),
  usage: z.number().int().optional(),
  /** Status tokens the target gains when the attack hits (rules 16-status-effects). */
  onHit: z.array(statusGainSchema).optional(),
  onCrit: z.array(statusGainSchema).optional(),
  area: z.enum(['all', 'enemies']).optional(),
  choose: statusGainSchema.optional(),
  splash: z.object({ range: z.number().int().min(0) }).optional(),
  self: z
    .object({
      heal: z.number().int().min(1).optional(),
      healDice: z.number().int().min(1).optional(),
      healModifier: z.number().int().optional(),
      energy: z.number().int().min(1).optional(),
      statuses: z.array(statusGainSchema).optional(),
    })
    .optional(),
  noCounter: z.boolean().optional(),
  targetsSelf: z.boolean().optional(),
  passive: z.boolean().optional(),
  corruptOnDown: z.boolean().optional(),
  consume: z
    .object({
      kind: z.enum(['corrupted', 'downed']),
      range: z.number().int().min(0).optional(),
      corrupt: z.boolean().optional(),
    })
    .optional(),
  raise: z.object({ hp: z.number().int().min(1) }).optional(),
  drain: z.boolean().optional(),
  removeTerrain: z.object({ range: z.number().int().min(0) }).optional(),
  xFromStatus: statusIdSchema.optional(),
  boostFromStatus: statusIdSchema.optional(),
  bonusDicePerTargetStatus: z.object({ status: statusIdSchema, dice: z.number().int().min(1) }).optional(),
  onDamageHealSelfDice: z.number().int().min(1).optional(),
  critBlocksShield: z.boolean().optional(),
  blast: z.object({ range: z.number().int().min(0) }).optional(),
  createTerrain: z.object({ kind: z.enum(['ice-wall']), breakable: z.number().int().min(1) }).optional(),
})

export const characterSchema = z.object({
  id: z.string(),
  name: z.string(),
  faction: z.enum(['heroes', 'villains']),
  points: z.number().int().min(0),
  hp: z.number().int().positive(),
  energy: z.number().int().min(0),
  defense: z.number().int().min(0),
  keywords: z.array(z.string()),
  copies: z.number().int().positive().optional(),
  slots: z.object({
    gear: z.number().int().min(0),
    trait: z.number().int().min(0),
    power: z.number().int().min(0),
  }),
  abilities: z.array(abilitySchema),
  passive: z.string().optional(),
  artKey: z.string().optional(),
  draftable: z.boolean().optional(),
})

const upgradeStatus = z.enum(['bleed', 'slow', 'stunned', 'shield', 'stealth', 'heat', 'exposed'])
const upgradeGain = z.object({ status: upgradeStatus, count: z.number().int().min(1) })
const upgradeLimits = { exhaust: z.boolean().optional(), usage: z.number().int().min(1).optional() }

export const upgradeEffectSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stat'),
    stat: z.enum(['hp', 'energy', 'defense', 'points']),
    delta: z.number().int(),
  }),
  z.object({
    type: z.literal('grantAbility'),
    ability: abilitySchema,
  }),
  z.object({
    type: z.literal('modifyAbility'),
    abilityId: z.string(),
    dice: z.number().int().optional(),
    energy: z.number().int().optional(),
    modifier: z.number().int().optional(),
    range: rangeSchema.optional(),
  }),
  z.object({
    type: z.literal('keyword'),
    keyword: z.string(),
  }),
  z.object({
    type: z.literal('loseKeyword'),
    keyword: z.string(),
  }),
  z.object({
    type: z.literal('defenseBonus'),
    amount: z.number().int(),
    when: z.enum(['near-objective', 'per-downed-ally', 'has-bleed', 'ranged-attack']),
    range: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal('gainShield'),
    when: z.enum(['ally-downed', 'low-hp']),
    hp: z.number().int().min(1).optional(),
    ...upgradeLimits,
  }),
  z.object({ type: z.literal('statusAura'), range: z.number().int().min(0), ...upgradeGain.shape }),
  z.object({ type: z.literal('moveWithStatus'), status: upgradeStatus }),
  z.object({
    type: z.literal('strike'),
    kind: z.enum(['melee', 'ranged']).optional(),
    onHit: upgradeGain.optional(),
    onCrit: upgradeGain.optional(),
    critDamage: z.number().int().min(1).optional(),
  }),
  z.object({
    type: z.literal('dieControl'),
    mode: z.enum(['boost', 'reroll', 'six']),
    energy: z.number().int().min(0).optional(),
    ...upgradeLimits,
  }),
  z.object({ type: z.literal('forceReroll'), ...upgradeLimits }),
  z.object({ type: z.literal('damagedMove'), spaces: z.number().int().min(1), ...upgradeLimits }),
  z.object({ type: z.literal('endMove'), spaces: z.number().int().min(1), ifNotAttacked: z.boolean().optional() }),
  z.object({ type: z.literal('guard'), range: z.number().int().min(0) }),
  z.object({ type: z.literal('raiseAlly'), hp: z.number().int().min(1), ...upgradeLimits }),
  z.object({
    type: z.literal('overwatch'),
    range: z.number().int().min(0),
    dice: z.number().int().min(1),
    modifier: z.number().int(),
  }),
  z.object({
    type: z.literal('text'),
  }),
])

export const upgradeSchema = z.object({
  id: z.string(),
  name: z.string(),
  points: z.number().int().min(0),
  slot: z.enum(['gear', 'trait', 'power']),
  restrictions: z
    .object({
      factions: z.array(z.enum(['heroes', 'villains'])).optional(),
      characters: z.array(z.string()).optional(),
      keywords: z.array(z.string()).optional(),
    })
    .optional(),
  text: z.string(),
  effects: z.array(upgradeEffectSchema),
  attackLine: z
    .object({
      dice: z.number().int().optional(),
      range: rangeSchema.optional(),
      energy: z.number().int().optional(),
      modifier: z.number().int().optional(),
      kind: z.enum(['melee', 'ranged', 'heal', 'special']).optional(),
    })
    .optional(),
})

const count = z.number().int().min(1)
const epicRange = z.number().int().min(0)
const epicEffectSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('heal'),
    who: z.enum(['self', 'allies', 'corrupted']),
    hp: z.union([count, z.literal('max')]),
    range: epicRange.optional(),
  }),
  z.object({ type: z.literal('healShared'), total: count }),
  z.object({ type: z.literal('removeTokens') }),
  z.object({ type: z.literal('boostEnergy'), amount: count }),
  z.object({ type: z.literal('raise'), hp: count }),
  z.object({ type: z.literal('move'), who: z.enum(['allies', 'corrupted']), spaces: count }),
  z.object({ type: z.literal('spawnCorrupted'), range: epicRange }),
  z.object({
    type: z.literal('status'),
    who: z.enum(['self', 'enemies', 'chosen-enemy']),
    status: statusIdSchema,
    count,
    range: epicRange.optional(),
  }),
  z.object({ type: z.literal('freeMovement'), amount: count }),
  z.object({ type: z.literal('finalShot'), abilityId: z.string() }),
  z.object({ type: z.literal('removeEnergy') }),
  z.object({ type: z.literal('damageWithStatus'), status: statusIdSchema, damage: count }),
  z.object({ type: z.literal('createTerrain'), kind: z.enum(['ice-wall']), breakable: count, range: epicRange }),
])

export const epicSchema = z.object({
  id: z.string(),
  name: z.string(),
  characterId: z.string().optional(),
  text: z.string(),
  effects: epicEffectSchema.array().min(1),
})

export const statusSchema = z.object({
  id: z.string(),
  name: z.string(),
  short: z.string(),
  stacks: z.boolean().optional(),
  max: z.number().int().optional(),
  removedOnRefresh: z.boolean().optional(),
})

export const scenarioSchema = z.object({
  id: z.string(),
  name: z.string(),
  setup: z.string(),
  gameplay: z.string(),
  scoring: z.string(),
  startingPlayer: z.enum(['A', 'B', 'villains', 'heroes']),
  objectivePoints: z.number().int(),
})

export const constantsSchema = z.object({
  teamPointCap: z.number().int(),
  freeMovement: z.number().int(),
  maxRounds: z.number().int(),
  epicDeckSize: z.number().int(),
  defendEnergyCost: z.number().int(),
  objectiveActionCost: z.number().int(),
  mapSize: z.number().int(),
  tileSize: z.number().int(),
  startingZoneSize: z.number().int(),
  healThreshold: z.number().int(),
  rerollEnergyCost: z.number().int(),
  diagonalAlternating: z.boolean(),
})

export const glossaryEntrySchema = z.object({
  id: z.string(),
  term: z.string(),
  aliases: z.array(z.string()).optional(),
  short: z.string(),
  icon: z.string().optional(),
  section: z.string().optional(),
})
