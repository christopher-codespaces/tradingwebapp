'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { ArrowUpRight, Check, CreditCard, ExternalLink, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/select'
import { openBillingPortal, startCheckout } from '@/app/actions/billing'
import { PLANS, monthlyEquivalent, planPrice, type BillingInterval, type Currency } from '@/lib/billing/plans'
import { cn, formatDate, formatMoney, formatPercent } from '@/lib/utils'
import type { SubscriptionPlan, SubscriptionStatus } from '@/types/database'

function statusBadge(status: SubscriptionStatus) {
  switch (status) {
    case 'active':
      return <Badge variant="success">Active</Badge>
    case 'trialing':
      return <Badge variant="gold">Trialing</Badge>
    case 'past_due':
      return <Badge variant="danger">Past due</Badge>
    case 'cancelled':
      return <Badge variant="warning">Cancelled</Badge>
    default:
      return <Badge variant="muted">No plan</Badge>
  }
}

export function BillingClient({
  currentPlan,
  currentStatus,
  provider,
  currentPeriodEnd,
  subscriptionCurrency,
}: {
  currentPlan: SubscriptionPlan
  currentStatus: SubscriptionStatus
  provider: string
  currentPeriodEnd: string | null
  subscriptionCurrency: string
}) {
  const [currency, setCurrency] = useState<Currency>(
    subscriptionCurrency === 'ZAR' ? 'ZAR' : 'ZAR',
  )
  const [interval, setInterval] = useState<BillingInterval>('monthly')
  const [gateway, setGateway] = useState<'paystack' | 'stripe'>('paystack')
  const [pending, startTransition] = useTransition()

  const isActive = currentStatus === 'active' || currentStatus === 'trialing'

  const checkout = (plan: SubscriptionPlan) => {
    startTransition(async () => {
      const result = await startCheckout({ plan, interval, provider: gateway, currency })
      if (!result.ok || !result.url) {
        toast.error(result.error ?? 'Could not start checkout')
        return
      }
      window.location.href = result.url
    })
  }

  const manage = () => {
    startTransition(async () => {
      const result = await openBillingPortal()
      if (!result.ok || !result.url) {
        toast.error(result.error ?? 'Could not open the billing portal')
        return
      }
      window.location.href = result.url
    })
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-surface p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">Current subscription</h2>
              {statusBadge(currentStatus)}
            </div>
            <p className="mt-2 text-xs text-muted">
              {isActive ? (
                <>
                  {PLANS.find((plan) => plan.id === currentPlan)?.name ?? currentPlan} plan ·{' '}
                  {provider === 'none' ? 'no provider' : provider}
                  {currentPeriodEnd ? ` · renews ${formatDate(currentPeriodEnd)}` : ''}
                </>
              ) : (
                'No active plan. Live execution is paused; existing positions are still managed.'
              )}
            </p>
          </div>

          {provider === 'stripe' && (
            <Button variant="outline" size="sm" onClick={manage} loading={pending}>
              <ExternalLink aria-hidden="true" /> Manage billing
            </Button>
          )}
        </div>

        {currentStatus === 'past_due' && (
          <p className="mt-3 rounded-md border border-danger/30 bg-danger/10 p-2.5 text-[11px] text-danger">
            Your last payment failed. New entries are blocked until the balance is settled — your
            open positions keep their stop losses in the meantime.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-surface p-1" role="group" aria-label="Currency">
            {(['ZAR', 'USD'] as Currency[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setCurrency(code)}
                aria-pressed={currency === code}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold',
                  currency === code ? 'bg-gold-gradient text-[#12100A]' : 'text-muted hover:text-foreground',
                )}
              >
                {code}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-border bg-surface p-1" role="group" aria-label="Billing interval">
            {(['monthly', 'annual'] as BillingInterval[]).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setInterval(option)}
                aria-pressed={interval === option}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-semibold capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold',
                  interval === option ? 'bg-gold-gradient text-[#12100A]' : 'text-muted hover:text-foreground',
                )}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <CreditCard className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <Select
            aria-label="Payment provider"
            value={gateway}
            onChange={(event) => setGateway(event.target.value as 'paystack' | 'stripe')}
            className="w-44"
          >
            <option value="paystack">Paystack (card / EFT)</option>
            <option value="stripe">Stripe (international card)</option>
          </Select>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {PLANS.map((plan) => {
          const price = planPrice(plan, currency, interval)
          const monthly = monthlyEquivalent(plan, currency, interval)
          const isCurrent = isActive && plan.id === currentPlan
          const isPro = plan.id === 'pro'

          return (
            <div
              key={plan.id}
              className={cn(
                'flex flex-col rounded-xl border bg-surface p-5',
                isPro ? 'border-gold/40' : 'border-border',
              )}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{plan.name}</h3>
                {isCurrent ? (
                  <Badge variant="success">Current plan</Badge>
                ) : isPro ? (
                  <Badge variant="default">
                    <Sparkles className="h-3 w-3" aria-hidden="true" /> Pro
                  </Badge>
                ) : null}
              </div>

              <p className="mt-2 flex items-baseline gap-1">
                <span className="text-2xl font-semibold tabular-nums">
                  {currency === 'ZAR' ? 'R' : '$'}
                  {price.toLocaleString('en-US')}
                </span>
                <span className="text-[11px] text-muted">
                  {interval === 'annual' ? '/ year' : '/ month'}
                </span>
              </p>
              <p className="mt-0.5 text-[11px] text-muted">
                {interval === 'annual'
                  ? `${formatMoney(monthly, currency)} per month equivalent`
                  : 'Billed monthly'}
              </p>

              <ul className="mt-4 flex-1 space-y-2">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2 text-xs text-muted">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
                    {feature}
                  </li>
                ))}
              </ul>

              <Button
                className="mt-4 w-full"
                variant={isPro ? 'default' : 'secondary'}
                onClick={() => checkout(plan.id)}
                loading={pending}
                disabled={isCurrent}
              >
                {isCurrent ? 'Current plan' : isActive ? `Switch to ${plan.name}` : `Choose ${plan.name}`}
                {!isCurrent && <ArrowUpRight aria-hidden="true" />}
              </Button>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] leading-relaxed text-muted">
        Subscription fees pay for cloud execution and support only — never for trade signals or
        managed accounts. Trading results vary and are not guaranteed. Fees are non-refundable once
        a billing period has started, except where required by law. Risk per trade:{' '}
        {formatPercent(0.25, 2)}–{formatPercent(1, 2)}, set by you per account.
      </p>
    </div>
  )
}
