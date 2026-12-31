-- ANVIX AI — migration 0041: scheduled retention purge (audit 2026-12-31)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE OR REPLACE, unschedule-then-
-- schedule by job name).
-- Run AFTER 0039 and AFTER 0037 (conversations.deleted_at — the
-- soft-delete purge below checks for the column and skips cleanly
-- if 0037 has not run yet, but run 0037 first so trashed chats
-- actually purge). Independent of gated 0040.
--
-- EXTENSION REQUIREMENT: pg_cron. `create extension if not exists
-- pg_cron` below works in the Supabase SQL Editor on current
-- projects; if it errors, enable pg_cron first in Dashboard ->
-- Database -> Extensions, then re-run this whole file (the purge
-- function above the extension line will already exist — re-running
-- is a no-op for it). Do not claim a schedule exists until the final
-- cron.schedule call has succeeded; verify with:
--   select jobname, schedule, active from cron.job
--   where jobname = 'anvix-daily-purge';
--
-- WHAT IT FIXES (part-5 finding ids)
--   F-07 no scheduled retention anywhere: one daily pg_cron job
--        (03:17 UTC) running public.purge_expired_rows().
--   F-06 account-deletion orphans (DB backstop behind the app's
--        account-deletion route, which already cleans usage_events
--        + storage + comment names): orphan 'user:<uuid>'
--        usage_events whose user no longer exists, and dangling
--        shares whose chat/project is gone, are purged daily.
--        Storage objects are deliberately NOT deleted here —
--        deleting storage.objects rows in SQL orphans the file
--        bytes; the app route (Storage API) owns that cleanup.
--
-- RETENTION (each already stated somewhere in the chain/app)
--   telegram_link_codes  expired > 1 day, or already used (0033)
--   usage_events         hour_start > 90 days (0033)
--   mcp_tool_calls       created_at > 90 days (0038 suggestion)
--   dismissed_generated_assistants  dismissed_at > 90 days
--                        (app already treats > 90 days as expired, 0027)
--   conversations        deleted_at > 30 days (0037 promise)
--   usage_ledger         period > 400 days (parked table; monthly
--                        quota history beyond ~13 months is dead weight)
--   shares               resource row no longer exists (dangling)
-- NOT purged (retention is a product decision, not invented here):
-- share_reports, research_runs, share_comments bodies.

create or replace function public.purge_expired_rows()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.telegram_link_codes
  where expires_at < now() - interval '1 day'
     or used_at is not null;

  delete from public.usage_events
  where hour_start < now() - interval '90 days';

  -- F-06 backstop: usage rows for accounts that no longer exist
  -- (caller_key is text, so no FK cascade can reach these).
  delete from public.usage_events ue
  where ue.caller_key ~ '^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and not exists (
      select 1 from auth.users u
      where u.id = substring(ue.caller_key from 6)::uuid
    );

  delete from public.mcp_tool_calls
  where created_at < now() - interval '90 days';

  delete from public.dismissed_generated_assistants
  where dismissed_at < now() - interval '90 days';

  delete from public.usage_ledger
  where period < (now() - interval '400 days')::date;

  -- Dangling shares: resource_id has no FK (polymorphic), so a
  -- deleted chat/project leaves a dead token row behind.
  delete from public.shares s
  where (s.resource_type = 'chat' and not exists (
           select 1 from public.conversations c where c.id = s.resource_id))
     or (s.resource_type = 'project' and not exists (
           select 1 from public.projects p where p.id = s.resource_id));

  -- Soft-delete purge, only once 0037 has landed.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'conversations'
      and column_name = 'deleted_at'
  ) then
    execute 'delete from public.conversations '
         || 'where deleted_at < now() - interval ''30 days''';
  end if;
end;
$$;
revoke execute on function public.purge_expired_rows() from public;
revoke execute on function public.purge_expired_rows() from anon;
revoke execute on function public.purge_expired_rows() from authenticated;
grant execute on function public.purge_expired_rows() to service_role;

create extension if not exists pg_cron;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'anvix-daily-purge') then
    perform cron.unschedule('anvix-daily-purge');
  end if;
end $$;

select cron.schedule(
  'anvix-daily-purge',
  '17 3 * * *',
  'select public.purge_expired_rows()'
);
