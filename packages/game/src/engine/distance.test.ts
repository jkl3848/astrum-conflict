import { describe, expect, it } from 'vitest'
import { buildingWallKeys, entranceCell, type BoardBuilding } from '../match/board.js'
import { distance, hasLineOfSight, reachableSquares, stepCrossesWall, type BoardBlockers } from './distance.js'
import type { GameConstants } from '../types.js'

const constants = { diagonalAlternating: true } as GameConstants

function blockers(terrain: string[] = [], walls: string[] = []): BoardBlockers {
  return {
    blocked: new Set(),
    enemy: new Set(),
    ally: new Set(),
    terrain: new Set(terrain),
    walls: new Set(walls),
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

describe('building walls', () => {
  // 3x3 building covering x 8..10, y 8..10 with its doorway on the south side at (9,10).
  const b: BoardBuilding = { id: 'b1', x: 8, y: 8, w: 3, h: 3, entrance: 'S' }
  const walls = buildingWallKeys(b)
  const wallSet = new Set(walls)

  it('surrounds the footprint except one doorway segment', () => {
    expect(entranceCell(b)).toEqual({ x: 9, y: 10 })
    expect(walls).toHaveLength(11)
    expect(wallSet.has('h:9,11')).toBe(false) // the doorway
    expect(wallSet.has('h:8,11')).toBe(true)
  })

  it('blocks straight and diagonal steps across walls, allows the doorway', () => {
    expect(stepCrossesWall({ x: 9, y: 7 }, { x: 9, y: 8 }, wallSet)).toBe(true) // north wall
    expect(stepCrossesWall({ x: 7, y: 9 }, { x: 8, y: 9 }, wallSet)).toBe(true) // west wall
    expect(stepCrossesWall({ x: 9, y: 11 }, { x: 9, y: 10 }, wallSet)).toBe(false) // doorway
    expect(stepCrossesWall({ x: 8, y: 11 }, { x: 9, y: 10 }, wallSet)).toBe(true) // no angling in
    expect(stepCrossesWall({ x: 9, y: 9 }, { x: 10, y: 10 }, wallSet)).toBe(false) // inside is open
  })

  it('movement reaches the interior only through the doorway', () => {
    const reach = reachableSquares({
      from: { x: 9, y: 7 },
      budget: 20,
      mapSize: 24,
      hasFlight: false,
      blockers: blockers([], walls),
      constants,
    })
    // Straight down would be 1; instead walk around the building and in through the door.
    const outside = reach.get('9,11')!
    expect(outside).toBeGreaterThan(6)
    expect(reach.get('9,10')).toBe(outside + 1)
    expect(reach.get('9,8')).toBe(outside + 3)
    const short = reachableSquares({
      from: { x: 9, y: 7 },
      budget: 2,
      mapSize: 24,
      hasFlight: false,
      blockers: blockers([], walls),
      constants,
    })
    expect(short.has('9,8')).toBe(false)
  })

  it('Line of Sight is blocked by walls but passes through the doorway', () => {
    const bl = blockers([], walls)
    expect(hasLineOfSight({ x: 9, y: 5 }, { x: 9, y: 9 }, bl)).toBe(false)
    expect(hasLineOfSight({ x: 9, y: 14 }, { x: 9, y: 8 }, bl)).toBe(true)
    expect(hasLineOfSight({ x: 5, y: 9 }, { x: 14, y: 9 }, bl)).toBe(false) // straight through both side walls
    expect(hasLineOfSight({ x: 8, y: 8 }, { x: 10, y: 10 }, bl)).toBe(true) // inside
    expect(hasLineOfSight({ x: 5, y: 5 }, { x: 7, y: 7 }, bl)).toBe(true) // outside, clear
  })
})
