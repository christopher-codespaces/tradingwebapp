import { beforeEach, describe, expect, it, vi } from 'vitest'
import { enqueueSignal, processSignal } from '@/lib/signals/fanout'
import type { MasterSignalInput } from '@/lib/signals/schema'
import type { TypedSupabaseClient } from '@/lib/supabase/server'
import { FakeDb } from './helpers/fake-supabase'
import type { Mt5Adapter } from '@/lib/mt5/adapter'

/**
 * Integration-style coverage of the fan-out pipeline with a mocked broker:
 *
 *   1. a duplicate signal must never open a second trade
 *   2. the global kill switch must skip every ENTRY delivery
 *   3. a past_due subscriber must not receive ENTRYs but must still be closed
 */

const NOW = Date.now()

const openCalls: Array<{ lots: number; clientId: string }> = []
const closedCalls: string[] = []

const adapter: Mt5Adapter = {
  provisionAccount: async () => ({ accountId: 'metaapi-1' }),
  verifyConnection: async () => ({ ok: true, accountNumber: '111111' }),
  getAccountInfo: async () => ({
    balance: 10_000,
    equity: 10_000,
    floatingPnl: 0,
    currency: 'USD',
    tradeAllowed: true,
  }),
  getSymbolSpec: async () => ({
    symbol: 'XAUUSD',
    tickSize: 0.01,
    tickValue: 1,
    contractSize: 100,
    minLot: 0.01,
    maxLot: 100,
    lotStep: 0.01,
    digits: 2,
    stopsLevel: 0,
  }),
  getSymbols: async () => ['EURUSD', 'XAUUSD'],
  getPrice: async () => ({ bid: 2650.1, ask: 2650.12, spreadPoints: 2 }),
  openMarket: async (_accountId, request) => {
    openCalls.push({ lots: request.lots, clientId: request.clientId })
    return { ticket: `500${openCalls.length}`, price: request.side === 'BUY' ? 2650.12 : 2650.1 }
  },
  modifyPosition: async () => undefined,
  closePosition: async (_accountId, ticket) => {
    closedCalls.push(ticket)
    return { exitPrice: 2652.5, profit: 22.5 }
  },
  getClosedPositionResult: async () => ({ exitPrice: 2652.5, profit: 22.5 }),
  getOpenPositions: async () => [],
  deprovisionAccount: async () => undefined,
}

vi.mock('@/lib/mt5/tickerall.adapter', () => ({
  getMt5Adapter: () => adapter,
  MetaApiAdapter: class {},
  __setMt5AdapterForTests: () => undefined,
}))

function signal(overrides: Partial<MasterSignalInput> = {}): MasterSignalInput {
  return {
    signal_id: `ticket-${String(overrides.master_ticket ?? 7001)}:ENTRY:1`,
    event: 'ENTRY',
    master_ticket: 7001,
    symbol: 'XAUUSD',
    side: 'BUY',
    price: 2650.12,
    sl: 2648.4,
    tp: 0,
    lots: 0.1,
    master_equity: 10_000,
    ts: NOW,
    ...overrides,
  }
}

let db: FakeDb
let admin: TypedSupabaseClient

function seed(options: { killSwitch?: boolean; subscriptionStatus?: 'active' | 'past_due' } = {}) {
  db = new FakeDb()
  admin = db as unknown as TypedSupabaseClient

  db.tables.profiles.push({
    id: 'user-1',
    email: 'trader@example.com',
    full_name: 'Trader One',
    role: 'user',
    country: 'ZA',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })

  db.tables.subscriptions.push({
    id: 'sub-1',
    user_id: 'user-1',
    provider: 'stripe',
    provider_customer_id: 'cus_1',
    provider_subscription_id: 'sub_1',
    plan: 'starter',
    status: options.subscriptionStatus ?? 'active',
    currency: 'USD',
    current_period_end: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })

  db.tables.mt5_accounts.push({
    id: 'account-1',
    user_id: 'user-1',
    broker_server: 'XMGlobal-MT5',
    login: '111111',
    account_currency: 'USD',
    metaapi_account_id: 'metaapi-1',
    encrypted_password: 'ciphertext',
    enc_iv: 'iv',
    enc_tag: 'tag',
    connection_status: 'connected',
    last_verified_at: new Date().toISOString(),
    is_bot_enabled: true,
    symbol_override: null,
    balance: 10_000,
    equity: 10_000,
    floating_pnl: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })

  db.tables.risk_settings.push({
    id: 'risk-1',
    account_id: 'account-1',
    risk_per_trade_pct: 0.75,
    max_trades_per_day: 2,
    daily_profit_target: 30,
    daily_max_loss: 25,
    currency: 'USD',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })

  db.tables.system_flags.push({
    key: 'global_kill_switch',
    value: { enabled: options.killSwitch ?? false },
    updated_at: new Date().toISOString(),
  })
}

async function ingest(input: MasterSignalInput) {
  const enqueued = await enqueueSignal(admin, input, true)
  if (enqueued.signalRowId) {
    await processSignal(admin, enqueued.signalRowId)
  }
  return enqueued
}

beforeEach(() => {
  openCalls.length = 0
  closedCalls.length = 0
  vi.clearAllMocks()
})

describe('master signal fan-out', () => {
  it('opens exactly one mirrored trade and ignores a duplicate signal', async () => {
    seed()

    const first = await ingest(signal())
    expect(first.duplicate).toBe(false)
    expect(first.queued).toBe(1)

    expect(openCalls).toHaveLength(1)
    // $75 risk / (172 ticks × $1) = 0.436 → floored to 0.43 lots.
    expect(openCalls[0]?.lots).toBeCloseTo(0.43, 5)

    const trades = db.rows('trades')
    expect(trades).toHaveLength(1)
    expect(trades[0]?.status).toBe('open')
    expect(trades[0]?.master_ticket).toBe(7001)

    const deliveries = db.rows('signal_deliveries')
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]?.status).toBe('executed')
    expect(typeof deliveries[0]?.latency_ms).toBe('number')

    // Same signal_id again → duplicate, no second order, no second delivery.
    const second = await ingest(signal())
    expect(second.duplicate).toBe(true)
    expect(openCalls).toHaveLength(1)
    expect(db.rows('trades')).toHaveLength(1)
    expect(db.rows('signal_deliveries')).toHaveLength(1)

    // Daily counters were refreshed from the trades table.
    const daily = db.rows('daily_stats')
    expect(daily).toHaveLength(1)
    expect(daily[0]?.trades_used).toBe(1)
  })

  it('skips every ENTRY when the global kill switch is on', async () => {
    seed({ killSwitch: true })

    const result = await ingest(signal())
    expect(result.queued).toBe(0)
    expect(result.skipped).toBe(1)
    expect(openCalls).toHaveLength(0)

    const deliveries = db.rows('signal_deliveries')
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]?.status).toBe('skipped')
    expect(deliveries[0]?.skip_reason).toBe('kill_switch')
    expect(db.rows('trades')).toHaveLength(0)
  })

  it('blocks ENTRY for a past_due subscriber but still honours CLOSE', async () => {
    seed({ subscriptionStatus: 'past_due' })

    const entry = await ingest(signal({ signal_id: 'entry-1' }))
    expect(entry.queued).toBe(0)
    expect(openCalls).toHaveLength(0)

    // An older position that predates the billing lapse.
    db.tables.trades.push({
      id: 'trade-legacy',
      account_id: 'account-1',
      signal_id: null,
      master_ticket: 6999,
      slave_ticket: '4001',
      symbol: 'XAUUSD',
      side: 'BUY',
      lots: 0.2,
      entry_price: 2640,
      current_sl: 2638,
      exit_price: null,
      net_profit: null,
      opened_at: new Date().toISOString(),
      closed_at: null,
      status: 'open',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })

    const close = await ingest(
      signal({ signal_id: 'close-1', event: 'CLOSE', master_ticket: 6999, price: 2652.5 }),
    )

    expect(close.duplicate).toBe(false)
    expect(close.queued).toBe(1)
    expect(closedCalls).toEqual(['4001'])

    const trade = db.rows('trades').find((row) => row.id === 'trade-legacy')
    expect(trade?.status).toBe('closed')
    expect(Number(trade?.net_profit)).toBeCloseTo(22.5, 5)
    expect(closedCalls).toHaveLength(1)
    expect(db.rows('trades').filter((row) => row.status === 'open')).toHaveLength(0)
  })

  it('never opens without a stop loss', async () => {
    seed()
    const result = await ingest(signal({ sl: 0 }))
    expect(result.queued).toBe(1)
    expect(openCalls).toHaveLength(0)

    const delivery = db.rows('signal_deliveries')[0]
    expect(delivery?.status).toBe('skipped')
    expect(delivery?.skip_reason).toBe('missing_stop_loss')
  })

  it('does not place a second trade for the same master ticket', async () => {
    seed()
    await ingest(signal({ signal_id: 'first-entry', master_ticket: 7100 }))
    await ingest(signal({ signal_id: 'second-entry', master_ticket: 7100 }))

    expect(openCalls).toHaveLength(1)
    const deliveries = db.rows('signal_deliveries')
    expect(deliveries.some((row) => row.skip_reason === 'already_open')).toBe(true)
  })
})
