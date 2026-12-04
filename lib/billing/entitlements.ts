import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'
import { getPlan } from './plans'

/**
 * Single source of truth for what a subscription unlocks.
 *
 * Used by the webhook fan-out (to gate ENTRY), the dashboard (to show or hide
 * the bot toggle) and the connect flow (to gate a second live account).
 */

export interface SubscriptionLike {
  status: SubscriptionStatus
  plan: SubscriptionPlan
}

export interface Entitlements {
  liveTrading: boolean
  maxLiveAccounts: number
  reason: string | null
}

const INACTIVE_REASONS: Record<Exclude<SubscriptionStatus, 'active' | 'trialing'>, string> = {
  past_due: 'Your payment is past due. Update billing to resume live trading.',
  cancelled: 'Your subscription is cancelled. Choose a plan to resume live trading.',
  none: 'No active subscription. Choose a plan to start mirroring trades.',
}

export function canExecuteLiveTrades(
  subscription: SubscriptionLike | null | undefined,
): boolean {
  if (!subscription) return false
  return subscription.status === 'active' || subscription.status === 'trialing'
}

export function getEntitlements(
  subscription: SubscriptionLike | null | undefined,
): Entitlements {
  if (!subscription || !canExecuteLiveTrades(subscription)) {
    const status = subscription?.status ?? 'none'
    const reason =
      status === 'active' || status === 'trialing'
        ? null
        : (INACTIVE_REASONS[status] ?? INACTIVE_REASONS.none)
    return { liveTrading: false, maxLiveAccounts: 0, reason }
  }

  return {
    liveTrading: true,
    maxLiveAccounts: getPlan(subscription.plan).maxLiveAccounts,
    reason: null,
  }
}

/** Existing positions must always be manageable, even without an active plan. */
export function canManageOpenPositions(): boolean {
  return true
}
