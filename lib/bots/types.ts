import type { TradeSide } from '@/types/database'

/** Every bot the web app can display. Keep in sync with `lib/bots/catalog.ts`. */
export const BOT_IDS = ['goldm1_master', 'apex_ema50_v29'] as const

export type BotId = (typeof BOT_IDS)[number]

export const DEFAULT_BOT_ID: BotId = 'goldm1_master'

export type BotTradeSource = 'mt5' | 'backtest' | 'manual'

/**
 * One closed trade as reported by a bot's terminal (or seeded from a verified
 * statement / backtest report). Prices are nullable because some verified
 * statements only give the net result.
 */
export interface BotTrade {
  /** Stable dedupe key: `mt5:<position_id>`, `backtest:<n>` or `manual:<slug>`. */
  id: string
  ticket: string | null
  positionId: string | null
  symbol: string
  /** Null when the source statement only records the net result. */
  side: TradeSide | null
  lots: number
  entryPrice: number | null
  exitPrice: number | null
  sl: number | null
  netProfit: number
  currency: string
  openedAt: string | null
  closedAt: string
  /** True when only the calendar date is known (no trade time). */
  dateOnly: boolean
  source: BotTradeSource
  strategy: string | null
  entryComment: string | null
  exitComment: string | null
}

export interface BotTradeStats {
  totalTrades: number
  winningTrades: number
  losingTrades: number
  winRate: number
  profitFactor: number
  netProfit: number
  grossProfit: number
  grossLoss: number
  bestTrade: number
  worstTrade: number
  averageWin: number
  averageLoss: number
}
