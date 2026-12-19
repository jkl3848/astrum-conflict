/**
 * Limits on how often one player, or one network, may call an expensive function.
 *
 * Each key (a uid or a hashed IP address) has a doc in `rateLimits` counting its calls in the
 * current window. Anyone can get a new anonymous uid, so a per-player limit alone stops
 * nothing; the per-network one is looser because players can share an address.
 */
import { createHash } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import { HttpsError } from 'firebase-functions/v2/https'

const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000

export interface Limit {
  max: number
  windowMs: number
}

export const LIMITS = {
  createGame: { player: { max: 10, windowMs: HOUR }, network: { max: 60, windowMs: HOUR } },
  /** Also slows down guessing join codes. */
  joinGame: { player: { max: 30, windowMs: 10 * MINUTE }, network: { max: 120, windowMs: 10 * MINUTE } },
} satisfies Record<string, { player: Limit; network: Limit }>

export interface Usage {
  count: number
  /** When the window ends and the count starts over (ms since epoch). */
  resetAt: number
}

/** Count one more call. `usage` is null for a key not seen before. */
export function consume(usage: Usage | null, limit: Limit, now: number): { ok: true; usage: Usage } | { ok: false; retryAt: number } {
  if (!usage || usage.resetAt <= now) return { ok: true, usage: { count: 1, resetAt: now + limit.windowMs } }
  if (usage.count >= limit.max) return { ok: false, retryAt: usage.resetAt }
  return { ok: true, usage: { ...usage, count: usage.count + 1 } }
}

/**
 * The caller's address. Google's front end appends the address it saw to X-Forwarded-For, so
 * only the last entry can be trusted: a client can send any earlier ones itself.
 */
export function callerAddress(forwardedFor: string | string[] | undefined): string | null {
  const all = Array.isArray(forwardedFor) ? forwardedFor.join(',') : (forwardedFor ?? '')
  return all.split(',').pop()?.trim() || null
}

/** An IPv6 customer usually has a whole /64, so count that as one network. */
export function networkOf(address: string): string {
  if (!address.includes(':') || address.includes('.')) return address
  const [head, tail] = address.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')
}

function waitText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE))
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}

/** Counts a call by this player and network, or throws `resource-exhausted` if either is over its limit. */
export async function enforceRateLimit(
  db: Firestore,
  name: keyof typeof LIMITS,
  caller: { uid: string; address: string | null },
  now = Date.now(),
): Promise<void> {
  const keys: [string, Limit][] = [[`${name}:player:${caller.uid}`, LIMITS[name].player]]
  if (caller.address) {
    // Hashed so that addresses are not readable in the database.
    const hash = createHash('sha256').update(networkOf(caller.address)).digest('hex').slice(0, 32)
    keys.push([`${name}:network:${hash}`, LIMITS[name].network])
  }
  const refs = keys.map(([key]) => db.collection('rateLimits').doc(key))
  await db.runTransaction(async (tx) => {
    const snaps = await Promise.all(refs.map((ref) => tx.get(ref)))
    const results = snaps.map((snap, i) => consume(snap.exists ? (snap.data() as Usage) : null, keys[i][1], now))
    // A refused call is not counted, so retrying does not push the wait further out.
    const retryAt = Math.max(...results.map((r) => (r.ok ? 0 : r.retryAt)))
    if (retryAt) throw new HttpsError('resource-exhausted', `Too many tries. Wait ${waitText(retryAt - now)} and try again.`)
    results.forEach((r, i) => {
      if (r.ok) tx.set(refs[i], { ...r.usage, expiresAt: new Date(r.usage.resetAt) })
    })
  })
}
