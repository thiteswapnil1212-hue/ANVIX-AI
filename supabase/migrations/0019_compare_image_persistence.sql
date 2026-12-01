-- ANVIX AI — migration 0019: Compare + generated-image persistence,
-- branch provenance
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (ADD COLUMN IF NOT EXISTS everywhere).
-- Deploy order: this file lands in the repo first, live apply second
-- (dashboard step), app code that reads the new columns last. The code
-- tolerates the columns being absent (toMessageInsertRow omits new
-- columns when undefined; replaceMessages retries with a legacy shape
-- on missing-column errors), so a deploy before the live apply cannot
-- break chat.
--
-- WHY IT EXISTS (audit #5, 2026-12-01)
--   Compare prompts, generated images and branch provenance were
--   session-local only: the cloud mapping persisted just id, role,
--   content, thinking, sources, attachments, mode — so after a reload
--   the Compare button vanished from old assistant messages
--   (MessageActions hides Compare when !comparePrompt), generated
--   images disappeared entirely, and a branched thread lost its
--   provenance (ChatLayout admitted forkedFrom/forkedAtMessageId were
--   "dropped by the cloud sync").
--
-- WHAT IT ADDS
--   1. messages.compare_prompt text — the user prompt an assistant
--      answer replies to (Compare asks one OpenRouter model that
--      prompt only).
--   2. messages.generated_image jsonb {url, sourceUrl, prompt} — a
--      Pollinations image generated for the message. The stored url
--      is the canonical Pollinations URL (sourceUrl), never a blob:
--      URL (blob: URLs die on reload; the mapping normalises on
--      write, same rule as toPersistableImage).
--   3. conversations.forked_from uuid — the chat this one branched
--      from, if any (forkConversation sets forkedFrom).
--   4. conversations.forked_at_message_id uuid — the message the
--      branch was forked at (forkConversation sets
--      forkedAtMessageId).
--
-- No RLS change: the new columns live on messages / conversations,
-- which already have the "own rows" policies (auth.uid() = user_id).
-- Never roll this migration back by dropping columns (data loss) —
-- roll back the code only; the columns stay, unused, until a later
-- deploy.

alter table public.messages
  add column if not exists compare_prompt text;

alter table public.messages
  add column if not exists generated_image jsonb;

alter table public.conversations
  add column if not exists forked_from uuid;

alter table public.conversations
  add column if not exists forked_at_message_id uuid;
