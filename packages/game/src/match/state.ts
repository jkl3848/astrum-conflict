import { contentVersion } from '../content/bundle.js'
import type { AttackKind, Faction, StatusId, TeamList, UnitState } from '../types.js'
import { defaultBuildings, type BoardBuilding, type SeatId, type TerrainPiece } from './board.js'

export type MatchStatus = 'lobby' | 'setup' | 'playing' | 'finished'
export type PlayMode = 'local' | 'online'
export type MatchPhase = 'action' | 'recovery'

export interface MatchPlayer {
  uid: string | null
  name: string
  faction: Faction | null
  ready: boolean
}

/** One unit an attack roll resolves against, with its own Defense and result. */
export interface RollTarget {
  /** A unit id, or a terrain piece id when `terrain` is set. */
  unitId: string
  /** The target is a Breakable terrain piece (Ice Wall). */
  terrain?: boolean
  /**
   * Ka-Sheh Strikes: the target has a Shield it will spend unless a crit is rolled.
   * `defense` includes it only while no die shows a 6; `baseDefense` is without it.
   */
  shield?: boolean
  baseDefense?: number
  defense: number
  armor: number
  hits: number
  damage: number
}

export interface DiceRollView {
  faces: number[]
  modified: number[]
  modifier: number
  formula: string
  abilityName: string
  energySpent: number
  hits: number
  damage: number
  crits: number[]
  kind: AttackKind | 'generic'
  /** Rolling unit (absent on rolls made before targeting existed). */
  unitId?: string
  abilityId?: string
  /** Declared target; damage/healing is applied to it when the roll resolves. */
  targetUnitId?: string | null
  /** Target's Defense for this attack (including a spent Shield). */
  defense?: number
  /** Target's Armor, subtracted from hits. */
  armor?: number
  /**
   * True while the attacker may still reroll dice (rules 11-combat "Reroll"); the result is
   * applied by `resolveRoll`. False/absent once resolved or for untargeted rolls.
   */
  pending?: boolean
  /** Dice rerolled so far for this roll. */
  rerolls?: number
  /**
   * Every unit the roll resolves against (rules 11-combat "Multi-target": one roll, each
   * target uses its own Defense). Single-target attacks have one entry.
   */
  targets?: RollTarget[]
  /** A Counter attack (does not trigger Counter) or a splash follow-up (does not splash). */
  followUp?: 'counter' | 'splash'
  /** Divinity: the healer may remove 1 status token from the healed unit when applying. */
  cleanse?: boolean
  /** Status the attacker gives one hit target when the roll resolves (Timber!). */
  choose?: { status: StatusId; count: number } | null
  /** Extra modifier on single dice, by index (Damage Boost). */
  bonus?: number[]
  /** Upgrades already used on this roll that work once per roll (Damage Boost). */
  diceUpgrades?: string[]
  /** Extra damage to each target if a crit is rolled (Spiked Hammer). */
  critDamage?: number
  /** The attacker is done with the dice; only defenders' reactions and `choose` are left. */
  locked?: boolean
  /** Guardians have been asked about this roll's damage. */
  guarded?: boolean
  /** Who the attacker picked for `choose`, kept while defenders react. */
  chosenUnitId?: string | null
  /** Dice to throw once the defenders have answered `awaitingShield`. */
  dice?: number
  /**
   * Targets with a Shield whose player has not yet said whether to spend it (16-status-effects:
   * "when declared the target of attack"). The dice are thrown once this is empty.
   */
  awaitingShield?: string[]
}

/**
 * An optional upgrade effect waiting for its player's answer (the `react` action). Play stops
 * until every reaction is answered, oldest first. `unitId` is the unit with the upgrade.
 */
export type Reaction = { unitId: string; upgradeId: string } & (
  | /** Quick Step: make the attacker reroll 1 die. */ { kind: 'reroll' }
  | /** Guardian: take 1 damage so `targetId` takes 1 less. */ { kind: 'guard'; targetId: string }
  | /** Not On My Watch: raise `targetId`. `recovered`: it happened in the Recovery Phase. */ {
      kind: 'raise'
      targetId: string
      hp: number
      recovered?: boolean
    }
  | /** Quick Escape, Charge, Reposition: move for free. */ { kind: 'move'; spaces: number; recovered?: boolean }
)
export type ReactionKind = Reaction['kind']

/** An attack waiting its turn after the current one: Counters, Overwatch, then splash. */
export type FollowUp =
  | { type: 'overwatch'; defenderId: string; attackerId: string }
  | { type: 'counter'; defenderId: string; attackerId: string }
  | { type: 'splash'; sourceId: string; primaryId: string; abilityId: string; modifier: number; formula: string }

/**
 * The opening roll (02-game-setup): each player rolls a die and the higher roll is Player A.
 * Until it is settled the seats are provisional. `rolls` follow the players if they swap seats.
 */
export interface OpeningRoll {
  rolls: Record<SeatId, number | null>
  /** The face both players rolled last time, if it was a tie and they must roll again. */
  tie: number | null
}

/**
 * A scenario objective token. It lies on square (x, y), or is carried by `carrierUnitId`
 * (Bomb Threat after an Objective Action, Special Target from setup), in which case (x, y)
 * follows the carrier.
 */
export interface ObjectiveMarker {
  id: string
  /** Building the token was placed in during setup, if any. */
  buildingId: string | null
  x: number
  y: number
  carrierUnitId?: string | null
}

/**
 * Setup runs in steps (rules 02-game-setup): place buildings, then players take turns
 * placing terrain, then objective tokens, then each player deploys into the corner Starting
 * Zones. Player B picks the scenario before objectives.
 */
export type SetupStep = 'buildings' | 'terrain' | 'objectives' | 'deploy'

/**
 * A token dropped by a Downed carrier. It lies on the carrier's square until `seat` (the
 * carrier's player) places it within Range 1 of `from` (09-unit-actions "Objective Actions").
 */
export interface PendingDrop {
  objectiveId: string
  seat: SeatId
  from: { x: number; y: number }
}

export type MatchWinner = SeatId | 'draw'
export type MatchEndReason = 'rounds' | 'wipeout' | 'concede' | 'abandoned'

/** How long a player may keep an online match waiting before the other may claim the win. */
export const ABANDON_MS = 10 * 60 * 1000

export interface EpicZone {
  deck: string[]
  hand: string[]
  discard: string[]
}

export interface LogEntry {
  id: string
  text: string
  at: number
}

/**
 * The unit currently mid-activation. Movement is measured from `origin` with the budgets
 * captured when the activation began, so a unit can re-move (e.g. undo a step) without
 * paying twice. Spending Energy on an action moves `origin` to where the unit stands and
 * resets the budgets to what is left, so movement after acting is paid from there.
 */
export interface ActivationState {
  unitId: string
  origin: { x: number; y: number }
  freeBudget: number
  /** Energy available for movement measured from `origin`. */
  energyBudget: number
  /** Energy spent on actions (abilities, rerolls, Defend) this activation, for display. */
  abilityEnergySpent: number
  /** Units this unit's attacks have damaged this activation (for Drain). */
  damaged?: string[]
  /** Enemies this unit's attacks have targeted this activation (for No One Escapes Me). */
  targeted?: string[]
  /** The unit took its final action: nothing but ending the activation is left. */
  ending?: boolean
  /** Its end-of-activation movement (Charge, Reposition) has been offered. */
  endMoves?: boolean
  /** Status tokens spent on movement measured from `origin` (Fire Boost). */
  moveTokens?: number
}

/** Movement an Epic Card granted, taken before the player does anything else. */
export interface EpicMoves {
  cardId: string
  spaces: number
  /** Units that have not moved yet. */
  unitIds: string[]
}

/** Fully serializable match state (JSON-safe: no Maps, Sets, Dates or functions). */
export interface MatchState {
  id: string
  code: string
  contentVersion: string
  status: MatchStatus
  playMode: PlayMode
  players: Record<SeatId, MatchPlayer>
  /** Seat of the player who opened the room; they can end up as Player B (absent: A). */
  hostSeat?: SeatId
  /** Absent or null when the match skips the opening roll (practice squads, older rooms). */
  opening?: OpeningRoll | null
  lists: Record<SeatId, TeamList | null>
  buildings: BoardBuilding[]
  /** Terrain blocks (absent on older states: none). */
  terrain?: TerrainPiece[]
  /** Seats that have finished placing terrain during the 'terrain' step. */
  terrainDone?: SeatId[]
  /** Terrain pieces created by abilities so far (for unique ids). */
  terrainCreated?: number
  round: number
  phase: MatchPhase
  activeSeat: SeatId
  scenarioId: string | null
  scores: Record<SeatId, number>
  units: UnitState[]
  epics: Record<SeatId, EpicZone>
  /** Newest entry first. */
  log: LogEntry[]
  /** Monotonic counter used to mint unique log ids. */
  logSeq: number
  lastRoll: DiceRollView | null
  /** Attacks to make after the current roll resolves. */
  followUps?: FollowUp[]
  /** Optional upgrade effects waiting for an answer. */
  reactions?: Reaction[]
  /** In-progress activation, or null between activations. */
  activation: ActivationState | null
  /** Epic movement waiting to be taken or skipped (Forward, Go Forth My Minions). */
  epicMoves?: EpicMoves | null
  /** Scenario objective tokens on the board, placed during the setup 'objectives' step. */
  objectives: ObjectiveMarker[]
  /** Current setup step while status is 'setup' (absent on older states: 'buildings'). */
  setupStep?: SetupStep
  /** Seat placing next during the 'buildings', 'terrain' and 'objectives' steps. */
  setupSeat?: SeatId | null
  /** Seats that have finished deploying during the 'deploy' step. */
  deployReady?: SeatId[]
  /** Dropped tokens waiting for their player to place them. */
  pendingDrops?: PendingDrop[]
  /** Objective tokens each seat has earned (each worth the scenario's objectivePoints). */
  objectiveTokens: Record<SeatId, number>
  /** Set when status becomes 'finished'. */
  winner: MatchWinner | null
  endReason: MatchEndReason | null
  /** When the last action after the lobby was taken (ms since epoch), to spot abandoned matches. */
  lastActionAt?: number
}

export function emptyEpicZone(): EpicZone {
  return { deck: [], hand: [], discard: [] }
}

export interface CreateMatchOptions {
  code: string
  /** Defaults to `local-${code}`. */
  id?: string
  hostName?: string
  playMode?: PlayMode
  now: number
}

/** A fresh lobby. Callers supply the room code (generated outside the pure engine). */
export function createMatchState(opts: CreateMatchOptions): MatchState {
  const { code } = opts
  const state: MatchState = {
    id: opts.id ?? `local-${code}`,
    code,
    contentVersion: contentVersion.version,
    status: 'lobby',
    playMode: 'local',
    players: {
      A: { uid: 'local-a', name: opts.hostName ?? 'Host', faction: null, ready: false },
      B: { uid: 'local-b', name: 'Player B', faction: null, ready: false },
    },
    hostSeat: 'A',
    opening: { rolls: { A: null, B: null }, tie: null },
    lists: { A: null, B: null },
    buildings: defaultBuildings(),
    round: 1,
    phase: 'action',
    activeSeat: 'A',
    scenarioId: 'control-point',
    scores: { A: 0, B: 0 },
    units: [],
    epics: { A: emptyEpicZone(), B: emptyEpicZone() },
    log: [{ id: '1', text: `Room ${code} created`, at: opts.now }],
    logSeq: 1,
    lastRoll: null,
    activation: null,
    objectives: [],
    objectiveTokens: { A: 0, B: 0 },
    winner: null,
    endReason: null,
  }
  if (opts.playMode === 'online') {
    state.playMode = 'online'
    state.players.B.uid = null
    state.players.B.name = ''
  }
  return state
}

/**
 * Deep clone for plain JSON-like data. Unlike structuredClone it also works on Vue
 * reactive proxies, which is how the web store holds state.
 */
export function clonePlain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => clonePlain(v)) as T
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(value)) {
    const v = (value as Record<string, unknown>)[k]
    if (v !== undefined) out[k] = clonePlain(v)
  }
  return out as T
}

/** Random 6-character room code from an unambiguous alphabet. */
export function generateRoomCode(rng: () => number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(rng() * alphabet.length)]
  return s
}
