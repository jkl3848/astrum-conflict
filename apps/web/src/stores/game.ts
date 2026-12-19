import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import {
  abilityNeedsTarget,
  abilityTargets,
  consumeError,
  createTerrainSquares,
  currentReaction,
  dieControls as dieControlsSel,
  epicMoveCells,
  reactionMoveCells,
  epicOptionsFor,
  getEpic,
  terrainTargets,
  applyAction,
  canActWith as canActWithSel,
  canEditSeat as canEditSeatSel,
  canPlayEpicNow as canPlayEpicNowSel,
  canSeeEpicHand as canSeeEpicHandSel,
  canStart as canStartSel,
  claimableObjectives,
  claimWinAt,
  dropSquareOk,
  objectivePlacement,
  terrainPlacementError,
  placementError,
  nextBuilding,
  suggestBuilding,
  BUILDING_SIZE,
  type EntranceDir,
  zoneAt,
  allZoneSquares,
  MAP_SIZE,
  SPECIAL_TARGET,
  TERRAIN_PER_PLAYER,
  createMatchState,
  findUnit,
  firstReadyUnit,
  generateRoomCode,
  pendingRoll as pendingRollSel,
  reachCellsFor,
  unitAbilities,
  viewMatchState,
  type Ability,
  type DieControlMode,
  type ApplyResult,
  type Faction,
  type MatchAction,
  type MatchEvent,
  type MatchState,
  type MatchPlayer,
  type MatchStatus,
  type PrivateSeatState,
  type PublicMatchState,
  type SeatId,
  type StatusId,
  type TeamList,
  type UnitState,
} from '@astrum/game'
import { firebaseConfigured } from '../firebase'
import {
  createOnlineGame,
  joinOnlineGame,
  onlineErrorMessage,
  sendAction,
  watchGame,
  type SeatTicket,
} from './onlineSession'

// Game rules live in @astrum/game (applyAction + selectors). This store only holds the
// current match state plus UI state (selection, which seat this device is), and turns
// component calls into MatchActions.
//
// Local hotseat: actions run through the reducer right here.
// Online: the server owns the state. `game` is rebuilt from Firestore snapshots of the public
// game doc + this player's private doc, and actions go to the `dispatch` callable. The local
// reducer still runs first, against a predicted state, for instant validation and UI reactions.

export type GameStatus = MatchStatus
export type Seat = MatchPlayer
export type LocalGame = MatchState
export type { DiceRollView, EpicZone, ReachCell, TargetOption } from '@astrum/game'
export type TargetState = 'valid' | 'invalid' | null

/** An Epic Card being played, with the choices made so far. */
export interface EpicDraft {
  cardId: string
  /** Ally a generic card refreshes. */
  targetUnitId: string | null
  /** Unit the card's text selects. */
  unitId: string | null
  square: { x: number; y: number } | null
  /** Token to remove, by unit id (Calm Yourself). */
  tokens: Record<string, StatusId>
  /** HP to heal, by unit id (Restore). */
  heals: Record<string, number>
}

export const useGameStore = defineStore('game', () => {
  const game = ref<LocalGame | null>(null)
  const selectedUnitId = ref<string | null>(null)
  /** Where this device is about to place its building (top-left corner), shown as a ghost. */
  const buildingSpot = ref<{ x: number; y: number } | null>(null)
  const buildingEntrance = ref<EntranceDir>('S')
  const mode = ref<'offline' | 'online'>('offline')
  const mySeat = ref<SeatId | null>('A')

  // --- online session ------------------------------------------------------------
  const onlineAvailable = firebaseConfigured
  /** The online room this device is in, or null for local play. */
  const online = ref<SeatTicket | null>(null)
  const onlineState = ref<'idle' | 'connecting' | 'live' | 'error'>('idle')
  /** Connection / join problems (full game, not found...). */
  const onlineError = ref<string | null>(null)
  /** Last move the server (or local pre-validation) rejected. */
  const actionError = ref<string | null>(null)
  let unsubscribe: (() => void) | null = null
  let sessionSeq = 0
  let lastPublic: { state: PublicMatchState; version: number } | null = null
  let lastPrivate: PrivateSeatState | null = null
  /** Local prediction used to validate actions queued before the server caught up. */
  let predicted: MatchState | null = null
  let inFlight = 0
  let awaitedVersion = 0
  let sendChain: Promise<unknown> = Promise.resolve()
  const serverVersion = ref(0)

  const selectedUnit = computed(() => (game.value ? findUnit(game.value, selectedUnitId.value) : null))
  const activatingUnitId = computed(() => game.value?.activation?.unitId ?? null)
  const myTurn = computed(() =>
    Boolean(game.value && (game.value.playMode === 'local' || mySeat.value === game.value.activeSeat)),
  )
  /** Epic movement this device may take now (Forward, Go Forth My Minions). */
  const epicMoves = computed(() => (myTurn.value ? (game.value?.epicMoves ?? null) : null))
  /** An optional upgrade effect play is waiting on (Guardian, Quick Step, Charge...). */
  const reaction = computed(() => (game.value ? currentReaction(game.value) : null))
  const reactingUnit = computed(() => (game.value ? findUnit(game.value, reaction.value?.unitId) : null))
  /** Whether this device answers the waiting reaction (its unit's player, or anyone in local hotseat). */
  const canReact = computed(() =>
    Boolean(reactingUnit.value && (game.value?.playMode === 'local' || mySeat.value === reactingUnit.value.seat)),
  )
  /** Upgrades the attacker can use on the pending roll (Damage Boost, Scope, Syun-Te). */
  const dieControls = computed(() => (game.value && myTurn.value ? dieControlsSel(game.value) : []))
  /** Fire Boost: pay for movement with Heat before Energy. */
  const moveWithTokens = ref(false)
  const reachCells = computed(() => {
    if (!game.value || epicDraft.value) return []
    if (reaction.value) return canReact.value ? reactionMoveCells(game.value) : []
    if (epicMoves.value) return epicMoveCells(game.value, selectedUnitId.value)
    return reachCellsFor(game.value, selectedUnitId.value)
  })
  const reachableKeys = computed(() => new Set(reachCells.value.map((c) => c.key)))
  /** Attack/heal ability waiting for the player to pick a target (selected unit's). */
  const targetingAbilityId = ref<string | null>(null)
  const targetingAbility = computed(() => {
    const u = selectedUnit.value
    if (!u || !targetingAbilityId.value) return null
    return unitAbilities(u).find((a) => a.id === targetingAbilityId.value) ?? null
  })
  /** Targeting the free shot from No One Escapes Me: only units already targeted count. */
  const targetingFinalShot = ref(false)
  const targetOptions = computed(() => {
    if (!game.value || !targetingAbilityId.value) return []
    const options = abilityTargets(game.value, selectedUnitId.value, targetingAbilityId.value)
    if (!targetingFinalShot.value) return options
    const targeted = game.value.activation?.targeted ?? []
    return options.filter((o) => targeted.includes(o.unitId))
  })
  /** Tokens to spend/discard for the ability being targeted (Blaze's Heat boost). */
  const targetingX = ref<number | null>(null)
  /** Reuse: the Downed unit chosen to remove, before choosing who to heal. */
  const consumePick = ref<string | null>(null)
  /** Step 1 of Reuse: Downed units it could remove (with the reason if not). */
  const consumeOptions = computed(() => {
    const ab = targetingAbility.value
    const u = selectedUnit.value
    if (!game.value || !u || !ab?.consume || ab.kind !== 'heal' || consumePick.value) return []
    return game.value.units
      .filter((t) => t.downed && !t.removed)
      .map((t) => ({ unitId: t.id, reason: consumeError(u, ab, t) }))
  })
  /** Breakable terrain (Ice Walls) the targeting attack could hit instead of a unit. */
  const terrainOptions = computed(() =>
    game.value && targetingAbilityId.value && !targetingFinalShot.value
      ? terrainTargets(game.value, selectedUnitId.value, targetingAbilityId.value)
      : [],
  )
  /** Squares the targeting ability could create terrain on (Frozen Barrier). */
  const terrainSquares = computed(() =>
    game.value && targetingAbility.value?.createTerrain
      ? new Set(createTerrainSquares(game.value, selectedUnitId.value, targetingAbility.value.id))
      : new Set<string>(),
  )
  // --- playing an Epic Card ---------------------------------------------------------
  const epicDraftState = ref<EpicDraft | null>(null)
  /** The Epic Card being played, while it still can be. */
  const epicDraft = computed(() => {
    const d = epicDraftState.value
    const g = game.value
    return d && g && canPlayEpicNowSel(g, mySeat.value) && g.epics[g.activeSeat].hand.includes(d.cardId) ? d : null
  })
  const epicOptions = computed(() =>
    game.value && epicDraft.value ? epicOptionsFor(game.value, epicDraft.value.cardId, epicDraft.value.targetUnitId) : null,
  )
  const epicSquares = computed(() => new Set(epicOptions.value?.square?.keys ?? []))
  const epicError = ref<string | null>(null)
  /** Last rejected target choice, shown next to the target list. */
  const targetError = ref<string | null>(null)
  const pendingRoll = computed(() => (game.value ? pendingRollSel(game.value) : null))

  // --- scenario objectives ---------------------------------------------------------
  /** 'buildings' or 'objectives' while in setup, null otherwise. */
  const setupStep = computed(() =>
    game.value?.status === 'setup' ? (game.value.setupStep ?? 'buildings') : null,
  )
  /** Rules 02-game-setup: Player B chooses the scenario (anyone in local hotseat). */
  const canChooseScenario = computed(
    () =>
      (setupStep.value === 'buildings' || setupStep.value === 'terrain') &&
      (game.value?.playMode === 'local' || mySeat.value === 'B'),
  )
  /** Whether this device places the next building. */
  const canPlaceBuilding = computed(() => {
    const g = game.value
    if (setupStep.value !== 'buildings' || !g?.setupSeat) return false
    return g.playMode === 'local' || mySeat.value === g.setupSeat
  })
  const buildingDraft = computed(() =>
    game.value && canPlaceBuilding.value && buildingSpot.value
      ? nextBuilding(game.value.buildings, buildingSpot.value.x, buildingSpot.value.y, buildingEntrance.value)
      : null,
  )
  /** Why the building cannot stand where it is aimed. */
  const buildingError = computed(() =>
    game.value && buildingDraft.value ? placementError(buildingDraft.value, game.value.buildings) : null,
  )
  /** Whether this device answers for `u`'s Shield (its player, or anyone in local hotseat). */
  function canChooseShield(u: UnitState) {
    return Boolean(game.value && (game.value.playMode === 'local' || mySeat.value === u.seat))
  }
  /** Whether this device places the next terrain block. */
  const canPlaceTerrain = computed(() => {
    const g = game.value
    if (setupStep.value !== 'terrain' || !g?.setupSeat) return false
    return g.playMode === 'local' || mySeat.value === g.setupSeat
  })
  /** Whether this device may deploy `seat`'s units now. */
  function canDeploySeat(seat: SeatId): boolean {
    return setupStep.value === 'deploy' && (game.value?.playMode === 'local' || mySeat.value === seat)
  }
  const terrainCount = (seat: SeatId) => (game.value?.terrain ?? []).filter((t) => t.owner === seat).length
  /**
   * Squares this device may click right now during a placement step (terrain, objective
   * tokens, a dropped token), highlighted on the board.
   */
  const placementCells = computed(() => {
    const g = game.value
    const keys = new Set<string>()
    if (!g) return keys
    const each = (fn: (x: number, y: number) => boolean) => {
      for (let y = 0; y < MAP_SIZE; y++) for (let x = 0; x < MAP_SIZE; x++) if (fn(x, y)) keys.add(`${x},${y}`)
    }
    const deployer = selectedUnit.value
    if (epicSquares.value.size) {
      for (const k of epicSquares.value) keys.add(k)
    } else if (terrainSquares.value.size) {
      for (const k of terrainSquares.value) keys.add(k)
    } else if (setupStep.value === 'deploy' && deployer && canDeploySeat(deployer.seat)) {
      for (const p of allZoneSquares()) {
        const zone = zoneAt(p.x, p.y)
        const claimed = g.units.some((o) => o.seat !== deployer.seat && zoneAt(o.pos.x, o.pos.y) === zone)
        if (!claimed) keys.add(`${p.x},${p.y}`)
      }
    } else if (canPlaceBuilding.value) {
      // Squares the building's center may go on.
      const half = Math.floor(BUILDING_SIZE / 2)
      each((x, y) => !placementError(nextBuilding(g.buildings, x - half, y - half, buildingEntrance.value), g.buildings))
    } else if (canPlaceTerrain.value) {
      each((x, y) => !terrainPlacementError(x, y, g.buildings, g.terrain ?? []))
    } else if (canPlaceObjective.value && g.scenarioId !== SPECIAL_TARGET && g.setupSeat) {
      each((x, y) => !('error' in objectivePlacement(g, g.setupSeat!, { x, y })))
    } else if (myPendingDrop.value) {
      const from = myPendingDrop.value.from
      each((x, y) => dropSquareOk(from, x, y))
    }
    return keys
  })
  /** Whether this device places the next setup objective token. */
  const canPlaceObjective = computed(() => {
    const g = game.value
    if (setupStep.value !== 'objectives' || !g?.setupSeat) return false
    return g.playMode === 'local' || mySeat.value === g.setupSeat
  })
  /** A dropped token this device may place now (the first, if several). */
  const myPendingDrop = computed(() => {
    const g = game.value
    if (g?.status !== 'playing') return null
    return (g.pendingDrops ?? []).find((d) => g.playMode === 'local' || d.seat === mySeat.value) ?? null
  })
  const claimable = computed(() => (game.value ? claimableObjectives(game.value, selectedUnitId.value) : []))

  /** Run an action through the rules engine and adopt the resulting state. */
  function dispatch(action: MatchAction): ApplyResult | null {
    if (!game.value) return null
    if (online.value) return dispatchOnline(action)
    const result = applyAction(toRaw(game.value), action, {
      rng: Math.random,
      now: Date.now,
      // Local hotseat: one device plays both seats, so no actor restrictions apply.
      actor: game.value.playMode === 'local' ? null : mySeat.value,
    })
    // Rejected actions may still carry feedback log entries, so adopt the state either way.
    game.value = result.state
    for (const e of result.events) reactToEvent(e, result.state)
    return result
  }

  /**
   * Validate locally (instant feedback, UI reactions), then send to the server. Sends are
   * serialized so a chain like resolve-roll-then-move arrives in order.
   */
  function dispatchOnline(action: MatchAction): ApplyResult | null {
    const ticket = online.value
    if (!ticket || !game.value) return null
    const base = predicted ?? toRaw(game.value)
    const result = applyAction(base, action, { rng: Math.random, now: Date.now, actor: mySeat.value })
    if (!result.ok) {
      showActionError(result.error)
      return result
    }
    actionError.value = null
    predicted = result.state
    inFlight += 1
    for (const e of result.events) reactToEvent(e, result.state)
    const session = sessionSeq
    sendChain = sendChain
      .then(() => sendAction(ticket.gameId, action))
      .then((res) => {
        if (session !== sessionSeq) return
        awaitedVersion = Math.max(awaitedVersion, res.version)
      })
      .catch((err) => {
        if (session !== sessionSeq) return
        showActionError(onlineErrorMessage(err))
        // The prediction is wrong now; fall back to the server state.
        awaitedVersion = 0
        predicted = null
      })
      .finally(() => {
        if (session !== sessionSeq) return
        inFlight -= 1
        settlePrediction()
      })
    return result
  }

  let errorTimer: ReturnType<typeof setTimeout> | null = null
  function showActionError(message: string) {
    actionError.value = message
    if (errorTimer) clearTimeout(errorTimer)
    errorTimer = setTimeout(() => {
      if (actionError.value === message) actionError.value = null
    }, 6000)
  }

  /** Drop the prediction once every sent action is reflected in a snapshot. */
  function settlePrediction() {
    if (inFlight === 0 && serverVersion.value >= awaitedVersion) predicted = null
  }

  function rebuildOnlineView() {
    if (!lastPublic) return
    const pub = lastPublic.state
    // The opening roll can swap the seats, so find this player by uid.
    const uid = online.value?.uid
    const uidSeat = (['A', 'B'] as const).find((s) => uid && pub.players[s].uid === uid) ?? online.value?.seat ?? null
    mySeat.value = uidSeat
    game.value = viewMatchState(pub, lastPrivate, uidSeat)
  }

  async function connect(ticket: SeatTicket) {
    leaveOnline()
    const session = ++sessionSeq
    game.value = null
    online.value = ticket
    mySeat.value = ticket.seat
    mode.value = 'online'
    onlineState.value = 'connecting'
    try {
      const unsub = await watchGame(ticket.gameId, {
        onPublic: (snap) => {
          if (session !== sessionSeq) return
          const prevStatus = lastPublic?.state.status
          const prevSeat = lastPublic?.state.activeSeat
          lastPublic = snap
          serverVersion.value = snap.version
          onlineState.value = 'live'
          rebuildOnlineView()
          if (prevStatus && prevStatus !== snap.state.status) {
            // Mirror the local reactions for transitions the other player triggered.
            if (snap.state.status === 'setup') reactToEvent({ type: 'matchStarted' }, game.value!)
            if (snap.state.status === 'playing') reactToEvent({ type: 'setupConfirmed' }, game.value!)
            if (snap.state.status === 'finished') {
              cancelTargeting()
              cancelEpic()
            }
          } else if (snap.state.status === 'playing' && prevSeat && prevSeat !== snap.state.activeSeat) {
            const nextSeat = snap.state.activeSeat
            reactToEvent({ type: 'activationEnded', unitId: '', nextSeat, newRound: false }, game.value!)
          }
          settlePrediction()
        },
        onPrivate: (priv) => {
          if (session !== sessionSeq) return
          lastPrivate = priv
          rebuildOnlineView()
        },
        onError: (err) => {
          if (session !== sessionSeq) return
          onlineState.value = 'error'
          onlineError.value = onlineErrorMessage(err)
        },
      })
      if (session !== sessionSeq) unsub()
      else unsubscribe = unsub
    } catch (err) {
      if (session !== sessionSeq) return
      onlineState.value = 'error'
      onlineError.value = onlineErrorMessage(err)
    }
  }

  /** Host a new online room. Returns its code, or null on failure (see onlineError). */
  async function createOnline(name = 'Host'): Promise<string | null> {
    onlineError.value = null
    onlineState.value = 'connecting'
    try {
      const ticket = await createOnlineGame(name)
      await connect(ticket)
      return ticket.code
    } catch (err) {
      onlineState.value = 'error'
      onlineError.value = onlineErrorMessage(err)
      return null
    }
  }

  /** Join (or rejoin after a refresh) the room with this code. */
  async function joinOnline(code: string, name = 'Guest'): Promise<boolean> {
    onlineError.value = null
    if (!onlineAvailable) {
      onlineState.value = 'error'
      onlineError.value = 'Online play is not configured on this site.'
      return false
    }
    onlineState.value = 'connecting'
    try {
      const ticket = await joinOnlineGame(code.trim().toUpperCase(), name)
      await connect(ticket)
      return onlineError.value === null
    } catch (err) {
      onlineState.value = 'error'
      onlineError.value = onlineErrorMessage(err)
      return false
    }
  }

  /** Stop listening and forget the online room (the server game is left as is). */
  function leaveOnline() {
    sessionSeq += 1
    unsubscribe?.()
    unsubscribe = null
    const wasOnline = Boolean(online.value)
    online.value = null
    lastPublic = null
    lastPrivate = null
    predicted = null
    inFlight = 0
    awaitedVersion = 0
    serverVersion.value = 0
    sendChain = Promise.resolve()
    actionError.value = null
    if (wasOnline) {
      game.value = null
      mode.value = 'offline'
      mySeat.value = 'A'
      onlineState.value = 'idle'
    }
  }

  function reactToEvent(e: MatchEvent, state: MatchState) {
    switch (e.type) {
      case 'matchStarted':
        selectedUnitId.value = null
        buildingSpot.value = null
        break
      case 'setupConfirmed':
        buildingSpot.value = null
        selectedUnitId.value = firstReadyUnit(state, 'A')?.id ?? null
        break
      case 'epicPlayed':
        selectedUnitId.value = e.targetUnitId
        break
      case 'activationEnded':
        cancelTargeting()
        cancelEpic()
        selectedUnitId.value = firstReadyUnit(state, e.nextSeat)?.id ?? null
        break
      case 'matchFinished':
        cancelTargeting()
        cancelEpic()
        break
    }
  }

  // --- selectors bound to this device's view -------------------------------

  function canActWith(u: UnitState | null) {
    return Boolean(game.value && canActWithSel(game.value, u))
  }

  function canSeeEpicHand(seat: SeatId) {
    return Boolean(game.value && canSeeEpicHandSel(game.value, seat, mySeat.value))
  }

  function canPlayEpicNow() {
    return Boolean(game.value && canPlayEpicNowSel(game.value, mySeat.value))
  }

  function canEditSeat(seat: SeatId) {
    return Boolean(game.value && canEditSeatSel(game.value, seat, mySeat.value))
  }

  function canStart() {
    return Boolean(game.value && canStartSel(game.value))
  }

  // --- leaving early ---------------------------------------------------------------

  /** When this device's player may claim the win from an opponent who has gone quiet, or null. */
  const winClaimAt = computed(() => (game.value && mySeat.value ? claimWinAt(game.value, mySeat.value) : null))

  function concede(seat: SeatId) {
    dispatch({ type: 'concede', seat })
  }

  function claimWin() {
    if (mySeat.value) dispatch({ type: 'claimWin', seat: mySeat.value })
  }

  // --- room lifecycle ----------------------------------------------------------

  function createLocal(name = 'Host') {
    leaveOnline()
    onlineError.value = null
    onlineState.value = 'idle'
    const code = generateRoomCode(Math.random)
    game.value = createMatchState({ code, hostName: name, now: Date.now() })
    mode.value = 'offline'
    mySeat.value = 'A'
    buildingSpot.value = null
    return code
  }

  // --- lobby ---------------------------------------------------------------------

  /** Local rooms only; switching between local and online is createLocal / createOnline. */
  function setPlayMode(playMode: 'local' | 'online') {
    if (!game.value || online.value) return
    mode.value = playMode === 'local' ? 'offline' : 'online'
    dispatch({ type: 'setPlayMode', playMode })
  }

  function setReady(seat: SeatId, ready: boolean) {
    dispatch({ type: 'setReady', seat, ready })
  }

  function rollOpening(seat: SeatId) {
    dispatch({ type: 'rollOpening', seat })
  }

  function setFaction(seat: SeatId, faction: Faction) {
    dispatch({ type: 'setFaction', seat, faction })
  }

  function assignTeam(seat: SeatId, list: TeamList) {
    dispatch({ type: 'assignTeam', seat, list })
  }

  function clearTeam(seat: SeatId) {
    dispatch({ type: 'clearTeam', seat })
  }

  function startMatch() {
    dispatch({ type: 'startMatch' })
  }

  function quickStart() {
    dispatch({ type: 'quickStart' })
  }

  // --- setup ---------------------------------------------------------------------

  /** Put the building being placed with its center on (x, y). */
  function aimBuilding(x: number, y: number) {
    if (!canPlaceBuilding.value) return
    const half = Math.floor(BUILDING_SIZE / 2)
    buildingSpot.value = { x: x - half, y: y - half }
  }

  function rotateBuilding() {
    const order = ['N', 'E', 'S', 'W'] as const
    buildingEntrance.value = order[(order.indexOf(buildingEntrance.value) + 1) % order.length]
  }

  /** Aim the building at a legal spot from the standard layout. */
  function suggestBuildingSpot() {
    const b = canPlaceBuilding.value && game.value ? suggestBuilding(game.value.buildings) : null
    if (!b) return
    buildingSpot.value = { x: b.x, y: b.y }
    buildingEntrance.value = b.entrance
  }

  function placeBuilding() {
    const b = buildingDraft.value
    if (!b) return
    const res = dispatch({ type: 'placeBuilding', x: b.x, y: b.y, entrance: b.entrance })
    if (res?.ok) buildingSpot.value = null
  }

  function setScenario(scenarioId: string) {
    dispatch({ type: 'setScenario', scenarioId })
  }

  function deploySelectedTo(x: number, y: number) {
    const u = selectedUnit.value
    if (!u || !canDeploySeat(u.seat)) return
    dispatch({ type: 'deployUnit', unitId: u.id, x, y })
  }

  function finishDeploy(seat: SeatId) {
    dispatch({ type: 'finishDeploy', seat })
  }

  function placeTerrainAt(x: number, y: number) {
    dispatch({ type: 'placeTerrain', x, y })
  }

  function finishTerrain() {
    dispatch({ type: 'finishTerrain' })
  }

  function placeObjectiveAt(x: number, y: number) {
    dispatch({ type: 'placeObjective', x, y })
  }

  function objectiveAction(objectiveId: string) {
    if (!selectedUnitId.value) return
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'objectiveAction', unitId: selectedUnitId.value, objectiveId })
  }

  function dropObjectiveAt(x: number, y: number) {
    const drop = myPendingDrop.value
    if (drop) dispatch({ type: 'dropObjective', objectiveId: drop.objectiveId, x, y })
  }

  // --- play ------------------------------------------------------------------------

  function selectUnit(id: string) {
    // Special Target setup: clicking one of your units puts the objective token on it.
    if (setupStep.value === 'objectives' && game.value?.scenarioId === SPECIAL_TARGET) {
      dispatch({ type: 'placeObjective', unitId: id })
      return
    }
    // While playing an Epic Card, clicking a unit picks it for the card.
    if (epicDraft.value) {
      const option = epicOptions.value?.unit?.options.find((o) => o.unitId === id)
      const u = game.value ? findUnit(game.value, id) : null
      if (option) {
        epicError.value = option.reason
        if (!option.reason) updateEpicDraft({ unitId: id })
      } else if (!getEpic(epicDraft.value.cardId)?.characterId && u && u.seat === game.value?.activeSeat && !u.downed) {
        updateEpicDraft({ targetUnitId: id })
      }
      return
    }
    // While choosing a target, clicking another unit (board or list) targets it.
    if (targetingAbilityId.value && id !== selectedUnitId.value) {
      chooseTarget(id)
      return
    }
    if (id !== selectedUnitId.value) cancelTargeting()
    selectedUnitId.value = id
  }

  function cancelTargeting() {
    targetingAbilityId.value = null
    targetError.value = null
    consumePick.value = null
    targetingX.value = null
    targetingFinalShot.value = false
  }

  /** Apply a roll still open for rerolls before the acting player does something else. */
  function resolvePendingRoll() {
    // While a Shield decision is open the roll cannot be applied yet.
    if (pendingRoll.value && !pendingRoll.value.awaitingShield) dispatch({ type: 'resolveRoll' })
  }

  function chooseShield(unitId: string, spend: boolean) {
    dispatch({ type: 'chooseShield', unitId, spend })
  }

  /** Answer the waiting reaction: `index` is the die for Quick Step, `square` where to move. */
  function react(use: boolean, choice: { index?: number; square?: { x: number; y: number } } = {}) {
    const r = reaction.value
    if (r) dispatch({ type: 'react', unitId: r.unitId, kind: r.kind, use, index: choice.index ?? null, square: choice.square ?? null })
  }

  function changeDie(mode: DieControlMode, index: number) {
    dispatch({ type: 'changeDie', mode, index })
  }

  function moveSelectedTo(x: number, y: number) {
    if (!selectedUnitId.value && !reaction.value) return
    // Clicks on units also reach the grid; only legal destinations do anything.
    if (!reachableKeys.value.has(`${x},${y}`)) return
    if (reaction.value) {
      react(true, { square: { x, y } })
      return
    }
    if (!selectedUnitId.value) return
    if (epicMoves.value) {
      const res = dispatch({ type: 'epicMove', unitId: selectedUnitId.value, x, y })
      if (res?.ok) selectedUnitId.value = afterEpicMoves(res.state)
      return
    }
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'moveUnit', unitId: selectedUnitId.value, x, y, useTokens: moveWithTokens.value })
  }

  /** Attack/heal abilities enter targeting mode; others are used right away. */
  /**
   * `x`: status tokens to spend on an X-cost ability (Nova Burst: Heat) or to discard for a
   * boost (Blaze's Basic Attack: Heat).
   */
  function useAbility(ability: Ability, x?: number) {
    if (!selectedUnitId.value) return
    if (abilityNeedsTarget(ability) || ability.createTerrain || ability.removeTerrain) {
      const same = targetingAbilityId.value === ability.id
      cancelTargeting()
      if (!same) {
        targetingAbilityId.value = ability.id
        targetingX.value = x ?? null
      }
      return
    }
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'useAbility', unitId: selectedUnitId.value, abilityId: ability.id, x: x ?? null })
  }

  function chooseTarget(targetUnitId: string) {
    const abilityId = targetingAbilityId.value
    if (!abilityId || !selectedUnitId.value) return
    // Reuse step 1: pick the Downed unit to remove.
    if (consumeOptions.value.length) {
      const pick = consumeOptions.value.find((o) => o.unitId === targetUnitId)
      if (!pick) return
      if (pick.reason) targetError.value = pick.reason
      else {
        consumePick.value = targetUnitId
        targetError.value = null
      }
      return
    }
    const option = targetOptions.value.find((o) => o.unitId === targetUnitId)
    if (option?.reason) {
      targetError.value = option.reason
      return
    }
    resolvePendingRoll()
    const res = dispatch({
      type: 'useAbility',
      unitId: selectedUnitId.value,
      abilityId,
      targetUnitId,
      consumeUnitId: consumePick.value,
      x: targetingX.value,
      finalShot: targetingFinalShot.value,
    })
    if (res?.ok) cancelTargeting()
    else targetError.value = res?.error ?? null
  }

  /** Attack a Breakable terrain piece with the targeting ability. */
  function chooseTerrainTarget(terrainId: string) {
    const abilityId = targetingAbilityId.value
    if (!abilityId || !selectedUnitId.value) return
    const option = terrainOptions.value.find((o) => o.unitId === terrainId)
    if (!option) return
    if (option.reason) {
      targetError.value = option.reason
      return
    }
    resolvePendingRoll()
    const res = dispatch({
      type: 'useAbility',
      unitId: selectedUnitId.value,
      abilityId,
      targetTerrainId: terrainId,
      x: targetingX.value,
    })
    if (res?.ok) cancelTargeting()
    else targetError.value = res?.error ?? null
  }

  /**
   * A board click while targeting: create terrain there (Frozen Barrier), or attack the
   * Breakable terrain on it. Returns whether the click was used.
   */
  function targetSquare(x: number, y: number): boolean {
    const ability = targetingAbility.value
    if (!ability || !selectedUnitId.value || !game.value) return false
    if (ability.createTerrain) {
      resolvePendingRoll()
      const res = dispatch({ type: 'useAbility', unitId: selectedUnitId.value, abilityId: ability.id, targetSquare: { x, y } })
      if (res?.ok) cancelTargeting()
      else targetError.value = res?.error ?? null
      return true
    }
    const piece = (game.value.terrain ?? []).find(
      (t) => t.x === x && t.y === y && (ability.removeTerrain || t.breakable !== undefined),
    )
    if (piece) {
      chooseTerrainTarget(piece.id)
      return true
    }
    return false
  }

  function targetStateFor(unitId: string): TargetState {
    if (epicDraft.value) {
      const pick = epicOptions.value?.unit?.options.find((o) => o.unitId === unitId)
      return pick ? (pick.reason ? 'invalid' : 'valid') : null
    }
    if (!targetingAbilityId.value) return null
    const list = consumeOptions.value.length ? consumeOptions.value : targetOptions.value
    const option = list.find((o) => o.unitId === unitId)
    if (!option) return null
    return option.reason ? 'invalid' : 'valid'
  }

  function rerollDice(indices: number[]) {
    dispatch({ type: 'rerollDice', indices })
  }

  /**
   * `chosenUnitId`: who gains a `choose` status (Timber!) when several targets were hit.
   * `removeStatus`: a token Divinity removes from the unit she heals.
   */
  function applyRoll(chosenUnitId?: string | null, removeStatus?: StatusId | null) {
    dispatch({ type: 'resolveRoll', chosenUnitId: chosenUnitId ?? null, removeStatus: removeStatus ?? null })
  }

  function defend() {
    if (!selectedUnitId.value) return
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'defend', unitId: selectedUnitId.value })
  }

  function rollAttack(abilityDice: number, modifier = 0) {
    if (!selectedUnitId.value) return
    resolvePendingRoll()
    dispatch({ type: 'rollAttack', unitId: selectedUnitId.value, dice: abilityDice, modifier })
  }

  function endActivation() {
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'endActivation', unitId: selectedUnitId.value })
  }

  /** Aim the free shot from No One Escapes Me. */
  function startFinalShot() {
    const ability = selectedUnit.value?.finalShot
    cancelTargeting()
    if (!ability) return
    targetingAbilityId.value = ability
    targetingFinalShot.value = true
  }

  /** Start playing an Epic Card. Cards with nothing to choose are played right away. */
  function playEpic(cardId: string) {
    const g = game.value
    const card = getEpic(cardId)
    if (!g || !card) return
    cancelTargeting()
    const selected = selectedUnit.value
    const targetUnitId = selected && selected.seat === g.activeSeat && !selected.downed ? selected.id : null
    epicDraftState.value = { cardId, targetUnitId, unitId: null, square: null, tokens: {}, heals: {} }
    epicError.value = null
    const o = epicOptionsFor(g, cardId, targetUnitId)
    if (card.characterId && !o?.unit && !o?.square && !o?.tokens && !o?.heals) confirmEpic()
  }

  function updateEpicDraft(patch: Partial<EpicDraft>) {
    if (!epicDraftState.value) return
    epicDraftState.value = { ...epicDraftState.value, ...patch }
    epicError.value = null
  }

  function cancelEpic() {
    epicDraftState.value = null
    epicError.value = null
  }

  /** A board click while playing a card that places something. Returns whether it was used. */
  function chooseEpicSquare(x: number, y: number): boolean {
    if (!epicDraft.value) return false
    if (epicSquares.value.has(`${x},${y}`)) updateEpicDraft({ square: { x, y } })
    return true
  }

  function confirmEpic() {
    const d = epicDraftState.value
    if (!d) return
    const res = dispatch({
      type: 'playEpic',
      cardId: d.cardId,
      targetUnitId: d.targetUnitId,
      choices: {
        unitId: d.unitId,
        square: d.square ? { ...d.square } : null,
        removeTokens: Object.entries(d.tokens).map(([unitId, status]) => ({ unitId, status })),
        heals: Object.entries(d.heals)
          .filter(([, hp]) => hp > 0)
          .map(([unitId, hp]) => ({ unitId, hp })),
      },
    })
    if (!res?.ok) {
      epicError.value = res?.error ?? null
      return
    }
    cancelEpic()
    if (res.state.epicMoves) selectedUnitId.value = res.state.epicMoves.unitIds[0]
  }

  /** Next unit with Epic movement to take, or else the first that can activate. */
  function afterEpicMoves(state: MatchState): string | null {
    return state.epicMoves?.unitIds[0] ?? firstReadyUnit(state, state.activeSeat)?.id ?? null
  }

  function finishEpicMoves() {
    const res = dispatch({ type: 'finishEpicMoves' })
    if (res?.ok) selectedUnitId.value = afterEpicMoves(res.state)
  }

  function drawEpicForSeat(seat: SeatId) {
    dispatch({ type: 'drawEpic', seat })
  }

  function adjustStat(unitId: string, stat: 'hp' | 'energy', delta: number) {
    dispatch({ type: 'adjustStat', unitId, stat, delta })
  }

  function toggleStatus(unitId: string, status: StatusId) {
    dispatch({ type: 'toggleStatus', unitId, status })
  }

  function adjustStatus(unitId: string, status: StatusId, delta: number) {
    dispatch({ type: 'adjustStatus', unitId, status, delta })
  }

  return {
    game,
    selectedUnitId,
    selectedUnit,
    canPlaceBuilding,
    buildingDraft,
    buildingError,
    buildingEntrance,
    canChooseShield,
    chooseShield,
    reaction,
    reactingUnit,
    canReact,
    react,
    dieControls,
    changeDie,
    moveWithTokens,
    rollOpening,
    aimBuilding,
    rotateBuilding,
    suggestBuildingSpot,
    placeBuilding,
    activatingUnitId,
    reachableKeys,
    reachCells,
    targetingAbilityId,
    targetingAbility,
    targetOptions,
    targetError,
    pendingRoll,
    cancelTargeting,
    chooseTarget,
    chooseTerrainTarget,
    consumeOptions,
    consumePick,
    targetSquare,
    terrainOptions,
    targetStateFor,
    rerollDice,
    applyRoll,
    defend,
    canActWith,
    canSeeEpicHand,
    canPlayEpicNow,
    mode,
    mySeat,
    dispatch,
    createLocal,
    createOnline,
    joinOnline,
    leaveOnline,
    winClaimAt,
    concede,
    claimWin,
    online,
    onlineAvailable,
    onlineState,
    onlineError,
    actionError,
    setPlayMode,
    canEditSeat,
    setReady,
    setFaction,
    assignTeam,
    clearTeam,
    canStart,
    startMatch,
    setupStep,
    canChooseScenario,
    canPlaceObjective,
    canPlaceTerrain,
    terrainCount,
    terrainPerPlayer: TERRAIN_PER_PLAYER,
    placementCells,
    placeTerrainAt,
    finishTerrain,
    canDeploySeat,
    deploySelectedTo,
    finishDeploy,
    myPendingDrop,
    claimable,
    setScenario,
    placeObjectiveAt,
    objectiveAction,
    dropObjectiveAt,
    quickStart,
    selectUnit,
    moveSelectedTo,
    adjustStat,
    toggleStatus,
    adjustStatus,
    useAbility,
    playEpic,
    epicDraft,
    epicOptions,
    epicError,
    updateEpicDraft,
    cancelEpic,
    confirmEpic,
    chooseEpicSquare,
    epicMoves,
    finishEpicMoves,
    startFinalShot,
    targetingFinalShot,
    drawEpicForSeat,
    rollAttack,
    endActivation,
  }
})
