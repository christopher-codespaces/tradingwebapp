import type { TypedSupabaseClient } from '@/lib/supabase/server'
import type { MasterSignalInput } from '@/lib/signals/schema'
import type { Json } from '@/types/database'
import { buildJournalDraft } from './writer'

export async function persistJournalEntry(
  admin: TypedSupabaseClient,
  signal: MasterSignalInput,
  signalRowId: string | null,
): Promise<void> {
  const draft = buildJournalDraft(signal)
  const tradeDate = new Date(signal.ts > 1e12 ? signal.ts : signal.ts * 1000)
    .toISOString()
    .slice(0, 10)

  const row = {
    entry_type: draft.entryType,
    signal_id: signalRowId,
    master_ticket: signal.master_ticket,
    trade_date: tradeDate,
    session: draft.session,
    headline: draft.headline,
    body: draft.body,
    facts: draft.facts as Json,
    outcome: draft.outcome,
    pips: draft.pips,
    model: 'template-v1',
    prompt_version: '1',
    status: 'published' as const,
    published_at: new Date().toISOString(),
  }

  const { error } = await admin
    .from('journal_entries')
    .upsert(row, { onConflict: 'signal_id,entry_type', ignoreDuplicates: true })

  if (error) {
    // Non-fatal: journaling must not break signal ingest.
    // eslint-disable-next-line no-console
    console.error('journal persist failed', error.message)
  }
}
