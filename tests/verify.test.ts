import { describe, expect, it } from 'vitest'
import {
  computeSignature,
  constantTimeEqual,
  isSignalStale,
  verifyMasterRequest,
} from '@/lib/signals/verify'

const SECRET = 'test-master-secret-value'
const BODY = JSON.stringify({ signal_id: 'abc', event: 'ENTRY', ts: 1733300000123 })

function headers(values: Record<string, string>): Headers {
  return new Headers(values)
}

describe('master webhook verification', () => {
  it('accepts a correct shared secret', () => {
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-secret': SECRET }),
      rawBody: BODY,
      secret: SECRET,
    })
    expect(result).toEqual({ ok: true, mode: 'shared-secret' })
  })

  it('rejects a wrong shared secret', () => {
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-secret': 'nope' }),
      rawBody: BODY,
      secret: SECRET,
    })
    expect(result).toEqual({ ok: false, reason: 'invalid_secret' })
  })

  it('rejects a missing secret header', () => {
    const result = verifyMasterRequest({ headers: headers({}), rawBody: BODY, secret: SECRET })
    expect(result).toEqual({ ok: false, reason: 'missing_secret' })
  })

  it('rejects when the server secret is not configured', () => {
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-secret': SECRET }),
      rawBody: BODY,
      secret: undefined,
    })
    expect(result).toEqual({ ok: false, reason: 'server_misconfigured' })
  })

  it('accepts a valid HMAC signature within the clock window', () => {
    const now = Date.now()
    const timestamp = String(Math.floor(now / 1000))
    const signature = computeSignature(SECRET, timestamp, BODY)
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-signature': signature, 'x-master-timestamp': timestamp }),
      rawBody: BODY,
      secret: SECRET,
      now,
    })
    expect(result).toEqual({ ok: true, mode: 'hmac' })
  })

  it('accepts a sha256= prefixed signature', () => {
    const now = Date.now()
    const timestamp = String(now)
    const signature = `sha256=${computeSignature(SECRET, timestamp, BODY)}`
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-signature': signature, 'x-master-timestamp': timestamp }),
      rawBody: BODY,
      secret: SECRET,
      now,
    })
    expect(result).toEqual({ ok: true, mode: 'hmac' })
  })

  it('rejects a replayed request older than 10 seconds', () => {
    const now = Date.now()
    const timestamp = String(Math.floor(now / 1000) - 30)
    const signature = computeSignature(SECRET, timestamp, BODY)
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-signature': signature, 'x-master-timestamp': timestamp }),
      rawBody: BODY,
      secret: SECRET,
      now,
    })
    expect(result).toEqual({ ok: false, reason: 'stale_timestamp' })
  })

  it('rejects a signature for a different body', () => {
    const now = Date.now()
    const timestamp = String(now)
    const signature = computeSignature(SECRET, timestamp, `${BODY} `)
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-signature': signature, 'x-master-timestamp': timestamp }),
      rawBody: BODY,
      secret: SECRET,
      now,
    })
    expect(result).toEqual({ ok: false, reason: 'invalid_signature' })
  })

  it('does not fall back to the shared secret when HMAC headers are present', () => {
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-secret': SECRET, 'x-master-signature': 'deadbeef' }),
      rawBody: BODY,
      secret: SECRET,
    })
    expect(result.ok).toBe(false)
  })

  it('rejects a missing timestamp when a signature is supplied', () => {
    const result = verifyMasterRequest({
      headers: headers({ 'x-master-signature': 'a'.repeat(64) }),
      rawBody: BODY,
      secret: SECRET,
    })
    expect(result).toEqual({ ok: false, reason: 'missing_timestamp' })
  })

  it('compares strings in constant time without leaking length', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true)
    expect(constantTimeEqual('abc', 'abd')).toBe(false)
    expect(constantTimeEqual('abc', 'abcdef')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(false)
  })

  it('marks ENTRY signals older than the max age as stale', () => {
    const now = Date.now()
    expect(isSignalStale(now - 10_000, 5_000, now)).toBe(true)
    expect(isSignalStale(now - 1_000, 5_000, now)).toBe(false)
    // Milliseconds timestamps are accepted too.
    expect(isSignalStale(now - 60_000, 5_000, now)).toBe(true)
  })
})
