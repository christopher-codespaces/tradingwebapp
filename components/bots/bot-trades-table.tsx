'use client'

import { useMemo, useState } from 'react'
import { History, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn, formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/utils'
import type { BotTrade, BotTradeStats } from '@/lib/bots/types'

function price(value: number | null): string {
  return value === null ? '—' : value.toFixed(2)
}

function sourceLabel(source: BotTrade['source']): string {
  switch (source) {
    case 'backtest':
      return 'Backtest'
    case 'manual':
      return 'Verified'
    default:
      return 'MT5'
  }
}

export function BotTradesTable({
  trades,
  stats,
  currency = 'USD',
  showSearch = true,
}: {
  trades: BotTrade[]
  stats: BotTradeStats | null
  currency?: string
  showSearch?: boolean
}) {
  const [query, setQuery] = useState('')

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return trades
    return trades.filter((trade) =>
      [
        trade.ticket ?? '',
        trade.symbol,
        trade.side ?? '',
        trade.strategy ?? '',
        trade.entryComment ?? '',
        trade.exitComment ?? '',
        trade.netProfit.toFixed(2),
      ]
        .join(' ')
        .toLowerCase()
        .includes(term),
    )
  }, [trades, query])

  const shownNet = filtered.reduce((total, trade) => total + trade.netProfit, 0)

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <History className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
            Closed trade history
          </h2>
          <p className="text-xs text-muted">
            {trades.length} closed trade{trades.length === 1 ? '' : 's'} · net{' '}
            <span
              className={cn(
                'font-semibold tabular-nums',
                (stats?.netProfit ?? 0) >= 0 ? 'text-success' : 'text-danger',
              )}
            >
              {stats ? formatMoney(stats.netProfit, currency, { signed: true }) : '—'}
            </span>
          </p>
        </div>
        {showSearch && (
          <div className="relative w-full sm:w-56">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ticket, side, result…"
              aria-label="Search trade history"
              className="pl-8"
            />
          </div>
        )}
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Closed</TableHead>
              <TableHead>Ticket</TableHead>
              <TableHead>Side</TableHead>
              <TableHead className="text-right">Lots</TableHead>
              <TableHead className="text-right">Entry</TableHead>
              <TableHead className="text-right">Exit</TableHead>
              <TableHead className="text-right">Net P&amp;L</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="py-10 text-center text-xs text-muted">
                  {trades.length === 0
                    ? 'No closed trades yet. The bot posts its MT5 history on start-up, and any trade it closes is synced immediately.'
                    : 'No trades match this search.'}
                </TableCell>
              </TableRow>
            )}
            {filtered.map((trade) => (
              <TableRow key={trade.id}>
                <TableCell className="whitespace-nowrap text-[10px] text-muted">
                  {trade.dateOnly ? formatDate(trade.closedAt) : formatDateTime(trade.closedAt)}
                </TableCell>
                <TableCell className="whitespace-nowrap font-mono text-[11px]">
                  {trade.ticket ?? trade.positionId ?? '—'}
                </TableCell>
                <TableCell>
                  {trade.side ? (
                    <Badge variant={trade.side === 'BUY' ? 'success' : 'danger'}>{trade.side}</Badge>
                  ) : (
                    <Badge variant="muted">—</Badge>
                  )}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {trade.lots > 0 ? formatNumber(trade.lots, 2) : '—'}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">{price(trade.entryPrice)}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{price(trade.exitPrice)}</TableCell>
                <TableCell
                  className={cn(
                    'text-right text-xs font-semibold tabular-nums',
                    trade.netProfit >= 0 ? 'text-success' : 'text-danger',
                  )}
                >
                  {formatMoney(trade.netProfit, trade.currency, { signed: true })}
                </TableCell>
                <TableCell>
                  <Badge variant={trade.source === 'backtest' ? 'outline' : 'muted'}>
                    {sourceLabel(trade.source)}
                  </Badge>
                </TableCell>
                <TableCell className="max-w-[220px] truncate text-[10px] text-muted" title={trade.strategy ?? trade.exitComment ?? ''}>
                  {trade.strategy ?? trade.exitComment ?? trade.entryComment ?? '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {filtered.length > 0 && (
        <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-[11px] text-muted">
          <span>
            Showing {filtered.length} of {trades.length}
          </span>
          <span className="tabular-nums">
            Filtered net{' '}
            <span className={cn('font-semibold', shownNet >= 0 ? 'text-success' : 'text-danger')}>
              {formatMoney(shownNet, currency, { signed: true })}
            </span>
          </span>
        </div>
      )}
    </div>
  )
}
