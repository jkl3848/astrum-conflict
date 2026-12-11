import { describe, expect, it } from 'vitest'
import { distance, reachableSquares, type BoardBlockers } from './distance.js'
import type { GameConstants } from '../types.js'

const constants = { diagonalAlternating: true } as GameConstants

function blockers(terrain: string[] = []): BoardBlockers {
  return {
    blocked: new Set(),
    enemy: new Set(),
    ally: new Set(),
    terrain: new Set(terrain),
    buildingWall: new Set(),
    entrance: new Set(),
    elevation: new Map(),
  }
}

describe('reachableSquares', () => {
  it('matches the closed-form distance on an open board', () => {
    const from = { x: 3, y: 3 }
    const reach = reachableSquares({ from, budget: 30, mapSize: 10, hasFlight: false, blockers: blockers(), constants })
    for (let x = 0; x < 10; x++) {
      for (let y = 0; y < 10; y++) {
        expect(reach.get(`${x},${y}`)).toBe(distance(from, { x, y }))
      }
    }
  })

  it('does not prune a same-cost path with a better diagonal parity', () => {
    // Found by fuzzing the previous cell-keyed Dijkstra: around these obstacles the search
    // first reached an intermediate square with an odd diagonal count (next diagonal costs
    // 2) and discarded the equally cheap even-parity path, so (1,0) looked unreachable
    // with 8 movement although 2 straight + 4 diagonal steps (1+2+1+2) cost exactly 8.
    const reach = reachableSquares({
      from: { x: 5, y: 6 },
      budget: 8,
      mapSize: 7,
      hasFlight: false,
      blockers: blockers(['1,1', '3,4', '4,4', '5,5']),
      constants,
    })
    expect(reach.get('1,0')).toBe(8)
  })

  it('never reports a cost cheaper than the unobstructed distance', () => {
    const from = { x: 5, y: 6 }
    const reach = reachableSquares({
      from,
      budget: 12,
      mapSize: 7,
      hasFlight: false,
      blockers: blockers(['1,1', '3,4', '4,4', '5,5']),
      constants,
    })
    for (const [k, cost] of reach) {
      const [x, y] = k.split(',').map(Number)
      expect(cost).toBeGreaterThanOrEqual(distance(from, { x, y }))
    }
  })
})
