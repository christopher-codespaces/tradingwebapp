'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, BookOpen, RefreshCw, Radio } from 'lucide-react'
import type { BotJournalEventRow, JournalCategory } from '@/types/database'
import { cn } from '@/lib/utils'

/**
 * Real-time trader journal.
 *
 * Polls GET /api/journal every 10 seconds and renders each bot decision as a
 * plain-English timeline card with its market snapshot.
 */

const POLL_MS = 10_000

type FilterKey = 'ALL' | 'TRADES' | 'ARMED' | 'SKIP'

const FILTERS: Array<{ key: FilterKey; label: string; categories: JournalCategory[] | null }> = [
  { key: 'ALL', label: 'All Activity', categories: null },
  { key: 'TRADES', label: 'Trades & Outcomes', categories: ['WIN', 'LOSS'] },
  { key: 'ARMED', label: 'Armed Setups', categories: ['ARMED'] },
  { key: 'SKIP', label: 'Skipped / Market Filters', categories: ['SKIP'] },
]

interface CategoryStyle {
  label: string
  badge: string
  dot: string
  rail: string
}

const CATEGORY_STYLES: Record<JournalCategory, CategoryStyle> = {
  WIN: {
    label: 'Win',
    badge: 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#5BE29A]',
    dot: 'bg-[#2FBF71]',
    rail: 'bg-[#2FBF71]/50',
  },
  LOSS: {
    label: 'Loss',
    badge: 'border-[#E5484D]/40 bg-[#E5484D]/10 text-[#FF7A7E]',
    dot: 'bg-[#E5484D]',
    rail: 'bg-[#E5484D]/50',
  },
  ENTRY: {
    label: 'Entry',
    badge: 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E7C766]',
    dot: 'bg-[#D4AF37]',
    rail: 'bg-[#D4AF37]/60',
  },
  TRAIL: {
    label: 'Trail',
    badge: 'border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#E7C766]',
    dot: 'bg-[#D4AF37]',
    rail: 'bg-[#D4AF37]/40',
  },
  ARMED: {
    label: 'Armed',
    badge: 'border-[#4C8DFF]/40 bg-[#4C8DFF]/10 text-[#8FB8FF]',
    dot: 'bg-[#4C8DFF]',
    rail: 'bg-[#4C8DFF]/50',
  },
  SKIP: {
    label: 'Skipped',
    badge: 'border-[#8A94A6]/40 bg-[#8A94A6]/10 text-[#AEB7C7]',
    dot: 'bg-[#8A94A6]',
    rail: 'bg-[#8A94A6]/45',
  },
  SCAN: {
    label: 'Scan',
    badge: 'border-[#8A94A6]/30 bg-[#8A94A6]/5 text-[#98A3B5]',
    dot: 'bg-[#8A94A6]',
    rail: 'bg-[#8A94A6]/30',
  },
  LOCK: {
    label: 'Lock',
    badge: 'border-[#B07CFF]/40 bg-[#B07CFF]/10 text-[#C9A6FF]',
    dot: 'bg-[#B07CFF]',
    rail: 'bg-[#B07CFF]/40',
  },
}

function money(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}$${Math.abs(value).toFixed(2)}`
}

function price(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null
  return value.toFixed(2)
}

function ratio(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null
  return `${value.toFixed(2)}x`
}

function timeLabel(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function dateLabel(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return at.toLocaleDateString([], { day: '2-digit', month: 'short' })
}

function relative(iso: string, now: number | null): string {
  if (now === null) return ''
  const at = new Date(iso).getTime()
  if (Number.isNaN(at)) return ''
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function Snapshot({ entry }: { entry: BotJournalEventRow }) {
  const items = [
    { label: 'Price', value: price(entry.price) },
    { label: '50-EMA', value: price(entry.ema50) },
    { label: 'ATR', value: price(entry.atr) },
    { label: 'Volume', value: ratio(entry.volume_ratio) },
    { label: 'Spread', value: entry.spread === null ? null : `${entry.spread.toFixed(1)} pts` },
    { label: 'P&L', value: entry.pnl === null || entry.pnl === 0 ? null : money(entry.pnl) },
  ].filter((item) => item.value !== null)

  if (items.length === 0) return null

  return (
    <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2 border-t border-[#1E2738] pt-3">
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline gap-1.5">
          <dt className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#7C8798]">
            {item.label}
          </dt>
          <dd className="font-mono text-[12px] tabular-nums text-[#D7DCE5]">{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function EntryCard({ entry, now }: { entry: BotJournalEventRow; now: number | null }) {
  const style = CATEGORY_STYLES[entry.category] ?? CATEGORY_STYLES.SCAN
  const pnl = money(entry.pnl)
  const isOutcome = entry.category === 'WIN' || entry.category === 'LOSS'

  return (
    <article className="relative pl-7">
      <span
        className={cn('absolute left-[3px] top-6 h-2.5 w-2.5 rounded-full ring-4 ring-[#090D16]', style.dot)}
        aria-hidden="true"
      />
      <div className="rounded-xl border border-[#1B2434] bg-[#0D1320] p-4 transition-colors hover:border-[#2A3547]">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em]',
              style.badge,
            )}
          >
            {style.label}
          </span>
          {isOutcome && pnl && (
            <span
              className={cn(
                'font-mono text-[12px] font-semibold tabular-nums',
                entry.category === 'WIN' ? 'text-[#5BE29A]' : 'text-[#FF7A7E]',
              )}
            >
              {pnl}
            </span>
          )}
          <time
            className="ml-auto font-mono text-[11px] text-[#7C8798]"
            dateTime={entry.occurred_at}
            title={new Date(entry.occurred_at).toLocaleString()}
          >
            {dateLabel(entry.occurred_at)} · {timeLabel(entry.occurred_at)}
          </time>
          <span className="font-mono text-[10px] text-[#5C6779]">{relative(entry.occurred_at, now)}</span>
        </div>

        <h3 className="mt-2 text-sm font-medium leading-snug text-[#F2F4F7]">{entry.headline}</h3>
        {entry.detail && (
          <p className="mt-1.5 text-[13px] leading-relaxed text-[#9AA5B6]">{entry.detail}</p>
        )}

        <Snapshot entry={entry} />
      </div>
    </article>
  )
}

export function JournalFeed({
  initialEntries,
  botId,
}: {
  initialEntries: BotJournalEventRow[]
  botId: string
}) {
  const [entries, setEntries] = useState<BotJournalEventRow[]>(initialEntries)
  const [filter, setFilter] = useState<FilterKey>('ALL')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [now, setNow] = useState<number | null>(null)
  const failures = useRef(0)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    setNow(Date.now())
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])

  const refresh = useCallback(
    async (target: FilterKey) => {
      abort.current?.abort()
      const controller = new AbortController()
      abort.current = controller
      setLoading(true)

      try {
        const response = await fetch(
          `/api/journal?bot=${encodeURIComponent(botId)}&category=${encodeURIComponent(target)}`,
          { cache: 'no-store', signal: controller.signal },
        )

        if (!response.ok) {
          throw new Error(response.status === 403 ? 'Your plan does not include the journal.' : 'Journal is unavailable.')
        }

        const payload = (await response.json()) as {
          entries?: BotJournalEventRow[]
          fetched_at?: string
        }
        setEntries(payload.entries ?? [])
        setUpdatedAt(payload.fetched_at ?? new Date().toISOString())
        setError(null)
        failures.current = 0
      } catch (caught) {
        if (controller.signal.aborted) return
        failures.current += 1
        if (failures.current >= 2) {
          setError(caught instanceof Error ? caught.message : 'Journal is unavailable.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    },
    [botId],
  )

  useEffect(() => {
    void refresh(filter)
    const timer = setInterval(() => void refresh(filter), POLL_MS)
    return () => {
      clearInterval(timer)
      abort.current?.abort()
    }
  }, [filter, refresh])

  const visible = useMemo(() => {
    const categories = FILTERS.find((item) => item.key === filter)?.categories ?? null
    if (!categories) return entries
    return entries.filter((entry) => categories.includes(entry.category))
  }, [entries, filter])

  const counts = useMemo(
    () => ({
      wins: entries.filter((entry) => entry.category === 'WIN').length,
      losses: entries.filter((entry) => entry.category === 'LOSS').length,
      armed: entries.filter((entry) => entry.category === 'ARMED').length,
      skips: entries.filter((entry) => entry.category === 'SKIP').length,
    }),
    [entries],
  )

  return (
    <section className="overflow-hidden rounded-2xl border border-[#1B2434] bg-[#090D16] shadow-float">
      <header className="flex flex-col gap-3 border-b border-[#1B2434] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5 items-center justify-center">
            <span className="absolute inline-flex h-2.5 w-2.5 animate-ping rounded-full bg-[#2FBF71]/40" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[#2FBF71]" />
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#D4AF37]">
            Live feed
          </span>
          <span className="text-[11px] text-[#7C8798]">
            every 10 seconds · {counts.wins}W / {counts.losses}L · {counts.armed} armed ·{' '}
            {counts.skips} skips
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[#7C8798]">
          {updatedAt && <span>Updated {new Date(updatedAt).toLocaleTimeString()}</span>}
          <button
            type="button"
            onClick={() => void refresh(filter)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#243044] px-2 py-1 text-[11px] text-[#C3CAD6] transition-colors hover:border-[#D4AF37]/50 hover:text-[#E7C766]"
          >
            <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </header>

      <div className="flex flex-wrap gap-1.5 border-b border-[#1B2434] px-4 py-3">
        {FILTERS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setFilter(item.key)}
            aria-pressed={filter === item.key}
            className={cn(
              'rounded-full border px-3 py-1.5 text-[11px] transition-colors',
              filter === item.key
                ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#E7C766]'
                : 'border-[#232D3F] text-[#8892A3] hover:border-[#33405a] hover:text-[#C3CAD6]',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="px-4 py-5 sm:px-5">
        {error && (
          <div className="mb-4 rounded-lg border border-[#E5484D]/35 bg-[#E5484D]/10 px-3 py-2 text-[12px] text-[#FF9A9D]">
            {error}
          </div>
        )}

        {visible.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[#232D3F] px-6 py-14 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10">
              <BookOpen className="h-5 w-5 text-[#D4AF37]" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-medium text-[#E6E9EF]">No entries in this view yet</p>
              <p className="mt-1 text-[12px] text-[#7C8798]">
                The bot writes here as it scans, arms, enters and manages trades. Decisions appear
                within seconds of the M1 close.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#5C6779]">
              <Radio className="h-3 w-3" aria-hidden="true" /> listening for the next pulse
            </span>
          </div>
        ) : (
          <div className="relative space-y-3 before:absolute before:bottom-2 before:left-[8px] before:top-2 before:w-px before:bg-[#1E2738]">
            {visible.map((entry) => (
              <EntryCard key={entry.id} entry={entry} now={now} />
            ))}
          </div>
        )}
      </div>

      <footer className="flex items-center gap-2 border-t border-[#1B2434] px-5 py-3 text-[10px] text-[#5C6779]">
        <Activity className="h-3 w-3" aria-hidden="true" />
        Plain-English record of the bot&apos;s own decisions. Journal of past activity, not financial
        advice. Entries older than 14 days are pruned automatically.
      </footer>
    </section>
  )
}
