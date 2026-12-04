import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Master webhook authentication.
 *
 * Two modes are supported, evaluated in this order:
 *
 *  1. HMAC upgrade (preferred). Headers:
 *       X-MASTER-SIGNATURE: hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`))
 *       X-MASTER-TIMESTAMP: unix seconds or milliseconds
 *     Requests older (or further in the future) than 10 seconds are rejected,
 *     which makes a captured request unusable once replayed.
 *
 *  2. Shared secret (`X-MASTER-SECRET`), compared in constant time.
 *
 * If HMAC headers are present they must validate: we never silently fall back
 * to the shared secret, since a downgrade would defeat the replay protection.
 */

export const MAX_CLOCK_SKEW_MS = 10_000

export type VerifyFailureReason =
  | 'missing_secret'
  | 'invalid_secret'
  | 'missing_signature'
  | 'invalid_signature'
  | 'missing_timestamp'
  | 'invalid_timestamp'
  | 'stale_timestamp'
  | 'server_misconfigured'

export type VerifyResult =
  | { ok: true; mode: 'hmac' | 'shared-secret' }
  | { ok: false; reason: VerifyFailureReason }

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

/** Constant-time string comparison that does not leak length. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length === 0 || b.length === 0) return false
  return timingSafeEqual(digest(a), digest(b))
}

export function computeSignature(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex')
}

export interface VerifyMasterRequestInput {
  headers: Headers
  rawBody: string
  secret: string | undefined
  now?: number
}

export function verifyMasterRequest({
  headers,
  rawBody,
  secret,
  now = Date.now(),
}: VerifyMasterRequestInput): VerifyResult {
  if (!secret || secret.length < 16) {
    return { ok: false, reason: 'server_misconfigured' }
  }

  const signature = headers.get('x-master-signature')
  const timestamp = headers.get('x-master-timestamp')

  if (signature !== null || timestamp !== null) {
    if (!timestamp) return { ok: false, reason: 'missing_timestamp' }
    if (!signature) return { ok: false, reason: 'missing_signature' }

    const parsed = Number(timestamp)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return { ok: false, reason: 'invalid_timestamp' }
    }

    // Accept both unix seconds and milliseconds from the broadcaster.
    const timestampMs = parsed > 1e12 ? parsed : parsed * 1000
    if (Math.abs(now - timestampMs) > MAX_CLOCK_SKEW_MS) {
      return { ok: false, reason: 'stale_timestamp' }
    }

    const expected = computeSignature(secret, timestamp, rawBody)
    const provided = signature.trim().replace(/^sha256=/i, '').toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(provided)) {
      return { ok: false, reason: 'invalid_signature' }
    }
    if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(provided, 'hex'))) {
      return { ok: false, reason: 'invalid_signature' }
    }
    return { ok: true, mode: 'hmac' }
  }

  const provided = headers.get('x-master-secret')
  if (!provided) return { ok: false, reason: 'missing_secret' }
  if (!constantTimeEqual(provided, secret)) return { ok: false, reason: 'invalid_secret' }
  return { ok: true, mode: 'shared-secret' }
}

/** ENTRY signals older than this are dropped; management events are not. */
export function isSignalStale(signalTs: number, maxAgeMs: number, now = Date.now()): boolean {
  const tsMs = signalTs > 1e12 ? signalTs : signalTs * 1000
  return now - tsMs > maxAgeMs
}
