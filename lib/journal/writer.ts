import type { MasterSignalInput } from '@/lib/signals/schema'

export interface JournalDraft {
  entryType:
    | 'SESSION_OPEN'
    | 'ENTRY'
    | 'MANAGEMENT'
    | 'EXIT'
    | 'SKIP'
    | 'DAY_RECAP'
  session: 'ASIAN' | 'LONDON' | 'NEW_YORK' | 'OFF' | null
  headline: string
  body: string
  facts: Record<string, unknown>
  outcome: 'WIN' | 'LOSS' | 'BREAKEVEN' | null
  pips: number | null
}

function sessionFromContext(ctx: MasterSignalInput['context']): JournalDraft['session'] {
  return ctx?.session ?? null
}

function sessionLabel(s: JournalDraft['session']): string {
  if (s === 'ASIAN') return 'the Asian session'
  if (s === 'LONDON') return 'London'
  if (s === 'NEW_YORK') return 'New York'
  if (s === 'OFF') return 'the off-hours'
  return 'the session'
}

export function buildJournalDraft(signal: MasterSignalInput): JournalDraft {
  const ctx = signal.context
  const session = sessionFromContext(ctx)
  const trigger = (ctx?.trigger ?? []).join(', ')
  const candle = ctx?.candle
  const facts: Record<string, unknown> = {
    event: signal.event,
    signal_id: signal.signal_id,
    master_ticket: signal.master_ticket,
    symbol: signal.symbol,
    side: signal.side,
    price: signal.price,
    sl: signal.sl,
    tp: signal.tp,
    lots: signal.lots,
    master_equity: signal.master_equity,
    ts: signal.ts,
    context: ctx ?? null,
  }

  if (signal.event === 'SESSION_OPEN') {
    return {
      entryType: 'SESSION_OPEN',
      session,
      headline: `Opened ${sessionLabel(session)} session`,
      body: `I'm opening ${sessionLabel(session)}. ${ctx?.skip_reason ? `Note: ${ctx.skip_reason}.` : 'Watching XAUUSD M1 for a clean setup.'}`,
      facts,
      outcome: null,
      pips: null,
    }
  }

  if (signal.event === 'SKIP') {
    return {
      entryType: 'SKIP',
      session,
      headline: `Skipped a ${signal.side} setup`,
      body: `I saw a ${signal.side} on ${signal.symbol} but stayed out${ctx?.skip_reason ? `: ${ctx.skip_reason}` : ''}. No trade taken.`,
      facts,
      outcome: null,
      pips: null,
    }
  }

  if (signal.event === 'DAY_RECAP') {
    return {
      entryType: 'DAY_RECAP',
      session,
      headline: `Day recap`,
      body: `End of day. Master equity ${signal.master_equity}. Reviewed the session and noted what worked and what didn't.`,
      facts,
      outcome: null,
      pips: null,
    }
  }

  if (signal.event === 'ENTRY') {
    const entryPrice = signal.price
    const sl = signal.sl
    const spread = ctx?.spread_points
    const trig = trigger ? `Triggered by ${trigger}.` : ''
    const candleLine = candle ? ` Candle O ${candle.o} H ${candle.h} L ${candle.l} C ${candle.c}.` : ''
    const spreadLine = spread !== undefined ? ` Spread ${spread} points.` : ''
    const slBasis = ctx?.sl_basis ? ` Stop placed ${ctx.sl_basis}.` : ''
    return {
      entryType: 'ENTRY',
      session,
      headline: `${signal.side} ${signal.symbol} at ${entryPrice}`,
      body: `I took a ${signal.side} at ${entryPrice} with the stop under the last swing at ${sl}.${slBasis}${trig ? ' ' + trig : ''}${candleLine}${spreadLine} Sized to my risk rules.`,
      facts,
      outcome: null,
      pips: null,
    }
  }

  if (signal.event === 'BREAKEVEN' || signal.event === 'TRAIL_SL') {
    const newSl = signal.sl
    return {
      entryType: 'MANAGEMENT',
      session,
      headline: `Moved stop to ${newSl}`,
      body: `I moved my stop to ${newSl} on ticket ${signal.master_ticket} to lock in progress. No exit yet, letting it breathe.`,
      facts,
      outcome: null,
      pips: null,
    }
  }

  // CLOSE
  const pips = null
  return {
    entryType: 'EXIT',
    session,
    headline: `Closed ${signal.side} ${signal.symbol}`,
    body: `I closed the ${signal.side} on ${signal.symbol} at ${signal.price}. Ticket ${signal.master_ticket}.`,
    facts,
    outcome: null,
    pips,
  }
}
