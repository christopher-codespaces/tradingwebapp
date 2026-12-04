'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { PLANS, monthlyEquivalent, planPrice, type BillingInterval, type Currency } from '@/lib/billing/plans'

export function PricingSection() {
  const [currency, setCurrency] = useState<Currency>('ZAR')
  const [interval, setInterval] = useState<BillingInterval>('monthly')

  return (
    <div>
      <div className="mb-8 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
        <div
          className="inline-flex rounded-lg border border-border bg-surface p-1"
          role="group"
          aria-label="Currency"
        >
          {(['ZAR', 'USD'] as Currency[]).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setCurrency(code)}
              aria-pressed={currency === code}
              className={cn(
                'rounded-md px-4 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold',
                currency === code ? 'bg-gold-gradient text-[#12100A]' : 'text-muted hover:text-foreground',
              )}
            >
              {code === 'ZAR' ? 'ZAR (R)' : 'USD ($)'}
            </button>
          ))}
        </div>

        <div
          className="inline-flex rounded-lg border border-border bg-surface p-1"
          role="group"
          aria-label="Billing interval"
        >
          {([
            { id: 'monthly', label: 'Monthly' },
            { id: 'annual', label: 'Annual · save 17%' },
          ] as const).map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setInterval(option.id)}
              aria-pressed={interval === option.id}
              className={cn(
                'rounded-md px-4 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold',
                interval === option.id
                  ? 'bg-gold-gradient text-[#12100A]'
                  : 'text-muted hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {PLANS.map((plan) => {
          const price = planPrice(plan, currency, interval)
          const monthly = monthlyEquivalent(plan, currency, interval)
          const isPro = plan.id === 'pro'

          return (
            <div
              key={plan.id}
              className={cn(
                'relative flex flex-col rounded-xl border bg-surface p-6',
                isPro ? 'border-gold/40 shadow-[0_0_0_1px_rgba(212,175,55,0.15)]' : 'border-border',
              )}
            >
              {isPro && (
                <Badge className="absolute -top-3 left-6" variant="default">
                  Most popular
                </Badge>
              )}

              <div className="mb-4">
                <h3 className="text-base font-semibold">{plan.name}</h3>
                <p className="text-xs text-muted">{plan.tagline}</p>
              </div>

              <div className="mb-1 flex items-baseline gap-1.5">
                <span className="text-3xl font-semibold tabular-nums tracking-tight">
                  {currency === 'ZAR' ? 'R' : '$'}
                  {price.toLocaleString('en-US')}
                </span>
                <span className="text-xs text-muted">
                  {interval === 'annual' ? '/ year' : '/ month'}
                </span>
              </div>
              <p className="mb-5 text-[11px] text-muted">
                {interval === 'annual'
                  ? `About ${currency === 'ZAR' ? 'R' : '$'}${monthly.toLocaleString('en-US')} per month, billed annually`
                  : 'Billed monthly, cancel anytime'}
              </p>

              <ul className="mb-6 flex-1 space-y-2.5">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2 text-sm text-muted">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              <Button asChild variant={isPro ? 'default' : 'secondary'} className="w-full">
                <Link
                  href={`/signup?plan=${plan.id}&interval=${interval}&currency=${currency}`}
                  aria-label={`Choose the ${plan.name} plan`}
                >
                  Choose {plan.name}
                </Link>
              </Button>
            </div>
          )
        })}
      </div>

      <p className="mx-auto mt-6 max-w-3xl rounded-lg border border-danger/25 bg-danger/5 p-4 text-xs leading-relaxed text-muted">
        <strong className="text-foreground">Risk warning.</strong> Trading leveraged gold
        (XAUUSD) and other CFDs carries a high risk of loss and is not suitable for everyone. Your
        capital is at risk and you may lose more than your initial deposit. Past performance —
        including any figures shown on this page — does not guarantee future results. Nothing on
        this website is financial advice. Only trade with money you can afford to lose.
      </p>
    </div>
  )
}
