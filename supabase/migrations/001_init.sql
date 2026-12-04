-- =====================================================================
-- GoldPulse Cloud — initial schema (idempotent)
-- Postgres 15+ / Supabase
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Admin check is SECURITY DEFINER so policies on `profiles` cannot recurse.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- ---------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  role text not null default 'user' check (role in ('user', 'admin')),
  country text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_role_idx on public.profiles (role);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- subscriptions
-- ---------------------------------------------------------------------

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  provider text not null default 'none' check (provider in ('stripe', 'paystack', 'none')),
  provider_customer_id text,
  provider_subscription_id text,
  plan text not null default 'starter' check (plan in ('starter', 'pro')),
  status text not null default 'none'
    check (status in ('trialing', 'active', 'past_due', 'cancelled', 'none')),
  currency text not null default 'USD',
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists subscriptions_status_idx on public.subscriptions (status);
create index if not exists subscriptions_provider_sub_idx
  on public.subscriptions (provider, provider_subscription_id);

drop trigger if exists subscriptions_set_updated_at on public.subscriptions;
create trigger subscriptions_set_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- mt5_accounts
-- ---------------------------------------------------------------------

create table if not exists public.mt5_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  broker_server text not null,
  login text not null,
  account_currency text not null default 'USD',
  metaapi_account_id text not null,
  encrypted_password text not null,
  enc_iv text not null,
  enc_tag text not null,
  connection_status text not null default 'connected'
    check (connection_status in ('connected', 'disconnected', 'paused', 'error')),
  last_verified_at timestamptz,
  is_bot_enabled boolean not null default false,
  symbol_override text,
  balance numeric(18, 2),
  equity numeric(18, 2),
  floating_pnl numeric(18, 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, login, broker_server)
);

create index if not exists mt5_accounts_user_idx on public.mt5_accounts (user_id);
create index if not exists mt5_accounts_status_idx on public.mt5_accounts (connection_status);
create index if not exists mt5_accounts_bot_idx on public.mt5_accounts (is_bot_enabled);

drop trigger if exists mt5_accounts_set_updated_at on public.mt5_accounts;
create trigger mt5_accounts_set_updated_at
  before update on public.mt5_accounts
  for each row execute function public.set_updated_at();

-- Ciphertext columns must never be readable by a client role.
revoke select on public.mt5_accounts from anon, authenticated;
grant select (
  id, user_id, broker_server, login, account_currency, metaapi_account_id,
  connection_status, last_verified_at, is_bot_enabled, symbol_override,
  balance, equity, floating_pnl, created_at, updated_at
) on public.mt5_accounts to authenticated;

revoke insert, delete on public.mt5_accounts from anon, authenticated;
revoke update on public.mt5_accounts from anon, authenticated;
grant update (is_bot_enabled, symbol_override, connection_status)
  on public.mt5_accounts to authenticated;

-- Safe projection for the app (and for PostgREST users that prefer a view).
create or replace view public.mt5_accounts_safe
with (security_invoker = true)
as
select
  id, user_id, broker_server, login, account_currency, metaapi_account_id,
  connection_status, last_verified_at, is_bot_enabled, symbol_override,
  balance, equity, floating_pnl, created_at, updated_at
from public.mt5_accounts;

grant select on public.mt5_accounts_safe to authenticated;

-- ---------------------------------------------------------------------
-- risk_settings
-- ---------------------------------------------------------------------

create table if not exists public.risk_settings (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null unique references public.mt5_accounts(id) on delete cascade,
  risk_per_trade_pct numeric(4, 2) not null default 0.75
    check (risk_per_trade_pct >= 0.25 and risk_per_trade_pct <= 1.0),
  max_trades_per_day integer not null default 2
    check (max_trades_per_day between 1 and 3),
  daily_profit_target numeric(18, 2) not null default 30
    check (daily_profit_target >= 0),
  daily_max_loss numeric(18, 2) not null default 25
    check (daily_max_loss >= 0),
  currency text not null default 'USD',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists risk_settings_account_idx on public.risk_settings (account_id);

drop trigger if exists risk_settings_set_updated_at on public.risk_settings;
create trigger risk_settings_set_updated_at
  before update on public.risk_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- master_signals (immutable signal log)
-- ---------------------------------------------------------------------

create table if not exists public.master_signals (
  id uuid primary key default gen_random_uuid(),
  signal_id text not null unique,
  master_ticket bigint not null,
  event_type text not null check (event_type in ('ENTRY', 'TRAIL_SL', 'BREAKEVEN', 'CLOSE')),
  symbol text not null,
  side text not null check (side in ('BUY', 'SELL')),
  price numeric(18, 5) not null,
  sl numeric(18, 5),
  tp numeric(18, 5),
  lots_master numeric(10, 4),
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  signature_valid boolean not null default false
);

create index if not exists master_signals_ticket_idx on public.master_signals (master_ticket);
create index if not exists master_signals_received_idx on public.master_signals (received_at desc);

-- ---------------------------------------------------------------------
-- signal_deliveries (unique per signal+account → idempotency)
-- ---------------------------------------------------------------------

create table if not exists public.signal_deliveries (
  id uuid primary key default gen_random_uuid(),
  signal_id uuid not null references public.master_signals(id) on delete cascade,
  account_id uuid not null references public.mt5_accounts(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'executed', 'skipped', 'failed')),
  skip_reason text,
  error text,
  latency_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (signal_id, account_id)
);

create index if not exists signal_deliveries_signal_idx on public.signal_deliveries (signal_id);
create index if not exists signal_deliveries_account_idx on public.signal_deliveries (account_id);
create index if not exists signal_deliveries_status_idx on public.signal_deliveries (status);

drop trigger if exists signal_deliveries_set_updated_at on public.signal_deliveries;
create trigger signal_deliveries_set_updated_at
  before update on public.signal_deliveries
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- trades
-- ---------------------------------------------------------------------

create table if not exists public.trades (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.mt5_accounts(id) on delete cascade,
  signal_id uuid references public.master_signals(id) on delete set null,
  master_ticket bigint not null,
  slave_ticket text,
  symbol text not null,
  side text not null check (side in ('BUY', 'SELL')),
  lots numeric(10, 4) not null,
  entry_price numeric(18, 5),
  current_sl numeric(18, 5),
  exit_price numeric(18, 5),
  net_profit numeric(18, 2),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists trades_account_idx on public.trades (account_id);
create index if not exists trades_account_status_idx on public.trades (account_id, status);
create index if not exists trades_master_ticket_idx on public.trades (account_id, master_ticket);
create index if not exists trades_opened_idx on public.trades (opened_at desc);

drop trigger if exists trades_set_updated_at on public.trades;
create trigger trades_set_updated_at
  before update on public.trades
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- daily_stats
-- ---------------------------------------------------------------------

create table if not exists public.daily_stats (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.mt5_accounts(id) on delete cascade,
  trade_date date not null default (now() at time zone 'utc')::date,
  trades_used integer not null default 0 check (trades_used >= 0),
  realized_pnl numeric(18, 2) not null default 0,
  locked_out boolean not null default false,
  lock_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, trade_date)
);

create index if not exists daily_stats_account_idx on public.daily_stats (account_id);
create index if not exists daily_stats_date_idx on public.daily_stats (trade_date desc);

drop trigger if exists daily_stats_set_updated_at on public.daily_stats;
create trigger daily_stats_set_updated_at
  before update on public.daily_stats
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- master performance (derived from broadcast signals, never invented)
-- ---------------------------------------------------------------------

create table if not exists public.master_trades (
  master_ticket bigint primary key,
  side text not null check (side in ('BUY', 'SELL')),
  entry_price numeric(18, 5) not null,
  exit_price numeric(18, 5) not null,
  net_profit numeric(18, 2) not null,
  opened_at timestamptz not null,
  closed_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists master_trades_closed_idx on public.master_trades (closed_at desc);

create table if not exists public.master_stats (
  id integer primary key default 1 check (id = 1),
  win_rate numeric(6, 2) not null default 0,
  profit_factor numeric(8, 2) not null default 0,
  max_drawdown numeric(18, 2) not null default 0,
  total_trades integer not null default 0,
  net_profit numeric(18, 2) not null default 0,
  winning_trades integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.master_stats (id) values (1) on conflict (id) do nothing;

-- Anonymised public view: no lots, no user ids, no account ids.
create or replace view public.public_recent_master_trades
with (security_invoker = false)
as
select
  closed_at,
  'XAUUSD'::text as symbol,
  side,
  entry_price,
  exit_price,
  net_profit
from public.master_trades
order by closed_at desc
limit 50;

-- ---------------------------------------------------------------------
-- system_flags / webhook_logs / audit_log / billing idempotency
-- ---------------------------------------------------------------------

create table if not exists public.system_flags (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.system_flags (key, value)
values ('global_kill_switch', jsonb_build_object('enabled', false))
on conflict (key) do nothing;

drop trigger if exists system_flags_set_updated_at on public.system_flags;
create trigger system_flags_set_updated_at
  before update on public.system_flags
  for each row execute function public.set_updated_at();

create table if not exists public.webhook_logs (
  id uuid primary key default gen_random_uuid(),
  direction text not null,
  route text not null,
  status_code integer not null,
  payload_hash text,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists webhook_logs_created_idx on public.webhook_logs (created_at desc);
create index if not exists webhook_logs_status_idx on public.webhook_logs (status_code);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor text not null,
  action text not null,
  entity text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_created_idx on public.audit_log (created_at desc);
create index if not exists audit_log_actor_idx on public.audit_log (actor);

create table if not exists public.processed_billing_events (
  id text primary key,
  provider text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- New user → profile + subscription
-- ---------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, country)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'country'
  )
  on conflict (id) do nothing;

  insert into public.subscriptions (user_id, provider, status, plan, currency)
  values (new.id, 'none', 'none', 'starter', 'USD')
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill for users created before this migration ran.
insert into public.profiles (id, email, full_name)
select u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name')
from auth.users u
on conflict (id) do nothing;

insert into public.subscriptions (user_id, provider, status, plan, currency)
select p.id, 'none', 'none', 'starter', 'USD'
from public.profiles p
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.mt5_accounts enable row level security;
alter table public.risk_settings enable row level security;
alter table public.master_signals enable row level security;
alter table public.signal_deliveries enable row level security;
alter table public.trades enable row level security;
alter table public.daily_stats enable row level security;
alter table public.master_trades enable row level security;
alter table public.master_stats enable row level security;
alter table public.system_flags enable row level security;
alter table public.webhook_logs enable row level security;
alter table public.audit_log enable row level security;
alter table public.processed_billing_events enable row level security;

-- profiles: read/update own row; `role` is protected by column grants below.
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

revoke insert, delete on public.profiles from anon, authenticated;
revoke update on public.profiles from anon, authenticated;
grant update (full_name, country) on public.profiles to authenticated;

-- subscriptions: read-only for the owner.
drop policy if exists subscriptions_select_own on public.subscriptions;
create policy subscriptions_select_own on public.subscriptions
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

revoke insert, update, delete on public.subscriptions from anon, authenticated;

-- mt5_accounts: owner-scoped reads/updates (column grants applied above).
drop policy if exists mt5_accounts_select_own on public.mt5_accounts;
create policy mt5_accounts_select_own on public.mt5_accounts
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists mt5_accounts_update_own on public.mt5_accounts;
create policy mt5_accounts_update_own on public.mt5_accounts
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- risk_settings: owner-scoped, scoped through the parent account.
drop policy if exists risk_settings_select_own on public.risk_settings;
create policy risk_settings_select_own on public.risk_settings
  for select to authenticated
  using (
    exists (
      select 1 from public.mt5_accounts a
      where a.id = risk_settings.account_id and a.user_id = auth.uid()
    )
    or public.is_admin()
  );

drop policy if exists risk_settings_update_own on public.risk_settings;
create policy risk_settings_update_own on public.risk_settings
  for update to authenticated
  using (
    exists (
      select 1 from public.mt5_accounts a
      where a.id = risk_settings.account_id and a.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.mt5_accounts a
      where a.id = risk_settings.account_id and a.user_id = auth.uid()
    )
  );

revoke insert, delete on public.risk_settings from anon, authenticated;

-- signal tables: admin read only, writes only via service role.
drop policy if exists master_signals_admin_read on public.master_signals;
create policy master_signals_admin_read on public.master_signals
  for select to authenticated using (public.is_admin());

drop policy if exists signal_deliveries_admin_read on public.signal_deliveries;
create policy signal_deliveries_admin_read on public.signal_deliveries
  for select to authenticated using (public.is_admin());

drop policy if exists webhook_logs_admin_read on public.webhook_logs;
create policy webhook_logs_admin_read on public.webhook_logs
  for select to authenticated using (public.is_admin());

drop policy if exists system_flags_admin_read on public.system_flags;
create policy system_flags_admin_read on public.system_flags
  for select to authenticated using (public.is_admin());

drop policy if exists audit_log_admin_read on public.audit_log;
create policy audit_log_admin_read on public.audit_log
  for select to authenticated using (public.is_admin());

drop policy if exists processed_billing_events_admin_read on public.processed_billing_events;
create policy processed_billing_events_admin_read on public.processed_billing_events
  for select to authenticated using (public.is_admin());

revoke insert, update, delete on public.master_signals from anon, authenticated;
revoke insert, update, delete on public.signal_deliveries from anon, authenticated;
revoke insert, update, delete on public.webhook_logs from anon, authenticated;
revoke insert, update, delete on public.system_flags from anon, authenticated;
revoke insert, update, delete on public.audit_log from anon, authenticated;
revoke insert, update, delete on public.processed_billing_events from anon, authenticated;

-- trades: owner read-only. Financial records are written exclusively by the
-- server (service role) so a client can never fabricate P&L.
drop policy if exists trades_select_own on public.trades;
create policy trades_select_own on public.trades
  for select to authenticated
  using (
    exists (
      select 1 from public.mt5_accounts a
      where a.id = trades.account_id and a.user_id = auth.uid()
    )
    or public.is_admin()
  );

revoke insert, update, delete on public.trades from anon, authenticated;

-- daily_stats: owner read-only for the same reason.
drop policy if exists daily_stats_select_own on public.daily_stats;
create policy daily_stats_select_own on public.daily_stats
  for select to authenticated
  using (
    exists (
      select 1 from public.mt5_accounts a
      where a.id = daily_stats.account_id and a.user_id = auth.uid()
    )
    or public.is_admin()
  );

revoke insert, update, delete on public.daily_stats from anon, authenticated;

-- Public (anon) read access to master performance only.
drop policy if exists master_stats_public_read on public.master_stats;
create policy master_stats_public_read on public.master_stats
  for select to anon, authenticated using (true);

grant select on public.master_stats to anon, authenticated;

drop policy if exists master_trades_admin_read on public.master_trades;
create policy master_trades_admin_read on public.master_trades
  for select to authenticated using (public.is_admin());

revoke insert, update, delete on public.master_trades from anon, authenticated;

revoke all on public.master_trades from anon;

grant select on public.public_recent_master_trades to anon, authenticated;

-- Admins may read every row of the app tables (already covered by the policies
-- above); admins never get write access through the API — admin mutations go
-- through service-role server actions that write to `audit_log`.

-- ---------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------

do $$
begin
  begin
    alter publication supabase_realtime add table public.trades;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.daily_stats;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.mt5_accounts;
  exception when duplicate_object then null;
  end;
end;
$$;

-- Realtime needs full row payloads for the dashboard.
alter table public.trades replica identity full;
alter table public.daily_stats replica identity full;
alter table public.mt5_accounts replica identity full;

-- ---------------------------------------------------------------------
-- Service role grants (server-side admin client bypasses RLS but still needs
-- table privileges).
-- ---------------------------------------------------------------------
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all routines in schema public to service_role;
