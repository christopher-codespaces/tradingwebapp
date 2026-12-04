import { NextResponse, type NextRequest } from 'next/server'
import type Stripe from 'stripe'
import { z } from 'zod'
import { createSupabaseAdminClient, type TypedSupabaseClient } from '@/lib/supabase/server'
import {
  constructStripeEvent,
  isStripeConfigured,
  mapStripeStatus,
  planFromStripePriceId,
} from '@/lib/billing/stripe'
import { mapPaystackEventToStatus, planFromPaystackCode, verifyPaystackSignature } from '@/lib/billing/paystack'
import { clientIpFrom, rateLimit } from '@/lib/rate-limit'
import { logger } from '@/lib/logging'
import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'

/**
 * Unified billing webhook.
 *
 * Provider is chosen from the signature header:
 *   - `stripe-signature`      → Stripe
 *   - `x-paystack-signature`  → Paystack
 *
 * Both paths verify the signature against the RAW body and record the provider
 * event id before acting, so a retried delivery can never double-apply.
 */
export const runtime = 'nodejs'
export const maxDuration = 60
export const dynamic = 'force-dynamic'

const paystackPayloadSchema = z.object({
  event: z.string(),
  data: z.object({
    reference: z.string().optional(),
    status: z.string().optional(),
    currency: z.string().optional(),
    plan: z.union([z.string(), z.object({ plan_code: z.string().optional() })]).optional(),
    subscription_code: z.string().optional(),
    customer: z
      .object({
        email: z.string().email().optional(),
        customer_code: z.string().optional(),
      })
      .optional(),
    metadata: z
      .object({
        userId: z.string().uuid().optional(),
        plan: z.enum(['starter', 'pro']).optional(),
        interval: z.enum(['monthly', 'annual']).optional(),
      })
      .passthrough()
      .optional(),
    next_payment_date: z.string().optional(),
    subscription: z
      .object({
        next_payment_date: z.string().optional(),
      })
      .passthrough()
      .optional(),
  }),
})

type PaystackPayload = z.infer<typeof paystackPayloadSchema>

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  if (typeof value === 'string') return value
  return value.id
}

function periodEndIso(subscription: Stripe.Subscription): string | null {
  const end: unknown = (subscription as { current_period_end?: unknown }).current_period_end
  if (typeof end === 'number') return new Date(end * 1000).toISOString()
  const itemEnd: unknown = subscription.items?.data?.[0]
    ? (subscription.items.data[0] as { current_period_end?: unknown }).current_period_end
    : null
  if (typeof itemEnd === 'number') return new Date(itemEnd * 1000).toISOString()
  return null
}

function planFromSubscription(subscription: Stripe.Subscription): SubscriptionPlan {
  const metaPlan = subscription.metadata?.plan
  if (metaPlan === 'starter' || metaPlan === 'pro') return metaPlan
  const priceId = subscription.items.data[0]?.price?.id
  return planFromStripePriceId(priceId ?? null)
}

interface SyncInput {
  userId: string
  provider: 'stripe' | 'paystack'
  status: SubscriptionStatus
  plan: SubscriptionPlan
  currency: string
  customerId?: string | null
  subscriptionId?: string | null
  periodEnd?: string | null
}

async function syncSubscription(
  admin: TypedSupabaseClient,
  input: SyncInput,
): Promise<void> {
  const { data: existing } = await admin
    .from('subscriptions')
    .select('*')
    .eq('user_id', input.userId)
    .maybeSingle()

  const { error } = await admin.from('subscriptions').upsert(
    {
      user_id: input.userId,
      provider: input.provider,
      plan: input.plan,
      status: input.status,
      currency: input.currency,
      provider_customer_id: input.customerId ?? existing?.provider_customer_id ?? null,
      provider_subscription_id:
        input.subscriptionId ?? existing?.provider_subscription_id ?? null,
      current_period_end: input.periodEnd ?? existing?.current_period_end ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  )

  if (error) throw new Error(`Cannot sync subscription: ${error.message}`)

  await admin.from('audit_log').insert({
    actor: `billing:${input.provider}`,
    action: input.status === existing?.status ? 'subscription.synced' : `subscription.${input.status}`,
    entity: `user:${input.userId}`,
    metadata: {
      plan: input.plan,
      status: input.status,
      provider: input.provider,
    },
  })
}

async function claimEvent(
  admin: TypedSupabaseClient,
  id: string,
  provider: string,
): Promise<boolean> {
  const { error } = await admin
    .from('processed_billing_events')
    .insert({ id, provider })
  if (!error) return true
  if (error.code === '23505') return false
  throw new Error(`Cannot record billing event: ${error.message}`)
}

async function releaseEvent(admin: TypedSupabaseClient, id: string): Promise<void> {
  await admin.from('processed_billing_events').delete().eq('id', id)
}

async function handleStripeEvent(
  admin: TypedSupabaseClient,
  event: Stripe.Event,
): Promise<{ handled: boolean }> {
  const { getStripe } = await import('@/lib/billing/stripe')

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      const userId = session.client_reference_id ?? session.metadata?.userId ?? null
      if (!userId) return { handled: false }

      if (session.subscription) {
        const subscription = await getStripe().subscriptions.retrieve(idOf(session.subscription) ?? '')
        await syncSubscription(admin, {
          userId,
          provider: 'stripe',
          status: mapStripeStatus(subscription.status),
          plan: planFromSubscription(subscription),
          currency: (subscription.currency ?? 'usd').toUpperCase(),
          customerId: idOf(subscription.customer),
          subscriptionId: subscription.id,
          periodEnd: periodEndIso(subscription),
        })
      }
      return { handled: true }
    }

    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const subscription = event.data.object as Stripe.Subscription
      const userId = subscription.metadata?.userId ?? null

      let resolvedUserId = userId
      if (!resolvedUserId) {
        const { data } = await admin
          .from('subscriptions')
          .select('user_id')
          .eq('provider_subscription_id', subscription.id)
          .maybeSingle()
        resolvedUserId = data?.user_id ?? null
      }
      if (!resolvedUserId) {
        logger.warn({ subscriptionId: subscription.id }, 'stripe subscription without user mapping')
        return { handled: false }
      }

      await syncSubscription(admin, {
        userId: resolvedUserId,
        provider: 'stripe',
        status: mapStripeStatus(subscription.status),
        plan: planFromSubscription(subscription),
        currency: (subscription.currency ?? 'usd').toUpperCase(),
        customerId: idOf(subscription.customer),
        subscriptionId: subscription.id,
        periodEnd: periodEndIso(subscription),
      })
      return { handled: true }
    }

    case 'invoice.payment_failed':
    case 'invoice.paid': {
      const invoice = event.data.object as Stripe.Invoice
      const subscriptionId = idOf(invoice.subscription)
      if (!subscriptionId) return { handled: false }

      const subscription = await getStripe().subscriptions.retrieve(subscriptionId)
      const userId = subscription.metadata?.userId ?? null

      let resolvedUserId = userId
      if (!resolvedUserId) {
        const { data } = await admin
          .from('subscriptions')
          .select('user_id')
          .eq('provider_subscription_id', subscriptionId)
          .maybeSingle()
        resolvedUserId = data?.user_id ?? null
      }
      if (!resolvedUserId) return { handled: false }

      const status: SubscriptionStatus =
        event.type === 'invoice.payment_failed'
          ? 'past_due'
          : mapStripeStatus(subscription.status)

      await syncSubscription(admin, {
        userId: resolvedUserId,
        provider: 'stripe',
        status,
        plan: planFromSubscription(subscription),
        currency: (subscription.currency ?? 'usd').toUpperCase(),
        customerId: idOf(subscription.customer),
        subscriptionId,
        periodEnd: periodEndIso(subscription),
      })
      return { handled: true }
    }

    default:
      return { handled: false }
  }
}

async function findUserIdByEmail(
  admin: TypedSupabaseClient,
  email: string | undefined,
): Promise<string | null> {
  if (!email) return null
  const { data } = await admin
    .from('profiles')
    .select('id')
    .eq('email', email.toLowerCase())
    .maybeSingle()
  return data?.id ?? null
}

async function handlePaystackEvent(
  admin: TypedSupabaseClient,
  payload: PaystackPayload,
): Promise<{ handled: boolean }> {
  const status = mapPaystackEventToStatus(payload.event, payload.data)
  if (!status) return { handled: false }

  const planCode =
    typeof payload.data.plan === 'string'
      ? payload.data.plan
      : payload.data.plan?.plan_code

  const plan: SubscriptionPlan =
    payload.data.metadata?.plan ?? planFromPaystackCode(planCode)

  const interval = payload.data.metadata?.interval ?? 'monthly'

  const rawPeriodEnd =
    payload.data.next_payment_date ??
    (payload.data.subscription as { next_payment_date?: string } | undefined)?.next_payment_date
  let periodEnd: string | null = null
  if (typeof rawPeriodEnd === 'string' && rawPeriodEnd.length > 0) {
    const parsedDate = new Date(rawPeriodEnd)
    if (!Number.isNaN(parsedDate.getTime())) periodEnd = parsedDate.toISOString()
  }
  if (!periodEnd) {
    const days = interval === 'annual' ? 365 : 30
    periodEnd = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
  }

  const userId =
    payload.data.metadata?.userId ?? (await findUserIdByEmail(admin, payload.data.customer?.email))

  if (!userId) {
    // subscription.disable can arrive for a customer we already know by
    // subscription code; resolve through that before giving up.
    if (payload.data.subscription_code) {
      const { data } = await admin
        .from('subscriptions')
        .select('user_id')
        .eq('provider_subscription_id', payload.data.subscription_code)
        .maybeSingle()
      if (data?.user_id) {
        await syncSubscription(admin, {
          userId: data.user_id,
          provider: 'paystack',
          status,
          plan,
          currency: payload.data.currency ?? 'ZAR',
          subscriptionId: payload.data.subscription_code,
          periodEnd,
        })
        return { handled: true }
      }
    }
    logger.warn({ event: payload.event, reference: payload.data.reference }, 'paystack event without user mapping')
    return { handled: false }
  }

  await syncSubscription(admin, {
    userId,
    provider: 'paystack',
    status,
    plan,
    currency: (payload.data.currency ?? 'ZAR').toUpperCase(),
    customerId: payload.data.customer?.customer_code ?? null,
    subscriptionId: payload.data.subscription_code ?? null,
    periodEnd,
  })
  return { handled: true }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ipLimit = rateLimit(`webhook:billing:${clientIpFrom(request.headers)}`, {
    limit: 120,
    windowMs: 60_000,
  })
  if (!ipLimit.ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const rawBody = await request.text()

  let admin: TypedSupabaseClient
  try {
    admin = createSupabaseAdminClient()
  } catch {
    return NextResponse.json({ error: 'Server is not configured' }, { status: 503 })
  }

  // ---- Stripe -------------------------------------------------------------
  const stripeSignature = request.headers.get('stripe-signature')
  if (stripeSignature) {
    if (!isStripeConfigured()) {
      return NextResponse.json({ error: 'Stripe is not configured' }, { status: 503 })
    }

    let event: Stripe.Event
    try {
      event = constructStripeEvent(rawBody, stripeSignature)
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : 'unknown' },
        'stripe signature verification failed',
      )
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
    }

    const claimed = await claimEvent(admin, event.id, 'stripe')
    if (!claimed) return NextResponse.json({ received: true, duplicate: true }, { status: 200 })

    try {
      const result = await handleStripeEvent(admin, event)
      await admin.from('webhook_logs').insert({
        direction: 'inbound',
        route: '/api/webhooks/billing?provider=stripe',
        status_code: 200,
        payload_hash: event.id,
        error: result.handled ? null : `unhandled:${event.type}`,
      })
      return NextResponse.json({ received: true, handled: result.handled }, { status: 200 })
    } catch (error) {
      // Release the claim so the provider's retry can be processed.
      await releaseEvent(admin, event.id)
      const message = error instanceof Error ? error.message : 'unknown error'
      logger.error({ error: message, eventId: event.id }, 'stripe event failed')
      await admin.from('webhook_logs').insert({
        direction: 'inbound',
        route: '/api/webhooks/billing?provider=stripe',
        status_code: 500,
        payload_hash: event.id,
        error: message,
      })
      return NextResponse.json({ error: 'Processing failed' }, { status: 500 })
    }
  }

  // ---- Paystack -----------------------------------------------------------
  const paystackSignature = request.headers.get('x-paystack-signature')
  if (paystackSignature) {
    let signatureValid = false
    try {
      signatureValid = verifyPaystackSignature(rawBody, paystackSignature)
    } catch {
      return NextResponse.json({ error: 'Paystack is not configured' }, { status: 503 })
    }
    if (!signatureValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
    }

    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(rawBody)
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }

    const parsed = paystackPayloadSchema.safeParse(parsedJson)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
    }

    const payload = parsed.data
    const eventId = `paystack:${payload.event}:${
      payload.data.reference ?? payload.data.subscription_code ?? 'unknown'
    }`

    const claimed = await claimEvent(admin, eventId, 'paystack')
    if (!claimed) return NextResponse.json({ received: true, duplicate: true }, { status: 200 })

    try {
      const result = await handlePaystackEvent(admin, payload)
      await admin.from('webhook_logs').insert({
        direction: 'inbound',
        route: '/api/webhooks/billing?provider=paystack',
        status_code: 200,
        payload_hash: eventId,
        error: result.handled ? null : `unhandled:${payload.event}`,
      })
      return NextResponse.json({ received: true, handled: result.handled }, { status: 200 })
    } catch (error) {
      await releaseEvent(admin, eventId)
      const message = error instanceof Error ? error.message : 'unknown error'
      logger.error({ error: message, eventId }, 'paystack event failed')
      return NextResponse.json({ error: 'Processing failed' }, { status: 500 })
    }
  }

  return NextResponse.json(
    { error: 'Missing signature header (stripe-signature or x-paystack-signature)' },
    { status: 400 },
  )
}
