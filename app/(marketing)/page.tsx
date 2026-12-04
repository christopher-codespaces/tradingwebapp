import Link from 'next/link'
import {
  ArrowRight,
  Cloud,
  Lock,
  Percent,
  ShieldCheck,
  TrendingUp,
  Zap,
  CheckCircle2,
  LineChart,
  Timer,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { SiteNav } from '@/components/marketing/site-nav'
import { SiteFooter } from '@/components/marketing/site-footer'
import { PricingSection } from '@/components/marketing/pricing'
import { FaqSection } from '@/components/marketing/faq'
import { EquityCurve, type EquityPoint } from '@/components/charts/equity-curve'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime, formatMoney, formatNumber, formatPercent, relativeTime } from '@/lib/utils'
import type { MasterStatsRow, PublicRecentMasterTradeRow } from '@/types/database'

export const dynamic = 'force-dynamic'

const appName = process.env.NEXT_PUBLIC_APP_NAME || 'GoldPulse Cloud'

const features = [
  {
    icon: ShieldCheck,
    title: 'Daily loss protection',
    body: 'A circuit breaker trips the moment your daily max loss is hit, blocking new entries until the next trading day.',
  },
  {
    icon: Zap,
    title: 'Instant breakeven',
    body: 'The master locks in breakeven the second price moves in your favour — mirrored on your account in milliseconds.',
  },
  {
    icon: TrendingUp,
    title: 'Tick trailing stop',
    body: 'Stops only ever move in the profit direction. Risk never widens, no matter what the market does.',
  },
  {
    icon: Percent,
    title: 'Your risk, not ours',
    body: 'Every position is sized from your live equity and your own 0.25%–1.0% risk setting, per trade.',
  },
  {
    icon: Lock,
    title: 'Encrypted credentials',
    body: 'MT5 passwords are sealed with AES-256-GCM before storage and are unreadable by any client role.',
  },
  {
    icon: Cloud,
    title: 'Always on, no VPS',
    body: 'Cloud execution runs 24/5 whether your laptop is open, asleep or on the other side of the world.',
  },
]

interface LandingData {
  stats: MasterStatsRow | null
  trades: PublicRecentMasterTradeRow[]
  signedIn: boolean
  journalTeaser: { headline: string; excerpt: string; created_at: string } | null
}

async function loadLandingData(): Promise<LandingData> {
  try {
    const supabase = await createSupabaseServerClient()
    const [{ data: stats }, { data: trades }, { data: auth }, { data: teaser }] = await Promise.all([
      supabase.from('master_stats').select('*').maybeSingle(),
      supabase
        .from('public_recent_master_trades')
        .select('*')
        .order('closed_at', { ascending: false })
        .limit(12),
      supabase.auth.getUser(),
      supabase.from('public_journal_teaser').select('*').maybeSingle(),
    ])

    return {
      stats: stats ?? null,
      trades: trades ?? [],
      signedIn: Boolean(auth?.user),
      journalTeaser: (teaser as { headline: string; excerpt: string; created_at: string } | null) ?? null,
    }
  } catch {
    // Supabase not configured yet: render the honest empty state.
    return { stats: null, trades: [], signedIn: false, journalTeaser: null }
  }
}

function buildEquityCurve(trades: PublicRecentMasterTradeRow[]): EquityPoint[] {
  const chronological = [...trades].reverse()
  let cumulative = 0
  return chronological.map((trade, index) => {
    cumulative += trade.net_profit ?? 0
    return { index, equity: Number(cumulative.toFixed(2)) }
  })
}

export default async function LandingPage() {
  const { stats, trades, signedIn, journalTeaser } = await loadLandingData()
  const hasTrackRecord = (stats?.total_trades ?? 0) > 0 && trades.length > 0
  const equityCurve = buildEquityCurve(trades)

  return (
    <>
      <SiteNav appName={appName} signedIn={signedIn} />

      <main id="main" className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border">
          <div className="pointer-events-none absolute inset-0 bg-surface-glow" aria-hidden="true" />
          <div className="pointer-events-none absolute inset-0 grid-lines" aria-hidden="true" />
          <div className="relative mx-auto max-w-7xl px-4 pb-20 pt-16 sm:px-6 sm:pt-24 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <Badge variant="outline" className="mb-5 border-gold/30 bg-gold-muted text-gold">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gold" aria-hidden="true" />
                XAUUSD · M1 momentum scalping · MetaTrader 5
              </Badge>

              <h1 className="font-serif text-5xl leading-[0.95] tracking-[-0.02em] sm:text-6xl lg:text-[72px]">
                Gold scalping on autopilot.{' '}
                <span className="gold-text">24/7.</span> No VPS.
              </h1>

              <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
                Connect your MetaTrader 5 account and mirror our {`GoldM1Scalper`} strategy
                automatically. Every trade sized to <em className="not-italic text-foreground">your</em>{' '}
                risk, protected by a daily loss limit, executed in the cloud while you get on with
                your life.
              </p>

              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button asChild size="lg" className="w-full sm:w-auto">
                  <Link href="/signup">
                    Start mirroring <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
                  <a href="#how-it-works">See how it works</a>
                </Button>
              </div>

              <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-muted">
                {[
                  'No VPS or EA installation',
                  'AES-256-GCM encrypted credentials',
                  'Pause anytime',
                ].map((item) => (
                  <li key={item} className="flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="border-b border-border py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
                Built like a trading desk
              </p>
              <h2 className="mt-3 font-serif text-3xl tracking-[-0.02em] sm:text-[40px]">
                Every safeguard you would want on your own account
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                Mirroring is the easy part. GoldPulse is built around the things that actually
                keep retail accounts alive: position sizing, stop discipline and hard daily limits.
              </p>
            </div>

            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((feature) => (
                <div
                  key={feature.title}
                  className="group rounded-xl border border-border bg-surface p-5 transition-colors hover:border-gold/30"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-gold/25 bg-gold-muted text-gold">
                    <feature.icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-sm font-semibold">{feature.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">{feature.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Live performance */}
        <section id="performance" className="border-b border-border py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
                  Live track record
                </p>
                <h2 className="mt-3 font-serif text-3xl tracking-[-0.02em] sm:text-[40px]">
                  Measured from the master account, not a spreadsheet
                </h2>
                <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
                  These numbers are reconstructed from the signals the master broadcasts — every
                  entry paired with its close. If there is no history yet, we say so instead of
                  inventing a curve.
                </p>

                <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: 'Win rate', value: hasTrackRecord ? formatPercent(stats?.win_rate, 1) : '—' },
                    { label: 'Profit factor', value: hasTrackRecord ? formatNumber(stats?.profit_factor, 2) : '—' },
                    { label: 'Closed trades', value: hasTrackRecord ? String(stats?.total_trades ?? 0) : '—' },
                    {
                      label: 'Net P&L',
                      value: hasTrackRecord
                        ? formatMoney(stats?.net_profit, 'USD', { signed: true })
                        : '—',
                    },
                  ].map((item) => (
                    <div key={item.label} className="rounded-lg border border-border bg-surface p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted">{item.label}</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{item.value}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <LineChart className="h-4 w-4 text-gold" aria-hidden="true" />
                    <h3 className="text-sm font-semibold">Cumulative master P&amp;L</h3>
                  </div>
                  {hasTrackRecord ? (
                    <span className="flex items-center gap-1.5 text-[10px] text-muted">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" aria-hidden="true" />
                      live
                    </span>
                  ) : null}
                </div>

                <div className="mt-4">
                  {hasTrackRecord ? (
                    <EquityCurve data={equityCurve} />
                  ) : (
                    <div className="flex h-32 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-center">
                      <Timer className="h-5 w-5 text-muted" aria-hidden="true" />
                      <p className="text-xs font-medium">Collecting live track record</p>
                      <p className="max-w-[16rem] text-[10px] text-muted">
                        Statistics appear once the master has broadcast and closed its first trades.
                      </p>
                    </div>
                  )}
                </div>

                <p className="mt-4 flex items-center justify-between border-t border-border pt-3 text-[10px] text-muted">
                  <span>Last updated: {stats ? relativeTime(stats.updated_at) : 'awaiting data'}</span>
                  <span>{stats ? formatDateTime(stats.updated_at) : '—'}</span>
                </p>

                {hasTrackRecord ? (
                  <div className="mt-4">
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Recent closed master trades
                    </p>
                    <ul className="space-y-1.5">
                      {trades.slice(0, 5).map((trade, index) => (
                        <li
                          key={`${trade.closed_at ?? 'x'}-${index}`}
                          className="flex items-center justify-between rounded-md border border-border/70 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="flex items-center gap-2">
                            <span
                              className={
                                trade.side === 'BUY'
                                  ? 'rounded bg-success/10 px-1.5 py-0.5 text-[10px] font-semibold text-success'
                                  : 'rounded bg-danger/10 px-1.5 py-0.5 text-[10px] font-semibold text-danger'
                              }
                            >
                              {trade.side}
                            </span>
                            <span className="text-muted">{trade.symbol}</span>
                          </span>
                          <span
                            className={
                              (trade.net_profit ?? 0) >= 0
                                ? 'font-semibold tabular-nums text-success'
                                : 'font-semibold tabular-nums text-danger'
                            }
                          >
                            {formatMoney(trade.net_profit, 'USD', { signed: true })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="border-b border-border py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
                How it works
              </p>
              <h2 className="mt-3 font-serif text-3xl tracking-[-0.02em] sm:text-[40px]">
                Three steps, about four minutes
              </h2>
            </div>

            <ol className="mt-10 grid gap-5 md:grid-cols-3">
              {[
                {
                  step: '01',
                  title: 'Connect your MT5 account',
                  body: 'Enter your broker server, login and trading password. We verify the credentials live and detect your broker’s gold symbol automatically.',
                },
                {
                  step: '02',
                  title: 'Set your guardrails',
                  body: 'Choose risk per trade (0.25%–1.0%), trades per day, a daily profit target and a daily max loss. You stay in control of the downside.',
                },
                {
                  step: '03',
                  title: 'Switch the bot on',
                  body: 'Every master entry, breakeven, trail and close is mirrored on your account with your own position size. Pause any time from the dashboard.',
                },
              ].map((item) => (
                <li key={item.step} className="relative rounded-xl border border-border bg-surface p-6">
                  <span className="text-xs font-semibold tracking-[0.2em] text-gold">{item.step}</span>
                  <h3 className="mt-3 text-sm font-semibold">{item.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{item.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Journal teaser */}
        <section id="journal" className="border-b border-border py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
                  The Journal
                </p>
                <h2 className="mt-3 font-serif text-3xl tracking-[-0.02em] sm:text-[40px]">
                  Read the trader&apos;s mind, trade by trade.
                </h2>
                <p className="mt-3 max-w-xl text-sm leading-relaxed text-text-muted">
                  Every decision the bot makes is written up as a short diary entry, in the voice of a
                  human trader, generated from its own logs. Available to paying members.
                </p>
                <div className="mt-6">
                  <Button asChild>
                    <Link href="/signup">Unlock with a plan</Link>
                  </Button>
                </div>
              </div>
              <div className="rounded-2xl border border-border bg-surface p-6 shadow-card">
                <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-faint">
                  Preview · blurred
                </p>
                <h3 className="mt-2 font-serif text-lg tracking-[-0.02em] blur-sm select-none">
                  {journalTeaser?.headline ?? 'A recent journal entry'}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-text-muted blur-sm select-none">
                  {journalTeaser?.excerpt ??
                    'Written automatically from the bot\'s logged data. Journal of past activity, not financial advice.'}
                </p>
                <p className="mt-4 text-[10px] text-text-faint">
                  Written automatically from the bot&apos;s logged data. Journal of past activity, not
                  financial advice.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-b border-border py-16 sm:py-20">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">Pricing</p>
              <h2 className="mt-3 font-serif text-3xl tracking-[-0.02em] sm:text-[40px]">
                One flat fee. No performance cut.
              </h2>
              <p className="mt-3 text-sm text-muted">
                Cancel anytime. A subscription pays for cloud execution and support — never for
                trading signals you could not turn off.
              </p>
            </div>
            <div className="mt-10">
              <PricingSection />
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="py-16 sm:py-20">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">FAQ</p>
            <h2 className="mt-3 font-serif text-3xl tracking-[-0.02em] sm:text-[40px]">
              Questions traders actually ask
            </h2>
            <div className="mt-6">
              <FaqSection />
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="border-t border-border bg-surface/40 py-16">
          <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Put the strategy to work while you sleep
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm text-muted">
              Verify your account in minutes. Trade with limits you choose, and pause with one click.
            </p>
            <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button asChild size="lg">
                <Link href="/signup">
                  Create your account <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link href="/login">I already have an account</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter appName={appName} />
    </>
  )
}
