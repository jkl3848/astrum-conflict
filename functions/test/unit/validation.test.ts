import { describe, expect, it } from 'vitest'
import {
  NAME_MAX_LENGTH,
  asObject,
  optionalPlayerName,
  requireDocId,
  requireJoinCode,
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

describe('seatOf', () => {
  it('finds the caller seat', () => {
    const players = { A: { uid: 'u1' }, B: { uid: null } }
    expect(seatOf(players, 'u1')).toBe('A')
    expect(seatOf(players, 'u2')).toBeNull()
    expect(seatOf(undefined, 'u1')).toBeNull()
  })
})
