-- ANVIX AI — migration 0025: RAG retrieval misses in-scope chunks
--
-- Run in the Supabase SQL Editor on the ANVIX project ONLY
-- (ref blhmsgqggprlujkjkyke). NEVER run against the SkillGrid project
-- (ref afyprzeoadhsaojbqmgf).
--
-- Idempotent — safe to re-run (DROP FUNCTION IF EXISTS + CREATE OR
-- REPLACE FUNCTION).
-- Deploy order: the app code (lib/rag/retrieve.ts) calls the new
-- 3-argument form first and falls back to the old 2-argument call
-- when the function has not been replaced yet, so a deploy before
-- the live apply cannot break chat — RAG just keeps the old
-- behaviour (top 20 across all spaces, code-side space filter)
-- until this apply lands. Until then, in-scope chunks ranked below
-- the old top 20 stay missed — expected, not a bug.
--
-- WHY IT EXISTS (audit 2026-12-05 item 19)
--   `match_rag_chunks` over-fetched only 20 candidates and had no
--   space filter at all — worse, the function itself clamped
--   `match_count` to 20 (`limit least(..., 20)`), so raising the
--   fetch count in code alone could never fix the miss: in-scope
--   chunks ranked below the global top 20 were dropped by the
--   code-side space filter and retrieval returned null even though
--   ready in-scope documents existed. The fix filters by space
--   INSIDE the function (join to rag_documents) and raises the
--   clamp to 100. The code-side space filter stays as defence in
--   depth, and the code passes the space through so the database
--   does the filtering before the limit.

-- A new parameter is a new overload in Postgres — DROP the old
-- 2-argument form first so only the 3-argument form remains.
drop function if exists public.match_rag_chunks(vector, int);

create or replace function public.match_rag_chunks(
  query_embedding vector(768),
  match_count int default 5,
  filter_space_id uuid default null
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  similarity float
)
language sql
security definer
set search_path = public
as $$
  select
    rc.id,
    rc.document_id,
    rc.content,
    1 - (rc.embedding <=> query_embedding) as similarity
  from public.rag_chunks rc
  join public.rag_documents rd on rd.id = rc.document_id
  where rc.user_id = auth.uid()
    and rd.user_id = auth.uid()
    and rc.embedding is not null
    and (
      (filter_space_id is null and rd.space_id is null)
      or (filter_space_id is not null and rd.space_id = filter_space_id)
    )
  order by rc.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 100);
$$;
