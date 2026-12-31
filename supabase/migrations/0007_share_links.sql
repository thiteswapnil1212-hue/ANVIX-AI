-- ANVIX AI — migration 0007: TOMBSTONE (edited 2026-12-31, audit part 5 F-08)
--
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run
-- this against the SkillGrid project (ref afyprzeoadhsaojbqmgf).
--
-- This file originally created a second, incompatible share system
-- (share_links + a share_comments shape keyed by share_link_id /
-- author_id, plus get_shared_resource() / get_share_comments()).
-- The canonical system is shares + share_comments from 0001/0014;
-- the 0007 system was dead, its get_shared_resource() leaked the
-- owner's user_id in whole-row JSON, and migration 0029 drops it
-- wherever it landed.
--
-- Why this file was edited in place (the one exception to the
-- never-edit rule, recorded here): the original body BROKE the
-- fresh-install chain — 0001 creates canonical share_comments
-- first, so 0007's CREATE TABLE IF NOT EXISTS no-oped and its
-- index/policies/function then errored on columns that do not
-- exist — and re-running the original on the current live DB would
-- RESURRECT share_links + the leaky get_shared_resource() before
-- erroring. A new migration cannot fix either: the break happens
-- while this file runs, before any later file.
--
-- Live-apply implications: NONE. The live DB already ran the chain
-- and 0029 removed the dead objects; this tombstone creates,
-- alters and drops nothing, so running it live is a harmless
-- no-op and NOT running it changes nothing. Fresh installs now
-- apply 0001 -> ... -> 0041 cleanly with canonical shares only.
-- If an old database still has share_links, run 0029 (not this
-- file) to remove it.

do $$
begin
  raise notice '0007 is a tombstone: dead share_links system, see 0029';
end $$;
