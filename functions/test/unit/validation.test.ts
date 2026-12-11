import { describe, expect, it } from 'vitest'
import {
  NAME_MAX_LENGTH,
  asObject,
  isEpicIdList,
  optionalPlayerName,
  parseRollParams,
  requireDocId,
  requireJoinCode,
  requireRerollIndices,
  seatOf,
} from '../../src/validation'

const invalidArg = expect.objectContaining({ code: 'invalid-argument' })

describe('asObject', () => {
  it('treats missing data as empty', () => {
    expect(asObject(undefined)).toEqual({})
    expect(asObject(null)).toEqual({})
  })
  it('rejects arrays and primitives', () => {
    expect(() => asObject([])).toThrow(invalidArg)
    expect(() => asObject('x')).toThrow(invalidArg)
  })
})

describe('requireDocId', () => {
  it('accepts auto ids', () => expect(requireDocId('abcDEF123_-xyz', 'gameId')).toBe('abcDEF123_-xyz'))
  it.each([undefined, '', 'a/b', '..', 42, 'x'.repeat(65)])('rejects %s', (v) => {
    expect(() => requireDocId(v, 'gameId')).toThrow(invalidArg)
  })
})

describe('requireJoinCode', () => {
  it('normalizes case and whitespace', () => expect(requireJoinCode('  abcdef ')).toBe('ABCDEF'))
  it.each([undefined, 123, 'ABCDE', 'ABCDEFG', 'ABCDE0', 'ABCDE1', 'ABC-EF'])('rejects %s', (v) => {
    expect(() => requireJoinCode(v)).toThrow(invalidArg)
  })
})

describe('optionalPlayerName', () => {
  it('falls back when absent or blank', () => {
    expect(optionalPlayerName(undefined, 'Host')).toBe('Host')
    expect(optionalPlayerName('   ', 'Host')).toBe('Host')
  })
  it('trims, collapses whitespace and strips control chars', () => {
    expect(optionalPlayerName('  Ada \n\t Lovelace\u0007 ', 'Host')).toBe('Ada Lovelace')
  })
  it('enforces type and length', () => {
    expect(() => optionalPlayerName(5, 'Host')).toThrow(invalidArg)
    expect(() => optionalPlayerName({}, 'Host')).toThrow(invalidArg)
    expect(optionalPlayerName('x'.repeat(NAME_MAX_LENGTH), 'Host')).toHaveLength(NAME_MAX_LENGTH)
    expect(() => optionalPlayerName('x'.repeat(NAME_MAX_LENGTH + 1), 'Host')).toThrow(invalidArg)
  })
})

describe('parseRollParams', () => {
  it('applies defaults', () => {
    expect(parseRollParams({})).toEqual({
      kind: 'generic',
      count: 1,
      modifier: 0,
      defense: 3,
      armor: 0,
      ignoreArmor: false,
    })
  })
  it('accepts valid values', () => {
    expect(parseRollParams({ kind: 'attack', count: 5, modifier: -1, defense: 4, armor: 1, ignoreArmor: true }))
      .toEqual({ kind: 'attack', count: 5, modifier: -1, defense: 4, armor: 1, ignoreArmor: true })
  })
  it.each([
    { count: 0 },
    { count: 21 },
    { count: 2.5 },
    { count: '3' },
    { modifier: 99 },
    { defense: -1 },
    { armor: 'lots' },
    { ignoreArmor: 'yes' },
    { kind: 'crit' },
    { kind: 'reroll' },
  ])('rejects %o', (data) => {
    expect(() => parseRollParams(data)).toThrow(invalidArg)
  })
})

describe('requireRerollIndices', () => {
  it('returns sorted unique indices', () => expect(requireRerollIndices([3, 0, 2], 4)).toEqual([0, 2, 3]))
  it.each([
    [undefined],
    [[]],
    [[4]],
    [[-1]],
    [[1.5]],
    [['1']],
    [[1, 1]],
    [[0, 1, 2, 3, 0]],
  ])('rejects %o', (v) => {
    expect(() => requireRerollIndices(v, 4)).toThrow(invalidArg)
  })
})

describe('isEpicIdList / seatOf', () => {
  it('validates epic id lists', () => {
    expect(isEpicIdList(['a', 'b'])).toBe(true)
    expect(isEpicIdList(['a', 'a'])).toBe(false)
    expect(isEpicIdList(['a', 3])).toBe(false)
    expect(isEpicIdList(undefined)).toBe(false)
  })
  it('finds the caller seat', () => {
    const players = { A: { uid: 'u1' }, B: { uid: null } }
    expect(seatOf(players, 'u1')).toBe('A')
    expect(seatOf(players, 'u2')).toBeNull()
    expect(seatOf(undefined, 'u1')).toBeNull()
  })
})
