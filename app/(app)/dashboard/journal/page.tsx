import { requireUser } from '@/lib/auth'
import { getViewerEntitlements } from '@/lib/billing/entitlements'
import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { JOURNAL_FEED_LIMIT, loadJournalEvents } from '@/lib/journal/events'
import { JournalFeed } from '@/components/journal/journal-feed'
import type { BotJournalEventRow } from '@/types/database'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Trader Journal' }

export default async function JournalPage() {
  const viewer = await requireUser()
  const entitlements = getViewerEntitlements(viewer)

  if (!entitlements.liveTrading) {
    return (
      <div className="space-y-5">
        <h1 className="font-serif text-3xl tracking-[-0.02em]">Trader Journal</h1>
        <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-gold/30 bg-gold/10 text-gold-ink">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="max-w-md space-y-1">
            <p className="text-sm font-semibold">Unlock the Trader Journal</p>
            <p className="text-xs text-text-muted">
              The live journal is available on an active plan. Read every scan, skip, entry and exit
              in plain English as the bot makes the decision.
            </p>
          </div>
          <Button asChild>
            <Link href="/dashboard/billing">Choose a plan</Link>
          </Button>
        </div>
      </div>
    )
  }

  let entries: BotJournalEventRow[] = []
  try {
    const admin = createSupabaseAdminClient()
    entries = await loadJournalEvents(admin, 'goldm1_master', 'ALL', JOURNAL_FEED_LIMIT)
  } catch {
    // The feed component retries on its own; render the live shell regardless.
    entries = []
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-hidden="true" />
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">
              GoldM1Scalper · XAUUSD M1
            </p>
          </div>
          <h1 className="mt-1 font-serif text-3xl tracking-[-0.02em]">Trader Journal</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            What the bot saw, why it skipped a candle, why it took the trade and how the trade ended —
            streamed live from the AWS master.
          </p>
        </div>
      </div>

      <JournalFeed initialEntries={entries} botId="goldm1_master" />
    </div>
  )
}
