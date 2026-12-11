/**
 * Pure input validation for callable functions.
 *
 * Every helper throws `HttpsError('invalid-argument', ...)` on bad input so
 * callers get one consistent error code for malformed requests. No Firestore
 * access here — keep it unit-testable without emulators.
 */
import { HttpsError } from 'firebase-functions/v2/https'

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 6
export const NAME_MAX_LENGTH = 24
export const MAX_DICE = 20
export const MAX_ABS_MODIFIER = 10
export const MAX_DEFENSE = 12
export const MAX_ARMOR = 20
/** Firestore auto-IDs are 20 chars; allow some headroom but forbid paths. */
const DOC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`)

export type Seat = 'A' | 'B'
export type RollKind = 'attack' | 'heal' | 'generic'
export const ROLL_KINDS: readonly RollKind[] = ['attack', 'heal', 'generic']

function invalid(message: string): never {
  throw new HttpsError('invalid-argument', message)
}

/** The callable payload as a plain object (never null / array / primitive). */
export function asObject(data: unknown): Record<string, unknown> {
  if (data === undefined || data === null) return {}
  if (typeof data !== 'object' || Array.isArray(data)) invalid('Request body must be an object')
  return data as Record<string, unknown>
}

export function requireDocId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !DOC_ID_RE.test(value)) {
    invalid(`${field} must be a valid document id`)
  }
  return value
}

/** Normalizes (trim + uppercase) and validates a 6-char join code. */
export function requireJoinCode(value: unknown): string {
  if (typeof value !== 'string') invalid('code must be a string')
  const code = value.trim().toUpperCase()
  if (!CODE_RE.test(code)) invalid(`code must be ${CODE_LENGTH} characters`)
  return code
}

/**
 * Optional display name: trimmed, internal whitespace collapsed, control
 * characters stripped, 1..NAME_MAX_LENGTH chars. Falls back when absent/blank.
 */
export function optionalPlayerName(value: unknown, fallback: string): string {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string') invalid('name must be a string')
  // eslint-disable-next-line no-control-regex
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim()
  if (!name) return fallback
  if ([...name].length > NAME_MAX_LENGTH) invalid(`name must be at most ${NAME_MAX_LENGTH} characters`)
  return name
}

export function optionalInt(
  value: unknown,
  field: string,
  { min, max, fallback }: { min: number; max: number; fallback: number },
): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value)) invalid(`${field} must be an integer`)
  if (value < min || value > max) invalid(`${field} must be between ${min} and ${max}`)
  return value
}

export function optionalBool(value: unknown, field: string, fallback = false): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'boolean') invalid(`${field} must be a boolean`)
  return value
}

export function optionalRollKind(value: unknown): RollKind {
  if (value === undefined || value === null) return 'generic'
  if (typeof value !== 'string' || !(ROLL_KINDS as readonly string[]).includes(value)) {
    invalid(`kind must be one of ${ROLL_KINDS.join(', ')}, or 'reroll'`)
  }
  return value as RollKind
}

/**
 * Indices of dice to reroll: non-empty, unique integers within [0, diceCount).
 * Returned sorted for stable storage/logging.
 */
export function requireRerollIndices(value: unknown, diceCount: number): number[] {
  if (!Array.isArray(value) || value.length === 0) invalid('rerollIndices must be a non-empty array')
  if (value.length > diceCount) invalid('rerollIndices has more entries than dice')
  const seen = new Set<number>()
  for (const idx of value) {
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= diceCount) {
      invalid(`rerollIndices entries must be integers in [0, ${diceCount - 1}]`)
    }
    if (seen.has(idx)) invalid('rerollIndices must not repeat')
    seen.add(idx)
  }
  return [...seen].sort((a, b) => a - b)
}

/** Validated attack/heal parameters for a fresh roll. */
export interface RollParams {
  kind: RollKind
  count: number
  modifier: number
  defense: number
  armor: number
  ignoreArmor: boolean
}

export function parseRollParams(data: Record<string, unknown>): RollParams {
  return {
    kind: optionalRollKind(data.kind),
    count: optionalInt(data.count, 'count', { min: 1, max: MAX_DICE, fallback: 1 }),
    modifier: optionalInt(data.modifier, 'modifier', {
      min: -MAX_ABS_MODIFIER,
      max: MAX_ABS_MODIFIER,
      fallback: 0,
    }),
    defense: optionalInt(data.defense, 'defense', { min: 0, max: MAX_DEFENSE, fallback: 3 }),
    armor: optionalInt(data.armor, 'armor', { min: 0, max: MAX_ARMOR, fallback: 0 }),
    ignoreArmor: optionalBool(data.ignoreArmor, 'ignoreArmor'),
  }
}

/** A player's submitted epic deck: array of unique non-empty string ids. */
export function isEpicIdList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 64) &&
    new Set(value).size === value.length
  )
}

export function seatOf(
  players: { A?: { uid?: unknown } | null; B?: { uid?: unknown } | null } | undefined,
  uid: string,
): Seat | null {
  if (players?.A?.uid === uid) return 'A'
  if (players?.B?.uid === uid) return 'B'
  return null
}
