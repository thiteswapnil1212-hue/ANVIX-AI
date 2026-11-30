-- ANVIX AI — migration 0004: custom assistants ("skills" pattern)
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0003. Idempotent — safe to re-run.
-- A named assistant = instructions + a tool allow-list + attached files.
-- File bytes live in the `user-files` Storage bucket; only metadata here.
-- `is_public` does NOT make the assistant world-readable — it only allows
-- the owner to create a share_links row for it (see 0007).

create table if not exists public.custom_assistants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text,
  instructions text not null default '',
  tools jsonb not null default '[]'::jsonb,
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.assistant_files (
  id uuid primary key default gen_random_uuid(),
  assistant_id uuid not null references public.custom_assistants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  file_name text not null,
  file_path text not null,
  file_size bigint,
  created_at timestamptz not null default now()
);

create index if not exists idx_assistants_user_updated
  on public.custom_assistants (user_id, updated_at desc);
create index if not exists idx_assistant_files_assistant
  on public.assistant_files (assistant_id);

alter table public.custom_assistants enable row level security;
alter table public.assistant_files enable row level security;

drop policy if exists "custom_assistants: own rows" on public.custom_assistants;
create policy "custom_assistants: own rows" on public.custom_assistants
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "assistant_files: own rows" on public.assistant_files;
create policy "assistant_files: own rows" on public.assistant_files
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- tools: ["web_search", "code_execution", "file_read", ...] — the server
-- validates every entry against an allow-list; unknown names are ignored.
