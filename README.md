# GoldPulse Cloud

Cloud execution for **GoldM1Scalper** — an XAUUSD M1 momentum scalper — mirrored
onto retail MetaTrader 5 accounts. Traders connect their MT5 account, choose
their own risk, and the strategy runs 24/5 without a VPS or a laptop left on.

Brand name is configurable via `NEXT_PUBLIC_APP_NAME`.

## Stack

- **Next.js 15** (App Router, React 19, Server Components + Server Actions)
- **TypeScript** strict, Zod on every external boundary
- **Supabase** (Postgres + RLS + Auth + Realtime)
- **MetaApi Cloud** for MT5 provisioning and execution
- **Stripe** + **Paystack** subscriptions
- Tailwind CSS + shadcn-style components, Lucide icons, Recharts
- Vitest for the pure logic and the fan-out pipeline

## Quick start

```bash
npm install
cp .env.example .env.local     # fill in the values (see below)
npm run dev                    # http://localhost:3000
```

Then run the database migration: paste `supabase/migrations/001_init.sql` into
the Supabase SQL editor (idempotent). Optionally run `supabase/seed.sql` for
labelled demo performance data.

Promote yourself to admin:

```sql
update public.profiles set role = 'admin' where email = 'you@example.com';
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run lint` | ESLint (Next core-web-vitals + TS rules) |
| `npx tsc --noEmit` | Strict type check |
| `npm run test` | Vitest (AES, HMAC, sizing, entitlements, schema, lockouts, fan-out) |
| `npm run build` | Production build |

## Layout

```
app/
  (marketing)/page.tsx              landing page
  (auth)/login, signup              email/password + Google OAuth
  (app)/dashboard                   live account console
  (app)/dashboard/connect           MT5 connect wizard
  (app)/dashboard/billing           plan + payment management
  (app)/admin                       role-gated operations console
  api/webhook/master-signal         master signal ingest + fan-out
  api/webhooks/billing              Stripe + Paystack
  api/mt5/test-connection           provision / verify an MT5 account
  api/cron/reconcile                per-minute reconciliation
lib/
  crypto/       AES-256-GCM envelope
  signals/      schema, verification, guards, fan-out, master stats
  mt5/          adapter contract, MetaApi implementation, sizing, symbol map
  billing/      plans, entitlements, Stripe, Paystack
  supabase/     server / browser / middleware clients
mql5/           master broadcaster (include file + demo EA + guide)
supabase/       migration + demo seed
docs/           ASSUMPTIONS, ARCHITECTURE, RUNBOOK
```

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — data flow, trust boundaries
- [`docs/RUNBOOK.md`](docs/RUNBOOK.md) — kill switch, secret rotation, replaying signals
- [`docs/ASSUMPTIONS.md`](docs/ASSUMPTIONS.md) — every decision made along the way
- [`mql5/README.md`](mql5/README.md) — how the master broadcasts signals

## Risk warning

Trading leveraged gold and CFDs carries a high risk of loss. Past performance does
not guarantee future results. This software is execution tooling, not financial
advice. Only trade capital you can afford to lose.
