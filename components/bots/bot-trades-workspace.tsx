'use client'

import { useState } from 'react'
import { History } from 'lucide-react'
import { BotSwitcher, type BotTabInfo } from './bot-switcher'
import { BotMetrics, BotStrategyCard } from './bot-strategy-card'
import { BotTradesTable } from './bot-trades-table'
import { getBot } from '@/lib/bots/catalog'
import { summariseTrades } from '@/lib/bots/stats'
import type { BotId, BotTrade } from '@/lib/bots/types'

export function BotTradesWorkspace({
  tabs,
  history,
}: {
  tabs: BotTabInfo[]
  history: Record<string, BotTrade[]>
}) {
  const [selected, setSelected] = useState<BotId>(tabs[0]?.id ?? 'goldm1_master')
  const trades = history[selected] ?? []
  const bot = getBot(selected)
  const stats = trades.length > 0 ? summariseTrades(trades) : null
  const currency = trades[0]?.currency ?? 'USD'

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-gold" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight">Trade history</h1>
        </div>
        <p className="mt-1 text-xs text-muted">
          Verified history for both bots — MT5 deals synced from the trading terminal and the
          backtest-verified ApexEMA V29 record.
        </p>
      </div>

      <BotSwitcher bots={tabs} value={selected} onChange={setSelected} />

      <BotStrategyCard bot={bot} />

      <BotMetrics stats={stats} currency={currency} />

      <BotTradesTable trades={trades} stats={stats} currency={currency} />
    </div>
  )
}
