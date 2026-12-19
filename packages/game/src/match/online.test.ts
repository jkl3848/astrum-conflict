import { DEFAULT_BUILDINGS } from './board.js'
import { describe, expect, it } from 'vitest'
import { allEpics } from '../content/bundle.js'
import { applyAction, type MatchContext } from './reducer.js'
import { HIDDEN_CARD, mergeMatchState, mergeMismatch, splitMatchState, viewMatchState } from './online.js'
import { sampleLists } from './setup.js'
import { createMatchState, type MatchState } from './state.js'
import type { MatchAction } from './actions.js'
import type { TeamList } from '../types.js'

function ctx(seed = 7): MatchContext {
  let a = seed
  return {
    rng: () => {
      a = (a * 16807) % 2147483647
      return (a - 1) / 2147483646
    },
    now: () => 1,
    actor: null,
  }
}

function ok(s: MatchState, action: MatchAction): MatchState {
  const r = applyAction(s, action, ctx())
  if (!r.ok) throw new Error(r.error)
  return r.state
}

/** Lists with explicit epic decks so ids are real and known. */
function listsWithEpics(): { A: TeamList; B: TeamList } {
  const { A, B } = sampleLists()
  const pick = (l: TeamList) =>
    allEpics
      .filter((e) => !e.characterId || l.units.some((u) => u.characterId === e.characterId))
      .slice(0, 5)
      .map((e) => e.id)
  return { A: { ...A, epicIds: pick(A) }, B: { ...B, epicIds: pick(B) } }
}

function playingWithHands(): MatchState {
  const lists = listsWithEpics()
  let s = createMatchState({ code: 'ONLN01', playMode: 'online', now: 0 })
  s = ok(s, { type: 'joinSeat', seat: 'B', uid: 'u-b', name: 'Bob' })
  s = { ...s, opening: null }
  s = ok(s, { type: 'assignTeam', seat: 'A', list: lists.A })
  s = ok(s, { type: 'assignTeam', seat: 'B', list: lists.B })
  s = ok(s, { type: 'startMatch' })
  for (const { x, y, entrance } of DEFAULT_BUILDINGS) s = ok(s, { type: 'placeBuilding', x, y, entrance })
  s = ok(s, { type: 'finishTerrain' })
  s = ok(s, { type: 'finishTerrain' })
  // Control Point: B, A, B place objective tokens in buildings.
  for (const [x, y] of [[8, 8], [13, 8], [8, 13]]) s = ok(s, { type: 'placeObjective', x, y })
  s = ok(s, { type: 'finishDeploy', seat: 'A' })
  s = ok(s, { type: 'finishDeploy', seat: 'B' })
  s = ok(s, { type: 'drawEpic', seat: 'A' })
  s = ok(s, { type: 'drawEpic', seat: 'B' })
  s = ok(s, { type: 'drawEpic', seat: 'B' })
  return s
}

describe('online hidden-information split', () => {
  it('round-trips losslessly', () => {
    const s = playingWithHands()
    const { public: pub, private: priv } = splitMatchState(s)
    expect(mergeMatchState(pub, priv)).toEqual(s)
    expect(mergeMismatch(pub, priv)).toBeNull()
  })

  it('the public doc contains no hidden card ids', () => {
    const s = playingWithHands()
    const hidden = [...s.epics.A.deck, ...s.epics.A.hand, ...s.epics.B.deck, ...s.epics.B.hand]
    expect(s.epics.A.hand).toHaveLength(1)
    expect(s.epics.B.hand).toHaveLength(2)
    expect(hidden.length).toBeGreaterThan(5)
    const json = JSON.stringify(splitMatchState(s).public)
    for (const id of new Set([...hidden, ...s.lists.A!.epicIds, ...s.lists.B!.epicIds])) {
      expect(json).not.toContain(`"${id}"`)
    }
    const pub = splitMatchState(s).public
    expect(pub.epics.A).toEqual({ deckCount: 4, handCount: 1, discard: [] })
    expect(pub.epics.B).toMatchObject({ deckCount: 3, handCount: 2 })
    expect(pub.lists.A).toMatchObject({ epicCount: 5 })
    expect(pub.lists.A).not.toHaveProperty('epicIds')
  })

  it('each private doc holds only its own seat', () => {
    const s = playingWithHands()
    const { private: priv } = splitMatchState(s)
    expect(priv.A).toEqual({ seat: 'A', deck: s.epics.A.deck, hand: s.epics.A.hand, listEpicIds: s.lists.A!.epicIds })
    const aJson = JSON.stringify(priv.A)
    for (const id of s.epics.B.hand) {
      if (!s.lists.A!.epicIds.includes(id)) expect(aJson).not.toContain(id)
    }
  })

  it('detects private docs that are out of sync with the public counts', () => {
    const s = playingWithHands()
    const { public: pub, private: priv } = splitMatchState(s)
    expect(mergeMismatch(pub, { A: priv.A, B: null })).toMatch(/seat B/)
    expect(mergeMismatch(pub, { A: { ...priv.A, hand: [] }, B: priv.B })).toMatch(/seat A/)
  })

  it('a lobby without seat B merges with an empty B', () => {
    const s = createMatchState({ code: 'ONLN02', playMode: 'online', now: 0 })
    const { public: pub, private: priv } = splitMatchState(s)
    expect(mergeMatchState(pub, { A: priv.A })).toEqual(s)
  })

  it('the client view shows own cards and placeholders for the opponent', () => {
    const s = playingWithHands()
    const { public: pub, private: priv } = splitMatchState(s)
    const view = viewMatchState(pub, priv.B, 'B')
    expect(view.epics.B).toEqual(s.epics.B)
    expect(view.epics.A.hand).toEqual([HIDDEN_CARD])
    expect(view.epics.A.deck).toHaveLength(4)
    expect(view.lists.A!.epicIds.every((id) => id === HIDDEN_CARD)).toBe(true)
    expect(view.lists.B).toEqual(s.lists.B)
  })
})
