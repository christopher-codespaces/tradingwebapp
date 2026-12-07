import { describe, it, expect } from 'vitest'
import { botHeartbeatSchema, resolveHeartbeatTime, shouldRecordEvent, toEpochMs } from '@/lib/monitor/schema'

const basePayload = {
  account_number: '486381041',
  balance: 10_240.55,
  equity: 10_251.1,
  floating_pnl: 10.55,
  bot_state: 'SCANNING' as const,
  state_reason: 'Watching XAUUSD M1 momentum (above 50-EMA — buy side armed)',
  daily_trades_used: 1,
  max_trades_per_day: 2,
  daily_pnl: -12.4,
  open_positions: 0,
  timestamp: Date.now(),
}

describe('botHeartbeatSchema', () => {
  it('accepts the master EA heartbeat payload', () => {
    const parsed = botHeartbeatSchema.safeParse(basePayload)
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.bot_state).toBe('SCANNING')
    expect(parsed.data.max_trades_per_day).toBe(2)
    expect(parsed.data.event).toBeUndefined()
  })

  it('accepts an explicit status event with stats', () => {
    const parsed = botHeartbeatSchema.safeParse({
      ...basePayload,
      bot_state: 'IN_TRADE',
      event: 'ORDER_ARMED',
      message: 'BUY STOP armed at 2651.20',
      stats: { total_trades: 42, winning_trades: 25, win_rate: 59.52, profit_factor: 1.84, net_profit: 640.2 },
    })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.event).toBe('ORDER_ARMED')
    expect(parsed.data.stats?.win_rate).toBe(59.52)
  })

  it('rejects an unknown bot state and string numbers', () => {
    expect(botHeartbeatSchema.safeParse({ ...basePayload, bot_state: 'SLEEPING' }).success).toBe(false)
    expect(botHeartbeatSchema.safeParse({ ...basePayload, balance: '10000' }).success).toBe(false)
    expect(botHeartbeatSchema.safeParse({ ...basePayload, open_positions: -1 }).success).toBe(false)
  })

  it('defaults a missing state_reason to an empty string', () => {
    const { state_reason: _reason, ...withoutReason } = basePayload
    const parsed = botHeartbeatSchema.safeParse(withoutReason)
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.state_reason).toBe('')
  })
})

describe('shouldRecordEvent', () => {
  it('records the first heartbeat and any explicit event', () => {
    expect(shouldRecordEvent(null, { state: 'SCANNING', reason: 'x' }, 'HEARTBEAT')).toBe(true)
    expect(
      shouldRecordEvent({ state: 'SCANNING', reason: 'x' }, { state: 'SCANNING', reason: 'x' }, 'ORDER_ARMED'),
    ).toBe(true)
  })

  it('skips an unchanged heartbeat but records a state or reason change', () => {
    const previous = { state: 'SCANNING' as const, reason: 'watching' }
    expect(shouldRecordEvent(previous, { state: 'SCANNING', reason: 'watching' }, 'HEARTBEAT')).toBe(false)
    expect(shouldRecordEvent(previous, { state: 'IN_TRADE', reason: 'watching' }, 'HEARTBEAT')).toBe(true)
    expect(shouldRecordEvent(previous, { state: 'SCANNING', reason: 'London open' }, 'HEARTBEAT')).toBe(true)
  })
})

describe('timestamps', () => {
  it('normalises seconds and milliseconds', () => {
    expect(toEpochMs(1_700_000_000)).toBe(1_700_000_000_000)
    expect(toEpochMs(1_700_000_000_000)).toBe(1_700_000_000_000)
  })

  it('uses the receipt time when the EA clock is far off', () => {
    const receivedAt = new Date('2026-12-06T12:00:00.000Z')
    const fresh = new Date('2026-12-06T11:59:30.000Z')
    expect(resolveHeartbeatTime(fresh.getTime(), receivedAt).toISOString()).toBe(fresh.toISOString())

    const skewed = new Date('2026-12-06T03:00:00.000Z')
    expect(resolveHeartbeatTime(skewed.getTime(), receivedAt).toISOString()).toBe(
      receivedAt.toISOString(),
    )
  })
})
