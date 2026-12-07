-- ANVIX AI — migration 0034: RLS linked-resource ownership hardening (B-P2-2)
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (DROP POLICY IF EXISTS + CREATE POLICY).
-- Run after 0033. Deploy order: this file lands in the repo first,
-- live apply second (dashboard step), app code first. The app's own
-- callers already write only their own linked rows (see below), so a
-- deploy before the live apply cannot break them — the policies only
-- start rejecting writes once applied live. Until the live apply, a
-- caller who guesses another user's UUID can still plant a linked
-- row — expected, not a bug; the live re-test (planting a message in
-- another user's conversation is rejected at the DB; a share for a
-- resource the caller does not own is rejected by createShare)
-- closes it.
--
-- WHY IT EXISTS (audit B-P2-2, 2026-12-07)
--   RLS checked `user_id` only, never linked-resource ownership: a
--   caller who knew a victim conversation UUID could insert message
--   rows into it (messages policy was `auth.uid() = user_id` only,
--   0001), and `rag_documents.space_id` / `projects.space_id` /
--   `shares.resource_id` had no ownership check on the link at all.
--   Impact is bounded today by UUID unguessability (ids are random
--   UUIDs never exposed cross-user in the app) — defence-in-depth,
--   not a live leak. That is exactly why it is last.
--
-- WHAT IT DOES (mirrors the `space_conversations` both-sides pattern,
-- 0003_spaces.sql:44-53, which requires owning BOTH linked rows)
--   - `messages`: the policy now requires the caller to own BOTH the
--     message row (`auth.uid() = user_id`) AND the conversation it
--     links (`exists ... conversations ... user_id = auth.uid()`),
--     in both `using` and `with check`. A planted message is
--     rejected at the DB; the service-role share loader
--     (lib/share/store.ts) bypasses RLS, so already-public shares
--     are unaffected by the policy change itself.
--   - `rag_documents` / `projects`: the `using` clause stays
--     owner-only; the `with check` now also requires `space_id` to
--     be NULL or a Space the caller owns. This is the DB guarantee
--     behind the code check in app/api/rag/documents/route.ts
--     (which stays, as the friendly pre-upload 400).
--
-- WHAT IT DELIBERATELY DOES NOT DO
--   - `shares` policy untouched. That link is closed at the app
--     layer by the ownership check in `createShare`
--     (lib/share/owner.ts), the only writer of `shares` in the app.
--     A DB-level check there would need the single FOR ALL policy
--     split into per-command policies (an INSERT-only resource
--     check), which would change revoke/list behaviour for
--     dangling shares whose resource was deleted — a bigger RLS
--     surface change than this phase asks for. Consequence, stated
--     plainly: a share for a resource the caller does not own is
--     rejected by the app, not by the DB — a direct PostgREST
--     insert by an authenticated caller who guessed a UUID could
--     still land the row. Same bounded-by-UUID impact as before.
--   - `rag_chunks` untouched: the audit names the RAG *space*
--     assignment, not the chunk-to-document link.
--   - No cleanup of pre-existing rows: the policies block NEW
--     violating writes only. No violating rows are known (UUIDs
--     are unguessable); a planted message row that predates this
--     migration becomes invisible under the new `using` clause.
--
-- WHY LEGITIMATE FLOWS STILL PASS
--   - Cloud sync (`lib/supabase/cloud.ts:replaceMessages`) upserts
--     messages with the caller's own user_id into the caller's own
--     conversation (syncConversation upserts the conversation
--     first, under the same user) — both sides owned, so the new
--     policy accepts it. The stale-row delete after upsert is the
--     same own-conversation scope.
--   - Scheduled-task delivery (`app/api/tasks/run/route.ts`) writes
--     messages through the service-role client, which bypasses
--     RLS entirely; the policy cannot block it.
--   - Reads (`cloud.ts` message fetch, personalisation inference)
--     filter on the caller's own user_id (and conversation_id), so
--     the stricter `using` clause changes nothing they can see.
--   - `projects.space_id` is never set by the app today
--     (insertProject / updateProject in cloud.ts write no space_id,
--     so every app row has space_id NULL, which passes the new
--     `with check`); the check only bites if a future writer
--     tries to point a project at a foreign Space.
--   - The RAG upload route verifies the Space before the storage
--     upload, so a foreign spaceId still fails fast with a 400
--     instead of reaching the policy at insert time.

-- Messages: a row is readable/writable only when the caller owns
-- BOTH the message and the conversation it links.
drop policy if exists "messages: own rows" on public.messages;
create policy "messages: own rows" on public.messages
  for all
  using (
    auth.uid() = user_id
    and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
  )
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
  );

-- RAG documents: a Space assignment is writable only when the Space
-- is the caller's (or there is no assignment). Reads unchanged.
drop policy if exists "rag_documents: own rows" on public.rag_documents;
create policy "rag_documents: own rows" on public.rag_documents
  for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      space_id is null
      or exists (select 1 from public.spaces s where s.id = space_id and s.user_id = auth.uid())
    )
  );

-- Projects: same Space-assignment rule as rag_documents. The app
-- never sets space_id today, so every current row has space_id NULL.
drop policy if exists "projects: own rows" on public.projects;
create policy "projects: own rows" on public.projects
  for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      space_id is null
      or exists (select 1 from public.spaces s where s.id = space_id and s.user_id = auth.uid())
    )
  );
