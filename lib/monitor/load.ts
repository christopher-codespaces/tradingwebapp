import { logger } from '@/lib/logging'
import {
  DEFAULT_MASTER_STATUS,
  EMPTY_LEVELS,
  STATUS_EVENT_LABELS,
  defaultMonitorPayload,
  type MasterMonitorPayload,
  type MasterMonitorSignal,
  type MasterMonitorStatus,
  type MonitorActivityItem,
} from '@/lib/monitor/types'
import { readMasterLevels } from '@/lib/monitor/levels'
import { readBotTrades, summariseTrades } from '@/lib/bots/trades'
import { DEFAULT_BOT_ID, type BotId } from '@/lib/bots/types'
import type { TypedSupabaseClient } from '@/lib/supabase/server'
import type { BotState, TradeSide } from '@/types/database'

/**
 * Reads the admin master-monitor snapshot for one bot: the latest heartbeat,
 * live price levels, closed trade history, all-time statistics, recent signals
 * (chart markers) and a merged activity feed.
 *
 * A missing singleton row is not an error: the monitor renders a clean
 * WAITING_FOR_MARKET placeholder until the bot's EA sends its first pulse.
 */

const SIGNAL_LABELS: Record<string, string> = {
  ENTRY: 'Trade opened',
  TRAIL_SL: 'Trailing SL updated',
  BREAKEVEN: 'Breakeven locked',
  CLOSE: 'Trade closed',
  SESSION_OPEN: 'Session opened',
  SKIP: 'Setup skipped',
  DAY_RECAP: 'Day recap',
}

const CHART_SIGNAL_EVENTS = new Set(['ENTRY', 'CLOSE', 'TRAIL_SL', 'BREAKEVEN'])

function isMissingRelation(error: { code?: string; message: string } | null): boolean {
  if (!error) return false
  return error.code === '42P01' || /does not exist/i.test(error.message)
}

function price(value: number): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function botStatusKey(botId: BotId): string {
  return `bot_status:${botId}`
}

/**
 * Bots other than the flagship master report their own pulse; it is stored as a
 * jsonb row keyed `bot_status:<bot_id>` so a second terminal never overwrites
 * the master's status row.
 */
async function readFlaggedStatus(
  admin: TypedSupabaseClient,
  botId: BotId,
): Promise<MasterMonitorStatus> {
  const { data, error } = await admin
    .from('system_flags')
    .select('value')
    .eq('key', botStatusKey(botId))
    .maybeSingle()

  if (error || !data?.value) {
    return { ...DEFAULT_MASTER_STATUS }
  }

  const raw = data.value as Record<string, unknown>
  const states = ['SCANNING', 'IN_TRADE', 'DAILY_LOCKED', 'OUTSIDE_SESSION'] as const
  const state = states.find((value) => value === raw.bot_state) ?? 'WAITING_FOR_MARKET'
  const heartbeatAt = typeof raw.heartbeat_at === 'string' ? raw.heartbeat_at : null

  return {
    accountNumber: typeof raw.account_number === 'string' ? raw.account_number : null,
    balance: typeof raw.balance === 'number' ? raw.balance : null,
    equity: typeof raw.equity === 'number' ? raw.equity : null,
    floatingPnl: typeof raw.floating_pnl === 'number' ? raw.floating_pnl : null,
    state: state as BotState,
    reason:
      typeof raw.state_reason === 'string' && raw.state_reason.trim() !== ''
        ? raw.state_reason
        : DEFAULT_MASTER_STATUS.reason,
    dailyTradesUsed: typeof raw.daily_trades_used === 'number' ? raw.daily_trades_used : 0,
    maxTradesPerDay: typeof raw.max_trades_per_day === 'number' ? raw.max_trades_per_day : 3,
    dailyPnl: typeof raw.daily_pnl === 'number' ? raw.daily_pnl : 0,
    openPositions: typeof raw.open_positions === 'number' ? raw.open_positions : 0,
    heartbeatAt,
    bid: positive(raw.bid),
    ask: positive(raw.ask),
    ema50: positive(raw.ema50),
    emaBias: raw.ema_bias === 'BULLISH' || raw.ema_bias === 'BEARISH' ? raw.ema_bias : null,
    armedBuyStop: positive(raw.armed_buy_stop),
    armedSellStop: positive(raw.armed_sell_stop),
    activeEntry: positive(raw.active_entry),
    activeSl: positive(raw.active_sl),
    activeSide: raw.active_side === 'BUY' || raw.active_side === 'SELL' ? raw.active_side : null,
    updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
  }
}

export async function loadMasterMonitor(
  admin: TypedSupabaseClient,
  botId: BotId = DEFAULT_BOT_ID,
): Promise<MasterMonitorPayload> {
  const generatedAt = new Date().toISOString()
  const isMaster = botId === DEFAULT_BOT_ID

  const [statusResult, statsResult, eventsResult, signalsResult, levels, trades] = await Promise.all([
    isMaster
      ? admin.from('master_bot_status').select('*').eq('id', 1).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    isMaster
      ? admin.from('master_stats').select('*').eq('id', 1).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    isMaster
      ? admin
          .from('master_bot_events')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(30)
      : Promise.resolve({ data: [], error: null }),
    isMaster
      ? admin
          .from('master_signals')
          .select('id, signal_id, event_type, symbol, side, master_ticket, price, sl, received_at')
          .order('received_at', { ascending: false })
          .limit(60)
      : Promise.resolve({ data: [], error: null }),
    isMaster ? readMasterLevels(admin).catch(() => ({ ...EMPTY_LEVELS })) : { ...EMPTY_LEVELS },
    readBotTrades(admin, botId).catch((error) => {
      logger.warn(
        { error: error instanceof Error ? error.message : 'unknown', botId },
        'cannot read bot trade history',
      )
      return []
    }),
  ])

  if (statusResult.error || eventsResult.error) {
    const error = statusResult.error ?? eventsResult.error
    if (isMissingRelation(error)) {
      logger.warn('master monitor tables are missing — apply supabase/migrations/003_master_monitor.sql')
      return { ...defaultMonitorPayload(generatedAt, botId), available: false, status: null }
    }
    logger.error({ error: error?.message }, 'cannot load master monitor snapshot')
    return defaultMonitorPayload(generatedAt, botId)
  }

  const statusRow = isMaster ? statusResult.data : null
  const statsRow = isMaster ? statsResult.data : null

  const activity: MonitorActivityItem[] = []

  for (const event of eventsResult.data ?? []) {
    activity.push({
      id: `event:${event.id}`,
      kind: 'STATUS',
      event: event.event_type,
      label: STATUS_EVENT_LABELS[event.event_type] ?? event.event_type,
      detail: event.message ?? '—',
      state: (event.bot_state as BotState | null) ?? null,
      at: event.created_at,
    })
  }

  const signals: MasterMonitorSignal[] = []

  for (const signal of signalsResult.data ?? []) {
    const label = SIGNAL_LABELS[signal.event_type] ?? signal.event_type
    let detail: string
    switch (signal.event_type) {
      case 'ENTRY':
        detail = `${signal.side} ${price(Number(signal.price))} · ticket #${signal.master_ticket}`
        break
      case 'TRAIL_SL':
        detail =
          signal.sl === null
            ? `Ticket #${signal.master_ticket}`
            : `Stop moved to ${price(Number(signal.sl))} · #${signal.master_ticket}`
        break
      case 'BREAKEVEN':
        detail =
          signal.sl === null
            ? `Ticket #${signal.master_ticket}`
            : `Stop locked at ${price(Number(signal.sl))} · #${signal.master_ticket}`
        break
      case 'CLOSE':
        detail = `Closed at ${price(Number(signal.price))} · #${signal.master_ticket}`
        break
      default:
        detail = `${signal.symbol} · #${signal.master_ticket}`
    }
    activity.push({
      id: `signal:${signal.id}`,
      kind: 'SIGNAL',
      event: signal.event_type,
      label,
      detail,
      state: null,
      at: signal.received_at,
    })

    if (CHART_SIGNAL_EVENTS.has(signal.event_type)) {
      signals.push({
        id: signal.id,
        event: signal.event_type,
        side: signal.side as TradeSide,
        price: Number(signal.price),
        sl: signal.sl === null ? null : Number(signal.sl),
        ticket: Number(signal.master_ticket),
        at: signal.received_at,
      })
    }
  }

  activity.sort((a, b) => b.at.localeCompare(a.at))

  const tradeStats = trades.length > 0 ? summariseTrades(trades) : null
  const stats = tradeStats
    ? {
        winRate: tradeStats.winRate,
        profitFactor: tradeStats.profitFactor,
        totalTrades: tradeStats.totalTrades,
        winningTrades: tradeStats.winningTrades,
        netProfit: tradeStats.netProfit,
      }
    : statsRow
      ? {
          winRate: Number(statsRow.win_rate),
          profitFactor: Number(statsRow.profit_factor),
          totalTrades: statsRow.total_trades,
          winningTrades: statsRow.winning_trades,
          netProfit: Number(statsRow.net_profit),
        }
      : null

  return {
    botId,
    available: true,
    status: statusRow
      ? {
          accountNumber: statusRow.account_number,
          balance: statusRow.balance === null ? null : Number(statusRow.balance),
          equity: statusRow.equity === null ? null : Number(statusRow.equity),
          floatingPnl: statusRow.floating_pnl === null ? null : Number(statusRow.floating_pnl),
          state: statusRow.bot_state,
          reason: statusRow.state_reason ?? 'No reason reported',
          dailyTradesUsed: statusRow.daily_trades_used,
          maxTradesPerDay: statusRow.max_trades_per_day,
          dailyPnl: Number(statusRow.daily_pnl),
          openPositions: statusRow.open_positions,
          heartbeatAt: statusRow.heartbeat_at,
          ...levels,
        }
      : isMaster
        ? { ...DEFAULT_MASTER_STATUS, ...levels }
        : await readFlaggedStatus(admin, botId),
    stats,
    trades,
    activity: activity.slice(0, 40),
    signals: signals.slice(0, 60),
    generatedAt,
  }
}
