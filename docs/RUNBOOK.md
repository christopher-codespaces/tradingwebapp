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
2. Update the Vercel env var.
3. Vercel Cron injects `Authorization: Bearer $CRON_SECRET` automatically for
   project cron jobs. If you call the route from elsewhere, update that caller.
4. Confirm success: `/api/cron/reconcile` returns `{"ok":true,...}` in the Vercel
   logs at the next minute boundary.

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
2. Run `supabase/migrations/001_init.sql` (idempotent) on the target project.
3. Set every variable in `.env.example` in Vercel (Production + Preview).
4. Vercel → Cron: confirm `/api/cron/reconcile` runs every minute (`vercel.json`).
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
- Vercel Cron requires the `CRON_SECRET` env var to be present in Production.
