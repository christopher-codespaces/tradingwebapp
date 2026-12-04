import { requireUser } from '@/lib/auth'
import { getEntitlements } from '@/lib/billing/entitlements'
import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import type { JournalEntryRow } from '@/types/database'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Bot Journal' }

export default async function JournalPage() {
  const viewer = await requireUser()
  const entitlements = getEntitlements(
    viewer.subscription ? { status: viewer.subscription.status, plan: viewer.subscription.plan } : null,
  )

  if (!entitlements.liveTrading) {
    return (
      <div className="space-y-5">
        <h1 className="font-serif text-3xl tracking-[-0.02em]">Bot Journal</h1>
        <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-gold/30 bg-gold/10 text-gold-ink">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="max-w-md space-y-1">
            <p className="text-sm font-semibold">Unlock the Bot Journal</p>
            <p className="text-xs text-text-muted">
              The journal is available on an active plan. Read the bot&apos;s trade-by-trade diary.
            </p>
          </div>
          <Button asChild>
            <Link href="/dashboard/billing">Choose a plan</Link>
          </Button>
        </div>
      </div>
    )
  }

  const { data } = await viewer.supabase
    .from('journal_entries')
    .select('*')
    .eq('status', 'published')
    .order('created_at', { ascending: false })
    .limit(50)

  const entries = (data ?? []) as JournalEntryRow[]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-3xl tracking-[-0.02em]">Bot Journal</h1>
        <p className="mt-1 text-sm text-text-muted">
          A running diary of what the bot did and why, written from its own logged data.
        </p>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center text-sm text-text-muted">
          No journal entries yet. The bot will start writing as soon as it trades.
        </div>
      ) : (
        <div className="space-y-4">
          {entries.map((entry) => (
            <article key={entry.id} className="rounded-2xl border border-border bg-surface p-6 shadow-card">
              <div className="flex items-center gap-2 text-[11px] text-text-faint">
                <span className="font-mono uppercase tracking-[0.08em]">{entry.entry_type}</span>
                {entry.session && (
                  <span className="font-mono uppercase tracking-[0.08em]">· {entry.session}</span>
                )}
                <span className="ml-auto font-mono">{new Date(entry.created_at).toLocaleString()}</span>
              </div>
              <h2 className="mt-2 font-serif text-xl tracking-[-0.02em]">{entry.headline}</h2>
              <p className="mt-2 text-sm leading-relaxed text-text">{entry.body}</p>
              <p className="mt-4 border-t border-border pt-3 text-[10px] text-text-faint">
                Written automatically from the bot&apos;s logged data. Journal of past activity, not
                financial advice.
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
