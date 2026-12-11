import type { GameConstants, Pos } from '../types.js'

/** Alternating diagonal cost: 1st = 1, 2nd = 2, 3rd = 1, ... */
export function distance(a: Pos, b: Pos, alternatingDiagonal = true): number {
  const dx = Math.abs(a.x - b.x)
  const dy = Math.abs(a.y - b.y)
  if (!alternatingDiagonal) return Math.max(dx, dy)
  const ortho = Math.abs(dx - dy)
  const diags = Math.min(dx, dy)
  let cost = ortho
  for (let i = 0; i < diags; i++) {
    cost += i % 2 === 0 ? 1 : 2
  }
  return cost
}

export function inRange(
  a: Pos,
  b: Pos,
  min: number,
  max: number,
  alternatingDiagonal = true,
): boolean {
  const d = distance(a, b, alternatingDiagonal)
  return d >= min && d <= max
}

export interface BoardBlockers {
  blocked: Set<string> // "x,y"
  enemy: Set<string>
  ally: Set<string>
  terrain: Set<string>
  /**
   * Wall segments on the grid lines between squares (see `wallKey`). Building walls are
   * thin walls on the edge of the footprint, so squares inside a building are walkable;
   * the walls stop movement and Line of Sight from crossing that edge.
   */
  walls: Set<string>
  elevation: Map<string, number>
}

/**
 * Key for a unit-length wall segment on the grid lines. Square (x, y) covers
 * [x, x+1] x [y, y+1]. `v` segments run from (x, y) to (x, y+1) (between squares x-1 and x);
 * `h` segments run from (x, y) to (x+1, y) (between squares y-1 and y).
 */
export function wallKey(dir: 'v' | 'h', x: number, y: number): string {
  return `${dir}:${x},${y}`
}

/**
 * Whether a single king-move step from `a` to adjacent `b` crosses a wall. A diagonal step
 * passes through the shared corner, so it is blocked by any wall touching that corner
 * (no cutting around the end of a wall or through a doorway at an angle).
 */
export function stepCrossesWall(a: Pos, b: Pos, walls: Set<string>): boolean {
  if (!walls.size) return false
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (dx !== 0 && dy !== 0) {
    const cx = Math.max(a.x, b.x)
    const cy = Math.max(a.y, b.y)
    return (
      walls.has(wallKey('v', cx, cy - 1)) ||
      walls.has(wallKey('v', cx, cy)) ||
      walls.has(wallKey('h', cx - 1, cy)) ||
      walls.has(wallKey('h', cx, cy))
    )
  }
  if (dx !== 0) return walls.has(wallKey('v', Math.max(a.x, b.x), a.y))
  return walls.has(wallKey('h', a.x, Math.max(a.y, b.y)))
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

/** Closed segment intersection (touching counts). */
function segmentsTouch(
  p1x: number, p1y: number, p2x: number, p2y: number,
  q1x: number, q1y: number, q2x: number, q2y: number,
): boolean {
  const d1 = cross(q1x, q1y, q2x, q2y, p1x, p1y)
  const d2 = cross(q1x, q1y, q2x, q2y, p2x, p2y)
  const d3 = cross(p1x, p1y, p2x, p2y, q1x, q1y)
  const d4 = cross(p1x, p1y, p2x, p2y, q2x, q2y)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  const on = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    Math.min(ax, bx) <= cx && cx <= Math.max(ax, bx) && Math.min(ay, by) <= cy && cy <= Math.max(ay, by)
  if (d1 === 0 && on(q1x, q1y, q2x, q2y, p1x, p1y)) return true
  if (d2 === 0 && on(q1x, q1y, q2x, q2y, p2x, p2y)) return true
  if (d3 === 0 && on(p1x, p1y, p2x, p2y, q1x, q1y)) return true
  if (d4 === 0 && on(p1x, p1y, p2x, p2y, q2x, q2y)) return true
  return false
}

/** Whether the straight line between the centers of two squares touches any wall segment. */
export function lineCrossesWall(a: Pos, b: Pos, walls: Set<string>): boolean {
  const ax = a.x + 0.5
  const ay = a.y + 0.5
  const bx = b.x + 0.5
  const by = b.y + 0.5
  for (const w of walls) {
    const [dir, rest] = w.split(':')
    const [x, y] = rest.split(',').map(Number)
    const x2 = dir === 'v' ? x : x + 1
    const y2 = dir === 'v' ? y + 1 : y
    if (segmentsTouch(ax, ay, bx, by, x, y, x2, y2)) return true
  }
  return false
}

function key(x: number, y: number): string {
  return `${x},${y}`
}

export function neighbors(x: number, y: number, mapSize: number): Pos[] {
  const out: Pos[] = []
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= mapSize || ny >= mapSize) continue
      out.push({ x: nx, y: ny })
    }
  }
  return out
}

export interface ReachOptions {
  from: Pos
  budget: number
  mapSize: number
  hasFlight: boolean
  blockers: BoardBlockers
  constants: GameConstants
}

interface QueueItem {
  x: number
  y: number
  cost: number
  /** Parity of diagonals used so far (0 = even, next diagonal costs 1; 1 = odd, next costs 2). */
  parity: number
}

/** Minimal binary min-heap keyed on `cost`. */
class MinHeap {
  private items: QueueItem[] = []
  get size(): number {
    return this.items.length
  }
  push(item: QueueItem) {
    const a = this.items
    a.push(item)
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (a[p].cost <= a[i].cost) break
      ;[a[p], a[i]] = [a[i], a[p]]
      i = p
    }
  }
  pop(): QueueItem | undefined {
    const a = this.items
    if (!a.length) return undefined
    const top = a[0]
    const last = a.pop()!
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < a.length && a[l].cost < a[m].cost) m = l
        if (r < a.length && a[r].cost < a[m].cost) m = r
        if (m === i) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
}

/**
 * Dijkstra reachability with alternating diagonal step costs.
 *
 * The cost of a diagonal step depends on how many diagonals the path has used so far, so
 * the search state is (cell, diagonal parity): a path that reaches a cell at the same cost
 * but with an even diagonal count is strictly better for continuing diagonally and must not
 * be pruned. The returned map holds the cheapest cost per cell over both parities.
 */
export function reachableSquares(opts: ReachOptions): Map<string, number> {
  const { from, budget, mapSize, hasFlight, blockers, constants } = opts
  const best = new Map<string, number>() // `${cellKey}|${parity}` -> cost
  const dist = new Map<string, number>()
  const start = key(from.x, from.y)
  dist.set(start, 0)
  best.set(`${start}|0`, 0)
  const heap = new MinHeap()
  heap.push({ x: from.x, y: from.y, cost: 0, parity: 0 })

  while (heap.size) {
    const cur = heap.pop()!
    if ((best.get(`${key(cur.x, cur.y)}|${cur.parity}`) ?? Infinity) < cur.cost) continue // stale entry
    for (const n of neighbors(cur.x, cur.y, mapSize)) {
      const k = key(n.x, n.y)
      if (blockers.enemy.has(k)) continue
      if (blockers.terrain.has(k) && !hasFlight) continue
      if (blockers.blocked.has(k) && !blockers.ally.has(k)) continue
      if (stepCrossesWall(cur, n, blockers.walls)) continue

      const isDiag = n.x !== cur.x && n.y !== cur.y
      let step = 1
      let nextParity = cur.parity
      if (isDiag && constants.diagonalAlternating) {
        step = cur.parity === 0 ? 1 : 2
        nextParity = 1 - cur.parity
      }
      const nextCost = cur.cost + step
      if (nextCost > budget) continue
      const stateKey = `${k}|${nextParity}`
      const prev = best.get(stateKey)
      if (prev !== undefined && prev <= nextCost) continue
      best.set(stateKey, nextCost)
      const prevCell = dist.get(k)
      if (prevCell === undefined || nextCost < prevCell) dist.set(k, nextCost)
      heap.push({ x: n.x, y: n.y, cost: nextCost, parity: nextParity })
    }
  }

  // Cannot end on an ally-occupied square (allies may be moved through).
  for (const [k] of [...dist]) {
    if (k === start) continue
    if (blockers.ally.has(k)) dist.delete(k)
  }
  return dist
}

/**
 * Line of Sight between the centers of two squares: blocked by building walls (exact
 * segment test, so doorways let sight through), and by terrain or units on the squares the
 * line passes over (Bresenham walk, endpoints excluded).
 */
export function hasLineOfSight(
  a: Pos,
  b: Pos,
  blockers: BoardBlockers,
): boolean {
  if (lineCrossesWall(a, b, blockers.walls)) return false
  let x0 = a.x
  let y0 = a.y
  const x1 = b.x
  const y1 = b.y
  const dx = Math.abs(x1 - x0)
  const dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx - dy

  while (!(x0 === x1 && y0 === y1)) {
    const e2 = 2 * err
    if (e2 > -dy) {
      err -= dy
      x0 += sx
    }
    if (e2 < dx) {
      err += dx
      y0 += sy
    }
    if (x0 === x1 && y0 === y1) break
    const k = key(x0, y0)
    if (blockers.terrain.has(k)) return false
    if (blockers.enemy.has(k) || blockers.ally.has(k)) return false
  }
  return true
}
