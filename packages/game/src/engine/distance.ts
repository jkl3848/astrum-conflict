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
  buildingWall: Set<string>
  entrance: Set<string>
  elevation: Map<string, number>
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
      if (blockers.buildingWall.has(k) && !blockers.entrance.has(k)) continue
      if (blockers.blocked.has(k) && !blockers.ally.has(k)) continue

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

/** Simple LOS: Bresenham; blocked by terrain, building walls (not entrances), other units. */
export function hasLineOfSight(
  a: Pos,
  b: Pos,
  blockers: BoardBlockers,
): boolean {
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
    if (blockers.buildingWall.has(k) && !blockers.entrance.has(k)) return false
    if (blockers.enemy.has(k) || blockers.ally.has(k)) return false
  }
  return true
}
