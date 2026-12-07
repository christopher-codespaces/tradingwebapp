import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/auth'
import { BillingClient } from '@/components/billing/billing-client'
import { Button } from '@/components/ui/button'
import { activatePaystackPayment } from '@/lib/billing/paystack'
import { isAdminRole } from '@/lib/billing/entitlements'

export const metadata: Metadata = { title: 'Billing' }
export const dynamic = 'force-dynamic'

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{
    checkout?: string
    provider?: string
    reference?: string
    trxref?: string
  }>
}) {
  const viewer = await requireUser()
  const params = await searchParams
  try {
    const { createSupabaseAdminClient } = await import('@/lib/supabase/server')
    const admin = createSupabaseAdminClient()
    const { data: adminSub } = await admin.from('subscriptions').select('*').eq('user_id', viewer.userId).maybeSingle()
    if (adminSub) viewer.subscription = adminSub
  } catch {}

  const reference = params.reference ?? params.trxref
  const isPaystackRedirect = Boolean(reference) || params.provider === 'paystack'

  // Paystack echoes the transaction reference on the callback URL. Confirm it
  // against Paystack and sync the subscription in Supabase so the account is
  // unlocked immediately, instead of waiting for (or missing) a webhook.
  if (reference && isPaystackRedirect) {
    const ok = await activatePaystackPayment(reference)
    if (ok) {
      const { data: refreshed } = await viewer.supabase
        .from('subscriptions')
        .select('*')
        .eq('user_id', viewer.userId)
        .maybeSingle()
      if (refreshed) viewer.subscription = refreshed
      try {
        const admin = (await import('@/lib/supabase/server')).createSupabaseAdminClient()
        const { data: adminSub } = await admin.from('subscriptions').select('*').eq('user_id', viewer.userId).maybeSingle()
        if (adminSub) viewer.subscription = adminSub
      } catch {}
      redirect('/dashboard?paid=1')
    }
  } else if (params.checkout === 'success' && params.provider === 'paystack') {
    const { data: refreshed } = await viewer.supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', viewer.userId)
      .maybeSingle()
    if (refreshed) viewer.subscription = refreshed
  }

  const isSuccess = params.checkout === 'success' || Boolean(reference)
  const isAdmin = isAdminRole(viewer.profile.role)

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Billing</h1>
          <p className="mt-1 text-xs text-muted">
            Manage your plan and payment method. Changes take effect immediately.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      </div>

      {isSuccess && (
        <div
          className="rounded-lg border border-success/30 bg-success/10 p-3 text-xs text-success"
          role="status"
        >
          Payment received{viewer.subscription?.status === 'active' || viewer.subscription?.status === 'trialing' ? '. Your subscription is now active.' : '.'}
        </div>
      )}
      {params.checkout === 'cancelled' && (
        <div
          className="rounded-lg border border-border bg-surface p-3 text-xs text-muted"
          role="status"
        >
          Checkout cancelled. Your plan is unchanged.
        </div>
      )}

      {isAdmin ? (
        <div className="rounded-xl border border-gold/30 bg-gold-muted p-5">
          <h2 className="text-sm font-semibold text-gold-ink">Admin — comped internal access</h2>
          <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-foreground">
            This account is an internal operator. Every bot, account connection, risk control and the
            master monitor are unlocked without a subscription, so there is nothing to pay for here.
          </p>
          <Button asChild size="sm" variant="outline" className="mt-4">
            <Link href="/admin/master-monitor">Open master monitor</Link>
          </Button>
        </div>
      ) : (
        <BillingClient
          currentPlan={viewer.subscription?.plan ?? 'starter'}
          currentStatus={viewer.subscription?.status ?? 'none'}
          provider={viewer.subscription?.provider ?? 'none'}
          currentPeriodEnd={viewer.subscription?.current_period_end ?? null}
          subscriptionCurrency={viewer.subscription?.currency ?? 'ZAR'}
        />
      )}
    </div>
  )
}