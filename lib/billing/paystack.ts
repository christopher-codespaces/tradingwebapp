import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'
import type { BillingInterval, Currency } from './plans'

/**
 * Paystack boundary. Implemented with fetch against the documented REST API
 * (there is no official Node SDK), which keeps the dependency surface small.
 */

const PAYSTACK_BASE = 'https://api.paystack.co'

interface PaystackInitResponse {
  status: boolean
  message: string
  data?: { authorization_url: string; access_code: string; reference: string }
}

interface PaystackVerifyResponse {
  status: boolean
  message: string
  data?: {
    status: string
    reference: string
    amount: number
    currency: string
    customer?: { email?: string; customer_code?: string }
    plan?: string | { plan_code?: string }
    subscription_code?: string
    paid_at?: string
  }
}

export function isPaystackConfigured(): boolean {
  return Boolean(process.env.PAYSTACK_SECRET_KEY)
}

function secretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY
  if (!key) throw new Error('PAYSTACK_SECRET_KEY is not configured.')
  return key
}

async function paystackRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${PAYSTACK_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
    cache: 'no-store',
  })

  const text = await response.text()
  let parsed: T
  try {
    parsed = JSON.parse(text) as T
  } catch {
    throw new Error(`Paystack returned a non-JSON response (${response.status}).`)
  }

  if (!response.ok) {
    const message =
      typeof parsed === 'object' && parsed !== null && 'message' in parsed
        ? String((parsed as { message: unknown }).message)
        : `HTTP ${response.status}`
    throw new Error(`Paystack error: ${message}`)
  }

  return parsed
}

export function paystackPlanCodeFor(
  plan: SubscriptionPlan,
  currency: Currency,
  interval: BillingInterval,
): string | null {
  const key = `PAYSTACK_PLAN_${plan.toUpperCase()}_${currency}_${interval.toUpperCase()}`
  const value = process.env[key]
  return value && value.length > 0 ? value : null
}

export function planFromPaystackCode(code: string | null | undefined): SubscriptionPlan {
  if (!code) return 'starter'
  return code.toUpperCase().includes('PRO') ? 'pro' : 'starter'
}

export function intervalFromPaystackCode(code: string | null | undefined): BillingInterval {
  if (!code) return 'monthly'
  return code.toUpperCase().includes('ANNUAL') ? 'annual' : 'monthly'
}

export async function initializePaystackTransaction(params: {
  email: string
  userId: string
  plan: SubscriptionPlan
  interval: BillingInterval
  currency: Currency
  origin: string
}): Promise<string> {
  const planCode = paystackPlanCodeFor(params.plan, params.currency, params.interval)
  if (!planCode) {
    throw new Error(
      `Paystack plan for ${params.plan}/${params.currency}/${params.interval} is not configured.`,
    )
  }

  const body: Record<string, unknown> = {
    email: params.email,
    plan: planCode,
    currency: params.currency,
    callback_url: `${params.origin}/dashboard/billing?checkout=success&provider=paystack`,
    metadata: {
      userId: params.userId,
      plan: params.plan,
      interval: params.interval,
    },
  }

  const result = await paystackRequest<PaystackInitResponse>('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify(body),
  })

  if (!result.status || !result.data?.authorization_url) {
    throw new Error(result.message || 'Paystack did not return an authorization URL.')
  }
  return result.data.authorization_url
}

export async function verifyPaystackTransaction(reference: string): Promise<PaystackVerifyResponse['data']> {
  const result = await paystackRequest<PaystackVerifyResponse>(
    `/transaction/verify/${encodeURIComponent(reference)}`,
    { method: 'GET' },
  )
  if (!result.status || !result.data) {
    throw new Error(result.message || 'Paystack could not verify the transaction.')
  }
  return result.data
}

/** x-paystack-signature = hex(HMAC-SHA512(secret, rawBody)) */
export function verifyPaystackSignature(rawBody: string, signature: string | null): boolean {
  if (!signature) return false
  const expected = createHmac('sha512', secretKey()).update(rawBody, 'utf8').digest('hex')
  const provided = signature.trim().toLowerCase()
  if (provided.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'))
}

export function mapPaystackEventToStatus(
  event: string,
  data: { status?: string; subscription_code?: string },
): SubscriptionStatus | null {
  switch (event) {
    case 'charge.success':
      return 'active'
    case 'subscription.create':
      return 'active'
    case 'subscription.enable':
      return 'active'
    case 'subscription.disable':
      return 'cancelled'
    case 'subscription.not_renew':
      return 'active'
    case 'invoice.payment_failed':
      return 'past_due'
    case 'invoice.create':
    case 'invoice.update':
      return data.status === 'success' ? 'active' : 'past_due'
    default:
      return null
  }
}
