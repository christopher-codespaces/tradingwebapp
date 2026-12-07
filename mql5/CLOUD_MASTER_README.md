# GoldM1Scalper_CloudMaster (AWS master EA)

`GoldM1Scalper_CloudMaster.mq5` is the bug-fixed GoldM1Scalper strategy plus
three upgrades:

1. **Session filter** — `InpUseSessionFilter = true`, `InpSessionStartHour = 8`,
   `InpSessionEndHour = 21` (broker time). The two daily trades are saved for
   London / New York liquidity instead of the 1 AM rollover.
2. **50-EMA trend gate** — `InpUseEmaTrend = true`, `InpEmaPeriod = 50`. A BUY
   STOP is only armed while price is above the EMA; a SELL STOP only below it.
   No EMA value yet = no arming.
3. **Built-in GoldPulse broadcaster** — no include file needed:
   - `POST <base>/api/webhook/master-signal` on every `ENTRY`, `TRAIL_SL`,
     `BREAKEVEN` and `CLOSE`.
   - `POST <base>/api/webhook/bot-heartbeat` on every M1 close, plus
     `ORDER_ARMED`, `BREAKEVEN`, `TRAIL_SL` and `TRADE_CLOSED` status events.

Every network failure is logged and queued; trading never waits on the webhook.

---

## Install on the AWS MT5 instance

1. Copy `GoldM1Scalper_CloudMaster.ex5` into
   `<terminal data folder>/MQL5/Experts/` (the `.mq5` too if you want to edit it
   there).
2. **Tools → Options → Expert Advisors**
   - tick **Allow WebRequest for listed URL** and add the bare origin:
     `https://<your-vercel-domain>` (no path, no trailing slash),
   - tick **Allow algorithmic trading**.
3. Drag it onto the **XAUUSD M1** chart, enable **Algo Trading**, and set:

   | Input | Value |
   | --- | --- |
   | `InpCloudBaseUrl` | `https://<your-vercel-domain>` |
   | `InpMasterSecret` | the same value as `MASTER_WEBHOOK_SECRET` on the server |
   | `InpCloudEnabled` | `true` |
   | `InpUseSessionFilter` | `true` |
   | `InpSessionStartHour` / `InpSessionEndHour` | `8` / `21` |
   | `InpUseEmaTrend` / `InpEmaPeriod` | `true` / `50` |

   The EA refuses to start when cloud broadcasting is enabled but the URL or
   secret is invalid — a master that silently stops mirroring is worse than no
   master.

4. Check the Experts log for `[Cloud] sent (200)`. Then open
   `/admin/master-monitor`: the banner should turn green within a minute.

## Endpoint map

| EA event | Endpoint | Stored in |
| --- | --- | --- |
| M1 close pulse | `/api/webhook/bot-heartbeat` (`event: HEARTBEAT`) | `master_bot_status` + `master_bot_events` on state change |
| Order armed | `/api/webhook/bot-heartbeat` (`event: ORDER_ARMED`) | `master_bot_events` |
| Entry / trail / breakeven / close | `/api/webhook/master-signal` | `master_signals` (+ `master_bot_events` for the status mirror) |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `4060` in Experts log | Origin missing from the WebRequest allow-list, or added with a path. |
| `401` | `InpMasterSecret` differs from `MASTER_WEBHOOK_SECRET`, or HMAC enabled on one side only. |
| Monitor says "No signal from master" | No pulse for 2 minutes: EA not attached, Algo Trading off, or WebRequest blocked. |
| `400` with `detail` | Payload rejected by Zod — compare with the payload in `docs/RUNBOOK.md` §9. |
| `408 stale_entry` | AWS clock drift; enable Windows time sync. |
