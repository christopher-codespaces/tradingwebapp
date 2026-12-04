import { describe, expect, it } from 'vitest'
import { computeLotSize, floorToLotStep, type SizingInput } from '@/lib/mt5/sizing'

const baseInput: SizingInput = {
  equity: 10_000,
  riskPct: 0.75,
  entry: 2650.12,
  sl: 2648.4,
  tickSize: 0.01,
  tickValue: 1,
  minLot: 0.01,
  maxLot: 100,
  lotStep: 0.01,
}

describe('position sizing', () => {
  it('sizes a USD account to the requested risk', () => {
    const result = computeLotSize(baseInput)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // $75 risk / (172 ticks × $1) = 0.436 → 0.43 lots at a 0.01 step.
    expect(result.lots).toBeCloseTo(0.43, 5)
    expect(result.riskAmount).toBeCloseTo(75, 5)
    expect(result.lossPerLot).toBeCloseTo(172, 5)
    expect(result.riskAtStop).toBeLessThanOrEqual(75)
  })

  it('sizes a ZAR account using the broker tick value', () => {
    const result = computeLotSize({ ...baseInput, tickValue: 18.5 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // $75 / (172 × 18.5 = R3182) = 0.02356 → 0.02 lots.
    expect(result.lots).toBeCloseTo(0.02, 5)
    expect(result.riskAtStop).toBeLessThanOrEqual(75)
  })

  it('respects a 0.1 lot step', () => {
    const result = computeLotSize({ ...baseInput, lotStep: 0.1, minLot: 0.1 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.lots).toBeCloseTo(0.4, 5)
  })

  it('skips when the calculated size is below the minimum lot', () => {
    const result = computeLotSize({
      ...baseInput,
      equity: 500,
      riskPct: 0.25,
      minLot: 0.1,
      lotStep: 0.1,
    })
    expect(result).toEqual(
      expect.objectContaining({ ok: false, reason: 'risk_below_min_lot' }),
    )
  })

  it('skips a trade with no stop-loss distance', () => {
    const result = computeLotSize({ ...baseInput, sl: baseInput.entry })
    expect(result).toEqual(expect.objectContaining({ ok: false, reason: 'no_stop_loss' }))
  })

  it('clamps to the broker maximum lot', () => {
    const result = computeLotSize({ ...baseInput, maxLot: 0.5 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.lots).toBeCloseTo(0.43, 5)
  })

  it('rejects invalid broker constraints', () => {
    const result = computeLotSize({ ...baseInput, tickSize: 0 })
    expect(result).toEqual(expect.objectContaining({ ok: false, reason: 'invalid_input' }))
  })

  it('floors to the lot step without floating-point artefacts', () => {
    expect(floorToLotStep(0.436, 0.01)).toBeCloseTo(0.43, 8)
    expect(floorToLotStep(0.3, 0.1)).toBeCloseTo(0.3, 8)
    expect(floorToLotStep(0.29, 0.1)).toBeCloseTo(0.2, 8)
  })
})
