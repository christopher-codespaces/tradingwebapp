-- 003_master_monitor.sql
-- Live master-bot telemetry for the admin monitor.
--
-- The AWS master EA POSTs one heartbeat per M1 close to
-- /api/webhook/bot-heartbeat. The latest pulse lives in a singleton row
-- (master_bot_status) so the UI can render "last updated Ns ago" without
-- scanning a log; notable state changes and explicit status events are kept in
-- master_bot_events for the activity feed.

-- ---------------------------------------------------------------------
-- master_signals: the journal also emits SESSION_OPEN / SKIP / DAY_RECAP,
-- which the original 4-value constraint rejected.
-- ---------------------------------------------------------------------
alter table public.master_signals
  drop constraint if exists master_signals_event_type_check;

alter table public.master_signals
  add constraint master_signals_event_type_check
  check (event_type in ('ENTRY', 'TRAIL_SL', 'BREAKEVEN', 'CLOSE', 'SESSION_OPEN', 'SKIP', 'DAY_RECAP'));

-- ---------------------------------------------------------------------
-- master_bot_status — exactly one row (id = 1)
-- ---------------------------------------------------------------------
create table if not exists public.master_bot_status (
  id integer primary key default 1 check (id = 1),
  account_number text,
  balance numeric(18, 2),
  equity numeric(18, 2),
  floating_pnl numeric(18, 2),
  bot_state text not null default 'OUTSIDE_SESSION'
    check (bot_state in ('SCANNING', 'DAILY_LOCKED', 'OUTSIDE_SESSION', 'IN_TRADE')),
  state_reason text,
  daily_trades_used integer not null default 0 check (daily_trades_used >= 0),
  max_trades_per_day integer not null default 2 check (max_trades_per_day between 1 and 20),
  daily_pnl numeric(18, 2) not null default 0,
  open_positions integer not null default 0 check (open_positions >= 0),
  heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.master_bot_status (id) values (1)
on conflict (id) do nothing;

drop trigger if exists master_bot_status_set_updated_at on public.master_bot_status;
create trigger master_bot_status_set_updated_at
  before update on public.master_bot_status
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- master_bot_events — heartbeat transitions and explicit bot events
-- ---------------------------------------------------------------------
create table if not exists public.master_bot_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null
    check (event_type in ('HEARTBEAT', 'ORDER_ARMED', 'BREAKEVEN', 'TRAIL_SL', 'TRADE_CLOSED', 'INFO')),
  bot_state text
    check (bot_state in ('SCANNING', 'DAILY_LOCKED', 'OUTSIDE_SESSION', 'IN_TRADE')),
  message text,
  account_number text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists master_bot_events_created_idx
  on public.master_bot_events (created_at desc);

-- ---------------------------------------------------------------------
-- Row Level Security: read-only for admins, writes only via service role
-- ---------------------------------------------------------------------
alter table public.master_bot_status enable row level security;
alter table public.master_bot_events enable row level security;

drop policy if exists master_bot_status_admin_read on public.master_bot_status;
create policy master_bot_status_admin_read on public.master_bot_status
  for select to authenticated using (public.is_admin());

drop policy if exists master_bot_events_admin_read on public.master_bot_events;
create policy master_bot_events_admin_read on public.master_bot_events
  for select to authenticated using (public.is_admin());

revoke insert, update, delete on public.master_bot_status from anon, authenticated;
revoke insert, update, delete on public.master_bot_events from anon, authenticated;

grant select on public.master_bot_status to authenticated;
grant select on public.master_bot_events to authenticated;
grant all on public.master_bot_status to service_role;
grant all on public.master_bot_events to service_role;
