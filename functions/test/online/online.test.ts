/**
 * Two anonymous users play through the real callables (Functions emulator) and read
 * through the real security rules (Firestore emulator), exactly like two browsers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app'
import { connectAuthEmulator, getAuth, signInAnonymously } from 'firebase/auth'
import { connectFirestoreEmulator, doc, getDoc, getFirestore, type Firestore } from 'firebase/firestore'
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions'
import { DEFAULT_BUILDINGS, allEpics, sampleLists, type MatchAction, type PublicMatchState, type TeamList } from '@astrum/game'

const PROJECT_ID = process.env.GCLOUD_PROJECT ?? 'demo-astrum-online'

interface Client {
  app: FirebaseApp
  uid: string
  db: Firestore
  fns: Functions
}

async function makeClient(name: string): Promise<Client> {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT_ID, authDomain: `${PROJECT_ID}.firebaseapp.com` }, name)
  const auth = getAuth(app)
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  const db = getFirestore(app)
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
  const fns = getFunctions(app, 'us-central1')
  connectFunctionsEmulator(fns, '127.0.0.1', 5001)
  const cred = await signInAnonymously(auth)
  return { app, uid: cred.user.uid, db, fns }
}

const call = <T = Record<string, unknown>>(c: Client, name: string, data: unknown) =>
  httpsCallable(c.fns, name)(data).then((r) => r.data as T)

async function expectError(p: Promise<unknown>, code: string, message?: RegExp) {
  try {
    await p
  } catch (err) {
    expect((err as { code: string }).code).toBe(`functions/${code}`)
    if (message) expect((err as Error).message).toMatch(message)
    return
  }
  throw new Error(`expected functions/${code}`)
}

function withEpics(list: TeamList): TeamList {
  const ids = allEpics
    .filter((e) => !e.characterId || list.units.some((u) => u.characterId === e.characterId))
    .slice(0, 5)
    .map((e) => e.id)
  return { ...list, epicIds: ids }
}

let host: Client
let guest: Client
let stranger: Client
let gameId: string
let code: string

const dispatch = (c: Client, action: MatchAction | Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  call<{ version: number; seat: string }>(c, 'dispatch', { gameId, action, ...extra })

async function publicState(c: Client): Promise<PublicMatchState & { version: number }> {
  const snap = await getDoc(doc(c.db, 'games', gameId))
  return snap.data() as PublicMatchState & { version: number }
}

beforeAll(async () => {
  ;[host, guest, stranger] = await Promise.all([makeClient('host'), makeClient('guest'), makeClient('stranger')])
})

afterAll(async () => {
  await Promise.all([host, guest, stranger].filter(Boolean).map((c) => deleteApp(c.app)))
})

describe('online match through the emulators', () => {
  it('host creates a game and guest joins by code', async () => {
    const created = await call<{ gameId: string; code: string; seat: string }>(host, 'createGame', { name: 'Ann' })
    expect(created.seat).toBe('A')
    gameId = created.gameId
    code = created.code

    // The host reopening the link just gets the seat back.
    expect(await call(host, 'joinGame', { code })).toMatchObject({ gameId, seat: 'A' })
    const joined = await call(guest, 'joinGame', { code: code.toLowerCase(), name: 'Ben' })
    expect(joined).toMatchObject({ gameId, code, seat: 'B' })
    // Idempotent for the guest (page refresh).
    expect(await call(guest, 'joinGame', { code })).toMatchObject({ seat: 'B' })

    const pub = await publicState(guest)
    expect(pub.players.A).toMatchObject({ uid: host.uid, name: 'Ann' })
    expect(pub.players.B).toMatchObject({ uid: guest.uid, name: 'Ben' })
    expect(pub.version).toBe(2)
  })

  it('rejects a third player, unknown codes and strangers', async () => {
    await expectError(call(stranger, 'joinGame', { code }), 'failed-precondition', /full/)
    await expectError(call(stranger, 'joinGame', { code: 'ZZZZZZ' }), 'not-found')
    await expectError(dispatch(stranger, { type: 'setReady', seat: 'A', ready: true }), 'permission-denied')
    await expect(getDoc(doc(stranger.db, 'games', gameId))).rejects.toMatchObject({ code: 'permission-denied' })
  })

  it('assigns teams, starts and confirms setup through dispatch', async () => {
    const lists = sampleLists()
    // Opening roll: the higher roll is Player A, so the two clients may trade seats. The rest of
    // this file names Player A's client `host`, so swap the names if the guest won.
    const hostUid = host.uid
    for (let tries = 0; ; tries++) {
      await dispatch(host, { type: 'rollOpening', seat: 'A' })
      await dispatch(guest, { type: 'rollOpening', seat: 'B' })
      const { opening } = await publicState(host)
      if (opening?.rolls.A) break
      expect(tries).toBeLessThan(50)
    }
    if ((await publicState(host)).players.A.uid !== host.uid) [host, guest] = [guest, host]
    const starter = host.uid === hostUid ? host : guest
    const other = starter === host ? guest : host
    await expectError(dispatch(guest, { type: 'assignTeam', seat: 'A', list: lists.A }), 'failed-precondition', /own seat/)
    // undefined optional fields arrive as null over the callable wire format.
    await dispatch(host, { type: 'assignTeam', seat: 'A', list: { ...withEpics(lists.A), contentVersion: undefined } })
    await dispatch(guest, { type: 'assignTeam', seat: 'B', list: withEpics(lists.B) })
    await expectError(dispatch(other, { type: 'startMatch' }), 'failed-precondition', /host/)
    await dispatch(starter, { type: 'startMatch' })
    expect((await publicState(host)).status).toBe('setup')
    for (const [i, { x, y, entrance }] of DEFAULT_BUILDINGS.entries()) {
      const [placer, waiting] = i % 2 ? [guest, host] : [host, guest]
      const action = { type: 'placeBuilding', x, y, entrance } as const
      await expectError(dispatch(waiting, action), 'failed-precondition', /turn to place a building/)
      await dispatch(placer, action)
    }
    expect((await publicState(guest)).setupStep).toBe('terrain')
    await expectError(dispatch(guest, { type: 'finishTerrain' }), 'failed-precondition', /turn to place terrain/)
    await dispatch(host, { type: 'finishTerrain' })
    await dispatch(guest, { type: 'finishTerrain' })
    expect((await publicState(guest)).setupStep).toBe('objectives')
    // Control Point: B, A, B place objective tokens in buildings.
    await expectError(dispatch(host, { type: 'placeObjective', x: 8, y: 8 }), 'failed-precondition', /places the next/)
    await dispatch(guest, { type: 'placeObjective', x: 8, y: 8 })
    await dispatch(host, { type: 'placeObjective', x: 13, y: 8 })
    await dispatch(guest, { type: 'placeObjective', x: 8, y: 13 })
    expect((await publicState(guest)).setupStep).toBe('deploy')
    await expectError(dispatch(guest, { type: 'finishDeploy', seat: 'A' }), 'failed-precondition', /own seat/)
    await dispatch(host, { type: 'finishDeploy', seat: 'A' })
    await dispatch(guest, { type: 'finishDeploy', seat: 'B' })
    const pub = await publicState(guest)
    expect(pub.status).toBe('playing')
    expect(pub.epics.A).toMatchObject({ deckCount: 5, handCount: 0 })
    expect(pub.lists.A).toMatchObject({ epicCount: 5 })
    expect(pub.lists.A).not.toHaveProperty('epicIds')
  })

  it('keeps hidden cards private', async () => {
    await dispatch(host, { type: 'drawEpic', seat: 'A' })
    await dispatch(guest, { type: 'drawEpic', seat: 'B' })
    const mine = (await getDoc(doc(host.db, 'games', gameId, 'private', host.uid))).data()!
    expect(mine).toMatchObject({ seat: 'A' })
    expect(mine.hand).toHaveLength(1)
    expect(mine.deck).toHaveLength(4)
    await expect(getDoc(doc(host.db, 'games', gameId, 'private', guest.uid))).rejects.toMatchObject({
      code: 'permission-denied',
    })
    const theirs = (await getDoc(doc(guest.db, 'games', gameId, 'private', guest.uid))).data()!
    const json = JSON.stringify(await publicState(host))
    for (const id of [...mine.deck, ...mine.hand, ...theirs.deck, ...theirs.hand]) {
      expect(json).not.toContain(`"${id}"`)
    }
  })

  it('both seats take turns; the idle seat cannot act', async () => {
    for (let turn = 0; turn < 4; turn++) {
      const pub = await publicState(host)
      const active = pub.activeSeat === 'A' ? host : guest
      const idle = active === host ? guest : host
      const unit = pub.units.find((u) => u.seat === pub.activeSeat && !u.activated && !u.downed)!
      await expectError(dispatch(idle, { type: 'endActivation', unitId: unit.id }), 'failed-precondition', /turn/)
      // Step one square toward the centre, then end the activation.
      const dy = pub.activeSeat === 'A' ? 1 : -1
      await dispatch(active, { type: 'moveUnit', unitId: unit.id, x: unit.pos.x, y: unit.pos.y + dy })
      const moved = (await publicState(host)).units.find((u) => u.id === unit.id)!
      expect(moved.pos.y).toBe(unit.pos.y + dy)
      await dispatch(active, { type: 'endActivation', unitId: unit.id })
      expect((await publicState(guest)).activeSeat).not.toBe(pub.activeSeat)
    }
  })

  it('rejects malformed actions and stale versions', async () => {
    await expectError(dispatch(host, { type: 'moveUnit', unitId: 'x', x: 'far', y: 0 } as Record<string, unknown>), 'invalid-argument')
    await expectError(dispatch(host, { type: 'joinSeat', seat: 'B', uid: host.uid, name: 'x' }), 'permission-denied')
    await expectError(call(host, 'dispatch', { gameId: '../codes', action: { type: 'resolveRoll' } }), 'invalid-argument')
    const { version, activeSeat } = await publicState(host)
    const active = activeSeat === 'A' ? host : guest
    await expectError(dispatch(active, { type: 'drawEpic', seat: activeSeat }, { expectedVersion: version - 1 }), 'aborted')
    const ok = await dispatch(active, { type: 'drawEpic', seat: activeSeat }, { expectedVersion: version })
    expect(ok.version).toBe(version + 1)
  })

  it('a player can concede only for themselves, and cannot claim a win early', async () => {
    const pub = await publicState(host)
    const idleSeat = pub.activeSeat === 'A' ? 'B' : 'A'
    const [active, idle] = pub.activeSeat === 'A' ? [host, guest] : [guest, host]
    expect(pub.lastActionAt).toBeGreaterThan(Date.now() - 60_000)
    await expectError(dispatch(idle, { type: 'claimWin', seat: idleSeat }), 'failed-precondition', /still has time/)
    await expectError(dispatch(idle, { type: 'concede', seat: pub.activeSeat }), 'failed-precondition', /own seat/)
    await dispatch(idle, { type: 'concede', seat: idleSeat })
    expect(await publicState(active)).toMatchObject({ status: 'finished', winner: pub.activeSeat, endReason: 'concede' })
    await expectError(dispatch(active, { type: 'concede', seat: pub.activeSeat }), 'failed-precondition', /over/)
  })

  it('removed callables are gone', async () => {
    await expect(call(host, 'rollDice', { gameId })).rejects.toBeTruthy()
  })
})
