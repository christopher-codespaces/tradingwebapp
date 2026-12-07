'use client'

import { useState } from 'react'
import { Bot } from 'lucide-react'
import { BotSwitcher, type BotTabInfo } from './bot-switcher'
import { BotMetrics, BotStrategyCard } from './bot-strategy-card'
import { BotTradesTable } from './bot-trades-table'
import { MasterMonitorView } from '@/components/monitor/master-monitor-view'
import { getBot } from '@/lib/bots/catalog'
import { summariseTrades } from '@/lib/bots/stats'
import type { BotId } from '@/lib/bots/types'
import type { MasterMonitorPayload } from '@/lib/monitor/types'

export function BotMonitorWorkspace({
  tabs,
  initial,
}: {
  tabs: BotTabInfo[]
  initial: Record<string, MasterMonitorPayload>
}) {
  const [selected, setSelected] = useState<BotId>(tabs[0]?.id ?? 'goldm1_master')
  const payload = initial[selected]
  if (!payload) return null
  const bot = getBot(selected)
  const stats = payload.trades.length > 0 ? summariseTrades(payload.trades) : null

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-gold" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight">Bot control room</h1>
        </div>
        <p className="mt-1 text-xs text-muted">
          Switch between Sanele&apos;s bots to see live status, strategy, performance and full trade
          history — weekend included.
        </p>
      </div>

      <BotSwitcher bots={tabs} value={selected} onChange={setSelected} />

      <BotStrategyCard bot={bot} />

      <BotMetrics stats={stats} />

      <MasterMonitorView key={selected} initial={payload} botId={selected} variant="full" />

      <BotTradesTable trades={payload.trades} stats={stats} />
    </div>
  )
}
