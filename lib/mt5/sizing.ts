/**
 * Position sizing for mirrored trades.
 *
 *   riskAmount  = equity × (risk_pct / 100)
 *   slDistance  = |entry − sl|
 *   lossPerLot  = (slDistance / tickSize) × tickValue
 *   rawLots     = riskAmount / lossPerLot
 *   lots        = floor to lotStep, clamp [minLot, maxLot]
 *
 * If the floored size is below `minLot` the trade is skipped
 * (reason: 'risk_below_min_lot') rather than silently taking more risk than the
 * user asked for.
 *
 * Account currency (USD / ZAR / anything else) needs no special handling:
 * `tickValue` from the broker is already denominated in the account currency.
 */

export interface SizingInput {
  equity: number
  riskPct: number
  entry: number
  sl: number
  tickSize: number
  tickValue: number
  minLot: number
  maxLot: number
  lotStep: number
}

export type SizingSkipReason = 'risk_below_min_lot' | 'invalid_input' | 'no_stop_loss'

export type SizingResult =
  | {
      ok: true
      lots: number
      riskAmount: number
      lossPerLot: number
      rawLots: number
      riskAtStop: number
    }
  | { ok: false; reason: SizingSkipReason; detail: string }

const EPSILON = 1e-9

function round(value: number, decimals = 8): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/** Floor a raw volume to the broker's lot step, avoiding 0.29999999 artefacts. */
export function floorToLotStep(rawLots: number, lotStep: number): number {
  if (!Number.isFinite(rawLots) || lotStep <= 0) return 0
  const steps = Math.floor(rawLots / lotStep + EPSILON)
  return round(steps * lotStep, 8)
}

export function computeLotSize(input: SizingInput): SizingResult {
  const { equity, riskPct, entry, sl, tickSize, tickValue, minLot, maxLot, lotStep } = input

  const numeric = [equity, riskPct, entry, sl, tickSize, tickValue, minLot, maxLot, lotStep]
  if (numeric.some((value) => !Number.isFinite(value)) || tickSize <= 0 || tickValue <= 0) {
    return { ok: false, reason: 'invalid_input', detail: 'Non-numeric or non-positive symbol/account values' }
  }
  if (equity <= 0) {
    return { ok: false, reason: 'invalid_input', detail: 'Account equity is zero or negative' }
  }
  if (riskPct <= 0) {
    return { ok: false, reason: 'invalid_input', detail: 'Risk percentage must be positive' }
  }
  if (minLot <= 0 || maxLot < minLot || lotStep <= 0) {
    return { ok: false, reason: 'invalid_input', detail: 'Invalid lot constraints from broker' }
  }

  const slDistance = Math.abs(entry - sl)
  if (slDistance < EPSILON) {
    return { ok: false, reason: 'no_stop_loss', detail: 'Entry equals stop loss' }
  }

  const slTicks = slDistance / tickSize
  const lossPerLot = round(slTicks * tickValue, 8)
  if (lossPerLot <= 0) {
    return { ok: false, reason: 'invalid_input', detail: 'Loss per lot computed as zero' }
  }

  const riskAmount = round(equity * (riskPct / 100), 8)
  const rawLots = riskAmount / lossPerLot
  const floored = floorToLotStep(rawLots, lotStep)

  if (floored + EPSILON < minLot) {
    return { ok: false, reason: 'risk_below_min_lot', detail: `Required ${round(rawLots, 4)} lots is below min lot ${minLot}` }
  }

  const lots = round(Math.min(Math.max(floored, minLot), maxLot), 8)
  const riskAtStop = round(lots * lossPerLot, 2)

  return { ok: true, lots, riskAmount, lossPerLot, rawLots: round(rawLots, 6), riskAtStop }
}
