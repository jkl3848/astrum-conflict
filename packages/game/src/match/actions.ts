import type { Faction, StatusId, TeamList } from '../types.js'
import type { SeatId } from './board.js'
import type { DiceRollView, PlayMode } from './state.js'

/** Every state transition the match supports. All payloads are JSON-serializable. */
export type MatchAction =
  // Lobby
  | { type: 'setPlayMode'; playMode: PlayMode }
  | { type: 'joinSeat'; seat: SeatId; uid: string; name: string }
  | { type: 'setReady'; seat: SeatId; ready: boolean }
  | { type: 'setFaction'; seat: SeatId; faction: Faction }
  | { type: 'assignTeam'; seat: SeatId; list: TeamList }
  | { type: 'clearTeam'; seat: SeatId }
  | { type: 'startMatch' }
  /** Assign the sample lists to both seats and start. */
  | { type: 'quickStart' }
  // Setup
  | { type: 'moveBuilding'; buildingId: string; x: number; y: number }
  | { type: 'rotateBuildingEntrance'; buildingId: string }
  | { type: 'confirmSetup' }
  // Play
  | { type: 'moveUnit'; unitId: string; x: number; y: number }
  | { type: 'useAbility'; unitId: string; abilityId: string }
  /** Generic roll with no energy cost (the "basic roll" button). */
  | { type: 'rollAttack'; unitId: string; dice: number; modifier?: number }
  /** `unitId` is the selected unit, used if no unit has begun activating yet. */
  | { type: 'endActivation'; unitId?: string | null }
  /** `targetUnitId` is used for epics not tied to a specific character. */
  | { type: 'playEpic'; cardId: string; targetUnitId?: string | null }
  | { type: 'drawEpic'; seat: SeatId }
  // Manual trackers (no turn restrictions)
  | { type: 'adjustStat'; unitId: string; stat: 'hp' | 'energy'; delta: number }
  | { type: 'toggleStatus'; unitId: string; status: StatusId }

export type MatchActionType = MatchAction['type']

/** Notable things that happened while applying an action (for UI reactions / server fan-out). */
export type MatchEvent =
  | { type: 'unitMoved'; unitId: string; x: number; y: number; freeUsed: number; energyUsed: number }
  | { type: 'activationBegan'; unitId: string }
  | { type: 'activationEnded'; unitId: string; nextSeat: SeatId; newRound: boolean }
  | { type: 'diceRolled'; unitId: string; roll: DiceRollView }
  | { type: 'unitDowned'; unitId: string; scoringSeat: SeatId; points: number }
  | { type: 'epicDrawn'; seat: SeatId; cardId: string }
  | { type: 'epicPlayed'; seat: SeatId; cardId: string; targetUnitId: string }
  | { type: 'matchStarted' }
  | { type: 'setupConfirmed' }
