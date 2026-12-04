import Stripe from 'stripe'
import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'
import type { BillingInterval } from './plans'

/**
 * Stripe boundary. The SDK is instantiated lazily so that a missing key cannot
 * break the build or any route that does not touch billing.
 */

let stripeClient: Stripe | null = null

export function getStripe(): Stripe {
  if (stripeClient) return stripeClient
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY is not configured.')
  stripeClient = new Stripe(key, { apiVersion: '2025-02-24.acacia', typescript: true })
  return stripeClient
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY)
}

/** Stripe subscription status → our four-state model. */
export function mapStripeStatus(status: Stripe.Subscription.Status): SubscriptionStatus {
  switch (status) {
    case 'active':
      return 'active'
    case 'trialing':
      return 'trialing'
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
    case 'incomplete_expired':
      return 'past_due'
    case 'canceled':
      return 'cancelled'
    case 'paused':
      return 'cancelled'
    default:
      return 'none'
  }
}

export function stripePriceIdFor(plan: SubscriptionPlan, interval: BillingInterval): string | null {
  const key =
    plan === 'starter'
      ? interval === 'monthly'
        ? 'STRIPE_PRICE_STARTER_MONTHLY'
        : 'STRIPE_PRICE_STARTER_ANNUAL'
      : interval === 'monthly'
        ? 'STRIPE_PRICE_PRO_MONTHLY'
        : 'STRIPE_PRICE_PRO_ANNUAL'
  const value = process.env[key]
  return value && value.length > 0 ? value : null
}

/** Reverse lookup so webhooks can attribute a subscription to a plan. */
export function planFromStripePriceId(priceId: string | null | undefined): SubscriptionPlan {
  if (!priceId) return 'starter'
  const pro = [
    process.env.STRIPE_PRICE_PRO_MONTHLY,
    process.env.STRIPE_PRICE_PRO_ANNUAL,
  ].filter(Boolean)
  return pro.includes(priceId) ? 'pro' : 'starter'
}

export async function createStripeCheckoutSession(params: {
  userId: string
  email: string
  plan: SubscriptionPlan
  interval: BillingInterval
  origin: string
  customerId?: string | null
}): Promise<string> {
  const priceId = stripePriceIdFor(params.plan, params.interval)
  if (!priceId) {
    throw new Error(
      `Stripe price for ${params.plan}/${params.interval} is not configured. Set the STRIPE_PRICE_* env var.`,
    )
  }

  const session = await getStripe().checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    customer: params.customerId ?? undefined,
    customer_email: params.customerId ? undefined : params.email,
    client_reference_id: params.userId,
    allow_promotion_codes: true,
    subscription_data: { metadata: { userId: params.userId, plan: params.plan } },
    success_url: `${params.origin}/dashboard/billing?checkout=success`,
    cancel_url: `${params.origin}/dashboard/billing?checkout=cancelled`,
  })

  if (!session.url) throw new Error('Stripe did not return a checkout URL.')
  return session.url
}

export async function createStripePortalSession(params: {
  customerId: string
  origin: string
}): Promise<string> {
  const session = await getStripe().billingPortal.sessions.create({
    customer: params.customerId,
    return_url: `${params.origin}/dashboard/billing`,
  })
  return session.url
}

/** Raw-body signature verification — the body must NOT be parsed first. */
export function constructStripeEvent(rawBody: string, signature: string | null): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not configured.')
  if (!signature) throw new Error('Missing stripe-signature header.')
  return getStripe().webhooks.constructEvent(rawBody, signature, secret)
}
