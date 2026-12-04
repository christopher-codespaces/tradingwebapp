import { z } from 'zod'

/**
 * Wire contract shared by the MQL5 broadcaster and this API.
 * Every incoming payload is validated here before touching the database.
 */
const contextSchema = z
  .object({
    session: z.enum(['ASIAN', 'LONDON', 'NEW_YORK', 'OFF']).optional(),
    trigger: z.array(z.string().min(1).max(64)).optional(),
    candle: z
      .object({ o: z.number(), h: z.number(), l: z.number(), c: z.number() })
      .optional(),
    atr_points: z.number().nonnegative().optional(),
    spread_points: z.number().nonnegative().optional(),
    ema_fast: z.number().optional(),
    ema_slow: z.number().optional(),
    momentum_score: z.number().optional(),
    sl_basis: z.string().max(64).optional(),
    skip_reason: z.string().max(128).nullable().optional(),
  })
  .optional()

export const masterSignalSchema = z.object({
  signal_id: z.string().min(1).max(160),
  event: z.enum(['ENTRY', 'TRAIL_SL', 'BREAKEVEN', 'CLOSE', 'SESSION_OPEN', 'SKIP', 'DAY_RECAP']),
  master_ticket: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  symbol: z
    .string()
    .min(1)
    .max(32)
    .transform((value) => value.trim().toUpperCase()),
  side: z.enum(['BUY', 'SELL']),
  price: z.number().positive(),
  sl: z.number().nonnegative(),
  tp: z.number().nonnegative(),
  lots: z.number().positive(),
  master_equity: z.number().nonnegative(),
  ts: z.number().int().positive(),
  context: contextSchema,
})

export type MasterSignalInput = z.infer<typeof masterSignalSchema>

/** Events that are time-critical: a stale ENTRY must never be executed. */
export function isEntryEvent(event: MasterSignalInput['event']): boolean {
  return event === 'ENTRY'
}

export const masterSignalJsonSchema = z.object({
  signal_id: z.string(),
  event: z.string(),
  master_ticket: z.number(),
  symbol: z.string(),
  side: z.string(),
  price: z.number(),
  sl: z.number(),
  tp: z.number(),
  lots: z.number(),
  master_equity: z.number(),
  ts: z.number(),
})

/** Zod issues flattened into a compact, loggable shape (no raw payload echo). */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'payload'}: ${issue.message}`)
    .join('; ')
}
