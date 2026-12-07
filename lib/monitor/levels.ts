import { z } from 'zod'
import type { TypedSupabaseClient } from '@/lib/supabase/server'
import type { Json } from '@/types/database'
import { EMPTY_LEVELS, type MasterLevels } from './types'

/**
 * Live price levels reported with each heartbeat (bid/ask, 50-EMA, armed stop
 * orders, active trade + trailing stop).
 *
 * They are stored as one jsonb row in `system_flags` keyed `master_levels`
 * instead of new `master_bot_status` columns, so the feature works on the
 * current database without a schema migration. The heartbeat route writes it
 * with the service role; only admin server code reads it.
 */

const price = z.number().finite().positive().nullable().optional()
const num = z.number().finite().nullable().optional()

export const masterLevelsSchema = z.object({
  bid: num,
  ask: num,
  ema50: num,
  ema_bias: z.enum(['BULLISH', 'BEARISH']).nullable().optional(),
  armed_buy_stop: price,
  armed_sell_stop: price,
  active_entry: price,
  active_sl: price,
  active_side: z.enum(['BUY', 'SELL']).nullable().optional(),
  timestamp: z.number().int().positive().optional(),
})

export type MasterLevelsInput = z.infer<typeof masterLevelsSchema>

export const MASTER_LEVELS_KEY = 'master_levels'

function positive(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return value
}

export function levelsFromPayload(
  input: MasterLevelsInput | null | undefined,
  updatedAt: string | null,
): MasterLevels {
  if (!input) return { ...EMPTY_LEVELS }
  return {
    bid: positive(input.bid),
    ask: positive(input.ask),
    ema50: positive(input.ema50),
    emaBias: input.ema_bias ?? null,
    armedBuyStop: positive(input.armed_buy_stop),
    armedSellStop: positive(input.armed_sell_stop),
    activeEntry: positive(input.active_entry),
    activeSl: positive(input.active_sl),
    activeSide: input.active_side ?? null,
    updatedAt,
  }
}

export async function writeMasterLevels(
  admin: TypedSupabaseClient,
  levels: MasterLevelsInput,
  updatedAt: string,
): Promise<void> {
  const { error } = await admin.from('system_flags').upsert(
    {
      key: MASTER_LEVELS_KEY,
      value: { ...levels, updated_at: updatedAt } as unknown as Json,
    },
    { onConflict: 'key' },
  )
  if (error) throw new Error(`cannot store master levels: ${error.message}`)
}

export async function readMasterLevels(admin: TypedSupabaseClient): Promise<MasterLevels> {
  const { data, error } = await admin
    .from('system_flags')
    .select('value')
    .eq('key', MASTER_LEVELS_KEY)
    .maybeSingle()

  if (error || !data) return { ...EMPTY_LEVELS }

  const parsed = masterLevelsSchema.safeParse(data.value)
  if (!parsed.success) return { ...EMPTY_LEVELS }

  const raw = data.value as { updated_at?: unknown }
  const updatedAt = typeof raw.updated_at === 'string' ? raw.updated_at : null
  return levelsFromPayload(parsed.data, updatedAt)
}
