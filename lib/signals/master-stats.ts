import { logger } from '@/lib/logging'
import type { TypedSupabaseClient } from '@/lib/supabase/server'

/**
 * Master performance statistics.
 *
 * We never invent numbers. Master results are reconstructed from the signals the
 * master broadcast: each ENTRY is paired with the CLOSE for the same master
 * ticket, and P&L is derived from the master's own reported prices, lots and the
 * instrument's contract size (XAUUSD = 100 oz per lot).
 */

export const XAUUSD_CONTRACT_SIZE = 100

interface PairedTrade {
  masterTicket: number
  side: 'BUY' | 'SELL'
  entryPrice: number
  exitPrice: number
  lots: number
  openedAt: string
  closedAt: string
  profit: number
}

interface MasterStatsPayload {
  win_rate: number
  profit_factor: number
  max_drawdown: number
  total_trades: number
  net_profit: number
  winning_trades: number
  updated_at: string
}

export function computeProfit(
  side: 'BUY' | 'SELL',
  entryPrice: number,
  exitPrice: number,
  lots: number,
  contractSize = XAUUSD_CONTRACT_SIZE,
): number {
  const direction = side === 'BUY' ? 1 : -1
  return Number(((exitPrice - entryPrice) * direction * lots * contractSize).toFixed(2))
}

export function computeStatsFromTrades(trades: readonly PairedTrade[]): MasterStatsPayload {
  const totalTrades = trades.length
  const winners = trades.filter((trade) => trade.profit > 0)
  const grossProfit = winners.reduce((total, trade) => total + trade.profit, 0)
  const grossLoss = Math.abs(
    trades.filter((trade) => trade.profit < 0).reduce((total, trade) => total + trade.profit, 0),
  )
  const netProfit = Number((grossProfit - grossLoss).toFixed(2))

  // Equity curve → max peak-to-trough drawdown in currency.
  let cumulative = 0
  let peak = 0
  let maxDrawdown = 0
  for (const trade of trades) {
    cumulative += trade.profit
    peak = Math.max(peak, cumulative)
    maxDrawdown = Math.max(maxDrawdown, peak - cumulative)
  }

  return {
    win_rate: totalTrades > 0 ? Number(((winners.length / totalTrades) * 100).toFixed(2)) : 0,
    profit_factor:
      grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.99 : 0,
    max_drawdown: Number(maxDrawdown.toFixed(2)),
    total_trades: totalTrades,
    net_profit: netProfit,
    winning_trades: winners.length,
    updated_at: new Date().toISOString(),
  }
}

export async function recomputeMasterStats(admin: TypedSupabaseClient): Promise<void> {
  const { data: signals, error } = await admin
    .from('master_signals')
    .select('*')
    .in('event_type', ['ENTRY', 'CLOSE'])
    .order('received_at', { ascending: true })
    .limit(2000)

  if (error) {
    logger.error({ error: error.message }, 'cannot load signals for master stats')
    return
  }

  const entries = new Map<number, { price: number; side: 'BUY' | 'SELL'; lots: number; at: string }>()
  const paired: PairedTrade[] = []

  for (const signal of signals ?? []) {
    if (signal.event_type === 'ENTRY') {
      if (!entries.has(signal.master_ticket)) {
        entries.set(signal.master_ticket, {
          price: Number(signal.price),
          side: signal.side,
          lots: Number(signal.lots_master ?? 0.01),
          at: signal.received_at,
        })
      }
      continue
    }

    const entry = entries.get(signal.master_ticket)
    if (!entry) continue
    const exitPrice = Number(signal.price)
    paired.push({
      masterTicket: signal.master_ticket,
      side: entry.side,
      entryPrice: entry.price,
      exitPrice,
      lots: entry.lots,
      openedAt: entry.at,
      closedAt: signal.received_at,
      profit: computeProfit(entry.side, entry.price, exitPrice, entry.lots),
    })
    entries.delete(signal.master_ticket)
  }

  const closed = paired.sort((a, b) => a.closedAt.localeCompare(b.closedAt))
  const stats = computeStatsFromTrades(closed)

  const { error: statsError } = await admin
    .from('master_stats')
    .upsert({ id: 1, ...stats }, { onConflict: 'id' })

  if (statsError) {
    logger.error({ error: statsError.message }, 'cannot upsert master stats')
    return
  }

  if (closed.length > 0) {
    await admin.from('master_trades').upsert(
      closed.map((trade) => ({
        master_ticket: trade.masterTicket,
        side: trade.side,
        entry_price: trade.entryPrice,
        exit_price: trade.exitPrice,
        net_profit: trade.profit,
        opened_at: trade.openedAt,
        closed_at: trade.closedAt,
      })),
      { onConflict: 'master_ticket' },
    )
  }
}
