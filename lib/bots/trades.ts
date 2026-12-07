import { z } from 'zod'
import { logger } from '@/lib/logging'
import type { TypedSupabaseClient } from '@/lib/supabase/server'
import type { Json } from '@/types/database'
import { summariseTrades } from '@/lib/bots/stats'
import type { BotId, BotTrade } from '@/lib/bots/types'

export { summariseTrades }

/**
 * Per-bot closed-trade history.
 *
 * The database has no schema access from this app, so (like live levels) the
 * history lives in one jsonb row in `system_flags` per bot. The row is written
 * only by server-side code with the service role: the EA history sync, the
 * heartbeat/manual sync endpoint and the seed script. Re-posting the same deal
 * is idempotent because every trade carries a stable id.
 */

const MAX_TRADES = 1000

export function botTradesKey(botId: BotId): string {
  return `bot_trades:${botId}`
}

export const botTradeInputSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  ticket: z.union([z.string(), z.number()]).nullish(),
  position_id: z.union([z.string(), z.number()]).nullish(),
  positionId: z.union([z.string(), z.number()]).nullish(),
  symbol: z.string().min(1).max(32).default('XAUUSD'),
  side: z.enum(['BUY', 'SELL']).nullish(),
  lots: z.number().finite().nonnegative().max(1000).default(0),
  entry_price: z.number().finite().positive().nullish(),
  entryPrice: z.number().finite().positive().nullish(),
  exit_price: z.number().finite().positive().nullish(),
  exitPrice: z.number().finite().positive().nullish(),
  sl: z.number().finite().positive().nullish(),
  net_profit: z.number().finite(),
  netProfit: z.number().finite().optional(),
  currency: z.string().min(3).max(4).default('USD'),
  opened_at: z.string().max(40).nullish(),
  openedAt: z.string().max(40).nullish(),
  closed_at: z.string().min(4).max(40),
  closedAt: z.string().min(4).max(40).optional(),
  date_only: z.boolean().optional(),
  dateOnly: z.boolean().optional(),
  source: z.enum(['mt5', 'backtest', 'manual']).default('mt5'),
  strategy: z.string().max(120).nullish(),
  entry_comment: z.string().max(200).nullish(),
  entryComment: z.string().max(200).nullish(),
  exit_comment: z.string().max(200).nullish(),
  exitComment: z.string().max(200).nullish(),
})

export type BotTradeInput = z.input<typeof botTradeInputSchema>

export const syncHistorySchema = z.object({
  bot_id: z.string().max(40).optional(),
  account_number: z.string().max(40).optional(),
  trades: z.array(botTradeInputSchema).min(1).max(500),
})

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const result = String(value).trim()
  return result === '' ? null : result
}

function num(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

function iso(value: string | null | undefined, fallback: string): string {
  const candidate = text(value)?.replace(' ', 'T')
  if (!candidate) return fallback
  const parsed = new Date(candidate.endsWith('Z') ? candidate : `${candidate}Z`)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed.toISOString()
}

/** Normalise a wire/stored record into the app's trade shape. */
export function normaliseTrade(raw: BotTradeInput, now = new Date().toISOString()): BotTrade {
  const record = raw as Record<string, unknown>
  const ticket = text(record.ticket)
  const positionId = text(record.position_id ?? record.positionId)
  const closedAt = iso((record.closed_at ?? record.closedAt) as string, now)
  const source = (record.source as BotTrade['source'] | undefined) ?? 'mt5'

  const id =
    text(record.id) ??
    (positionId
      ? `${source}:${positionId}`
      : `${source}:${ticket ?? 'unknown'}:${closedAt}`)

  return {
    id,
    ticket,
    positionId,
    symbol: text(record.symbol) ?? 'XAUUSD',
    side: record.side === 'SELL' ? 'SELL' : record.side === 'BUY' ? 'BUY' : null,
    lots: num(record.lots as number) ?? 0,
    entryPrice: num((record.entry_price ?? record.entryPrice) as number | null),
    exitPrice: num((record.exit_price ?? record.exitPrice) as number | null),
    sl: num(record.sl as number | null),
    netProfit: Number(Number(record.net_profit ?? record.netProfit ?? 0).toFixed(2)),
    currency: (text(record.currency) ?? 'USD').toUpperCase(),
    openedAt: text((record.opened_at ?? record.openedAt) as string) ? iso((record.opened_at ?? record.openedAt) as string, closedAt) : null,
    closedAt,
    dateOnly: record.date_only === true || record.dateOnly === true,
    source,
    strategy: text(record.strategy),
    entryComment: text((record.entry_comment ?? record.entryComment) as string),
    exitComment: text((record.exit_comment ?? record.exitComment) as string),
  }
}

function sortNewest(trades: BotTrade[]): BotTrade[] {
  return [...trades].sort((a, b) => b.closedAt.localeCompare(a.closedAt))
}

interface StoredHistory {
  version: 1
  bot_id: BotId
  updated_at: string
  trades: BotTrade[]
}

async function readStored(admin: TypedSupabaseClient, botId: BotId): Promise<BotTrade[]> {
  const { data, error } = await admin
    .from('system_flags')
    .select('value')
    .eq('key', botTradesKey(botId))
    .maybeSingle()

  if (error) {
    logger.warn({ error: error.message, botId }, 'cannot read bot trade history')
    return []
  }
  if (!data?.value) return []

  const value = data.value as { trades?: unknown }
  if (!Array.isArray(value.trades)) return []

  // Stored rows are already normalised (camelCase); only re-normalise them so
  // legacy or hand-written rows keep the same guarantees.
  const trades: BotTrade[] = []
  for (const entry of value.trades) {
    if (typeof entry !== 'object' || entry === null) continue
    trades.push(normaliseTrade(entry as BotTradeInput))
  }
  return sortNewest(trades)
}

async function writeStored(admin: TypedSupabaseClient, botId: BotId, trades: BotTrade[]): Promise<void> {
  const payload: StoredHistory = {
    version: 1,
    bot_id: botId,
    updated_at: new Date().toISOString(),
    trades: sortNewest(trades).slice(0, MAX_TRADES),
  }

  const { error } = await admin.from('system_flags').upsert(
    { key: botTradesKey(botId), value: payload as unknown as Json },
    { onConflict: 'key' },
  )
  if (error) throw new Error(`cannot store ${botId} trade history: ${error.message}`)
}

export async function readBotTrades(
  admin: TypedSupabaseClient,
  botId: BotId,
  limit = MAX_TRADES,
): Promise<BotTrade[]> {
  const trades = await readStored(admin, botId)
  return trades.slice(0, limit)
}

export interface MergeResult {
  received: number
  inserted: number
  updated: number
  total: number
}

/**
 * Idempotent merge of freshly reported trades into a bot's history.
 * A trade with a known id is refreshed; a new id is appended.
 */
export async function mergeBotTrades(
  admin: TypedSupabaseClient,
  botId: BotId,
  incoming: readonly BotTradeInput[],
): Promise<MergeResult> {
  const existing = await readStored(admin, botId)
  const byId = new Map(existing.map((trade) => [trade.id, trade]))

  let inserted = 0
  let updated = 0

  for (const raw of incoming) {
    const trade = normaliseTrade(raw)
    if (byId.has(trade.id)) {
      byId.set(trade.id, { ...byId.get(trade.id)!, ...trade })
      updated += 1
    } else {
      byId.set(trade.id, trade)
      inserted += 1
    }
  }

  const merged = sortNewest([...byId.values()]).slice(0, MAX_TRADES)
  await writeStored(admin, botId, merged)

  return { received: incoming.length, inserted, updated, total: merged.length }
}

/** Full replace, used by the one-time seed script. */
export async function replaceBotTrades(
  admin: TypedSupabaseClient,
  botId: BotId,
  trades: readonly BotTradeInput[],
): Promise<number> {
  const normalised = trades.map((raw) => normaliseTrade(raw))
  const deduped = new Map(normalised.map((trade) => [trade.id, trade]))
  await writeStored(admin, botId, [...deduped.values()])
  return deduped.size
}
