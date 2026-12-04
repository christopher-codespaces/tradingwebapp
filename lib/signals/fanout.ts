import pLimit from 'p-limit'
import { logger } from '@/lib/logging'
import { getEnv } from '@/lib/env'
import { buildClientId } from '@/lib/mt5/adapter'
import { computeLotSize } from '@/lib/mt5/sizing'
import { resolveSymbolForAccount } from '@/lib/mt5/symbol-map'
import { getMt5Adapter } from '@/lib/mt5/tickerall.adapter'
import { canExecuteLiveTrades } from '@/lib/billing/entitlements'
import {
  evaluateEntryGuard,
  evaluateLockout,
  tradingDayKey,
} from '@/lib/signals/guards'
import type { MasterSignalInput } from '@/lib/signals/schema'
import type { TypedSupabaseClient } from '@/lib/supabase/server'
import type {
  DailyStatsRow,
  DeliveryStatus,
  Mt5AccountRow,
  RiskSettingsRow,
  SubscriptionPlan,
  SubscriptionStatus,
  TradeSide,
} from '@/types/database'

/**
 * Fan-out engine.
 *
 * Invariants:
 *  - One `signal_deliveries` row per (signal, account) — enforced by a unique
 *    constraint, so a duplicate webhook can never open a second trade.
 *  - ENTRY is blocked by subscription status, kill switch, daily limits and the
 *    duplicate-position check. TRAIL_SL / BREAKEVEN / CLOSE are always attempted
 *    for an existing position, even when the user is locked out or unpaid, so
 *    open trades are never stranded.
 *  - Every outcome is recorded with a status, reason and latency.
 */

const SIGNAL_EVENT_ENTRY = 'ENTRY'

interface AccountBundle {
  account: Mt5AccountRow
  risk: RiskSettingsRow
  subscriptionStatus: SubscriptionStatus
  subscriptionPlan: SubscriptionPlan
}

type Outcome =
  | { status: 'executed'; detail?: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; error: string }

export interface EnqueueResult {
  duplicate: boolean
  signalRowId: string | null
  queued: number
  skipped: number
}

function sanitiseError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Unknown error'
  return message
    .replace(/password\s*[:=]\s*\S+/gi, 'password=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, 'Bearer [REDACTED]')
    .slice(0, 500)
}

async function isKillSwitchOn(admin: TypedSupabaseClient): Promise<boolean> {
  const { data } = await admin
    .from('system_flags')
    .select('value')
    .eq('key', 'global_kill_switch')
    .maybeSingle()

  if (!data) return false
  const value = data.value
  if (typeof value === 'boolean') return value
  if (value && typeof value === 'object' && !Array.isArray(value) && 'enabled' in value) {
    return Boolean((value as { enabled?: unknown }).enabled)
  }
  return false
}

/** Persist the signal and materialise the delivery queue. */
export async function enqueueSignal(
  admin: TypedSupabaseClient,
  signal: MasterSignalInput,
  signatureValid: boolean,
): Promise<EnqueueResult> {
  const { data: inserted, error: insertError } = await admin
    .from('master_signals')
    .insert({
      signal_id: signal.signal_id,
      master_ticket: signal.master_ticket,
      event_type: signal.event,
      symbol: signal.symbol,
      side: signal.side,
      price: signal.price,
      sl: signal.sl,
      tp: signal.tp,
      lots_master: signal.lots,
      payload: { ...signal },
      received_at: new Date().toISOString(),
      signature_valid: signatureValid,
    })
    .select('id')
    .single()

  if (insertError) {
    // 23505 = unique_violation on signal_id → a duplicate delivery attempt.
    if (insertError.code === '23505') {
      const { data: existing } = await admin
        .from('master_signals')
        .select('id')
        .eq('signal_id', signal.signal_id)
        .maybeSingle()
      return { duplicate: true, signalRowId: existing?.id ?? null, queued: 0, skipped: 0 }
    }
    throw new Error(`Failed to persist master signal: ${insertError.message}`)
  }

  if (!inserted) throw new Error('Failed to persist master signal: no row returned')

  const killSwitch = await isKillSwitchOn(admin)
  const { data: subscriptions } = await admin
    .from('subscriptions')
    .select('user_id, status, plan')

  const entitledUserIds = new Set(
    (subscriptions ?? [])
      .filter((row) => canExecuteLiveTrades({ status: row.status, plan: row.plan }))
      .map((row) => row.user_id),
  )

  const { data: accounts } = await admin
    .from('mt5_accounts')
    .select('*')
    .eq('is_bot_enabled', true)
    .limit(1000)

  const deliveries: Array<{
    signal_id: string
    account_id: string
    status: DeliveryStatus
    skip_reason: string | null
  }> = []

  const isEntry = signal.event === SIGNAL_EVENT_ENTRY

  for (const account of accounts ?? []) {
    let status: DeliveryStatus = 'queued'
    let reason: string | null = null

    // Management events (TRAIL_SL / BREAKEVEN / CLOSE) are always queued: a
    // user who lapsed, hit a lockout or was caught by the kill switch must
    // still have their open positions managed to close.
    if (isEntry) {
      if (killSwitch) {
        status = 'skipped'
        reason = 'kill_switch'
      } else if (!entitledUserIds.has(account.user_id)) {
        status = 'skipped'
        reason = 'subscription_inactive'
      } else if (account.connection_status !== 'connected') {
        status = 'skipped'
        reason = 'account_disconnected'
      }
    }

    deliveries.push({ signal_id: inserted.id, account_id: account.id, status, skip_reason: reason })
  }

  if (deliveries.length > 0) {
    const { error: deliveryError } = await admin
      .from('signal_deliveries')
      .upsert(deliveries, { onConflict: 'signal_id,account_id', ignoreDuplicates: true })
    if (deliveryError) {
      logger.error({ error: deliveryError.message, signalId: signal.signal_id }, 'delivery enqueue failed')
      throw new Error(`Failed to enqueue deliveries: ${deliveryError.message}`)
    }
  }

  const queued = deliveries.filter((delivery) => delivery.status === 'queued').length
  return {
    duplicate: false,
    signalRowId: inserted.id,
    queued,
    skipped: deliveries.length - queued,
  }
}

async function loadBundle(
  admin: TypedSupabaseClient,
  accountId: string,
): Promise<AccountBundle | null> {
  const { data: account } = await admin
    .from('mt5_accounts')
    .select('*')
    .eq('id', accountId)
    .maybeSingle()

  if (!account) return null

  let { data: risk } = await admin
    .from('risk_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()

  if (!risk) {
    const { data: created, error } = await admin
      .from('risk_settings')
      .insert({
        account_id: accountId,
        risk_per_trade_pct: 0.75,
        max_trades_per_day: 2,
        daily_profit_target: account.account_currency === 'ZAR' ? 500 : 30,
        daily_max_loss: account.account_currency === 'ZAR' ? 500 : 25,
        currency: account.account_currency,
      })
      .select('*')
      .single()
    if (error) throw new Error(`Cannot create risk settings: ${error.message}`)
    risk = created
  }

  const { data: subscription } = await admin
    .from('subscriptions')
    .select('status, plan')
    .eq('user_id', account.user_id)
    .maybeSingle()

  return {
    account,
    risk,
    subscriptionStatus: subscription?.status ?? 'none',
    subscriptionPlan: (subscription?.plan ?? 'starter') as SubscriptionPlan,
  }
}

async function getDailyStats(
  admin: TypedSupabaseClient,
  accountId: string,
): Promise<DailyStatsRow> {
  const tradeDate = tradingDayKey()

  const { data: existing } = await admin
    .from('daily_stats')
    .select('*')
    .eq('account_id', accountId)
    .eq('trade_date', tradeDate)
    .maybeSingle()

  if (existing) return existing

  const { data: created, error } = await admin
    .from('daily_stats')
    .insert({ account_id: accountId, trade_date: tradeDate })
    .select('*')
    .single()

  if (error) {
    // Unique-violation race with a concurrent signal: read the winner's row.
    const { data: raced } = await admin
      .from('daily_stats')
      .select('*')
      .eq('account_id', accountId)
      .eq('trade_date', tradeDate)
      .maybeSingle()
    if (raced) return raced
    throw new Error(`Cannot create daily stats: ${error.message}`)
  }
  return created
}

/**
 * Recompute a day's counters from the source of truth (`trades`) and re-evaluate
 * the lockout. Idempotent: safe to call from the fan-out and from cron.
 */
export async function refreshDailyStats(
  admin: TypedSupabaseClient,
  accountId: string,
  tradeDate = tradingDayKey(),
): Promise<{ stats: DailyStatsRow; lockedOut: boolean; lockReason: string | null }> {
  const start = `${tradeDate}T00:00:00.000Z`
  const endDate = new Date(`${tradeDate}T00:00:00.000Z`)
  endDate.setUTCDate(endDate.getUTCDate() + 1)
  const end = endDate.toISOString()

  const { data: trades } = await admin
    .from('trades')
    .select('status, net_profit, opened_at')
    .eq('account_id', accountId)
    .gte('opened_at', start)
    .lt('opened_at', end)

  const tradesUsed = trades?.length ?? 0
  const realizedPnl = (trades ?? []).reduce((total, trade) => {
    if (trade.status === 'closed' && typeof trade.net_profit === 'number') {
      return total + trade.net_profit
    }
    return total
  }, 0)

  const { data: risk } = await admin
    .from('risk_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()

  const decision = evaluateLockout({
    tradesUsed,
    maxTradesPerDay: risk?.max_trades_per_day ?? 2,
    realizedPnl,
    dailyProfitTarget: risk?.daily_profit_target ?? 0,
    dailyMaxLoss: risk?.daily_max_loss ?? 0,
    lockedOut: false,
  })

  const { data: updated, error } = await admin
    .from('daily_stats')
    .upsert(
      {
        account_id: accountId,
        trade_date: tradeDate,
        trades_used: tradesUsed,
        realized_pnl: Number(realizedPnl.toFixed(2)),
        locked_out: decision.lockedOut,
        lock_reason: decision.reason,
      },
      { onConflict: 'account_id,trade_date' },
    )
    .select('*')
    .single()

  if (error || !updated) {
    throw new Error(`Cannot refresh daily stats: ${error?.message ?? 'no row returned'}`)
  }

  return { stats: updated, lockedOut: decision.lockedOut, lockReason: decision.reason }
}

async function recordDelivery(
  admin: TypedSupabaseClient,
  deliveryId: string,
  outcome: Outcome,
  latencyMs: number,
): Promise<void> {
  const { error } = await admin
    .from('signal_deliveries')
    .update({
      status: outcome.status,
      skip_reason: outcome.status === 'skipped' ? outcome.reason : null,
      error: outcome.status === 'failed' ? outcome.error : null,
      latency_ms: latencyMs,
      updated_at: new Date().toISOString(),
    })
    .eq('id', deliveryId)

  if (error) {
    logger.error({ deliveryId, error: error.message }, 'failed to record delivery outcome')
  }
}

/** ENTRY: guard rails → sizing → market order → bookkeeping. */
async function handleEntry(
  admin: TypedSupabaseClient,
  signal: MasterSignalInput,
  bundle: AccountBundle,
): Promise<Outcome> {
  const env = getEnv()
  const { account, risk, subscriptionStatus, subscriptionPlan } = bundle

  if (!canExecuteLiveTrades({ status: subscriptionStatus, plan: subscriptionPlan })) {
    return { status: 'skipped', reason: 'subscription_inactive' }
  }
  if (!account.is_bot_enabled) return { status: 'skipped', reason: 'bot_disabled' }
  if (account.connection_status !== 'connected') {
    return { status: 'skipped', reason: 'account_disconnected' }
  }
  if (signal.sl <= 0) return { status: 'skipped', reason: 'missing_stop_loss' }

  const daily = await getDailyStats(admin, account.id)
  const guard = evaluateEntryGuard({
    tradesUsed: daily.trades_used,
    maxTradesPerDay: risk.max_trades_per_day,
    realizedPnl: daily.realized_pnl,
    dailyProfitTarget: risk.daily_profit_target,
    dailyMaxLoss: risk.daily_max_loss,
    lockedOut: daily.locked_out,
  })
  if (!guard.allowed) return { status: 'skipped', reason: guard.reason }

  const { data: existing } = await admin
    .from('trades')
    .select('id')
    .eq('account_id', account.id)
    .eq('master_ticket', signal.master_ticket)
    .eq('status', 'open')
    .maybeSingle()
  if (existing) return { status: 'skipped', reason: 'already_open' }

  const adapter = getMt5Adapter()
  const symbol = await resolveSymbolForAccount(
    account.id,
    () => adapter.getSymbols(account.metaapi_account_id),
    account.symbol_override,
  )
  if (!symbol) return { status: 'skipped', reason: 'symbol_not_found' }

  const [info, spec, quote] = await Promise.all([
    adapter.getAccountInfo(account.metaapi_account_id),
    adapter.getSymbolSpec(account.metaapi_account_id, symbol),
    adapter.getPrice(account.metaapi_account_id, symbol),
  ])

  if (quote.spreadPoints > env.MT5_MAX_SPREAD_POINTS) {
    return { status: 'skipped', reason: 'spread_too_wide' }
  }

  const slavePrice = signal.side === 'BUY' ? quote.ask : quote.bid
  const slippagePoints =
    spec.tickSize > 0 ? Math.abs(slavePrice - signal.price) / spec.tickSize : 0
  if (slippagePoints > env.MT5_MAX_SLIPPAGE_POINTS) {
    return { status: 'skipped', reason: 'slippage_too_high' }
  }

  const sizing = computeLotSize({
    equity: info.equity,
    riskPct: risk.risk_per_trade_pct,
    entry: slavePrice,
    sl: signal.sl,
    tickSize: spec.tickSize,
    tickValue: spec.tickValue,
    minLot: spec.minLot,
    maxLot: spec.maxLot,
    lotStep: spec.lotStep,
  })
  if (!sizing.ok) return { status: 'skipped', reason: sizing.reason }

  // Stop levels: reject a stop the broker will not accept instead of retrying.
  const stopsDistance = spec.tickSize > 0 ? Math.abs(slavePrice - signal.sl) / spec.tickSize : 0
  if (spec.stopsLevel > 0 && stopsDistance < spec.stopsLevel) {
    return { status: 'skipped', reason: 'sl_too_close_to_market' }
  }

  const side: TradeSide = signal.side
  const clientId = buildClientId(signal.signal_id, account.id)
  const takeProfit = signal.tp > 0 ? signal.tp : undefined

  const order = await adapter.openMarket(account.metaapi_account_id, {
    symbol,
    side,
    lots: sizing.lots,
    stopLoss: signal.sl,
    takeProfit,
    clientId,
    comment: `GP ${signal.master_ticket}`,
  })

  const { error: tradeError } = await admin.from('trades').insert({
    account_id: account.id,
    signal_id: null,
    master_ticket: signal.master_ticket,
    slave_ticket: order.ticket,
    symbol,
    side,
    lots: sizing.lots,
    entry_price: order.price,
    current_sl: signal.sl,
    status: 'open',
    opened_at: new Date().toISOString(),
  })

  if (tradeError) {
    // The position exists at the broker but could not be booked. Closing it is
    // the only safe option: an unmanaged trade is worse than no trade.
    logger.error(
      { accountId: account.id, ticket: order.ticket, error: tradeError.message },
      'trade booking failed after order fill — closing position',
    )
    await adapter
      .closePosition(account.metaapi_account_id, order.ticket)
      .catch((closeError: unknown) => {
        logger.error(
          { accountId: account.id, ticket: order.ticket, error: sanitiseError(closeError) },
          'orphan position could not be closed — requires manual intervention',
        )
      })
    return { status: 'failed', error: `Order filled but not booked: ${tradeError.message}` }
  }

  await refreshDailyStats(admin, account.id)
  return { status: 'executed' }
}

/** TRAIL_SL / BREAKEVEN: only ever move the stop in the profit direction. */
async function handleStopUpdate(
  admin: TypedSupabaseClient,
  signal: MasterSignalInput,
  bundle: AccountBundle,
): Promise<Outcome> {
  const { account } = bundle

  const { data: trade } = await admin
    .from('trades')
    .select('*')
    .eq('account_id', account.id)
    .eq('master_ticket', signal.master_ticket)
    .eq('status', 'open')
    .maybeSingle()

  if (!trade) return { status: 'skipped', reason: 'no_open_position' }
  if (!trade.slave_ticket) return { status: 'skipped', reason: 'missing_slave_ticket' }
  if (signal.sl <= 0) return { status: 'skipped', reason: 'missing_stop_loss' }

  const currentSl = trade.current_sl ?? 0
  const isBuy = trade.side === 'BUY'
  const improves = currentSl === 0 || (isBuy ? signal.sl > currentSl : signal.sl < currentSl)

  if (!improves) {
    return signal.event === 'BREAKEVEN'
      ? { status: 'skipped', reason: 'breakeven_not_applicable' }
      : { status: 'skipped', reason: 'sl_not_improved' }
  }

  const adapter = getMt5Adapter()
  await adapter.modifyPosition(account.metaapi_account_id, trade.slave_ticket, {
    stopLoss: signal.sl,
  })

  await admin.from('trades').update({ current_sl: signal.sl }).eq('id', trade.id)
  return { status: 'executed' }
}

/** CLOSE: always honoured once a position exists. */
async function handleClose(
  admin: TypedSupabaseClient,
  signal: MasterSignalInput,
  bundle: AccountBundle,
): Promise<Outcome> {
  const { account } = bundle

  const { data: trade } = await admin
    .from('trades')
    .select('*')
    .eq('account_id', account.id)
    .eq('master_ticket', signal.master_ticket)
    .eq('status', 'open')
    .maybeSingle()

  if (!trade) return { status: 'skipped', reason: 'no_open_position' }
  if (!trade.slave_ticket) return { status: 'skipped', reason: 'missing_slave_ticket' }

  const adapter = getMt5Adapter()
  const result = await adapter.closePosition(account.metaapi_account_id, trade.slave_ticket)

  await admin
    .from('trades')
    .update({
      status: 'closed',
      exit_price: result.exitPrice > 0 ? result.exitPrice : signal.price,
      net_profit: result.profit,
      closed_at: new Date().toISOString(),
    })
    .eq('id', trade.id)

  await refreshDailyStats(admin, account.id)
  return { status: 'executed' }
}

async function processDelivery(
  admin: TypedSupabaseClient,
  signal: MasterSignalInput,
  delivery: { id: string; account_id: string },
  killSwitch: boolean,
): Promise<void> {
  const startedAt = Date.now()
  let outcome: Outcome

  try {
    const bundle = await loadBundle(admin, delivery.account_id)
    if (!bundle) {
      outcome = { status: 'skipped', reason: 'account_missing' }
    } else if (signal.event === SIGNAL_EVENT_ENTRY) {
      if (killSwitch) {
        outcome = { status: 'skipped', reason: 'kill_switch' }
      } else {
        outcome = await handleEntry(admin, signal, bundle)
      }
    } else if (signal.event === 'CLOSE') {
      outcome = await handleClose(admin, signal, bundle)
    } else {
      outcome = await handleStopUpdate(admin, signal, bundle)
    }
  } catch (error) {
    outcome = { status: 'failed', error: sanitiseError(error) }
    logger.error(
      { accountId: delivery.account_id, signalId: signal.signal_id, event: signal.event, error: sanitiseError(error) },
      'delivery failed',
    )
  }

  await recordDelivery(admin, delivery.id, outcome, Date.now() - startedAt)
}

/**
 * Process the queued deliveries for a persisted signal.
 * Called from `after()` in the webhook route so the master EA is never blocked.
 */
export async function processSignal(
  admin: TypedSupabaseClient,
  signalRowId: string,
): Promise<{ processed: number; executed: number; skipped: number; failed: number }> {
  const { data: signalRow, error } = await admin
    .from('master_signals')
    .select('*')
    .eq('id', signalRowId)
    .maybeSingle()

  if (error || !signalRow) {
    logger.error({ signalRowId, error: error?.message }, 'cannot load signal for processing')
    return { processed: 0, executed: 0, skipped: 0, failed: 0 }
  }

  const signal: MasterSignalInput = {
    signal_id: signalRow.signal_id,
    event: signalRow.event_type,
    master_ticket: Number(signalRow.master_ticket),
    symbol: signalRow.symbol,
    side: signalRow.side,
    price: Number(signalRow.price),
    sl: signalRow.sl ?? 0,
    tp: signalRow.tp ?? 0,
    lots: signalRow.lots_master ?? 0,
    master_equity: 0,
    ts: new Date(signalRow.received_at).getTime(),
  }

  const { data: deliveries } = await admin
    .from('signal_deliveries')
    .select('id, account_id')
    .eq('signal_id', signalRowId)
    .eq('status', 'queued')

  if (!deliveries || deliveries.length === 0) {
    return { processed: 0, executed: 0, skipped: 0, failed: 0 }
  }

  const killSwitch = await isKillSwitchOn(admin)
  const limit = pLimit(getEnv().FANOUT_CONCURRENCY)

  await Promise.allSettled(
    deliveries.map((delivery) =>
      limit(() => processDelivery(admin, signal, delivery, killSwitch)),
    ),
  )

  const { data: finalRows } = await admin
    .from('signal_deliveries')
    .select('status')
    .eq('signal_id', signalRowId)

  const counts = { executed: 0, skipped: 0, failed: 0 }
  for (const row of finalRows ?? []) {
    if (row.status === 'executed') counts.executed += 1
    else if (row.status === 'skipped') counts.skipped += 1
    else if (row.status === 'failed') counts.failed += 1
  }

  return { processed: deliveries.length, ...counts }
}
