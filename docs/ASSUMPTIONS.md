# Assumptions & decisions

This file records every assumption made while building GoldPulse Cloud, and every
place where the implementation makes a deliberate choice the brief did not spell
out. Each item is a decision you can reverse.

## Product & scope

1. **One strategy, one symbol.** The product mirrors `GoldM1Scalper` on XAUUSD
   only. The master always broadcasts `XAUUSD`; each broker's gold contract name
   is resolved per account (`XAUUSD`, `XAUUSDm`, `XAUUSD.`, `GOLD`, …) with a
   manual override available at connect time.
2. **The master runs on a customer-operated MT5 terminal.** GoldPulse Cloud is
   the *slave* side. The MQL5 broadcaster in `/mql5` is the only piece that runs
   on the master machine. The demo EA in that folder places a test trade on
   purpose; it is not the strategy.
3. **Pricing is illustrative but real in structure.** Starter R299/$19 and Pro
   R699/$49 monthly, with roughly two months free on annual. Amounts live in
   `lib/billing/plans.ts`; provider price/plan ids come from env so the values
   can change without a deploy.
4. **Paystack is offered alongside Stripe, not instead of it.** Paystack covers
   ZAR cards and EFT; Stripe covers international cards. Both write the same
   `subscriptions` row.

## Security

5. **`trades` and `daily_stats` are read-only for clients.** The brief said users
   may `SELECT/UPDATE` their own rows there. Allowing a client to write its own
   P&L or trade counts would let a user fake performance and defeat the daily
   limit guard, so only `SELECT` is granted. Users can still update
   `profiles` (name/country), `mt5_accounts` (bot switch, symbol override) and
   `risk_settings`.
6. **`profiles.role` is protected with a column grant**, not just RLS: the
   `authenticated` role can update `full_name` and `country` only.
7. **Ciphertext columns are revoked from `authenticated`/`anon` entirely**, and
   `mt5_accounts_safe` (a `security_invoker` view) is the app's read path. The
   service-role key is the only way to read `encrypted_password`/`enc_iv`/
   `enc_tag`.
8. **The connect flow sends the password twice.** `/api/mt5/test-connection`
   provisions the account with it; the client then submits the verified
   `metaapiAccountId` plus the password to the `saveAccount` server action, which
   encrypts it. Neither copy is persisted before verification, and neither is
   logged. (Avoiding the second transmission would require handing the browser a
   server-encrypted token; this trade-off was chosen for clarity.)
9. **CSP allows `'unsafe-inline'` for scripts.** Next.js emits inline bootstrap
   scripts; a nonce-based policy would need a custom document per request. The
   rest of the policy (`frame-ancestors 'none'`, `object-src 'none'`,
   `base-uri 'self'`, explicit `connect-src`) is strict. `'unsafe-eval'` is only
   granted in development.
10. **Rate limiting is in-memory per instance.** Documented limits (see
    `lib/rate-limit.ts` and the RUNBOOK) are enforced per lambda instance. The
    webhook's real gate is the shared secret / HMAC, not the bucket. Swap
    `consume`/`rateLimit` for Redis if you need cross-instance guarantees.
11. **HMAC takes precedence.** If HMAC headers are present they must validate;
    the server never falls back to the shared secret (a downgrade would defeat
    replay protection).

## Data model

12. **`master_trades` is a physical table** derived from broadcast signals
    (`ENTRY` price/lots paired with the `CLOSE` price) so that
    `public_recent_master_trades` can be an anonymised, indexable view. The brief
    asked for a view; a view over `trades` would have exposed subscriber rows and
    duplicated each master trade once per subscriber.
13. **Master P&L is computed with the XAUUSD contract size of 100 oz per lot**
    and the master's own reported price and lots. This is an estimate of the
    master's performance, labelled as such, and never mixed with subscriber P&L.
14. **`signal_id` is unique** on `master_signals`, and
    `(signal_id, account_id)` is unique on `signal_deliveries`. Both uniqueness
    constraints are the idempotency mechanism; there is no in-memory dedupe cache.
15. **`trades.master_ticket` + `account_id` + `status='open'`** is the mapping
    from a master signal to a slave position, backed by the MetaApi `clientId`
    (`gp_` + hash, 26 chars — MetaApi's limit).
16. **Management events bypass entitlement, lockout and kill-switch checks.**
    `TRAIL_SL`, `BREAKEVEN` and `CLOSE` are always queued, because stranding a
    user's position is a worse outcome than letting an unpaid user exit a trade.
    The kill switch therefore stops *new risk*, not exits.
17. **The daily trading day is UTC** (`tradingDayKey()`), configurable via
    `DAILY_RESET_TZ` for documentation/UI copy. Changing the reset timezone
    requires changing `tradingDayKey` — it is kept in one place so cron and
    fan-out can never disagree.

## Execution

18. **MetaApi SDK access is typed structurally.** `metaapi.cloud-sdk` ships
    hand-written declarations that drift between releases, so
    `lib/mt5/metaapi.adapter.ts` declares the exact surface it uses and casts once
    at the SDK boundary. This is the only cast of its kind in the codebase and it
    contains an SDK upgrade to one file.
19. **Retries:** transient MetaApi errors (timeouts, 429, 5xx) retry up to 3
    times with exponential backoff. Definitive broker rejections (TradeError,
    ValidationError, NotFoundError) never retry. `openMarket` retries with the
    same `clientId`, which MetaApi deduplicates.
20. **An unbooked fill is closed immediately.** If the broker fills an order but
    the `trades` insert fails, the position is closed; an unmanaged position is
    worse than a missed trade. The failure is logged and audited.
21. **Close economics prefer realised deals** (`getDealsByPosition`, summing
    profit + commission + swap) and fall back to the pre-close position snapshot
    when history has not propagated yet.
22. **Spread and slippage guards** are permissive defaults (60 / 30 points) and
    are env-configurable. They protect against mirroring into a gap.
23. **Reconcile runs every minute** via Vercel Cron (see `vercel.json`), capped at
    200 accounts per run, 10-way parallel. It repairs missed closes, closes
    orphaned `gp_` positions, refreshes snapshots, marks disconnected accounts and
    recomputes master stats.

## Frontend

24. **Dashboard live updates use Realtime → `router.refresh()`**, debounced to
    once per second, instead of client-side state duplication. The server
    components stay the single source of truth for balances and P&L.
25. **The bot toggle is optimistic in intent, conservative in effect**: the
    server action re-validates subscription, connection status and the kill
    switch before flipping `is_bot_enabled`.
26. **Trades table paginates and exports client-side** over the most recent 200
    trades fetched by the server. A purpose-built export endpoint was not added.
27. **No web font download at build time.** The design uses a system UI font
    stack so a build never fails on a Google Fonts fetch.
28. **Empty states are honest.** If `master_stats` has no trades, the landing
    page renders "Collecting live track record" instead of placeholder numbers.

## Operations

29. **Billing webhooks are idempotent per provider event id**
    (`processed_billing_events`). A claim is inserted first; if processing fails
    the claim is released so the provider's retry can be applied.
30. **`past_due`/`cancelled` blocks ENTRY immediately** but keeps managing open
    positions; this is enforced in the fan-out, not only in the UI.
31. **Admin reads use the service-role client** because RLS would otherwise
    require an `is_admin()` round-trip per table; every admin *write* goes through
    a server action that first calls `requireAdmin()` and then writes `audit_log`.
32. **Non-admins get a 404 on `/admin`**, never a 403, so the route's existence
    is not disclosed.
