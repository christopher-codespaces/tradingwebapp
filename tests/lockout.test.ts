import { describe, expect, it } from 'vitest'
import {
  evaluateEntryGuard,
  evaluateLockout,
  maxLossReached,
  profitTargetReached,
  tradingDayKey,
  type GuardState,
} from '@/lib/signals/guards'

const base: GuardState = {
  tradesUsed: 0,
  maxTradesPerDay: 2,
  realizedPnl: 0,
  dailyProfitTarget: 30,
  dailyMaxLoss: 25,
  lockedOut: false,
}

describe('daily guard rails', () => {
  it('allows a fresh account with trades remaining', () => {
    const result = evaluateEntryGuard(base)
    expect(result.allowed).toBe(true)
    if (result.allowed) expect(result.tradesRemaining).toBe(2)
  })

  it('blocks once the daily trade limit is reached', () => {
    const result = evaluateEntryGuard({ ...base, tradesUsed: 2 })
    expect(result).toEqual(expect.objectContaining({ allowed: false, reason: 'max_trades_reached' }))
  })

  it('blocks new entries when the max loss is hit', () => {
    const result = evaluateEntryGuard({ ...base, realizedPnl: -25 })
    expect(result).toEqual(expect.objectContaining({ allowed: false, reason: 'max_loss_hit' }))
    expect(maxLossReached({ ...base, realizedPnl: -25.01 })).toBe(true)
    expect(maxLossReached({ ...base, realizedPnl: -24.99 })).toBe(false)
  })

  it('blocks new entries when the profit target is hit', () => {
    const result = evaluateEntryGuard({ ...base, realizedPnl: 30 })
    expect(result).toEqual(expect.objectContaining({ allowed: false, reason: 'profit_target_hit' }))
    expect(profitTargetReached({ ...base, realizedPnl: 29.99 })).toBe(false)
  })

  it('honours an explicit lockout flag', () => {
    const result = evaluateEntryGuard({ ...base, lockedOut: true })
    expect(result).toEqual(expect.objectContaining({ allowed: false, reason: 'locked_out' }))
  })

  it('treats a zero target or zero max loss as disabled', () => {
    expect(profitTargetReached({ ...base, dailyProfitTarget: 0, realizedPnl: 1000 })).toBe(false)
    expect(maxLossReached({ ...base, dailyMaxLoss: 0, realizedPnl: -1000 })).toBe(false)
  })

  it('locks out after the last allowed trade', () => {
    expect(evaluateLockout({ ...base, tradesUsed: 1 })).toEqual({
      lockedOut: false,
      reason: null,
    })
    expect(evaluateLockout({ ...base, tradesUsed: 2 })).toEqual({
      lockedOut: true,
      reason: 'max_trades_per_day',
    })
    expect(evaluateLockout({ ...base, realizedPnl: -30 })).toEqual({
      lockedOut: true,
      reason: 'daily_max_loss',
    })
    expect(evaluateLockout({ ...base, realizedPnl: 45 })).toEqual({
      lockedOut: true,
      reason: 'daily_profit_target',
    })
  })

  it('uses a UTC trading-day key', () => {
    expect(tradingDayKey(new Date('2026-12-04T23:59:59Z'))).toBe('2026-12-04')
    expect(tradingDayKey(new Date('2026-12-05T00:00:01Z'))).toBe('2026-12-05')
  })
})
