import { NextResponse, type NextRequest } from 'next/server'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { describeIssues } from '@/lib/signals/schema'
import { verifyMasterRequest } from '@/lib/signals/verify'
import { botHeartbeatSchema, resolveHeartbeatTime, shouldRecordEvent } from '@/lib/monitor/schema'
import { writeMasterLevels } from '@/lib/monitor/levels'
import { isBotId } from '@/lib/bots/catalog'
import { DEFAULT_BOT_ID } from '@/lib/bots/types'
import { clientIpFrom, rateLimit } from '@/lib/rate-limit'
import { logger } from '@/lib/logging'
import type { Json, MasterStatsRow } from '@/types/database'

/**
 * Master bot heartbeat.
 *
 * The AWS GoldM1Scalper_CloudMaster EA calls this on every M1 close (and for
 * explicit events such as ORDER_ARMED / TRADE_CLOSED). Authentication reuses the
 * master webhook secret: `X-MASTER-SECRET`, or the HMAC pair
 * `X-MASTER-TIMESTAMP` + `X-MASTER-SIGNATURE`.
 *
 * The latest pulse is upserted into the singleton `master_bot_status` row; a
 * `master_bot_events` row is only written when the state or reason changed (or
 * the EA sent an explicit event), so one heartbeat per minute does not flood
 * the activity feed.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ROUTE = '/api/webhook/bot-heartbeat'
const EVENT_RETENTION_DAYS = 7

function hashPayload(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex').slice(0, 32)
}

function round2(value: number): number {
  return Number(value.toFixed(2))
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ipLimit = rateLimit(`webhook:heartbeat:${clientIpFrom(request.headers)}`, {
    limit: 300,
    windowMs: 60_000,
  })
  if (!ipLimit.ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const rawBody = await request.text()
  const payloadHash = hashPayload(rawBody)

  let admin: ReturnType<typeof createSupabaseAdminClient>
  try {
    admin = createSupabaseAdminClient()
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'heartbeat: no admin client',
    )
    return NextResponse.json({ error: 'Server is not configured' }, { status: 503 })
  }

  const logRejected = async (statusCode: number, errorMessage: string) => {
    const { error } = await admin.from('webhook_logs').insert({
      direction: 'inbound',
      route: ROUTE,
      status_code: statusCode,
      payload_hash: payloadHash,
      error: errorMessage,
    })
    if (error) logger.error({ error: error.message }, 'cannot write heartbeat webhook log')
  }

  const verification = verifyMasterRequest({
    headers: request.headers,
    rawBody,
    secret: process.env.MASTER_WEBHOOK_SECRET,
  })

  if (!verification.ok) {
    logger.warn({ reason: verification.reason, hash: payloadHash }, 'heartbeat rejected')
    await logRejected(401, verification.reason)
    return NextResponse.json(
      { error: 'Unauthorized', reason: verification.reason },
      { status: 401 },
    )
  }

  let json: unknown
  try {
    json = JSON.parse(rawBody)
  } catch {
    await logRejected(400, 'invalid_json')
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = botHeartbeatSchema.safeParse(json)
  if (!parsed.success) {
    const detail = describeIssues(parsed.error)
    await logRejected(400, detail)
    return NextResponse.json({ error: 'Invalid payload', detail }, { status: 400 })
  }

  const beat = parsed.data
  const receivedAt = new Date()
  const heartbeatAt = resolveHeartbeatTime(beat.timestamp, receivedAt)
  const eventType = beat.event ?? 'HEARTBEAT'
  const botId = isBotId(beat.bot_id) ? beat.bot_id : DEFAULT_BOT_ID

  // Additional bots (e.g. ApexEMA V29) report their own pulse. It is stored as
  // a `bot_status:<bot_id>` flag so the flagship's singleton row is untouched.
  if (botId !== DEFAULT_BOT_ID) {
    const flagValue = {
      bot_id: botId,
      account_number: beat.account_number,
      balance: round2(beat.balance),
      equity: round2(beat.equity),
      floating_pnl: round2(beat.floating_pnl),
      bot_state: beat.bot_state,
      state_reason: beat.state_reason,
      daily_trades_used: beat.daily_trades_used,
      max_trades_per_day: beat.max_trades_per_day ?? 3,
      daily_pnl: round2(beat.daily_pnl),
      open_positions: beat.open_positions,
      heartbeat_at: heartbeatAt.toISOString(),
      updated_at: receivedAt.toISOString(),
      bid: beat.bid ?? null,
      ask: beat.ask ?? null,
      ema50: beat.ema50 ?? null,
      ema_bias: beat.ema_bias ?? null,
      armed_buy_stop: beat.armed_buy_stop ?? null,
      armed_sell_stop: beat.armed_sell_stop ?? null,
      active_entry: beat.active_entry ?? null,
      active_sl: beat.active_sl ?? null,
      active_side: beat.active_side ?? null,
    }

    const { error: flagError } = await admin.from('system_flags').upsert(
      { key: `bot_status:${botId}`, value: flagValue as unknown as Json },
      { onConflict: 'key' },
    )

    if (flagError) {
      logger.error({ error: flagError.message, botId }, 'heartbeat: cannot store bot status')
      await logRejected(500, flagError.message)
      return NextResponse.json({ error: 'Cannot store heartbeat' }, { status: 500 })
    }

    await admin.from('webhook_logs').insert({
      direction: 'inbound',
      route: ROUTE,
      status_code: 200,
      payload_hash: payloadHash,
      error: null,
    })

    return NextResponse.json(
      {
        ok: true,
        bot_id: botId,
        state: beat.bot_state,
        event: eventType,
        heartbeat_at: heartbeatAt.toISOString(),
        mode: verification.mode,
      },
      { status: 200 },
    )
  }

  const { data: previous, error: previousError } = await admin
    .from('master_bot_status')
    .select('bot_state, state_reason')
    .eq('id', 1)
    .maybeSingle()

  if (previousError) {
    logger.error({ error: previousError.message }, 'heartbeat: cannot read current status')
    await logRejected(500, previousError.message)
    return NextResponse.json({ error: 'Status store is unavailable' }, { status: 500 })
  }

  const { error: upsertError } = await admin.from('master_bot_status').upsert(
    {
      id: 1,
      account_number: beat.account_number,
      balance: round2(beat.balance),
      equity: round2(beat.equity),
      floating_pnl: round2(beat.floating_pnl),
      bot_state: beat.bot_state,
      state_reason: beat.state_reason,
      daily_trades_used: beat.daily_trades_used,
      max_trades_per_day: beat.max_trades_per_day ?? 2,
      daily_pnl: round2(beat.daily_pnl),
      open_positions: beat.open_positions,
      heartbeat_at: heartbeatAt.toISOString(),
    },
    { onConflict: 'id' },
  )

  if (upsertError) {
    logger.error({ error: upsertError.message }, 'heartbeat: cannot store status')
    await logRejected(500, upsertError.message)
    return NextResponse.json({ error: 'Cannot store heartbeat' }, { status: 500 })
  }

  // Live chart levels: bid/ask, 50-EMA bias, armed stop orders and the active
  // trade's entry/trailing stop. Stored separately so the feature needs no
  // schema change; failure here must never reject a valid heartbeat.
  const hasLevels =
    beat.bid !== undefined ||
    beat.ema50 !== undefined ||
    beat.armed_buy_stop !== undefined ||
    beat.armed_sell_stop !== undefined ||
    beat.active_entry !== undefined

  if (hasLevels) {
    try {
      await writeMasterLevels(
        admin,
        {
          bid: beat.bid ?? null,
          ask: beat.ask ?? null,
          ema50: beat.ema50 ?? null,
          ema_bias: beat.ema_bias ?? null,
          armed_buy_stop: beat.armed_buy_stop ?? null,
          armed_sell_stop: beat.armed_sell_stop ?? null,
          active_entry: beat.active_entry ?? null,
          active_sl: beat.active_sl ?? null,
          active_side: beat.active_side ?? null,
          timestamp: beat.timestamp,
        },
        heartbeatAt.toISOString(),
      )
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : 'unknown' },
        'heartbeat: cannot store live levels',
      )
    }
  }

  const recordedEvent = shouldRecordEvent(
    previous ? { state: previous.bot_state, reason: previous.state_reason ?? '' } : null,
    { state: beat.bot_state, reason: beat.state_reason },
    eventType,
  )

  if (recordedEvent) {
    const { error: eventError } = await admin.from('master_bot_events').insert({
      event_type: eventType,
      bot_state: beat.bot_state,
      message: beat.message ?? beat.state_reason,
      account_number: beat.account_number,
      payload: beat as unknown as Json,
    })
    if (eventError) {
      logger.error({ error: eventError.message }, 'heartbeat: cannot store event')
    }
  }

  if (beat.stats) {
    const stats = beat.stats
    const statsUpdate: Partial<MasterStatsRow> = {
      id: 1,
      updated_at: receivedAt.toISOString(),
    }
    if (typeof stats.win_rate === 'number') statsUpdate.win_rate = round2(stats.win_rate)
    if (typeof stats.profit_factor === 'number') statsUpdate.profit_factor = round2(stats.profit_factor)
    if (typeof stats.max_drawdown === 'number') statsUpdate.max_drawdown = round2(stats.max_drawdown)
    if (typeof stats.total_trades === 'number') statsUpdate.total_trades = stats.total_trades
    if (typeof stats.net_profit === 'number') statsUpdate.net_profit = round2(stats.net_profit)
    if (typeof stats.winning_trades === 'number') statsUpdate.winning_trades = stats.winning_trades

    const { error: statsError } = await admin
      .from('master_stats')
      .upsert(statsUpdate, { onConflict: 'id' })
    if (statsError) logger.error({ error: statsError.message }, 'heartbeat: cannot store stats')
  }

  // Hourly tidy-up: the feed only needs the recent past.
  if (receivedAt.getUTCMinutes() === 0) {
    const cutoff = new Date(
      receivedAt.getTime() - EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString()
    await admin.from('master_bot_events').delete().lt('created_at', cutoff)
  }

  const { error: logError } = await admin.from('webhook_logs').insert({
    direction: 'inbound',
    route: ROUTE,
    status_code: 200,
    payload_hash: payloadHash,
    error: null,
  })
  if (logError) logger.error({ error: logError.message }, 'cannot write heartbeat webhook log')

  return NextResponse.json(
    {
      ok: true,
      state: beat.bot_state,
      event: eventType,
      recorded_event: recordedEvent,
      heartbeat_at: heartbeatAt.toISOString(),
      mode: verification.mode,
    },
    { status: 200 },
  )
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: 'Method not allowed', hint: 'POST a heartbeat payload from the master EA.' },
    { status: 405 },
  )
}
