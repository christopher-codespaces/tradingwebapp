# GoldM1Scalper_Broadcaster (MQL5)

This folder is the **master side** of GoldPulse Cloud. A single MetaTrader 5
terminal running your `GoldM1Scalper` EA broadcasts every entry, trailing-stop
change, breakeven move and close to the GoldPulse webhook. The cloud then mirrors
each signal onto every connected subscriber account, sized to that user’s own
risk.

Nothing here changes how the master trades. If the webhook is unreachable, the
EA keeps trading normally; signals are queued and replayed by `OnTimer`.

---

## Files

| File | Purpose |
| --- | --- |
| `GoldM1Scalper_Broadcaster.mqh` | Include file: inputs, JSON payload builder, WebRequest sender, retry queue, optional auto-detection. |
| `GoldM1Scalper_Broadcaster.mq5` | Minimal demo EA showing the four integration points (and a demo entry so you can see end-to-end flow). Use a **demo** account. |
| `README.md` | This file. |

---

## 1. Install

1. In MetaTrader 5: **File → Open Data Folder**.
2. Copy `GoldM1Scalper_Broadcaster.mqh` into `MQL5/Include/`.
3. Copy `GoldM1Scalper_Broadcaster.mq5` into `MQL5/Experts/` (or only take the
   integration points below).
4. In MetaEditor press **F7** (Compile). Fix nothing else — the file compiles
   standalone.

## 2. Allow the webhook URL

MetaTrader blocks all HTTP by default.

1. **Tools → Options → Expert Advisors**.
2. Tick **Allow WebRequest for listed URL**.
3. Add the exact origin of your deployment, for example:

   ```
   https://goldpulse.vercel.app
   ```

   Add the origin only (scheme + host, no path). For local testing add
   `http://127.0.0.1:3000`.
4. Tick **Allow algorithmic trading** in the same dialog, and ensure the
   **Algo Trading** button in the toolbar is green.

## 3. Configure the inputs

| Input | Default | Meaning |
| --- | --- | --- |
| `InpWebhookUrl` | placeholder | Full URL: `https://<host>/api/webhook/master-signal` |
| `InpMasterSecret` | empty | Must equal `MASTER_WEBHOOK_SECRET` on the server (min 16 chars) |
| `InpUseHmac` | `false` | Send `X-MASTER-SIGNATURE` + `X-MASTER-TIMESTAMP` (HMAC-SHA256) instead of the raw secret. Recommended in production. |
| `InpTimeoutMs` | `3000` | WebRequest timeout. Keep it short: a slow webhook must never stall trading. |
| `InpRetries` | `2` | Immediate retries before a payload is queued. |
| `InpMagic` | `920250` | Magic number of the master EA. Auto-detection ignores other trades. |
| `InpVerboseLog` | `true` | Print send results and errors to the Experts tab. |
| `InpMinTrailStep` | `20` | Only broadcast a `TRAIL_SL` when the stop improved by at least this many points. |
| `InpRetryIntervalSec` | `5` | `OnTimer` flush interval. |
| `InpQueueMax` | `50` | Queue depth; the oldest payload is dropped beyond this. |
| `InpAutoDetect` | `false` | Derive events from `OnTradeTransaction` (no edits to strategy logic). |
| `InpMasterEquityOverride` | `0` | `0` = read live equity. |

> **Clock accuracy matters.** `ts` is sent in UTC milliseconds from `TimeGMT()`.
> The server rejects `ENTRY` signals older than `MAX_SIGNAL_AGE_MS` (default
> 5 seconds), so keep the master machine’s clock synchronised (Windows time sync
> is usually enough).

## 4. Integrate with GoldM1Scalper

Four calls are all that is required:

```mql5
#include <GoldM1Scalper_Broadcaster.mqh>

int OnInit()
{
   if(!Broadcaster_Init())        // 1. start the broadcaster
      return INIT_FAILED;
   ...
}

void OnDeinit(const int reason)
{
   Broadcaster_Deinit();          // 2. flush the queue on shutdown
}

void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   Broadcaster_OnTradeTransaction(trans);   // 3. optional auto-detection
   ...
}
```

**4. Broadcast explicitly** wherever your strategy acts:

```mql5
Broadcaster_Entry(ticket, "BUY", entryPrice, stopLoss, takeProfit, lots);
Broadcaster_TrailSL(ticket, newStopLoss);
Broadcaster_Breakeven(ticket, entryPrice);
Broadcaster_Close(ticket, closePrice);
```

If you enable `InpAutoDetect`, calls 4 become optional — the broadcaster derives
entries and closes from `DEAL_ADD` deals and SL changes from
`TRADE_TRANSACTION_POSITION`, filtered by `InpMagic`.

### Keeping `ticket` consistent

`master_ticket` is the **master’s position identifier**. Always pass the
position ticket (`result.order` for a market deal, or `POSITION_IDENTIFIER`),
not an order ticket that may already be filled. The cloud uses this value to map
a master trade to each mirrored slave position, so it must stay stable from
entry to close.

## 5. Wire contract

```json
{
  "signal_id": "123456:ENTRY:7",
  "event": "ENTRY",
  "master_ticket": 123456,
  "symbol": "XAUUSD",
  "side": "BUY",
  "price": 2650.12,
  "sl": 2648.40,
  "tp": 0,
  "lots": 0.10,
  "master_equity": 10000.00,
  "ts": 1733300000123
}
```

| Field | Notes |
| --- | --- |
| `signal_id` | Unique per event: `<ticket>:<EVENT>:<sequence>`. Duplicates are ignored server-side. |
| `event` | `ENTRY`, `TRAIL_SL`, `BREAKEVEN`, `CLOSE`. |
| `sl` / `tp` | `0` means “no stop/take”. `ENTRY` without a stop loss is skipped by the server. |
| `ts` | UTC milliseconds. `ENTRY` older than 5 s is rejected; management events are always processed. |

Headers:

- Shared secret: `X-MASTER-SECRET: <secret>`
- HMAC (`InpUseHmac = true`):
  - `X-MASTER-TIMESTAMP: <unix seconds or ms>`
  - `X-MASTER-SIGNATURE: hex(HMAC_SHA256(secret, timestamp + "." + body))`

## 6. Test it with curl

Shared-secret mode:

```bash
curl -i -X POST "https://<your-host>/api/webhook/master-signal" \
  -H "Content-Type: application/json" \
  -H "X-MASTER-SECRET: $MASTER_WEBHOOK_SECRET" \
  -d '{
    "signal_id": "test-1:ENTRY:1",
    "event": "ENTRY",
    "master_ticket": 900001,
    "symbol": "XAUUSD",
    "side": "BUY",
    "price": 2650.12,
    "sl": 2648.40,
    "tp": 0,
    "lots": 0.10,
    "master_equity": 10000.00,
    "ts": '"$(date +%s000)"'
  }'
```

Expected: `200` with `{"accepted":true,...}`. Sending the same `signal_id` again
returns `{"duplicate":true}` and never opens a second trade.

HMAC mode:

```bash
TS=$(date +%s)
BODY='{"signal_id":"test-2:ENTRY:1","event":"ENTRY","master_ticket":900002,"symbol":"XAUUSD","side":"BUY","price":2650.12,"sl":2648.40,"tp":0,"lots":0.10,"master_equity":10000.00,"ts":'"${TS}000"'}'
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$MASTER_WEBHOOK_SECRET" -hex | awk '{print $2}')

curl -i -X POST "https://<your-host>/api/webhook/master-signal" \
  -H "Content-Type: application/json" \
  -H "X-MASTER-TIMESTAMP: $TS" \
  -H "X-MASTER-SIGNATURE: $SIG" \
  --data "$BODY"
```

## 7. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `4060` in the Experts log | URL not added under **Tools → Options → Expert Advisors → Allow WebRequest for listed URL**. |
| `401` | Secret mismatch, or HMAC enabled on one side only. |
| `408 stale_entry` | Master clock drifting, or a queued ENTRY replayed too late. Management events are unaffected. |
| `400` with `detail` | Payload rejected by Zod — check field names and numeric types (no strings). |
| Signals sent but no trades opened | Check the dashboard banner: subscription status, kill switch, lockout, spread/slippage guard and per-day trade limit all block `ENTRY` by design. Each reason is visible in **Admin → Signals & deliveries**. |

## 8. Safety notes

- WebRequest is blocking for up to `InpTimeoutMs`. Keep it short (3000 ms) and
  never call it from a tight tick loop — the broadcaster throttles `TRAIL_SL`
  with `InpMinTrailStep`.
- The broadcaster never calls `OrderSend` and never throws; a failed webhook
  cannot alter the master’s trading.
- The Strategy Tester blocks WebRequest. Test on a demo account over live data.
- Use HMAC in production: it makes a captured request unusable after 10 seconds.
