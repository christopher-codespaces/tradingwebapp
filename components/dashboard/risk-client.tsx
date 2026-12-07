'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Bot, CheckCircle2, Clock, Save } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { saveGuardrails } from '@/app/actions/preferences'
import { cn, formatMoney, formatPercent } from '@/lib/utils'
import type { SessionPrefs } from '@/lib/preferences/store'

export interface RiskAccount {
  id: string
  login: string
  brokerServer: string
  currency: string
  isBotEnabled: boolean
  connectionStatus: string
  riskPct: number
  maxTradesPerDay: number
  dailyProfitTarget: number
  dailyMaxLoss: number
  tradesUsed: number
  realizedPnl: number
  lockedOut: boolean
  lockReason: string | null
  session: SessionPrefs
}

const HOURS = Array.from({ length: 25 }, (_, hour) => hour)

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

function lockReasonText(reason: string | null): string {
  if (reason === 'daily_max_loss') return 'Daily max loss reached'
  if (reason === 'daily_profit_target') return 'Daily profit target reached'
  return 'Daily trade limit reached'
}

function AccountGuardrails({ account }: { account: RiskAccount }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  const [riskPct, setRiskPct] = useState(account.riskPct)
  const [maxTrades, setMaxTrades] = useState(account.maxTradesPerDay)
  const [profitTarget, setProfitTarget] = useState(String(account.dailyProfitTarget))
  const [maxLoss, setMaxLoss] = useState(String(account.dailyMaxLoss))
  const [sessionEnabled, setSessionEnabled] = useState(account.session.enabled)
  const [startHour, setStartHour] = useState(account.session.startHour)
  const [endHour, setEndHour] = useState(account.session.endHour)

  const dirty =
    riskPct !== account.riskPct ||
    maxTrades !== account.maxTradesPerDay ||
    Number(profitTarget) !== account.dailyProfitTarget ||
    Number(maxLoss) !== account.dailyMaxLoss ||
    sessionEnabled !== account.session.enabled ||
    startHour !== account.session.startHour ||
    endHour !== account.session.endHour

  const save = () => {
    startTransition(async () => {
      const result = await saveGuardrails({
        accountId: account.id,
        riskPct,
        maxTradesPerDay: maxTrades,
        dailyProfitTarget: Number(profitTarget),
        dailyMaxLoss: Number(maxLoss),
        session: { enabled: sessionEnabled, startHour, endHour },
      })
      if (!result.ok) {
        toast.error(result.error ?? 'Could not save guardrails')
        return
      }
      toast.success('Guardrails saved')
      router.refresh()
    })
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">
              #{account.login} · {account.brokerServer}
            </h2>
            {account.isBotEnabled ? (
              <Badge variant="success">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" aria-hidden="true" />
                Bot running
              </Badge>
            ) : (
              <Badge variant="muted">Bot paused</Badge>
            )}
            {account.lockedOut && <Badge variant="danger">Locked out</Badge>}
          </div>
          <p className="mt-1 text-[11px] text-muted">
            {account.currency} · {account.tradesUsed} / {maxTrades} trades used today ·{' '}
            {formatMoney(account.realizedPnl, account.currency, { signed: true })} realized
          </p>
        </div>
        <Button size="sm" onClick={save} loading={pending} disabled={!dirty}>
          <Save aria-hidden="true" /> Save changes
        </Button>
      </div>

      {account.lockedOut && (
        <div className="mt-3 rounded-lg border border-danger/30 bg-danger/5 p-2.5 text-[11px] text-danger">
          {lockReasonText(account.lockReason)} — new entries are blocked until the next trading day.
          Open positions still receive trail, breakeven and close signals.
        </div>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor={`risk-${account.id}`}>Risk per trade</Label>
            <span className="text-xs font-semibold tabular-nums text-gold-ink">
              {formatPercent(riskPct, 2)}
            </span>
          </div>
          <Slider
            id={`risk-${account.id}`}
            min={0.25}
            max={1}
            step={0.05}
            value={[riskPct]}
            onValueChange={(values) => setRiskPct(values[0] ?? riskPct)}
            aria-label="Risk per trade percentage"
          />
          <div className="flex justify-between text-[10px] text-muted">
            <span>0.25%</span>
            <span>1.00%</span>
          </div>
          <p className="text-[11px] leading-relaxed text-muted">
            Position size = equity × risk ÷ stop distance. The bot never widens a stop to fit a
            bigger size.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`trades-${account.id}`}>Max trades per day</Label>
          <Select
            id={`trades-${account.id}`}
            value={String(maxTrades)}
            onChange={(event) => setMaxTrades(Number(event.target.value))}
          >
            {[1, 2, 3].map((count) => (
              <option key={count} value={count}>
                {count} trade{count === 1 ? '' : 's'} per day
              </option>
            ))}
          </Select>
          <p className="text-[11px] leading-relaxed text-muted">
            Once the limit is used, no new entries are taken until the next trading day.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`target-${account.id}`}>
            Daily profit target lockout ({account.currency})
          </Label>
          <Input
            id={`target-${account.id}`}
            type="number"
            min={0}
            step="1"
            inputMode="decimal"
            value={profitTarget}
            onChange={(event) => setProfitTarget(event.target.value)}
          />
          <p className="text-[11px] leading-relaxed text-muted">
            Bank the day when realized P&amp;L reaches this amount. Set 0 to disable.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`loss-${account.id}`}>
            Daily max loss circuit breaker ({account.currency})
          </Label>
          <Input
            id={`loss-${account.id}`}
            type="number"
            min={0}
            step="1"
            inputMode="decimal"
            value={maxLoss}
            onChange={(event) => setMaxLoss(event.target.value)}
          />
          <p className="text-[11px] leading-relaxed text-muted">
            Entries stop the moment the day is down this much. Set 0 to disable.
          </p>
        </div>
      </div>

      <div className="mt-5 rounded-lg border border-border bg-surface-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <Clock className="mt-0.5 h-4 w-4 text-gold" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold">Session filter</p>
              <p className="text-[11px] text-muted">
                Only take new entries inside this window (broker/server time).
              </p>
            </div>
          </div>
          <Switch
            checked={sessionEnabled}
            onCheckedChange={setSessionEnabled}
            aria-label="Enable session filter"
          />
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`start-${account.id}`}>Session start</Label>
            <Select
              id={`start-${account.id}`}
              value={String(startHour)}
              disabled={!sessionEnabled}
              onChange={(event) => setStartHour(Number(event.target.value))}
            >
              {HOURS.slice(0, 24).map((hour) => (
                <option key={hour} value={hour}>
                  {hourLabel(hour)}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`end-${account.id}`}>Session end</Label>
            <Select
              id={`end-${account.id}`}
              value={String(endHour)}
              disabled={!sessionEnabled}
              onChange={(event) => setEndHour(Number(event.target.value))}
            >
              {HOURS.slice(1).map((hour) => (
                <option key={hour} value={hour}>
                  {hourLabel(hour)}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted">
          <CheckCircle2 className={cn('h-3 w-3', sessionEnabled ? 'text-success' : 'text-muted')} aria-hidden="true" />
          {sessionEnabled
            ? `Active ${hourLabel(startHour)} – ${hourLabel(endHour)} · outside these hours the bot waits.`
            : 'Disabled — the bot may enter at any hour the strategy allows.'}
        </p>
      </div>
    </div>
  )
}

export function RiskClient({ accounts }: { accounts: RiskAccount[] }) {
  return (
    <div className="space-y-4">
      {accounts.map((account) => (
        <AccountGuardrails key={account.id} account={account} />
      ))}
      <p className="flex items-center gap-1.5 text-[10px] text-muted">
        <Bot className="h-3 w-3" aria-hidden="true" />
        Guardrails are reloaded server-side for every signal. They cannot be bypassed from the
        browser.
      </p>
    </div>
  )
}
