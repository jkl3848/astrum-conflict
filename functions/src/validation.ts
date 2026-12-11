/**
 * Pure input validation for callable functions.
 *
 * Every helper throws `HttpsError('invalid-argument', ...)` on bad input so
 * callers get one consistent error code for malformed requests. No Firestore
 * access here — keep it unit-testable without emulators. Match actions are
 * validated by `parseMatchAction` in @astrum/game.
 */
import { HttpsError } from 'firebase-functions/v2/https'

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 6
export const NAME_MAX_LENGTH = 24
/** Firestore auto-IDs are 20 chars; allow some headroom but forbid paths. */
const DOC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`)

export type Seat = 'A' | 'B'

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

export function seatOf(
  players: { A?: { uid?: unknown } | null; B?: { uid?: unknown } | null } | undefined,
  uid: string,
): Seat | null {
  if (players?.A?.uid === uid) return 'A'
  if (players?.B?.uid === uid) return 'B'
  return null
}
