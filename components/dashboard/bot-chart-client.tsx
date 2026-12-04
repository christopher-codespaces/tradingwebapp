'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Bot } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { TradingViewChart } from './tradingview-chart'
import { cn, formatMoney, formatNumber } from '@/lib/utils'
import type { TradeView } from './types'

interface AccountOption {
  id: string
  login: string
  brokerServer: string
  currency: string
  trades: TradeView[]
}

export function BotChartClient({ accounts }: { accounts: AccountOption[] }) {
  const [selectedId, setSelectedId] = useState(accounts[0]?.id ?? null)
  const account = (accounts.find((a) => a.id === selectedId) ?? accounts[0])!

  if (accounts.length === 0) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Bot chart</h1>
          <p className="mt-1 text-xs text-muted">
            Visualize the positions your bot takes, trade by trade.
          </p>
        </div>
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full border border-gold/30 bg-gold-muted text-gold">
            <Bot className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold">No MT5 account connected yet</p>
          <p className="max-w-sm text-xs text-muted">
            Connect an account to see your bot&apos;s trades drawn as candles.
          </p>
          <Button asChild className="mt-1">
            <Link href="/dashboard/connect">Connect an account</Link>
          </Button>
        </div>
      </div>
    )
  }

  const trades = account.trades
  const closed = trades.filter((t) => t.status === 'closed')
  const wins = closed.filter((t) => (t.netProfit ?? 0) >= 0).length
  const winRate = closed.length > 0 ? (wins / closed.length) * 100 : 0
  const totalPnl = closed.reduce((sum, t) => sum + (t.netProfit ?? 0), 0)
  const openCount = trades.filter((t) => t.status === 'open').length

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Dashboard
            </Link>
          </div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">Bot chart</h1>
          <p className="mt-1 text-xs text-muted">
            {account.brokerServer} · #{account.login} · {account.currency} — each candle is one
            position the bot took.
          </p>
        </div>
        {accounts.length > 1 && (
          <Select
            aria-label="Select account"
            value={account.id}
            onChange={(e) => setSelectedId(e.target.value)}
            className="w-48"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                #{a.login} · {a.brokerServer}
              </option>
            ))}
          </Select>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Trades</p>
          <p className="mt-2 text-xl font-semibold tabular-nums">{trades.length}</p>
          <p className="mt-0.5 text-[10px] text-muted">{openCount} open</p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Win rate</p>
          <p className="mt-2 text-xl font-semibold tabular-nums">{formatNumber(winRate, 1)}%</p>
          <p className="mt-0.5 text-[10px] text-muted">
            {wins} / {closed.length} closed
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Realized P&L</p>
          <p
            className={cn(
              'mt-2 text-xl font-semibold tabular-nums',
              totalPnl >= 0 ? 'text-success' : 'text-danger',
            )}
          >
            {formatMoney(totalPnl, account.currency, { signed: true })}
          </p>
          <p className="mt-0.5 text-[10px] text-muted">Closed trades</p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Open positions</p>
          <p className="mt-2 text-xl font-semibold tabular-nums">{openCount}</p>
          <p className="mt-0.5 text-[10px] text-muted">Still running</p>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-surface p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Trade candles</h2>
          <p className="text-[11px] text-muted">
            Open = entry price · Close = exit/current price · Wick = stop loss range
          </p>
        </div>
        <TradingViewChart trades={trades} currency={account.currency} height={420} />
      </div>

      {trades.length === 0 && (
        <div className="rounded-xl border border-dashed border-border bg-surface/50 px-6 py-10 text-center text-xs text-muted">
          No trades recorded for this account yet. Candles will appear once the bot mirrors its first
          signal.
        </div>
      )}
    </div>
  )
}