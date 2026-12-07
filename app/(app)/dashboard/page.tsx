import type { Metadata } from 'next'
import Link from 'next/link'
import { AlertCircle } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { getViewerEntitlements } from '@/lib/billing/entitlements'
import { DashboardClient } from '@/components/dashboard/dashboard-client'
import { MasterMonitorView } from '@/components/monitor/master-monitor-view'
import { loadMasterMonitor } from '@/lib/monitor/load'
import type { MasterMonitorPayload } from '@/lib/monitor/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { todayUtc } from '@/lib/utils'
import type { AccountView, TradeView } from '@/components/dashboard/types'
import type { TradeRow } from '@/types/database'

export const metadata: Metadata = { title: 'Dashboard' }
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

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ paid?: string }>
}) {
  const viewer = await requireUser()
  const params = await searchParams
  const supabase = viewer.supabase

  const [accountsResult, riskResult, dailyResult, tradesResult] = await Promise.all([
    supabase.from('mt5_accounts_safe').select('*').order('created_at', { ascending: true }),
    supabase.from('risk_settings').select('*'),
    supabase.from('daily_stats').select('*').eq('trade_date', todayUtc()),
    supabase
      .from('trades')
      .select('*')
      .order('opened_at', { ascending: false })
      .limit(200),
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
  const riskById = new Map((riskResult.data ?? []).map((risk) => [risk.account_id, risk]))
  const dailyById = new Map((dailyResult.data ?? []).map((daily) => [daily.account_id, daily]))

  const tradesByAccount = new Map<string, TradeView[]>()
  for (const trade of tradesResult.data ?? []) {
    const list = tradesByAccount.get(trade.account_id) ?? []
    list.push(toTradeView(trade))
    tradesByAccount.set(trade.account_id, list)
  }

  const accountViews: AccountView[] = accounts.map((account) => {
    const risk = riskById.get(account.id)
    const daily = dailyById.get(account.id)
    const trades = tradesByAccount.get(account.id) ?? []

    return {
      id: account.id,
      login: account.login,
      brokerServer: account.broker_server,
      currency: account.account_currency,
      connectionStatus: account.connection_status,
      isBotEnabled: account.is_bot_enabled,
      balance: account.balance === null ? null : Number(account.balance),
      equity: account.equity === null ? null : Number(account.equity),
      floatingPnl: account.floating_pnl === null ? null : Number(account.floating_pnl),
      lastVerifiedAt: account.last_verified_at,
      symbolOverride: account.symbol_override,
      riskPct: risk ? Number(risk.risk_per_trade_pct) : 0.75,
      maxTradesPerDay: risk ? Number(risk.max_trades_per_day) : 2,
      dailyProfitTarget: risk ? Number(risk.daily_profit_target) : 30,
      dailyMaxLoss: risk ? Number(risk.daily_max_loss) : 25,
      tradesUsed: daily ? Number(daily.trades_used) : 0,
      realizedPnl: daily ? Number(daily.realized_pnl) : 0,
      lockedOut: daily?.locked_out ?? false,
      lockReason: daily?.lock_reason ?? null,
      openPositions: trades.filter((trade) => trade.status === 'open').length,
      trades,
    }
  })

  const entitlements = getViewerEntitlements(viewer)

  let killSwitch = false
  let masterMonitor: MasterMonitorPayload | null = null
  try {
    const admin = createSupabaseAdminClient()
    const { data } = await admin
      .from('system_flags')
      .select('value')
      .eq('key', 'global_kill_switch')
      .maybeSingle()
    const value = data?.value
    killSwitch =
      typeof value === 'boolean'
        ? value
        : Boolean(
            value && typeof value === 'object' && !Array.isArray(value)
              ? (value as { enabled?: unknown }).enabled
              : false,
          )

    // Admin/monitor accounts get the live master pulse right on the overview.
    if (viewer.profile.role === 'admin') {
      masterMonitor = await loadMasterMonitor(admin)
    }
  } catch {
    killSwitch = false
  }

  const showPaid = params.paid === '1'

  return (
    <div className="space-y-4">
      {showPaid && (
        <div
          className="rounded-lg border border-success/30 bg-success/10 p-3 text-xs text-success"
          role="status"
        >
          Payment received. Account: {viewer.email} · Status: {viewer.subscription?.status ?? 'none'} · Plan: {viewer.subscription?.plan ?? 'starter'}. {viewer.subscription?.status === 'active' || viewer.subscription?.status === 'trialing' ? 'Live trading is unlocked.' : 'Live trading is still locked — please contact support.'}
        </div>
      )}
      {masterMonitor && <MasterMonitorView initial={masterMonitor} variant="compact" />}
      <DashboardClient
      view={{
        accounts: accountViews,
        liveTrading: entitlements.liveTrading,
        entitlementReason: entitlements.reason,
        killSwitch,
        plan: viewer.subscription?.plan ?? 'starter',
        status: viewer.subscription?.status ?? 'none',
      }}
    />
    </div>
  )
}
