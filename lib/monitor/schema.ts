import { z } from 'zod'
import type { BotState } from '@/lib/monitor/types'

/**
 * Wire contract for the master bot heartbeat.
 *
 * The AWS GoldM1Scalper_CloudMaster EA sends the full pulse on every M1 close
 * and reuses the same body (with `event` + `message`) for explicit status
 * events such as ORDER_ARMED and TRADE_CLOSED. Everything here is validated
 * before a row is written.
 */

export const botStateSchema = z.enum(['SCANNING', 'DAILY_LOCKED', 'OUTSIDE_SESSION', 'IN_TRADE'])

const statsSchema = z
  .object({
    total_trades: z.number().int().nonnegative().max(100_000).optional(),
    winning_trades: z.number().int().nonnegative().max(100_000).optional(),
    win_rate: z.number().min(0).max(100).optional(),
    profit_factor: z.number().min(0).max(1000).optional(),
    net_profit: z.number().finite().optional(),
    max_drawdown: z.number().min(0).optional(),
  })
  .optional()

export const botHeartbeatSchema = z.object({
  /** Which bot is reporting; omitted means the flagship master. */
  bot_id: z.string().max(40).optional(),
  account_number: z
    .string()
    .min(1)
    .max(32)
    .transform((value) => value.trim()),
  balance: z.number().finite(),
  equity: z.number().finite(),
  floating_pnl: z.number().finite(),
  bot_state: botStateSchema,
  state_reason: z
    .string()
    .max(200)
    .default('')
    .transform((value) => value.trim()),
  daily_trades_used: z.number().int().min(0).max(1000),
  max_trades_per_day: z.number().int().min(1).max(20).optional(),
  daily_pnl: z.number().finite(),
  open_positions: z.number().int().min(0).max(100),
  timestamp: z.number().int().positive(),
  event: z
    .enum(['HEARTBEAT', 'ORDER_ARMED', 'BREAKEVEN', 'TRAIL_SL', 'TRADE_CLOSED', 'INFO'])
    .optional(),
  message: z
    .string()
    .max(300)
    .optional()
    .transform((value) => value?.trim()),
  stats: statsSchema,
  // Live price levels (optional so older EA builds keep working).
  bid: z.number().finite().nullable().optional(),
  ask: z.number().finite().nullable().optional(),
  ema50: z.number().finite().nullable().optional(),
  ema_bias: z.enum(['BULLISH', 'BEARISH']).nullable().optional(),
  armed_buy_stop: z.number().finite().nullable().optional(),
  armed_sell_stop: z.number().finite().nullable().optional(),
  active_entry: z.number().finite().nullable().optional(),
  active_sl: z.number().finite().nullable().optional(),
  active_side: z.enum(['BUY', 'SELL']).nullable().optional(),
})

export type BotHeartbeatInput = z.infer<typeof botHeartbeatSchema>

/**
 * A heartbeat is persisted on every pulse; an *event row* is only written when
 * something meaningful happened (state/reason changed, or the EA sent an
 * explicit event). One row per minute forever would drown the activity feed.
 */
export function shouldRecordEvent(
  previous: { state: BotState; reason: string } | null,
  next: { state: BotState; reason: string },
  eventType: string,
): boolean {
  if (eventType !== 'HEARTBEAT') return true
  if (!previous) return true
  return previous.state !== next.state || previous.reason !== next.reason
}

/** Accepts unix seconds or milliseconds and returns milliseconds. */
export function toEpochMs(timestamp: number): number {
  return timestamp > 1e12 ? timestamp : timestamp * 1000
}

/**
 * Broker clocks drift. If the pulse claims a time more than five minutes away
 * from ours we store the receipt time instead, so the UI never reports a
 * heartbeat from the future (or from hours ago) and silently marks the bot as
 * offline when it is running.
 */
export function resolveHeartbeatTime(timestamp: number, receivedAt: Date): Date {
  const claimed = new Date(toEpochMs(timestamp))
  if (Number.isNaN(claimed.getTime())) return receivedAt
  if (Math.abs(receivedAt.getTime() - claimed.getTime()) > 5 * 60_000) return receivedAt
  return claimed
}
