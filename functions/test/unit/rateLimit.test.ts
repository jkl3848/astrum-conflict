import { describe, expect, it } from 'vitest'
import { callerAddress, consume, networkOf, type Usage } from '../../src/rateLimit'

describe('consume', () => {
  const limit = { max: 2, windowMs: 1000 }
  it('allows calls up to the limit, then says when to retry', () => {
    let usage: Usage | null = null
    for (let i = 0; i < 2; i++) {
      const r = consume(usage, limit, 100)
      if (!r.ok) throw new Error('refused too early')
      usage = r.usage
    }
    expect(consume(usage, limit, 500)).toEqual({ ok: false, retryAt: 1100 })
  })
  it('starts over once the window has passed', () => {
    expect(consume({ count: 2, resetAt: 1100 }, limit, 1100)).toEqual({ ok: true, usage: { count: 1, resetAt: 2100 } })
  })
})

describe('callerAddress', () => {
  it('trusts only the last entry, which the front end adds', () => {
    expect(callerAddress('1.1.1.1, 203.0.113.9')).toBe('203.0.113.9')
    expect(callerAddress(['1.1.1.1', '203.0.113.9'])).toBe('203.0.113.9')
  })
  it('is null without the header', () => {
    expect(callerAddress(undefined)).toBeNull()
    expect(callerAddress('')).toBeNull()
  })
})

describe('networkOf', () => {
  it('keeps IPv4 addresses whole and groups IPv6 by /64', () => {
    expect(networkOf('203.0.113.9')).toBe('203.0.113.9')
    expect(networkOf('::ffff:203.0.113.9')).toBe('::ffff:203.0.113.9')
    expect(networkOf('2001:db8:0:1:aaaa::1')).toBe('2001:db8:0:1')
    expect(networkOf('2001:0db8:0000:0001:ffff:1:2:3')).toBe('2001:db8:0:1')
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0')
  })
})
