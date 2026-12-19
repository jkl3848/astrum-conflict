import type { DieControlMode, Faction, StatusId, TeamList } from '../types.js'
import type { EntranceDir, SeatId } from './board.js'
import type { EpicChoices } from './epics.js'
import type { DiceRollView, MatchEndReason, MatchWinner, PlayMode, ReactionKind } from './state.js'

/** Every state transition the match supports. All payloads are JSON-serializable. */
export type MatchAction =
  // Lobby
  | { type: 'setPlayMode'; playMode: PlayMode }
  | { type: 'joinSeat'; seat: SeatId; uid: string; name: string }
  /** Roll this seat's die to decide who is Player A (rules 02-game-setup). */
  | { type: 'rollOpening'; seat: SeatId }
  | { type: 'setReady'; seat: SeatId; ready: boolean }
  | { type: 'setFaction'; seat: SeatId; faction: Faction }
  | { type: 'assignTeam'; seat: SeatId; list: TeamList }
  | { type: 'clearTeam'; seat: SeatId }
  | { type: 'startMatch' }
  /** Assign the sample lists to both seats and start. */
  | { type: 'quickStart' }
  // Setup
  /** On your turn in the buildings step: place the next building, top-left corner on (x, y). */
  | { type: 'placeBuilding'; x: number; y: number; entrance: EntranceDir }
  /** Place a terrain block on your turn during the terrain step. */
  | { type: 'placeTerrain'; x: number; y: number }
  /** Stop placing terrain (the other player may keep placing theirs). */
  | { type: 'finishTerrain' }
  /** Move one of your units to a square in a Starting Zone the opponent has not used. */
  | { type: 'deployUnit'; unitId: string; x: number; y: number }
  /** Done deploying (any later deployUnit by that seat clears it). */
  | { type: 'finishDeploy'; seat: SeatId }
  /** Player B chooses the scenario during setup (rules 02-game-setup). */
  | { type: 'setScenario'; scenarioId: string }
  /**
   * Place the next scenario objective token: on square (x, y) for Control Point and Bomb
   * Threat, or on one of your own units (`unitId`) for Special Target.
   */
  | { type: 'placeObjective'; x?: number | null; y?: number | null; unitId?: string | null }
  // Play
  /** `useTokens`: Fire Boost pays with Heat before Energy (otherwise only for what Energy cannot cover). */
  | { type: 'moveUnit'; unitId: string; x: number; y: number; useTokens?: boolean | null }
  /**
   * Attack and heal abilities that roll dice need `targetUnitId` (range, Line of Sight and
   * Stealth are checked). Abilities with no dice, or `special` abilities, ignore it.
   */
  /**
   * `targetTerrainId`: attack a Breakable terrain piece instead of a unit.
   * `targetSquare`: where an ability that creates terrain (Frozen Barrier) puts it.
   */
  | {
      type: 'useAbility'
      unitId: string
      abilityId: string
      targetUnitId?: string | null
      targetTerrainId?: string | null
      targetSquare?: { x: number; y: number } | null
      /** Reuse: the Downed unit removed before healing `targetUnitId`. */
      consumeUnitId?: string | null
      /** X-cost abilities (Nova Burst): how many status tokens to spend. Default: all. */
      x?: number | null
      /** No One Escapes Me: use the ability for 0 Energy as the unit's last action. */
      finalShot?: boolean | null
    }
  /** Reroll dice of the pending roll by index, paying rerollEnergyCost per die. */
  | { type: 'rerollDice'; indices: number[] }
  /** Use an upgrade on 1 die of the pending attack roll: Damage Boost, Scope or Syun-Te. */
  | { type: 'changeDie'; mode: DieControlMode; index: number }
  /**
   * Answer the oldest waiting reaction (Quick Step, Guardian, Not On My Watch, Quick Escape,
   * Charge, Reposition). Using one needs `index` (the die) or `square` (the move).
   */
  | {
      type: 'react'
      unitId: string
      kind: ReactionKind
      use: boolean
      index?: number | null
      square?: { x: number; y: number } | null
    }
  /**
   * Apply the pending roll's damage/healing. `chosenUnitId` picks the target of a `choose`
   * effect (Timber!: who gains Stunned) when more than one target was hit.
   */
  | { type: 'resolveRoll'; chosenUnitId?: string | null; removeStatus?: StatusId | null }
  /** The defender decides whether a targeted unit spends its Shield, before the dice are thrown. */
  | { type: 'chooseShield'; unitId: string; spend: boolean }
  /** Objective Action: spend objectiveActionCost to claim a token in Range 1 (Bomb Threat). */
  | { type: 'objectiveAction'; unitId: string; objectiveId: string }
  /** Place a token your Downed unit dropped, within Range 1 of where it fell. */
  | { type: 'dropObjective'; objectiveId: string; x: number; y: number }
  /** Defensive Action: spend defendEnergyCost to gain 1 Shield; ends the activation. */
  | { type: 'defend'; unitId: string }
  /** Generic roll with no energy cost (the "basic roll" button). */
  | { type: 'rollAttack'; unitId: string; dice: number; modifier?: number }
  /** `unitId` is the selected unit, used if no unit has begun activating yet. */
  | { type: 'endActivation'; unitId?: string | null }
  /** `targetUnitId` is used for epics not tied to a specific character. */
  | { type: 'playEpic'; cardId: string; targetUnitId?: string | null; choices?: EpicChoices | null }
  /** Take one unit's movement from an Epic Card (Forward, Go Forth My Minions). */
  | { type: 'epicMove'; unitId: string; x: number; y: number }
  /** Skip whatever Epic movement is left. */
  | { type: 'finishEpicMoves' }
  | { type: 'drawEpic'; seat: SeatId }
  // Leaving early
  /** `seat` gives up, any time after the lobby; the other player wins whatever the score. */
  | { type: 'concede'; seat: SeatId }
  /** `seat` takes the win because the other player has kept the match waiting for ABANDON_MS (online only). */
  | { type: 'claimWin'; seat: SeatId }
  // Manual trackers (no turn restrictions)
  | { type: 'adjustStat'; unitId: string; stat: 'hp' | 'energy'; delta: number }
  | { type: 'toggleStatus'; unitId: string; status: StatusId }
  /** Add or remove status tokens; stacking statuses (Bleed, Heat) can hold several. */
  | { type: 'adjustStatus'; unitId: string; status: StatusId; delta: number }

export type MatchActionType = MatchAction['type']

/** Notable things that happened while applying an action (for UI reactions / server fan-out). */
export type MatchEvent =
  | { type: 'unitMoved'; unitId: string; x: number; y: number; freeUsed: number; energyUsed: number }
  | { type: 'activationBegan'; unitId: string }
  | { type: 'activationEnded'; unitId: string; nextSeat: SeatId; newRound: boolean }
  | { type: 'diceRolled'; unitId: string; roll: DiceRollView }
  | { type: 'diceRerolled'; unitId: string; indices: number[]; roll: DiceRollView }
  | { type: 'unitDamaged'; unitId: string; sourceUnitId: string | null; damage: number; hp: number; cause: 'attack' | 'bleed' | 'epic' }
  | { type: 'unitHealed'; unitId: string; sourceUnitId: string; amount: number; hp: number }
  | { type: 'unitDefended'; unitId: string }
  | { type: 'objectivePlaced'; objectiveId: string; seat: SeatId }
  | { type: 'objectiveClaimed'; objectiveId: string; unitId: string }
  | { type: 'objectiveDropped'; objectiveId: string; unitId: string }
  /** Special Target: the token on a Downed unit goes to the other player. */
  | { type: 'objectiveScored'; objectiveId: string; seat: SeatId; points: number }
  /** `points` is 0 if this unit's value was already scored (it was Downed before). */
  | { type: 'unitDowned'; unitId: string; scoringSeat: SeatId; points: number }
  /** A unit taken off the board (a Corrupted unit, or one Siphon replaced with Corrupted). */
  | { type: 'unitRemoved'; unitId: string }
  | { type: 'unitSpawned'; unitId: string }
  | { type: 'terrainCreated'; terrainId: string; x: number; y: number }
  | { type: 'terrainDamaged'; terrainId: string; damage: number; remaining: number }
  | {
      type: 'recoveryResolved'
      round: number
      bleed: { unitId: string; damage: number; downed: boolean }[]
      /** Objective tokens gained this Refresh Phase. */
      objectiveTokens: Record<SeatId, number>
    }
  | { type: 'roundStarted'; round: number; startingSeat: SeatId }
  | { type: 'matchFinished'; winner: MatchWinner; reason: MatchEndReason; scores: Record<SeatId, number> }
  | { type: 'epicDrawn'; seat: SeatId; cardId: string }
  | { type: 'epicPlayed'; seat: SeatId; cardId: string; targetUnitId: string }
  /** The opening roll is settled; `swapped` if the players traded seats. */
  | { type: 'seatsDecided'; swapped: boolean }
  | { type: 'matchStarted' }
  | { type: 'setupConfirmed' }
