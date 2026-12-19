import { gameConstants } from '../content/bundle.js'
import { wallKey } from '../engine/distance.js'
import type { Pos, TerrainKind } from '../types.js'

/** Board size in squares (square board, MAP_SIZE x MAP_SIZE). */
export const MAP_SIZE = gameConstants.mapSize
export const TILE_SIZE = gameConstants.tileSize
export const STARTING_ZONE = gameConstants.startingZoneSize
/** Minimum gap (in squares) between a building and the map edge / starting zones. */
export const BUILDING_EDGE_GAP = 2

export type SeatId = 'A' | 'B'
export type EntranceDir = 'N' | 'S' | 'E' | 'W'

/**
 * Terrain pieces each player places during setup. The rules leave the count open; this is
 * the default for a 24x24 board.
 */
export const TERRAIN_PER_PLAYER = 6
/** Height (elevation level) of a terrain block; a Flight unit on top stands at this level. */
export const TERRAIN_HEIGHT = 1

/**
 * A 1x1 terrain block. Blocks movement and Line of Sight; Flight units may move through it
 * and end on top of it (rules 09-buildings-terrain, 10-movement).
 */
export interface TerrainPiece {
  id: string
  x: number
  y: number
  height: number
  /** Seat that placed it during setup (or whose ability created it). */
  owner?: SeatId | null
  /** Created by an ability (e.g. Glaciera's Ice Wall) rather than placed during setup. */
  kind?: TerrainKind
  /** Breakable:X — damage left before it is destroyed (15-keywords). Absent: unbreakable. */
  breakable?: number
  maxBreakable?: number
}

/** Breakable objects have Defense 4 (15-keywords). */
export const BREAKABLE_DEFENSE = 4

export interface BoardBuilding {
  id: string
  x: number
  y: number
  w: number
  h: number
  entrance: EntranceDir
}

export const DEFAULT_BUILDINGS: readonly BoardBuilding[] = [
  { id: 'b1', x: 8, y: 8, w: 3, h: 3, entrance: 'S' },
  { id: 'b2', x: 13, y: 8, w: 3, h: 3, entrance: 'S' },
  { id: 'b3', x: 8, y: 13, w: 3, h: 3, entrance: 'N' },
  { id: 'b4', x: 13, y: 13, w: 3, h: 3, entrance: 'N' },
]

/** Buildings placed in all during setup; players alternate, Player A first. */
export const BUILDING_COUNT = DEFAULT_BUILDINGS.length
export const BUILDING_SIZE = 3

export function defaultBuildings(): BoardBuilding[] {
  return DEFAULT_BUILDINGS.map((b) => ({ ...b }))
}

/** The next building to place, with its top-left corner on (x, y). */
export function nextBuilding(placed: readonly BoardBuilding[], x: number, y: number, entrance: EntranceDir): BoardBuilding {
  return { id: `b${placed.length + 1}`, x, y, w: BUILDING_SIZE, h: BUILDING_SIZE, entrance }
}

/** A legal spot for the next building: the standard layout's if one is free, else any. */
export function suggestBuilding(placed: readonly BoardBuilding[]): BoardBuilding | null {
  for (const d of DEFAULT_BUILDINGS) {
    const b = nextBuilding(placed, d.x, d.y, d.entrance)
    if (!placementError(b, placed)) return b
  }
  for (const entrance of ['S', 'N', 'E', 'W'] as const) {
    for (let y = 0; y < MAP_SIZE; y++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const b = nextBuilding(placed, x, y, entrance)
        if (!placementError(b, placed)) return b
      }
    }
  }
  return null
}

export function cellKey(x: number, y: number): string {
  return `${x},${y}`
}

export function clampCell(n: number): number {
  return Math.max(0, Math.min(MAP_SIZE - 1, Math.round(n)))
}

export function otherSeat(seat: SeatId): SeatId {
  return seat === 'A' ? 'B' : 'A'
}

export function startingOrigin(seat: SeatId): Pos {
  if (seat === 'A') return { x: 0, y: 0 }
  return { x: MAP_SIZE - STARTING_ZONE, y: MAP_SIZE - STARTING_ZONE }
}

export function startingSquares(seat: SeatId): Pos[] {
  const origin = startingOrigin(seat)
  const out: Pos[] = []
  for (let y = 0; y < STARTING_ZONE; y++) {
    for (let x = 0; x < STARTING_ZONE; x++) {
      out.push({ x: origin.x + x, y: origin.y + y })
    }
  }
  return out
}

/** The four corner Starting Zones (rules 05-starting-zones). */
export type ZoneId = 'NW' | 'NE' | 'SW' | 'SE'
export const ZONE_IDS: readonly ZoneId[] = ['NW', 'NE', 'SW', 'SE']

export function zoneOrigin(zone: ZoneId): Pos {
  const far = MAP_SIZE - STARTING_ZONE
  return { x: zone === 'NE' || zone === 'SE' ? far : 0, y: zone === 'SW' || zone === 'SE' ? far : 0 }
}

export function zoneSquares(zone: ZoneId): Pos[] {
  const o = zoneOrigin(zone)
  const out: Pos[] = []
  for (let y = 0; y < STARTING_ZONE; y++) for (let x = 0; x < STARTING_ZONE; x++) out.push({ x: o.x + x, y: o.y + y })
  return out
}

/** Which corner Starting Zone (x, y) is in, if any. */
export function zoneAt(x: number, y: number): ZoneId | null {
  for (const z of ZONE_IDS) {
    const o = zoneOrigin(z)
    if (x >= o.x && x < o.x + STARTING_ZONE && y >= o.y && y < o.y + STARTING_ZONE) return z
  }
  return null
}

/** Every square of all four Starting Zones. */
export function allZoneSquares(): Pos[] {
  return ZONE_IDS.flatMap(zoneSquares)
}

/** Whether (x, y) is in the seat's default deployment corner (A: NW, B: SE), or any corner. */
export function isStartingZone(x: number, y: number, seat?: SeatId): boolean {
  const seats: SeatId[] = seat ? [seat] : ['A', 'B']
  return seats.some((s) => {
    const o = startingOrigin(s)
    return x >= o.x && x < o.x + STARTING_ZONE && y >= o.y && y < o.y + STARTING_ZONE
  })
}

export function footprintKeys(b: BoardBuilding): string[] {
  const keys: string[] = []
  for (let x = b.x; x < b.x + b.w; x++) {
    for (let y = b.y; y < b.y + b.h; y++) {
      keys.push(cellKey(x, y))
    }
  }
  return keys
}

/**
 * The doorway square: the middle square of the entrance side (matches the gap that
 * BuildingMesh draws centered on that wall).
 */
export function entranceCell(b: BoardBuilding): Pos {
  const midX = b.x + Math.floor(b.w / 2)
  const midY = b.y + Math.floor(b.h / 2)
  switch (b.entrance) {
    case 'N':
      return { x: midX, y: b.y }
    case 'S':
      return { x: midX, y: b.y + b.h - 1 }
    case 'W':
      return { x: b.x, y: midY }
    case 'E':
      return { x: b.x + b.w - 1, y: midY }
  }
}

/** Center square of a building (where Control Point objective tokens go). */
export function buildingCenter(b: BoardBuilding): Pos {
  return { x: b.x + Math.floor(b.w / 2), y: b.y + Math.floor(b.h / 2) }
}

/** Whether square (x, y) is inside the building's footprint. */
export function isInsideBuilding(b: BoardBuilding, x: number, y: number): boolean {
  return x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h
}

export function buildingAt(buildings: readonly BoardBuilding[], x: number, y: number): BoardBuilding | null {
  return buildings.find((b) => isInsideBuilding(b, x, y)) ?? null
}

/**
 * Wall segments (see `wallKey`) around a building's footprint: buildings are open-topped
 * with thin perimeter walls, so every footprint square is walkable from inside, and the
 * only way in or out is the one-square doorway gap on the entrance side.
 */
export function buildingWallKeys(b: BoardBuilding): string[] {
  const door = entranceCell(b)
  const keys: string[] = []
  for (let x = b.x; x < b.x + b.w; x++) {
    if (!(b.entrance === 'N' && x === door.x)) keys.push(wallKey('h', x, b.y))
    if (!(b.entrance === 'S' && x === door.x)) keys.push(wallKey('h', x, b.y + b.h))
  }
  for (let y = b.y; y < b.y + b.h; y++) {
    if (!(b.entrance === 'W' && y === door.y)) keys.push(wallKey('v', b.x, y))
    if (!(b.entrance === 'E' && y === door.y)) keys.push(wallKey('v', b.x + b.w, y))
  }
  return keys
}

export function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by))
}

/**
 * Squares within 2 of the side of a building with an Entrance (outward from the doorway
 * side, extended 2 past each corner). Nothing else may be placed there (09-buildings-terrain).
 */
export function entranceApron(b: BoardBuilding): Set<string> {
  const keys = new Set<string>()
  const add = (x: number, y: number) => keys.add(cellKey(x, y))
  for (let d = 1; d <= BUILDING_EDGE_GAP; d++) {
    for (let i = -BUILDING_EDGE_GAP; i < (b.entrance === 'N' || b.entrance === 'S' ? b.w : b.h) + BUILDING_EDGE_GAP; i++) {
      switch (b.entrance) {
        case 'N':
          add(b.x + i, b.y - d)
          break
        case 'S':
          add(b.x + i, b.y + b.h - 1 + d)
          break
        case 'W':
          add(b.x - d, b.y + i)
          break
        case 'E':
          add(b.x + b.w - 1 + d, b.y + i)
          break
      }
    }
  }
  return keys
}

/** Whether a square is within 2 of the map edge or of a starting zone. */
function nearEdgeOrStart(x: number, y: number): string | null {
  if (x < BUILDING_EDGE_GAP || y < BUILDING_EDGE_GAP || x >= MAP_SIZE - BUILDING_EDGE_GAP || y >= MAP_SIZE - BUILDING_EDGE_GAP) {
    return 'must sit at least 2 squares from the map edge'
  }
  for (const s of allZoneSquares()) {
    if (chebyshev(x, y, s.x, s.y) <= BUILDING_EDGE_GAP) return 'cannot be within 2 squares of a starting zone'
  }
  return null
}

/** Why a terrain block cannot go on (x, y), or null if it can. */
export function terrainPlacementError(
  x: number,
  y: number,
  buildings: readonly BoardBuilding[],
  terrain: readonly TerrainPiece[],
): string | null {
  if (x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) return 'Terrain must be on the board.'
  const near = nearEdgeOrStart(x, y)
  if (near) return `Terrain ${near}.`
  if (buildings.some((b) => isInsideBuilding(b, x, y))) return 'Terrain cannot be placed inside a building.'
  const k = cellKey(x, y)
  if (buildings.some((b) => entranceApron(b).has(k))) return 'Terrain cannot be within 2 squares of a building entrance.'
  if (terrain.some((t) => t.x === x && t.y === y)) return 'There is already terrain there.'
  return null
}

/** Returns a human-readable reason the building cannot be placed, or null if legal. */
export function placementError(b: BoardBuilding, others: readonly BoardBuilding[]): string | null {
  if (b.x < BUILDING_EDGE_GAP || b.y < BUILDING_EDGE_GAP) {
    return 'Buildings must sit at least 2 squares from the map edge.'
  }
  if (b.x + b.w > MAP_SIZE - BUILDING_EDGE_GAP || b.y + b.h > MAP_SIZE - BUILDING_EDGE_GAP) {
    return 'Buildings must sit at least 2 squares from the map edge.'
  }
  const startCells = allZoneSquares()
  for (let x = b.x; x < b.x + b.w; x++) {
    for (let y = b.y; y < b.y + b.h; y++) {
      for (const s of startCells) {
        if (chebyshev(x, y, s.x, s.y) <= BUILDING_EDGE_GAP) {
          return 'Buildings cannot be within 2 squares of a starting zone.'
        }
      }
    }
  }
  for (const o of others) {
    const overlap = !(
      b.x + b.w <= o.x ||
      o.x + o.w <= b.x ||
      b.y + b.h <= o.y ||
      o.y + o.h <= b.y
    )
    if (overlap) return 'Buildings cannot overlap.'
  }
  const mine = new Set(footprintKeys(b))
  const myApron = entranceApron(b)
  for (const o of others) {
    if (footprintKeys(o).some((k) => myApron.has(k)) || [...entranceApron(o)].some((k) => mine.has(k))) {
      return 'Buildings cannot be within 2 squares of a building entrance.'
    }
  }
  return null
}

export function diceFormula(dice: number, modifier = 0): string {
  if (dice <= 0) return '—'
  if (!modifier) return `${dice}d6`
  return `${dice}d6${modifier > 0 ? '+' : ''}${modifier}`
}
