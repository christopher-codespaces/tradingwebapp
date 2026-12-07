import type { Metadata } from 'next'
import Link from 'next/link'
import { AlertCircle, History } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { TradesHistoryClient, type TradeHistoryRow } from '@/components/dashboard/trades-history-client'
import { BotTradesWorkspace } from '@/components/bots/bot-trades-workspace'
import { botTabs } from '@/lib/bots/catalog'
import { readBotTrades } from '@/lib/bots/trades'
import type { TradeRow } from '@/types/database'

export const metadata: Metadata = { title: 'Trade history' }
export const dynamic = 'force-dynamic'

function toHistoryRow(trade: TradeRow, accountLogin: string, currency: string): TradeHistoryRow {
  return {
    id: trade.id,
    accountId: trade.account_id,
    accountLogin,
    currency,
    ticket: trade.slave_ticket ?? String(trade.master_ticket),
    masterTicket: Number(trade.master_ticket),
    symbol: trade.symbol,
    side: trade.side,
    lots: Number(trade.lots),
    entryPrice: trade.entry_price === null ? null : Number(trade.entry_price),
    currentSl: trade.current_sl === null ? null : Number(trade.current_sl),
    exitPrice: trade.exit_price === null ? null : Number(trade.exit_price),
    netProfit: trade.net_profit === null ? null : Number(trade.net_profit),
    status: trade.status,
    openedAt: trade.opened_at,
    closedAt: trade.closed_at,
  }
}

export default async function TradeHistoryPage() {
  const viewer = await requireUser()
  const supabase = viewer.supabase

  // Admins get the multi-bot history (both bots, switchable). Members keep the
  // mirrored-executions view below.
  if (viewer.profile.role === 'admin') {
    const admin = createSupabaseAdminClient()
    const [masterTrades, apexTrades] = await Promise.all([
      readBotTrades(admin, 'goldm1_master'),
      readBotTrades(admin, 'apex_ema50_v29'),
    ])

    return (
      <div className="space-y-5">
        <BotTradesWorkspace
          tabs={botTabs()}
          history={{ goldm1_master: masterTrades, apex_ema50_v29: apexTrades }}
        />
      </div>
    )
  }

  const [accountsResult, tradesResult] = await Promise.all([
    supabase
      .from('mt5_accounts_safe')
      .select('id, login, broker_server, account_currency')
      .order('created_at', { ascending: true }),
    supabase.from('trades').select('*').order('opened_at', { ascending: false }).limit(500),
  ])

  if (accountsResult.error) {
    return (
      <Alert variant="danger">
        <AlertCircle aria-hidden="true" />
        <AlertTitle>The database is not ready</AlertTitle>
        <AlertDescription className="space-y-2">
          <p>
            We could not read your accounts ({accountsResult.error.message}). Apply the migration in
            supabase/migrations and reload this page.
          </p>
          <Button asChild size="sm" variant="secondary">
            <Link href="/dashboard/connect">Go to connect</Link>
          </Button>
        </AlertDescription>
      </Alert>
    )
  }

  const accounts = accountsResult.data ?? []
  const accountById = new Map(accounts.map((account) => [account.id, account]))

  const trades: TradeHistoryRow[] = (tradesResult.data ?? []).map((trade) => {
    const account = accountById.get(trade.account_id)
    return toHistoryRow(trade, account?.login ?? '—', account?.account_currency ?? 'USD')
  })

  // Admins already got the multi-bot history above; members see their own
  // mirrored executions and no admin-only status feed.
  const events: never[] = []

  const openCount = trades.filter((trade) => trade.status === 'open').length

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-gold" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight">Trade history</h1>
          </div>
          <p className="mt-1 text-xs text-muted">
            Every mirrored execution with its entry, live stop loss, exit and net result — plus the
            master bot&apos;s live status events.
          </p>
        </div>
        <div className="flex gap-2 text-[11px] text-muted">
          <span className="rounded-md border border-border bg-surface px-2.5 py-1">
            {trades.length} total
          </span>
          <span className="rounded-md border border-border bg-surface px-2.5 py-1">
            {openCount} open
          </span>
        </div>
      </div>

      <TradesHistoryClient accounts={accounts} trades={trades} events={events} />
    </div>
  )
}
