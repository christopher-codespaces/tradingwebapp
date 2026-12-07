'use client'

import { useDeferredValue, useMemo, useState } from 'react'
import Link from 'next/link'
import { Search, Radio, ArrowUpRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn, formatDateTime, formatMoney, formatNumber } from '@/lib/utils'

export interface TradeHistoryRow {
  id: string
  accountId: string
  accountLogin: string
  currency: string
  ticket: string
  masterTicket: number
  symbol: string
  side: 'BUY' | 'SELL'
  lots: number
  entryPrice: number | null
  currentSl: number | null
  exitPrice: number | null
  netProfit: number | null
  status: 'open' | 'closed'
  openedAt: string
  closedAt: string | null
}

export interface TradeStatusEvent {
  id: string
  event: string
  label: string
  detail: string
  at: string
}

export interface AccountOption {
  id: string
  login: string
  broker_server: string
  account_currency: string
}

type StatusFilter = 'all' | 'open' | 'closed'
type SideFilter = 'all' | 'BUY' | 'SELL'

function price(value: number | null): string {
  return value === null ? '—' : value.toFixed(2)
}

export function TradesHistoryClient({
  accounts,
  trades,
  events,
}: {
  accounts: AccountOption[]
  trades: TradeHistoryRow[]
  events: TradeStatusEvent[]
}) {
  const [search, setSearch] = useState('')
  const [accountId, setAccountId] = useState('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [side, setSide] = useState<SideFilter>('all')
  const deferredSearch = useDeferredValue(search)

  const filtered = useMemo(() => {
    const query = deferredSearch.trim().toLowerCase()
    return trades.filter((trade) => {
      if (accountId !== 'all' && trade.accountId !== accountId) return false
      if (status !== 'all' && trade.status !== status) return false
      if (side !== 'all' && trade.side !== side) return false
      if (!query) return true
      return [
        trade.ticket,
        String(trade.masterTicket),
        trade.symbol,
        trade.side,
        trade.status,
        trade.accountLogin,
        trade.netProfit === null ? '' : trade.netProfit.toFixed(2),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query)
    })
  }, [trades, accountId, status, side, deferredSearch])

  const realized = filtered.reduce((total, trade) => total + (trade.netProfit ?? 0), 0)

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-surface p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="trade-search">Search</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <Input
                id="trade-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Ticket, symbol, side, result…"
                className="pl-8"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="trade-account">Account</Label>
            <Select
              id="trade-account"
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            >
              <option value="all">All accounts</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  #{account.login} · {account.broker_server}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="trade-status">Status</Label>
            <Select
              id="trade-status"
              value={status}
              onChange={(event) => setStatus(event.target.value as StatusFilter)}
            >
              <option value="all">All</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="trade-side">Side</Label>
            <Select
              id="trade-side"
              value={side}
              onChange={(event) => setSide(event.target.value as SideFilter)}
            >
              <option value="all">Both</option>
              <option value="BUY">Buy</option>
              <option value="SELL">Sell</option>
            </Select>
          </div>
        </div>

        <p className="mt-3 border-t border-border pt-3 text-[11px] text-muted">
          Showing {filtered.length} of {trades.length} trades · net result{' '}
          <span className={cn('font-semibold tabular-nums', realized >= 0 ? 'text-success' : 'text-danger')}>
            {formatMoney(realized, accounts[0]?.account_currency ?? 'USD', { signed: true })}
          </span>
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Ticket</TableHead>
              <TableHead>Symbol</TableHead>
              <TableHead>Side</TableHead>
              <TableHead className="text-right">Lots</TableHead>
              <TableHead className="text-right">Entry</TableHead>
              <TableHead className="text-right">Current SL</TableHead>
              <TableHead className="text-right">Exit</TableHead>
              <TableHead className="text-right">Net profit</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Opened</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="py-10 text-center text-xs text-muted">
                  {trades.length === 0 ? (
                    <span>
                      No trades yet. Executions appear here the moment the bot mirrors the master.
                    </span>
                  ) : (
                    <span>No trades match these filters.</span>
                  )}
                </TableCell>
              </TableRow>
            )}
            {filtered.map((trade) => (
              <TableRow key={trade.id}>
                <TableCell className="whitespace-nowrap font-mono text-[11px]">
                  <span className="font-semibold">{trade.ticket}</span>
                  <span className="ml-1 text-muted">/ {trade.masterTicket}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs">{trade.symbol}</TableCell>
                <TableCell>
                  <Badge variant={trade.side === 'BUY' ? 'success' : 'danger'}>{trade.side}</Badge>
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {formatNumber(trade.lots, 2)}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {price(trade.entryPrice)}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums text-muted">
                  {price(trade.currentSl)}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {price(trade.exitPrice)}
                </TableCell>
                <TableCell
                  className={cn(
                    'text-right text-xs font-semibold tabular-nums',
                    trade.netProfit === null
                      ? 'text-muted'
                      : trade.netProfit >= 0
                        ? 'text-success'
                        : 'text-danger',
                  )}
                >
                  {trade.netProfit === null
                    ? '—'
                    : formatMoney(trade.netProfit, trade.currency, { signed: true })}
                </TableCell>
                <TableCell>
                  <Badge variant={trade.status === 'open' ? 'gold' : 'muted'}>
                    {trade.status === 'open' ? 'Open' : 'Closed'}
                  </Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap text-[10px] text-muted">
                  {formatDateTime(trade.openedAt)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Radio className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
              Live execution log
            </h2>
            <p className="text-xs text-muted">
              Master bot status events: heartbeat, order arming, breakeven, trailing stops and closes.
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/master-monitor">
              Open monitor <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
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
            {events.length === 0 && (
              <TableRow>
                <TableCell colSpan={3} className="py-8 text-center text-xs text-muted">
                  No status events yet. Events appear here as the master reports; the full feed is
                  admin-only.
                </TableCell>
              </TableRow>
            )}
            {events.map((event) => (
              <TableRow key={event.id}>
                <TableCell className="whitespace-nowrap text-[10px] text-muted">
                  {formatDateTime(event.at)}
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{event.label}</Badge>
                </TableCell>
                <TableCell className="text-[11px] text-foreground">{event.detail}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
