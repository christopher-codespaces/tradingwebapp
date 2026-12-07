import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server'
import { canExecuteLiveTrades, isAdminRole } from '@/lib/billing/entitlements'
import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const querySchema = z.object({
  symbol: z.string().min(1).max(32).default('XAUUSD'),
  interval: z.enum(['1m', '5m', '15m']).default('1m'),
  limit: z.coerce.number().int().min(1).max(1000).default(300),
})

interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
}

interface CacheEntry {
  expires: number
  data: { symbol: string; interval: string; candles: Candle[] }
}

const BINANCE_SYMBOL = 'PAXGUSDT'
const CACHE_TTL_MS = 5_000
const cache = new Map<string, CacheEntry>()

export async function GET(request: NextRequest): Promise<NextResponse> {
  let supabase
  try {
    supabase = await createSupabaseServerClient()
  } catch {
    return NextResponse.json({ error: 'Server is not configured' }, { status: 503 })
  }

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { data: subscriptionRow } = await supabase
    .from('subscriptions')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle()

  const subscription =
    subscriptionRow === null
      ? null
      : {
          status: subscriptionRow.status as SubscriptionStatus,
          plan: subscriptionRow.plan as SubscriptionPlan,
        }

  // Admins are never gated by billing; read the role with the service role so
  // RLS cannot hide it.
  let isAdmin = false
  try {
    const admin = createSupabaseAdminClient()
    const { data: profile } = await admin
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()
    isAdmin = isAdminRole(profile?.role)
  } catch {
    isAdmin = false
  }

  if (!canExecuteLiveTrades(subscription, isAdmin)) {
    return NextResponse.json({ error: 'An active subscription is required' }, { status: 403 })
  }

  const parsed = querySchema.safeParse({
    symbol: request.nextUrl.searchParams.get('symbol') ?? undefined,
    interval: request.nextUrl.searchParams.get('interval') ?? undefined,
    limit: request.nextUrl.searchParams.get('limit') ?? undefined,
  })

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid query parameters', detail: parsed.error.issues.map((i) => i.message).join('; ') },
      { status: 400 },
    )
  }

  const { symbol, interval, limit } = parsed.data
  const cacheKey = `${symbol}:${interval}:${limit}`
  const cached = cache.get(cacheKey)
  if (cached && cached.expires > Date.now()) {
    return NextResponse.json(cached.data)
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)

  try {
    const url = `https://api.binance.com/api/v3/klines?symbol=${BINANCE_SYMBOL}&interval=${interval}&limit=${limit}`
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) {
      throw new Error(`market data HTTP ${response.status}`)
    }
    const raw: unknown = await response.json()
    if (!Array.isArray(raw)) {
      throw new Error('invalid market data response')
    }

    const candles: Candle[] = []
    for (const item of raw) {
      if (!Array.isArray(item) || item.length < 5) continue
      const time = Math.floor(Number(item[0]) / 1000)
      const open = Number(item[1])
      const high = Number(item[2])
      const low = Number(item[3])
      const close = Number(item[4])
      if (!Number.isFinite(time) || !Number.isFinite(open)) continue
      if (candles.length > 0 && time <= candles[candles.length - 1]!.time) continue
      candles.push({ time, open, high, low, close })
    }

    if (candles.length === 0) {
      throw new Error('no market data returned')
    }

    const data = { symbol, interval, candles }
    cache.set(cacheKey, { expires: Date.now() + CACHE_TTL_MS, data })
    return NextResponse.json(data)
  } catch {
    const requestId = crypto.randomUUID()
    return NextResponse.json(
      { error: 'Could not load market data. Please try again.', requestId },
      { status: 502 },
    )
  } finally {
    clearTimeout(timeout)
  }
}
