import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'

/**
 * Pricing is data, not code: the landing page, billing page and checkout
 * handlers all read from this single structure.
 *
 * Amounts are in major units (299 = R299 / $19). Provider price/plan ids come
 * from env so environments can point at test or live products without a deploy.
 */

export type BillingInterval = 'monthly' | 'annual'
export type Currency = 'ZAR' | 'USD'

export interface PlanPricing {
  ZAR: number
  USD: number
}

export interface Plan {
  id: SubscriptionPlan
  name: string
  tagline: string
  features: string[]
  maxLiveAccounts: number
  prices: Record<BillingInterval, PlanPricing>
  stripePriceEnv: Record<BillingInterval, string>
  paystackPlanEnv: Record<Currency, Record<BillingInterval, string>>
}

export const PLANS: readonly Plan[] = [
  {
    id: 'starter',
    name: 'Starter',
    tagline: 'For your main trading account.',
    features: [
      '1 live MT5 account',
      'Full GoldM1Scalper mirroring 24/7',
      'Per-trade risk from 0.25% to 1.0%',
      'Daily loss + profit-target lockouts',
      'Live dashboard and trade history',
    ],
    maxLiveAccounts: 1,
    prices: {
      monthly: { ZAR: 299, USD: 19 },
      annual: { ZAR: 2990, USD: 190 },
    },
    stripePriceEnv: {
      monthly: 'STRIPE_PRICE_STARTER_MONTHLY',
      annual: 'STRIPE_PRICE_STARTER_ANNUAL',
    },
    paystackPlanEnv: {
      ZAR: {
        monthly: 'PAYSTACK_PLAN_STARTER_ZAR_MONTHLY',
        annual: 'PAYSTACK_PLAN_STARTER_ZAR_ANNUAL',
      },
      USD: {
        monthly: 'PAYSTACK_PLAN_STARTER_USD_MONTHLY',
        annual: 'PAYSTACK_PLAN_STARTER_USD_ANNUAL',
      },
    },
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'For traders running multiple accounts.',
    features: [
      'Unlimited live MT5 accounts',
      'Everything in Starter',
      'Independent risk settings per account',
      'Priority fan-out queue',
      'Email support with 24h response',
    ],
    maxLiveAccounts: 999,
    prices: {
      monthly: { ZAR: 699, USD: 49 },
      annual: { ZAR: 6990, USD: 490 },
    },
    stripePriceEnv: {
      monthly: 'STRIPE_PRICE_PRO_MONTHLY',
      annual: 'STRIPE_PRICE_PRO_ANNUAL',
    },
    paystackPlanEnv: {
      ZAR: {
        monthly: 'PAYSTACK_PLAN_PRO_ZAR_MONTHLY',
        annual: 'PAYSTACK_PLAN_PRO_ZAR_ANNUAL',
      },
      USD: {
        monthly: 'PAYSTACK_PLAN_PRO_USD_MONTHLY',
        annual: 'PAYSTACK_PLAN_PRO_USD_ANNUAL',
      },
    },
  },
] as const

export function getPlan(id: SubscriptionPlan): Plan {
  const plan = PLANS.find((candidate) => candidate.id === id)
  if (!plan) throw new Error(`Unknown plan: ${id}`)
  return plan
}

export function planPrice(plan: Plan, currency: Currency, interval: BillingInterval): number {
  return plan.prices[interval][currency]
}

/** Annual plans are billed once and display the monthly equivalent. */
export function monthlyEquivalent(plan: Plan, currency: Currency, interval: BillingInterval): number {
  const total = planPrice(plan, currency, interval)
  return interval === 'annual' ? Math.round(total / 12) : total
}

export function maxLiveAccountsFor(status: SubscriptionStatus, plan: SubscriptionPlan): number {
  if (status !== 'active' && status !== 'trialing') return 0
  return getPlan(plan).maxLiveAccounts
}
