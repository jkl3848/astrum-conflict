import { initializeApp } from 'firebase-admin/app'
import {
  getFirestore,
  FieldValue,
  Timestamp,
  type DocumentReference,
  type Transaction,
} from 'firebase-admin/firestore'
import { onCall, HttpsError, type CallableOptions, type CallableRequest } from 'firebase-functions/v2/https'
import { setGlobalOptions } from 'firebase-functions/v2'
import { randomInt } from 'node:crypto'
import type { PrivateSeatState, SeatId } from '@astrum/game'
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  asObject,
  optionalPlayerName,
  requireDocId,
  requireJoinCode,
} from './validation'
import { callerAddress, enforceRateLimit } from './rateLimit'
import { joinMatch, newOnlineMatch, runDispatch, type LoadedMatch, type MatchWrite } from './match'

initializeApp()
setGlobalOptions({ region: 'us-central1', maxInstances: 20 })

const db = getFirestore()
db.settings({ ignoreUndefinedProperties: true })

/**
 * App Check enforcement for every callable.
 *
 * Off by default so the emulator suite and local dev work without a reCAPTCHA
 * key. To enforce in production, add `ENFORCE_APP_CHECK=true` to
 * `functions/.env.<projectId>` (e.g. `functions/.env.astrum-conflict`) before
 * `firebase deploy`; the CLI loads that file when it discovers the functions.
 * It is always off under the Functions emulator, even if the variable is set.
 */
const enforceAppCheck =
  process.env.ENFORCE_APP_CHECK === 'true' && process.env.FUNCTIONS_EMULATOR !== 'true'

const callableOptions: CallableOptions = { enforceAppCheck }

const GAME_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_CODE_ATTEMPTS = 8

function requireAuth(request: { auth?: { uid: string } | null }) {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in required')
  return request.auth.uid
}

/** Who to count a call against. The emulator sends no X-Forwarded-For, so only the uid counts there. */
function callerOf(request: CallableRequest, uid: string) {
  return { uid, address: callerAddress(request.rawRequest.headers['x-forwarded-for']) }
}

function code6() {
  let s = ''
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return s
}

function toMillis(t: Timestamp | Date | undefined | null): number | null {
  if (!t) return null
  return t instanceof Date ? t.getTime() : t.toMillis()
}

function isExpired(t: Timestamp | Date | undefined | null): boolean {
  const ms = toMillis(t)
  return ms !== null && ms <= Date.now()
}

const gamesCol = () => db.collection('games')
/** Server-only reservation docs: `codes/{CODE}` -> `{ gameId, expiresAt }`. */
const codesCol = () => db.collection('codes')
const privateRef = (gameRef: DocumentReference, uid: string) => gameRef.collection('private').doc(uid)

/** Resolves a join code to its game ref; falls back to a query for games made before `codes/`. */
async function findGameByCode(tx: Transaction, code: string): Promise<DocumentReference | null> {
  const codeSnap = await tx.get(codesCol().doc(code))
  if (codeSnap.exists) {
    const gameId = codeSnap.get('gameId')
    if (typeof gameId === 'string' && !isExpired(codeSnap.get('expiresAt'))) return gamesCol().doc(gameId)
    return null
  }
  const q = await tx.get(gamesCol().where('code', '==', code).limit(1))
  return q.empty ? null : q.docs[0].ref
}

/** Reads the game doc and both seated players' private docs inside a transaction. */
async function loadMatch(tx: Transaction, ref: DocumentReference): Promise<LoadedMatch> {
  const snap = await tx.get(ref)
  if (!snap.exists) throw new HttpsError('not-found', 'Game not found')
  const game = snap.data() as Record<string, unknown>
  if (isExpired(game.expiresAt as Timestamp | undefined)) throw new HttpsError('not-found', 'Game not found')
  const players = (game.players ?? {}) as Partial<Record<SeatId, { uid?: unknown }>>
  const privates: LoadedMatch['privates'] = {}
  const seats = (['A', 'B'] as const).filter((s) => typeof players[s]?.uid === 'string')
  const snaps = await Promise.all(seats.map((s) => tx.get(privateRef(ref, players[s]!.uid as string))))
  seats.forEach((s, i) => {
    privates[s] = snaps[i].exists ? stripPrivateMeta(snaps[i].data()!) : null
  })
  return { game, privates }
}

function stripPrivateMeta(data: Record<string, unknown>): PrivateSeatState {
  const { version: _v, ...rest } = data
  return rest as unknown as PrivateSeatState
}

function commit(tx: Transaction, ref: DocumentReference, write: MatchWrite, meta: Record<string, unknown> = {}) {
  tx.set(
    ref,
    { ...write.public, ...meta, version: write.version, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  )
  for (const [uid, priv] of Object.entries(write.privates)) {
    tx.set(privateRef(ref, uid), { ...priv, version: write.version })
  }
}

class CodeTakenError extends Error {}

/** `{ name? }` -> `{ gameId, code, seat: 'A' }`. Creates an online lobby with the caller as host. */
export const createGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const data = asObject(request.data)
  const name = optionalPlayerName(data.name, 'Host')
  await enforceRateLimit(db, 'createGame', callerOf(request, uid))

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    const code = code6()
    const gameRef = gamesCol().doc()
    const codeRef = codesCol().doc(code)
    const expiresAt = new Date(Date.now() + GAME_TTL_MS)
    try {
      await db.runTransaction(async (tx) => {
        const existing = await tx.get(codeRef)
        if (existing.exists && !isExpired(existing.get('expiresAt'))) throw new CodeTakenError()
        // Legacy games (pre-`codes/`) only carry `code` on the game doc.
        const legacy = await tx.get(gamesCol().where('code', '==', code).limit(1))
        if (!legacy.empty && !isExpired(legacy.docs[0].get('expiresAt'))) throw new CodeTakenError()

        tx.set(codeRef, { gameId: gameRef.id, expiresAt, createdAt: FieldValue.serverTimestamp() })
        const write = newOnlineMatch({ gameId: gameRef.id, code, uid, name, now: Date.now() })
        commit(tx, gameRef, write, { createdAt: FieldValue.serverTimestamp(), expiresAt })
      })
      return { gameId: gameRef.id, code, seat: 'A' as SeatId }
    } catch (err) {
      if (err instanceof CodeTakenError) continue
      throw err
    }
  }
  throw new HttpsError('unavailable', 'Could not allocate a unique game code, try again')
})

/**
 * `{ code, name? }` -> `{ gameId, code, seat }`. Seats the caller as B, or returns the
 * caller's existing seat (host reopening the link, page refresh).
 */
export const joinGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const data = asObject(request.data)
  const code = requireJoinCode(data.code)
  const name = optionalPlayerName(data.name, 'Guest')
  await enforceRateLimit(db, 'joinGame', callerOf(request, uid))

  return db.runTransaction(async (tx) => {
    const ref = await findGameByCode(tx, code)
    if (!ref) throw new HttpsError('not-found', 'Game not found')
    const loaded = await loadMatch(tx, ref)
    const { seat, write } = joinMatch(loaded, uid, name)
    if (write) commit(tx, ref, write)
    return { gameId: ref.id, code, seat }
  })
})

/**
 * The single authoritative move endpoint: `{ gameId, action, expectedVersion? }` ->
 * `{ version, seat, events }`. See `runDispatch` for validation and error codes.
 */
export const dispatch = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const data = asObject(request.data)
  const gameId = requireDocId(data.gameId, 'gameId')

  return db.runTransaction(async (tx) => {
    const ref = gamesCol().doc(gameId)
    const loaded = await loadMatch(tx, ref)
    const { seat, write, events } = runDispatch(loaded, uid, data)
    commit(tx, ref, write)
    return { version: write.version, seat, events }
  })
})
