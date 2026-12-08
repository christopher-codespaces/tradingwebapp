-- 005_bot_journal.sql
-- Real-time trader journal: plain-English decision log streamed from the EA.
--
-- Every row is one bot decision (scan / skip / armed / entry / trail / win /
-- loss / lock) with the market snapshot that produced it. Entries older than 14
-- days are pruned automatically so the live feed stays fast.

create table if not exists public.bot_journal_events (
  id uuid primary key default gen_random_uuid(),
  bot_id text not null,
  occurred_at timestamptz not null,
  category text not null check (category in ('SCAN','SKIP','ARMED','ENTRY','TRAIL','WIN','LOSS','LOCK')),
  headline text not null,
  detail text,
  price numeric(18, 5),
  ema50 numeric(18, 5),
  atr numeric(18, 5),
  volume_ratio numeric(10, 4),
  spread numeric(10, 2),
  pnl numeric(18, 2),
  created_at timestamptz not null default now()
);

-- The EA retries failed batches, so the same decision can arrive twice. The
-- unique key makes ingest idempotent; identical decisions in the same
-- millisecond are the same event.
create unique index if not exists bot_journal_events_dedupe_idx
  on public.bot_journal_events (bot_id, occurred_at, category, headline);

create index if not exists bot_journal_events_feed_idx
  on public.bot_journal_events (bot_id, occurred_at desc);

-- PostgREST roles need table privileges in addition to RLS policies.
grant select, insert, update, delete on public.bot_journal_events to service_role;
grant select on public.bot_journal_events to authenticated;

alter table public.bot_journal_events enable row level security;

-- Helpers (also defined in 002_journal.sql, which may not have been applied).
create or replace function public.is_paying_member(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.user_id = uid
      and s.status in ('active','trialing')
  );
$$;

create or replace function public.is_admin_user(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and p.role = 'admin'
  );
$$;

-- Paying members and admins can read the feed; the service role bypasses RLS.
drop policy if exists "bot_journal_events_select_members" on public.bot_journal_events;
create policy "bot_journal_events_select_members" on public.bot_journal_events
  for select
  using (
    public.is_admin_user(auth.uid())
    or public.is_paying_member(auth.uid())
  );

-- Only admins may write directly. The EA posts through the service role.
drop policy if exists "bot_journal_events_write_admin" on public.bot_journal_events;
create policy "bot_journal_events_write_admin" on public.bot_journal_events
  for all
  using (public.is_admin_user(auth.uid()))
  with check (public.is_admin_user(auth.uid()));

-- 14-day retention, callable from the API (each ingest) and from pg_cron.
create or replace function public.prune_bot_journal(retention_days integer default 14)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  removed integer;
begin
  delete from public.bot_journal_events
  where occurred_at < now() - make_interval(days => greatest(retention_days, 1));
  get diagnostics removed = row_count;
  return removed;
end;
$$;

grant execute on function public.prune_bot_journal(integer) to service_role;

-- Daily sweep when pg_cron is available (004_reconcile_schedule.sql enables it).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname = 'prune-bot-journal';
    perform cron.schedule('prune-bot-journal', '17 3 * * *', $cron$select public.prune_bot_journal(14)$cron$);
  end if;
end $$;
