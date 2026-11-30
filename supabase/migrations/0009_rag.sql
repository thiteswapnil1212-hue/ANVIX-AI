-- ANVIX AI — migration 0009: RAG documents + pgvector chunks
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0008. Idempotent — safe to re-run.
-- `vector(768)` is pinned to Gemini text-embedding-004. If a different
-- embedding model is ever used, the dimension must match — changing it
-- later needs a new column + a full re-embed, so 768 is fixed here.
-- Retrieval goes through match_rag_chunks() so the query embedding never
-- leaves the server; the function only ever returns the caller's own rows
-- (auth.uid() filter inside).

create extension if not exists vector;

create table if not exists public.rag_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  space_id uuid references public.spaces (id) on delete set null,
  title text not null,
  source_type text not null check (source_type in ('upload', 'url')),
  source_url text,
  file_path text,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'ready', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.rag_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.rag_documents (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  chunk_index integer not null,
  content text not null,
  embedding vector(768),
  created_at timestamptz not null default now()
);

create index if not exists idx_rag_documents_user
  on public.rag_documents (user_id, updated_at desc);
create index if not exists idx_rag_chunks_document
  on public.rag_chunks (document_id, chunk_index);
create index if not exists idx_rag_chunks_embedding
  on public.rag_chunks using hnsw (embedding vector_cosine_ops);

alter table public.rag_documents enable row level security;
alter table public.rag_chunks enable row level security;

drop policy if exists "rag_documents: own rows" on public.rag_documents;
create policy "rag_documents: own rows" on public.rag_documents
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "rag_chunks: own rows" on public.rag_chunks;
create policy "rag_chunks: own rows" on public.rag_chunks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Cosine-similarity search over the caller's own chunks only.
-- Called from the server route with the user's JWT (auth.uid() works);
-- the service role must NOT call this without a user context.
create or replace function public.match_rag_chunks(
  query_embedding vector(768),
  match_count int default 5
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
  where rc.user_id = auth.uid()
    and rc.embedding is not null
  order by rc.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 20);
$$;
