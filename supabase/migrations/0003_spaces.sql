-- ANVIX AI — migration 0003: spaces (Wave 3)
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0002. Idempotent — safe to re-run.
-- A space groups chats (many-to-many) and generated projects, and carries
-- instructions that are injected into the system prompt for every chat
-- inside it, after the global custom_instructions.

create table if not exists public.spaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  instructions text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.space_conversations (
  space_id uuid not null references public.spaces (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (space_id, conversation_id)
);

alter table public.projects
  add column if not exists space_id uuid references public.spaces (id) on delete set null;

create index if not exists idx_spaces_user_updated
  on public.spaces (user_id, updated_at desc);
create index if not exists idx_space_conversations_conversation
  on public.space_conversations (conversation_id);
create index if not exists idx_projects_space
  on public.projects (space_id);

alter table public.spaces enable row level security;
alter table public.space_conversations enable row level security;

drop policy if exists "spaces: own rows" on public.spaces;
create policy "spaces: own rows" on public.spaces
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- A join row is writable only when the caller owns BOTH the space and the
-- conversation it links.
drop policy if exists "space_conversations: own rows" on public.space_conversations;
create policy "space_conversations: own rows" on public.space_conversations
  for all
  using (
    exists (select 1 from public.spaces s where s.id = space_id and s.user_id = auth.uid())
    and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
  )
  with check (
    exists (select 1 from public.spaces s where s.id = space_id and s.user_id = auth.uid())
    and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
  );
