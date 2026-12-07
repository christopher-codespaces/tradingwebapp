-- 003_reconcile_schedule.sql
-- Schedules /api/cron/reconcile every minute from Postgres instead of Vercel.
--
-- Vercel Hobby only allows cron jobs that run at most once per day, so an
-- every-minute reconcile cannot live in vercel.json. pg_cron + pg_net POST to
-- the deployed route instead, with the bearer token read from Supabase Vault.
--
-- Manual steps (same list in docs/RUNBOOK.md §11), run BEFORE this file:
--   1. Store the bearer token in Vault, using the exact value of CRON_SECRET:
--        select vault.create_secret(
--          '<CRON_SECRET value>',
--          'cron_secret',
--          'Authorization Bearer for /api/cron/reconcile'
--        );
--   2. Store the public app origin in Vault, no trailing slash:
--        select vault.create_secret(
--          'https://your-app.vercel.app',
--          'app_url',
--          'Public app origin used by the reconcile cron'
--        );
--
-- No secret is written in this file: cron.job is a plain-text table, so the job
-- reads both values from Vault on every run. Rotating CRON_SECRET is therefore a
-- single vault.update_secret() call, with no reschedule.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Run-lock row used by the route to stop overlapping invocations: each run
-- compare-and-sets `lockedUntil`, so only one caller reconciles at a time.
insert into public.system_flags (key, value)
values (
  'cron_reconcile_lock',
  jsonb_build_object('runId', null, 'lockedUntil', '1970-01-01T00:00:00.000Z')
)
on conflict (key) do nothing;

-- Idempotent: drop a previous copy of this schedule before recreating it.
select cron.unschedule(jobname) from cron.job where jobname = 'reconcile-every-minute';

select cron.schedule(
  'reconcile-every-minute',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url')
      || '/api/cron/reconcile',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'
      )
    ),
    body := jsonb_build_object('source', 'pg_cron', 'scheduled_at', now()),
    timeout_milliseconds := 55000
  ) as request_id;
  $$
);
