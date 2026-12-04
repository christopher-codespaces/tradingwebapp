# Gold 50 EMA Touch V29 — wired into GoldPulse Cloud

This folder adds **Sanele's Gold 50 EMA Touch V29** strategy as a *master* bot
for GoldPulse Cloud. The web app's fan-out is strategy-agnostic: any EA that
broadcasts the master-signal contract (see `README.md`) gets mirrored onto every
subscribed slave account.

## Files

| File | Purpose |
| --- | --- |
| `Gold_EMA50_Touch_V29_Broadcaster.mq5` | The V29 strategy with the GoldPulse broadcaster integrated (auto-detect mode). |
| `GoldM1Scalper_Broadcaster.mqh` | Shared include file (copy to `MQL5/Include/`). |
| `Gold_EMA50_Touch_V29.ex5` (from `Compiled/` on your desktop) | Original compiled bot — **does NOT broadcast**. Recompile the source above. |

## Install

1. In MetaTrader 5: **File → Open Data Folder**.
2. Copy `GoldM1Scalper_Broadcaster.mqh` into `MQL5/Include/`.
3. Copy `Gold_EMA50_Touch_V29_Broadcaster.mq5` into `MQL5/Experts/`.
4. Open it in MetaEditor and press **F7** (Compile). Fix nothing else — it
   compiles standalone (0 errors expected).
5. In MT5: **Tools → Options → Expert Advisors** → tick *Allow WebRequest for
   listed URL* and add your deployment origin, e.g. `https://goldpulse.vercel.app`
   (or `http://127.0.0.1:3000` for local testing). Tick *Allow algorithmic
   trading*.
6. Drag `Gold_EMA50_Touch_V29_Broadcaster` onto a **XAUUSD 15-minute** chart.
7. In the EA inputs set:
   - `InpWebhookUrl` = `https://<host>/api/webhook/master-signal`
   - `InpMasterSecret` = value of `MASTER_WEBHOOK_SECRET` on the server
     (min 16 chars), **or** enable `InpUseHmac` and configure HMAC.
   - `Magic` stays `777777` (already aligned with the broadcaster filter).
8. Tick *Allow Algo Trading* in the popup and turn on the Algo Trading button.

## How it integrates

The broadcaster is in **auto-detect** mode (`InpAutoDetect = true`), so the
strategy code is untouched except for three wiring points:

- `OnInit()` → `InpMagic = Magic; InpAutoDetect = true; Broadcaster_Init();`
- `OnDeinit()` → `Broadcaster_Deinit();` (flushes the retry queue)
- `OnTradeTransaction()` → `Broadcaster_OnTradeTransaction(trans);` (relays
  `ENTRY` / `CLOSE` / `TRAIL_SL` / `BREAKEVEN` based on the deal's magic number
  `777777`)

If the webhook is unreachable the EA keeps trading normally; signals are queued
and replayed by `OnTimer`.

## Notes / limitations

- The web app tracks a **single master strategy** (`master_stats` is a
  singleton row). If you run GoldM1Scalper and this bot at the same time, their
  trades will be mixed in the public track record. Run one master at a time, or
  reset `master_trades`/`master_stats` between strategies.
- The EA's own daily profit/loss/trade-cap lockout still applies on the master;
  the cloud's per-subscriber guards (subscription, kill switch, daily limit,
  spread/slippage) apply on top.
- The original compiled `.ex5` does **not** contain the broadcaster. You must
  recompile the source in MetaEditor after copying the `.mqh`.
- No server/web-app code changes are required: the webhook and fan-out are
  strategy-agnostic.
