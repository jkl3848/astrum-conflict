/**
 * Firebase plumbing for online matches: the createGame / joinGame / dispatch callables and
 * Firestore listeners on the public game doc and the caller's private doc. Kept out of the
 * Pinia store so the store stays a dispatcher; Firestore is imported lazily.
 */
import { httpsCallable } from 'firebase/functions'
import type { MatchAction, PrivateSeatState, PublicMatchState, SeatId } from '@astrum/game'
import { ensureSignedIn, firebaseConfigured, getDb, getFirebaseFunctions } from '../firebase'

export interface SeatTicket {
  gameId: string
  code: string
  /** Seat when connecting; the opening roll can change it, so look it up by `uid`. */
  seat: SeatId
  uid: string
}

export interface PublicSnapshot {
  state: PublicMatchState
  version: number
}

export interface DispatchResult {
  version: number
  seat: SeatId
}

const META_KEYS = ['version', 'createdAt', 'updatedAt', 'expiresAt']

function call<T>(name: string, data: unknown): Promise<T> {
  return httpsCallable(getFirebaseFunctions(), name)(data).then((r) => r.data as T)
}

/** Human-readable message for a callable / Firestore error. */
export function onlineErrorMessage(err: unknown): string {
  const e = err as { code?: string; message?: string }
  const code = e?.code?.replace(/^functions\//, '')
  switch (code) {
    case 'not-found':
      return 'Game not found. Check the code, or the room may have expired.'
    case 'unauthenticated':
      return 'Could not sign in. Refresh and try again.'
    case 'aborted':
      return 'The game changed before your move arrived. Try again.'
    case 'unavailable':
    case 'internal':
      return e.message && e.message !== 'internal' ? e.message : 'The game server is unreachable. Try again shortly.'
    default:
      return e?.message || 'Something went wrong.'
  }
}

async function requireUid(): Promise<string> {
  if (!firebaseConfigured) throw new Error('Online play is not configured on this site.')
  const user = await ensureSignedIn()
  if (!user) throw new Error('Could not sign in.')
  return user.uid
}

export async function createOnlineGame(name: string): Promise<SeatTicket> {
  const uid = await requireUid()
  return { ...(await call<Omit<SeatTicket, 'uid'>>('createGame', { name })), uid }
}

/** Seats the caller as B, or returns their existing seat (host or refresh). */
export async function joinOnlineGame(code: string, name: string): Promise<SeatTicket> {
  const uid = await requireUid()
  return { ...(await call<Omit<SeatTicket, 'uid'>>('joinGame', { code, name })), uid }
}

export function sendAction(gameId: string, action: MatchAction, expectedVersion?: number): Promise<DispatchResult> {
  // JSON round-trip drops undefined fields (and Vue proxies) before they hit the wire.
  return call<DispatchResult>('dispatch', { gameId, action: JSON.parse(JSON.stringify(action)), expectedVersion })
}

export interface Listeners {
  onPublic: (snap: PublicSnapshot) => void
  onPrivate: (priv: PrivateSeatState | null) => void
  onError: (err: unknown) => void
}

/** Subscribes to the game doc and the caller's private doc. Returns an unsubscribe function. */
export async function watchGame(gameId: string, listeners: Listeners): Promise<() => void> {
  const uid = await requireUid()
  const [db, { doc, onSnapshot }] = await Promise.all([getDb(), import('firebase/firestore')])
  const unsubPublic = onSnapshot(
    doc(db, 'games', gameId),
    (snap) => {
      const data = snap.data()
      if (!data) return listeners.onError(Object.assign(new Error('Game not found'), { code: 'not-found' }))
      const state: Record<string, unknown> = { ...data }
      for (const k of META_KEYS) delete state[k]
      listeners.onPublic({ state: state as unknown as PublicMatchState, version: Number(data.version) || 0 })
    },
    listeners.onError,
  )
  const unsubPrivate = onSnapshot(
    doc(db, 'games', gameId, 'private', uid),
    (snap) => {
      const data = snap.data()
      if (!data) return listeners.onPrivate(null)
      const { version: _v, ...rest } = data
      listeners.onPrivate(rest as PrivateSeatState)
    },
    listeners.onError,
  )
  return () => {
    unsubPublic()
    unsubPrivate()
  }
}
