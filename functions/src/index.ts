import { initializeApp } from 'firebase-admin/app'
import {
  getFirestore,
  FieldValue,
  Timestamp,
  type DocumentReference,
  type Transaction,
} from 'firebase-admin/firestore'
import { onCall, HttpsError, type CallableOptions } from 'firebase-functions/v2/https'
import { setGlobalOptions } from 'firebase-functions/v2'
import { randomInt } from 'node:crypto'
import {
  contentVersion,
  resolveAttackDice,
  resolveHealDice,
  gameConstants,
  getEpic,
} from '@astrum/game'
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  asObject,
  isEpicIdList,
  optionalPlayerName,
  parseRollParams,
  requireDocId,
  requireJoinCode,
  requireRerollIndices,
  seatOf,
  type RollKind,
  type Seat,
} from './validation'
import { applyReroll, rollFaces, rollOff as rollOffDice, shuffle } from './dice'

initializeApp()
setGlobalOptions({ region: 'us-central1', maxInstances: 20 })

const db = getFirestore()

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

type GameStatus = 'lobby' | 'setup' | 'playing' | 'finished'

interface PlayerSlot {
  uid: string | null
  name: string
  faction: string | null
  ready: boolean
  list?: { epicIds?: unknown } | null
}

interface GameDoc {
  code: string
  status: GameStatus
  players: { A: PlayerSlot; B: PlayerSlot }
  expiresAt?: Timestamp | Date
  rollOff?: unknown
  [key: string]: unknown
}

interface RollDoc {
  uid: string
  seat: Seat
  kind: RollKind
  modifier: number
  defense: number
  armor: number
  ignoreArmor: boolean
  faces: number[]
  rerolledIndices: number[]
}

function requireAuth(request: { auth?: { uid: string } | null }) {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in required')
  return request.auth.uid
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

/** Loads a game inside a transaction and asserts the caller holds a seat. */
async function loadSeatedGame(tx: Transaction, gameId: string, uid: string) {
  const ref = gamesCol().doc(gameId)
  const snap = await tx.get(ref)
  if (!snap.exists) throw new HttpsError('not-found', 'Game not found')
  const game = snap.data() as GameDoc
  const seat = seatOf(game.players, uid)
  if (!seat) throw new HttpsError('permission-denied', 'You are not seated in this game')
  return { ref, game, seat }
}

function requireStatus(game: GameDoc, allowed: GameStatus[], action: string) {
  if (!allowed.includes(game.status)) {
    throw new HttpsError(
      'failed-precondition',
      `Cannot ${action} while the game is ${game.status ?? 'unknown'}`,
    )
  }
}

function resolveRoll(
  kind: RollKind,
  faces: number[],
  p: { modifier: number; defense: number; armor: number; ignoreArmor: boolean },
) {
  if (kind === 'heal') {
    return { hits: 0, damage: 0, crits: [] as number[], healed: resolveHealDice({ faces, constants: gameConstants }) }
  }
  const r = resolveAttackDice({
    faces,
    modifier: p.modifier,
    defense: p.defense,
    armor: p.armor,
    ignoreArmor: p.ignoreArmor,
  })
  return { hits: r.hits, damage: r.suggestedDamage, crits: r.crits, healed: 0 }
}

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

class CodeTakenError extends Error {}

export const createGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const data = asObject(request.data)
  const name = optionalPlayerName(data.name, 'Host')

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
        tx.set(gameRef, {
          code,
          contentVersion: contentVersion.version,
          status: 'lobby',
          players: {
            A: { uid, name, faction: null, ready: false },
            B: { uid: null, name: '', faction: null, ready: false },
          },
          round: 1,
          phase: 'action',
          activeSeat: 'A',
          scenario: null,
          scores: { A: 0, B: 0 },
          createdAt: FieldValue.serverTimestamp(),
          expiresAt,
        })
      })
      return { gameId: gameRef.id, code }
    } catch (err) {
      if (err instanceof CodeTakenError) continue
      throw err
    }
  }
  throw new HttpsError('unavailable', 'Could not allocate a unique game code, try again')
})

export const joinGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const data = asObject(request.data)
  const code = requireJoinCode(data.code)
  const name = optionalPlayerName(data.name, 'Guest')

  return db.runTransaction(async (tx) => {
    const ref = await findGameByCode(tx, code)
    if (!ref) throw new HttpsError('not-found', 'Game not found')
    const snap = await tx.get(ref)
    if (!snap.exists) throw new HttpsError('not-found', 'Game not found')
    const game = snap.data() as GameDoc
    if (isExpired(game.expiresAt)) throw new HttpsError('not-found', 'Game not found')

    if (game.players?.A?.uid === uid) {
      throw new HttpsError('failed-precondition', 'You are the host of this game')
    }
    // Idempotent: re-joining your own seat (e.g. page reload) is fine.
    if (game.players?.B?.uid === uid) return { gameId: ref.id, code, seat: 'B' as Seat }
    if (game.players?.B?.uid) throw new HttpsError('failed-precondition', 'Game is full')
    requireStatus(game, ['lobby'], 'join')

    tx.update(ref, {
      'players.B': { uid, name, faction: null, ready: false },
    })
    return { gameId: ref.id, code, seat: 'B' as Seat }
  })
})

/**
 * Setup step 1: each player rolls a die, higher goes first. Ties are rerolled
 * server-side. Allowed once per game so nobody can re-run it until they win.
 */
export const rollOff = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const gameId = requireDocId(asObject(request.data).gameId, 'gameId')

  return db.runTransaction(async (tx) => {
    const { ref, game } = await loadSeatedGame(tx, gameId, uid)
    requireStatus(game, ['lobby', 'setup'], 'roll off')
    if (!game.players.A.uid || !game.players.B.uid) {
      throw new HttpsError('failed-precondition', 'Both seats must be filled to roll off')
    }
    if (game.rollOff) throw new HttpsError('failed-precondition', 'Roll-off already happened')

    const result = rollOffDice()
    tx.set(ref.collection('log').doc(), {
      type: 'roll',
      kind: 'rolloff',
      uid,
      faces: { A: result.A, B: result.B },
      history: result.history,
      first: result.first,
      at: FieldValue.serverTimestamp(),
    })
    tx.update(ref, {
      activeSeat: result.first,
      rollOff: { A: result.A, B: result.B, first: result.first, ties: result.history.length - 1 },
    })
    return { A: result.A, B: result.B, first: result.first, ties: result.history.length - 1 }
  })
})

/** Returns the validated epic deck for a seat or throws failed-precondition. */
function requireEpicDeck(game: GameDoc, seat: Seat): string[] {
  const epicIds = game.players[seat]?.list?.epicIds
  if (!isEpicIdList(epicIds) || epicIds.length === 0) {
    throw new HttpsError('failed-precondition', `Player ${seat} has not submitted a list`)
  }
  if (epicIds.length !== gameConstants.epicDeckSize) {
    throw new HttpsError(
      'failed-precondition',
      `Player ${seat}'s epic deck must have exactly ${gameConstants.epicDeckSize} cards`,
    )
  }
  const unknown = epicIds.filter((id) => !getEpic(id))
  if (unknown.length) {
    throw new HttpsError('failed-precondition', `Player ${seat}'s list has unknown epic cards: ${unknown.join(', ')}`)
  }
  return epicIds
}

export const startGame = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const gameId = requireDocId(asObject(request.data).gameId, 'gameId')

  return db.runTransaction(async (tx) => {
    const { ref, game } = await loadSeatedGame(tx, gameId, uid)
    requireStatus(game, ['lobby', 'setup'], 'start')
    if (!game.players.A.uid || !game.players.B.uid) {
      throw new HttpsError('failed-precondition', 'Both seats must be filled to start')
    }
    const decks = { A: requireEpicDeck(game, 'A'), B: requireEpicDeck(game, 'B') }

    for (const seat of ['A', 'B'] as const) {
      tx.set(ref.collection('private').doc(game.players[seat].uid!), {
        seat,
        epicDeck: shuffle(decks[seat]),
        hand: [],
        lastRollId: null,
      })
    }
    tx.update(ref, {
      status: 'playing',
      contentVersion: contentVersion.version,
      startedAt: FieldValue.serverTimestamp(),
    })
    return { ok: true }
  })
})

/**
 * Dice for a seated player in a playing game.
 *
 * Fresh roll: `{ gameId, kind?: 'attack'|'heal'|'generic', count, modifier, defense, armor, ignoreArmor }`
 *   -> stored at `games/{gameId}/rolls/{rollId}` and remembered as the caller's
 *      `private/{uid}.lastRollId`.
 * Reroll: `{ gameId, kind: 'reroll', rollId, rerollIndices }`
 *   -> only the caller's most recent attack roll; each die at most once; the
 *      faces and attack parameters come from the stored roll, never the client.
 */
export const rollDice = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const data = asObject(request.data)
  const gameId = requireDocId(data.gameId, 'gameId')
  if (data.kind === 'reroll') return reroll(uid, gameId, data)

  const params = parseRollParams(data)
  return db.runTransaction(async (tx) => {
    const { ref, game, seat } = await loadSeatedGame(tx, gameId, uid)
    requireStatus(game, ['playing'], 'roll dice')

    const rollRef = ref.collection('rolls').doc()
    const faces = rollFaces(params.count)
    const result = resolveRoll(params.kind, faces, params)

    tx.set(rollRef, {
      uid,
      seat,
      ...params,
      faces,
      rerolledIndices: [],
      rerolls: [],
      ...result,
      createdAt: FieldValue.serverTimestamp(),
    })
    tx.set(ref.collection('private').doc(uid), { lastRollId: rollRef.id }, { merge: true })
    tx.set(ref.collection('log').doc(), {
      type: 'roll',
      kind: params.kind,
      uid,
      seat,
      rollId: rollRef.id,
      faces,
      ...result,
      at: FieldValue.serverTimestamp(),
    })
    return { rollId: rollRef.id, faces, ...result }
  })
})

async function reroll(uid: string, gameId: string, data: Record<string, unknown>) {
  const rollId = requireDocId(data.rollId, 'rollId')
  if (!Array.isArray(data.rerollIndices)) {
    throw new HttpsError('invalid-argument', 'rerollIndices must be a non-empty array')
  }

  return db.runTransaction(async (tx) => {
    const { ref, game, seat } = await loadSeatedGame(tx, gameId, uid)
    const rollRef = ref.collection('rolls').doc(rollId)
    const privRef = ref.collection('private').doc(uid)
    const [rollSnap, privSnap] = await Promise.all([tx.get(rollRef), tx.get(privRef)])
    requireStatus(game, ['playing'], 'reroll dice')

    if (!rollSnap.exists) throw new HttpsError('not-found', 'Roll not found')
    const roll = rollSnap.data() as RollDoc
    if (roll.uid !== uid) throw new HttpsError('permission-denied', 'That roll belongs to another player')
    if (privSnap.get('lastRollId') !== rollId) {
      throw new HttpsError('failed-precondition', 'Only your most recent roll can be rerolled')
    }
    if (roll.kind !== 'attack') throw new HttpsError('failed-precondition', 'Only attack rolls can be rerolled')

    const indices = requireRerollIndices(data.rerollIndices, roll.faces.length)
    const next = applyReroll({ faces: roll.faces, rerolledIndices: roll.rerolledIndices ?? [] }, indices)
    if (!next) throw new HttpsError('failed-precondition', 'A die can only be rerolled once')

    const result = resolveRoll(roll.kind, next.faces, roll)
    // Energy is not tracked server-side yet; report the cost so the client
    // (and later the server) can charge it.
    const energyCost = indices.length * gameConstants.rerollEnergyCost

    tx.update(rollRef, {
      faces: next.faces,
      rerolledIndices: next.rerolledIndices,
      rerolls: FieldValue.arrayUnion({
        indices,
        before: indices.map((i) => roll.faces[i]),
        after: indices.map((i) => next.faces[i]),
        at: Timestamp.now(),
      }),
      ...result,
      updatedAt: FieldValue.serverTimestamp(),
    })
    tx.set(ref.collection('log').doc(), {
      type: 'roll',
      kind: 'reroll',
      uid,
      seat,
      rollId,
      rerollIndices: indices,
      faces: next.faces,
      energyCost,
      ...result,
      at: FieldValue.serverTimestamp(),
    })
    return { rollId, faces: next.faces, rerolledIndices: next.rerolledIndices, energyCost, ...result }
  })
}

export const drawEpic = onCall(callableOptions, async (request) => {
  const uid = requireAuth(request)
  const gameId = requireDocId(asObject(request.data).gameId, 'gameId')

  return db.runTransaction(async (tx) => {
    const { ref, game, seat } = await loadSeatedGame(tx, gameId, uid)
    const privRef = ref.collection('private').doc(uid)
    const privSnap = await tx.get(privRef)
    requireStatus(game, ['playing'], 'draw an epic card')
    if (!privSnap.exists) throw new HttpsError('failed-precondition', 'Epic deck has not been dealt')

    const deck: string[] = Array.isArray(privSnap.get('epicDeck')) ? [...privSnap.get('epicDeck')] : []
    if (!deck.length) throw new HttpsError('failed-precondition', 'Epic deck is empty')
    const hand: string[] = Array.isArray(privSnap.get('hand')) ? [...privSnap.get('hand')] : []
    const card = deck.shift()!
    hand.push(card)

    tx.update(privRef, { epicDeck: deck, hand })
    // Public log entry without the card id (hands are private).
    tx.set(ref.collection('log').doc(), {
      type: 'epic-draw',
      uid,
      seat,
      handSize: hand.length,
      deckSize: deck.length,
      at: FieldValue.serverTimestamp(),
    })
    return { cardId: card, handSize: hand.length, deckSize: deck.length }
  })
})
