# Assumptions

## Part A — Bot chart "Failed to fetch"
- Root cause: the chart fetched market data directly from the browser to `https://api.binance.com/api/v3/klines`, which fails in the browser (CORS/network) and exposed no server-side gating. Replaced with an authenticated `/api/chart/candles` route handler that checks the session and subscription via `canExecuteLiveTrades`, validates params with Zod, applies a 10s timeout, caches for 5s, and returns typed JSON. Market data is fetched server-side only.
- Candles use Binance `PAXGUSDT` as a gold proxy for XAUUSD M1/M5/M15 since no XAUUSD candle provider is configured; timeframe buttons map to Binance intervals.
- `lightweight-charts` (already a dependency) renders candlesticks with entry/exit/SL overlays.

## Part B — Redesign
- Reused existing Tailwind class names where possible but remapped CSS variables to the new warm editorial palette; no second design system remains.
- Serif/sans/mono loaded via `next/font` (Instrument Serif, Inter, JetBrains Mono).
- Nav order follows the spec: Overview, Journal, Chart, Trade History, Connect MT5, Risk Guardrails, Billing, Settings.
- Breakpoints and mobile drawer implemented in `components/app/app-shell.tsx`.
- Demo data from mockups was never shipped; all numbers come from real Supabase data or honest empty states.

## Part C — Bot Journal
- `journal_entries` added in `supabase/migrations/002_journal.sql` with RLS: paying members (active/trialing) read published entries, admins read/write all, service role writes, anonymous gets nothing; `public_journal_teaser` view exposes one recent published entry's headline + first 140 chars.
- The writer (`lib/journal/writer.ts`) is deterministic and template-based, not an LLM, so entries never fabricate price levels, indicators, news or rationale beyond the logged `context`.
- `context` is an optional addition to the master-signal Zod schema and is backward compatible.
- New event types `SESSION_OPEN`, `SKIP`, `DAY_RECAP` are accepted by the schema and persisted as journal entries; subscriber execution ignores them (they do not open trades).
- Admin edit-before-publish/unpublish UI is minimal; status toggles are supported via the table and RLS policies.
- `is_paying_member(uid)` SQL function mirrors `canExecuteLiveTrades` (active or trialing).
