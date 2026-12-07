'use client'

import { Bot } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { BotId } from '@/lib/bots/types'

export interface BotTabInfo {
  id: BotId
  name: string
  shortName: string
  tagline: string
  timeframe: string
  accent: 'gold' | 'sky'
}

export function BotSwitcher({
  bots,
  value,
  onChange,
}: {
  bots: BotTabInfo[]
  value: BotId
  onChange: (id: BotId) => void
}) {
  return (
    <div
      className="grid gap-2 rounded-2xl border border-border bg-surface p-1.5 sm:grid-cols-2"
      role="tablist"
      aria-label="Select bot"
    >
      {bots.map((bot) => {
        const active = bot.id === value
        return (
          <button
            key={bot.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(bot.id)}
            className={cn(
              'flex items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-colors',
              active
                ? bot.accent === 'sky'
                  ? 'bg-sky/10 ring-1 ring-sky/40'
                  : 'bg-gold/10 ring-1 ring-gold/40'
                : 'hover:bg-surface-2',
            )}
          >
            <span
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                active
                  ? bot.accent === 'sky'
                    ? 'border-sky/40 bg-sky/10 text-sky'
                    : 'border-gold/40 bg-gold/10 text-gold-ink'
                  : 'border-border bg-surface-2 text-muted',
              )}
              aria-hidden="true"
            >
              <Bot className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <span className={cn('truncate text-sm font-semibold', active ? 'text-foreground' : 'text-foreground/80')}>
                  {bot.name}
                </span>
                <span className="shrink-0 rounded border border-border bg-surface px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-muted">
                  {bot.timeframe}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-muted">{bot.tagline}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}
