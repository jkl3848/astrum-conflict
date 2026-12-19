import { allStatuses, gameConstants, getCharacter, getEpic, getUpgrade } from '../content/bundle.js'
import { resolveAttackDice, resolveHealDice, rollD6 } from '../engine/combat.js'
import { applyBleedDamage, refreshPhase } from '../engine/recovery.js'
import type { Ability, DieControlMode, EpicCard, Faction, Pos, StatusId, TeamList, UnitState, UpgradeLimits } from '../types.js'
import type { MatchAction, MatchActionType, MatchEvent } from './actions.js'
import {
  cellKey,
  clampCell,
  BUILDING_COUNT,
  nextBuilding,
  type EntranceDir,
  diceFormula,
  isInsideBuilding,
  otherSeat,
  placementError,
  terrainPlacementError,
  zoneAt,
  BREAKABLE_DEFENSE,
  TERRAIN_HEIGHT,
  type TerrainPiece,
  TERRAIN_PER_PLAYER,
  type SeatId,
} from './board.js'
import {
  CORRUPTED_ID,
  abilityNeedsTarget,
  consumesTarget,
  maxX,
  passiveEffects,
  resolveX,
  abilitySpentReason,
  freeMovementFor,
  rangeBetween,
  unitAbilities,
  unitTraits,
  upgradeReady,
  upgradeRules,
} from './rules.js'
import {
  areaTargets,
  canActWith,
  canPlayEpicNow,
  canStart,
  claimWinAt,
  chooseCandidates,
  consumeError,
  corruptedCount,
  createTerrainError,
  currentReaction,
  dieControls,
  effectiveDefense,
  grantedMoveCells,
  moveTokens,
  reactionMoveCells,
  terrainName,
  terrainTargetingError,
  findUnit,
  hasReadyUnit,
  isDefaultName,
  rollerName,
  seatsDecided,
  reachableFor,
  targetingError,
} from './selectors.js'
import {
  epicAffected,
  epicChoiceError,
  epicMoveCells,
  epicTarget,
  epicTerrainAbility,
  type EpicChoices,
} from './epics.js'
import { epicDeckForList, makeUnit, placeList, sampleLists, unitEliminationPoints } from './setup.js'
import {
  BOMB_THREAT,
  SPECIAL_TARGET,
  bombThreatTally,
  claimableObjectives,
  currentScenario,
  dropSquareOk,
  objectivePlacement,
  objectivePlacer,
  objectivesToPlace,
  scenarioById,
} from './scenarios.js'
import {
  clonePlain,
  type DiceRollView,
  type FollowUp,
  type RollTarget,
  type MatchEndReason,
  type MatchState,
  type MatchWinner,
  type Reaction,
  type ReactionKind,
  type SetupStep,
} from './state.js'

export { unitAbilities } from './rules.js'

/**
 * Side-effect sources injected into the reducer so it stays pure and deterministic.
 * The server should pass a crypto-backed `rng` and its own clock.
 */
export interface MatchContext {
  /** Uniform random in [0, 1). */
  rng: () => number
  /** Milliseconds since epoch, used only for log timestamps. */
  now: () => number
  /** Seat of the player issuing the action, if known (used for hidden-information checks). */
  actor?: SeatId | null
}

export type ApplyResult =
  | { ok: true; state: MatchState; events: MatchEvent[] }
  /**
   * Rejected. `state` is the input plus any feedback log entries explaining the rejection
   * (the local UI shows those); a server validating moves should discard it.
   */
  | { ok: false; error: string; state: MatchState; events: MatchEvent[] }

interface Tx {
  s: MatchState
  ctx: MatchContext
  events: MatchEvent[]
}

/** Error string, or undefined on success. */
type HandlerResult = string | void

/**
 * Apply one action to a match. Pure: never mutates `state`, never reads global randomness
 * or time (use `ctx`).
 */
export function applyAction(state: MatchState, action: MatchAction, ctx: MatchContext): ApplyResult {
  const tx: Tx = { s: clonePlain(state), ctx, events: [] }
  const denied = actionGuardError(state, action, ctx.actor ?? null)
  if (denied) {
    if (currentReaction(state)) log(tx, denied)
    return { ok: false, error: denied, state: tx.s, events: [] }
  }
  const error = handle(tx, action) ?? settle(tx)
  if (typeof error === 'string') return { ok: false, error, state: tx.s, events: tx.events }
  if (tx.s.status !== 'lobby') tx.s.lastActionAt = ctx.now()
  return { ok: true, state: tx.s, events: tx.events }
}

const LOBBY_ACTIONS: readonly MatchActionType[] = [
  'setPlayMode',
  'joinSeat',
  'rollOpening',
  'setReady',
  'setFaction',
  'assignTeam',
  'clearTeam',
  'startMatch',
  'quickStart',
]
const SETUP_ACTIONS: readonly MatchActionType[] = [
  'placeBuilding',
  'setScenario',
  'placeTerrain',
  'finishTerrain',
  'placeObjective',
  'deployUnit',
  'finishDeploy',
]
/** Actions only the active seat may take. */
const TURN_ACTIONS: readonly MatchActionType[] = [
  'moveUnit',
  'useAbility',
  'rollAttack',
  'rerollDice',
  'changeDie',
  'resolveRoll',
  'defend',
  'objectiveAction',
  'endActivation',
  'playEpic',
  'epicMove',
  'finishEpicMoves',
]
/** Manual trackers: allowed for either seat while playing. */
const TRACKER_ACTIONS: readonly MatchActionType[] = ['drawEpic', 'adjustStat', 'toggleStatus', 'adjustStatus', 'dropObjective']

/**
 * Who may take `action` in the match's current status. `actor` is the seat of the player
 * issuing it, or null when the caller is trusted / does not know (local hotseat). This is
 * the check a server uses to validate moves; handlers still validate the move itself.
 */
export function actionGuardError(state: MatchState, action: MatchAction, actor: SeatId | null): string | null {
  const t = action.type
  if (state.status === 'finished') return 'The match is over.'
  if (LOBBY_ACTIONS.includes(t) && state.status !== 'lobby') return 'The match has already started.'
  if (SETUP_ACTIONS.includes(t) && state.status !== 'setup') return 'Not in setup.'
  if ((TURN_ACTIONS.includes(t) || TRACKER_ACTIONS.includes(t)) && state.status !== 'playing') {
    return 'The match is not in play.'
  }
  if (action.type === 'concede' || action.type === 'claimWin') {
    if (state.status === 'lobby') return 'The match has not started.'
    // Never blocked by a waiting decision: the player it waits for may be the one who left.
    return actor !== null && action.seat !== actor ? 'You can only do that for your own seat.' : null
  }
  const reaction = currentReaction(state)
  if (action.type === 'react') {
    if (!reaction) return 'There is nothing to react to.'
    if (actor !== null && findUnit(state, reaction.unitId)?.seat !== actor) return 'The other player decides about that.'
  } else if (reaction && (TURN_ACTIONS.includes(t) || TRACKER_ACTIONS.includes(t) || t === 'chooseShield')) {
    const u = findUnit(state, reaction.unitId)
    return `Waiting for ${u ? playerLabel(state, u.seat) : 'a player'} to decide about ${reactionName(reaction)}.`
  }
  if (actor === null) return null
  if (TURN_ACTIONS.includes(t) && actor !== state.activeSeat) return `It is Player ${state.activeSeat}'s turn.`
  if (t === 'drawEpic' && actor !== action.seat) return 'You can only draw for your own seat.'
  // Rules 02-game-setup: Player B selects the Scenario.
  if (t === 'setScenario' && actor !== 'B') return 'Player B chooses the scenario.'
  if (t === 'placeObjective' && state.setupSeat && actor !== state.setupSeat) {
    return `Player ${state.setupSeat} places the next objective token.`
  }
  if ((t === 'placeTerrain' || t === 'finishTerrain') && state.setupSeat && actor !== state.setupSeat) {
    return `It is Player ${state.setupSeat}'s turn to place terrain.`
  }
  if (t === 'placeBuilding' && state.setupSeat && actor !== state.setupSeat) {
    return `It is Player ${state.setupSeat}'s turn to place a building.`
  }
  if (action.type === 'chooseShield') {
    if (state.status !== 'playing') return 'The match is not in play.'
    const u = findUnit(state, action.unitId)
    if (u && u.seat !== actor) return 'The player whose unit is attacked decides about its Shield.'
  }
  if (action.type === 'deployUnit') {
    const u = findUnit(state, action.unitId)
    if (u && u.seat !== actor) return 'You can only deploy your own units.'
  }
  if (action.type === 'finishDeploy' && action.seat !== actor) return 'You can only finish deploying for your own seat.'
  if (action.type === 'dropObjective') {
    const drop = state.pendingDrops?.find((d) => d.objectiveId === action.objectiveId)
    if (drop && drop.seat !== actor) return 'Only the player whose unit dropped it places that token.'
  }
  if (state.playMode === 'online') {
    switch (action.type) {
      case 'joinSeat':
      case 'rollOpening':
      case 'setReady':
      case 'setFaction':
      case 'assignTeam':
      case 'clearTeam':
        if (action.seat !== actor) return 'You can only change your own seat.'
        break
      case 'setPlayMode':
      case 'startMatch':
      case 'quickStart':
        if (actor !== (state.hostSeat ?? 'A')) return 'Only the host can do that.'
        break
      case 'adjustStat':
      case 'toggleStatus':
      case 'adjustStatus': {
        const u = findUnit(state, action.unitId)
        if (u && u.seat !== actor) return 'You can only adjust your own units.'
        break
      }
    }
  }
  return null
}

function handle(tx: Tx, action: MatchAction): HandlerResult {
  switch (action.type) {
    case 'setPlayMode':
      return setPlayMode(tx, action.playMode)
    case 'joinSeat':
      return joinSeat(tx, action.seat, action.uid, action.name)
    case 'rollOpening':
      return rollOpening(tx, action.seat)
    case 'setReady':
      tx.s.players[action.seat].ready = action.ready
      return
    case 'setFaction':
      // Rules 02-game-setup: Player A chooses Heroes or Villains.
      if (action.seat !== 'A') return 'Player A chooses Heroes or Villains.'
      return seatsDecided(tx.s) ? setFaction(tx, action.seat, action.faction) : ROLL_FIRST
    case 'assignTeam':
      return assignTeam(tx, action.seat, action.list)
    case 'clearTeam':
      tx.s.lists[action.seat] = null
      tx.s.players[action.seat].ready = false
      return
    case 'startMatch':
      return startMatch(tx)
    case 'quickStart':
      return quickStart(tx)
    case 'placeBuilding':
      return placeBuilding(tx, action.x, action.y, action.entrance)
    case 'setScenario':
      return setScenario(tx, action.scenarioId)
    case 'deployUnit':
      return deployUnit(tx, action.unitId, action.x, action.y)
    case 'finishDeploy':
      return finishDeploy(tx, action.seat)
    case 'placeTerrain':
      return placeTerrain(tx, action.x, action.y)
    case 'finishTerrain':
      return finishTerrain(tx)
    case 'placeObjective':
      return placeObjective(tx, action)
    case 'objectiveAction':
      return objectiveAction(tx, action.unitId, action.objectiveId)
    case 'dropObjective':
      return dropObjective(tx, action.objectiveId, action.x, action.y)
    case 'moveUnit':
      return moveUnit(tx, action.unitId, action.x, action.y, action.useTokens ?? false)
    case 'useAbility':
      return useAbility(tx, action.unitId, action.abilityId, action.targetUnitId ?? null, {
        terrainId: action.targetTerrainId ?? null,
        square: action.targetSquare ?? null,
        consumeUnitId: action.consumeUnitId ?? null,
        x: action.x ?? null,
        finalShot: action.finalShot ?? false,
      })
    case 'rerollDice':
      return rerollDice(tx, action.indices)
    case 'changeDie':
      return changeDie(tx, action.mode, action.index)
    case 'react':
      return react(tx, action)
    case 'resolveRoll':
      return resolveRoll(tx, action.chosenUnitId ?? null, action.removeStatus ?? null)
    case 'chooseShield':
      return chooseShield(tx, action.unitId, action.spend)
    case 'defend':
      return defend(tx, action.unitId)
    case 'rollAttack':
      return rollAttack(tx, action.unitId, action.dice, action.modifier ?? 0)
    case 'endActivation':
      return endActivation(tx, action.unitId ?? null)
    case 'playEpic':
      return playEpic(tx, action.cardId, action.targetUnitId ?? null, action.choices ?? {})
    case 'epicMove':
      return epicMove(tx, action.unitId, action.x, action.y)
    case 'finishEpicMoves':
      if (!tx.s.epicMoves) return 'There is no Epic movement to finish.'
      tx.s.epicMoves = null
      log(tx, 'The rest of the Epic movement is skipped.')
      return
    case 'drawEpic':
      return drawEpic(tx, action.seat)
    case 'concede':
      log(tx, `${playerLabel(tx.s, action.seat)} concedes.`)
      return finish(tx, otherSeat(action.seat), 'concede')
    case 'claimWin': {
      const at = claimWinAt(tx.s, action.seat)
      if (at === null) return 'The match is not waiting for the other player.'
      if (tx.ctx.now() < at) return 'The other player still has time to move.'
      return finish(tx, action.seat, 'abandoned')
    }
    // The roll's targets must not change while a Shield decision is open.
    case 'adjustStat':
      if (tx.s.lastRoll?.awaitingShield) return AWAITING_SHIELD
      return adjustStat(tx, action.unitId, action.stat, action.delta)
    case 'toggleStatus':
      if (tx.s.lastRoll?.awaitingShield) return AWAITING_SHIELD
      return toggleStatus(tx, action.unitId, action.status)
    case 'adjustStatus':
      if (tx.s.lastRoll?.awaitingShield) return AWAITING_SHIELD
      return adjustStatus(tx, action.unitId, action.status, action.delta)
    default: {
      const never: never = action
      return `Unknown action ${(never as { type: string }).type}`
    }
  }
}

function log(tx: Tx, text: string) {
  tx.s.logSeq += 1
  tx.s.log.unshift({ id: String(tx.s.logSeq), text, at: tx.ctx.now() })
}

function charName(u: UnitState): string {
  return getCharacter(u.characterId)?.name ?? u.characterId
}

function seatName(s: MatchState, seat: SeatId): string {
  return s.players[seat].name || seat
}

function ensureLocalSeatB(s: MatchState) {
  if (s.playMode === 'local' && !s.players.B.uid) {
    s.players.B.uid = 'local-b'
    s.players.B.name = s.players.B.name || 'Player B'
  }
}

// ---------------------------------------------------------------------------
// Lobby

function setPlayMode(tx: Tx, playMode: MatchState['playMode']): HandlerResult {
  const s = tx.s
  s.playMode = playMode
  if (playMode === 'local') {
    ensureLocalSeatB(s)
  } else {
    s.players.B.uid = null
    s.players.B.name = ''
    s.lists.B = null
    s.players.B.ready = false
    // The player who joins has to roll too.
    s.hostSeat = 'A'
    s.opening = { rolls: { A: null, B: null }, tie: null }
  }
  log(tx, playMode === 'local' ? 'Local match — you pick both teams.' : 'Online match — pick your team and share the link.')
}

function opposingFaction(f: Faction | null): Faction | null {
  if (f === 'heroes') return 'villains'
  if (f === 'villains') return 'heroes'
  return null
}

function joinSeat(tx: Tx, seat: SeatId, uid: string, name: string): HandlerResult {
  const current = tx.s.players[seat].uid
  if (tx.s.playMode === 'online' && current && current !== uid) return `Seat ${seat} is taken.`
  tx.s.players[seat] = {
    uid,
    name,
    faction: opposingFaction(tx.s.players[otherSeat(seat)].faction),
    ready: false,
  }
  log(tx, `${name} joined as Player ${seat}`)
}

const ROLL_FIRST = 'Roll to decide who is Player A first.'

/**
 * Opening roll (02-game-setup): "Each player rolls a die. The player with the higher roll is
 * Player A." The players trade seats if Player B rolled higher; a tie is rolled again.
 */
function rollOpening(tx: Tx, seat: SeatId): HandlerResult {
  const s = tx.s
  const o = s.opening
  if (!o || seatsDecided(s)) return 'Player A has already been decided.'
  if (o.rolls[seat] !== null) return 'You have already rolled.'
  const face = rollD6(1, tx.ctx.rng)[0]
  o.rolls[seat] = face
  o.tie = null
  log(tx, `${rollerName(s, seat)} rolled a ${face}.`)
  const { A: a, B: b } = o.rolls
  if (a === null || b === null) return
  if (a === b) {
    s.opening = { rolls: { A: null, B: null }, tie: a }
    log(tx, 'A tie: both players roll again.')
    return
  }
  const swapped = b > a
  log(tx, `${rollerName(s, swapped ? 'B' : 'A')} rolled higher and is Player A.`)
  if (swapped) {
    o.rolls = { A: b, B: a }
    s.players = { A: s.players.B, B: s.players.A }
    s.hostSeat = otherSeat(s.hostSeat ?? 'A')
  }
  for (const id of ['A', 'B'] as const) {
    s.players[id].ready = false
    if (isDefaultName(s.players[id].name)) s.players[id].name = `Player ${id}`
  }
  tx.events.push({ type: 'seatsDecided', swapped })
}

function setFaction(tx: Tx, seat: SeatId, faction: Faction): HandlerResult {
  const s = tx.s
  const other = otherSeat(seat)
  s.players[seat].faction = faction
  s.players[other].faction = opposingFaction(faction)
  if (s.lists[seat]?.faction !== faction) s.lists[seat] = null
  if (s.lists[other]?.faction === faction) s.lists[other] = null
  s.players[seat].ready = false
  s.players[other].ready = false
}

function assignTeam(tx: Tx, seat: SeatId, list: TeamList): HandlerResult {
  const s = tx.s
  if (!seatsDecided(s)) return ROLL_FIRST
  if (!s.players[seat].faction) {
    if (seat === 'B') return 'Player A chooses Heroes or Villains first.'
    setFaction(tx, seat, list.faction)
  }
  const seatFaction = s.players[seat].faction
  if (seatFaction && list.faction !== seatFaction) {
    log(tx, `${list.name} is a ${list.faction} list — seat ${seat} is ${seatFaction}.`)
    return `List faction ${list.faction} does not match seat ${seat} (${seatFaction}).`
  }
  s.lists[seat] = {
    ...clonePlain(list),
    units: list.units.map((u) => ({ characterId: u.characterId, upgradeIds: [...u.upgradeIds] })),
    epicIds: [...list.epicIds],
  }
  s.players[seat].faction = list.faction
  s.players[seat].ready = list.units.length > 0
  ensureLocalSeatB(s)
  log(tx, `${seat} selected ${list.name}`)
}

function startMatch(tx: Tx): HandlerResult {
  const s = tx.s
  if (!canStart(s)) return 'Both seats need a team before starting.'
  const a = s.lists.A!
  const b = s.lists.B!
  const unknown = [...a.units, ...b.units].find((u) => !getCharacter(u.characterId))
  if (unknown) return `Unknown character ${unknown.characterId}.`
  s.units = [...placeList('A', a), ...placeList('B', b)]
  s.buildings = []
  s.status = 'setup'
  s.setupStep = 'buildings'
  s.setupSeat = 'A'
  s.objectives = []
  s.terrain = []
  s.terrainDone = []
  s.players.A.ready = true
  s.players.B.ready = true
  ensureLocalSeatB(s)
  log(tx, `${a.name} vs ${b.name} — take turns placing ${BUILDING_COUNT} buildings: ${playerLabel(s, 'A')} first.`)
  tx.events.push({ type: 'matchStarted' })
}

function quickStart(tx: Tx): HandlerResult {
  const squads = Object.values(sampleLists())
  // Practice skips the opening roll if it has not been made.
  if (!seatsDecided(tx.s)) tx.s.opening = null
  // Keep the side Player A picked, if any; the other squad goes to Player B.
  const a = squads.find((l) => l.faction === tx.s.players.A.faction) ?? squads[0]
  assignTeam(tx, 'A', a)
  assignTeam(tx, 'B', squads.find((l) => l !== a)!)
  const err = startMatch(tx)
  log(tx, 'Practice lists deployed.')
  return err
}

// ---------------------------------------------------------------------------
// Setup

/** Players take turns placing buildings, Player A first; then they place terrain. */
function placeBuilding(tx: Tx, x: number, y: number, entrance: EntranceDir): HandlerResult {
  const s = tx.s
  if (setupStep(s) !== 'buildings' || !s.setupSeat) return 'All the buildings are placed.'
  const seat = s.setupSeat
  const next = nextBuilding(s.buildings, x, y, entrance)
  const err = placementError(next, s.buildings)
  if (err) {
    log(tx, err)
    return err
  }
  s.buildings = [...s.buildings, next]
  log(tx, `${playerLabel(s, seat)} placed a building at ${x},${y} (${s.buildings.length}/${BUILDING_COUNT}).`)
  if (s.buildings.length < BUILDING_COUNT) {
    s.setupSeat = otherSeat(seat)
    return
  }
  s.setupStep = 'terrain'
  s.setupSeat = 'A'
  s.terrain = []
  s.terrainDone = []
  log(tx, `Buildings placed. Take turns placing terrain (up to ${TERRAIN_PER_PLAYER} each): ${playerLabel(s, 'A')} first.`)
  tx.events.push({ type: 'setupConfirmed' })
}

function setupStep(s: MatchState): SetupStep {
  return s.setupStep ?? 'buildings'
}

function setScenario(tx: Tx, scenarioId: string): HandlerResult {
  const s = tx.s
  if (setupStep(s) === 'objectives') return 'The scenario is chosen before objective tokens are placed.'
  const scenario = scenarioById(scenarioId)
  if (!scenario) return `Unknown scenario ${scenarioId}.`
  s.scenarioId = scenario.id
  log(tx, `${playerLabel(s, 'B')} chose the ${scenario.name} scenario.`)
}

function terrainPlaced(s: MatchState, seat: SeatId): number {
  return (s.terrain ?? []).filter((t) => t.owner === seat).length
}

function terrainFinished(s: MatchState, seat: SeatId): boolean {
  return (s.terrainDone ?? []).includes(seat) || terrainPlaced(s, seat) >= TERRAIN_PER_PLAYER
}

/** After a terrain turn: pass to the other player unless they are done; end the step when both are. */
function advanceTerrain(tx: Tx, seat: SeatId) {
  const s = tx.s
  const other = otherSeat(seat)
  if (!terrainFinished(s, other)) s.setupSeat = other
  else if (!terrainFinished(s, seat)) s.setupSeat = seat
  else endTerrainStep(tx)
}

function placeTerrain(tx: Tx, x: number, y: number): HandlerResult {
  const s = tx.s
  if (setupStep(s) !== 'terrain' || !s.setupSeat) return 'Terrain is placed after the buildings.'
  const seat = s.setupSeat
  if (terrainFinished(s, seat)) return 'You have finished placing terrain.'
  const err = terrainPlacementError(x, y, s.buildings, s.terrain ?? [])
  if (err) {
    log(tx, err)
    return err
  }
  s.terrain = [...(s.terrain ?? []), { id: `t-${(s.terrain?.length ?? 0) + 1}`, x, y, height: TERRAIN_HEIGHT, owner: seat }]
  log(tx, `${playerLabel(s, seat)} placed terrain at ${x},${y} (${terrainPlaced(s, seat)}/${TERRAIN_PER_PLAYER}).`)
  advanceTerrain(tx, seat)
}

function finishTerrain(tx: Tx): HandlerResult {
  const s = tx.s
  if (setupStep(s) !== 'terrain' || !s.setupSeat) return 'Not placing terrain.'
  const seat = s.setupSeat
  s.terrainDone = [...new Set([...(s.terrainDone ?? []), seat])]
  log(tx, `${playerLabel(s, seat)} is done placing terrain.`)
  advanceTerrain(tx, seat)
}

/** Terrain is down. Scenarios with objective tokens go to the 'objectives' step; otherwise play begins. */
function endTerrainStep(tx: Tx) {
  const s = tx.s
  s.objectives = []
  s.pendingDrops = []
  if (objectivesToPlace(s) > 0) {
    s.setupStep = 'objectives'
    s.setupSeat = objectivePlacer(s, 0)
    log(tx, `Terrain placed. ${currentScenario(s)!.name}: ${playerLabel(s, s.setupSeat)} places the first objective token.`)
    return
  }
  log(tx, 'Terrain placed.')
  startDeployment(tx)
}

/**
 * Deployment (rules 05-starting-zones): units start in each seat's default corner. Players
 * may move their units to any corner Starting Zone the opponent has not used, then finish.
 */
function startDeployment(tx: Tx) {
  const s = tx.s
  s.setupStep = 'deploy'
  s.setupSeat = null
  s.deployReady = []
  log(tx, 'Deploy your units in the corner Starting Zones (a zone your opponent uses is closed to you), then finish deploying.')
}

function deployUnit(tx: Tx, unitId: string, x: number, y: number): HandlerResult {
  const s = tx.s
  if (setupStep(s) !== 'deploy') return 'Units are deployed after the objective tokens are placed.'
  const u = findUnit(s, unitId)
  if (!u) return 'Unknown unit.'
  const zone = zoneAt(x, y)
  if (!zone) {
    log(tx, 'Deploy units inside a corner Starting Zone.')
    return 'Square is not in a Starting Zone.'
  }
  const claimed = s.units.some((o) => o.seat !== u.seat && zoneAt(o.pos.x, o.pos.y) === zone)
  if (claimed) {
    log(tx, 'Your opponent already deployed in that Starting Zone.')
    return 'That Starting Zone is used by your opponent.'
  }
  const occupant = s.units.find((o) => o.id !== u.id && o.pos.x === x && o.pos.y === y)
  if (occupant && occupant.seat !== u.seat) return 'Square is occupied.'
  if (occupant) occupant.pos = { ...u.pos }
  u.pos = { x, y, elev: 0 }
  for (const o of s.objectives) {
    const carrier = o.carrierUnitId ? findUnit(s, o.carrierUnitId) : null
    if (carrier) {
      o.x = carrier.pos.x
      o.y = carrier.pos.y
    }
  }
  s.deployReady = (s.deployReady ?? []).filter((seat) => seat !== u.seat)
}

function finishDeploy(tx: Tx, seat: SeatId): HandlerResult {
  const s = tx.s
  if (setupStep(s) !== 'deploy') return 'Not deploying.'
  s.deployReady = [...new Set([...(s.deployReady ?? []), seat])]
  log(tx, `${playerLabel(s, seat)} finished deploying.`)
  if (s.deployReady.length < 2) return
  beginPlay(tx)
  log(tx, `All units deployed. ${playerLabel(s, s.activeSeat)} chooses one unit to activate.`)
}

function placeObjective(
  tx: Tx,
  where: { x?: number | null; y?: number | null; unitId?: string | null },
): HandlerResult {
  const s = tx.s
  if (setupStep(s) !== 'objectives' || !s.setupSeat) return 'Objective tokens are placed after the terrain.'
  const seat = s.setupSeat
  const placed = objectivePlacement(s, seat, where)
  if ('error' in placed) {
    log(tx, placed.error)
    return placed.error
  }
  const id = `obj-${s.objectives.length + 1}`
  s.objectives.push({ id, ...placed.token })
  tx.events.push({ type: 'objectivePlaced', objectiveId: id, seat })
  const carrier = findUnit(s, placed.token.carrierUnitId)
  log(tx, `${playerLabel(s, seat)} placed an objective token ${carrier ? `on ${charName(carrier)}` : `at ${placed.token.x},${placed.token.y}`}.`)
  if (s.objectives.length < objectivesToPlace(s)) {
    s.setupSeat = objectivePlacer(s, s.objectives.length)
    return
  }
  log(tx, 'All objective tokens placed.')
  startDeployment(tx)
}

/** Setup is complete: deal Epic decks and start round 1. */
function beginPlay(tx: Tx) {
  const s = tx.s
  delete s.setupStep
  s.setupSeat = null
  s.terrainDone = []
  s.deployReady = []
  s.status = 'playing'
  s.round = 1
  s.phase = 'action'
  s.activeSeat = roundStartSeat(s, 1)
  s.epics.A = { deck: epicDeckForList(s.lists.A!, tx.ctx.rng), hand: [], discard: [] }
  s.epics.B = { deck: epicDeckForList(s.lists.B!, tx.ctx.rng), hand: [], discard: [] }
  s.activation = null
  s.objectiveTokens = { A: 0, B: 0 }
  s.winner = null
  s.endReason = null
  startActionPhase(tx)
}

/** Frozen Aura: "At the start of the Action Phase each enemy unit in Range 3 gains 1 Slow." */
function startActionPhase(tx: Tx) {
  for (const src of tx.s.units) {
    if (src.downed) continue
    for (const { name, effect } of upgradeRules(src, 'statusAura')) {
      for (const u of tx.s.units) {
        if (u.seat === src.seat || u.downed || rangeBetween(src.pos, u.pos) > effect.range) continue
        if ((u.statuses[effect.status] ?? 0) >= statusCap(effect.status)) continue
        log(tx, `${name} (${charName(src)}) reaches ${charName(u)}.`)
        changeStatus(tx, u, effect.status, effect.count)
      }
    }
  }
}

/** The scenario's starting player for round 1 (18-scenarios), defaulting to A. */
function scenarioStartSeat(s: MatchState): SeatId {
  const start = currentScenario(s)?.startingPlayer
  if (start === 'A' || start === 'B') return start
  if (start === 'heroes' || start === 'villains') {
    if (s.players.A.faction === start) return 'A'
    if (s.players.B.faction === start) return 'B'
  }
  return 'A'
}

/** Players alternate who starts each round (07-gameplay-overview). */
function roundStartSeat(s: MatchState, round: number): SeatId {
  const first = scenarioStartSeat(s)
  return round % 2 === 1 ? first : otherSeat(first)
}

function playerLabel(s: MatchState, seat: SeatId): string {
  return s.players[seat].name || `Player ${seat}`
}

// ---------------------------------------------------------------------------
// Activation

function beginActivation(tx: Tx, u: UnitState) {
  if (tx.s.activation) return
  tx.s.activation = {
    unitId: u.id,
    origin: { x: u.pos.x, y: u.pos.y },
    // Slow: cannot take free movement.
    freeBudget: u.statuses.slow ? 0 : freeMovementFor(u),
    energyBudget: u.energy,
    abilityEnergySpent: 0,
  }
  tx.events.push({ type: 'activationBegan', unitId: u.id })
}

/**
 * Spend energy on something other than movement during the unit's activation. Acting
 * commits the movement made so far: later movement is measured from where the unit now
 * stands with what it has left, so it cannot step back to its start for free after acting.
 */
function spendActionEnergy(tx: Tx, u: UnitState, amount: number) {
  beginActivation(tx, u)
  u.energy -= amount
  const act = tx.s.activation!
  act.origin = { x: u.pos.x, y: u.pos.y }
  // Slow: cannot take free movement.
  act.freeBudget = u.statuses.slow ? 0 : u.freeMoveRemaining
  act.energyBudget = u.energy
  act.moveTokens = 0
  act.abilityEnergySpent += amount
}

const AWAITING_SHIELD = 'Waiting for the defender to decide about a Shield.'

function rejectIfRollPending(tx: Tx): string | undefined {
  if (tx.s.lastRoll?.awaitingShield) {
    log(tx, AWAITING_SHIELD)
    return AWAITING_SHIELD
  }
  if (tx.s.lastRoll?.pending) {
    log(tx, 'Reroll or apply the current roll first.')
    return 'A roll is waiting to be resolved.'
  }
}

/** Why a unit cannot start another action now: an open roll, Epic movement, or its final shot. */
function rejectIfBusy(tx: Tx): string | undefined {
  const pendingErr = rejectIfRollPending(tx)
  if (pendingErr) return pendingErr
  if (tx.s.epicMoves) {
    log(tx, 'Take or skip the Epic movement first.')
    return 'Epic movement is waiting to be taken or skipped.'
  }
  if (tx.s.activation?.ending) {
    log(tx, 'That was the last action of this activation.')
    return 'This activation is over.'
  }
}

/** Put a unit on a square, at the height of any terrain there, with the tokens it carries. */
function placeUnit(s: MatchState, u: UnitState, x: number, y: number) {
  // A Flight unit can end on top of terrain (10-movement), standing at its height.
  u.pos = { x, y, elev: (s.terrain ?? []).find((t) => t.x === x && t.y === y)?.height ?? 0 }
  for (const o of s.objectives) {
    if (o.carrierUnitId === u.id) {
      o.x = x
      o.y = y
    }
  }
}

function moveUnit(tx: Tx, unitId: string, x: number, y: number, useTokens: boolean): HandlerResult {
  const s = tx.s
  const u = findUnit(s, unitId)
  if (!u || !canActWith(s, u)) return 'That unit cannot act now.'
  const pendingErr = rejectIfBusy(tx)
  if (pendingErr) return pendingErr
  const sx = clampCell(x)
  const sy = clampCell(y)
  if (sx === u.pos.x && sy === u.pos.y) return 'Unit is already there.'
  // Validate before beginning the activation: an illegal click must not commit the unit.
  const cost = reachableFor(s, u.id).get(cellKey(sx, sy))
  if (cost === undefined || cost < 0) return 'Square is out of reach.'
  const occupant = s.units.find((o) => o.id !== u.id && o.pos.x === sx && o.pos.y === sy && !o.downed)
  if (occupant) return 'Square is occupied.'
  beginActivation(tx, u)
  const act = s.activation!
  const freeUsed = Math.min(act.freeBudget, cost)
  const paid = Math.max(0, cost - act.freeBudget)
  const energyAvail = act.energyBudget
  // Fire Boost: "You may spend Heat for movement instead of Energy."
  const token = upgradeRules(u, 'moveWithStatus')[0]?.effect.status
  const tokensAvail = moveTokens(u) + (act.moveTokens ?? 0)
  if (paid > energyAvail + tokensAvail) return 'Not enough energy to move there.'
  const tokensUsed = useTokens ? Math.min(tokensAvail, paid) : Math.max(0, paid - energyAvail)
  const energyUsed = paid - tokensUsed
  u.freeMoveRemaining = act.freeBudget - freeUsed
  u.energy = energyAvail - energyUsed
  if (token) {
    if (tokensAvail > tokensUsed) u.statuses[token] = tokensAvail - tokensUsed
    else delete u.statuses[token]
    act.moveTokens = tokensUsed
  }
  placeUnit(s, u, sx, sy)
  const parts: string[] = []
  if (freeUsed) parts.push(`${freeUsed} free`)
  if (energyUsed) parts.push(`${energyUsed} EN`)
  if (tokensUsed) parts.push(`${tokensUsed} ${token}`)
  log(tx, `${charName(u)} moved to ${sx},${sy}${parts.length ? ` (${parts.join(' + ')} from start)` : ' (back to start)'}`)
  tx.events.push({ type: 'unitMoved', unitId: u.id, x: sx, y: sy, freeUsed, energyUsed })
}

function useAbility(
  tx: Tx,
  unitId: string,
  abilityId: string,
  targetUnitId: string | null,
  extra: {
    terrainId: string | null
    square: { x: number; y: number } | null
    consumeUnitId: string | null
    x: number | null
    finalShot: boolean
  },
): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  const ability = unitAbilities(u).find((a) => a.id === abilityId)
  if (!ability) return `Unit has no ability ${abilityId}.`
  return resolveAbility(tx, u, ability, targetUnitId, extra)
}

function rollAttack(tx: Tx, unitId: string, dice: number, modifier: number): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  // Generic untargeted roll for effects the engine does not model; never applies damage.
  return resolveAbility(
    tx,
    u,
    { id: 'basic-roll', name: 'Attack', kind: 'ranged', dice, energy: 0, range: { min: 0, max: 0 }, modifier },
    null,
    { untargeted: true },
  )
}

function critIndices(faces: number[]): number[] {
  return faces.map((f, i) => (f === 6 ? i : -1)).filter((i) => i >= 0)
}

/** Recompute hits/damage for a roll's current faces (every target for multi-target rolls). */
function scoreRoll(roll: DiceRollView): void {
  roll.crits = critIndices(roll.faces)
  if (roll.kind === 'heal') {
    const healed = resolveHealDice({ faces: roll.faces, constants: gameConstants })
    roll.modified = roll.faces.map((f) => f + roll.modifier)
    roll.hits = healed
    roll.damage = healed
    return
  }
  const bonus = roll.bonus
  roll.modified = roll.faces.map((f, i) => f + roll.modifier + (bonus?.[i] ?? 0))
  const targets = roll.targets ?? []
  if (!targets.length) {
    // Untargeted generic roll: scored against a reference Defense only.
    const r = resolveAttackDice({ faces: roll.faces, modifier: roll.modifier, bonus, defense: roll.defense ?? 3, armor: 0 })
    roll.hits = r.hits
    roll.damage = r.suggestedDamage
    return
  }
  for (const t of targets) {
    if (t.shield && t.baseDefense !== undefined) t.defense = t.baseDefense + (roll.crits.length ? 0 : 1)
    const r = resolveAttackDice({ faces: roll.faces, modifier: roll.modifier, bonus, defense: t.defense, armor: t.armor })
    t.hits = r.hits
    // Spiked Hammer: "If a crit is rolled deal +1 damage" (Armor still reduces the total).
    const extra = roll.crits.length ? (roll.critDamage ?? 0) : 0
    t.damage = extra ? Math.max(0, r.hits + extra - t.armor) : r.suggestedDamage
  }
  roll.hits = Math.max(...targets.map((t) => t.hits))
  roll.damage = targets.reduce((sum, t) => sum + t.damage, 0)
  if (targets.length === 1) {
    roll.defense = targets[0].defense
    roll.armor = targets[0].armor
  }
}

/** Declare `target` as the target of an attack. Its Shield is its player's choice (`throwOrAsk`). */
function declareTarget(tx: Tx, target: UnitState, attacker: UnitState | null, kind: Ability['kind']): RollTarget {
  const defense = effectiveDefense(tx.s, target, kind)
  let armor = unitTraits(target).armor
  // Wolffe: "When attacking a target at Range 5 or farther, ignore Armor."
  const far = attacker ? passiveEffects(attacker).ignoreArmorFromRange : undefined
  if (armor && far !== undefined && attacker && rangeBetween(attacker.pos, target.pos) >= far) {
    armor = 0
    log(tx, `${charName(attacker)} ignores ${charName(target)}'s Armor at long range.`)
  }
  return { unitId: target.id, defense, armor, hits: 0, damage: 0 }
}

/**
 * Throw a declared roll's dice, unless a target has a Shield: "Unit can spend this when
 * declared the target of attack" (16-status-effects), so its player answers first.
 */
function throwOrAsk(tx: Tx, roll: DiceRollView, dice: number): HandlerResult {
  const s = tx.s
  s.lastRoll = roll
  roll.dice = dice
  const roller = findUnit(s, roll.unitId)
  const critDamage = roller ? strikesOf(roller, roll).reduce((sum, e) => sum + (e.critDamage ?? 0), 0) : 0
  if (critDamage) roll.critDamage = critDamage
  const shielded = (roll.targets ?? []).filter((t) => !t.terrain && findUnit(s, t.unitId)?.statuses.shield)
  if (!shielded.length) return throwDice(tx)
  scoreRoll(roll)
  roll.pending = true
  roll.awaitingShield = shielded.map((t) => t.unitId)
  for (const t of shielded) {
    const u = findUnit(s, t.unitId)!
    log(tx, `${roll.abilityName} targets ${charName(u)}: ${playerLabel(s, u.seat)} may spend its Shield (+1 Defense).`)
  }
}

/** The roller's upgrade effects that apply to this attack (Serrated Knife, Stunning Strike, Spiked Hammer). */
function strikesOf(u: UnitState, roll: DiceRollView) {
  if (roll.kind !== 'melee' && roll.kind !== 'ranged') return []
  return upgradeRules(u, 'strike')
    .map((r) => r.effect)
    .filter((e) => !e.kind || e.kind === roll.kind)
}

/** Throw the dice of the declared roll, then leave it open for rerolls or resolve it. */
function throwDice(tx: Tx): HandlerResult {
  const s = tx.s
  const roll = s.lastRoll!
  const u = findUnit(s, roll.unitId)!
  roll.faces = rollD6(roll.dice ?? 0, tx.ctx.rng)
  delete roll.dice
  scoreRoll(roll)
  roll.pending = (roll.targets?.length ?? 0) > 0 || (roll.kind === 'heal' && Boolean(roll.targetUnitId))
  roll.rerolls = 0
  logRoll(tx, roll, roll.followUp === 'counter' ? '(Counter)' : roll.followUp === 'splash' ? '(splash)' : `(−${roll.energySpent} EN)`)
  tx.events.push({ type: 'diceRolled', unitId: u.id, roll })
  // Counter attacks have no rerolls.
  if (roll.pending && (roll.followUp === 'counter' || !diceOpen(s, u, roll))) {
    return resolveRoll(tx, null)
  }
}

/** The attacked unit's player spends its Shield (+1 Defense for this attack) or keeps it. */
function chooseShield(tx: Tx, unitId: string, spend: boolean): HandlerResult {
  const s = tx.s
  const roll = s.lastRoll
  const target = findUnit(s, unitId)
  const entry = roll?.targets?.find((t) => t.unitId === unitId)
  if (!roll?.awaitingShield?.includes(unitId) || !target || !entry) return 'That unit has no Shield to decide about.'
  const source = findUnit(s, roll.unitId)
  const ability = source ? unitAbilities(source).find((a) => a.id === roll.abilityId) : null
  if (!spend || !target.statuses.shield) log(tx, `${charName(target)} keeps its Shield.`)
  else if (ability?.critBlocksShield) {
    // Ka-Sheh Strikes: the Shield is only spent if no crit is rolled (decided by scoreRoll).
    entry.baseDefense = entry.defense
    entry.defense += 1
    entry.shield = true
    log(tx, `${charName(target)} will spend its Shield unless a crit is rolled.`)
  } else {
    delete target.statuses.shield
    entry.defense += 1
    log(tx, `${charName(target)} spends Shield (+1 Defense).`)
  }
  const left = roll.awaitingShield.filter((id) => id !== unitId)
  if (left.length) {
    roll.awaitingShield = left
    return
  }
  delete roll.awaitingShield
  return throwDice(tx)
}

/** Self effects of an ability (heal, Energy, status tokens), applied when it is used. */
function applySelfEffects(tx: Tx, u: UnitState, ability: Ability) {
  const self = ability.self
  if (!self) return
  if (self.heal) {
    const before = u.hp
    u.hp = Math.min(u.maxHp, u.hp + self.heal)
    log(tx, `${charName(u)} heals ${u.hp - before} (${u.hp}/${u.maxHp} HP).`)
  }
  if (self.healDice) {
    const faces = rollD6(self.healDice, tx.ctx.rng)
    const mod = self.healModifier ?? 0
    const healed = resolveHealDice({ faces: faces.map((f) => f + mod), constants: gameConstants })
    const before = u.hp
    u.hp = Math.min(u.maxHp, u.hp + healed)
    log(tx, `${ability.name} heal ${diceFormula(self.healDice, mod)}: [${faces.join(', ')}] → ${charName(u)} heals ${u.hp - before} (${u.hp}/${u.maxHp} HP).`)
    tx.events.push({ type: 'unitHealed', unitId: u.id, sourceUnitId: u.id, amount: u.hp - before, hp: u.hp })
  }
  if (self.energy) {
    // Stunned: cannot gain Energy.
    if (u.statuses.stunned) log(tx, `${charName(u)} is Stunned and cannot gain Energy.`)
    else {
      u.energy += self.energy
      if (tx.s.activation?.unitId === u.id) tx.s.activation.energyBudget = u.energy
      log(tx, `${charName(u)} gains ${self.energy} Energy.`)
    }
  }
  for (const g of self.statuses ?? []) changeStatus(tx, u, g.status, g.count)
}

function resolveAbility(
  tx: Tx,
  u: UnitState,
  ability: Ability,
  targetUnitId: string | null,
  opts: {
    untargeted?: boolean
    terrainId?: string | null
    square?: { x: number; y: number } | null
    consumeUnitId?: string | null
    /** X for an X-cost ability (Nova Burst): status tokens to spend. */
    x?: number | null
    /** No One Escapes Me: 0 Energy, against a unit already targeted, ending the activation. */
    finalShot?: boolean
  } = {},
): HandlerResult {
  const s = tx.s
  if (opts.finalShot) {
    const act = s.activation
    const msg =
      u.finalShot !== ability.id || act?.unitId !== u.id
        ? `${charName(u)} cannot use ${ability.name} for free now.`
        : !targetUnitId || !act.targeted?.includes(targetUnitId)
          ? `The free ${ability.name} needs a unit already targeted this turn.`
          : null
    if (msg) {
      log(tx, msg)
      return msg
    }
    ability = { ...ability, energy: 0 }
  }
  if (ability.xFromStatus && !opts.untargeted) {
    const max = maxX(ability, u)
    const x = opts.x ?? max
    if (max <= 0) {
      const msg = `${ability.name} needs at least 1 ${ability.xFromStatus} token.`
      log(tx, msg)
      return msg
    }
    if (!Number.isInteger(x) || x < 1 || x > max) {
      const msg = `Spend 1 to ${max} ${ability.xFromStatus} on ${ability.name}.`
      log(tx, msg)
      return msg
    }
    ability = resolveX(ability, u, x)
  }
  if (ability.boostFromStatus && !opts.untargeted && opts.x) {
    const max = u.statuses[ability.boostFromStatus] ?? 0
    if (!Number.isInteger(opts.x) || opts.x < 0 || opts.x > max) {
      const msg = `Discard 0 to ${max} ${ability.boostFromStatus} for ${ability.name}.`
      log(tx, msg)
      return msg
    }
  }
  if (!canActWith(s, u)) {
    if (u.seat !== s.activeSeat) log(tx, `It is ${s.activeSeat}'s activation.`)
    else if (s.activation && s.activation.unitId !== u.id) log(tx, 'Finish this activation first — one unit per turn.')
    else if (u.activated) log(tx, 'That unit has already activated this round.')
    return 'That unit cannot act now.'
  }
  const pendingErr = rejectIfBusy(tx)
  if (pendingErr) return pendingErr
  const spent = opts.untargeted ? null : abilitySpentReason(u, ability)
  if (spent) {
    log(tx, spent)
    return spent
  }
  if (u.energy < ability.energy) {
    log(tx, `Not enough energy for ${ability.name} (need ${ability.energy}).`)
    return 'Not enough energy.'
  }
  let targets: UnitState[] = []
  let terrainTarget: TerrainPiece | null = null
  let consumed: UnitState | null = null
  if (!opts.untargeted && ability.createTerrain) {
    const sq = opts.square
    const reason = sq ? createTerrainError(s, u, ability, sq.x, sq.y) : `Choose a square for ${ability.name}.`
    if (reason) {
      log(tx, reason)
      return reason
    }
  } else if (!opts.untargeted && ability.removeTerrain && !opts.terrainId) {
    const msg = `Choose terrain for ${ability.name}.`
    log(tx, msg)
    return msg
  } else if (!opts.untargeted && opts.terrainId) {
    terrainTarget = (s.terrain ?? []).find((t) => t.id === opts.terrainId) ?? null
    const reason = terrainTargetingError(s, u, ability, terrainTarget)
    if (reason) {
      log(tx, reason)
      return reason
    }
  } else if (!opts.untargeted && consumesTarget(ability)) {
    consumed = findUnit(s, targetUnitId)
    const reason = consumed ? targetingError(s, u, ability, consumed) : `Choose a target for ${ability.name}.`
    if (reason) {
      log(tx, reason)
      return reason
    }
    if (ability.consume!.corrupt) {
      const { onBoard, max } = corruptedCount(s, u.seat)
      if (onBoard >= max) {
        const msg = `All ${max} Corrupted units are already on the board.`
        log(tx, msg)
        return msg
      }
    }
  } else if (!opts.untargeted && ability.area && ability.dice > 0) {
    targets = areaTargets(s, u, ability)
    if (!targets.length) {
      const msg = `No ${ability.area === 'enemies' ? 'enemy units' : 'units'} in range of ${ability.name}.`
      log(tx, msg)
      return msg
    }
  } else if (!opts.untargeted && abilityNeedsTarget(ability)) {
    const target = findUnit(s, targetUnitId)
    const reason = target ? targetingError(s, u, ability, target) : `Choose a target for ${ability.name}.`
    if (reason) {
      log(tx, reason)
      return reason
    }
    targets = [target!]
    // Reuse: also remove a Downed unit before healing.
    if (ability.consume) {
      consumed = findUnit(s, opts.consumeUnitId ?? null)
      const why = consumed ? consumeError(u, ability, consumed) : `Choose a Downed unit for ${ability.name} to remove.`
      if (why) {
        log(tx, why)
        return why
      }
    }
  }
  spendActionEnergy(tx, u, ability.energy)
  const act = s.activation!
  if (opts.finalShot) {
    act.ending = true
    delete u.finalShot
  }
  if (ability.kind === 'melee' || ability.kind === 'ranged') {
    const enemies = targets.filter((t) => t.seat !== u.seat).map((t) => t.id)
    if (enemies.length) act.targeted = [...new Set([...(act.targeted ?? []), ...enemies])]
  }
  // Nova Burst: the X Heat tokens are spent.
  if (ability.xFromStatus && !opts.untargeted) {
    const left = (u.statuses[ability.xFromStatus] ?? 0) - ability.dice
    if (left > 0) u.statuses[ability.xFromStatus] = left
    else delete u.statuses[ability.xFromStatus]
    log(tx, `${charName(u)} spends ${ability.dice} ${ability.xFromStatus}.`)
  }
  if (!opts.untargeted) {
    // Usage:X / Exhaust (rules 15-keywords).
    if (ability.exhaust) u.exhausted = [...u.exhausted, ability.id]
    if (ability.usage !== undefined) u.usesSpent = { ...u.usesSpent, [ability.id]: (u.usesSpent?.[ability.id] ?? 0) + 1 }
  }
  const isAttack = ability.kind === 'melee' || ability.kind === 'ranged'
  if (isAttack && !opts.untargeted) u.attackedRound = s.round
  // Stealth: "When this unit makes an attack, remove this token."
  if (isAttack && !opts.untargeted && u.statuses.stealth) {
    delete u.statuses.stealth
    log(tx, `${charName(u)} attacks and loses Stealth.`)
  }
  if (consumed) {
    const at = { ...consumed.pos }
    removeFromBoard(tx, consumed, `${charName(u)} uses ${ability.name}: ${charName(consumed)} is removed from the board.`)
    if (ability.consume!.corrupt) spawnCorrupted(tx, u.seat, at)
    if (ability.blast) {
      targets = s.units.filter(
        (o) => !o.downed && !o.statuses.stealth && rangeBetween(at, o.pos) <= ability.blast!.range,
      )
    }
  }
  if (ability.createTerrain && opts.square) createTerrain(tx, u, ability, opts.square)
  if (ability.removeTerrain && terrainTarget) {
    dropFliersOff(s, terrainTarget)
    s.terrain = (s.terrain ?? []).filter((t) => t.id !== terrainTarget!.id)
    log(tx, `${charName(u)} uses ${ability.name}: the ${terrainName(terrainTarget)} at ${terrainTarget.x},${terrainTarget.y} is removed.`)
    terrainTarget = null
  }
  if (ability.raise && targets[0]) {
    const t = targets[0]
    t.downed = false
    t.hp = Math.min(t.maxHp, ability.raise.hp)
    log(tx, `${charName(u)} uses ${ability.name}: ${charName(t)} is raised to ${t.hp} HP.`)
    tx.events.push({ type: 'unitHealed', unitId: t.id, sourceUnitId: u.id, amount: t.hp, hp: t.hp })
    targets = []
  }
  if (ability.drain && targets[0]) {
    const t = targets[0]
    log(tx, `${charName(u)} uses ${ability.name}: ${charName(t)} loses ${t.statuses.bleed} Bleed.`)
    delete t.statuses.bleed
    targets = []
  }
  if (!opts.untargeted) applySelfEffects(tx, u, ability)
  let boost = 0
  if (ability.boostFromStatus && !opts.untargeted && opts.x) {
    // Blaze: "+1 per Heat discarded."
    const st = ability.boostFromStatus
    boost = opts.x
    const left = (u.statuses[st] ?? 0) - boost
    if (left > 0) u.statuses[st] = left
    else delete u.statuses[st]
    log(tx, `${charName(u)} discards ${boost} ${st} for +${boost}.`)
  }
  const modifier = (ability.modifier ?? 0) + boost
  const formula = diceFormula(ability.dice, modifier)
  const base = {
    modifier,
    formula,
    abilityName: ability.name,
    energySpent: ability.energy,
    kind: ability.kind,
    unitId: u.id,
    abilityId: ability.id,
    targetUnitId: terrainTarget ? null : targets.length === 1 ? targets[0].id : null,
  }
  if (ability.dice <= 0 || (ability.blast && !targets.length)) {
    s.lastRoll = { ...base, faces: [], modified: [], hits: 0, damage: 0, crits: [] }
    log(tx, `${charName(u)} used ${ability.name} (−${ability.energy} EN).`)
    tx.events.push({ type: 'diceRolled', unitId: u.id, roll: s.lastRoll })
    return
  }
  // Bloodlust: extra dice for each token of a status on the target.
  const per = ability.bonusDicePerTargetStatus
  const bonusDice = per && targets.length === 1 ? (targets[0].statuses[per.status] ?? 0) * per.dice : 0
  if (bonusDice) {
    base.formula = diceFormula(ability.dice + bonusDice, base.modifier)
    log(tx, `${ability.name}: +${bonusDice} dice for ${per!.status} on ${charName(targets[0])}.`)
  }
  const roll: DiceRollView = { ...base, faces: [], modified: [], hits: 0, damage: 0, crits: [] }
  if (ability.kind === 'heal' && passiveEffects(u).healCleanse) roll.cleanse = true
  if (terrainTarget) {
    roll.targets = [
      { unitId: terrainTarget.id, terrain: true, defense: BREAKABLE_DEFENSE, armor: 0, hits: 0, damage: 0 },
    ]
  } else if (isAttack || ability.blast) {
    roll.targets = targets.map((t) => declareTarget(tx, t, u, ability.kind))
    if (!targets.length) roll.defense = 3
    if (ability.choose) roll.choose = { ...ability.choose }
  }
  return throwOrAsk(tx, roll, ability.dice + bonusDice)
}

function logRoll(tx: Tx, roll: DiceRollView, suffix: string) {
  const targets = roll.targets ?? []
  let outcome = ''
  if (roll.kind === 'heal') {
    const t = findUnit(tx.s, roll.targetUnitId)
    outcome = t ? ` vs ${charName(t)} → ${roll.damage} heal` : ` → ${roll.damage} heal successes`
  } else if (targets.length) {
    outcome =
      ' → ' +
      targets
        .map((t) => {
          const tu = t.terrain ? null : findUnit(tx.s, t.unitId)
          const piece = t.terrain ? (tx.s.terrain ?? []).find((p) => p.id === t.unitId) : null
          return `${tu ? charName(tu) : piece ? terrainName(piece) : t.unitId}: ${t.hits} hit${t.hits === 1 ? '' : 's'}${t.armor ? `, −${t.armor} armor` : ''} = ${t.damage} damage (Def ${t.defense})`
        })
        .join('; ')
  }
  log(tx, `${roll.abilityName} ${roll.formula}: [${roll.faces.join(', ')}]${outcome} ${suffix}`.trim())
}

function canAffordReroll(u: UnitState): boolean {
  return u.energy >= gameConstants.rerollEnergyCost
}

/** Whether the roller still has something to decide: a reroll, an upgrade, or a choice. */
function diceOpen(s: MatchState, u: UnitState, roll: DiceRollView): boolean {
  return canAffordReroll(u) || dieControls(s).length > 0 || chooseNeeded(s, roll)
}

/** Whether resolving waits for the player: a Timber! choice or a Divinity token removal. */
function chooseNeeded(s: MatchState, roll: DiceRollView): boolean {
  if (roll.cleanse) {
    const t = findUnit(s, roll.targetUnitId)
    if (t && Object.keys(t.statuses).length) return true
  }
  return chooseCandidates(s, roll).length > 1
}

/** Rules 11-combat "Reroll": after an attack roll, reroll any dice for 1 Energy per die. */
function rerollDice(tx: Tx, indices: number[]): HandlerResult {
  const s = tx.s
  const roll = s.lastRoll
  if (!roll?.pending) return 'There is no roll to reroll.'
  if (roll.awaitingShield) return AWAITING_SHIELD
  if (roll.locked) return 'The dice can no longer be changed.'
  const u = findUnit(s, roll.unitId)
  if (!u || !canActWith(s, u)) return 'That unit cannot act now.'
  const unique = [...new Set(indices)]
  if (!unique.length) return 'Choose dice to reroll.'
  if (unique.some((i) => !Number.isInteger(i) || i < 0 || i >= roll.faces.length)) return 'Invalid die index.'
  const cost = unique.length * gameConstants.rerollEnergyCost
  if (u.energy < cost) {
    log(tx, `Not enough energy to reroll ${unique.length} ${unique.length === 1 ? 'die' : 'dice'} (need ${cost}).`)
    return 'Not enough energy.'
  }
  spendActionEnergy(tx, u, cost)
  const fresh = rollD6(unique.length, tx.ctx.rng)
  const before = unique.map((i) => roll.faces[i])
  unique.forEach((i, n) => {
    roll.faces[i] = fresh[n]
  })
  roll.rerolls = (roll.rerolls ?? 0) + unique.length
  roll.energySpent += cost
  scoreRoll(roll)
  log(
    tx,
    `${charName(u)} rerolled [${before.join(', ')}] → [${fresh.join(', ')}] (−${cost} EN): ${roll.kind === 'heal' ? `${roll.damage} heal` : `${roll.damage} damage`}`,
  )
  tx.events.push({ type: 'diceRerolled', unitId: u.id, indices: unique, roll: clonePlain(roll) })
  if (!diceOpen(s, u, roll)) return resolveRoll(tx, null)
}

/** Record a use of an upgrade with Exhaust or Usage:X. */
function spendUpgrade(u: UnitState, id: string, limits: UpgradeLimits) {
  if (limits.exhaust) u.exhausted = [...u.exhausted, id]
  if (limits.usage !== undefined) u.usesSpent = { ...u.usesSpent, [id]: (u.usesSpent?.[id] ?? 0) + 1 }
}

/** Damage Boost (+1 to a die), Scope (free reroll) or Syun-Te (turn a die to 6). */
function changeDie(tx: Tx, mode: DieControlMode, index: number): HandlerResult {
  const s = tx.s
  const roll = s.lastRoll
  if (!roll?.pending) return 'There is no roll to change.'
  const rule = dieControls(s).find((r) => r.mode === mode)
  const u = findUnit(s, roll.unitId)
  if (!rule || !u || !canActWith(s, u)) return 'That upgrade cannot be used on this roll.'
  if (!Number.isInteger(index) || index < 0 || index >= roll.faces.length) return 'Choose 1 die.'
  const cost = rule.effect.energy ?? 0
  if (cost) {
    spendActionEnergy(tx, u, cost)
    roll.energySpent += cost
  }
  spendUpgrade(u, rule.id, rule.effect)
  const before = roll.faces[index]
  if (mode === 'boost') {
    roll.diceUpgrades = [...(roll.diceUpgrades ?? []), rule.id]
    roll.bonus = roll.faces.map((_, i) => (roll.bonus?.[i] ?? 0) + (i === index ? 1 : 0))
  } else roll.faces[index] = mode === 'six' ? 6 : rollD6(1, tx.ctx.rng)[0]
  scoreRoll(roll)
  const change = mode === 'boost' ? `${before} gets +1` : `${before} → ${roll.faces[index]}`
  log(tx, `${charName(u)} uses ${rule.name}: ${change}${cost ? ` (−${cost} EN)` : ''}. ${roll.damage} damage.`)
  tx.events.push({ type: 'diceRerolled', unitId: u.id, indices: [index], roll: clonePlain(roll) })
  if (!diceOpen(s, u, roll)) return resolveRoll(tx, null)
}

/**
 * Apply the pending roll: healing, or damage and on-hit effects to each target. Then
 * Counter attacks from targets with COUNTER (15-keywords) and any splash follow-up.
 */
function resolveRoll(tx: Tx, chosenUnitId: string | null, removeStatus: StatusId | null = null): HandlerResult {
  const s = tx.s
  const roll = s.lastRoll
  if (!roll?.pending) return 'There is no roll to resolve.'
  if (roll.awaitingShield) return AWAITING_SHIELD
  const source = findUnit(s, roll.unitId)
  if (roll.kind === 'heal') {
    roll.pending = false
    const target = findUnit(s, roll.targetUnitId)
    if (!target || target.downed) return
    // Units cannot heal above their maximum HP (13-healing).
    const before = target.hp
    target.hp = Math.min(target.maxHp, target.hp + roll.damage)
    const amount = target.hp - before
    log(tx, `${charName(target)} heals ${amount} (${target.hp}/${target.maxHp} HP).`)
    tx.events.push({ type: 'unitHealed', unitId: target.id, sourceUnitId: roll.unitId ?? '', amount, hp: target.hp })
    // Divinity: "When you heal a unit, you may remove 1 effect token on that unit."
    if (roll.cleanse && removeStatus && target.statuses[removeStatus]) {
      changeStatus(tx, target, removeStatus, -1)
    }
    // Dr Ivanto: "When healing a unit, if a crit is rolled, heal yourself for 1 HP."
    const critHeal = source ? passiveEffects(source).healCritSelf : undefined
    if (source && critHeal && roll.crits.length && !source.downed) {
      const b = source.hp
      source.hp = Math.min(source.maxHp, source.hp + critHeal)
      log(tx, `Crit! ${charName(source)} heals ${source.hp - b} (${source.hp}/${source.maxHp} HP).`)
    }
    return
  }
  // Timber!: the attacker picks which hit target gains the status.
  let chosen: string | null = null
  if (roll.choose) {
    const candidates = chooseCandidates(s, roll)
    if (candidates.length === 1) chosen = candidates[0]
    else if (candidates.length > 1) {
      if (!chosenUnitId || !candidates.includes(chosenUnitId)) {
        log(tx, `Choose which target gains ${roll.choose.status}.`)
        return `Choose which target gains ${roll.choose.status}.`
      }
      chosen = chosenUnitId
    }
  }
  // The attacker is done. Defenders' upgrades come next; `settle` resumes here afterwards.
  if (chosen) roll.chosenUnitId = chosen
  if (!roll.locked) {
    roll.locked = true
    if (askReactions(tx, forcedRerolls(s, roll))) return
  }
  if (!roll.guarded) {
    roll.guarded = true
    if (askReactions(tx, guardians(s, roll))) return
  }
  roll.pending = false
  const ability = source ? unitAbilities(source).find((a) => a.id === roll.abilityId) ?? null : null
  const crit = roll.crits.length > 0
  const strikes = source ? strikesOf(source, roll) : []
  const struck: UnitState[] = []
  const hurt: UnitState[] = []
  for (const t of roll.targets ?? []) {
    if (t.terrain) {
      damageTerrain(tx, t.unitId, t.damage)
      continue
    }
    const target = findUnit(s, t.unitId)
    if (!target || target.downed) continue
    if (t.shield) {
      // Ka-Sheh Strikes: a crit means the target cannot spend its Shield.
      if (roll.crits.length) log(tx, `Crit! ${charName(target)} cannot spend Shield.`)
      else if (target.statuses.shield) {
        delete target.statuses.shield
        log(tx, `${charName(target)} spends Shield (+1 Defense).`)
      }
    }
    const dealt = Math.min(target.hp, t.damage)
    target.hp -= dealt
    if (dealt > 0 && s.activation && s.activation.unitId === roll.unitId) {
      s.activation.damaged = [...(s.activation.damaged ?? []), target.id]
    }
    log(
      tx,
      dealt
        ? `${charName(target)} takes ${dealt} damage (${target.hp}/${target.maxHp} HP).`
        : `${source ? charName(source) : 'The attack'} deals no damage to ${charName(target)}.`,
    )
    tx.events.push({ type: 'unitDamaged', unitId: target.id, sourceUnitId: roll.unitId ?? null, damage: dealt, hp: target.hp, cause: 'attack' })
    // Statuses are applied on a successful attack: at least one die hit (16-status-effects).
    if (t.hits > 0 && target.hp > 0) {
      for (const g of ability?.onHit ?? []) changeStatus(tx, target, g.status, g.count)
      if (crit) for (const g of ability?.onCrit ?? []) changeStatus(tx, target, g.status, g.count)
      for (const e of strikes) {
        if (e.onHit) changeStatus(tx, target, e.onHit.status, e.onHit.count)
        // A target that is already Stunned simply stays Stunned.
        if (crit && e.onCrit && !target.statuses[e.onCrit.status]) changeStatus(tx, target, e.onCrit.status, e.onCrit.count)
      }
      if (roll.choose && chosen === target.id) changeStatus(tx, target, roll.choose.status, roll.choose.count)
    }
    if (target.hp === 0) {
      const corruptible = ability?.corruptOnDown && !unitTraits(target).corrupted && source
      downUnit(tx, target)
      // Siphon: "If this attack downs a unit, remove it from the board. Place 1 Corrupted unit in its place."
      if (corruptible && !target.removed) {
        if (corruptedCount(s, source.seat).onBoard < corruptedCount(s, source.seat).max) {
          const at = { ...target.pos }
          removeFromBoard(tx, target, `${charName(target)} is removed from the board.`)
          spawnCorrupted(tx, source.seat, at)
        } else log(tx, 'No Corrupted units left to place.')
      }
    }
    struck.push(target)
    if (dealt > 0) {
      hurt.push(target)
      afterDamage(tx, target)
    }
  }
  // Divinity: "If the attack deals damage, heal this unit for [1]."
  const dealtAny = struck.some((t) => (roll.targets ?? []).some((rt) => rt.unitId === t.id && rt.damage > 0))
  if (ability?.onDamageHealSelfDice && source && !source.downed && dealtAny) {
    applySelfEffects(tx, source, { ...ability, self: { healDice: ability.onDamageHealSelfDice } })
  }
  if (checkWipeout(tx)) return

  const next: FollowUp[] = []
  // Counter: each attacked unit with COUNTER makes a basic attack against the attacker.
  if (source && roll.followUp !== 'counter' && !ability?.noCounter) {
    for (const defender of struck) {
      if (unitTraits(defender).counter) next.push({ type: 'counter', defenderId: defender.id, attackerId: source.id })
    }
  }
  // Overwatch: "If an ally unit within Range 5 takes damage, Counter with [1] -1."
  if (source && roll.followUp !== 'counter' && !ability?.noCounter && (roll.kind === 'melee' || roll.kind === 'ranged')) {
    for (const w of s.units) {
      const rule = upgradeRules(w, 'overwatch')[0]
      if (!rule || w.downed || w.seat === source.seat) continue
      if (hurt.some((t) => t.id !== w.id && t.seat === w.seat && rangeBetween(w.pos, t.pos) <= rule.effect.range)) {
        next.push({ type: 'overwatch', defenderId: w.id, attackerId: source.id })
      }
    }
  }
  // Splash: roll the same attack against each other unit in range of the target.
  const primary = roll.targets?.length === 1 ? findUnit(s, roll.targets[0].unitId) : null
  if (ability?.splash && roll.followUp !== 'splash' && primary && source) {
    next.push({
      type: 'splash',
      sourceId: source.id,
      primaryId: primary.id,
      abilityId: ability.id,
      modifier: roll.modifier,
      formula: roll.formula,
    })
  }
  if (next.length) s.followUps = [...next, ...(s.followUps ?? [])]
  return runFollowUps(tx)
}

/** Make the queued Counter and splash attacks, stopping whenever one waits on a player. */
function runFollowUps(tx: Tx): HandlerResult {
  const s = tx.s
  while (s.followUps?.length && s.status === 'playing' && !s.lastRoll?.pending && !s.reactions?.length) {
    const [next, ...rest] = s.followUps
    s.followUps = rest
    const err = next.type === 'splash' ? splashAttack(tx, next) : counterAttack(tx, next.defenderId, next.attackerId, next.type)
    if (err) return err
  }
}

function splashAttack(tx: Tx, next: Extract<FollowUp, { type: 'splash' }>): HandlerResult {
  const s = tx.s
  const source = findUnit(s, next.sourceId)
  const primary = findUnit(s, next.primaryId)
  const ability = source ? unitAbilities(source).find((a) => a.id === next.abilityId) : null
  if (!source || source.downed || !primary || !ability?.splash) return
  const range = ability.splash.range
  const hit = s.units.filter(
    (o) =>
      !o.downed &&
      o.id !== source.id &&
      o.id !== primary.id &&
      !o.statuses.stealth &&
      rangeBetween(primary.pos, o.pos) <= range,
  )
  if (!hit.length) return
  return throwOrAsk(
    tx,
    {
      faces: [],
      modified: [],
      modifier: next.modifier,
      formula: next.formula,
      abilityName: `${ability.name} (splash)`,
      energySpent: 0,
      hits: 0,
      damage: 0,
      crits: [],
      kind: ability.kind,
      unitId: source.id,
      abilityId: ability.id,
      targetUnitId: hit.length === 1 ? hit[0].id : null,
      targets: hit.map((o) => declareTarget(tx, o, source, ability.kind)),
      followUp: 'splash',
    },
    ability.dice,
  )
}

/** Overwatch's attack. Its card prints no range for it, so it reaches as far as it watches. */
function overwatchAbility(u: UnitState): Ability | undefined {
  const rule = upgradeRules(u, 'overwatch')[0]
  if (!rule) return undefined
  const { range, dice, modifier } = rule.effect
  return { id: rule.id, name: rule.name, kind: 'ranged', dice, modifier, energy: 0, range: { min: 0, max: range } }
}

/**
 * A Counter attack: the defender's basic attack (or Overwatch's), rolled and applied at once
 * (no rerolls).
 */
function counterAttack(tx: Tx, defenderId: string, attackerId: string, type: 'counter' | 'overwatch'): HandlerResult {
  const s = tx.s
  const defender = findUnit(s, defenderId)
  const attacker = findUnit(s, attackerId)
  if (!defender || defender.downed || !attacker || attacker.downed) return
  const basic =
    type === 'overwatch'
      ? overwatchAbility(defender)
      : unitAbilities(defender).find(
          (a) => a.id === 'basic-attack' && (a.kind === 'melee' || a.kind === 'ranged') && a.dice > 0,
        )
  if (!basic) return
  // "If the Attacker is outside the Defender's basic attack range, the attack cannot be made."
  const reason = targetingError(s, defender, basic, attacker)
  if (reason) {
    log(tx, `${charName(defender)} cannot Counter: ${reason}`)
    return
  }
  defender.attackedRound = s.round
  return throwOrAsk(
    tx,
    {
      faces: [],
      modified: [],
      modifier: basic.modifier ?? 0,
      formula: diceFormula(basic.dice, basic.modifier ?? 0),
      abilityName: `${basic.name} (Counter)`,
      energySpent: 0,
      hits: 0,
      damage: 0,
      crits: [],
      kind: basic.kind,
      unitId: defender.id,
      abilityId: basic.id,
      targetUnitId: attacker.id,
      targets: [declareTarget(tx, attacker, defender, basic.kind)],
      followUp: 'counter',
    },
    basic.dice,
  )
}

// ---------------------------------------------------------------------------
// Reactions: optional upgrade effects that wait for their player

const REACTION_NAMES: Record<ReactionKind, string> = {
  reroll: 'a reroll',
  guard: 'taking damage for an ally',
  raise: 'raising an ally',
  move: 'a move',
}

function reactionName(r: Reaction): string {
  return getUpgrade(r.upgradeId)?.name ?? REACTION_NAMES[r.kind]
}

/** Queue reactions. Returns whether play now waits for one. */
function askReactions(tx: Tx, reactions: Reaction[]): boolean {
  if (reactions.length) tx.s.reactions = [...(tx.s.reactions ?? []), ...reactions]
  dropStaleReactions(tx.s)
  return Boolean(tx.s.reactions?.length)
}

/** Forget reactions that are no longer possible (the unit was Downed, the damage is gone...). */
function dropStaleReactions(s: MatchState) {
  if (!s.reactions) return
  s.reactions = s.status === 'playing' ? s.reactions.filter((r) => reactionOpen(s, r)) : []
  if (!s.reactions.length) delete s.reactions
}

function reactionOpen(s: MatchState, r: Reaction): boolean {
  const u = findUnit(s, r.unitId)
  if (!u || u.downed || !upgradeReady(u, { id: r.upgradeId, effect: reactionLimits(r) })) return false
  switch (r.kind) {
    case 'reroll':
      return (s.lastRoll?.targets ?? []).some((t) => t.unitId === u.id && t.hits > 0)
    case 'guard':
      return (s.lastRoll?.targets ?? []).some((t) => t.unitId === r.targetId && t.damage > 0)
    case 'raise': {
      const t = findUnit(s, r.targetId)
      return Boolean(t?.downed && !t.removed && !s.units.some((o) => !o.downed && o.pos.x === t.pos.x && o.pos.y === t.pos.y))
    }
    case 'move':
      return grantedMoveCells(s, u, r.spaces).length > 0
  }
}

/** Exhaust / Usage of the upgrade behind a reaction. */
function reactionLimits(r: Reaction): UpgradeLimits {
  const e = getUpgrade(r.upgradeId)?.effects.find(
    (x) => x.type === 'forceReroll' || x.type === 'damagedMove' || x.type === 'raiseAlly',
  )
  return (e as UpgradeLimits | undefined) ?? {}
}

/** Quick Step: each attacked unit that was hit may force a reroll of 1 die. */
function forcedRerolls(s: MatchState, roll: DiceRollView): Reaction[] {
  if (roll.kind !== 'melee' && roll.kind !== 'ranged') return []
  return (roll.targets ?? []).flatMap((t) => {
    const u = t.terrain ? null : findUnit(s, t.unitId)
    return u ? upgradeRules(u, 'forceReroll').map((r): Reaction => ({ kind: 'reroll', unitId: u.id, upgradeId: r.id })) : []
  })
}

/** Guardian: allies near each damaged target may take 1 damage for it. */
function guardians(s: MatchState, roll: DiceRollView): Reaction[] {
  return (roll.targets ?? []).flatMap((t) => {
    const target = t.terrain || t.damage <= 0 ? null : findUnit(s, t.unitId)
    if (!target || target.downed) return []
    return s.units
      .filter((g) => g.seat === target.seat && g.id !== target.id && !g.downed)
      .flatMap((g) =>
        upgradeRules(g, 'guard')
          .filter((r) => rangeBetween(g.pos, target.pos) <= r.effect.range)
          .map((r): Reaction => ({ kind: 'guard', unitId: g.id, upgradeId: r.id, targetId: target.id })),
      )
  })
}

/**
 * A standing unit took damage. Focused Energy: "When you reach 2 HP or less, gain 1 Shield."
 * Quick Escape: "After taking damage, you may make a 2 Movement."
 */
function afterDamage(tx: Tx, u: UnitState) {
  if (u.downed || u.hp <= 0) return
  for (const r of upgradeRules(u, 'gainShield')) {
    // A unit holds at most 1 Shield, so one that has it keeps the use for later.
    if (r.effect.when !== 'low-hp' || u.hp > (r.effect.hp ?? 0) || u.statuses.shield || !upgradeReady(u, r)) continue
    spendUpgrade(u, r.id, r.effect)
    log(tx, `${charName(u)} uses ${r.name}.`)
    changeStatus(tx, u, 'shield', 1)
  }
  const recovered = tx.s.phase === 'recovery'
  askReactions(
    tx,
    upgradeRules(u, 'damagedMove').map((r) => ({ kind: 'move', unitId: u.id, upgradeId: r.id, spaces: r.effect.spaces, recovered })),
  )
}

/** Caution and Not On My Watch: what allies do when `u` is Downed. */
function afterDowned(tx: Tx, u: UnitState) {
  const s = tx.s
  const recovered = s.phase === 'recovery'
  for (const ally of s.units) {
    if (ally.seat !== u.seat || ally.id === u.id || ally.downed) continue
    for (const r of upgradeRules(ally, 'gainShield')) {
      if (r.effect.when !== 'ally-downed' || ally.statuses.shield || !upgradeReady(ally, r)) continue
      spendUpgrade(ally, r.id, r.effect)
      changeStatus(tx, ally, 'shield', 1)
    }
    askReactions(
      tx,
      upgradeRules(ally, 'raiseAlly').map((r) => ({
        kind: 'raise',
        unitId: ally.id,
        upgradeId: r.id,
        targetId: u.id,
        hp: r.effect.hp,
        recovered,
      })),
    )
  }
}

/** Charge and Reposition: movement offered as the unit's activation ends. */
function endMoves(s: MatchState, u: UnitState): Reaction[] {
  if (u.downed) return []
  return upgradeRules(u, 'endMove')
    .filter((r) => !r.effect.ifNotAttacked || u.attackedRound !== s.round)
    .map((r) => ({ kind: 'move', unitId: u.id, upgradeId: r.id, spaces: r.effect.spaces }))
}

/** Answer the oldest waiting reaction. `settle` then carries on with whatever it interrupted. */
function react(tx: Tx, action: Extract<MatchAction, { type: 'react' }>): HandlerResult {
  const s = tx.s
  const r = currentReaction(s)
  const u = findUnit(s, r?.unitId)
  if (!r || !u || r.unitId !== action.unitId || r.kind !== action.kind) return 'That decision is not waiting.'
  const name = reactionName(r)
  const rest = () => {
    s.reactions = s.reactions!.slice(1)
  }
  if (!action.use) {
    rest()
    log(tx, `${charName(u)} does not use ${name}.`)
    return
  }
  const roll = s.lastRoll
  switch (r.kind) {
    case 'reroll': {
      const i = action.index
      if (!roll || i === null || i === undefined || !Number.isInteger(i) || i < 0 || i >= roll.faces.length) {
        return 'Choose 1 die to reroll.'
      }
      const before = roll.faces[i]
      roll.faces[i] = rollD6(1, tx.ctx.rng)[0]
      scoreRoll(roll)
      log(tx, `${charName(u)} uses ${name}: ${before} → ${roll.faces[i]}. ${roll.damage} damage.`)
      tx.events.push({ type: 'diceRerolled', unitId: roll.unitId ?? u.id, indices: [i], roll: clonePlain(roll) })
      break
    }
    case 'guard': {
      const entry = roll?.targets?.find((t) => t.unitId === r.targetId)
      if (!roll || !entry) return 'There is no damage to take.'
      entry.damage -= 1
      roll.damage -= 1
      u.hp -= 1
      log(tx, `${charName(u)} uses ${name}: takes 1 damage (${u.hp}/${u.maxHp} HP) for ${charName(findUnit(s, r.targetId)!)}.`)
      tx.events.push({ type: 'unitDamaged', unitId: u.id, sourceUnitId: roll.unitId ?? null, damage: 1, hp: u.hp, cause: 'attack' })
      rest()
      if (u.hp === 0) downUnit(tx, u)
      else afterDamage(tx, u)
      return
    }
    case 'raise': {
      const t = findUnit(s, r.targetId)!
      t.downed = false
      t.hp = Math.min(t.maxHp, r.hp)
      // Downed by Bleed: it missed the Refresh Phase its team just had.
      if (r.recovered) Object.assign(t, refreshUnits([t])[0])
      log(tx, `${charName(u)} uses ${name}: ${charName(t)} is raised to ${t.hp} HP.`)
      tx.events.push({ type: 'unitHealed', unitId: t.id, sourceUnitId: u.id, amount: t.hp, hp: t.hp })
      break
    }
    case 'move': {
      const cell = reactionMoveCells(s).find((c) => c.x === action.square?.x && c.y === action.square?.y)
      if (!cell) return 'Square is out of reach.'
      placeUnit(s, u, cell.x, cell.y)
      // Moved during its own activation (by a Counter): later movement starts from here.
      if (s.activation?.unitId === u.id) spendActionEnergy(tx, u, 0)
      log(tx, `${charName(u)} uses ${name}: moved to ${cell.x},${cell.y}.`)
      tx.events.push({ type: 'unitMoved', unitId: u.id, x: cell.x, y: cell.y, freeUsed: cell.cost, energyUsed: 0 })
      break
    }
  }
  // Bleed damage comes before units unexhaust, so that use of an Exhaust upgrade is already refreshed.
  const limits = reactionLimits(r)
  const { recovered } = r as { recovered?: boolean }
  spendUpgrade(u, r.upgradeId, recovered ? { usage: limits.usage } : limits)
  rest()
}

/**
 * Carry on after an action until a player has something to decide: apply a roll its defenders
 * have reacted to, make queued attacks, and finish an activation that is ending.
 */
function settle(tx: Tx): HandlerResult {
  const s = tx.s
  while (s.status === 'playing') {
    dropStaleReactions(s)
    if (s.reactions?.length) return
    const roll = s.lastRoll
    let err: HandlerResult
    if (roll?.pending) {
      if (!roll.locked) return
      const candidates = chooseCandidates(s, roll)
      // The damage changed, so the attacker has to choose again.
      if (candidates.length > 1 && !candidates.includes(roll.chosenUnitId ?? '')) return
      err = resolveRoll(tx, roll.chosenUnitId ?? null)
    } else if (s.followUps?.length) err = runFollowUps(tx)
    else if (s.activation?.ending && !s.pendingDrops?.length) err = endActivation(tx, s.activation.unitId)
    else return
    if (err) return err
  }
}

/** Objective Action (08-unit-actions): spend Energy to claim a token in Range 1. */
function objectiveAction(tx: Tx, unitId: string, objectiveId: string): HandlerResult {
  const s = tx.s
  const u = findUnit(s, unitId)
  if (!u || !canActWith(s, u)) return 'That unit cannot act now.'
  const pendingErr = rejectIfBusy(tx)
  if (pendingErr) return pendingErr
  if (s.scenarioId !== BOMB_THREAT) return 'This scenario has no Objective Actions.'
  const obj = s.objectives.find((o) => o.id === objectiveId)
  if (!obj) return 'Unknown objective token.'
  if (obj.carrierUnitId) return 'That objective token is already claimed.'
  if (!claimableObjectives(s, u.id).some((o) => o.id === obj.id)) {
    log(tx, `${charName(u)} must be within Range 1 of the objective token.`)
    return 'Objective token is out of range.'
  }
  const cost = gameConstants.objectiveActionCost
  if (u.energy < cost) {
    log(tx, `Not enough energy for an Objective Action (need ${cost}).`)
    return 'Not enough energy.'
  }
  spendActionEnergy(tx, u, cost)
  obj.carrierUnitId = u.id
  obj.x = u.pos.x
  obj.y = u.pos.y
  log(tx, `${charName(u)} claims an objective token (−${cost} EN).`)
  tx.events.push({ type: 'objectiveClaimed', objectiveId: obj.id, unitId: u.id })
}

function dropObjective(tx: Tx, objectiveId: string, x: number, y: number): HandlerResult {
  const s = tx.s
  const drops = s.pendingDrops ?? []
  const drop = drops.find((d) => d.objectiveId === objectiveId)
  const obj = s.objectives.find((o) => o.id === objectiveId)
  if (!drop || !obj) return 'That objective token is not waiting to be placed.'
  const tx2 = clampCell(x)
  const ty2 = clampCell(y)
  if (!dropSquareOk(drop.from, tx2, ty2)) {
    log(tx, 'Place a dropped objective token within Range 1 of the Downed unit.')
    return 'Square is not within Range 1 of the Downed unit.'
  }
  obj.x = tx2
  obj.y = ty2
  s.pendingDrops = drops.filter((d) => d !== drop)
  log(tx, `${playerLabel(s, drop.seat)} placed the dropped objective token at ${tx2},${ty2}.`)
}

/** Defensive Action (08-unit-actions): spend Energy to gain 1 Shield; ends the turn. */
function defend(tx: Tx, unitId: string): HandlerResult {
  const s = tx.s
  const u = findUnit(s, unitId)
  if (!u || !canActWith(s, u)) return 'That unit cannot act now.'
  const pendingErr = rejectIfBusy(tx)
  if (pendingErr) return pendingErr
  const cost = gameConstants.defendEnergyCost
  if (u.energy < cost) {
    log(tx, `Not enough energy to Defend (need ${cost}).`)
    return 'Not enough energy.'
  }
  if (u.statuses.shield) {
    log(tx, `${charName(u)} already has a Shield (max 1).`)
    return 'Already shielded.'
  }
  spendActionEnergy(tx, u, cost)
  u.statuses.shield = 1
  log(tx, `${charName(u)} defends: +1 Shield (−${cost} EN).`)
  tx.events.push({ type: 'unitDefended', unitId: u.id })
  return endActivation(tx, u.id)
}

function endActivation(tx: Tx, selectedUnitId: string | null): HandlerResult {
  const s = tx.s
  if (s.status !== 'playing') return 'The match is not in play.'
  const pendingErr = rejectIfRollPending(tx)
  if (pendingErr) return pendingErr
  if (s.epicMoves) return 'Epic movement is waiting to be taken or skipped.'
  const selected = findUnit(s, selectedUnitId)
  const acting =
    findUnit(s, s.activation?.unitId) ?? (selected && canActWith(s, selected) ? selected : null)
  if (!acting) {
    log(tx, 'Choose one of your unactivated units, then end their activation.')
    return 'No unit to end the activation of.'
  }
  if (!s.activation?.endMoves) {
    const moves = endMoves(s, acting)
    if (moves.length) {
      // `settle` ends the activation once the movement is taken or skipped.
      beginActivation(tx, acting)
      s.activation!.ending = true
      s.activation!.endMoves = true
      s.pendingDrops = []
      if (askReactions(tx, moves)) return
    }
  }
  acting.activated = true
  acting.freeMoveRemaining = 0
  // One With Shadows and No One Escapes Me last for this activation only.
  delete acting.moveBonus
  delete acting.finalShot
  s.activation = null
  // Dropped tokens not placed by now stay where they fell.
  s.pendingDrops = []
  const name = charName(acting)
  const other = otherSeat(s.activeSeat)
  if (hasReadyUnit(s, other) || hasReadyUnit(s, s.activeSeat)) {
    const next = hasReadyUnit(s, other) ? other : s.activeSeat
    s.activeSeat = next
    log(tx, `${name} activated. ${playerLabel(s, next)}'s turn — one unit.`)
    tx.events.push({ type: 'activationEnded', unitId: acting.id, nextSeat: next, newRound: false })
    return
  }
  log(tx, `${name} activated. All units have activated.`)
  endRound(tx)
  tx.events.push({ type: 'activationEnded', unitId: acting.id, nextSeat: s.activeSeat, newRound: s.status === 'playing' })
}

// ---------------------------------------------------------------------------
// Recovery, scoring and the end of the game

function isImmune(u: UnitState, status: StatusId): boolean {
  return unitTraits(u).immune.includes(status)
}

/**
 * Recovery Phase (07-gameplay-overview, 16-status-effects): Bleed deals its damage at the
 * start, then units unexhaust, replenish Energy and lose 1 of each status token. At the end
 * of the Refresh Phase scenario objectives score (18-scenarios). The game ends after the
 * last round's recovery (06-winning).
 */
function endRound(tx: Tx) {
  const s = tx.s
  s.phase = 'recovery'
  const round = s.round
  log(tx, `Round ${round} — Recovery phase.`)

  const bleed = applyBleedDamage(s.units, (u) => isImmune(u, 'bleed'))
  s.units = bleed.units
  for (const r of bleed.results) {
    const u = findUnit(s, r.unitId)!
    log(tx, `${charName(u)} bleeds for ${r.damage} (${r.hp}/${u.maxHp} HP).`)
    tx.events.push({ type: 'unitDamaged', unitId: u.id, sourceUnitId: null, damage: r.damage, hp: r.hp, cause: 'bleed' })
    if (r.downed) downUnit(tx, u)
    else afterDamage(tx, u)
  }

  // Effects that last for the round are over.
  for (const u of s.units) {
    delete u.energyBonus
    delete u.moveBonus
    delete u.finalShot
  }
  // Eagle: "At the start of the Recovery Phase, ally units in Range 3 gain +1 max Energy for the round."
  const auraBonus = new Map<string, number>()
  for (const src of s.units) {
    const aura = src.downed ? undefined : passiveEffects(src).recoveryEnergyAura
    if (!aura) continue
    for (const ally of s.units) {
      if (ally.id === src.id || ally.seat !== src.seat || ally.downed) continue
      if (rangeBetween(src.pos, ally.pos) > aura.range) continue
      auraBonus.set(ally.id, (auraBonus.get(ally.id) ?? 0) + aura.amount)
    }
  }
  // Blaze: Heat is not removed during the Remove Status Tokens step.
  const kept = new Map<string, Partial<Record<StatusId, number>>>()
  for (const u of s.units) {
    const keep = passiveEffects(u).keepsStatuses
    if (!keep.length || u.downed) continue
    kept.set(u.id, Object.fromEntries(keep.filter((k) => u.statuses[k]).map((k) => [k, u.statuses[k]])))
  }
  s.units = refreshUnits(s.units)
  log(tx, 'Units unexhausted, Energy replenished, 1 of each status token removed.')
  for (const u of s.units) {
    const bonus = auraBonus.get(u.id)
    if (bonus && !u.statuses.stunned) {
      u.energyBonus = bonus
      u.energy += bonus
      log(tx, `${charName(u)} gains +${bonus} max Energy this round (${u.energy}).`)
    }
    const keep = kept.get(u.id)
    if (keep) Object.assign(u.statuses, keep)
    // Blaze: "At the end of the Recovery Phase, gain 1 Heat."
    const gain = u.downed ? undefined : passiveEffects(u).recoveryGain
    if (gain) changeStatus(tx, u, gain.status, gain.count)
  }
  const gained = scoreObjectives(tx)
  tx.events.push({
    type: 'recoveryResolved',
    round,
    bleed: bleed.results.map((r) => ({ unitId: r.unitId, damage: r.damage, downed: r.downed })),
    objectiveTokens: gained,
  })

  if (checkWipeout(tx)) return
  if (round >= gameConstants.maxRounds) {
    scoreEndOfGame(tx)
    finishByScore(tx, 'rounds')
    return
  }
  s.round = round + 1
  s.phase = 'action'
  s.activeSeat = roundStartSeat(s, s.round)
  log(tx, `Round ${s.round} begins — ${playerLabel(s, s.activeSeat)} activates first.`)
  tx.events.push({ type: 'roundStarted', round: s.round, startingSeat: s.activeSeat })
  startActionPhase(tx)
}

function refreshUnits(units: UnitState[]): UnitState[] {
  return refreshPhase(units, { constants: gameConstants, statusDefs: allStatuses, freeMovement: freeMovementFor })
}

/**
 * Control Point: each player gains an objective token for each objective building they
 * control — a standing unit of theirs inside and no standing enemy inside.
 */
function scoreObjectives(tx: Tx): Record<SeatId, number> {
  const s = tx.s
  const gained: Record<SeatId, number> = { A: 0, B: 0 }
  const scenario = currentScenario(s)
  if (!scenario || s.scenarioId !== 'control-point') return gained
  for (const obj of s.objectives ?? []) {
    const b = s.buildings.find((x) => x.id === obj.buildingId)
    if (!b) continue
    const seats = new Set(s.units.filter((u) => !u.downed && isInsideBuilding(b, u.pos.x, u.pos.y)).map((u) => u.seat))
    if (seats.size !== 1) continue
    const seat = [...seats][0]
    gained[seat] += 1
  }
  s.objectiveTokens ??= { A: 0, B: 0 }
  for (const seat of ['A', 'B'] as const) {
    if (!gained[seat]) continue
    s.objectiveTokens[seat] += gained[seat]
    const pts = gained[seat] * scenario.objectivePoints
    s.scores[seat] += pts
    log(tx, `${playerLabel(s, seat)} controls ${gained[seat]} building${gained[seat] === 1 ? '' : 's'}: +${gained[seat]} objective token${gained[seat] === 1 ? '' : 's'} (${pts} pts).`)
  }
  return gained
}

/** "If all units on a team are Downed, the other team wins" (06-winning). */
function checkWipeout(tx: Tx): boolean {
  const s = tx.s
  if (s.status !== 'playing') return s.status === 'finished'
  const wiped = (seat: SeatId) => {
    // Corrupted units do not keep a team in the game.
    const team = s.units.filter((u) => u.seat === seat && !unitTraits(u).corrupted)
    return team.length > 0 && team.every((u) => u.downed)
  }
  const a = wiped('A')
  const b = wiped('B')
  if (!a && !b) return false
  scoreEndOfGame(tx)
  if (a && b) finishByScore(tx, 'wipeout')
  else if (a) finish(tx, 'B', 'wipeout')
  else if (b) finish(tx, 'A', 'wipeout')
  return a || b
}

/** Scenario scoring that happens "after the game ends" (Bomb Threat). */
function scoreEndOfGame(tx: Tx) {
  const s = tx.s
  if (s.scenarioId !== BOMB_THREAT) return
  const scenario = currentScenario(s)!
  const tally = bombThreatTally(s)
  for (const seat of ['A', 'B'] as const) {
    if (!tally[seat]) continue
    s.objectiveTokens[seat] += tally[seat]
    const pts = tally[seat] * scenario.objectivePoints
    s.scores[seat] += pts
    log(tx, `${playerLabel(s, seat)} scores ${tally[seat]} objective token${tally[seat] === 1 ? '' : 's'} (${pts} pts).`)
  }
}

function finishByScore(tx: Tx, reason: MatchEndReason) {
  const { A, B } = tx.s.scores
  finish(tx, A === B ? 'draw' : A > B ? 'A' : 'B', reason)
}

function finish(tx: Tx, winner: MatchWinner, reason: MatchEndReason) {
  const s = tx.s
  s.pendingDrops = []
  s.status = 'finished'
  s.winner = winner
  s.endReason = reason
  s.activation = null
  // Conceding can interrupt anything, so nothing may be left waiting.
  s.epicMoves = null
  s.setupSeat = null
  delete s.reactions
  delete s.followUps
  if (s.lastRoll) {
    s.lastRoll.pending = false
    delete s.lastRoll.awaitingShield
  }
  const why = {
    wipeout: 'every unit on a team is Downed',
    rounds: `${gameConstants.maxRounds} rounds played`,
    concede: `${playerLabel(s, winner === 'A' ? 'B' : 'A')} conceded`,
    abandoned: `${playerLabel(s, winner === 'A' ? 'B' : 'A')} left the match`,
  }[reason]
  const result = winner === 'draw' ? 'Draw' : `${playerLabel(s, winner)} wins`
  log(tx, `Game over (${why}). ${result} — ${s.scores.A} to ${s.scores.B}.`)
  tx.events.push({ type: 'matchFinished', winner, reason, scores: { ...s.scores } })
}

// ---------------------------------------------------------------------------
// Epics

function drawEpic(tx: Tx, seat: SeatId): HandlerResult {
  const s = tx.s
  const zone = s.epics?.[seat]
  if (!zone) return 'No Epic zone.'
  if (!zone.deck.length) {
    log(tx, `${seatName(s, seat)} has no Epic Cards left to draw.`)
    return
  }
  const maxTries = zone.deck.length
  for (let i = 0; i < maxTries; i++) {
    const id = zone.deck.shift()
    if (!id) break
    const card = getEpic(id)
    if (card?.characterId) {
      const owner = s.units.find((u) => u.seat === seat && u.characterId === card.characterId)
      if (owner?.downed) {
        zone.deck.push(id)
        continue
      }
    }
    zone.hand.push(id)
    log(tx, `${seatName(s, seat)} drew an Epic Card (${zone.hand.length} in hand).`)
    tx.events.push({ type: 'epicDrawn', seat, cardId: id })
    return
  }
  log(tx, `${seatName(s, seat)} could not draw a usable Epic Card.`)
}

/**
 * Play an Epic Card (05-epic-cards): the unit it affects is unactivated, unexhausted and back
 * to max Energy, then the card's written effects apply. Everything is checked first, so a
 * refused card changes nothing.
 */
function playEpic(tx: Tx, cardId: string, targetUnitId: string | null, choices: EpicChoices): HandlerResult {
  const s = tx.s
  if (!canPlayEpicNow(s, tx.ctx.actor ?? null)) {
    log(tx, 'Epic Cards are played at the start of your turn, before activating a unit.')
    return 'Epic Cards cannot be played now.'
  }
  const seat = s.activeSeat
  const zone = s.epics[seat]
  const idx = zone.hand.indexOf(cardId)
  if (idx < 0) return 'That card is not in hand.'
  const card = getEpic(cardId)
  if (!card) return 'Unknown Epic Card.'
  const target = epicTarget(s, seat, card, targetUnitId)
  if (!target) {
    if (card.characterId) {
      log(tx, `${card.name} needs ${getCharacter(card.characterId)?.name ?? card.characterId} on the board.`)
      return 'Required character is not on the board.'
    }
    log(tx, 'Select an ally, then play that Epic Card on them.')
    return 'Epic needs an ally target.'
  }
  const choiceErr = epicChoiceError(s, card, target, choices)
  if (choiceErr) {
    log(tx, choiceErr)
    return choiceErr
  }
  target.activated = false
  target.exhausted = []
  // Stunned: cannot gain Energy.
  target.energy = target.statuses.stunned ? 0 : target.maxEnergy + (target.energyBonus ?? 0)
  zone.hand.splice(idx, 1)
  zone.discard.push(cardId)
  log(tx, `Played ${card.name} on ${charName(target)}. They are ready to activate.`)
  tx.events.push({ type: 'epicPlayed', seat, cardId, targetUnitId: target.id })
  applyEpicEffects(tx, card, target, choices)
  // After the effects, which can change Free Movement (One With Shadows).
  target.freeMoveRemaining = freeMovementFor(target)
  checkWipeout(tx)
}

function healUnit(tx: Tx, u: UnitState, hp: number, sourceUnitId: string) {
  const amount = Math.min(hp, u.maxHp - u.hp)
  if (amount <= 0) return
  u.hp += amount
  log(tx, `${charName(u)} heals ${amount} (${u.hp}/${u.maxHp} HP).`)
  tx.events.push({ type: 'unitHealed', unitId: u.id, sourceUnitId, amount, hp: u.hp })
}

/** Apply a card's effects in printed order. `choices` were checked by `epicChoiceError`. */
function applyEpicEffects(tx: Tx, card: EpicCard, self: UnitState, choices: EpicChoices) {
  const s = tx.s
  // "If there are no Corrupted units" is about the board as the card is played.
  const hadCorrupted = corruptedCount(s, self.seat).onBoard > 0
  for (const e of card.effects) {
    switch (e.type) {
      case 'heal':
        for (const u of epicAffected(s, self, e.who, e.range)) healUnit(tx, u, e.hp === 'max' ? u.maxHp : e.hp, self.id)
        break
      case 'healShared':
        for (const h of choices.heals ?? []) healUnit(tx, findUnit(s, h.unitId)!, h.hp, self.id)
        break
      case 'removeTokens':
        for (const r of choices.removeTokens ?? []) changeStatus(tx, findUnit(s, r.unitId)!, r.status, -1)
        break
      case 'boostEnergy':
        for (const u of epicAffected(s, self, 'allies')) {
          if (u.activated) continue
          if (u.statuses.stunned) {
            log(tx, `${charName(u)} is Stunned and cannot gain Energy.`)
            continue
          }
          u.energyBonus = (u.energyBonus ?? 0) + e.amount
          u.energy += e.amount
          log(tx, `${charName(u)} gains +${e.amount} max Energy this round (${u.energy}).`)
        }
        break
      case 'raise': {
        const u = findUnit(s, choices.unitId)
        if (!u) {
          log(tx, `${card.name}: no ally was Downed this round.`)
          break
        }
        u.downed = false
        u.hp = Math.min(u.maxHp, e.hp)
        log(tx, `${charName(u)} is raised to ${u.hp} HP.`)
        tx.events.push({ type: 'unitHealed', unitId: u.id, sourceUnitId: self.id, amount: u.hp, hp: u.hp })
        break
      }
      case 'move': {
        const unitIds = epicAffected(s, self, e.who).map((u) => u.id)
        if (unitIds.length) s.epicMoves = { cardId: card.id, spaces: e.spaces, unitIds }
        break
      }
      case 'spawnCorrupted':
        if (!hadCorrupted && choices.square) spawnCorrupted(tx, self.seat, choices.square)
        break
      case 'status': {
        const chosen = e.who === 'chosen-enemy' ? findUnit(s, choices.unitId) : null
        const units = e.who === 'chosen-enemy' ? (chosen ? [chosen] : []) : epicAffected(s, self, e.who, e.range)
        for (const u of units) changeStatus(tx, u, e.status, e.count)
        break
      }
      case 'freeMovement':
        self.moveBonus = (self.moveBonus ?? 0) + e.amount
        log(tx, `${charName(self)} gains +${e.amount} Movement for this activation.`)
        break
      case 'finalShot':
        self.finalShot = e.abilityId
        break
      case 'removeEnergy': {
        const u = findUnit(s, choices.unitId)
        if (!u) break
        log(tx, `${charName(u)} loses all Energy (${u.energy}).`)
        u.energy = 0
        break
      }
      case 'damageWithStatus':
        for (const u of epicAffected(s, self, 'enemies')) {
          if (!u.statuses[e.status]) continue
          // Not an attack, so Defense and Armor do not apply.
          const damage = Math.min(u.hp, e.damage)
          u.hp -= damage
          log(tx, `${charName(u)} takes ${damage} damage from ${card.name} (${u.hp}/${u.maxHp} HP).`)
          tx.events.push({ type: 'unitDamaged', unitId: u.id, sourceUnitId: self.id, damage, hp: u.hp, cause: 'epic' })
          if (u.hp === 0) downUnit(tx, u)
          else afterDamage(tx, u)
        }
        break
      case 'createTerrain':
        if (choices.square) createTerrain(tx, self, epicTerrainAbility(card, e), choices.square)
        break
      default: {
        const never: never = e
        throw new Error(`Unknown Epic effect ${(never as { type: string }).type}`)
      }
    }
  }
}

/** One unit takes its movement from an Epic Card. It costs nothing and does not activate it. */
function epicMove(tx: Tx, unitId: string, x: number, y: number): HandlerResult {
  const s = tx.s
  const moves = s.epicMoves
  const u = findUnit(s, unitId)
  if (!moves || !u || !moves.unitIds.includes(unitId)) return 'That unit has no Epic movement to take.'
  const cell = epicMoveCells(s, unitId).find((c) => c.x === x && c.y === y)
  if (!cell) return 'Square is out of reach.'
  placeUnit(s, u, x, y)
  log(tx, `${charName(u)} moved to ${x},${y} (${getEpic(moves.cardId)?.name ?? 'Epic'}).`)
  tx.events.push({ type: 'unitMoved', unitId: u.id, x, y, freeUsed: cell.cost, energyUsed: 0 })
  const unitIds = moves.unitIds.filter((id) => id !== unitId)
  s.epicMoves = unitIds.length ? { ...moves, unitIds } : null
}

// ---------------------------------------------------------------------------
// Manual trackers (for card effects the engine does not implement)

function adjustStat(tx: Tx, unitId: string, stat: 'hp' | 'energy', delta: number): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  if (stat === 'hp') {
    if (u.removed) return 'That unit is no longer on the board.'
    const wasDown = u.downed
    u.hp = Math.max(0, Math.min(u.maxHp, u.hp + delta))
    if (u.hp > 0 && wasDown) {
      // Raised by a card effect (e.g. "raise a Downed ally"). Its points stay scored.
      u.downed = false
      log(tx, `${charName(u)} is back up (${u.hp} HP).`)
    }
    if (u.hp === 0 && !wasDown) {
      downUnit(tx, u)
      checkWipeout(tx)
    }
  } else {
    // Stunned: cannot gain Energy.
    if (delta > 0 && u.statuses.stunned) {
      log(tx, `${charName(u)} is Stunned and cannot gain Energy.`)
      return 'Stunned units cannot gain Energy.'
    }
    u.energy = Math.max(0, Math.min(u.maxEnergy + (u.energyBonus ?? 0), u.energy + delta))
  }
}

function toggleStatus(tx: Tx, unitId: string, status: StatusId): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  if (u.statuses[status]) {
    delete u.statuses[status]
    return
  }
  if (isImmune(u, status)) {
    log(tx, `${charName(u)} is immune to ${status}.`)
    return `Unit is immune to ${status}.`
  }
  u.statuses[status] = 1
  // Stunned: remove all Energy.
  if (status === 'stunned') u.energy = 0
}

/** Most tokens of `status` a unit can hold: the status's max, or unbounded if it stacks. */
export function statusCap(status: StatusId): number {
  const def = allStatuses.find((d) => d.id === status)
  if (def?.max !== undefined) return def.max
  return def?.stacks ? MAX_STATUS_TOKENS : 1
}

/** Practical ceiling for stacking statuses, so a runaway client cannot inflate state. */
export const MAX_STATUS_TOKENS = 20

function adjustStatus(tx: Tx, unitId: string, status: StatusId, delta: number): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  if (!Number.isInteger(delta) || delta === 0) return 'Choose how many tokens to add or remove.'
  return changeStatus(tx, u, status, delta)
}

/** Add or remove tokens of `status`, respecting Immune and the status's cap. Returns an error or undefined. */
function changeStatus(tx: Tx, u: UnitState, status: StatusId, delta: number): string | undefined {
  const current = u.statuses[status] ?? 0
  if (delta > 0 && isImmune(u, status)) {
    log(tx, `${charName(u)} is immune to ${status}.`)
    return `Unit is immune to ${status}.`
  }
  const cap = statusCap(status)
  const next = Math.max(0, Math.min(cap, current + delta))
  if (next === current) {
    if (delta > 0) {
      log(tx, `${charName(u)} already has the most ${status} tokens (${cap}).`)
      return `At most ${cap} ${status} token${cap === 1 ? '' : 's'}.`
    }
    return `${charName(u)} has no ${status} tokens.`
  }
  if (next === 0) delete u.statuses[status]
  else u.statuses[status] = next
  // Stunned: remove all Energy.
  if (status === 'stunned' && next > 0) {
    u.energy = 0
    if (tx.s.activation?.unitId === u.id) tx.s.activation.energyBudget = 0
  }
  log(tx, `${charName(u)} ${next > current ? 'gains' : 'loses'} ${Math.abs(next - current)} ${status} (${next}).`)
  return undefined
}

/**
 * Objective tokens carried by a unit that was just Downed. Special Target: the other player
 * claims the token and scores it. Otherwise the token drops where the unit fell and its
 * player may place it within Range 1.
 */
function releaseObjectives(tx: Tx, u: UnitState) {
  const s = tx.s
  const carried = s.objectives.filter((o) => o.carrierUnitId === u.id)
  if (!carried.length) return
  const other = otherSeat(u.seat)
  const scenario = currentScenario(s)
  for (const o of carried) {
    if (s.scenarioId === SPECIAL_TARGET) {
      const pts = scenario?.objectivePoints ?? 0
      s.objectives = s.objectives.filter((x) => x.id !== o.id)
      s.objectiveTokens[other] += 1
      s.scores[other] += pts
      log(tx, `${playerLabel(s, other)} claims the objective token on ${charName(u)} (${pts} pts).`)
      tx.events.push({ type: 'objectiveScored', objectiveId: o.id, seat: other, points: pts })
      continue
    }
    o.carrierUnitId = null
    o.x = u.pos.x
    o.y = u.pos.y
    s.pendingDrops = [...(s.pendingDrops ?? []), { objectiveId: o.id, seat: u.seat, from: { x: u.pos.x, y: u.pos.y } }]
    log(tx, `${charName(u)} drops an objective token. ${playerLabel(s, u.seat)} may place it within Range 1.`)
    tx.events.push({ type: 'objectiveDropped', objectiveId: o.id, unitId: u.id })
  }
}

/**
 * A unit reached 0 HP (14-downed). The opponent scores its point value the first time only
 * (06-winning), and its controller draws an Epic Card (05-epic-cards).
 */
function downUnit(tx: Tx, u: UnitState) {
  if (unitTraits(u).corrupted) {
    // Corrupted: "When this unit reaches 0 HP, it is removed from the board, not Downed."
    u.hp = 0
    removeFromBoard(tx, u, `${charName(u)} is destroyed and removed from the board.`)
    return
  }
  u.hp = 0
  u.downed = true
  u.downedRound = tx.s.round
  const other = otherSeat(u.seat)
  if (u.eliminationScored) {
    log(tx, `${charName(u)} downed again (points already scored).`)
    tx.events.push({ type: 'unitDowned', unitId: u.id, scoringSeat: other, points: 0 })
  } else {
    u.eliminationScored = true
    const pts = unitEliminationPoints(u)
    tx.s.scores[other] += pts
    log(tx, `${charName(u)} downed. ${other} scores ${pts} pts.`)
    tx.events.push({ type: 'unitDowned', unitId: u.id, scoringSeat: other, points: pts })
  }
  releaseObjectives(tx, u)
  drawEpic(tx, u.seat)
  afterDowned(tx, u)
}

/**
 * Take a unit off the board. It counts as Downed (no activation, no targeting) but leaves no
 * token, scores no points and draws no Epic; objective tokens it carries are dropped.
 */
function removeFromBoard(tx: Tx, u: UnitState, message: string) {
  u.downed = true
  u.removed = true
  u.activated = true
  log(tx, message)
  releaseObjectives(tx, u)
  tx.events.push({ type: 'unitRemoved', unitId: u.id })
}

/** Place a Corrupted unit for `seat` on `at`. It activates from the next round. */
function spawnCorrupted(tx: Tx, seat: SeatId, at: Pos) {
  const s = tx.s
  const { onBoard, max } = corruptedCount(s, seat)
  if (onBoard >= max) {
    log(tx, 'No Corrupted units left to place.')
    return
  }
  const n = s.units.filter((o) => o.seat === seat && unitTraits(o).corrupted).length
  const unit = makeUnit(`${seat}-corrupted-${n}`, seat, CORRUPTED_ID, at.x, at.y)
  unit.pos = { ...at }
  unit.activated = true
  s.units.push(unit)
  log(tx, `A Corrupted unit rises at ${at.x},${at.y}.`)
  tx.events.push({ type: 'unitSpawned', unitId: unit.id })
}

/** Frozen Barrier: create an Ice Wall, destroying any Ice Walls already on the field. */
function createTerrain(tx: Tx, u: UnitState, ability: Ability, sq: { x: number; y: number }) {
  const s = tx.s
  const spec = ability.createTerrain!
  const before = s.terrain ?? []
  const old = before.filter((t) => t.kind === spec.kind)
  for (const t of old) dropFliersOff(s, t)
  const n = (s.terrainCreated ?? 0) + 1
  s.terrainCreated = n
  const piece: TerrainPiece = {
    id: `${spec.kind}-${n}`,
    x: sq.x,
    y: sq.y,
    height: TERRAIN_HEIGHT,
    owner: u.seat,
    kind: spec.kind,
    breakable: spec.breakable,
    maxBreakable: spec.breakable,
  }
  s.terrain = [...before.filter((t) => t.kind !== spec.kind), piece]
  const name = terrainName(piece)
  log(tx, `${charName(u)} creates an ${name} at ${sq.x},${sq.y}${old.length ? ` (the old ${name} shatters)` : ''}.`)
  tx.events.push({ type: 'terrainCreated', terrainId: piece.id, x: sq.x, y: sq.y })
}

/** Apply attack damage to a Breakable terrain piece; destroy it at 0. */
function damageTerrain(tx: Tx, terrainId: string, damage: number) {
  const s = tx.s
  const piece = (s.terrain ?? []).find((t) => t.id === terrainId)
  if (!piece || piece.breakable === undefined) return
  piece.breakable = Math.max(0, piece.breakable - damage)
  const name = terrainName(piece)
  tx.events.push({ type: 'terrainDamaged', terrainId, damage, remaining: piece.breakable })
  if (piece.breakable > 0) {
    log(tx, `The ${name} takes ${damage} damage (${piece.breakable}/${piece.maxBreakable} left).`)
    return
  }
  dropFliersOff(s, piece)
  s.terrain = (s.terrain ?? []).filter((t) => t.id !== terrainId)
  log(tx, `The ${name} is destroyed.`)
}

/** Units standing on top of a terrain piece that goes away drop to the ground. */
function dropFliersOff(s: MatchState, piece: TerrainPiece) {
  for (const o of s.units) {
    if (!o.removed && o.pos.x === piece.x && o.pos.y === piece.y) o.pos = { ...o.pos, elev: 0 }
  }
}
