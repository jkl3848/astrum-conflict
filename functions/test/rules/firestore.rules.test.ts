import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'

const PROJECT_ID = 'demo-astrum-rules'
const rules = readFileSync(fileURLToPath(new URL('../../../firestore.rules', import.meta.url)), 'utf8')

const HOST = 'host-uid'
const GUEST = 'guest-uid'
const STRANGER = 'stranger-uid'

let env: RulesTestEnvironment

const players = (b: string | null) => ({
  A: { uid: HOST, name: 'Host', faction: null, ready: false },
  B: { uid: b, name: b ? 'Guest' : '', faction: null, ready: false },
})

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: { rules } })
})

afterAll(async () => {
  await env?.cleanup()
})

beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, 'games/lobby1'), { code: 'ABCDEF', status: 'lobby', players: players(null), scores: { A: 0, B: 0 } })
    await setDoc(doc(db, 'games/g1'), { code: 'GHJKLM', status: 'playing', players: players(GUEST), scores: { A: 0, B: 0 } })
    await setDoc(doc(db, 'games/g1/log/l1'), { type: 'roll', uid: HOST })
    await setDoc(doc(db, `games/g1/private/${HOST}`), { seat: 'A', deck: ['e1'], hand: [], listEpicIds: ['e1'], version: 3 })
    await setDoc(doc(db, `games/g1/private/${GUEST}`), { seat: 'B', deck: ['e2'], hand: [], listEpicIds: ['e2'], version: 3 })
    await setDoc(doc(db, 'codes/GHJKLM'), { gameId: 'g1' })
    await setDoc(doc(db, 'lists/list1'), { ownerUid: HOST, name: 'Heroes' })
  })
})

const as = (uid: string | null) => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore())

describe('games/{gameId}', () => {
  it('unauthenticated users cannot read games', async () => {
    await assertFails(getDoc(doc(as(null), 'games/g1')))
  })

  it('seated players can read; strangers cannot (not even lobbies)', async () => {
    await assertSucceeds(getDoc(doc(as(HOST), 'games/g1')))
    await assertSucceeds(getDoc(doc(as(GUEST), 'games/g1')))
    await assertSucceeds(getDoc(doc(as(HOST), 'games/lobby1')))
    await assertFails(getDoc(doc(as(STRANGER), 'games/g1')))
    await assertFails(getDoc(doc(as(STRANGER), 'games/lobby1')))
  })

  it('players can list their own games only with a seat filter', async () => {
    await assertSucceeds(getDocs(query(collection(as(HOST), 'games'), where('players.A.uid', '==', HOST))))
    await assertFails(getDocs(collection(as(HOST), 'games')))
    await assertFails(getDocs(query(collection(as(STRANGER), 'games'), where('code', '==', 'ABCDEF'))))
  })

  it('nobody can seat themselves (seat hijack)', async () => {
    await assertFails(updateDoc(doc(as(STRANGER), 'games/lobby1'), { 'players.B.uid': STRANGER }))
    await assertFails(
      updateDoc(doc(as(STRANGER), 'games/g1'), { 'players.A.uid': STRANGER, 'players.B.uid': STRANGER }),
    )
  })

  it('seated players cannot modify game state', async () => {
    await assertFails(updateDoc(doc(as(HOST), 'games/g1'), { 'scores.A': 99 }))
    await assertFails(updateDoc(doc(as(HOST), 'games/g1'), { activeSeat: 'A' }))
    await assertFails(updateDoc(doc(as(GUEST), 'games/g1'), { 'players.A.uid': GUEST }))
    await assertFails(updateDoc(doc(as(HOST), 'games/lobby1'), { status: 'playing' }))
  })

  it('clients cannot create or delete games', async () => {
    await assertFails(setDoc(doc(as(HOST), 'games/new'), { players: players(null), status: 'lobby' }))
    await assertFails(deleteDoc(doc(as(HOST), 'games/g1')))
  })
})

describe('game subcollections', () => {
  for (const path of ['log/l1']) {
    it(`${path}: seated players read, strangers do not, nobody writes`, async () => {
      await assertSucceeds(getDoc(doc(as(HOST), `games/g1/${path}`)))
      await assertSucceeds(getDoc(doc(as(GUEST), `games/g1/${path}`)))
      await assertFails(getDoc(doc(as(STRANGER), `games/g1/${path}`)))
      await assertFails(setDoc(doc(as(HOST), `games/g1/${path}`), { tampered: true }))
      await assertFails(deleteDoc(doc(as(HOST), `games/g1/${path}`)))
      await assertFails(setDoc(doc(as(STRANGER), `games/g1/${path}`), { tampered: true }))
    })
  }

  it('removed subcollections (units, board, rolls) are not readable or writable', async () => {
    for (const path of ['units/u1', 'board/main', 'rolls/r1']) {
      await assertFails(getDoc(doc(as(HOST), `games/g1/${path}`)))
      await assertFails(setDoc(doc(as(HOST), `games/g1/${path}`), { faces: [6, 6, 6] }))
    }
  })
})

describe('games/{gameId}/log chat', () => {
  const chat = (uid: string, text: unknown, extra: Record<string, unknown> = {}) => ({
    type: 'chat',
    uid,
    text,
    at: serverTimestamp(),
    ...extra,
  })

  it('seated players can post their own chat', async () => {
    await assertSucceeds(addDoc(collection(as(HOST), 'games/g1/log'), chat(HOST, 'gl hf')))
    await assertSucceeds(addDoc(collection(as(GUEST), 'games/g1/log'), chat(GUEST, 'x'.repeat(500))))
  })

  it('rejects non-chat, impersonation, strangers, bad text and extra fields', async () => {
    const log = (uid: string) => collection(as(uid), 'games/g1/log')
    await assertFails(addDoc(log(HOST), { ...chat(HOST, 'hi'), type: 'roll' }))
    await assertFails(addDoc(log(HOST), chat(GUEST, 'spoofed')))
    await assertFails(addDoc(log(STRANGER), chat(STRANGER, 'hi')))
    await assertFails(addDoc(log(HOST), chat(HOST, '')))
    await assertFails(addDoc(log(HOST), chat(HOST, 'x'.repeat(501))))
    await assertFails(addDoc(log(HOST), chat(HOST, 42)))
    await assertFails(addDoc(log(HOST), chat(HOST, 'hi', { faces: [6, 6] })))
    await assertFails(addDoc(log(HOST), { type: 'chat', uid: HOST, text: 'hi', at: new Date(0) }))
    await assertFails(addDoc(log(HOST), { type: 'chat', uid: HOST, text: 'hi' }))
  })

  it('log entries are immutable', async () => {
    await assertFails(updateDoc(doc(as(HOST), 'games/g1/log/l1'), { text: 'edited' }))
    await assertFails(deleteDoc(doc(as(HOST), 'games/g1/log/l1')))
  })
})

describe('games/{gameId}/private/{uid}', () => {
  it('only the owner can read their private doc', async () => {
    await assertSucceeds(getDoc(doc(as(HOST), `games/g1/private/${HOST}`)))
    await assertFails(getDoc(doc(as(GUEST), `games/g1/private/${HOST}`)))
    await assertFails(getDoc(doc(as(STRANGER), `games/g1/private/${HOST}`)))
  })

  it('the opponent cannot read or list private docs', async () => {
    await assertFails(getDoc(doc(as(HOST), `games/g1/private/${GUEST}`)))
    await assertFails(getDocs(collection(as(HOST), 'games/g1/private')))
    await assertSucceeds(getDoc(doc(as(GUEST), `games/g1/private/${GUEST}`)))
  })

  it('nobody can write private docs', async () => {
    await assertFails(updateDoc(doc(as(HOST), `games/g1/private/${HOST}`), { hand: ['e1', 'e2'] }))
    await assertFails(setDoc(doc(as(STRANGER), `games/g1/private/${STRANGER}`), { hand: [] }))
  })
})

describe('rateLimits/{key}', () => {
  it('is invisible to clients, even for their own uid', async () => {
    await assertFails(getDoc(doc(as(HOST), `rateLimits/createGame:player:${HOST}`)))
    await assertFails(setDoc(doc(as(HOST), `rateLimits/createGame:player:${HOST}`), { count: 0, resetAt: 0 }))
  })
})

describe('codes/{code}', () => {
  it('is server-only', async () => {
    await assertFails(getDoc(doc(as(HOST), 'codes/GHJKLM')))
    await assertFails(setDoc(doc(as(STRANGER), 'codes/ZZZZZZ'), { gameId: 'g1' }))
  })
})

describe('lists/{listId}', () => {
  it('unauthenticated users cannot read lists', async () => {
    await assertFails(getDoc(doc(as(null), 'lists/list1')))
  })

  it('owner can create, read, update and delete', async () => {
    await assertSucceeds(setDoc(doc(as(GUEST), 'lists/mine'), { ownerUid: GUEST, name: 'Villains' }))
    await assertSucceeds(getDoc(doc(as(GUEST), 'lists/mine')))
    await assertSucceeds(updateDoc(doc(as(GUEST), 'lists/mine'), { name: 'Renamed' }))
    await assertSucceeds(deleteDoc(doc(as(GUEST), 'lists/mine')))
  })

  it('cannot create lists for someone else', async () => {
    await assertFails(setDoc(doc(as(GUEST), 'lists/theirs'), { ownerUid: HOST, name: 'x' }))
  })

  it('others cannot read, update or delete', async () => {
    await assertFails(getDoc(doc(as(STRANGER), 'lists/list1')))
    await assertFails(updateDoc(doc(as(STRANGER), 'lists/list1'), { name: 'pwned' }))
    await assertFails(deleteDoc(doc(as(STRANGER), 'lists/list1')))
  })

  it('owner cannot transfer ownership', async () => {
    await assertFails(updateDoc(doc(as(HOST), 'lists/list1'), { ownerUid: STRANGER }))
  })
})
