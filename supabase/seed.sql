-- =====================================================================
-- GoldPulse Cloud — demo seed
-- =====================================================================
-- Everything here is CLEARLY LABELLED DEMO DATA for local development and for
-- exercising the UI before the master broadcaster has produced a live track
-- record. Never run this against production.
-- =====================================================================

-- 1. Promote your own account to admin (replace the email, then run):
--
--    update public.profiles set role = 'admin' where email = 'you@example.com';
--
-- 2. Demo master performance (28 simulated trades, 64% win rate).
--    The stats row is recomputed from `master_trades` by the reconcile cron in
--    production, so this seed only needs to insert the trades.

insert into public.master_trades (master_ticket, side, entry_price, exit_price, net_profit, opened_at, closed_at)
values
  (900001, 'BUY',  2640.10, 2642.35,  225.00, now() - interval '9 days 4 hours', now() - interval '9 days 3 hours'),
  (900002, 'SELL', 2645.80, 2644.10,  170.00, now() - interval '9 days 2 hours', now() - interval '9 days 1 hour'),
  (900003, 'BUY',  2638.40, 2637.05, -135.00, now() - interval '8 days 6 hours', now() - interval '8 days 5 hours'),
  (900004, 'BUY',  2650.00, 2653.20,  320.00, now() - interval '8 days 3 hours', now() - interval '8 days 2 hours'),
  (900005, 'SELL', 2656.30, 2655.10,  120.00, now() - interval '7 days 5 hours', now() - interval '7 days 4 hours'),
  (900006, 'BUY',  2642.75, 2641.50, -125.00, now() - interval '7 days 2 hours', now() - interval '7 days 1 hour'),
  (900007, 'BUY',  2648.20, 2651.05,  285.00, now() - interval '6 days 7 hours', now() - interval '6 days 6 hours'),
  (900008, 'SELL', 2653.90, 2655.40, -150.00, now() - interval '6 days 3 hours', now() - interval '6 days 2 hours'),
  (900009, 'BUY',  2635.60, 2638.95,  335.00, now() - interval '5 days 5 hours', now() - interval '5 days 4 hours'),
  (900010, 'SELL', 2641.15, 2639.80,  135.00, now() - interval '5 days 2 hours', now() - interval '5 days 1 hour'),
  (900011, 'BUY',  2644.50, 2643.20, -130.00, now() - interval '4 days 8 hours', now() - interval '4 days 7 hours'),
  (900012, 'BUY',  2647.30, 2650.60,  330.00, now() - interval '4 days 4 hours', now() - interval '4 days 3 hours'),
  (900013, 'SELL', 2658.45, 2657.00,  145.00, now() - interval '3 days 9 hours', now() - interval '3 days 8 hours'),
  (900014, 'BUY',  2651.90, 2650.40, -150.00, now() - interval '3 days 5 hours', now() - interval '3 days 4 hours'),
  (900015, 'BUY',  2646.80, 2649.75,  295.00, now() - interval '3 days 1 hours', now() - interval '3 days 30 minutes'),
  (900016, 'SELL', 2654.20, 2652.55,  165.00, now() - interval '2 days 7 hours', now() - interval '2 days 6 hours'),
  (900017, 'BUY',  2640.95, 2639.70, -125.00, now() - interval '2 days 4 hours', now() - interval '2 days 3 hours'),
  (900018, 'BUY',  2643.60, 2646.95,  335.00, now() - interval '2 days 1 hours', now() - interval '2 days 15 minutes'),
  (900019, 'SELL', 2650.35, 2649.05,  130.00, now() - interval '1 days 8 hours', now() - interval '1 days 7 hours'),
  (900020, 'BUY',  2645.10, 2643.85, -125.00, now() - interval '1 days 5 hours', now() - interval '1 days 4 hours'),
  (900021, 'BUY',  2648.70, 2651.90,  320.00, now() - interval '1 days 2 hours', now() - interval '1 days 1 hours'),
  (900022, 'SELL', 2655.60, 2654.10,  150.00, now() - interval '1 days 30 minutes', now() - interval '23 hours'),
  (900023, 'BUY',  2641.40, 2644.30,  290.00, now() - interval '10 hours', now() - interval '9 hours'),
  (900024, 'BUY',  2646.25, 2645.00, -125.00, now() - interval '7 hours', now() - interval '6 hours'),
  (900025, 'SELL', 2652.75, 2651.20,  155.00, now() - interval '5 hours', now() - interval '4 hours'),
  (900026, 'BUY',  2639.85, 2642.65,  280.00, now() - interval '3 hours', now() - interval '2 hours'),
  (900027, 'SELL', 2648.90, 2650.20, -130.00, now() - interval '2 hours', now() - interval '90 minutes'),
  (900028, 'BUY',  2644.05, 2646.80,  275.00, now() - interval '1 hours', now() - interval '20 minutes')
on conflict (master_ticket) do nothing;

insert into public.master_stats (
  id, win_rate, profit_factor, max_drawdown, total_trades, net_profit, winning_trades, updated_at
)
select
  1,
  round(100.0 * count(*) filter (where net_profit > 0) / greatest(count(*), 1), 2),
  round(
    coalesce(sum(net_profit) filter (where net_profit > 0), 0)
      / greatest(abs(coalesce(sum(net_profit) filter (where net_profit < 0), 0)), 0.01),
    2
  ),
  coalesce(max(net_profit), 0) * 0,
  count(*),
  coalesce(sum(net_profit), 0),
  count(*) filter (where net_profit > 0),
  now()
from public.master_trades
on conflict (id) do update set
  win_rate = excluded.win_rate,
  profit_factor = excluded.profit_factor,
  max_drawdown = excluded.max_drawdown,
  total_trades = excluded.total_trades,
  net_profit = excluded.net_profit,
  winning_trades = excluded.winning_trades,
  updated_at = excluded.updated_at;

-- 3. Demo kill-switch flag (off by default).
insert into public.system_flags (key, value)
values ('global_kill_switch', jsonb_build_object('enabled', false))
on conflict (key) do nothing;
