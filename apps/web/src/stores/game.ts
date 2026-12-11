import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import {
  abilityNeedsTarget,
  abilityTargets,
  applyAction,
  canActWith as canActWithSel,
  canEditSeat as canEditSeatSel,
  canPlayEpicNow as canPlayEpicNowSel,
  canSeeEpicHand as canSeeEpicHandSel,
  canStart as canStartSel,
  createMatchState,
  findUnit,
  firstReadyUnit,
  generateRoomCode,
  pendingRoll as pendingRollSel,
  reachCellsFor,
  unitAbilities,
  type Ability,
  type ApplyResult,
  type Faction,
  type MatchAction,
  type MatchEvent,
  type MatchState,
  type MatchPlayer,
  type MatchStatus,
  type SeatId,
  type StatusId,
  type TeamList,
  type UnitState,
} from '@astrum/game'
import { ensureSignedIn, firebaseConfigured, getFirebaseFunctions } from '../firebase'
import { httpsCallable } from 'firebase/functions'

// Game rules live in @astrum/game (applyAction + selectors). This store only holds the
// current match state plus UI state (selection, which seat this device is), and turns
// component calls into MatchActions.

export type GameStatus = MatchStatus
export type Seat = MatchPlayer
export type LocalGame = MatchState
export type { DiceRollView, EpicZone, ReachCell, TargetOption } from '@astrum/game'
export type TargetState = 'valid' | 'invalid' | null

export const useGameStore = defineStore('game', () => {
  const game = ref<LocalGame | null>(null)
  const selectedUnitId = ref<string | null>(null)
  const selectedBuildingId = ref<string | null>(null)
  const mode = ref<'offline' | 'online'>('offline')
  const mySeat = ref<SeatId | null>('A')

  const selectedUnit = computed(() => (game.value ? findUnit(game.value, selectedUnitId.value) : null))
  const activatingUnitId = computed(() => game.value?.activation?.unitId ?? null)
  const reachCells = computed(() => (game.value ? reachCellsFor(game.value, selectedUnitId.value) : []))
  const reachableKeys = computed(() => new Set(reachCells.value.map((c) => c.key)))
  /** Attack/heal ability waiting for the player to pick a target (selected unit's). */
  const targetingAbilityId = ref<string | null>(null)
  const targetingAbility = computed(() => {
    const u = selectedUnit.value
    if (!u || !targetingAbilityId.value) return null
    return unitAbilities(u).find((a) => a.id === targetingAbilityId.value) ?? null
  })
  const targetOptions = computed(() =>
    game.value && targetingAbilityId.value
      ? abilityTargets(game.value, selectedUnitId.value, targetingAbilityId.value)
      : [],
  )
  /** Last rejected target choice, shown next to the target list. */
  const targetError = ref<string | null>(null)
  const pendingRoll = computed(() => (game.value ? pendingRollSel(game.value) : null))

  /** Run an action through the rules engine and adopt the resulting state. */
  function dispatch(action: MatchAction): ApplyResult | null {
    if (!game.value) return null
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

  function reactToEvent(e: MatchEvent, state: MatchState) {
    switch (e.type) {
      case 'matchStarted':
        selectedUnitId.value = null
        selectedBuildingId.value = null
        break
      case 'setupConfirmed':
        selectedBuildingId.value = null
        selectedUnitId.value = firstReadyUnit(state, 'A')?.id ?? null
        break
      case 'epicPlayed':
        selectedUnitId.value = e.targetUnitId
        break
      case 'activationEnded':
        cancelTargeting()
        selectedUnitId.value = firstReadyUnit(state, e.nextSeat)?.id ?? null
        break
      case 'matchFinished':
        cancelTargeting()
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

  // --- room lifecycle ----------------------------------------------------------

  function createLocal(name = 'Host') {
    const code = generateRoomCode(Math.random)
    game.value = createMatchState({ code, hostName: name, now: Date.now() })
    mode.value = 'offline'
    mySeat.value = 'A'
    selectedBuildingId.value = null
    return code
  }

  function joinLocal(code: string, name: string) {
    if (!game.value || game.value.code !== code.toUpperCase()) {
      // create a stub joinable lobby for demo
      createLocal('Host')
      game.value!.code = code.toUpperCase()
    }
    dispatch({ type: 'joinSeat', seat: 'B', uid: 'local-b', name })
    mySeat.value = 'B'
  }

  async function createOnline() {
    if (!firebaseConfigured) {
      return createLocal()
    }
    await ensureSignedIn()
    const fn = httpsCallable(getFirebaseFunctions(), 'createGame')
    const res = await fn({})
    const data = res.data as { gameId: string; code: string }
    // Note: createLocal() resets mode to 'offline'; preserved from the previous store.
    mode.value = 'online'
    createLocal()
    game.value = createMatchState({ code: data.code, id: data.gameId, playMode: 'online', now: Date.now() })
    return data.code
  }

  // --- lobby ---------------------------------------------------------------------

  function setPlayMode(playMode: 'local' | 'online') {
    if (!game.value) return
    mode.value = playMode === 'local' ? 'offline' : 'online'
    dispatch({ type: 'setPlayMode', playMode })
  }

  function setReady(seat: SeatId, ready: boolean) {
    dispatch({ type: 'setReady', seat, ready })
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

  function selectBuilding(id: string) {
    selectedUnitId.value = null
    selectedBuildingId.value = selectedBuildingId.value === id ? null : id
  }

  function clearBuildingSelection() {
    selectedBuildingId.value = null
  }

  function moveBuildingTo(x: number, y: number) {
    if (!selectedBuildingId.value) return
    dispatch({ type: 'moveBuilding', buildingId: selectedBuildingId.value, x, y })
  }

  function rotateBuildingEntrance() {
    if (!selectedBuildingId.value) return
    dispatch({ type: 'rotateBuildingEntrance', buildingId: selectedBuildingId.value })
  }

  function confirmSetup() {
    dispatch({ type: 'confirmSetup' })
  }

  // --- play ------------------------------------------------------------------------

  function selectUnit(id: string) {
    // While choosing a target, clicking another unit (board or list) targets it.
    if (targetingAbilityId.value && id !== selectedUnitId.value) {
      chooseTarget(id)
      return
    }
    if (id !== selectedUnitId.value) cancelTargeting()
    selectedUnitId.value = id
    selectedBuildingId.value = null
  }

  function cancelTargeting() {
    targetingAbilityId.value = null
    targetError.value = null
  }

  /** Apply a roll still open for rerolls before the acting player does something else. */
  function resolvePendingRoll() {
    if (pendingRoll.value) dispatch({ type: 'resolveRoll' })
  }

  function moveSelectedTo(x: number, y: number) {
    if (!selectedUnitId.value) return
    // Clicks on units also reach the grid; only legal destinations do anything.
    if (!reachableKeys.value.has(`${x},${y}`)) return
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'moveUnit', unitId: selectedUnitId.value, x, y })
  }

  /** Attack/heal abilities enter targeting mode; others are used right away. */
  function useAbility(ability: Ability) {
    if (!selectedUnitId.value) return
    if (abilityNeedsTarget(ability)) {
      const same = targetingAbilityId.value === ability.id
      cancelTargeting()
      if (!same) targetingAbilityId.value = ability.id
      return
    }
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'useAbility', unitId: selectedUnitId.value, abilityId: ability.id })
  }

  function chooseTarget(targetUnitId: string) {
    const abilityId = targetingAbilityId.value
    if (!abilityId || !selectedUnitId.value) return
    const option = targetOptions.value.find((o) => o.unitId === targetUnitId)
    if (option?.reason) {
      targetError.value = option.reason
      return
    }
    resolvePendingRoll()
    const res = dispatch({ type: 'useAbility', unitId: selectedUnitId.value, abilityId, targetUnitId })
    if (res?.ok) cancelTargeting()
    else targetError.value = res?.error ?? null
  }

  function targetStateFor(unitId: string): TargetState {
    if (!targetingAbilityId.value) return null
    const option = targetOptions.value.find((o) => o.unitId === unitId)
    if (!option) return null
    return option.reason ? 'invalid' : 'valid'
  }

  function rerollDice(indices: number[]) {
    dispatch({ type: 'rerollDice', indices })
  }

  function applyRoll() {
    dispatch({ type: 'resolveRoll' })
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

  async function rollAttackOnline(abilityDice: number, modifier = 0) {
    rollAttack(abilityDice, modifier)
  }

  function endActivation() {
    cancelTargeting()
    resolvePendingRoll()
    dispatch({ type: 'endActivation', unitId: selectedUnitId.value })
  }

  function playEpic(cardId: string) {
    resolvePendingRoll()
    dispatch({ type: 'playEpic', cardId, targetUnitId: selectedUnitId.value })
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

  return {
    game,
    selectedUnitId,
    selectedUnit,
    selectedBuildingId,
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
    joinLocal,
    createOnline,
    setPlayMode,
    canEditSeat,
    setReady,
    setFaction,
    assignTeam,
    clearTeam,
    canStart,
    startMatch,
    confirmSetup,
    selectBuilding,
    clearBuildingSelection,
    moveBuildingTo,
    rotateBuildingEntrance,
    quickStart,
    selectUnit,
    moveSelectedTo,
    adjustStat,
    toggleStatus,
    useAbility,
    playEpic,
    drawEpicForSeat,
    rollAttack,
    rollAttackOnline,
    endActivation,
  }
})
