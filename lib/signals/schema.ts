import { z } from 'zod'

/**
 * Wire contract shared by the MQL5 broadcaster and this API.
 * Every incoming payload is validated here before touching the database.
 */
export const masterSignalSchema = z.object({
  signal_id: z.string().min(1).max(160),
  event: z.enum(['ENTRY', 'TRAIL_SL', 'BREAKEVEN', 'CLOSE']),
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
