'use server'

import { headers } from 'next/headers'
import { z } from 'zod'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import {
  createStripeCheckoutSession,
  createStripePortalSession,
  isStripeConfigured,
} from '@/lib/billing/stripe'
import { initializePaystackTransaction, isPaystackConfigured } from '@/lib/billing/paystack'

const checkoutSchema = z.object({
  plan: z.enum(['starter', 'pro']),
  interval: z.enum(['monthly', 'annual']),
  provider: z.enum(['stripe', 'paystack']),
  currency: z.enum(['ZAR', 'USD']),
})

export interface CheckoutResult {
  ok: boolean
  url?: string
  error?: string
}

async function resolveOrigin(): Promise<string> {
  const headerList = await headers()
  const forwardedHost = headerList.get('x-forwarded-host')
  const proto = headerList.get('x-forwarded-proto') ?? 'https'
  if (forwardedHost) return `${proto}://${forwardedHost}`
  const host = headerList.get('host')
  if (host) return `${proto}://${host}`
  return process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
}

export async function startCheckout(input: z.infer<typeof checkoutSchema>): Promise<CheckoutResult> {
  const parsed = checkoutSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Invalid plan selection.' }

  const viewer = await requireUser()
  const origin = await resolveOrigin()
  const admin = createSupabaseAdminClient()

  try {
    if (parsed.data.provider === 'stripe') {
      if (!isStripeConfigured()) {
        return { ok: false, error: 'Card checkout is not configured yet. Please contact support.' }
      }
      const url = await createStripeCheckoutSession({
        userId: viewer.userId,
        email: viewer.email,
        plan: parsed.data.plan,
        interval: parsed.data.interval,
        origin,
        customerId: viewer.subscription?.provider_customer_id ?? null,
      })
      return { ok: true, url }
    }

    if (!isPaystackConfigured()) {
      return { ok: false, error: 'Paystack is not configured yet. Please contact support.' }
    }

    const url = await initializePaystackTransaction({
      email: viewer.email,
      userId: viewer.userId,
      plan: parsed.data.plan,
      interval: parsed.data.interval,
      currency: parsed.data.currency,
      origin,
    })
    return { ok: true, url }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not start checkout.'
    await admin.from('audit_log').insert({
      actor: `user:${viewer.userId}`,
      action: 'billing.checkout_failed',
      entity: `plan:${parsed.data.plan}`,
      metadata: { provider: parsed.data.provider, message: message.slice(0, 300) },
    })
    return { ok: false, error: message }
  }
}

export async function openBillingPortal(): Promise<CheckoutResult> {
  const viewer = await requireUser()
  const customerId = viewer.subscription?.provider_customer_id

  if (!customerId) {
    return { ok: false, error: 'No billing customer found yet. Choose a plan first.' }
  }
  if (viewer.subscription?.provider !== 'stripe') {
    return {
      ok: false,
      error: 'Manage your Paystack subscription from the receipt email, or contact support.',
    }
  }

  try {
    const origin = await resolveOrigin()
    const url = await createStripePortalSession({ customerId, origin })
    return { ok: true, url }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not open the billing portal.',
    }
  }
}
