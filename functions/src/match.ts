/**
 * Server-side match logic, free of Firestore I/O so it can be unit tested.
 *
 * Storage layout (see firestore.rules):
 *   games/{gameId}               PublicMatchState fields + { version, createdAt, updatedAt, expiresAt }
 *   games/{gameId}/private/{uid} PrivateSeatState + { version }
 *
 * The callables in index.ts load these docs in a transaction, call the functions here, and
 * write back whatever they return.
 */
import { randomInt } from 'node:crypto'
import { HttpsError } from 'firebase-functions/v2/https'
import {
  ONLINE_CLIENT_ACTIONS,
  applyAction,
  createMatchState,
  mergeMatchState,
  mergeMismatch,
  onlineListError,
  parseMatchAction,
  splitMatchState,
  type MatchEvent,
  type MatchState,
  type PrivateSeatState,
  type PublicMatchState,
  type SeatId,
} from '@astrum/game'
import { asObject, seatOf } from './validation'

/** Uniform [0, 1) from node:crypto (randomInt's range must stay below 2^48). */
const RNG_RANGE = 2 ** 48 - 1
export const cryptoRng = (): number => randomInt(0, RNG_RANGE) / RNG_RANGE

/** Keep the public doc well below Firestore's 1 MiB limit; the log is display-only. */
export const MAX_LOG_ENTRIES = 200

/** Fields on the game doc that are storage metadata, not match state. */
export const GAME_META_KEYS = ['version', 'createdAt', 'updatedAt', 'expiresAt'] as const

export interface LoadedMatch {
  /** Raw game doc data (public state + metadata). */
  game: Record<string, unknown>
  /** Private docs of the seated players, keyed by seat. */
  privates: Partial<Record<SeatId, PrivateSeatState | null>>
}

export interface MatchWrite {
  version: number
  public: PublicMatchState
  /** Private docs to write, keyed by the owner's uid. */
  privates: Record<string, PrivateSeatState>
}

export interface ServerDeps {
  rng: () => number
  now: () => number
}

export const defaultDeps: ServerDeps = { rng: cryptoRng, now: Date.now }

/** The public match state stored on a game doc, or a failed-precondition for legacy docs. */
export function publicStateOf(game: Record<string, unknown>): { state: PublicMatchState; version: number } {
  const version = game.version
  if (typeof version !== 'number' || !Number.isInteger(version) || game.playMode !== 'online') {
    throw new HttpsError('failed-precondition', 'This game was created by an older version and cannot be played')
  }
  const state: Record<string, unknown> = { ...game }
  for (const k of GAME_META_KEYS) delete state[k]
  return { state: state as unknown as PublicMatchState, version }
}

function uidsOf(state: PublicMatchState | MatchState): Record<SeatId, string | null> {
  return { A: state.players.A.uid ?? null, B: state.players.B.uid ?? null }
}

function previousByUid(loaded: LoadedMatch): Record<string, PrivateSeatState | null | undefined> {
  const players = loaded.game.players as PublicMatchState['players']
  const out: Record<string, PrivateSeatState | null | undefined> = {}
  for (const seat of ['A', 'B'] as const) {
    const uid = players[seat].uid
    if (uid) out[uid] = loaded.privates[seat]
  }
  return out
}

/** Splits a full state into the docs to write, skipping private docs that did not change. */
export function toWrite(
  next: MatchState,
  version: number,
  previous?: LoadedMatch,
): MatchWrite {
  const capped = next.log.length > MAX_LOG_ENTRIES ? { ...next, log: next.log.slice(0, MAX_LOG_ENTRIES) } : next
  const split = splitMatchState(capped)
  const uids = uidsOf(capped)
  // The opening roll can swap seats, so compare each player's doc, not each seat's.
  const before = previous ? previousByUid(previous) : {}
  const privates: Record<string, PrivateSeatState> = {}
  for (const seat of ['A', 'B'] as const) {
    const uid = uids[seat]
    if (!uid) continue
    const prev = before[uid]
    if (prev && JSON.stringify(prev) === JSON.stringify(split.private[seat])) continue
    privates[uid] = split.private[seat]
  }
  return { version, public: split.public, privates }
}

/** Reassembles the full state from loaded docs, refusing if hidden state is out of sync. */
export function loadFullState(loaded: LoadedMatch): { state: MatchState; version: number } {
  const { state: pub, version } = publicStateOf(loaded.game)
  const mismatch = mergeMismatch(pub, loaded.privates)
  if (mismatch) throw new HttpsError('data-loss', mismatch)
  return { state: mergeMatchState(pub, loaded.privates), version }
}

/** A fresh online lobby with the caller in seat A. */
export function newOnlineMatch(opts: { gameId: string; code: string; uid: string; name: string; now: number }): MatchWrite {
  const state = createMatchState({ code: opts.code, id: opts.gameId, hostName: opts.name, playMode: 'online', now: opts.now })
  state.players.A.uid = opts.uid
  return toWrite(state, 1)
}

export type JoinOutcome = { seat: SeatId; write: MatchWrite | null }

/**
 * Seats `uid` as B. Callers already seated get their seat back (no write), so the host
 * reopening the link or a guest refreshing just re-subscribes.
 */
export function joinMatch(loaded: LoadedMatch, uid: string, name: string, deps: ServerDeps = defaultDeps): JoinOutcome {
  const { state: pub } = publicStateOf(loaded.game)
  const existing = seatOf(pub.players, uid)
  if (existing) return { seat: existing, write: null }
  if (pub.players.B.uid) throw new HttpsError('failed-precondition', 'Game is full')
  if (pub.status !== 'lobby') throw new HttpsError('failed-precondition', 'Game has already started')

  const { state, version } = loadFullState(loaded)
  const res = applyAction(state, { type: 'joinSeat', seat: 'B', uid, name }, { rng: deps.rng, now: deps.now, actor: null })
  if (!res.ok) throw new HttpsError('failed-precondition', res.error)
  return { seat: 'B', write: toWrite(res.state, version + 1, loaded) }
}

/** Events with the opponent's drawn card ids blanked (e.g. a unit you downed makes them draw). */
export function eventsForSeat(events: MatchEvent[], seat: SeatId): MatchEvent[] {
  return events.map((e) => (e.type === 'epicDrawn' && e.seat !== seat ? { ...e, cardId: '' } : e))
}

export interface DispatchOutcome {
  seat: SeatId
  write: MatchWrite
  /** Events safe to show the caller (opponent card ids removed). */
  events: MatchEvent[]
}

/**
 * The authoritative move handler. `data` is the untrusted callable payload
 * `{ gameId, action, expectedVersion? }` (gameId was used to load `loaded`).
 *
 * Errors:
 *   invalid-argument     malformed action / expectedVersion
 *   permission-denied    caller not seated, or action type not allowed online
 *   aborted              expectedVersion is stale (someone else moved first)
 *   failed-precondition  rejected by the rules (message is the engine's reason), illegal list, legacy game
 *   data-loss            private docs out of sync with the public doc
 */
export function runDispatch(loaded: LoadedMatch, uid: string, data: unknown, deps: ServerDeps = defaultDeps): DispatchOutcome {
  const body = asObject(data)
  const parsed = parseMatchAction(body.action)
  if (!parsed.ok) throw new HttpsError('invalid-argument', parsed.error)
  const action = parsed.action
  if (!ONLINE_CLIENT_ACTIONS.includes(action.type)) {
    throw new HttpsError('permission-denied', `${action.type} is not allowed in online games`)
  }
  const expected = body.expectedVersion
  if (expected !== undefined && expected !== null && (typeof expected !== 'number' || !Number.isInteger(expected))) {
    throw new HttpsError('invalid-argument', 'expectedVersion must be an integer')
  }

  const { state: pub, version } = publicStateOf(loaded.game)
  const seat = seatOf(pub.players, uid)
  if (!seat) throw new HttpsError('permission-denied', 'You are not seated in this game')
  if (typeof expected === 'number' && expected !== version) {
    throw new HttpsError('aborted', `Game has changed (now version ${version}); retry with the latest state`, {
      version,
    })
  }
  if (action.type === 'assignTeam') {
    const err = onlineListError(action.list)
    if (err) throw new HttpsError('failed-precondition', err)
  }

  const { state } = loadFullState(loaded)
  const res = applyAction(state, action, { rng: deps.rng, now: deps.now, actor: seat })
  if (!res.ok) throw new HttpsError('failed-precondition', res.error)

  // The opening roll may have moved the caller to the other seat.
  const after = seatOf(res.state.players, uid) ?? seat
  return { seat: after, write: toWrite(res.state, version + 1, loaded), events: eventsForSeat(res.events, after) }
}
