import { describe, expect, it } from 'vitest'
import { DEFAULT_BUILDINGS, allEpics, sampleLists, type SeatId, type TeamList } from '@astrum/game'
import {
  GAME_META_KEYS,
  MAX_LOG_ENTRIES,
  cryptoRng,
  eventsForSeat,
  joinMatch,
  newOnlineMatch,
  runDispatch,
  type LoadedMatch,
  type MatchWrite,
  type ServerDeps,
} from '../../src/match'

const HOST = 'host-uid'
const GUEST = 'guest-uid'
const STRANGER = 'stranger-uid'

function deps(seed = 11): ServerDeps {
  let a = seed
  return {
    rng: () => {
      a = (a * 16807) % 2147483647
      return (a - 1) / 2147483646
    },
    now: () => 1000,
  }
}

/** In-memory stand-in for the Firestore docs the callables read and write. */
class FakeStore {
  game: Record<string, unknown> = {}
  privates: Record<string, unknown> = {}

  apply(write: MatchWrite) {
    this.game = { ...this.game, ...JSON.parse(JSON.stringify(write.public)), version: write.version }
    for (const [uid, p] of Object.entries(write.privates)) this.privates[uid] = JSON.parse(JSON.stringify(p))
  }

  loaded(): LoadedMatch {
    const players = this.game.players as Record<SeatId, { uid: string | null }>
    const privates: LoadedMatch['privates'] = {}
    for (const seat of ['A', 'B'] as const) {
      const uid = players[seat].uid
      if (uid) privates[seat] = (this.privates[uid] as never) ?? null
    }
    return { game: { ...this.game, createdAt: 'ts', expiresAt: 'ts' }, privates }
  }

  dispatch(uid: string, action: unknown, extra: Record<string, unknown> = {}) {
    const { rng, ...rest } = extra as { rng?: () => number }
    const out = runDispatch(this.loaded(), uid, { gameId: 'g1', action, ...rest }, { ...deps(), ...(rng ? { rng } : {}) })
    this.apply(out.write)
    return out
  }
}

function withEpics(list: TeamList): TeamList {
  const ids = allEpics
    .filter((e) => !e.characterId || list.units.some((u) => u.characterId === e.characterId))
    .slice(0, 5)
    .map((e) => e.id)
  return { ...list, epicIds: ids }
}

function lobbyWithGuest(): FakeStore {
  const store = new FakeStore()
  store.apply(newOnlineMatch({ gameId: 'g1', code: 'ABCDEF', uid: HOST, name: 'Ann', now: 0 }))
  const join = joinMatch(store.loaded(), GUEST, 'Ben', deps())
  store.apply(join.write!)
  return store
}

/** A lobby whose opening roll is done; the host is Player A unless the guest rolls higher. */
function rolledLobby(host = 0.9, guest = 0.1): FakeStore {
  const store = lobbyWithGuest()
  store.dispatch(HOST, { type: 'rollOpening', seat: 'A' }, { rng: () => host })
  store.dispatch(GUEST, { type: 'rollOpening', seat: 'B' }, { rng: () => guest })
  return store
}

function playingStore(): FakeStore {
  const store = rolledLobby()
  const lists = sampleLists()
  store.dispatch(HOST, { type: 'assignTeam', seat: 'A', list: withEpics(lists.A) })
  store.dispatch(GUEST, { type: 'assignTeam', seat: 'B', list: withEpics(lists.B) })
  store.dispatch(HOST, { type: 'startMatch' })
  DEFAULT_BUILDINGS.forEach(({ x, y, entrance }, i) =>
    store.dispatch(i % 2 ? GUEST : HOST, { type: 'placeBuilding', x, y, entrance }),
  )
  store.dispatch(HOST, { type: 'finishTerrain' })
  store.dispatch(GUEST, { type: 'finishTerrain' })
  // Control Point: B, A, B place objective tokens in buildings.
  store.dispatch(GUEST, { type: 'placeObjective', x: 8, y: 8 })
  store.dispatch(HOST, { type: 'placeObjective', x: 13, y: 8 })
  store.dispatch(GUEST, { type: 'placeObjective', x: 8, y: 13 })
  store.dispatch(HOST, { type: 'finishDeploy', seat: 'A' })
  store.dispatch(GUEST, { type: 'finishDeploy', seat: 'B' })
  return store
}

function expectCode(fn: () => unknown, code: string, message?: RegExp) {
  try {
    fn()
  } catch (err) {
    expect((err as { code?: string }).code).toBe(code)
    if (message) expect((err as Error).message).toMatch(message)
    return
  }
  throw new Error(`expected ${code}`)
}

describe('newOnlineMatch / joinMatch', () => {
  it('creates an online lobby with the caller as host', () => {
    const w = newOnlineMatch({ gameId: 'g1', code: 'ABCDEF', uid: HOST, name: 'Ann', now: 0 })
    expect(w.version).toBe(1)
    expect(w.public).toMatchObject({ id: 'g1', code: 'ABCDEF', status: 'lobby', playMode: 'online' })
    expect(w.public.players.A).toMatchObject({ uid: HOST, name: 'Ann' })
    expect(w.public.players.B.uid).toBeNull()
    expect(Object.keys(w.privates)).toEqual([HOST])
    for (const k of GAME_META_KEYS) expect(w.public).not.toHaveProperty(k)
  })

  it('seats the guest as B and is idempotent for seated players', () => {
    const store = lobbyWithGuest()
    expect(store.game.version).toBe(2)
    expect((store.game.players as Record<string, { uid: string }>).B).toMatchObject({ uid: GUEST, name: 'Ben' })
    expect(store.privates[GUEST]).toMatchObject({ seat: 'B', deck: [], hand: [] })
    expect(joinMatch(store.loaded(), GUEST, 'Ben')).toEqual({ seat: 'B', write: null })
    expect(joinMatch(store.loaded(), HOST, 'Ann')).toEqual({ seat: 'A', write: null })
  })

  it('rejects a third player and joins after the match started', () => {
    const store = lobbyWithGuest()
    expectCode(() => joinMatch(store.loaded(), STRANGER, 'Cy'), 'failed-precondition', /full/)
    const solo = new FakeStore()
    solo.apply(newOnlineMatch({ gameId: 'g1', code: 'ABCDEF', uid: HOST, name: 'Ann', now: 0 }))
    solo.game.status = 'playing'
    expectCode(() => joinMatch(solo.loaded(), STRANGER, 'Cy'), 'failed-precondition', /started/)
  })

  it('refuses legacy game docs', () => {
    const legacy: LoadedMatch = { game: { code: 'ABCDEF', status: 'lobby', players: { A: { uid: HOST }, B: { uid: null } } }, privates: {} }
    expectCode(() => joinMatch(legacy, GUEST, 'Ben'), 'failed-precondition', /older version/)
  })
})

describe('runDispatch', () => {
  it('plays a lobby through setup into the match', () => {
    const store = playingStore()
    expect(store.game.status).toBe('playing')
    expect(store.game.version).toBe(18) // 7 lobby writes + 4 buildings + 2 terrain passes + 3 objective placements + 2 deploy
    expect((store.game.epics as Record<string, unknown>).A).toMatchObject({ deckCount: 5, handCount: 0 })
    expect((store.privates[HOST] as { deck: string[] }).deck).toHaveLength(5)
  })

  it('a higher roll by the guest swaps the seats, and each private doc follows its owner', () => {
    const store = rolledLobby(0.1, 0.9)
    expect(store.game).toMatchObject({ hostSeat: 'B', players: { A: { uid: GUEST }, B: { uid: HOST } } })
    expect(store.privates[GUEST]).toMatchObject({ seat: 'A' })
    expect(store.privates[HOST]).toMatchObject({ seat: 'B' })
    expect(joinMatch(store.loaded(), HOST, 'Ann')).toEqual({ seat: 'B', write: null })
    const lists = sampleLists()
    store.dispatch(GUEST, { type: 'assignTeam', seat: 'A', list: withEpics(lists.A) })
    store.dispatch(HOST, { type: 'assignTeam', seat: 'B', list: withEpics(lists.B) })
    expectCode(() => store.dispatch(GUEST, { type: 'startMatch' }), 'failed-precondition', /host/)
    store.dispatch(HOST, { type: 'startMatch' })
    expect(store.game.status).toBe('setup')
    expect((store.privates[GUEST] as { listEpicIds: string[] }).listEpicIds).toEqual(withEpics(lists.A).epicIds)
  })

  it('never writes hidden cards to the public doc', () => {
    const store = playingStore()
    store.dispatch(HOST, { type: 'drawEpic', seat: 'A' })
    store.dispatch(GUEST, { type: 'drawEpic', seat: 'B' })
    const hostPriv = store.privates[HOST] as { deck: string[]; hand: string[] }
    const guestPriv = store.privates[GUEST] as { deck: string[]; hand: string[] }
    expect(hostPriv.hand).toHaveLength(1)
    const json = JSON.stringify(store.game)
    for (const id of [...hostPriv.deck, ...hostPriv.hand, ...guestPriv.deck, ...guestPriv.hand]) {
      expect(json).not.toContain(`"${id}"`)
    }
  })

  it('returns the caller their own drawn card but blanks the opponent card', () => {
    const store = playingStore()
    const out = store.dispatch(GUEST, { type: 'drawEpic', seat: 'B' })
    const drawn = out.events.find((e) => e.type === 'epicDrawn') as { seat: string; cardId: string }
    expect(drawn.seat).toBe('B')
    expect(drawn.cardId).not.toBe('')
    expect(eventsForSeat([{ type: 'epicDrawn', seat: 'B', cardId: 'secret' }], 'A')).toEqual([
      { type: 'epicDrawn', seat: 'B', cardId: '' },
    ])
  })

  it('enforces turn order by the authenticated seat', () => {
    const store = playingStore()
    const activeUid = store.game.activeSeat === 'A' ? HOST : GUEST
    const idleUid = activeUid === HOST ? GUEST : HOST
    const seat = store.game.activeSeat as SeatId
    const unit = (store.game.units as { id: string; seat: string }[]).find((u) => u.seat === seat)!
    expectCode(() => store.dispatch(idleUid, { type: 'endActivation', unitId: unit.id }), 'failed-precondition', /turn/)
    const out = store.dispatch(activeUid, { type: 'endActivation', unitId: unit.id })
    expect(out.seat).toBe(seat)
    expect(store.game.activeSeat).not.toBe(seat)
  })

  it('rejects strangers, malformed actions and server-only actions', () => {
    const store = lobbyWithGuest()
    expectCode(() => store.dispatch(STRANGER, { type: 'setReady', seat: 'A', ready: true }), 'permission-denied')
    expectCode(() => store.dispatch(HOST, { type: 'moveUnit', unitId: 'x', x: 'far', y: 1 }), 'invalid-argument')
    expectCode(() => store.dispatch(HOST, undefined), 'invalid-argument')
    expectCode(() => store.dispatch(HOST, { type: 'joinSeat', seat: 'B', uid: HOST, name: 'x' }), 'permission-denied')
    expectCode(() => store.dispatch(HOST, { type: 'setPlayMode', playMode: 'local' }), 'permission-denied')
    expectCode(() => store.dispatch(HOST, { type: 'quickStart' }), 'permission-denied')
    expectCode(() => store.dispatch(GUEST, { type: 'assignTeam', seat: 'A', list: sampleLists().A }), 'failed-precondition', /own seat/)
    expectCode(() => store.dispatch(GUEST, { type: 'startMatch' }), 'failed-precondition', /host/)
  })

  it('rejects illegal team lists before they reach the reducer', () => {
    const store = rolledLobby()
    const bad = { ...sampleLists().A, units: [{ characterId: 'nobody', upgradeIds: [] }] }
    expectCode(() => store.dispatch(HOST, { type: 'assignTeam', seat: 'A', list: bad }), 'failed-precondition', /Unknown character/)
  })

  it('supports optimistic concurrency with expectedVersion', () => {
    const store = lobbyWithGuest()
    const v = store.game.version as number
    expectCode(
      () => store.dispatch(HOST, { type: 'setReady', seat: 'A', ready: true }, { expectedVersion: v - 1 }),
      'aborted',
    )
    expectCode(
      () => store.dispatch(HOST, { type: 'setReady', seat: 'A', ready: true }, { expectedVersion: 'x' }),
      'invalid-argument',
    )
    const out = store.dispatch(HOST, { type: 'setReady', seat: 'A', ready: true }, { expectedVersion: v })
    expect(out.write.version).toBe(v + 1)
  })

  it('detects private docs out of sync', () => {
    const store = playingStore()
    ;(store.privates[GUEST] as { deck: string[] }).deck.pop()
    expectCode(() => store.dispatch(HOST, { type: 'drawEpic', seat: 'A' }), 'data-loss')
  })

  it('only rewrites private docs that changed', () => {
    const store = playingStore()
    const out = store.dispatch(HOST, { type: 'drawEpic', seat: 'A' })
    expect(Object.keys(out.write.privates)).toEqual([HOST])
  })

  it('caps the stored log', () => {
    const store = rolledLobby()
    let out
    for (let i = 0; i < MAX_LOG_ENTRIES + 5; i++) {
      out = store.dispatch(HOST, { type: 'setFaction', seat: 'A', faction: i % 2 ? 'heroes' : 'villains' })
      store.dispatch(HOST, { type: 'assignTeam', seat: 'A', list: i % 2 ? sampleLists().A : sampleLists().B })
    }
    expect((store.game.log as unknown[]).length).toBeLessThanOrEqual(MAX_LOG_ENTRIES)
    expect(out).toBeTruthy()
  })
})

describe('cryptoRng', () => {
  it('returns values in [0, 1)', () => {
    for (let i = 0; i < 1000; i++) {
      const v = cryptoRng()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
})
