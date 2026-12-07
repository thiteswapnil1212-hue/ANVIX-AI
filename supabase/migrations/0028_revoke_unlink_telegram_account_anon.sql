-- ANVIX AI — migration 0028: revoke the anon/authenticated grants on
-- unlink_telegram_account()
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (REVOKE of a privilege not held is a
-- no-op warning, GRANT is idempotent).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code first. The webhook's /unlink path was
-- rewired in the same phase to call this RPC through the
-- service-role client, so a deploy before the live apply cannot break
-- it — the service role can already execute the function, and the
-- revoke only removes the anon/authenticated paths. Until the live
-- apply, an anonymous caller can still unlink any chat by chat id —
-- expected, not a bug; the live re-test (anonymous POST
-- /rest/v1/rpc/unlink_telegram_account must be rejected) closes it.
--
-- WHY IT EXISTS (audit B-P1-3, 2026-12-07)
--   `unlink_telegram_account(p_chat_id text)` was SECURITY DEFINER
--   and granted to `anon, authenticated` (0015, lines 249-260). Its
--   body is an unconditional `delete from telegram_links where
--   chat_id = p_chat_id`, and PostgREST exposes the RPC directly —
--   so anyone who knew (or enumerated) a victim's Telegram chat id
--   could silently unlink the victim's ANVIX Telegram notifications,
--   repeatedly, with no ANVIX sign-in, no webhook secret, and no
--   rate limit. A Telegram chat id is a numeric user id,
--   discoverable from any bot/group interaction — not a secret.
--
--   After this migration the only caller is the service-role client
--   inside the secret-checked webhook
--   (app/api/telegram/webhook/route.ts, /unlink branch), plus the
--   existing ANVIX-authed route
--   (app/api/notifications/telegram/unlink/route.ts), which deletes
--   the link row directly under RLS and never calls this RPC. No
--   live code calls the RPC as anon or authenticated after the
--   same-phase webhook rewire — verified by grep at build time.
--
--   `link_telegram_account()` keeps its anon grant for now: its
--   anon-callability is B-P2-4, a separate F8 fix (oracle + weak RNG
--   + non-atomic consume), and the webhook's /start <code> path
--   still calls it through the anon client. Do not fold that in
--   here.

revoke execute on function public.unlink_telegram_account(text)
  from anon, authenticated;

grant execute on function public.unlink_telegram_account(text)
  to service_role;
