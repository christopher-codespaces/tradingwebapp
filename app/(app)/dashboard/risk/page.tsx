import type { Metadata } from 'next'
import Link from 'next/link'
import { AlertCircle, ShieldAlert } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { DEFAULT_SESSION_PREFS, readSessionPrefs, type SessionPrefs } from '@/lib/preferences/store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { RiskClient, type RiskAccount } from '@/components/dashboard/risk-client'
import { todayUtc } from '@/lib/utils'

export const metadata: Metadata = { title: 'Risk & guardrails' }
export const dynamic = 'force-dynamic'

export default async function RiskPage() {
  const viewer = await requireUser()
  const supabase = viewer.supabase

  const [accountsResult, riskResult, dailyResult] = await Promise.all([
    supabase
      .from('mt5_accounts_safe')
      .select('id, login, broker_server, account_currency, is_bot_enabled, connection_status')
      .order('created_at', { ascending: true }),
    supabase.from('risk_settings').select('*'),
    supabase.from('daily_stats').select('*').eq('trade_date', todayUtc()),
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
  const riskByAccount = new Map((riskResult.data ?? []).map((risk) => [risk.account_id, risk]))
  const dailyByAccount = new Map((dailyResult.data ?? []).map((daily) => [daily.account_id, daily]))

  let admin: ReturnType<typeof createSupabaseAdminClient> | null = null
  try {
    admin = createSupabaseAdminClient()
  } catch {
    admin = null
  }

  const riskAccounts: RiskAccount[] = await Promise.all(
    accounts.map(async (account) => {
      const risk = riskByAccount.get(account.id)
      const daily = dailyByAccount.get(account.id)
      let session: SessionPrefs = DEFAULT_SESSION_PREFS
      if (admin) {
        session = await readSessionPrefs(admin, account.id)
      }

      return {
        id: account.id,
        login: account.login,
        brokerServer: account.broker_server,
        currency: account.account_currency,
        isBotEnabled: account.is_bot_enabled,
        connectionStatus: account.connection_status,
        riskPct: risk ? Number(risk.risk_per_trade_pct) : 0.75,
        maxTradesPerDay: risk ? Number(risk.max_trades_per_day) : 2,
        dailyProfitTarget: risk ? Number(risk.daily_profit_target) : 30,
        dailyMaxLoss: risk ? Number(risk.daily_max_loss) : 25,
        tradesUsed: daily ? Number(daily.trades_used) : 0,
        realizedPnl: daily ? Number(daily.realized_pnl) : 0,
        lockedOut: daily?.locked_out ?? false,
        lockReason: daily?.lock_reason ?? null,
        session,
      }
    }),
  )

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-gold" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight">Risk &amp; guardrails</h1>
        </div>
        <p className="mt-1 max-w-2xl text-xs text-muted">
          These limits are enforced server-side for every mirrored signal. Changes are saved to
          Supabase and apply to new entries immediately — open positions keep their stops.
        </p>
      </div>

      {riskAccounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full border border-gold/30 bg-gold-muted text-gold">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold">Connect an MT5 account first</p>
          <p className="max-w-sm text-xs text-muted">
            Risk guardrails are set per trading account. Connect one and they appear here.
          </p>
          <Button asChild className="mt-1">
            <Link href="/dashboard/connect">Connect an account</Link>
          </Button>
        </div>
      ) : (
        <RiskClient accounts={riskAccounts} />
      )}
    </div>
  )
}
