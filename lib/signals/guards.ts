/**
 * Daily guard rails, kept pure so they can be unit-tested without a database.
 *
 * A lockout protects the user: once the daily profit target or daily max loss is
 * reached, new ENTRYs are blocked until the next trading day (UTC by default,
 * configurable via DAILY_RESET_TZ). TRAIL_SL / BREAKEVEN / CLOSE are always
 * honoured so existing positions are never stranded.
 */

export type EntryBlockReason =
  | 'max_trades_reached'
  | 'profit_target_hit'
  | 'max_loss_hit'
  | 'locked_out'
  | 'subscription_inactive'
  | 'account_disconnected'
  | 'bot_disabled'
  | 'kill_switch'

export interface GuardState {
  tradesUsed: number
  maxTradesPerDay: number
  realizedPnl: number
  dailyProfitTarget: number
  dailyMaxLoss: number
  lockedOut: boolean
}

export type GuardResult =
  | { allowed: true; tradesRemaining: number }
  | { allowed: false; reason: EntryBlockReason; message: string }

const EPSILON = 1e-6

export function profitTargetReached(state: GuardState): boolean {
  return state.dailyProfitTarget > 0 && state.realizedPnl + EPSILON >= state.dailyProfitTarget
}

export function maxLossReached(state: GuardState): boolean {
  return state.dailyMaxLoss > 0 && state.realizedPnl - EPSILON <= -Math.abs(state.dailyMaxLoss)
}

export function evaluateEntryGuard(state: GuardState): GuardResult {
  if (state.lockedOut) {
    return { allowed: false, reason: 'locked_out', message: 'Daily lockout is active for this account.' }
  }
  if (maxLossReached(state)) {
    return {
      allowed: false,
      reason: 'max_loss_hit',
      message: 'Daily max loss reached — new entries blocked until tomorrow.',
    }
  }
  if (profitTargetReached(state)) {
    return {
      allowed: false,
      reason: 'profit_target_hit',
      message: 'Daily profit target reached — new entries blocked until tomorrow.',
    }
  }
  if (state.tradesUsed >= state.maxTradesPerDay) {
    return {
      allowed: false,
      reason: 'max_trades_reached',
      message: `Daily trade limit reached (${state.tradesUsed}/${state.maxTradesPerDay}).`,
    }
  }
  return { allowed: true, tradesRemaining: Math.max(0, state.maxTradesPerDay - state.tradesUsed) }
}

export interface LockoutDecision {
  lockedOut: boolean
  reason: string | null
}

/** Re-evaluated after every close so a circuit breaker trips the moment it is hit. */
export function evaluateLockout(state: GuardState): LockoutDecision {
  if (maxLossReached(state)) {
    return { lockedOut: true, reason: 'daily_max_loss' }
  }
  if (profitTargetReached(state)) {
    return { lockedOut: true, reason: 'daily_profit_target' }
  }
  if (state.tradesUsed >= state.maxTradesPerDay) {
    return { lockedOut: true, reason: 'max_trades_per_day' }
  }
  return { lockedOut: false, reason: null }
}

/** UTC trading-day key. Kept in one place so cron and fan-out always agree. */
export function tradingDayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}
