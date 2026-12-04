import { describe, expect, it } from 'vitest'
import { masterSignalSchema } from '@/lib/signals/schema'

const validPayload = {
  signal_id: '123456:ENTRY:1',
  event: 'ENTRY',
  master_ticket: 123456,
  symbol: 'xauusd',
  side: 'BUY',
  price: 2650.12,
  sl: 2648.4,
  tp: 0,
  lots: 0.1,
  master_equity: 10000,
  ts: 1733300000123,
}

describe('master signal schema', () => {
  it('accepts the documented payload and normalises the symbol', () => {
    const parsed = masterSignalSchema.safeParse(validPayload)
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.symbol).toBe('XAUUSD')
    expect(parsed.data.event).toBe('ENTRY')
  })

  it.each(['ENTRY', 'TRAIL_SL', 'BREAKEVEN', 'CLOSE'] as const)('accepts event %s', (event) => {
    expect(masterSignalSchema.safeParse({ ...validPayload, event }).success).toBe(true)
  })

  it('rejects an unknown event', () => {
    expect(masterSignalSchema.safeParse({ ...validPayload, event: 'PARTIAL' }).success).toBe(false)
  })

  it('rejects a missing signal_id', () => {
    const { signal_id: _omitted, ...rest } = validPayload
    expect(masterSignalSchema.safeParse(rest).success).toBe(false)
  })

  it('rejects a negative or zero price', () => {
    expect(masterSignalSchema.safeParse({ ...validPayload, price: 0 }).success).toBe(false)
    expect(masterSignalSchema.safeParse({ ...validPayload, price: -5 }).success).toBe(false)
  })

  it('rejects a non-integer ticket', () => {
    expect(masterSignalSchema.safeParse({ ...validPayload, master_ticket: 1.5 }).success).toBe(false)
  })

  it('rejects an invalid side', () => {
    expect(masterSignalSchema.safeParse({ ...validPayload, side: 'LONG' }).success).toBe(false)
  })

  it('rejects a string price (the EA must send numbers)', () => {
    expect(masterSignalSchema.safeParse({ ...validPayload, price: '2650.12' }).success).toBe(false)
  })
})
