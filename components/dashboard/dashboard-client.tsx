'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  AlertTriangle,
  ArrowUpRight,
  Activity,
  Bot,
  CircleDollarSign,
  Lock,
  Pause,
  Play,
  Plus,
  ShieldAlert,
  Wallet,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Select } from '@/components/ui/select'
import { setBotEnabled } from '@/app/actions/bot'
import { TradesTable } from './trades-table'
import { RealtimeRefresh } from './realtime-refresh'
import { cn, formatMoney, formatNumber, formatPercent, relativeTime } from '@/lib/utils'
import type { AccountView, DashboardView } from './types'

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'default',
}: {
  label: string
  value: string
  hint?: string
  icon: typeof Wallet
  tone?: 'default' | 'success' | 'danger' | 'gold'
}) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</p>
        <Icon
          className={cn(
            'h-3.5 w-3.5',
            tone === 'success'
              ? 'text-success'
              : tone === 'danger'
                ? 'text-danger'
                : tone === 'gold'
                  ? 'text-gold'
                  : 'text-muted',
          )}
          aria-hidden="true"
        />
      </div>
      <p
        className={cn(
          'mt-2 text-xl font-semibold tabular-nums',
          tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : 'text-foreground',
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[10px] text-muted">{hint}</p>}
    </div>
  )
}

function statusBadge(status: AccountView['connectionStatus']) {
  switch (status) {
    case 'connected':
      return <Badge variant="success">Connected</Badge>
    case 'paused':
      return <Badge variant="warning">Paused</Badge>
    case 'error':
      return <Badge variant="danger">Error</Badge>
    default:
      return <Badge variant="muted">Disconnected</Badge>
  }
}

export function DashboardClient({ view }: { view: DashboardView }) {
  const router = useRouter()
  const [selectedId, setSelectedId] = useState(view.accounts[0]?.id ?? null)
  const [pending, startTransition] = useTransition()
  const [confirmPause, setConfirmPause] = useState(false)

  const account = view.accounts.find((candidate) => candidate.id === selectedId) ?? view.accounts[0]

  const applyToggle = (nextEnabled: boolean) => {
    if (!account) return
    startTransition(async () => {
      const result = await setBotEnabled({ accountId: account.id, enabled: nextEnabled })
      if (!result.ok) {
        toast.error(result.error ?? 'Could not update the bot')
        return
      }
      toast.success(nextEnabled ? 'Bot started — mirroring is live' : 'Bot paused')
      router.refresh()
    })
  }

  const handleToggle = () => {
    if (!account) return
    if (account.isBotEnabled && account.openPositions > 0) {
      setConfirmPause(true)
      return
    }
    applyToggle(!account.isBotEnabled)
  }

  if (!account) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-xs text-muted">Connect a MetaTrader 5 account to start mirroring.</p>
        </div>
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full border border-gold/30 bg-gold-muted text-gold">
            <Plus className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold">No MT5 account connected yet</p>
          <p className="max-w-sm text-xs text-muted">
            Add your broker server, login and trading password. We verify the connection live before
            anything is saved.
          </p>
          <Button asChild className="mt-1">
            <Link href="/dashboard/connect">Connect an account</Link>
          </Button>
        </div>
      </div>
    )
  }

  const dailyTone = account.lockedOut ? 'danger' : account.realizedPnl >= 0 ? 'success' : 'danger'

  return (
    <div className="space-y-5">
      <RealtimeRefresh accountIds={view.accounts.map((item) => item.id)} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
            {statusBadge(account.connectionStatus)}
            {account.isBotEnabled ? (
              <Badge variant="success">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" aria-hidden="true" />
                Bot running
              </Badge>
            ) : (
              <Badge variant="muted">Bot paused</Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">
            {account.brokerServer} · #{account.login} · {account.currency} · verified{' '}
            {relativeTime(account.lastVerifiedAt)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {view.accounts.length > 1 && (
            <Select
              aria-label="Select account"
              value={account.id}
              onChange={(event) => setSelectedId(event.target.value)}
              className="w-48"
            >
              {view.accounts.map((item) => (
                <option key={item.id} value={item.id}>
                  #{item.login} · {item.brokerServer}
                </option>
              ))}
            </Select>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/connect">
              <Plus aria-hidden="true" />
              Add account
            </Link>
          </Button>
        </div>
      </div>

      {view.killSwitch && (
        <Alert variant="danger">
          <ShieldAlert aria-hidden="true" />
          <AlertTitle>Global trading pause is active</AlertTitle>
          <AlertDescription>
            New entries are halted for every account by the operator. Existing positions continue to
            be protected by their stop losses and will still be closed by the master.
          </AlertDescription>
        </Alert>
      )}

      {!view.liveTrading && (
        <Alert variant="warning">
          <Lock aria-hidden="true" />
          <AlertTitle>Live trading is locked</AlertTitle>
          <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {view.entitlementReason ??
                'Your subscription is not active. Existing positions are still managed.'}
            </span>
            <Button asChild size="sm" variant="secondary">
              <Link href="/dashboard/billing">
                Choose a plan <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {account.lockedOut && (
        <Alert variant="danger">
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>Daily lockout active</AlertTitle>
          <AlertDescription>
            {account.lockReason === 'daily_max_loss'
              ? 'Your daily maximum loss was reached. New entries are blocked until the next trading day.'
              : account.lockReason === 'daily_profit_target'
                ? 'Your daily profit target was reached. New entries are blocked until the next trading day.'
                : 'Your daily trade limit was reached. New entries are blocked until the next trading day.'}{' '}
            Open positions still receive trail, breakeven and close signals.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label="Balance"
          value={formatMoney(account.balance, account.currency)}
          hint={account.balance === null ? 'Not synced yet' : undefined}
          icon={Wallet}
        />
        <StatCard
          label="Equity"
          value={formatMoney(account.equity, account.currency)}
          hint={account.equity === null ? 'Not synced yet' : undefined}
          icon={CircleDollarSign}
          tone="gold"
        />
        <StatCard
          label="Floating P&L"
          value={formatMoney(account.floatingPnl, account.currency, { signed: true })}
          icon={Activity}
          tone={(account.floatingPnl ?? 0) >= 0 ? 'success' : 'danger'}
        />
        <StatCard
          label="Daily realized P&L"
          value={formatMoney(account.realizedPnl, account.currency, { signed: true })}
          hint={`Target ${formatMoney(account.dailyProfitTarget, account.currency)} · Max loss ${formatMoney(account.dailyMaxLoss, account.currency)}`}
          icon={CircleDollarSign}
          tone={dailyTone}
        />
        <StatCard
          label="Daily trades used"
          value={`${account.tradesUsed} / ${account.maxTradesPerDay}`}
          hint={`Risk ${formatPercent(account.riskPct, 2)} per trade`}
          icon={Bot}
          tone={account.tradesUsed >= account.maxTradesPerDay ? 'danger' : 'default'}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Bot control</h2>
              <p className="mt-1 text-xs text-muted">
                {account.isBotEnabled
                  ? 'GoldM1Scalper is mirroring to this account 24/7.'
                  : 'Signals are received but not executed while paused.'}
              </p>
            </div>
            <span
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-full border',
                account.isBotEnabled
                  ? 'border-success/30 bg-success/10 text-success'
                  : 'border-border bg-surface-2 text-muted',
              )}
              aria-hidden="true"
            >
              <Bot className="h-4 w-4" />
            </span>
          </div>

          <Button
            type="button"
            size="lg"
            variant={account.isBotEnabled ? 'outline' : 'default'}
            className="mt-4 w-full"
            onClick={handleToggle}
            loading={pending}
            disabled={!view.liveTrading && !account.isBotEnabled}
            aria-pressed={account.isBotEnabled}
          >
            {account.isBotEnabled ? (
              <>
                <Pause aria-hidden="true" /> Pause bot
              </>
            ) : (
              <>
                <Play aria-hidden="true" /> Start bot
              </>
            )}
          </Button>

          {!view.liveTrading && !account.isBotEnabled ? (
            <p className="mt-2 text-center text-[11px] text-muted">
              <Link href="/dashboard/billing" className="font-medium text-gold hover:underline">
                Upgrade your plan
              </Link>{' '}
              to enable live execution.
            </p>
          ) : (
            <p className="mt-2 text-center text-[11px] text-muted">
              {account.openPositions > 0
                ? `${account.openPositions} open position${account.openPositions === 1 ? '' : 's'} remain protected while paused.`
                : 'Pausing stops new entries immediately.'}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-border bg-surface p-5">
          <h2 className="text-sm font-semibold">Risk guardrails</h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-muted">Risk per trade</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">
                {formatPercent(account.riskPct, 2)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Max trades / day</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">{account.maxTradesPerDay}</dd>
            </div>
            <div>
              <dt className="text-muted">Daily profit target</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">
                {formatMoney(account.dailyProfitTarget, account.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Daily max loss</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">
                {formatMoney(account.dailyMaxLoss, account.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Open positions</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">{account.openPositions}</dd>
            </div>
            <div>
              <dt className="text-muted">Symbol</dt>
              <dd className="mt-0.5 font-semibold">{account.symbolOverride ?? 'XAUUSD (auto)'}</dd>
            </div>
          </dl>
          <p className="mt-3 border-t border-border pt-3 text-[11px] leading-relaxed text-muted">
            Guardrails are enforced on the server for every signal. They cannot be bypassed from the
            browser.
          </p>
        </div>
      </div>

      <TradesTable trades={account.trades} currency={account.currency} />

      <Dialog open={confirmPause} onOpenChange={setConfirmPause}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pause with open positions?</DialogTitle>
            <DialogDescription>
              You have {account.openPositions} open position
              {account.openPositions === 1 ? '' : 's'}. Pausing blocks new entries, but the master
              will still send trail, breakeven and close signals — and your stop losses stay in
              place.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmPause(false)}>
              Keep running
            </Button>
            <Button
              variant="destructive"
              loading={pending}
              onClick={() => {
                setConfirmPause(false)
                applyToggle(false)
              }}
            >
              Pause bot
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <p className="text-center text-[10px] text-muted">
        Numbers update automatically via Supabase Realtime. Snapshot reconciled{' '}
        {formatNumber(account.tradesUsed, 0)} trades today.
      </p>
    </div>
  )
}
