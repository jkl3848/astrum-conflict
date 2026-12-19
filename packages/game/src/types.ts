export type Faction = 'heroes' | 'villains'
/** Upgrade slots: gear (wrench icon), trait (brain), power (starburst). */
export type SlotType = 'gear' | 'trait' | 'power'
export const SLOT_TYPES: readonly SlotType[] = ['gear', 'trait', 'power']
export type AttackKind = 'melee' | 'ranged' | 'heal' | 'special'
export type StatusId =
  | 'bleed'
  | 'slow'
  | 'stunned'
  | 'shield'
  | 'stealth'
  | 'heat'
  | 'exposed'

export interface RangeSpec {
  min: number
  max: number
}

export interface Ability {
  id: string
  name: string
  kind: AttackKind
  dice: number
  energy: number
  range: RangeSpec
  modifier?: number
  text?: string
  exhaust?: boolean
  usage?: number
  /** Status tokens the target gains when the attack hits (rules 16-status-effects). */
  onHit?: StatusGain[]
  /** Status tokens a hit target gains if any die rolled a 6 (e.g. Scythe). */
  onCrit?: StatusGain[]
  /**
   * Multi-target (rules 11-combat "Multi-target"): one roll against every unit in range
   * ('all') or every enemy in range ('enemies'), each using its own Defense.
   */
  area?: 'all' | 'enemies'
  /** After the roll, the attacker picks one hit target to gain this (e.g. Timber!). */
  choose?: StatusGain
  /** After attacking, roll the same attack against each unit within `range` of the target. */
  splash?: { range: number }
  /** Effects on the unit itself when it uses the ability. */
  self?: { heal?: number; healDice?: number; healModifier?: number; energy?: number; statuses?: StatusGain[] }
  /** A heal that may target the unit itself (Medkit: "heal self or an ally"). */
  targetsSelf?: boolean
  /** Does not trigger Counter. */
  noCounter?: boolean
  /** Printed on the card as a reminder (e.g. a keyword), not an action to use. */
  passive?: boolean
  /** If this attack Downs a unit, remove it from the board and place a Corrupted unit there. */
  corruptOnDown?: boolean
  /**
   * The ability's target is removed from the board: one of your Corrupted units, or a Downed
   * unit (replaced by a Corrupted unit). `range` limits how far away it may be.
   */
  consume?: { kind: 'corrupted' | 'downed'; range?: number; corrupt?: boolean }
  /** Raise a Downed ally in range to `hp` HP (Rally, Revive). */
  raise?: { hp: number }
  /**
   * Drain: target an enemy this unit damaged this activation that has Bleed; remove all its
   * Bleed (then the `self` effects apply).
   */
  drain?: boolean
  /** Remove 1 terrain piece within `range` (Smash). */
  removeTerrain?: { range: number }
  /**
   * X-cost ability (Nova Burst): the player spends X tokens of this status (1 to all of
   * them) and the ability rolls X dice for X Energy.
   */
  xFromStatus?: StatusId
  /** Spend 0 to all tokens of this status before rolling for +1 per token (Blaze: Heat). */
  boostFromStatus?: StatusId
  /** Roll extra dice for each token of a status on the target (Bloodlust: +1 per Bleed). */
  bonusDicePerTargetStatus?: { status: StatusId; dice: number }
  /** If the attack deals damage, heal the attacker with this many heal dice (Divinity). */
  onDamageHealSelfDice?: number
  /** If a crit is rolled, the target cannot spend Shield (Ka-Sheh Strikes). */
  critBlocksShield?: boolean
  /** Roll the ability's dice against every unit within `range` of the consumed unit. */
  blast?: { range: number }
  /** Create a terrain piece on a chosen square in range (Frozen Barrier's Ice Wall). */
  createTerrain?: { kind: TerrainKind; breakable: number }
}

/** Special terrain created by abilities. */
export type TerrainKind = 'ice-wall'

export interface StatusGain {
  status: StatusId
  count: number
}

export interface CharacterSlots {
  gear: number
  trait: number
  power: number
}

export interface Character {
  id: string
  name: string
  faction: Faction
  points: number
  hp: number
  energy: number
  defense: number
  keywords: string[]
  copies?: number
  slots: CharacterSlots
  abilities: Ability[]
  passive?: string
  artKey?: string
  /** When false, unit cannot appear on a team list (e.g. Corrupted tokens). Default true. */
  draftable?: boolean
}

export interface UpgradeRestriction {
  factions?: Faction[]
  characters?: string[]
  keywords?: string[]
}

export type UpgradeEffect =
  | { type: 'stat'; stat: 'hp' | 'energy' | 'defense' | 'points'; delta: number }
  | { type: 'grantAbility'; ability: Ability }
  | { type: 'modifyAbility'; abilityId: string; dice?: number; energy?: number; modifier?: number; range?: RangeSpec }
  | { type: 'keyword'; keyword: string }
  /** The unit no longer has this keyword (Illicit Substance). */
  | { type: 'loseKeyword'; keyword: string }
  /** "+N Shield" while a condition holds: a standing Defense bonus, not a Shield token. */
  | { type: 'defenseBonus'; amount: number; when: DefenseBonusWhen; range?: number }
  /** Gain a Shield token when an ally is Downed, or on reaching `hp` HP or less. */
  | ({ type: 'gainShield'; when: 'ally-downed' | 'low-hp'; hp?: number } & UpgradeLimits)
  /** At the start of the Action Phase, enemies in range gain a status (Frozen Aura). */
  | { type: 'statusAura'; range: number; status: StatusId; count: number }
  /** Tokens of this status may pay for movement instead of Energy (Fire Boost). */
  | { type: 'moveWithStatus'; status: StatusId }
  /** Extra effects of the unit's attacks (only of `kind`, if given). */
  | { type: 'strike'; kind?: 'melee' | 'ranged'; onHit?: StatusGain; onCrit?: StatusGain; critDamage?: number }
  /** After an attack roll, the attacker may change 1 die: +1, a free reroll, or a 6. */
  | ({ type: 'dieControl'; mode: DieControlMode; energy?: number } & UpgradeLimits)
  /** After being attacked, the defender may make the attacker reroll 1 die (Quick Step). */
  | ({ type: 'forceReroll' } & UpgradeLimits)
  /** After taking damage, the unit may move (Quick Escape). */
  | ({ type: 'damagedMove'; spaces: number } & UpgradeLimits)
  /** At the end of its activation, the unit may move (Charge, Reposition). */
  | { type: 'endMove'; spaces: number; ifNotAttacked?: boolean }
  /** May take 1 damage so an attacked ally in range takes 1 less (Guardian). */
  | { type: 'guard'; range: number }
  /** May raise an ally that was just Downed (Not On My Watch). */
  | ({ type: 'raiseAlly'; hp: number } & UpgradeLimits)
  /** Attacks an enemy whose attack damaged an ally in range (Overwatch). */
  | { type: 'overwatch'; range: number; dice: number; modifier: number }
  | { type: 'text' }

export type DefenseBonusWhen = 'near-objective' | 'per-downed-ally' | 'has-bleed' | 'ranged-attack'
export type DieControlMode = 'boost' | 'reroll' | 'six'
/** Exhaust (once per round) and Usage:X (X times per game), tracked by upgrade id. */
export interface UpgradeLimits {
  exhaust?: boolean
  usage?: number
}

export interface Upgrade {
  id: string
  name: string
  points: number
  slot: SlotType
  restrictions?: UpgradeRestriction
  text: string
  effects: UpgradeEffect[]
  /** Optional attack line shown on card (dice / range / energy) */
  attackLine?: {
    dice?: number
    range?: RangeSpec
    energy?: number
    modifier?: number
    kind?: AttackKind
  }
}

export interface EpicCard {
  id: string
  name: string
  characterId?: string
  text: string
  /** What the card does after the unit is refreshed, in printed order. */
  effects: EpicEffect[]
}

/** One part of an Epic Card's text. Choices it needs come with the `playEpic` action. */
export type EpicEffect =
  | { type: 'heal'; who: 'self' | 'allies' | 'corrupted'; hp: number | 'max'; range?: number }
  /** Restore: `total` HP shared among allies as the player likes. */
  | { type: 'healShared'; total: number }
  /** Calm Yourself: up to 1 status token off each ally. */
  | { type: 'removeTokens' }
  /** Cosmic Boost: unactivated allies gain max Energy for the round. */
  | { type: 'boostEnergy'; amount: number }
  /** Fight For Me: raise an ally Downed this round. */
  | { type: 'raise'; hp: number }
  /** Units may each move once, at no cost. */
  | { type: 'move'; who: 'allies' | 'corrupted'; spaces: number }
  /** If there are no Corrupted units, one may be placed in range. */
  | { type: 'spawnCorrupted'; range: number }
  | { type: 'status'; who: 'self' | 'enemies' | 'chosen-enemy'; status: StatusId; count: number; range?: number }
  /** One With Shadows: extra Free Movement for the unit's next activation. */
  | { type: 'freeMovement'; amount: number }
  /** No One Escapes Me: a free use of an ability to end the activation. */
  | { type: 'finalShot'; abilityId: string }
  /** Sabotage: a chosen enemy loses all Energy. */
  | { type: 'removeEnergy' }
  /** Suffer!: damage every enemy that has the status. */
  | { type: 'damageWithStatus'; status: StatusId; damage: number }
  | { type: 'createTerrain'; kind: TerrainKind; breakable: number; range: number }

export interface StatusDef {
  id: StatusId
  name: string
  short: string
  stacks?: boolean
  max?: number
  removedOnRefresh?: boolean
}

export interface Scenario {
  id: string
  name: string
  setup: string
  gameplay: string
  scoring: string
  startingPlayer: 'A' | 'B' | 'villains' | 'heroes'
  objectivePoints: number
}

export interface GameConstants {
  teamPointCap: number
  freeMovement: number
  maxRounds: number
  epicDeckSize: number
  defendEnergyCost: number
  objectiveActionCost: number
  mapSize: number
  tileSize: number
  startingZoneSize: number
  healThreshold: number
  rerollEnergyCost: number
  diagonalAlternating: boolean
}

export interface ContentVersion {
  version: string
  date: string
}

export interface GlossaryEntry {
  id: string
  term: string
  aliases?: string[]
  short: string
  icon?: string
  section?: string
}

export interface ListUnit {
  characterId: string
  upgradeIds: string[]
}

export interface TeamList {
  name: string
  faction: Faction
  units: ListUnit[]
  epicIds: string[]
  contentVersion?: string
}

export interface ValidationIssue {
  level: 'error' | 'warning'
  message: string
  path?: string
}

export interface Pos {
  x: number
  y: number
  elev?: number
}

export interface UnitState {
  id: string
  seat: 'A' | 'B'
  characterId: string
  upgradeIds: string[]
  pos: Pos
  hp: number
  maxHp: number
  energy: number
  maxEnergy: number
  defense: number
  statuses: Partial<Record<StatusId, number>>
  activated: boolean
  /** Exhaust abilities used since the last refresh. */
  exhausted: string[]
  /** Times each Usage:X ability has been used this game. */
  usesSpent?: Record<string, number>
  downed: boolean
  /** Downed and taken off the board (Siphon's Corrupted replaced it, or a Corrupted unit died). */
  removed?: boolean
  freeMoveRemaining: number
  /** Extra max Energy for this round (Eagle's passive, Cosmic Boost). */
  energyBonus?: number
  /** Extra Free Movement for the unit's next activation this round (One With Shadows). */
  moveBonus?: number
  /** Ability the unit may use for 0 Energy to end its activation (No One Escapes Me). */
  finalShot?: string
  /** Round the unit last attacked in (Charge). */
  attackedRound?: number
  /** Round the unit was last Downed in. */
  downedRound?: number
  /**
   * Set once the opponent has scored this unit's point value. A unit's points count once
   * (rules 06-winning: "Point Value of Eliminated Enemy Units"), even if it is raised and
   * Downed again.
   */
  eliminationScored?: boolean
}

export interface DiceRollResult {
  faces: number[]
  modified: number[]
  hits: number
  crits: number[]
  suggestedDamage: number
}
