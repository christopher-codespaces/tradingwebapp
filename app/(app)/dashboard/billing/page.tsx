import type { Metadata } from 'next'
import Link from 'next/link'
import { requireUser } from '@/lib/auth'
import { BillingClient } from '@/components/billing/billing-client'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Billing' }
export const dynamic = 'force-dynamic'

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>
}) {
  const viewer = await requireUser()
  const params = await searchParams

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

      {params.checkout === 'success' && (
        <div
          className="rounded-lg border border-success/30 bg-success/10 p-3 text-xs text-success"
          role="status"
        >
          Payment received. Your subscription will activate as soon as the provider confirms it —
          this usually takes a few seconds.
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

      <BillingClient
        currentPlan={viewer.subscription?.plan ?? 'starter'}
        currentStatus={viewer.subscription?.status ?? 'none'}
        provider={viewer.subscription?.provider ?? 'none'}
        currentPeriodEnd={viewer.subscription?.current_period_end ?? null}
        subscriptionCurrency={viewer.subscription?.currency ?? 'ZAR'}
      />
    </div>
  )
}
