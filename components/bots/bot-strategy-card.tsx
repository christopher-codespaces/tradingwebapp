import { Activity, ShieldCheck, Target } from 'lucide-react'
import { cn, formatMoney, formatNumber, formatPercent } from '@/lib/utils'
import type { BotDefinition } from '@/lib/bots/catalog'
import type { BotTradeStats } from '@/lib/bots/types'

function Metric({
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
    <div className="rounded-xl border border-border bg-surface p-3.5">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</p>
      <p
        className={cn(
          'mt-1.5 text-lg font-semibold tabular-nums',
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

export function BotMetrics({ stats, currency = 'USD' }: { stats: BotTradeStats | null; currency?: string }) {
  const hasStats = Boolean(stats && stats.totalTrades > 0)
  const netProfit = stats?.netProfit ?? 0

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Metric
        label="Net P&L"
        value={hasStats ? formatMoney(netProfit, currency, { signed: true }) : '—'}
        hint={hasStats ? `${formatNumber(stats?.totalTrades ?? 0, 0)} closed trades` : 'No closed trades yet'}
        tone={hasStats ? (netProfit >= 0 ? 'success' : 'danger') : 'default'}
      />
      <Metric
        label="Win rate"
        value={hasStats ? formatPercent(stats?.winRate ?? 0) : '—'}
        hint={hasStats ? `${stats?.winningTrades ?? 0}W / ${stats?.losingTrades ?? 0}L` : undefined}
      />
      <Metric
        label="Profit factor"
        value={hasStats ? formatNumber(stats?.profitFactor ?? 0, 2) : '—'}
        hint={
          hasStats
            ? `Gross +${formatMoney(stats?.grossProfit ?? 0, currency)} / -${formatMoney(stats?.grossLoss ?? 0, currency)}`
            : undefined
        }
      />
      <Metric
        label="Total trades"
        value={hasStats ? formatNumber(stats?.totalTrades ?? 0, 0) : '0'}
        hint={
          hasStats
            ? `Best ${formatMoney(stats?.bestTrade ?? 0, currency, { signed: true })}`
            : 'Awaiting the first sync'
        }
      />
    </div>
  )
}

export function BotStrategyCard({ bot }: { bot: BotDefinition }) {
  return (
    <div
      className={cn(
        'rounded-2xl border bg-surface p-4',
        bot.accent === 'sky' ? 'border-sky/30' : 'border-gold/25',
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">{bot.name}</h2>
            <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-muted">
              {bot.symbol} · {bot.timeframe}
            </span>
          </div>
          <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-muted">{bot.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-muted">
          {bot.live === 'heartbeat' ? (
            <>
              <Activity className="h-3 w-3" aria-hidden="true" />
              Live heartbeat
            </>
          ) : (
            <>
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              Statement / backtest synced
            </>
          )}
        </div>
      </div>

      <ul className="mt-3 flex flex-wrap gap-1.5">
        {bot.rules.map((rule) => (
          <li
            key={rule}
            className="flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 py-1 text-[10px] text-foreground/80"
          >
            <Target className="h-2.5 w-2.5 text-muted" aria-hidden="true" />
            {rule}
          </li>
        ))}
      </ul>
    </div>
  )
}
