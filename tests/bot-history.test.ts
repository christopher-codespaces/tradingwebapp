import { describe, expect, it } from 'vitest'
import { FakeDb } from './helpers/fake-supabase'
import { loadMasterMonitor } from '@/lib/monitor/load'
import { mergeBotTrades, readBotTrades } from '@/lib/bots/trades'
import { summariseTrades } from '@/lib/bots/stats'
import type { TypedSupabaseClient } from '@/lib/supabase/server'

function admin(db: FakeDb): TypedSupabaseClient {
  return db as unknown as TypedSupabaseClient
}

const VERIFIED_MASTER_RESULTS = [-740.4, -735.6, 1440.96, -740.4, 354.96]

function masterTrades() {
  return VERIFIED_MASTER_RESULTS.map((profit, index) => ({
    id: `manual:goldm1:${index + 1}`,
    symbol: 'XAUUSD',
    side: null,
    lots: 0,
    net_profit: profit,
    closed_at: `2026-12-0${index < 2 ? 2 : index < 4 ? 3 : 4}T00:00:00Z`,
    date_only: true,
    source: 'manual' as const,
    strategy: 'Verified statement',
  }))
}

describe('summariseTrades', () => {
  it('matches the verified master record', () => {
    const stats = summariseTrades(
      VERIFIED_MASTER_RESULTS.map((profit, index) => ({
        id: String(index),
        ticket: null,
        positionId: null,
        symbol: 'XAUUSD',
        side: null,
        lots: 0,
        entryPrice: null,
        exitPrice: null,
        sl: null,
        netProfit: profit,
        currency: 'USD' as const,
        openedAt: null,
        closedAt: '2026-12-02T00:00:00Z',
        dateOnly: true,
        source: 'manual' as const,
        strategy: null,
        entryComment: null,
        exitComment: null,
      })),
    )

    expect(stats.totalTrades).toBe(5)
    expect(stats.winningTrades).toBe(2)
    expect(stats.losingTrades).toBe(3)
    expect(stats.winRate).toBe(40)
    expect(stats.netProfit).toBe(-420.48)
    expect(stats.profitFactor).toBe(0.81)
  })
})

describe('mergeBotTrades', () => {
  it('is idempotent per trade id', async () => {
    const db = new FakeDb()
    const first = await mergeBotTrades(admin(db), 'apex_ema50_v29', [
      {
        id: 'backtest:v29:1',
        side: 'SELL',
        net_profit: -50.05,
        closed_at: '2026-11-02T16:31:40Z',
        opened_at: '2026-11-02T02:16:40Z',
        source: 'backtest',
      },
    ])

    expect(first).toEqual({ received: 1, inserted: 1, updated: 0, total: 1 })

    const second = await mergeBotTrades(admin(db), 'apex_ema50_v29', [
      {
        id: 'backtest:v29:1',
        side: 'SELL',
        net_profit: -50.05,
        closed_at: '2026-11-02T16:31:40Z',
        source: 'backtest',
      },
    ])

    expect(second).toEqual({ received: 1, inserted: 0, updated: 1, total: 1 })
    expect(await readBotTrades(admin(db), 'apex_ema50_v29')).toHaveLength(1)
  })
})

describe('loadMasterMonitor per bot', () => {
  it('keeps the two bots independent', async () => {
    const db = new FakeDb()
    await mergeBotTrades(admin(db), 'goldm1_master', masterTrades())
    await db.from('system_flags').insert({
      key: 'bot_status:apex_ema50_v29',
      value: {
        bot_id: 'apex_ema50_v29',
        account_number: '51200042',
        balance: 9478.54,
        equity: 9478.54,
        floating_pnl: 0,
        bot_state: 'SCANNING',
        state_reason: 'Waiting for a 15M 50-EMA touch',
        daily_trades_used: 1,
        max_trades_per_day: 3,
        daily_pnl: -50.05,
        open_positions: 0,
        heartbeat_at: '2026-12-06T20:00:00.000Z',
      },
    })

    const master = await loadMasterMonitor(admin(db), 'goldm1_master')
    const apex = await loadMasterMonitor(admin(db), 'apex_ema50_v29')

    expect(master.botId).toBe('goldm1_master')
    expect(master.trades).toHaveLength(5)
    expect(master.stats?.netProfit).toBe(-420.48)

    expect(apex.botId).toBe('apex_ema50_v29')
    expect(apex.trades).toHaveLength(0)
    expect(apex.status?.state).toBe('SCANNING')
    expect(apex.status?.accountNumber).toBe('51200042')
    expect(apex.status?.maxTradesPerDay).toBe(3)
    expect(apex.signals).toHaveLength(0)
  })

  it('defaults a bot without a pulse to WAITING_FOR_MARKET', async () => {
    const db = new FakeDb()
    const apex = await loadMasterMonitor(admin(db), 'apex_ema50_v29')

    expect(apex.status?.state).toBe('WAITING_FOR_MARKET')
    expect(apex.status?.heartbeatAt).toBeNull()
    expect(apex.trades).toHaveLength(0)
  })
})
