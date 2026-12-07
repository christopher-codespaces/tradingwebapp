import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'
import { getPlan } from './plans'

/**
 * Single source of truth for what a subscription unlocks.
 *
 * Used by the webhook fan-out (to gate ENTRY), the dashboard (to show or hide
 * the bot toggle) and the connect flow (to gate a second live account).
 *
 * Admins (internal operators) are never gated by billing: every helper accepts
 * the viewer's role and returns the full, unrestricted entitlement set when the
 * role is `admin`. The fan-out path must pass `false` — it gates *other*
 * users' accounts, not the caller.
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

/** Unlimited-in-practice quota for internal/admin accounts. */
export const ADMIN_MAX_LIVE_ACCOUNTS = 999

const INACTIVE_REASONS: Record<Exclude<SubscriptionStatus, 'active' | 'trialing'>, string> = {
  past_due: 'Your payment is past due. Update billing to resume live trading.',
  cancelled: 'Your subscription is cancelled. Choose a plan to resume live trading.',
  none: 'No active subscription. Choose a plan to start mirroring trades.',
}

/** True for internal operator accounts, which bypass every paywall. */
export function isAdminRole(role: string | null | undefined): boolean {
  return role === 'admin'
}

export function canExecuteLiveTrades(
  subscription: SubscriptionLike | null | undefined,
  isAdmin = false,
): boolean {
  if (isAdmin) return true
  if (!subscription) return false
  return subscription.status === 'active' || subscription.status === 'trialing'
}

export function getEntitlements(
  subscription: SubscriptionLike | null | undefined,
  isAdmin = false,
): Entitlements {
  if (isAdmin) {
    return { liveTrading: true, maxLiveAccounts: ADMIN_MAX_LIVE_ACCOUNTS, reason: null }
  }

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

/** Convenience wrapper for server components that already loaded the viewer. */
export function getViewerEntitlements(viewer: {
  subscription: { status: SubscriptionStatus; plan: SubscriptionPlan } | null
  profile: { role: string }
}): Entitlements {
  return getEntitlements(viewer.subscription, isAdminRole(viewer.profile.role))
}

/** Existing positions must always be manageable, even without an active plan. */
export function canManageOpenPositions(): boolean {
  return true
}
