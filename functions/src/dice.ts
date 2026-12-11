/**
 * Pure dice helpers with an injectable RNG so they can be unit tested
 * deterministically. Production code passes `cryptoD6` (node:crypto).
 */
import { randomInt } from 'node:crypto'

/** Returns an integer in [1, 6]. */
export type D6 = () => number

export const cryptoD6: D6 = () => randomInt(1, 7)

/** Fisher–Yates using an injectable `randomBelow(n)` -> [0, n). */
export function shuffle<T>(items: readonly T[], randomBelow: (n: number) => number = randomInt): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export function rollFaces(count: number, d6: D6 = cryptoD6): number[] {
  return Array.from({ length: count }, () => d6())
}

export interface RollOffResult {
  /** Final, non-tied faces. */
  A: number
  B: number
  first: 'A' | 'B'
  /** Every pair rolled, including tied ones, for the log. */
  history: Array<{ A: number; B: number }>
}

/**
 * Both seats roll a d6; ties are rerolled until the faces differ. The higher
 * face goes first. `maxRounds` guards against a broken RNG looping forever.
 */
export function rollOff(d6: D6 = cryptoD6, maxRounds = 100): RollOffResult {
  const history: Array<{ A: number; B: number }> = []
  for (let i = 0; i < maxRounds; i++) {
    const A = d6()
    const B = d6()
    history.push({ A, B })
    if (A !== B) return { A, B, first: A > B ? 'A' : 'B', history }
  }
  throw new Error('rollOff: RNG produced only ties')
}

export interface RerollState {
  faces: number[]
  /** Dice indices that have already been rerolled on this roll. */
  rerolledIndices: number[]
}

/**
 * Policy: each die of a roll may be rerolled at most once. The rules let the
 * attacker reroll "any number of dice" for 1 Energy each, and upgrades grant
 * single-die rerolls; without a per-die cap (and before Energy is tracked
 * server-side) a client could reroll a miss until it hits. Indices must already
 * be validated (unique, in range) — see `requireRerollIndices`.
 *
 * Returns null if any requested index was already rerolled.
 */
export function applyReroll(
  state: RerollState,
  indices: readonly number[],
  d6: D6 = cryptoD6,
): RerollState | null {
  const already = new Set(state.rerolledIndices)
  if (indices.some((i) => already.has(i))) return null
  const faces = [...state.faces]
  for (const i of indices) faces[i] = d6()
  const rerolledIndices = [...already, ...indices].sort((a, b) => a - b)
  return { faces, rerolledIndices }
}
