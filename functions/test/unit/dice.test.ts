import { describe, expect, it } from 'vitest'
import { applyReroll, rollFaces, rollOff, shuffle } from '../../src/dice'

/** Deterministic d6 that replays a fixed sequence. */
function seq(...faces: number[]) {
  let i = 0
  return () => {
    if (i >= faces.length) throw new Error('sequence exhausted')
    return faces[i++]
  }
}

describe('rollOff', () => {
  it('higher face goes first', () => {
    expect(rollOff(seq(5, 2))).toMatchObject({ A: 5, B: 2, first: 'A' })
    expect(rollOff(seq(1, 6))).toMatchObject({ A: 1, B: 6, first: 'B' })
  })

  it('rerolls ties until the faces differ (ties no longer favor A)', () => {
    const r = rollOff(seq(3, 3, 6, 6, 2, 4))
    expect(r).toMatchObject({ A: 2, B: 4, first: 'B' })
    expect(r.history).toEqual([
      { A: 3, B: 3 },
      { A: 6, B: 6 },
      { A: 2, B: 4 },
    ])
  })

  it('gives up on an RNG that only ties', () => {
    expect(() => rollOff(() => 4, 5)).toThrow(/only ties/)
  })
})

describe('applyReroll', () => {
  it('re-randomizes only the requested indices', () => {
    const next = applyReroll({ faces: [1, 2, 3, 4], rerolledIndices: [] }, [1, 3], seq(6, 5))
    expect(next).toEqual({ faces: [1, 6, 3, 5], rerolledIndices: [1, 3] })
  })

  it('allows other dice to be rerolled later', () => {
    const next = applyReroll({ faces: [1, 6, 3, 5], rerolledIndices: [1, 3] }, [0], seq(2))
    expect(next).toEqual({ faces: [2, 6, 3, 5], rerolledIndices: [0, 1, 3] })
  })

  it('refuses to reroll a die twice', () => {
    expect(applyReroll({ faces: [1, 6], rerolledIndices: [1] }, [0, 1], seq(4, 4))).toBeNull()
  })

  it('does not mutate the input', () => {
    const state = { faces: [1, 1], rerolledIndices: [] as number[] }
    applyReroll(state, [0], seq(6))
    expect(state).toEqual({ faces: [1, 1], rerolledIndices: [] })
  })
})

describe('rollFaces / shuffle', () => {
  it('rolls the requested number of dice with the crypto RNG in range', () => {
    const faces = rollFaces(200)
    expect(faces).toHaveLength(200)
    expect(faces.every((f) => Number.isInteger(f) && f >= 1 && f <= 6)).toBe(true)
  })

  it('shuffle is a permutation and uses the injected RNG', () => {
    expect(shuffle(['a', 'b', 'c', 'd'], () => 0)).toEqual(['b', 'c', 'd', 'a'])
    const out = shuffle([1, 2, 3, 4, 5])
    expect([...out].sort()).toEqual([1, 2, 3, 4, 5])
  })
})
