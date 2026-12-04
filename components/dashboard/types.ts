import type { ConnectionStatus, TradeSide, TradeStatus } from '@/types/database'

export interface TradeView {
  id: string
  masterTicket: number
  slaveTicket: string | null
  symbol: string
  side: TradeSide
  lots: number
  entryPrice: number | null
  currentSl: number | null
  exitPrice: number | null
  netProfit: number | null
  openedAt: string
  closedAt: string | null
  status: TradeStatus
}

export interface AccountView {
  id: string
  login: string
  brokerServer: string
  currency: string
  connectionStatus: ConnectionStatus
  isBotEnabled: boolean
  balance: number | null
  equity: number | null
  floatingPnl: number | null
  lastVerifiedAt: string | null
  symbolOverride: string | null
  riskPct: number
  maxTradesPerDay: number
  dailyProfitTarget: number
  dailyMaxLoss: number
  tradesUsed: number
  realizedPnl: number
  lockedOut: boolean
  lockReason: string | null
  openPositions: number
  trades: TradeView[]
}

export interface DashboardView {
  accounts: AccountView[]
  liveTrading: boolean
  entitlementReason: string | null
  killSwitch: boolean
  plan: string
  status: string
}
