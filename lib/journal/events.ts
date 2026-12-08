import { z } from 'zod'
import type { TypedSupabaseClient } from '@/lib/supabase/server'
import type { BotJournalEventRow, JournalCategory } from '@/types/database'
import { isBotId } from '@/lib/bots/catalog'
import { DEFAULT_BOT_ID, type BotId } from '@/lib/bots/types'

/**
 * Trader journal wire contract.
 *
 * The master EA batches plain-English decisions and posts them to
 * `/api/webhook/journal`. A timestamp may be ISO-8601, unix seconds or unix
 * milliseconds, because MQL5 sends milliseconds.
 */

export const JOURNAL_CATEGORIES = [
  'SCAN',
  'SKIP',
  'ARMED',
  'ENTRY',
  'TRAIL',
  'WIN',
  'LOSS',
  'LOCK',
] as const satisfies readonly JournalCategory[]

export const JOURNAL_RETENTION_DAYS = 14
export const JOURNAL_MAX_BATCH = 100
export const JOURNAL_FEED_LIMIT = 150

export type JournalFilter = 'ALL' | 'TRADES' | JournalCategory

const numberField = z.number().finite().nullish()

export const journalEntrySchema = z.object({
  bot_id: z.string().max(40).optional(),
  timestamp: z.union([z.string().min(1).max(40), z.number().finite()]),
  category: z.enum(JOURNAL_CATEGORIES),
  headline: z.string().min(1).max(200),
  detail: z.string().max(1200).nullish(),
  price: numberField,
  ema50: numberField,
  atr: numberField,
  volume_ratio: numberField,
  spread: numberField,
  pnl: numberField,
})

export type JournalEntryInput = z.infer<typeof journalEntrySchema>

/** Accepts a bare array (the documented shape) or `{ bot_id, entries }`. */
export const journalBatchSchema = z.union([
  z.array(journalEntrySchema).min(1).max(JOURNAL_MAX_BATCH),
  z.object({
    bot_id: z.string().max(40).optional(),
    entries: z.array(journalEntrySchema).min(1).max(JOURNAL_MAX_BATCH),
  }),
])

export interface JournalBatch {
  botId: BotId
  entries: JournalEntryInput[]
}

export function parseJournalBatch(payload: unknown): JournalBatch {
  const parsed = journalBatchSchema.parse(payload)
  if (Array.isArray(parsed)) {
    return { botId: DEFAULT_BOT_ID, entries: parsed }
  }
  return {
    botId: isBotId(parsed.bot_id) ? parsed.bot_id : DEFAULT_BOT_ID,
    entries: parsed.entries,
  }
}

/** ISO / unix seconds / unix milliseconds → Date. */
export function journalTimestamp(value: string | number): Date {
  if (typeof value === 'number') {
    return new Date(value > 1e12 ? value : value * 1000)
  }
  const trimmed = value.trim()
  const numeric = Number(trimmed)
  if (Number.isFinite(numeric) && /^\d+$/.test(trimmed)) {
    return journalTimestamp(numeric)
  }
  const parsed = new Date(trimmed.endsWith('Z') || /[+-]\d\d:?\d\d$/.test(trimmed) ? trimmed : `${trimmed}Z`)
  return parsed
}

function round(value: number | null | undefined, digits: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Number(value.toFixed(digits))
}

export interface JournalRowInput {
  bot_id: BotId
  occurred_at: string
  category: JournalCategory
  headline: string
  detail: string | null
  price: number | null
  ema50: number | null
  atr: number | null
  volume_ratio: number | null
  spread: number | null
  pnl: number | null
}

export interface NormalisedJournalBatch {
  botId: BotId
  rows: JournalRowInput[]
  skipped: number
}

/**
 * Normalises a validated batch. An unparseable timestamp is dropped rather than
 * stored as "now", so a broken clock cannot hide a decision inside the feed.
 */
export function normaliseJournalBatch(batch: JournalBatch, now = new Date()): NormalisedJournalBatch {
  const rows: JournalRowInput[] = []
  let skipped = 0

  for (const entry of batch.entries) {
    const date = journalTimestamp(entry.timestamp)
    if (Number.isNaN(date.getTime()) || date.getTime() > now.getTime() + 5 * 60_000) {
      skipped += 1
      continue
    }

    rows.push({
      bot_id: entry.bot_id && isBotId(entry.bot_id) ? entry.bot_id : batch.botId,
      occurred_at: date.toISOString(),
      category: entry.category,
      headline: entry.headline.trim(),
      detail: entry.detail?.trim() ? entry.detail.trim() : null,
      price: round(entry.price, 5),
      ema50: round(entry.ema50, 5),
      atr: round(entry.atr, 5),
      volume_ratio: round(entry.volume_ratio, 4),
      spread: round(entry.spread, 2),
      pnl: round(entry.pnl, 2),
    })
  }

  return { botId: batch.botId, rows, skipped }
}

/** Category tab → database filter. */
export function categoriesForFilter(filter: JournalFilter): JournalCategory[] | null {
  if (filter === 'ALL') return null
  if (filter === 'TRADES') return ['WIN', 'LOSS']
  return [filter]
}

/** Reads the live feed. Shared by GET /api/journal and the server page. */
export async function loadJournalEvents(
  admin: TypedSupabaseClient,
  botId: BotId,
  filter: JournalFilter = 'ALL',
  limit = JOURNAL_FEED_LIMIT,
): Promise<BotJournalEventRow[]> {
  let query = admin
    .from('bot_journal_events')
    .select('*')
    .eq('bot_id', botId)
    .order('occurred_at', { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 250))

  const categories = categoriesForFilter(filter)
  if (categories) query = query.in('category', categories)

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data ?? []) as BotJournalEventRow[]
}
