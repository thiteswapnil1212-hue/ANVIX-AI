-- ANVIX AI — migration 0032: close the anon-callable Telegram link
-- RPC and make code consume atomic (B-P2-4)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (CREATE OR REPLACE, REVOKE/GRANT).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code first. The webhook's /start <code>
-- branch was rewired in the same phase to call this RPC through the
-- service-role client (app/api/telegram/webhook/route.ts — the same
-- pattern as the /unlink branch since migration 0028), so a deploy
-- before the live apply cannot break linking: the service role can
-- already execute the function, and the revoke only removes the
-- anon/authenticated paths. Until the live apply, an anonymous
-- caller can still probe the RPC directly via PostgREST — expected,
-- not a bug; the live re-test (anonymous POST
-- /rest/v1/rpc/link_telegram_account is rejected, while a genuine
-- /start <code> still links) closes it.
--
-- WHY IT EXISTS (audit B-P2-4, 2026-12-07)
--   `link_telegram_account(p_code, p_chat_id, p_chat_username)`
--   (0015) was SECURITY DEFINER and granted to `anon,
--   authenticated`, and it RETURNS the linked user_id on success
--   and NULL otherwise — a success/failure oracle for code
--   guessing, callable directly via PostgREST with no rate limit
--   and no webhook secret. The codes themselves are 8 chars from
--   a 31-char alphabet (~8.5e11 combinations, 10-minute expiry,
--   single-use), so guessing is infeasible in practice — but the
--   RPC should never have been an unauthenticated oracle. The
--   consume step was also check-then-update, not atomic: two
--   concurrent calls with the same code could both pass the
--   `used_at is null` select before either marked it used, and
--   the second chat then stole/moved the link (last-writer-wins).
--   (The Math.random code generation is fixed in code in the same
--   phase — lib/notify/telegram.ts now uses crypto.getRandomValues.)
--
-- WHAT IT DOES
--   - Re-creates link_telegram_account with an ATOMIC consume: a
--     single UPDATE ... WHERE code = p_code AND used_at IS NULL
--     AND expires_at > now() ... RETURNING user_id claims the
--     code; a second concurrent call finds no row and returns
--     NULL. The rest of the body (move the link if this chat was
--     linked to someone else, upsert the link row, return the
--     user id) is unchanged.
--   - Revokes EXECUTE from PUBLIC, anon, and authenticated, and
--     grants it only to service_role. The only caller left is the
--     secret-checked webhook through the service-role client.
--     The webhook's reply never says whether a code exists, so
--     the oracle is closed at both layers.
--   - `unlink_telegram_account` is NOT touched here: its grants
--     were already revoked in migration 0028 (B-P1-3).

-- Atomic code consume: one UPDATE claims the code (or finds
-- nothing); the link upsert below only runs for the claimer.
create or replace function public.link_telegram_account(
  p_code text,
  p_chat_id text,
  p_chat_username text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  update public.telegram_link_codes
  set used_at = now()
  where code = p_code
    and used_at is null
    and expires_at > now()
  returning user_id into v_user_id;

  if v_user_id is null then
    return null;
  end if;

  -- One Telegram account links to one ANVIX account: move the link if
  -- this chat was linked to someone else before.
  delete from public.telegram_links where chat_id = p_chat_id;

  insert into public.telegram_links (user_id, chat_id, chat_username)
  values (v_user_id, p_chat_id, p_chat_username)
  on conflict (user_id) do update set
    chat_id = excluded.chat_id,
    chat_username = excluded.chat_username,
    linked_at = now();

  return v_user_id;
end;
$$;

-- Least privilege: only the server (service role, via the
-- secret-checked webhook) may execute this function. No browser or
-- PostgREST caller may.
revoke execute on function public.link_telegram_account(text, text, text)
  from public, anon, authenticated;
grant execute on function public.link_telegram_account(text, text, text)
  to service_role;
