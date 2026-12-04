import { describe, expect, it } from 'vitest'
import { canExecuteLiveTrades, getEntitlements } from '@/lib/billing/entitlements'
import { getPlan, maxLiveAccountsFor, planPrice } from '@/lib/billing/plans'
import type { SubscriptionStatus } from '@/types/database'

describe('entitlements', () => {
  it('allows only active and trialing subscriptions', () => {
    const allowed: SubscriptionStatus[] = ['active', 'trialing']
    const blocked: SubscriptionStatus[] = ['past_due', 'cancelled', 'none']

    for (const status of allowed) {
      expect(canExecuteLiveTrades({ status, plan: 'starter' })).toBe(true)
    }
    for (const status of blocked) {
      expect(canExecuteLiveTrades({ status, plan: 'pro' })).toBe(false)
    }
    expect(canExecuteLiveTrades(null)).toBe(false)
  })

  it('maps plan limits and reasons', () => {
    expect(getEntitlements({ status: 'active', plan: 'starter' }).maxLiveAccounts).toBe(1)
    expect(getEntitlements({ status: 'active', plan: 'pro' }).maxLiveAccounts).toBeGreaterThan(1)

    const pastDue = getEntitlements({ status: 'past_due', plan: 'pro' })
    expect(pastDue.liveTrading).toBe(false)
    expect(pastDue.maxLiveAccounts).toBe(0)
    expect(pastDue.reason).toMatch(/past due/i)

    expect(getEntitlements(null).reason).toMatch(/no active subscription/i)
  })

  it('exposes pricing per currency and interval', () => {
    const starter = getPlan('starter')
    expect(planPrice(starter, 'ZAR', 'monthly')).toBeGreaterThan(0)
    expect(planPrice(starter, 'USD', 'monthly')).toBeGreaterThan(0)
    expect(planPrice(starter, 'ZAR', 'annual')).toBeGreaterThan(
      planPrice(starter, 'ZAR', 'monthly'),
    )
    expect(maxLiveAccountsFor('active', 'starter')).toBe(1)
    expect(maxLiveAccountsFor('past_due', 'pro')).toBe(0)
  })
})
