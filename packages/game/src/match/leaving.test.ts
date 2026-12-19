import { describe, expect, it } from 'vitest'
import type { MatchAction } from './actions.js'
import { DEFAULT_BUILDINGS, otherSeat, type SeatId } from './board.js'
import { applyAction } from './reducer.js'
import { claimWinAt, waitingSeat } from './selectors.js'
import { sampleLists } from './setup.js'
import { ABANDON_MS, createMatchState, type MatchState } from './state.js'
import { ONLINE_CLIENT_ACTIONS, parseMatchAction } from './validate.js'

const run = (s: MatchState, action: MatchAction, now = 0, actor: SeatId | null = null, roll = 0.5) =>
  applyAction(s, action, { rng: () => roll, now: () => now, actor })
function ok(s: MatchState, action: MatchAction, now = 0, actor: SeatId | null = null, roll = 0.5): MatchState {
  const res = run(s, action, now, actor, roll)
  if (!res.ok) throw new Error(`${action.type} rejected: ${res.error}`)
  return res.state
}

function lobby(): MatchState {
  const lists = sampleLists()
  let s = createMatchState({ code: 'TEST01', hostName: 'Ann', now: 0, playMode: 'online' })
  s = { ...s, players: { A: { ...s.players.A, uid: 'a' }, B: { ...s.players.B, uid: 'b', name: 'Bo' } } }
  s = ok(s, { type: 'rollOpening', seat: 'A' }, 0, null, 0.9)
  s = ok(s, { type: 'rollOpening', seat: 'B' }, 0, null, 0.1)
  s = ok(s, { type: 'assignTeam', seat: 'A', list: lists.A })
  return ok(s, { type: 'assignTeam', seat: 'B', list: lists.B })
}
const setup = () => ok(lobby(), { type: 'startMatch' })
function deploying(): MatchState {
  let s = setup()
  for (const b of DEFAULT_BUILDINGS) s = ok(s, { type: 'placeBuilding', x: b.x, y: b.y, entrance: b.entrance })
  s = ok(s, { type: 'finishTerrain' })
  s = ok(s, { type: 'finishTerrain' })
  for (const [x, y] of [[8, 8], [13, 8], [8, 13]]) s = ok(s, { type: 'placeObjective', x, y })
  return s
}
function playing(): MatchState {
  return ok(ok(deploying(), { type: 'finishDeploy', seat: 'A' }), { type: 'finishDeploy', seat: 'B' })
}

describe('conceding', () => {
  it('ends the match in the other player’s favour, whatever the score', () => {
    const s = { ...playing(), scores: { A: 500, B: 0 } }
    const res = run(s, { type: 'concede', seat: 'A' }, 0, 'A')
    expect(res.ok).toBe(true)
    expect(res.state).toMatchObject({ status: 'finished', winner: 'B', endReason: 'concede', scores: { A: 500, B: 0 } })
    expect(res.state.log[0].text).toContain('Ann conceded')
    expect(res.events).toContainEqual(expect.objectContaining({ type: 'matchFinished', winner: 'B', reason: 'concede' }))
  })
  it('works during setup and on the other player’s turn', () => {
    expect(ok(setup(), { type: 'concede', seat: 'B' }, 0, 'B').winner).toBe('A')
    const s = playing()
    expect(ok(s, { type: 'concede', seat: otherSeat(s.activeSeat) }, 0, otherSeat(s.activeSeat)).winner).toBe(s.activeSeat)
  })
  it('works while a decision is waiting, and leaves nothing waiting', () => {
    const s = playing()
    const id = s.units.find((u) => u.seat === 'B')!.id
    s.reactions = [{ kind: 'move', unitId: id, upgradeId: 'reposition', spaces: 2 }]
    s.epicMoves = { cardId: 'forward', spaces: 1, unitIds: [id] }
    const done = ok(s, { type: 'concede', seat: 'A' }, 0, 'A')
    expect(done.reactions).toBeUndefined()
    expect(done.epicMoves).toBeNull()
    expect(run(done, { type: 'concede', seat: 'B' }, 0, 'B')).toMatchObject({ ok: false, error: 'The match is over.' })
  })
  it('is refused for the other seat and in the lobby', () => {
    expect(run(playing(), { type: 'concede', seat: 'B' }, 0, 'A').ok).toBe(false)
    expect(run(lobby(), { type: 'concede', seat: 'A' }, 0, 'A').ok).toBe(false)
  })
})

describe('claiming an abandoned match', () => {
  it('needs the other player to have kept the match waiting long enough', () => {
    const s = { ...playing(), lastActionAt: 1000 }
    const seat = otherSeat(s.activeSeat)
    expect(claimWinAt(s, seat)).toBe(1000 + ABANDON_MS)
    expect(run(s, { type: 'claimWin', seat }, 1000 + ABANDON_MS - 1, seat).ok).toBe(false)
    expect(ok(s, { type: 'claimWin', seat }, 1000 + ABANDON_MS, seat)).toMatchObject({ winner: seat, endReason: 'abandoned' })
  })
  it('is refused to the player everyone is waiting for, to the wrong seat, and locally', () => {
    const s = { ...playing(), lastActionAt: 0 }
    const [idle, other] = [s.activeSeat, otherSeat(s.activeSeat)]
    expect(run(s, { type: 'claimWin', seat: idle }, ABANDON_MS * 2, idle).ok).toBe(false)
    expect(run(s, { type: 'claimWin', seat: other }, ABANDON_MS * 2, idle).ok).toBe(false)
    expect(run({ ...s, playMode: 'local' }, { type: 'claimWin', seat: other }, ABANDON_MS * 2).ok).toBe(false)
  })
  it('restarts the clock on every action', () => {
    const s = ok(playing(), { type: 'drawEpic', seat: 'A' }, 5000)
    expect(s.lastActionAt).toBe(5000)
  })
  it('waits for whoever has the decision', () => {
    const s = playing()
    const [idle, other] = [s.activeSeat, otherSeat(s.activeSeat)]
    expect(waitingSeat(s)).toBe(idle)
    const defender = s.units.find((u) => u.seat === other)!.id
    expect(waitingSeat({ ...s, reactions: [{ kind: 'move', unitId: defender, upgradeId: 'reposition', spaces: 2 }] })).toBe(other)
    expect(waitingSeat(lobby())).toBeNull()
    expect(waitingSeat(setup())).toBe(setup().setupSeat)
  })
  it('waits for nobody while both players deploy, then for the one still deploying', () => {
    expect(waitingSeat(deploying())).toBeNull()
    expect(waitingSeat(ok(deploying(), { type: 'finishDeploy', seat: 'A' }))).toBe('B')
  })
})

it('both actions are allowed online', () => {
  for (const type of ['concede', 'claimWin'] as const) {
    expect(parseMatchAction({ type, seat: 'A' }).ok).toBe(true)
    expect(ONLINE_CLIENT_ACTIONS).toContain(type)
  }
})
