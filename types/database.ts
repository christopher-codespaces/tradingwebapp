/**
 * Hand-authored Supabase schema types.
 *
 * Kept in sync with `supabase/migrations/001_init.sql`. Using a real Database
 * generic (rather than `any`) means every `.from()` / `.select()` in the app is
 * checked at compile time.
 *
 * NOTE: these are `type` aliases, not `interface`s, because supabase-js requires
 * row shapes to be assignable to `Record<string, unknown>`.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type UserRole = 'user' | 'admin'
export type SubscriptionPlan = 'starter' | 'pro'
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled' | 'none'
export type SubscriptionProvider = 'stripe' | 'paystack' | 'none'
export type ConnectionStatus = 'connected' | 'disconnected' | 'paused' | 'error'
export type SignalEvent = 'ENTRY' | 'TRAIL_SL' | 'BREAKEVEN' | 'CLOSE' | 'SESSION_OPEN' | 'SKIP' | 'DAY_RECAP'
export type TradeSide = 'BUY' | 'SELL'
export type DeliveryStatus = 'queued' | 'sent' | 'executed' | 'skipped' | 'failed'
export type TradeStatus = 'open' | 'closed'
export type JournalEntryType = 'SESSION_OPEN' | 'ENTRY' | 'MANAGEMENT' | 'EXIT' | 'SKIP' | 'DAY_RECAP'
export type JournalSession = 'ASIAN' | 'LONDON' | 'NEW_YORK' | 'OFF'
export type JournalOutcome = 'WIN' | 'LOSS' | 'BREAKEVEN'
export type JournalStatus = 'draft' | 'published' | 'unpublished'
export type JournalCategory = 'SCAN' | 'SKIP' | 'ARMED' | 'ENTRY' | 'TRAIL' | 'WIN' | 'LOSS' | 'LOCK'
export type BotState =
  | 'SCANNING'
  | 'DAILY_LOCKED'
  | 'OUTSIDE_SESSION'
  | 'IN_TRADE'
  /** Synthetic UI state used before the first AWS pulse arrives (never stored). */
  | 'WAITING_FOR_MARKET'
export type MasterBotEventType =
  | 'HEARTBEAT'
  | 'ORDER_ARMED'
  | 'BREAKEVEN'
  | 'TRAIL_SL'
  | 'TRADE_CLOSED'
  | 'INFO'

export type ProfileRow = {
  id: string
  email: string
  full_name: string | null
  role: UserRole
  country: string | null
  created_at: string
  updated_at: string
}

export type SubscriptionRow = {
  id: string
  user_id: string
  provider: SubscriptionProvider
  provider_customer_id: string | null
  provider_subscription_id: string | null
  plan: SubscriptionPlan
  status: SubscriptionStatus
  currency: string
  current_period_end: string | null
  created_at: string
  updated_at: string
}

export type Mt5AccountRow = {
  id: string
  user_id: string
  broker_server: string
  login: string
  account_currency: string
  metaapi_account_id: string
  encrypted_password: string
  enc_iv: string
  enc_tag: string
  connection_status: ConnectionStatus
  last_verified_at: string | null
  is_bot_enabled: boolean
  symbol_override: string | null
  balance: number | null
  equity: number | null
  floating_pnl: number | null
  created_at: string
  updated_at: string
}

export type Mt5AccountSafeRow = Omit<
  Mt5AccountRow,
  'encrypted_password' | 'enc_iv' | 'enc_tag'
>

export type RiskSettingsRow = {
  id: string
  account_id: string
  risk_per_trade_pct: number
  max_trades_per_day: number
  daily_profit_target: number
  daily_max_loss: number
  currency: string
  created_at: string
  updated_at: string
}

export type MasterSignalRow = {
  id: string
  signal_id: string
  master_ticket: number
  event_type: SignalEvent
  symbol: string
  side: TradeSide
  price: number
  sl: number | null
  tp: number | null
  lots_master: number | null
  payload: Json
  received_at: string
  signature_valid: boolean
}

export type SignalDeliveryRow = {
  id: string
  signal_id: string
  account_id: string
  status: DeliveryStatus
  skip_reason: string | null
  error: string | null
  latency_ms: number | null
  created_at: string
  updated_at: string
}

export type TradeRow = {
  id: string
  account_id: string
  signal_id: string | null
  master_ticket: number
  slave_ticket: string | null
  symbol: string
  side: TradeSide
  lots: number
  entry_price: number | null
  current_sl: number | null
  exit_price: number | null
  net_profit: number | null
  opened_at: string
  closed_at: string | null
  status: TradeStatus
  created_at: string
  updated_at: string
}

export type JournalEntryRow = {
  id: string
  entry_type: JournalEntryType
  signal_id: string | null
  master_ticket: number | null
  trade_date: string
  session: JournalSession | null
  headline: string
  body: string
  facts: Json
  outcome: JournalOutcome | null
  pips: number | null
  model: string | null
  prompt_version: string | null
  status: JournalStatus
  published_at: string | null
  created_at: string
}

export type BotJournalEventRow = {
  id: string
  bot_id: string
  occurred_at: string
  category: JournalCategory
  headline: string
  detail: string | null
  price: number | null
  ema50: number | null
  atr: number | null
  volume_ratio: number | null
  spread: number | null
  pnl: number | null
  created_at: string
}

export type DailyStatsRow = {
  id: string
  account_id: string
  trade_date: string
  trades_used: number
  realized_pnl: number
  locked_out: boolean
  lock_reason: string | null
  created_at: string
  updated_at: string
}

export type MasterBotStatusRow = {
  id: number
  account_number: string | null
  balance: number | null
  equity: number | null
  floating_pnl: number | null
  bot_state: BotState
  state_reason: string | null
  daily_trades_used: number
  max_trades_per_day: number
  daily_pnl: number
  open_positions: number
  heartbeat_at: string | null
  created_at: string
  updated_at: string
}

export type MasterBotEventRow = {
  id: string
  event_type: MasterBotEventType
  bot_state: BotState | null
  message: string | null
  account_number: string | null
  payload: Json
  created_at: string
}

export type MasterStatsRow = {
  id: number
  win_rate: number
  profit_factor: number
  max_drawdown: number
  total_trades: number
  net_profit: number
  winning_trades: number
  updated_at: string
}

export type MasterTradeRow = {
  master_ticket: number
  side: TradeSide
  entry_price: number
  exit_price: number
  net_profit: number
  opened_at: string
  closed_at: string
  created_at: string
}

export type PublicRecentMasterTradeRow = {
  closed_at: string | null
  symbol: string
  side: TradeSide
  entry_price: number | null
  exit_price: number | null
  net_profit: number | null
}

export type SystemFlagRow = {
  key: string
  value: Json
  updated_at: string
}

export type WebhookLogRow = {
  id: string
  direction: string
  route: string
  status_code: number
  payload_hash: string | null
  error: string | null
  created_at: string
}

export type AuditLogRow = {
  id: string
  actor: string
  action: string
  entity: string | null
  metadata: Json
  created_at: string
}

export type ProcessedBillingEventRow = {
  id: string
  provider: string
  created_at: string
}

type TableDefinition<Row extends Record<string, unknown>, RequiredKeys extends keyof Row> = {
  Row: Row
  Insert: Partial<Row> & Pick<Row, RequiredKeys>
  Update: Partial<Row>
  Relationships: []
}

export type Database = {
  public: {
    Tables: {
      profiles: TableDefinition<ProfileRow, 'id' | 'email'>
      subscriptions: TableDefinition<SubscriptionRow, 'user_id'>
      mt5_accounts: TableDefinition<Mt5AccountRow, 'user_id'>
      risk_settings: TableDefinition<RiskSettingsRow, 'account_id'>
      master_signals: TableDefinition<MasterSignalRow, 'signal_id'>
      signal_deliveries: TableDefinition<SignalDeliveryRow, 'signal_id' | 'account_id'>
      trades: TableDefinition<TradeRow, 'account_id' | 'master_ticket'>
      daily_stats: TableDefinition<DailyStatsRow, 'account_id' | 'trade_date'>
      master_trades: TableDefinition<MasterTradeRow, 'master_ticket'>
      master_stats: TableDefinition<MasterStatsRow, never>
      master_bot_status: TableDefinition<MasterBotStatusRow, never>
      master_bot_events: TableDefinition<MasterBotEventRow, 'event_type'>
      system_flags: TableDefinition<SystemFlagRow, 'key'>
      webhook_logs: TableDefinition<WebhookLogRow, 'direction' | 'route' | 'status_code'>
      audit_log: TableDefinition<AuditLogRow, 'actor' | 'action'>
      processed_billing_events: TableDefinition<ProcessedBillingEventRow, 'id' | 'provider'>
      journal_entries: TableDefinition<JournalEntryRow, 'entry_type' | 'trade_date' | 'headline' | 'body'>
      bot_journal_events: TableDefinition<
        BotJournalEventRow,
        'bot_id' | 'occurred_at' | 'category' | 'headline'
      >
    }
    Views: {
      mt5_accounts_safe: {
        Row: Mt5AccountSafeRow
        Relationships: []
      }
      public_recent_master_trades: {
        Row: PublicRecentMasterTradeRow
        Relationships: []
      }
      public_journal_teaser: {
        Row: { headline: string; excerpt: string; created_at: string }
        Relationships: []
      }
    }
    Functions: {
      is_admin: {
        Args: Record<string, never>
        Returns: boolean
      }
      is_paying_member: {
        Args: { uid: string }
        Returns: boolean
      }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}
