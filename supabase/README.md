# ANVIX AI — Supabase migrations

The single index for the ANVIX database. Read this before touching any
file here.

## ⚠️ Apply ONLY to the NEW dedicated ANVIX project

- **NEVER** run these against the SkillGrid project (ref
  `afyprzeoadhsaojbqmgf`) or any other project. SkillGrid already has
  tables named `profiles`, `projects`, `push_subscriptions` with its own
  columns — these files would alter/corrupt them.
- The ANVIX project (ref `blhmsgqggprlujkjkyke`, region ap-south-1
  Mumbai, free tier) exists since 2026-11-22.

## The chain — run in order, one file at a time

Dashboard → SQL Editor → New query, paste one file, Run, check success
before the next. Every file is idempotent — safe to re-run.

| # | File | Creates | Live status (2026-11-30) |
|---|---|---|---|
| 0001 | `0001_base.sql` | profiles, conversations, messages, projects, shares, share_comments, share_reports, assistants, memories, research_runs, google_connections, api_keys; `handle_new_user()` + trigger; `verify_api_key()`, `touch_api_key()`; RLS everywhere | PARTIAL live (Step 1 Q1/Q4, 2026-11-30): assistants, memories, google_connections, api_keys, `verify_api_key()`, `touch_api_key()` are MISSING live — covered by 0018. shares + share_reports also missing live — covered by 0014. |
| 0002 | `0002_profiles_messages_extend.sql` | profiles + messages columns (custom_instructions, avatar_url, defaults, thinking, sources, attachments, mode) | Applied 2026-11-22 (setup record). |
| 0003 | `0003_spaces.sql` | spaces, space_conversations, projects.space_id | Applied 2026-11-22. PARKED — zero code refs (Spaces never built). |
| 0004 | `0004_assistants.sql` | custom_assistants, assistant_files | Applied 2026-11-22. PARKED — zero code refs (code uses `assistants`). |
| 0005 | `0005_byok_keys.sql` | user_api_keys (gemini/groq/openrouter, key_hint, is_valid, column REVOKE on encrypted_key) | Applied 2026-11-22. CANONICAL BYOK definition — matches the code. |
| 0006 | `0006_push_subscriptions.sql` | push_subscriptions (endpoint-unique shape) | Applied 2026-11-22. Shape superseded by 0015. |
| 0007 | `0007_share_links.sql` | share_links, share_comments (share_link_id/author_id shape), `get_shared_resource()`, `get_share_comments()` | Applied 2026-11-22 (Step 1 Q4, 2026-11-30): `get_shared_resource()` + `get_share_comments()` exist live — the partial-failure suspicion was wrong. PARKED — zero code refs; do not "fix" without a reason. |
| 0008 | `0008_usage_ledger.sql` | usage_ledger, usage_monthly view | Applied 2026-11-22. PARKED — zero code refs (code uses usage_events). |
| 0009 | `0009_rag.sql` | vector extension, rag_documents, rag_chunks, `match_rag_chunks()` | Applied 2026-11-22. PARKED — zero code refs (RAG never built). |
| 0010 | `0010_telegram_scheduled.sql` | telegram_links (telegram_chat_id shape), scheduled_tasks | Applied 2026-11-22. telegram_links shape superseded by 0015; scheduled_tasks PARKED. |
| 0011 | `0011_storage.sql` | `user-files` bucket (private) + 4 storage policies | Applied 2026-11-22. Bucket exists; zero code refs. |
| 0012 | `0012_chat_organization.sql` | conversations.folder/tags + 4 indexes (incl. FTS) | UNKNOWN — no live-apply record. Code tolerates the columns missing. |
| 0013 | `0013_research_runs.sql` | research_runs table + RLS (mirror of the 0001 section) | MISSING live (Step 1 Q1, 2026-11-30). `/api/research` 503s until applied. |
| 0014 | `0014_shares_github.sql` | shares, share_comments, share_reports + RLS (mirror of the 0001 section) | shares + share_reports MISSING live (Step 1 Q1, 2026-11-30). |
| 0015 | `0015_notifications_reconciliation.sql` | Reconciles push_subscriptions + telegram_links to the shapes the code uses; creates telegram_link_codes + link/unlink RPCs | NOT applied yet. Apply after the live-state check. |
| 0016 | `0016_profiles_provider.sql` | profiles.provider column + backfill + `handle_new_user()` rewrite (uses live column `raw_app_meta_data`) | NOT live (Step 1 Q2, 2026-11-30): the provider column does NOT exist — the earlier partial-apply assumption was wrong; the ALTER TABLE from the failed 2026-11-30 attempt did not persist. Full fresh apply: run this file from the start. |
| 0017 | `0017_usage_meter.sql` | usage_events + `increment_usage()` (usage-only) | APPLIED live 2026-11-30 (as the old byok-usage.sql). Re-running is a no-op. |
| 0018 | `0018_missing_schema_sections.sql` | assistants, memories, google_connections, api_keys + `verify_api_key()`, `touch_api_key()` (verbatim extracts from 0001) | NOT applied yet — all six objects missing live until applied (Step 1 Q1/Q4, 2026-11-30). |

`supabase/schema.sql` is a pointer to `0001_base.sql` — it runs nothing.
Old comments that say "schema.sql" mean the base, i.e. 0001.

## How to add a migration

1. One new numbered file (`0018_...sql`), never an edit to an applied
   migration. If a file needs a fix, the fix is a NEW numbered file.
2. Idempotent: `IF NOT EXISTS` / `OR REPLACE` / `DROP ... IF EXISTS`
   everywhere, so a re-run after a failure is safe.
3. Check every column you reference on `auth.users` (and any other
   Supabase system table) against the LIVE database first — the live
   columns are `raw_app_meta_data` / `raw_user_meta_data`. A file that
   uses `app_metadata` fails live with 42703 (this exact bug cost a
   failed apply on 2026-11-30; the contract test asserted the wrong
   name too — see `0016_profiles_provider.test.ts`, which pins the
   live names).
4. Compare the tables/columns the file touches against the LIVE schema,
   not the repo copy — migrations applied live and never committed used
   to leave the repo behind (fixed by this chain; keep it that way).
5. A run that stops at the first error is PARTIAL until the database
   state is checked: query the live DB for everything the file was
   meant to create and list present vs missing before calling it a
   success. Fix the defect in the SOURCE file and re-run from the start.
6. Test changed functions with a simulated signed-in caller where
   applicable, and clean up any test rows.

## How to apply from scratch (fresh project)

Run 0001 → 0018 in order. On a fresh database every file applies
cleanly (0015's reconciliation steps are no-ops-or-correct by
construction: the 0010 shapes are what a fresh chain produces, and the
backfills move them to the code's shapes).

## Live-state checklist (run before any live apply)

Read-only queries: `supabase-live-verify-2026-11-30.sql` in the
workspace scratch dir (`~/workspace/scratch/anvix-supabase/`). It
checks: full table list; columns of every touched table; row counts
(0 users expected); the 9 functions; the `handle_new_user()` body;
RLS on every table; unique constraints on push_subscriptions /
telegram_links; the `user-files` bucket; `auth.users` metadata
columns; the `vector` / `pgcrypto` extensions. Record present vs
missing per item before deciding which files live still needs
(typically 0012–0014 if missing, 0015, 0016, 0018).

## Parked / orphaned — keep, do not drop without its own go-ahead

Spaces (0003), custom_assistants (0004), share_links + its functions
(0007), usage_ledger + usage_monthly (0008), RAG tables + vector
(0009), scheduled_tasks (0010), the `user-files` bucket (0011).
All live (believed), all unused by the app today. They are history,
not clutter to delete in a tidy-up lane.

## Known follow-ups (NOT in this lane — app code was untouched)

- Five routes + `lib/notify/auth.ts` still say "run
  `supabase/notifications.sql`" in their 503 hints. That file is
  deleted; the hints must be re-pointed at
  `migrations/0015_notifications_reconciliation.sql`.
- `app/settings/page.tsx` still says "run `supabase/byok-usage.sql`".
  That file is deleted; re-point at `migrations/0017_usage_meter.sql`.
- Comments in `lib/api-keys.ts`, `lib/google/connections.ts`,
  `lib/memory.ts`, `lib/supabase/assistants-memory.ts` say
  "schema.sql" — they mean `migrations/0001_base.sql` now.
- Two AES-256-GCM implementations (`lib/byok/crypto.ts` vs
  `lib/crypto/user-keys.ts`) claim cross-compat in a header; the claim
  is false. Merging without a migration orphans stored compare keys —
  needs its own plan.
