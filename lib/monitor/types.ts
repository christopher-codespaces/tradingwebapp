import type { BotState, TradeSide } from '@/types/database'
import { DEFAULT_BOT_ID, type BotId, type BotTrade } from '@/lib/bots/types'

export type { BotState, BotId, BotTrade }

export const BOT_STATES = [
  'SCANNING',
  'IN_TRADE',
  'DAILY_LOCKED',
  'OUTSIDE_SESSION',
  'WAITING_FOR_MARKET',
] as const satisfies readonly BotState[]

export const BOT_STATE_LABELS: Record<BotState, string> = {
  SCANNING: 'Scanning',
  IN_TRADE: 'In trade',
  DAILY_LOCKED: 'Daily locked',
  OUTSIDE_SESSION: 'Outside session',
  WAITING_FOR_MARKET: 'Waiting for market',
}

export const BOT_STATE_DESCRIPTIONS: Record<BotState, string> = {
  SCANNING: 'Armed and watching for a valid M1 momentum setup.',
  IN_TRADE: 'Managing an open master position.',
  DAILY_LOCKED: 'Done for the day — trade limit or P&L guard reached.',
  OUTSIDE_SESSION: 'Idle until the London / New York session opens.',
  WAITING_FOR_MARKET: 'No heartbeat yet — the EA reports on its next timer tick.',
}

export const STATUS_EVENT_LABELS: Record<string, string> = {
  HEARTBEAT: 'Heartbeat',
  ORDER_ARMED: 'Order armed',
  BREAKEVEN: 'Breakeven locked',
  TRAIL_SL: 'Trailing SL updated',
  TRADE_CLOSED: 'Trade closed',
  INFO: 'Info',
}

export type ActivityKind = 'STATUS' | 'SIGNAL'

export interface MonitorActivityItem {
  id: string
  kind: ActivityKind
  event: string
  label: string
  detail: string
  state: BotState | null
  at: string
}

/** Live price levels the EA reports with every heartbeat. */
export interface MasterLevels {
  bid: number | null
  ask: number | null
  ema50: number | null
  emaBias: 'BULLISH' | 'BEARISH' | null
  armedBuyStop: number | null
  armedSellStop: number | null
  activeEntry: number | null
  activeSl: number | null
  activeSide: TradeSide | null
  updatedAt: string | null
}

export const EMPTY_LEVELS: MasterLevels = {
  bid: null,
  ask: null,
  ema50: null,
  emaBias: null,
  armedBuyStop: null,
  armedSellStop: null,
  activeEntry: null,
  activeSl: null,
  activeSide: null,
  updatedAt: null,
}

export interface MasterMonitorStatus extends MasterLevels {
  accountNumber: string | null
  balance: number | null
  equity: number | null
  floatingPnl: number | null
  state: BotState
  reason: string
  dailyTradesUsed: number
  maxTradesPerDay: number
  dailyPnl: number
  openPositions: number
  heartbeatAt: string | null
}

/** Recent master signal, used for entry/exit markers on the chart. */
export interface MasterMonitorSignal {
  id: string
  event: 'ENTRY' | 'TRAIL_SL' | 'BREAKEVEN' | 'CLOSE' | string
  side: TradeSide
  price: number
  sl: number | null
  ticket: number
  at: string
}

export interface MasterMonitorPayload {
  /** Which bot this snapshot belongs to. */
  botId: BotId
  /** False when migration 003 has not been applied to this database yet. */
  available: boolean
  status: MasterMonitorStatus | null
  stats: {
    winRate: number
    profitFactor: number
    totalTrades: number
    winningTrades: number
    netProfit: number
  } | null
  /** Closed trade history reported by this bot's terminal / statement. */
  trades: BotTrade[]
  activity: MonitorActivityItem[]
  signals: MasterMonitorSignal[]
  generatedAt: string
}

export const DEFAULT_STATUS_REASON = 'Waiting for Sunday market open & first AWS pulse'

/** Clean placeholder shown until the first heartbeat row exists. */
export const DEFAULT_MASTER_STATUS: MasterMonitorStatus = {
  accountNumber: null,
  balance: null,
  equity: null,
  floatingPnl: null,
  state: 'WAITING_FOR_MARKET',
  reason: DEFAULT_STATUS_REASON,
  dailyTradesUsed: 0,
  maxTradesPerDay: 2,
  dailyPnl: 0,
  openPositions: 0,
  heartbeatAt: null,
  ...EMPTY_LEVELS,
}

export function defaultMonitorPayload(
  generatedAt: string,
  botId: BotId = DEFAULT_BOT_ID,
): MasterMonitorPayload {
  return {
    botId,
    available: true,
    status: { ...DEFAULT_MASTER_STATUS },
    stats: null,
    trades: [],
    activity: [],
    signals: [],
    generatedAt,
  }
}
