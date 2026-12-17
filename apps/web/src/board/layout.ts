import { MAP_SIZE, TILE_SIZE } from '@astrum/game'

// Board rules (sizes, starting zones, building placement) live in @astrum/game so the
// same logic can run server-side. Re-exported here so board components keep their imports.
export {
  BUILDING_EDGE_GAP,
  DEFAULT_BUILDINGS,
  MAP_SIZE,
  STARTING_ZONE,
  TILE_SIZE,
  cellKey,
  chebyshev,
  clampCell,
  diceFormula,
  footprintKeys,
  isStartingZone,
  placementError,
  startingOrigin,
  startingSquares,
  terrainPlacementError,
  zoneAt,
} from '@astrum/game'
export type { BoardBuilding, EntranceDir } from '@astrum/game'

/** Visual-only helpers. */
export const BOARD_CENTER = MAP_SIZE / 2 - 0.5
/** Scene height of one elevation level (terrain block height; units on top stand here). */
export const ELEVATION_STEP = 0.7

export function isMapTileSeam(x: number, y: number): boolean {
  return x % TILE_SIZE === 0 || y % TILE_SIZE === 0
}
