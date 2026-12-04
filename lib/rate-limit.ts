/**
 * In-memory token bucket rate limiter.
 *
 * Documented limits (see docs/RUNBOOK.md):
 *   - /api/mt5/test-connection : 5 requests / 60s per user (and per IP)
 *   - /api/webhook/master-signal : 300 requests / 60s per source IP
 *   - /api/webhooks/billing : 120 requests / 60s per source IP
 *   - auth form submissions : 10 requests / 60s per IP
 *
 * This is intentionally dependency-free. It is per-instance (per serverless
 * lambda), so a determined attacker distributed across many instances gets more
 * headroom than the numbers above; the webhook additionally requires a shared
 * secret and HMAC, which is the real gate. For multi-instance hard guarantees,
 * swap `consume` for an Upstash/Redis counter — the interface stays the same.
 */

interface Bucket {
  tokens: number
  updatedAt: number
}

const buckets = new Map<string, Bucket>()
const MAX_ENTRIES = 20_000

export interface RateLimitResult {
  ok: boolean
  limit: number
  remaining: number
  resetAt: number
}

export interface RateLimitOptions {
  limit: number
  windowMs: number
}

export function rateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const now = Date.now()
  const refillPerMs = options.limit / options.windowMs

  if (buckets.size > MAX_ENTRIES) {
    // Bound memory: drop the oldest half rather than growing without limit.
    const entries = [...buckets.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
    for (const [oldKey] of entries.slice(0, Math.floor(entries.length / 2))) {
      buckets.delete(oldKey)
    }
  }

  const existing = buckets.get(key)
  if (!existing) {
    buckets.set(key, { tokens: options.limit - 1, updatedAt: now })
    return { ok: true, limit: options.limit, remaining: options.limit - 1, resetAt: now + options.windowMs }
  }

  const refilled = Math.min(
    options.limit,
    existing.tokens + (now - existing.updatedAt) * refillPerMs,
  )

  if (refilled < 1) {
    buckets.set(key, { tokens: refilled, updatedAt: now })
    return { ok: false, limit: options.limit, remaining: 0, resetAt: now + Math.ceil((1 - refilled) / refillPerMs) }
  }

  buckets.set(key, { tokens: refilled - 1, updatedAt: now })
  return {
    ok: true,
    limit: options.limit,
    remaining: Math.floor(refilled - 1),
    resetAt: now + options.windowMs,
  }
}

export function clientIpFrom(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]
    if (first) return first.trim()
  }
  return headers.get('x-real-ip') ?? 'unknown'
}

/** Test seam. */
export function __resetRateLimitsForTests(): void {
  buckets.clear()
}
