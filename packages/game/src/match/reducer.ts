import { gameConstants, getCharacter, getEpic, getUpgrade } from '../content/bundle.js'
import { resolveAttackDice, resolveHealDice, rollD6 } from '../engine/combat.js'
import { deriveUnitStats } from '../engine/stats.js'
import type { Ability, Faction, TeamList, Upgrade, UnitState } from '../types.js'
import type { MatchAction, MatchActionType, MatchEvent } from './actions.js'
import { cellKey, clampCell, defaultBuildings, diceFormula, otherSeat, placementError, type SeatId } from './board.js'
import {
  canActWith,
  canPlayEpicNow,
  canStart,
  findUnit,
  hasReadyUnit,
  reachableFor,
} from './selectors.js'
import { epicDeckForList, placeList, sampleLists, unitEliminationPoints } from './setup.js'
import { clonePlain, type MatchState } from './state.js'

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
  if (denied) return { ok: false, error: denied, state: tx.s, events: [] }
  const error = handle(tx, action)
  if (typeof error === 'string') return { ok: false, error, state: tx.s, events: tx.events }
  return { ok: true, state: tx.s, events: tx.events }
}

const LOBBY_ACTIONS: readonly MatchActionType[] = [
  'setPlayMode',
  'joinSeat',
  'setReady',
  'setFaction',
  'assignTeam',
  'clearTeam',
  'startMatch',
  'quickStart',
]
const SETUP_ACTIONS: readonly MatchActionType[] = ['moveBuilding', 'rotateBuildingEntrance', 'confirmSetup']
/** Actions only the active seat may take. */
const TURN_ACTIONS: readonly MatchActionType[] = [
  'moveUnit',
  'useAbility',
  'rollAttack',
  'endActivation',
  'playEpic',
]
/** Manual trackers: allowed for either seat while playing. */
const TRACKER_ACTIONS: readonly MatchActionType[] = ['drawEpic', 'adjustStat', 'toggleStatus']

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
  if (actor === null) return null
  if (TURN_ACTIONS.includes(t) && actor !== state.activeSeat) return `It is Player ${state.activeSeat}'s turn.`
  if (t === 'drawEpic' && actor !== action.seat) return 'You can only draw for your own seat.'
  if (state.playMode === 'online') {
    switch (action.type) {
      case 'joinSeat':
      case 'setReady':
      case 'setFaction':
      case 'assignTeam':
      case 'clearTeam':
        if (action.seat !== actor) return 'You can only change your own seat.'
        break
      case 'setPlayMode':
      case 'startMatch':
      case 'quickStart':
        if (actor !== 'A') return 'Only the host can do that.'
        break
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
    case 'setReady':
      tx.s.players[action.seat].ready = action.ready
      return
    case 'setFaction':
      return setFaction(tx, action.seat, action.faction)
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
    case 'moveBuilding':
      return moveBuilding(tx, action.buildingId, action.x, action.y)
    case 'rotateBuildingEntrance':
      return rotateBuildingEntrance(tx, action.buildingId)
    case 'confirmSetup':
      return confirmSetup(tx)
    case 'moveUnit':
      return moveUnit(tx, action.unitId, action.x, action.y)
    case 'useAbility':
      return useAbility(tx, action.unitId, action.abilityId)
    case 'rollAttack':
      return rollAttack(tx, action.unitId, action.dice, action.modifier ?? 0)
    case 'endActivation':
      return endActivation(tx, action.unitId ?? null)
    case 'playEpic':
      return playEpic(tx, action.cardId, action.targetUnitId ?? null)
    case 'drawEpic':
      return drawEpic(tx, action.seat)
    case 'adjustStat':
      return adjustStat(tx, action.unitId, action.stat, action.delta)
    case 'toggleStatus': {
      const u = findUnit(tx.s, action.unitId)
      if (!u) return 'Unknown unit.'
      if (u.statuses[action.status]) delete u.statuses[action.status]
      else u.statuses[action.status] = 1
      return
    }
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
  if (!s.players[seat].faction) setFaction(tx, seat, list.faction)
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
  s.buildings = defaultBuildings()
  s.status = 'setup'
  s.players.A.ready = true
  s.players.B.ready = true
  ensureLocalSeatB(s)
  log(tx, `${a.name} vs ${b.name} — place buildings, then begin.`)
  tx.events.push({ type: 'matchStarted' })
}

function quickStart(tx: Tx): HandlerResult {
  const lists = sampleLists()
  // Like the original flow, list mismatches are reported in the log and do not abort.
  assignTeam(tx, 'A', lists.A)
  assignTeam(tx, 'B', lists.B)
  const err = startMatch(tx)
  log(tx, 'Practice lists deployed.')
  return err
}

// ---------------------------------------------------------------------------
// Setup

function moveBuilding(tx: Tx, buildingId: string, x: number, y: number): HandlerResult {
  const s = tx.s
  if (s.status !== 'setup') return 'Buildings can only be moved during setup.'
  const current = s.buildings.find((b) => b.id === buildingId)
  if (!current) return 'Unknown building.'
  const next = { ...current, x: Math.round(x), y: Math.round(y) }
  const err = placementError(next, s.buildings.filter((b) => b.id !== current.id))
  if (err) {
    log(tx, err)
    return err
  }
  current.x = next.x
  current.y = next.y
  log(tx, `Moved building to ${next.x},${next.y}`)
}

function rotateBuildingEntrance(tx: Tx, buildingId: string): HandlerResult {
  const s = tx.s
  if (s.status !== 'setup') return 'Buildings can only be changed during setup.'
  const current = s.buildings.find((b) => b.id === buildingId)
  if (!current) return 'Unknown building.'
  const order = ['N', 'E', 'S', 'W'] as const
  const i = order.indexOf(current.entrance)
  current.entrance = order[(i + 1) % order.length]
  log(tx, `Entrance now faces ${current.entrance}`)
}

function confirmSetup(tx: Tx): HandlerResult {
  const s = tx.s
  if (s.status !== 'setup') return 'Not in setup.'
  if (!s.lists.A || !s.lists.B) return 'Both seats need a team.'
  s.status = 'playing'
  s.activeSeat = 'A'
  s.epics.A = { deck: epicDeckForList(s.lists.A, tx.ctx.rng), hand: [], discard: [] }
  s.epics.B = { deck: epicDeckForList(s.lists.B, tx.ctx.rng), hand: [], discard: [] }
  s.activation = null
  log(tx, 'Buildings locked. Player A chooses one unit to activate.')
  tx.events.push({ type: 'setupConfirmed' })
}

// ---------------------------------------------------------------------------
// Activation

function beginActivation(tx: Tx, u: UnitState) {
  if (tx.s.activation) return
  tx.s.activation = {
    unitId: u.id,
    origin: { x: u.pos.x, y: u.pos.y },
    freeBudget: u.freeMoveRemaining,
    energyBudget: u.energy,
    abilityEnergySpent: 0,
  }
  tx.events.push({ type: 'activationBegan', unitId: u.id })
}

function moveUnit(tx: Tx, unitId: string, x: number, y: number): HandlerResult {
  const s = tx.s
  const u = findUnit(s, unitId)
  if (!u || !canActWith(s, u)) return 'That unit cannot act now.'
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
  const energyUsed = Math.max(0, cost - act.freeBudget)
  const energyAvail = Math.max(0, act.energyBudget - act.abilityEnergySpent)
  if (energyUsed > energyAvail) return 'Not enough energy to move there.'
  u.freeMoveRemaining = act.freeBudget - freeUsed
  u.energy = energyAvail - energyUsed
  u.pos = { x: sx, y: sy, elev: 0 }
  const parts: string[] = []
  if (freeUsed) parts.push(`${freeUsed} free`)
  if (energyUsed) parts.push(`${energyUsed} EN`)
  log(tx, `${charName(u)} moved to ${sx},${sy}${parts.length ? ` (${parts.join(' + ')} from start)` : ' (back to start)'}`)
  tx.events.push({ type: 'unitMoved', unitId: u.id, x: sx, y: sy, freeUsed, energyUsed })
}

function upgradesOf(u: UnitState): Upgrade[] {
  return u.upgradeIds.map((id) => getUpgrade(id)).filter((up): up is Upgrade => Boolean(up))
}

/** Abilities a unit has after upgrades. */
export function unitAbilities(u: UnitState): Ability[] {
  const c = getCharacter(u.characterId)
  return c ? deriveUnitStats(c, upgradesOf(u)).abilities : []
}

function useAbility(tx: Tx, unitId: string, abilityId: string): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  const ability = unitAbilities(u).find((a) => a.id === abilityId)
  if (!ability) return `Unit has no ability ${abilityId}.`
  return resolveAbility(tx, u, ability)
}

function rollAttack(tx: Tx, unitId: string, dice: number, modifier: number): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  return resolveAbility(tx, u, {
    id: 'basic-roll',
    name: 'Attack',
    kind: 'ranged',
    dice,
    energy: 0,
    range: { min: 0, max: 0 },
    modifier,
  })
}

function resolveAbility(tx: Tx, u: UnitState, ability: Ability): HandlerResult {
  const s = tx.s
  if (!canActWith(s, u)) {
    if (u.seat !== s.activeSeat) log(tx, `It is ${s.activeSeat}'s activation.`)
    else if (s.activation && s.activation.unitId !== u.id) log(tx, 'Finish this activation first — one unit per turn.')
    else if (u.activated) log(tx, 'That unit has already activated this round.')
    return 'That unit cannot act now.'
  }
  if (u.energy < ability.energy) {
    log(tx, `Not enough energy for ${ability.name} (need ${ability.energy}).`)
    return 'Not enough energy.'
  }
  beginActivation(tx, u)
  s.activation!.abilityEnergySpent += ability.energy
  u.energy -= ability.energy
  const modifier = ability.modifier ?? 0
  const formula = diceFormula(ability.dice, modifier)
  const base = { modifier, formula, abilityName: ability.name, energySpent: ability.energy, kind: ability.kind }
  if (ability.dice <= 0) {
    s.lastRoll = { ...base, faces: [], modified: [], hits: 0, damage: 0, crits: [] }
    log(tx, `${getCharacter(u.characterId)?.name} used ${ability.name} (−${ability.energy} EN).`)
  } else {
    const faces = rollD6(ability.dice, tx.ctx.rng)
    if (ability.kind === 'heal') {
      const healed = resolveHealDice({ faces, constants: gameConstants })
      s.lastRoll = {
        ...base,
        faces,
        modified: faces.map((f) => f + modifier),
        hits: healed,
        damage: healed,
        crits: faces.map((f, i) => (f === 6 ? i : -1)).filter((i) => i >= 0),
      }
      log(tx, `${ability.name} ${formula}: [${faces.join(', ')}] → ${healed} heal successes (−${ability.energy} EN)`)
    } else {
      // Defense 3 is a placeholder until targeting exists (preserved from the original store).
      const result = resolveAttackDice({ faces, modifier, defense: 3 })
      s.lastRoll = {
        ...base,
        faces,
        modified: result.modified,
        hits: result.hits,
        damage: result.suggestedDamage,
        crits: result.crits,
      }
      log(tx, `${ability.name} ${formula}: [${faces.join(', ')}] (−${ability.energy} EN)`)
    }
  }
  tx.events.push({ type: 'diceRolled', unitId: u.id, roll: s.lastRoll })
}

function endActivation(tx: Tx, selectedUnitId: string | null): HandlerResult {
  const s = tx.s
  if (s.status !== 'playing') return 'The match is not in play.'
  const selected = findUnit(s, selectedUnitId)
  const acting =
    findUnit(s, s.activation?.unitId) ?? (selected && canActWith(s, selected) ? selected : null)
  if (!acting) {
    log(tx, 'Choose one of your unactivated units, then end their activation.')
    return 'No unit to end the activation of.'
  }
  acting.activated = true
  acting.freeMoveRemaining = 0
  s.activation = null
  const name = charName(acting)
  const other = otherSeat(s.activeSeat)
  let next: SeatId = other
  let newRound = false
  if (hasReadyUnit(s, other)) {
    next = other
  } else if (hasReadyUnit(s, s.activeSeat)) {
    next = s.activeSeat
  } else {
    for (const unit of s.units) {
      if (unit.downed) continue
      unit.activated = false
      unit.energy = unit.maxEnergy
      unit.freeMoveRemaining = gameConstants.freeMovement
    }
    s.round += 1
    s.phase = 'action'
    next = other
    newRound = true
    log(tx, `${name} finished. Round ${s.round} — Recovery complete.`)
  }
  s.activeSeat = next
  log(tx, `${name} activated. ${s.players[next].name || `Player ${next}`}'s turn — one unit.`)
  tx.events.push({ type: 'activationEnded', unitId: acting.id, nextSeat: next, newRound })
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

function playEpic(tx: Tx, cardId: string, targetUnitId: string | null): HandlerResult {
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
  let target: UnitState | null
  if (card.characterId) {
    target = s.units.find((u) => u.seat === seat && u.characterId === card.characterId && !u.downed) ?? null
    if (!target) {
      log(tx, `${card.name} needs ${getCharacter(card.characterId)?.name ?? card.characterId} on the board.`)
      return 'Required character is not on the board.'
    }
  } else {
    target = findUnit(s, targetUnitId)
    if (!target || target.seat !== seat || target.downed) {
      log(tx, 'Select an ally, then play that Epic Card on them.')
      return 'Epic needs an ally target.'
    }
  }
  target.activated = false
  target.exhausted = []
  target.energy = target.maxEnergy
  target.freeMoveRemaining = gameConstants.freeMovement
  zone.hand.splice(idx, 1)
  zone.discard.push(cardId)
  log(tx, `Played ${card.name} on ${getCharacter(target.characterId)?.name}. They are ready to activate.`)
  tx.events.push({ type: 'epicPlayed', seat, cardId, targetUnitId: target.id })
}

// ---------------------------------------------------------------------------
// Manual trackers

function adjustStat(tx: Tx, unitId: string, stat: 'hp' | 'energy', delta: number): HandlerResult {
  const u = findUnit(tx.s, unitId)
  if (!u) return 'Unknown unit.'
  if (stat === 'hp') {
    const wasDown = u.downed
    u.hp = Math.max(0, Math.min(u.maxHp, u.hp + delta))
    if (u.hp === 0) u.downed = true
    if (u.hp > 0) u.downed = false
    if (!wasDown && u.downed) {
      awardElimination(tx, u)
      drawEpic(tx, u.seat)
    }
  } else {
    u.energy = Math.max(0, Math.min(u.maxEnergy, u.energy + delta))
  }
}

function awardElimination(tx: Tx, u: UnitState) {
  const pts = unitEliminationPoints(u)
  const other = otherSeat(u.seat)
  tx.s.scores[other] += pts
  log(tx, `${charName(u)} downed. ${other} scores ${pts} pts.`)
  tx.events.push({ type: 'unitDowned', unitId: u.id, scoringSeat: other, points: pts })
}
