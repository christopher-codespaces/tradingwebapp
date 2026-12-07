import { describe, expect, it } from 'vitest'
import { FakeDb } from './helpers/fake-supabase'
import { loadMasterMonitor } from '@/lib/monitor/load'
import type { TypedSupabaseClient } from '@/lib/supabase/server'

function admin(db: FakeDb): TypedSupabaseClient {
  return db as unknown as TypedSupabaseClient
}

describe('loadMasterMonitor', () => {
  it('returns a clean WAITING_FOR_MARKET snapshot when no heartbeat exists', async () => {
    const db = new FakeDb()
    const payload = await loadMasterMonitor(admin(db))

    expect(payload.available).toBe(true)
    expect(payload.status?.state).toBe('WAITING_FOR_MARKET')
    expect(payload.status?.reason).toBe('Waiting for Sunday market open & first AWS pulse')
    expect(payload.status?.heartbeatAt).toBeNull()
    expect(payload.status?.armedBuyStop).toBeNull()
    expect(payload.activity).toHaveLength(0)
    expect(payload.signals).toHaveLength(0)
    expect(payload.stats).toBeNull()
  })

  it('merges stored live levels into the heartbeat status', async () => {
    const db = new FakeDb()
    await db.from('master_bot_status').insert({
      id: 1,
      account_number: '486381041',
      balance: 1000,
      equity: 1005,
      floating_pnl: 5,
      bot_state: 'IN_TRADE',
      state_reason: 'Managing BUY 0.10 lots @ 3,794.70',
      daily_trades_used: 1,
      max_trades_per_day: 2,
      daily_pnl: 2.5,
      open_positions: 1,
      heartbeat_at: '2026-12-06T18:00:00.000Z',
    })
    await db.from('system_flags').insert({
      key: 'master_levels',
      value: {
        bid: 3794.77,
        ask: 3794.98,
        ema50: 3790.5,
        ema_bias: 'BULLISH',
        armed_buy_stop: 3798.2,
        armed_sell_stop: null,
        active_entry: 3794.77,
        active_sl: 3791.9,
        active_side: 'BUY',
        updated_at: '2026-12-06T18:00:00.000Z',
      },
    })

    const payload = await loadMasterMonitor(admin(db))

    expect(payload.status?.state).toBe('IN_TRADE')
    expect(payload.status?.emaBias).toBe('BULLISH')
    expect(payload.status?.ema50).toBe(3790.5)
    expect(payload.status?.armedBuyStop).toBe(3798.2)
    expect(payload.status?.armedSellStop).toBeNull()
    expect(payload.status?.activeEntry).toBe(3794.77)
    expect(payload.status?.activeSl).toBe(3791.9)
    expect(payload.status?.activeSide).toBe('BUY')
  })
})
