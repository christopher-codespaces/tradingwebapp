# Runbook

Operational procedures for GoldPulse Cloud. Everything below assumes you have
access to the Vercel project and the Supabase project.

---

## 1. Emergency kill switch

**Effect:** new `ENTRY` executions stop for every account immediately (checked at
enqueue *and* per delivery). Existing positions keep their stop losses and still
receive `TRAIL_SL` / `BREAKEVEN` / `CLOSE`.

**How to engage**
1. Sign in as an admin and open `/admin`.
2. Click **Emergency kill switch**, enter a reason, confirm.
3. Confirm the badge flips to **Kill switch on** and the dashboard shows the
   "Global trading pause is active" banner.

**Under the hood**
```sql
-- Inspect
select key, value, updated_at from public.system_flags where key = 'global_kill_switch';
```
The value is `{"enabled": true|false, "reason": string, "updatedBy": uuid, "updatedAt": iso}`.
Each change writes `audit_log` with action `system.kill_switch_on|off`.

**If the UI is unavailable**
```sql
update public.system_flags
set value = jsonb_build_object('enabled', true, 'reason', 'manual db intervention'),
    updated_at = now()
where key = 'global_kill_switch';
```
(Manual SQL bypasses the audit trail — add a note in your incident channel.)

**To resume:** same dialog, **Resume trading**. Verify a test signal fans out to
one `executed` delivery before announcing recovery.

---

## 2. Rotating secrets

### `MASTER_WEBHOOK_SECRET`
1. Generate: `openssl rand -hex 32`.
2. Update the Vercel env var, redeploy.
3. Update `InpMasterSecret` on the master EA and recompile/re-attach.
4. Send a test signal. `401 invalid_secret` means one side is still stale.

Run step 2 and 3 back-to-back: webhook authentication is all-or-nothing, so
signals sent in between are rejected (they are logged and visible in
Admin → Webhook logs).

### `ENCRYPTION_KEY`
Rotating this key **breaks every stored MT5 password**, because only the
ciphertext is stored.

1. Announce a maintenance window and engage the kill switch.
2. For each connected account, either:
   - ask the user to re-enter the password (simplest), or
   - run a migration with the old and new keys:
     ```sql
     -- conceptual: read ciphertext with the old key in a script, re-encrypt
     -- with the new key, write back. Never do this in SQL: perform it in a
     -- Node script using lib/crypto/aes.ts with both keys.
     ```
3. Update `ENCRYPTION_KEY`, redeploy, verify a `decrypt` round-trip locally
   (`npm run test -- tests/aes.test.ts`).
4. Re-verify each account from `/dashboard/connect` (the **Re-test connection**
   path) and disengage the kill switch.

### `CRON_SECRET`
1. `openssl rand -hex 32`.
2. Update the Vercel env var and redeploy.
3. The every-minute schedule lives in Supabase (§11) and reads the token from
   Vault, so rotate it there too:
   ```sql
   select vault.update_secret(
     (select id from vault.secrets where name = 'cron_secret'),
     '<new value>'
   );
   ```
   No reschedule is needed: the job reads Vault on every run.
4. Confirm success: `select status_code, created from net._http_response order by
   id desc limit 5;` shows `200` within two minutes, and the reconcile summary
   appears in the Vercel logs.

### MetaApi token / Stripe / Paystack keys
Rotate in the provider dashboard, update the Vercel env var, redeploy, then
verify:
- MetaApi: Admin → any account → **Re-sync** returns success.
- Stripe: send a test webhook; expect `200 {"received":true}`.
- Paystack: same endpoint, `x-paystack-signature` path.

---

## 3. Replaying a failed signal

Deliveries are idempotent per `(signal_id, account_id)`, so replaying is safe.

1. Identify the signal: **Admin → Signals & deliveries** → open the signal → note
   the `account_id`s with `failed` status and the error text.
2. Fix the cause (e.g. re-enable the account, top up MetaApi quota).
3. Replay from SQL:
   ```sql
   -- Reset only the failed deliveries so the engine retries them.
   update public.signal_deliveries
   set status = 'queued', error = null, skip_reason = null
   where signal_id = '<signal uuid>'
     and status = 'failed';
   ```
4. Trigger processing. The webhook already ran, so either:
   - wait for the reconcile cron (it does not re-run fan-out), or
   - POST the original payload again **with a new `signal_id`** (the original
     `signal_id` will short-circuit as a duplicate), or
   - call the internal replay path from a Node script:
     ```ts
     import { processSignal } from '@/lib/signals/fanout'
     import { createSupabaseAdminClient } from '@/lib/supabase/server'
     await processSignal(createSupabaseAdminClient(), '<signal uuid>')
     ```
     This is what we recommend: it re-processes only `queued` deliveries.
5. Verify each previously failed delivery is now `executed`, or has a specific
   `skip_reason` (e.g. `max_trades_reached`).

> **Do not** re-send a `CLOSE` payload with a new `master_ticket`: closes map by
> ticket, so a changed ticket will simply be skipped as `no_open_position`.

---

## 4. Daily lockouts

A lockout is per account per UTC day and is recomputed from `trades` on every
close (and by the cron):

```sql
select account_id, trade_date, trades_used, realized_pnl, locked_out, lock_reason
from public.daily_stats
where account_id = '<uuid>'
order by trade_date desc
limit 5;
```

Lockout reasons: `daily_max_loss`, `daily_profit_target`, `max_trades_per_day`.

To lift a lockout early (support discretion only), delete today's row — it will be
recomputed on the next close:
```sql
delete from public.daily_stats
where account_id = '<uuid>' and trade_date = current_date;
```

---

## 5. Stuck or orphaned positions

The reconcile cron closes positions that carry a `gp_` client id but are not
booked in `trades` (action `trade.orphan_closed` in `audit_log`).

Manual check:
```sql
select id, account_id, slave_ticket, status, opened_at
from public.trades
where account_id = '<uuid>' and status = 'open';
```
If a slave position is open at the broker but missing here, replay the master
`ENTRY` signal for that account (see §3) or close it manually at the broker and
mark the row closed:

```sql
update public.trades
set status = 'closed', closed_at = now(), exit_price = <price>, net_profit = <pnl>
where id = '<trade uuid>';
```

---

## 6. Webhook debugging

Live log (Admin → Webhook logs) shows direction, route, status code, a payload
hash and the error. The hash is a SHA-256 prefix of the raw body, so you can
correlate a customer report with a log row without storing the payload.

Rejection reasons returned by the API:

| Status | Reason | Meaning |
| --- | --- | --- |
| 401 | `missing_secret` / `invalid_secret` | Header absent or secret mismatch |
| 401 | `stale_timestamp` / `invalid_signature` | HMAC replay window exceeded or wrong signature |
| 400 | `detail: ...` | Zod validation failure (field name and message included) |
| 408 | `stale_entry` | `ENTRY` older than `MAX_SIGNAL_AGE_MS` |
| 429 | — | Per-IP rate limit (300/min) |
| 503 | — | Server env missing (`MASTER_WEBHOOK_SECRET`, Supabase keys) |

---

## 7. Deployment checklist

1. `npm run lint && npx tsc --noEmit && npm run test && npm run build`.
2. Run `supabase/migrations/001_init.sql`, `002_journal.sql`,
   `003_master_monitor.sql` and `003_reconcile_schedule.sql` (all idempotent) on
   the target project. The last one needs the Vault secrets from §11 first.
3. Set every variable in `.env.example` in Vercel (Production + Preview).
4. Schedule: confirm the pg_cron job `reconcile-every-minute` exists (§11).
   `vercel.json` intentionally has no crons — Hobby rejects anything more
   frequent than once a day.
5. Stripe/Paystack webhook endpoints point at `/api/webhooks/billing`.
6. Promote your own user to admin:
   `update public.profiles set role = 'admin' where email = 'you@example.com';`
7. Send a signed test signal and confirm one `executed` delivery.
8. Toggle the kill switch on and off; confirm both banner states.

---

## 8. Known limits

- Rate limiting is per serverless instance (see `docs/ASSUMPTIONS.md` §10).
- MetaApi rate limits apply per token; keep `FANOUT_CONCURRENCY` conservative
  (20) as subscriber count grows.
- The reconcile cron processes at most 200 accounts per minute.
- The reconcile schedule runs from Supabase pg_cron (§11), not `vercel.json`:
  Vercel Hobby allows only once-a-day crons. `CRON_SECRET` must still be set in
  Production so the route authorises the call.
- Hobby functions cap at 300 s; the reconcile route keeps `maxDuration = 60` and
  stops starting new accounts after 45 s.

---

## 9. Live master bot monitor

`/admin/master-monitor` (admin-only) shows the AWS master's pulse: bot state,
reason, live balance/equity, today's trades and P&L, all-time win rate and
profit factor, plus a merged feed of trades and status events. The page and the
dashboard widget poll `/api/monitor/status` every 10 seconds.

### Data path

```
GoldM1Scalper_CloudMaster (AWS MT5)
  ├─ every M1 close ──► POST /api/webhook/bot-heartbeat ──► master_bot_status (singleton)
  │                                                   └──► master_bot_events (state changes + ORDER_ARMED…)
  └─ ENTRY / TRAIL_SL / BREAKEVEN / CLOSE ──► POST /api/webhook/master-signal
```

Both endpoints authenticate with the same `MASTER_WEBHOOK_SECRET`
(`X-MASTER-SECRET`, or `X-MASTER-TIMESTAMP` + `X-MASTER-SIGNATURE`).

### Heartbeat payload

```json
{
  "account_number": "486381041",
  "balance": 10240.55,
  "equity": 10251.10,
  "floating_pnl": 10.55,
  "bot_state": "SCANNING",
  "state_reason": "Watching XAUUSD M1 momentum (above 50-EMA, buy side armed)",
  "daily_trades_used": 1,
  "max_trades_per_day": 2,
  "daily_pnl": -12.40,
  "open_positions": 0,
  "timestamp": 1796386214000,
  "event": "HEARTBEAT",
  "stats": {
    "total_trades": 42,
    "winning_trades": 25,
    "win_rate": 59.52,
    "profit_factor": 1.84,
    "net_profit": 640.20,
    "max_drawdown": 85.00
  }
}
```

`bot_state` is one of `SCANNING`, `IN_TRADE`, `DAILY_LOCKED`,
`OUTSIDE_SESSION`. `event` is optional (`HEARTBEAT` by default) and accepts
`ORDER_ARMED`, `BREAKEVEN`, `TRAIL_SL`, `TRADE_CLOSED`, `INFO` for explicit feed
entries. A `master_bot_events` row is only written when the state or reason
changes, so one pulse per minute does not flood the feed. Events older than 7
days are pruned hourly.

A heartbeat older than two minutes is rendered as **No signal from master** in
the UI — check MetaTrader on the AWS instance, `InpCloudBaseUrl` and the
WebRequest allow-list.

---

## 10. Creating an admin / monitor login

Sanele's account is a normal Supabase email/password user promoted to
`role = 'admin'`. Admins can read the monitor, the journal and every operations
console without a paid subscription.

```bash
node --env-file=.env.local scripts/create-admin.mjs \
  <email> '<password at least 12 chars>' "Sanele Biyela"
```

The script creates the auth user (or resets the password if the email already
exists), sets `profiles.role = 'admin'` and repairs a missing profile row. It
uses the service-role key, so run it locally — never from the browser.

SQL fallback (existing user):

```sql
update public.profiles set role = 'admin' where email = '<email>';
```

Verify: sign in at `/login`, open `/admin/master-monitor`. A non-admin gets a
404 on that route and a 403 from `/api/monitor/status`.

---

## 11. Reconcile schedule (Supabase pg_cron + pg_net)

Vercel Hobby only allows cron jobs that run **at most once per day**, so the
every-minute `/api/cron/reconcile` schedule lives in Postgres instead
(`supabase/migrations/003_reconcile_schedule.sql`). `pg_net` POSTs to
`${APP_URL}/api/cron/reconcile` with `Authorization: Bearer $CRON_SECRET`.

### One-time setup (manual)

1. **Store the token in Vault** (Dashboard → SQL editor) using the exact value of
   the `CRON_SECRET` env var:
   ```sql
   select vault.create_secret(
     '<CRON_SECRET value>',
     'cron_secret',
     'Authorization Bearer for /api/cron/reconcile'
   );
   ```
2. **Set the app URL in Vault** — the public HTTPS origin, no trailing slash:
   ```sql
   select vault.create_secret(
     'https://your-app.vercel.app',
     'app_url',
     'Public app origin used by the reconcile cron'
   );
   ```
   To change it later:
   ```sql
   select vault.update_secret(
     (select id from vault.secrets where name = 'app_url'),
     'https://new-origin.example.com'
   );
   ```
3. **Run** `supabase/migrations/003_reconcile_schedule.sql`. It enables
   `pg_cron` and `pg_net`, seeds the run-lock row and (re)creates the job, and is
   idempotent. If the SQL editor cannot create the extensions, enable **pg_cron**
   and **pg_net** under Database → Extensions and run the file again.
4. **Verify** (the route must already be deployed):
   ```sql
   select jobid, jobname, schedule, active from cron.job;
   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
   select id, status_code, created from net._http_response order by id desc limit 5;
   ```
   A `200` (or `202` while a previous run still holds the lock) plus
   `{"ok":true,...}` in the Vercel logs means it is wired correctly.

### Pause / resume

- Pause: `select cron.unschedule('reconcile-every-minute');`
- Resume: re-run the final `cron.schedule(...)` statement from
  `003_reconcile_schedule.sql` (safe to repeat; it unschedules the old job first).
- Never put the secret in the job body — `cron.job` stores its command as plain
  text.

### Why the route is safe to call every minute

- **Overlap guard.** Each invocation claims `system_flags.cron_reconcile_lock`
  with a compare-and-set on `lockedUntil` (120 s TTL) and releases it in a
  `finally`. A second caller gets `{ok:true, skipped:true}` and does no work, so
  two runs cannot reconcile the same trades.
- **Time budget.** The route stops starting new accounts after 45 s
  (`maxDuration = 60`) and reports the remainder as `deferred`; the next minute
  picks them up. All work is state reconciliation (idempotent updates and ticket
  lookups), so a repeated run is harmless.
- **Auth.** Only `Authorization: Bearer $CRON_SECRET` (constant-time compare) is
  accepted; there is no unauthenticated path.

On Vercel Pro, you may move the schedule back into vercel.json.
