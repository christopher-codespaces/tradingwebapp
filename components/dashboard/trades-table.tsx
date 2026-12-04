'use client'

import { useMemo, useState } from 'react'
import { Download, Inbox } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatDateTime, formatMoney, formatNumber } from '@/lib/utils'
import type { TradeView } from './types'

const PAGE_SIZE = 10

type Filter = 'all' | 'open' | 'closed'

function toCsv(trades: TradeView[]): string {
  const header = [
    'MasterTicket',
    'SlaveTicket',
    'Symbol',
    'Side',
    'Lots',
    'Entry',
    'CurrentSL',
    'Exit',
    'NetProfit',
    'Opened',
    'Closed',
    'Status',
  ]
  const rows = trades.map((trade) =>
    [
      trade.masterTicket,
      trade.slaveTicket ?? '',
      trade.symbol,
      trade.side,
      trade.lots,
      trade.entryPrice ?? '',
      trade.currentSl ?? '',
      trade.exitPrice ?? '',
      trade.netProfit ?? '',
      trade.openedAt,
      trade.closedAt ?? '',
      trade.status,
    ]
      .map((value) => `"${String(value).replace(/"/g, '""')}"`)
      .join(','),
  )
  return [header.join(','), ...rows].join('\n')
}

export function TradesTable({ trades, currency }: { trades: TradeView[]; currency: string }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(0)

  const filtered = useMemo(() => {
    if (filter === 'all') return trades
    return trades.filter((trade) => trade.status === filter)
  }, [filter, trades])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const pageRows = filtered.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE)

  const handleExport = () => {
    const csv = toCsv(filtered)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `goldpulse-trades-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold">Live trades</h2>
          <p className="text-xs text-muted">
            {filtered.length} {filtered.length === 1 ? 'trade' : 'trades'} · updates in realtime
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Tabs
            value={filter}
            onValueChange={(value) => {
              setFilter(value as Filter)
              setPage(0)
            }}
          >
            <TabsList aria-label="Filter trades">
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="open">Open</TabsTrigger>
              <TabsTrigger value="closed">Closed</TabsTrigger>
            </TabsList>
          </Tabs>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={filtered.length === 0}
          >
            <Download aria-hidden="true" />
            <span className="hidden sm:inline">CSV</span>
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 px-4 py-14 text-center">
          <Inbox className="h-6 w-6 text-muted" aria-hidden="true" />
          <p className="text-sm font-medium">No trades yet</p>
          <p className="max-w-xs text-xs text-muted">
            {filter === 'all'
              ? 'Trades appear here the moment the bot mirrors the master.'
              : `There are no ${filter} trades right now.`}
          </p>
        </div>
      ) : (
        <>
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
                <TableHead className="text-right">Net P&amp;L</TableHead>
                <TableHead className="whitespace-nowrap">Opened</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((trade) => (
                <TableRow key={trade.id}>
                  <TableCell className="font-mono text-xs">
                    {trade.slaveTicket ?? trade.masterTicket}
                  </TableCell>
                  <TableCell className="text-xs font-medium">{trade.symbol}</TableCell>
                  <TableCell>
                    <Badge variant={trade.side === 'BUY' ? 'success' : 'danger'}>
                      {trade.side}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right text-xs">{formatNumber(trade.lots, 2)}</TableCell>
                  <TableCell className="text-right text-xs">
                    {trade.entryPrice !== null ? formatNumber(trade.entryPrice, 2) : '—'}
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    {trade.currentSl !== null ? formatNumber(trade.currentSl, 2) : '—'}
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    {trade.exitPrice !== null ? formatNumber(trade.exitPrice, 2) : '—'}
                  </TableCell>
                  <TableCell
                    className={
                      trade.netProfit === null
                        ? 'text-right text-xs text-muted'
                        : trade.netProfit >= 0
                          ? 'text-right text-xs font-semibold text-success'
                          : 'text-right text-xs font-semibold text-danger'
                    }
                  >
                    {trade.netProfit === null
                      ? '—'
                      : formatMoney(trade.netProfit, currency, { signed: true })}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted">
                    {formatDateTime(trade.openedAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between border-t border-border px-4 py-3">
            <p className="text-[11px] text-muted">
              Page {currentPage + 1} of {pageCount}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPage((value) => Math.max(0, value - 1))}
                disabled={currentPage === 0}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}
                disabled={currentPage >= pageCount - 1}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
