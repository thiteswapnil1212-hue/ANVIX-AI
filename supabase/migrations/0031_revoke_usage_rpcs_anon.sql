-- ANVIX AI — migration 0031: close the anon-callable usage RPCs (B-P2-1)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE OR REPLACE, REVOKE/GRANT).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code first. The app's own callers were
-- rewired in the same phase to call both RPCs through the
-- service-role client (lib/usage/server-flush.ts for
-- increment_usage, lib/api-keys.ts verifyApiKey for touch_api_key),
-- so a deploy before the live apply cannot break them — the service
-- role can already execute both functions, and the revoke only
-- removes the anon/authenticated paths. Until the live apply, an
-- anonymous caller can still inflate usage or stamp key usage —
-- expected, not a bug; the live re-test (anonymous POST
-- /rest/v1/rpc/increment_usage and /rest/v1/rpc/touch_api_key must
-- be rejected) closes it.
--
-- WHY IT EXISTS (audit B-P2-1, 2026-12-07)
--   `increment_usage(p_caller_key, p_scope, p_hour_start, p_count)`
--   (0017) and `touch_api_key(p_key_hash)` (0001, duplicated in
--   0018) are SECURITY DEFINER with no REVOKE/GRANT — Postgres
--   defaults EXECUTE to PUBLIC, and PostgREST exposes both to
--   `anon`. Anyone could inflate any user's usage_events rows
--   (arbitrary caller_key, unbounded p_count, arbitrary
--   p_hour_start) or stamp last_used_at for any key hash
--   presented. Impact is bounded TODAY because the daily caps are
--   display-only — it becomes live-impact the day caps are
--   enforced (G-01), so this lands before/with caps enforcement.
--
-- WHAT IT DOES
--   - Re-creates increment_usage with server-side validation:
--     p_count must be 1–1000, and p_hour_start must be
--     hour-aligned and within the current hour or the one before
--     it. The one-hour grace is deliberate, not a loophole: the
--     bulk flush is throttled to once a minute, so a bucket staged
--     at 10:59 and flushed at 11:00 legitimately carries the
--     previous hour — a strict current-hour-only check would drop
--     real flushes permanently (a failed flush backs off 10
--     minutes and then retries a bucket the RPC would reject
--     forever). p_scope stays CHECK-constrained by the table.
--     A rejected call raises, so the flush sink sees the error
--     and retries later instead of silently dropping the count.
--   - Revokes EXECUTE on both functions from PUBLIC, anon, and
--     authenticated, and grants it only to service_role. The
--     server is the only caller of either function; no browser or
--     PostgREST caller may execute them.
--   - `verify_api_key` is intentionally NOT touched: it is public
--     by design (an API call arrives with no signed-in user, so
--     RLS cannot see the row, and the function returns only the
--     owner id + limits, never the hash).
--   - `match_rag_chunks` is intentionally NOT touched: it filters
--     on auth.uid(), which is null for anon, so it is safe as-is.

-- Validated increment_usage: same atomic upsert as 0017, plus
-- bounds on the count and the hour. Raises on invalid input so
-- the caller (the flush sink) sees the failure and retries.
create or replace function public.increment_usage(
  p_caller_key text,
  p_scope text,
  p_hour_start timestamptz,
  p_count integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_count is null or p_count < 1 or p_count > 1000 then
    raise exception 'increment_usage: p_count must be between 1 and 1000';
  end if;
  if p_hour_start is null
    or p_hour_start <> date_trunc('hour', p_hour_start)
    or p_hour_start < date_trunc('hour', now() - interval '1 hour')
    or p_hour_start > date_trunc('hour', now()) then
    raise exception 'increment_usage: p_hour_start must be the current or previous hour';
  end if;

  insert into public.usage_events
    (caller_key, scope, hour_start, request_count, updated_at)
  values (p_caller_key, p_scope, p_hour_start, p_count, now())
  on conflict (caller_key, scope, hour_start)
  do update set
    request_count = public.usage_events.request_count + excluded.request_count,
    updated_at = now();
end;
$$;

-- Least privilege: only the server (service role) may execute
-- either function. No browser or PostgREST caller may.
revoke execute on function public.increment_usage(text, text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.increment_usage(text, text, timestamptz, integer)
  to service_role;

revoke execute on function public.touch_api_key(text)
  from public, anon, authenticated;
grant execute on function public.touch_api_key(text)
  to service_role;
