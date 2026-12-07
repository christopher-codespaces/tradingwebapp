'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Bot, Clock, Percent, Radio } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  BOT_STATE_DESCRIPTIONS,
  BOT_STATE_LABELS,
  type BotId,
  type BotState,
  type MasterMonitorPayload,
  type MasterMonitorStatus,
} from '@/lib/monitor/types'
import { getBot } from '@/lib/bots/catalog'
import { BotVisionChart } from './bot-vision-chart'
import { cn, formatDateTime, formatMoney, formatPercent, formatNumber } from '@/lib/utils'

const POLL_MS = 10_000
/** Three missed one-minute pulses means the EA is no longer reporting. */
const OFFLINE_AFTER_SECONDS = 120

interface Tone {
  dot: string
  ring: string
  border: string
  surface: string
  text: string
}

const STATE_TONES: Record<BotState, Tone> = {
  SCANNING: {
    dot: 'bg-success',
    ring: 'bg-success/40',
    border: 'border-success/35',
    surface: 'bg-success/5',
    text: 'text-success',
  },
  IN_TRADE: {
    dot: 'bg-gold',
    ring: 'bg-gold/40',
    border: 'border-gold/40',
    surface: 'bg-gold-muted',
    text: 'text-gold-ink',
  },
  DAILY_LOCKED: {
    dot: 'bg-warning',
    ring: 'bg-warning/40',
    border: 'border-warning/40',
    surface: 'bg-warning/5',
    text: 'text-warning',
  },
  OUTSIDE_SESSION: {
    dot: 'bg-[#9AA3AF]',
    ring: 'bg-[#9AA3AF]/30',
    border: 'border-border',
    surface: 'bg-surface-2',
    text: 'text-muted',
  },
  WAITING_FOR_MARKET: {
    dot: 'bg-gold',
    ring: 'bg-gold/30',
    border: 'border-border',
    surface: 'bg-surface-2',
    text: 'text-muted',
  },
}

const STALE_TONE: Tone = {
  dot: 'bg-danger',
  ring: 'bg-danger/30',
  border: 'border-danger/40',
  surface: 'bg-danger/5',
  text: 'text-danger',
}

function eventBadgeVariant(event: string) {
  switch (event) {
    case 'ENTRY':
      return 'gold' as const
    case 'CLOSE':
    case 'TRADE_CLOSED':
      return 'outline' as const
    case 'BREAKEVEN':
    case 'TRAIL_SL':
      return 'success' as const
    case 'ORDER_ARMED':
      return 'warning' as const
    default:
      return 'muted' as const
  }
}

function ageSeconds(heartbeatAt: string | null, now: number | null): number | null {
  if (!heartbeatAt || now === null) return null
  const at = new Date(heartbeatAt).getTime()
  if (Number.isNaN(at)) return null
  return Math.max(0, Math.round((now - at) / 1000))
}

function formatAge(seconds: number | null): string {
  if (seconds === null) return 'waiting for first pulse'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s ago`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m ago`
}

function Stat({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string
  value: string
  hint?: string
  tone?: 'default' | 'success' | 'danger' | 'gold'
}) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</p>
      <p
        className={cn(
          'mt-2 text-xl font-semibold tabular-nums',
          tone === 'success'
            ? 'text-success'
            : tone === 'danger'
              ? 'text-danger'
              : tone === 'gold'
                ? 'text-gold-ink'
                : 'text-foreground',
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[10px] text-muted">{hint}</p>}
    </div>
  )
}

function StatusBanner({
  status,
  now,
  compact,
}: {
  status: MasterMonitorStatus | null
  now: number | null
  compact: boolean
}) {
  if (!status) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-surface p-5">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-muted" aria-hidden="true" />
          <p className="text-sm font-semibold">Waiting for the first heartbeat</p>
        </div>
        <p className="mt-1 text-xs text-muted">
          The AWS master has not reported yet. Attach GoldM1Scalper_CloudMaster with a valid
          webhook URL and secret; the first pulse arrives on the next M1 close.
        </p>
      </div>
    )
  }

  const age = ageSeconds(status.heartbeatAt, now)
  const waiting = status.state === 'WAITING_FOR_MARKET'
  const online = age !== null && age <= OFFLINE_AFTER_SECONDS
  const tone = waiting ? STATE_TONES.WAITING_FOR_MARKET : online ? STATE_TONES[status.state] : STALE_TONE
  const pulsing = online && (status.state === 'SCANNING' || status.state === 'IN_TRADE')

  return (
    <div className={cn('rounded-2xl border p-5', tone.border, tone.surface)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="relative mt-1 flex h-3 w-3 shrink-0 items-center justify-center">
            {pulsing && (
              <span
                className={cn('absolute inline-flex h-3 w-3 animate-ping rounded-full', tone.ring)}
                aria-hidden="true"
              />
            )}
            <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', tone.dot)} aria-hidden="true" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className={cn('text-sm font-semibold', tone.text)}>
                {waiting
                  ? BOT_STATE_LABELS.WAITING_FOR_MARKET
                  : online
                    ? BOT_STATE_LABELS[status.state]
                    : 'No signal from master'}
              </p>
              {status.accountNumber && (
                <Badge variant="outline">#{status.accountNumber}</Badge>
              )}
              {status.openPositions > 0 && (
                <Badge variant="gold">
                  {status.openPositions} open position{status.openPositions === 1 ? '' : 's'}
                </Badge>
              )}
            </div>
            <p className="mt-1 max-w-2xl text-sm text-foreground">
              {waiting
                ? status.reason
                : online
                  ? status.reason
                  : `The EA has not reported for ${formatAge(age)}. Check MetaTrader on the AWS instance and the webhook URL.`}
            </p>
            {!compact && (
              <p className="mt-1 text-[11px] text-muted">
                {BOT_STATE_DESCRIPTIONS[status.state]}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
          <span className="flex items-center gap-1.5 text-[11px] text-muted">
            <Clock className="h-3 w-3" aria-hidden="true" />
            Last updated {formatAge(age)}
          </span>
          {status.heartbeatAt && (
            <span className="text-[10px] text-muted">{formatDateTime(status.heartbeatAt)}</span>
          )}
        </div>
      </div>
    </div>
  )
}

export function MasterMonitorView({
  initial,
  variant = 'full',
  botId = initial.botId,
}: {
  initial: MasterMonitorPayload
  variant?: 'full' | 'compact'
  botId?: BotId
}) {
  const bot = getBot(botId)
  const showChart = botId === 'goldm1_master'
  const [payload, setPayload] = useState<MasterMonitorPayload>(initial)
  const [now, setNow] = useState<number | null>(null)
  const [authError, setAuthError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const failures = useRef(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    setNow(Date.now())
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])

  useEffect(() => {
    let cancelled = false

    /**
     * Silent retry: a dropped poll or a dev-server reload must never paint a red
     * banner. Only a real authorisation loss is surfaced, and a sustained outage
     * is reported as a muted "reconnecting" line while the last snapshot stays
     * on screen.
     */
    const load = async (attempt = 1): Promise<void> => {
      try {
        const response = await fetch(`/api/monitor/status?bot=${encodeURIComponent(botId)}`, {
          cache: 'no-store',
        })
        if (response.status === 401 || response.status === 403) {
          if (!cancelled) setAuthError('Your session is no longer allowed to view the bot monitor.')
          return
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = (await response.json()) as MasterMonitorPayload
        if (cancelled) return
        failures.current = 0
        setStale(false)
        setAuthError(null)
        setPayload(data)
      } catch {
        if (cancelled) return
        failures.current += 1
        if (failures.current >= 3) setStale(true)
        if (attempt < 2 && failures.current < 3) {
          // One quick retry absorbs a transient hiccup without waiting 10s.
          setTimeout(() => {
            if (!cancelled) void load(attempt + 1)
          }, 1500)
        }
      }
    }

    void load()
    timer.current = setInterval(() => void load(), POLL_MS)
    return () => {
      cancelled = true
      if (timer.current) clearInterval(timer.current)
    }
  }, [botId])

  const status = payload.status
  const stats = payload.stats
  const hasStats = Boolean(stats && stats.totalTrades > 0)
  const dailyPnl = status?.dailyPnl ?? 0
  const activity = variant === 'compact' ? payload.activity.slice(0, 5) : payload.activity

  return (
    <section className={cn('space-y-4', variant === 'full' && 'space-y-5')}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1
              className={cn(
                'font-semibold tracking-tight',
                variant === 'compact' ? 'text-base' : 'text-xl',
              )}
            >
              {bot.name} · live
            </h1>
            <Badge variant={status ? 'success' : 'muted'}>
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  status ? 'animate-pulse bg-success' : 'bg-muted',
                )}
                aria-hidden="true"
              />
              {status ? 'streaming' : 'idle'}
            </Badge>
          </div>
          {variant === 'full' && (
            <p className="mt-1 text-xs text-muted">
              Every pulse from {bot.name}. Refreshes every 10 seconds — trading pauses, session
              waits and order arming all show up here.
            </p>
          )}
        </div>

        {variant === 'full' ? (
          <span className="text-[11px] text-muted">
            Auto-refresh 10s · {payload.activity.length} recent event
            {payload.activity.length === 1 ? '' : 's'}
          </span>
        ) : (
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/master-monitor">
              Open monitor <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        )}
      </div>

      {!payload.available && (
        <div className="rounded-xl border border-warning/40 bg-warning/5 p-4 text-xs text-warning">
          The monitor tables are missing. Apply <code>supabase/migrations/003_master_monitor.sql</code>{' '}
          to the database, then redeploy.
        </div>
      )}

      {authError && (
        <div className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-xs text-danger" role="status">
          {authError} Sign in again to resume live updates.
        </div>
      )}

      {stale && !authError && (
        <div className="rounded-xl border border-border bg-surface-2 p-3 text-[11px] text-muted" role="status">
          Reconnecting to the master feed… showing the last snapshot.
        </div>
      )}

      <StatusBanner status={status} now={now} compact={variant === 'compact'} />

      <div
        className={cn(
          'grid gap-3',
          variant === 'compact' ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2 lg:grid-cols-6',
        )}
      >
        <Stat label="Live balance" value={formatMoney(status?.balance ?? null, 'USD')} />
        <Stat
          label="Equity"
          value={formatMoney(status?.equity ?? null, 'USD')}
          hint={
            status?.floatingPnl === null || status?.floatingPnl === undefined
              ? undefined
              : `Floating ${formatMoney(status.floatingPnl, 'USD', { signed: true })}`
          }
          tone="gold"
        />
        <Stat
          label="Today's trades"
          value={`${status?.dailyTradesUsed ?? 0} / ${status?.maxTradesPerDay ?? 2}`}
          hint={stats ? `${formatNumber(stats.totalTrades, 0)} all time` : undefined}
        />
        <Stat
          label="Today's P&L"
          value={formatMoney(dailyPnl, 'USD', { signed: true })}
          tone={dailyPnl > 0 ? 'success' : dailyPnl < 0 ? 'danger' : 'default'}
        />
        {variant === 'full' && (
          <>
            <Stat
              label="All-time win rate"
              value={hasStats ? formatPercent(stats?.winRate ?? 0) : '—'}
              hint={
                hasStats
                  ? `${formatNumber(stats?.winningTrades ?? 0, 0)} of ${formatNumber(stats?.totalTrades ?? 0, 0)}`
                  : 'No closed master trades yet'
              }
            />
            <Stat
              label="Profit factor"
              value={hasStats ? formatNumber(stats?.profitFactor ?? 0, 2) : '—'}
              hint={
                hasStats
                  ? `Net ${formatMoney(stats?.netProfit ?? 0, 'USD', { signed: true })}`
                  : 'No closed master trades yet'
              }
              tone={hasStats && (stats?.netProfit ?? 0) >= 0 ? 'success' : 'default'}
            />
          </>
        )}
      </div>

      {showChart && (
        <BotVisionChart
          payload={payload}
          height={variant === 'compact' ? 300 : 420}
          title={
            variant === 'compact' ? 'XAUUSD · M1 bot vision' : 'XAUUSD · what the bot is watching'
          }
        />
      )}

      <div className="rounded-xl border border-border bg-surface">
        <div className="flex items-center justify-between border-b border-border p-4">
          <div>
            <h2 className="text-sm font-semibold">Live activity &amp; trade log</h2>
            <p className="text-xs text-muted">
              Executed trades and bot status events, newest first.
            </p>
          </div>
          <Bot className="h-4 w-4 text-muted" aria-hidden="true" />
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Detail</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {activity.length === 0 && (
              <TableRow>
                <TableCell colSpan={3} className="py-8 text-center text-xs text-muted">
                  No activity yet. The first heartbeat appears here within a minute of the EA
                  starting.
                </TableCell>
              </TableRow>
            )}
            {activity.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="whitespace-nowrap text-[10px] text-muted">
                  {now === null ? '—' : formatDateTime(item.at)}
                </TableCell>
                <TableCell>
                  <Badge variant={eventBadgeVariant(item.event)}>{item.label}</Badge>
                </TableCell>
                <TableCell className="text-[11px] text-foreground">{item.detail}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {variant === 'compact' && (
        <p className="flex items-center gap-1.5 text-[10px] text-muted">
          <Percent className="h-3 w-3" aria-hidden="true" />
          All-time stats and the full feed are on the master monitor page.
        </p>
      )}
    </section>
  )
}
