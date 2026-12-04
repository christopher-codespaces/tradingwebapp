import { describe, expect, it } from 'vitest'
import { canExecuteLiveTrades } from '@/lib/billing/entitlements'

describe('bot start entitlement', () => {
  it('allows a user with an active pro subscription to start the bot', () => {
    expect(canExecuteLiveTrades({ status: 'active', plan: 'pro' })).toBe(true)
  })

  it('blocks past_due, cancelled and none subscriptions from starting the bot', () => {
    expect(canExecuteLiveTrades({ status: 'past_due', plan: 'pro' })).toBe(false)
    expect(canExecuteLiveTrades({ status: 'cancelled', plan: 'pro' })).toBe(false)
    expect(canExecuteLiveTrades({ status: 'none', plan: 'pro' })).toBe(false)
    expect(canExecuteLiveTrades(null)).toBe(false)
  })
})
