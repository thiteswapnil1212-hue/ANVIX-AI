# ANVIX AI — Supabase migrations

The single index for the ANVIX database. Read this before touching any
file here. (Rewritten 2026-12-31, audit part 5 F-18 — the previous
table ended at 0018 and its fresh-install claims were false.)

## ⚠️ Apply ONLY to the dedicated ANVIX project

- **NEVER** run these against the SkillGrid project (ref
  `afyprzeoadhsaojbqmgf`) or any other project. SkillGrid already has
  tables named `profiles`, `projects`, `push_subscriptions` with its own
  columns — these files would alter/corrupt them.
- The ANVIX project (ref `blhmsgqggprlujkjkyke`, region ap-south-1
  Mumbai, free tier) exists since 2026-11-22.

## Live state (2026-12-31)

- **Applied live:** 0001–0036 and 0038.
- **NOT applied live:** 0037 (soft-delete `deleted_at`), 0039, 0040,
  0041.
- **Run order for the pending files:** 0037 → 0039 → 0041, then 0040
  **only after** the app changes named in its header are deployed
  (0040 is gated — running it early breaks api-keys, Google/MCP
  connections, Telegram linking, BYOK save and public assistant
  links). 0041 needs the pg_cron extension (see its header).
- Paste warning: the Supabase SQL Editor has been seen adding a
  stray `)` after the final semicolon when pasting — check the tail
  of the editor and delete any stray `)` before pressing Run.

## The chain — run in order, one file at a time

Dashboard → SQL Editor → New query, paste one file, Run, check success
before the next. Files are idempotent (safe to re-run) **except**
where a header says otherwise; 0007 is a tombstone no-op (below).

| # | File | What it does |
|---|---|---|
| 0001 | `0001_base.sql` | profiles, conversations, messages, projects, shares/share_comments/share_reports, assistants, memories, research_runs, google_connections, api_keys; `handle_new_user()`; `verify_api_key()`/`touch_api_key()`; RLS everywhere |
| 0002 | `0002_profiles_messages_extend.sql` | profiles + messages columns (custom_instructions, avatar_url, defaults, thinking, sources, attachments, mode) |
| 0003 | `0003_spaces.sql` | spaces, space_conversations, projects.space_id — PARKED |
| 0004 | `0004_assistants.sql` | custom_assistants, assistant_files — PARKED (code uses `assistants`) |
| 0005 | `0005_byok_keys.sql` | user_api_keys + column REVOKE on encrypted_key — canonical BYOK shape |
| 0006 | `0006_push_subscriptions.sql` | push_subscriptions (shape superseded by 0015) |
| 0007 | `0007_share_links.sql` | **TOMBSTONE no-op** (edited 2026-12-31): the dead share_links system it once created broke fresh installs and could resurrect on re-run; 0029 drops it wherever it landed. Creates/alters/drops nothing |
| 0008 | `0008_usage_ledger.sql` | usage_ledger + usage_monthly view — PARKED (code uses usage_events) |
| 0009 | `0009_rag.sql` | vector extension, rag_documents, rag_chunks, `match_rag_chunks()` |
| 0010 | `0010_telegram_scheduled.sql` | telegram_links (shape superseded by 0015), scheduled_tasks |
| 0011 | `0011_storage.sql` | `user-files` bucket (private) + 4 storage policies |
| 0012 | `0012_chat_organization.sql` | conversations.folder/tags + FTS indexes |
| 0013 | `0013_research_runs.sql` | research_runs (mirror of the 0001 section) |
| 0014 | `0014_shares_github.sql` | shares/share_comments/share_reports (mirror of the 0001 section) |
| 0015 | `0015_notifications_reconciliation.sql` | reconciles push_subscriptions + telegram_links; telegram_link_codes + link/unlink RPCs |
| 0016 | `0016_profiles_provider.sql` | profiles.provider + `handle_new_user()` rewrite |
| 0017 | `0017_usage_meter.sql` | usage_events + `increment_usage()` |
| 0018 | `0018_missing_schema_sections.sql` | assistants, memories, google_connections, api_keys + verify/touch RPCs (extracts from 0001 for DBs that missed them) |
| 0019 | `0019_compare_image_persistence.sql` | compare + generated-image persistence columns |
| 0020 | `0020_message_pins.sql` | messages.pinned |
| 0021 | `0021_user_prompt_templates.sql` | user_prompt_templates |
| 0022 | `0022_personalisation.sql` | profiles inferred_interests / interests_updated_at / personalisation_counts |
| 0023 | `0023_user_prompt_templates_source_message.sql` | templates source_message_id |
| 0024 | `0024_generated_assistants.sql` | assistants.origin + dismissed_generated_assistants |
| 0025 | `0025_rag_match_space_filter.sql` | `match_rag_chunks()` 3-arg space-filtered form |
| 0026 | `0026_bandit_arm_stats.sql` | ranking_arm_stats |
| 0027 | `0027_generated_assistants_unique_name_dismissal_id.sql` | unique (owner_id, name) on assistants; dismissal assistant_id |
| 0028 | `0028_revoke_unlink_telegram_account_anon.sql` | unlink RPC anon/authenticated revoke (PUBLIC trap fixed by 0035) |
| 0029 | `0029_drop_dead_share_links_system.sql` | drops share_links + dead RPCs; repairs share_comments shape if needed |
| 0030 | `0030_byok_read_via_security_definer_rpc.sql` | `get_own_byok_key()` + encrypted_key REVOKE restated |
| 0031 | `0031_revoke_usage_rpcs_anon.sql` | increment_usage/touch_api_key service-role only |
| 0032 | `0032_link_telegram_account_service_role.sql` | link_telegram_account service-role only, atomic consume |
| 0033 | `0033_purge_stale_link_codes_usage_events.sql` | one-shot purge (recurring schedule is 0041) |
| 0034 | `0034_linked_resource_ownership.sql` | messages/rag_documents/projects linked-ownership policies |
| 0035 | `0035_revoke_unlink_telegram_account_public.sql` | PUBLIC revoke on unlink RPC |
| 0036 | `0036_message_follow_ups.sql` | messages.follow_ups |
| 0037 | `0037_conversations_deleted_at.sql` | conversations.deleted_at soft delete — **not live yet** |
| 0038 | `0038_mcp_connections.sql` | mcp_connections + mcp_tool_calls audit |
| 0039 | `0039_audit_db_hardening.sql` | audit 2026-12-31: usage_monthly invoker, api_keys guard trigger + caps, shares/linked ownership, function grants, checks, indexes, updated_at triggers — safe before app deploy, **not live yet** |
| 0040 | `0040_audit_column_revokes_rpc.sql` | audit 2026-12-31: column REVOKEs + narrow RPCs (ciphertext, audit log, link codes, verify oracle, assistants anon) — **GATED on app changes in its header, not live yet** |
| 0041 | `0041_audit_purge_schedule.sql` | audit 2026-12-31: `purge_expired_rows()` + daily pg_cron job — **not live yet**, needs pg_cron |

`supabase/schema.sql` is a pointer to `0001_base.sql` — it runs nothing.

## How to add a migration

1. One new numbered file, never an edit to an applied migration. If a
   file needs a fix, the fix is a NEW numbered file. (Sole exception
   on record: the 0007 tombstone, 2026-12-31 — the original body
   broke fresh installs and could resurrect a dropped leaky system
   on re-run; its header records the reasoning.)
2. Idempotent: `IF NOT EXISTS` / `OR REPLACE` / `DROP ... IF EXISTS`
   everywhere, so a re-run after a failure is safe.
3. Check every column you reference on `auth.users` (and any other
   Supabase system table) against the LIVE database first — the live
   columns are `raw_app_meta_data` / `raw_user_meta_data`.
4. Compare the tables/columns the file touches against the LIVE
   schema, not the repo copy.
5. A run that stops at the first error is PARTIAL until the database
   state is checked: query the live DB for everything the file was
   meant to create and list present vs missing before calling it a
   success. Fix the defect in the SOURCE file and re-run from the
   start. Check the editor tail for a stray `)` before Run.
6. Add a pin test (`<migration>.test.ts`, node:test contract style)
   with every migration, and state deploy order + gating in the
   header — especially any REVOKE that an app path still depends on.

## How to apply from scratch (fresh project)

Run 0001 → 0041 in order (0007 is a no-op tombstone; 0040's gate is
about the app code, not the chain — on a fresh project with current
app code it applies in sequence; 0041 needs pg_cron available).
Every file is idempotent, so a failed file can be fixed and re-run
from its start.

## Parked / orphaned — keep, do not drop without its own go-ahead

Spaces (0003), custom_assistants + assistant_files (0004),
usage_ledger + usage_monthly (0008), scheduled_tasks (0010), the
`user-files` bucket (0011). share_links is NOT parked — it was
dropped by 0029 and 0007 is a tombstone. Parked ≠ inert: these
objects are live with RLS, so new hardening (0039/0040) covers them
too. Keep-or-drop remains a product decision.

## Known follow-ups

- Two AES-256-GCM implementations (`lib/byok/crypto.ts` vs
  `lib/crypto/user-keys.ts`) share the BYOK_ENCRYPTION_KEY env var
  and are NOT cross-compatible (G-08). Google tokens use
  `lib/google/crypto.ts`; MCP PATs use `lib/byok/crypto.ts` only.
  Merging formats needs its own re-encryption plan.
- Derived-signal rows (ranking_arm_stats, profiles inferred
  columns, memories) stay owner-writable by design — the app syncs
  them with the user JWT and impact is self-only (0039 bounds them).
  Making them server-only is an app-architecture change, not a
  migration.
