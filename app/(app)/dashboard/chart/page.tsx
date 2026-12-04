import type { Metadata } from 'next'
import Link from 'next/link'
import { AlertCircle, Lock, Link2, CandlestickChart } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { getEntitlements } from '@/lib/billing/entitlements'
import { BotChartClient } from '@/components/dashboard/bot-chart-client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { TradeView } from '@/components/dashboard/types'
import type { TradeRow } from '@/types/database'

export const metadata: Metadata = { title: 'Bot chart' }
export const dynamic = 'force-dynamic'

function toTradeView(trade: TradeRow): TradeView {
  return {
    id: trade.id,
    masterTicket: Number(trade.master_ticket),
    slaveTicket: trade.slave_ticket,
    symbol: trade.symbol,
    side: trade.side,
    lots: Number(trade.lots),
    entryPrice: trade.entry_price === null ? null : Number(trade.entry_price),
    currentSl: trade.current_sl === null ? null : Number(trade.current_sl),
    exitPrice: trade.exit_price === null ? null : Number(trade.exit_price),
    netProfit: trade.net_profit === null ? null : Number(trade.net_profit),
    openedAt: trade.opened_at,
    closedAt: trade.closed_at,
    status: trade.status,
  }
}

export default async function BotChartPage() {
  const viewer = await requireUser()
  const supabase = viewer.supabase

  const entitlements = getEntitlements(
    viewer.subscription
      ? { status: viewer.subscription.status, plan: viewer.subscription.plan }
      : null,
  )

  // Gate: only paying (active/trialing) users may see what the bot is doing.
  if (!entitlements.liveTrading) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Bot chart</h1>
          <p className="mt-1 text-xs text-muted">
            Live charts of the positions your bot takes.
          </p>
        </div>
        <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-gold/30 bg-gold-muted text-gold">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="max-w-md space-y-1">
            <p className="text-sm font-semibold">Unlock live bot charts</p>
            <p className="text-xs text-muted">
              Charts of the positions your bot takes are available on an active plan. Subscribe to
              watch every entry, exit and stop loss the bot executes — and to keep copying them to
              your own account.
            </p>
          </div>
          <Button asChild>
            <Link href="/dashboard/billing">
              Choose a plan <CandlestickChart className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </div>
    )
  }

  const [accountsResult, tradesResult] = await Promise.all([
    supabase.from('mt5_accounts_safe').select('*').order('created_at', { ascending: true }),
    supabase
      .from('trades')
      .select('*')
      .order('opened_at', { ascending: false })
      .limit(500),
  ])

  if (accountsResult.error) {
    return (
      <Alert variant="danger">
        <AlertCircle aria-hidden="true" />
        <AlertTitle>The database is not ready</AlertTitle>
        <AlertDescription className="space-y-2">
          <p>
            We could not read your accounts ({accountsResult.error.message}). Apply
            supabase/migrations/001_init.sql to your Supabase project and reload this page.
          </p>
          <Button asChild size="sm" variant="secondary">
            <Link href="/dashboard/connect">Go to connect</Link>
          </Button>
        </AlertDescription>
      </Alert>
    )
  }

  const accounts = accountsResult.data ?? []

  // Gate: a connected account is required to view bot activity.
  if (accounts.length === 0) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Bot chart</h1>
          <p className="mt-1 text-xs text-muted">Live charts of the positions your bot takes.</p>
        </div>
        <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-gold/30 bg-gold-muted text-gold">
            <Link2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="max-w-md space-y-1">
            <p className="text-sm font-semibold">Connect an MT5 account first</p>
            <p className="text-xs text-muted">
              Bot charts appear once an account is connected and verified. Your plan is active.
            </p>
          </div>
          <Button asChild>
            <Link href="/dashboard/connect">Connect an account</Link>
          </Button>
        </div>
      </div>
    )
  }

  const tradesByAccount = new Map<string, TradeView[]>()
  for (const trade of tradesResult.data ?? []) {
    const list = tradesByAccount.get(trade.account_id) ?? []
    list.push(toTradeView(trade))
    tradesByAccount.set(trade.account_id, list)
  }

  const accountViews = accounts.map((account) => ({
    id: account.id,
    login: account.login,
    brokerServer: account.broker_server,
    currency: account.account_currency,
    trades: tradesByAccount.get(account.id) ?? [],
  }))

  return <BotChartClient accounts={accountViews} />
}