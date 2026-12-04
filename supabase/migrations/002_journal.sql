-- 002_journal.sql
-- Bot Journal: first-person trading diary generated from the bot's logged data.

create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  entry_type text not null check (entry_type in ('SESSION_OPEN','ENTRY','MANAGEMENT','EXIT','SKIP','DAY_RECAP')),
  signal_id uuid references public.master_signals(id) on delete set null,
  master_ticket bigint,
  trade_date date not null default (now() at time zone 'utc')::date,
  session text check (session in ('ASIAN','LONDON','NEW_YORK','OFF')),
  headline text not null,
  body text not null,
  facts jsonb not null default '{}'::jsonb,
  outcome text check (outcome in ('WIN','LOSS','BREAKEVEN')),
  pips numeric,
  model text,
  prompt_version text,
  status text not null default 'published' check (status in ('draft','published','unpublished')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (signal_id, entry_type)
);

create index if not exists journal_entries_trade_date_idx on public.journal_entries (trade_date desc);
create index if not exists journal_entries_status_idx on public.journal_entries (status);

alter table public.journal_entries enable row level security;

-- Paying member check mirrors canExecuteLiveTrades: active or trialing subscription.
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

-- Admin check helper (reuse if exists).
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

-- SELECT: paying members see published entries; admins see all; service role bypasses RLS.
drop policy if exists "journal_entries_select_paying" on public.journal_entries;
create policy "journal_entries_select_paying" on public.journal_entries
  for select
  using (
    (status = 'published' and public.is_paying_member(auth.uid()))
    or public.is_admin_user(auth.uid())
  );

-- INSERT/UPDATE/DELETE: admins or service role only.
drop policy if exists "journal_entries_write_admin" on public.journal_entries;
create policy "journal_entries_write_admin" on public.journal_entries
  for all
  using (public.is_admin_user(auth.uid()))
  with check (public.is_admin_user(auth.uid()));

-- Public teaser view: one recent published entry, headline + first 140 chars.
create or replace view public.public_journal_teaser as
select
  je.headline,
  left(je.body, 140) as excerpt,
  je.created_at
from public.journal_entries je
where je.status = 'published'
order by je.created_at desc
limit 1;

grant select on public.public_journal_teaser to anon, authenticated;

-- Realtime publication.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'journal_entries'
  ) then
    alter publication supabase_realtime add table public.journal_entries;
  end if;
end $$;
