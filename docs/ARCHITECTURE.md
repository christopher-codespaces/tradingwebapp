# Architecture

GoldPulse Cloud mirrors a master XAUUSD M1 scalping strategy onto retail MT5
accounts. The master broadcasts JSON over HTTPS; the cloud decides, per
subscriber, whether and how to execute, then talks to MetaApi.

## Data flow

```mermaid
flowchart TD
  subgraph Master["Master (customer machine)"]
    EA["GoldM1Scalper + Broadcaster.mqh"]
  end

  subgraph Vercel["Next.js 15 on Vercel (nodejs runtime)"]
    WH["POST /api/webhook/master-signal<br/>verify → validate → dedupe → enqueue"]
    FAN["Fan-out engine<br/>lib/signals/fanout.ts<br/>p-limit · after()"]
    CRON["GET /api/cron/reconcile<br/>every minute"]
    BILL["POST /api/webhooks/billing<br/>Stripe + Paystack"]
    DASH["Dashboard / Admin<br/>React 19 Server Components"]
    ACT["Server Actions<br/>bot · account · billing · admin"]
  end

  subgraph Supabase["Supabase (Postgres + Auth + Realtime)"]
    SIG[("master_signals")]
    DEL[("signal_deliveries<br/>UNIQUE(signal_id, account_id)")]
    ACC[("mt5_accounts<br/>+ risk_settings")]
    TRD[("trades + daily_stats")]
    SUB[("subscriptions")]
    FLAG[("system_flags<br/>kill switch")]
    AUD[("audit_log + webhook_logs")]
    RT{{"Realtime"}}
  end

  MA["MetaApi Cloud"]

  EA -->|"X-MASTER-SECRET or HMAC-SHA256"| WH
  WH -->|"insert (dedupe on conflict)"| SIG
  WH -->|"queued deliveries"| DEL
  WH -.->|"200 immediately"| EA
  WH --> FAN

  FAN -->|"eligible accounts"| ACC
  FAN -->|"entitlement"| SUB
  FAN -->|"kill switch"| FLAG
  FAN -->|"read status"| DEL
  FAN -->|"market order / modify / close"| MA
  FAN -->|"trades + daily_stats"| TRD
  FAN -->|"audit + outcome"| AUD

  CRON --> MA
  CRON --> TRD
  CRON -->|"recompute"| SIG

  BILL --> SUB
  BILL --> AUD

  DASH -->|"RLS, anon key"| ACC
  DASH --> TRD
  DASH --> SUB
  ACT -->|"service role after auth check"| ACC
  ACT --> AUD

  TRD --> RT
  ACC --> RT
  RT -->|"postgres_changes"| DASH
```

## Request path: one master signal

1. **Authenticate.** `verifyMasterRequest()` accepts either
   `X-MASTER-SECRET` (constant-time compare) or the HMAC upgrade
   (`X-MASTER-SIGNATURE` + `X-MASTER-TIMESTAMP`, ±10 s window). Failure writes a
   `webhook_logs` row and returns 401.
2. **Validate.** Zod (`masterSignalSchema`) rejects unknown events, string
   numbers, non-integer tickets and non-positive prices. `ENTRY` signals older
   than `MAX_SIGNAL_AGE_MS` are rejected with 408; management events are never
   rejected for age.
3. **Persist + dedupe.** Insert into `master_signals`; a unique violation on
   `signal_id` returns `{duplicate:true}` with 200. Deliveries are inserted with
   `ON CONFLICT DO NOTHING`, so re-entrancy cannot double-book.
4. **Respond.** The route returns `{accepted, queued, skipped}` before any broker
   call. Fan-out runs in `after()` with `runtime = 'nodejs'` and
   `maxDuration = 60`.
5. **Fan out.** `p-limit(FANOUT_CONCURRENCY)` over queued deliveries. Per
   account: entitlement → bot enabled → connection → daily guard →
   duplicate-position check → symbol resolution → spread/slippage → sizing →
   order. Every outcome is written back to `signal_deliveries` with latency.

## Ordering and failure semantics

| Event | Blocked by entitlement | Blocked by lockout | Blocked by kill switch | Retried |
| --- | --- | --- | --- | --- |
| `ENTRY` | yes | yes | yes | transient only |
| `TRAIL_SL` / `BREAKEVEN` | no | no | no | transient only |
| `CLOSE` | no | no | no | transient only |

`TRAIL_SL`/`BREAKEVEN` additionally reject any move that would widen the stop:
a BUY stop must increase, a SELL stop must decrease.

## Trust boundaries

| Boundary | Control |
| --- | --- |
| Master → webhook | shared secret or HMAC + ±10 s timestamp window |
| Browser → server actions | Supabase session cookie, `requireUser()`/`requireAdmin()` |
| Browser → database | RLS + column grants; ciphertext columns revoked |
| Billing providers → webhook | Stripe signature / Paystack HMAC-SHA512, raw body |
| Cron → route | `Bearer CRON_SECRET`, constant-time compare |
| Server → MetaApi | `METAAPI_TOKEN` (server only) |

## Scale notes

- Each signal is one row plus N delivery rows; fan-out concurrency is bounded by
  `FANOUT_CONCURRENCY` (default 20) to stay inside MetaApi rate limits.
- The reconcile cron is capped at 200 accounts per run with 10-way parallelism.
  Beyond that, shard by `account_id` hash across multiple cron entries.
- Realtime only drives `router.refresh()`; no business logic runs in the browser.
