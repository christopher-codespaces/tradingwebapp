import type { Metadata } from 'next'
import Link from 'next/link'
import { AlertCircle, Link2 } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { getEntitlements } from '@/lib/billing/entitlements'
import { ConnectWizard } from '@/components/connect/connect-wizard'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { maskLogin } from '@/lib/utils'

export const metadata: Metadata = { title: 'Connect account' }
export const dynamic = 'force-dynamic'

export default async function ConnectPage() {
  const viewer = await requireUser()
  const { data: accounts, error } = await viewer.supabase
    .from('mt5_accounts_safe')
    .select('id, login, broker_server, account_currency, connection_status, is_bot_enabled')
    .order('created_at', { ascending: true })

  const entitlements = getEntitlements(
    viewer.subscription
      ? { status: viewer.subscription.status, plan: viewer.subscription.plan }
      : null,
  )

  const connected = accounts ?? []
  const allowed = entitlements.liveTrading ? entitlements.maxLiveAccounts : 1
  const atLimit = connected.length >= allowed

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Connect your MT5 account</h1>
        <p className="mt-1 text-xs text-muted">
          Any MetaTrader 5 broker. Verification happens live — nothing is saved until it passes.
        </p>
      </div>

      {error && (
        <Alert variant="danger">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>Database not ready</AlertTitle>
          <AlertDescription>
            {error.message}. Apply the migration in supabase/migrations before connecting accounts.
          </AlertDescription>
        </Alert>
      )}

      {connected.length > 0 && (
        <div className="rounded-xl border border-border bg-surface p-4">
          <h2 className="text-sm font-semibold">Connected accounts</h2>
          <ul className="mt-3 divide-y divide-border">
            {connected.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface-2 text-muted">
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-xs font-medium">
                      {account.broker_server} · #{maskLogin(account.login)}
                    </p>
                    <p className="text-[10px] text-muted">{account.account_currency}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {account.is_bot_enabled && <Badge variant="success">Bot running</Badge>}
                  <Badge
                    variant={
                      account.connection_status === 'connected'
                        ? 'success'
                        : account.connection_status === 'error'
                          ? 'danger'
                          : 'muted'
                    }
                  >
                    {account.connection_status}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {atLimit ? (
        <Alert variant="warning">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>Account limit reached</AlertTitle>
          <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {allowed === 1
                ? 'The Starter plan includes one live account. Upgrade to Pro for unlimited accounts.'
                : 'You have reached the account limit for your plan.'}
            </span>
            <Button asChild size="sm" variant="secondary">
              <Link href="/dashboard/billing">View plans</Link>
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <ConnectWizard liveTrading={entitlements.liveTrading} />
      )}

      <div className="rounded-xl border border-border bg-surface/60 p-4 text-[11px] leading-relaxed text-muted">
        <p className="mb-1 font-semibold text-foreground">Before you connect</p>
        <ul className="list-inside list-disc space-y-1">
          <li>Use the master (trading) password, not the investor password.</li>
          <li>Make sure automated trading is permitted on the account by your broker.</li>
          <li>
            The bot mirrors XAUUSD only. If your broker names gold differently, we detect it — or
            set an override in step 3.
          </li>
          <li>You can pause the bot at any time from the dashboard.</li>
        </ul>
      </div>
    </div>
  )
}
