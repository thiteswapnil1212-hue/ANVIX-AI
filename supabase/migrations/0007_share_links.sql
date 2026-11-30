-- ANVIX AI — migration 0007: share links + comments
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0006. Idempotent — safe to re-run.
-- Public URL is /s/<token>. The owner manages links under RLS; the
-- public reads them ONLY through the SECURITY DEFINER functions below,
-- which return a resource only when its link is active and unexpired,
-- and never expose user_id. `resource_id` has no FK by design — one
-- link table covers conversations, projects and assistants.

create table if not exists public.share_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  resource_type text not null check (resource_type in ('conversation', 'project', 'assistant')),
  resource_id uuid not null,
  token text not null unique,
  title text,
  allow_comments boolean not null default true,
  is_active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.share_comments (
  id uuid primary key default gen_random_uuid(),
  share_link_id uuid not null references public.share_links (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_share_links_user
  on public.share_links (user_id);
create index if not exists idx_share_links_token
  on public.share_links (token);
create index if not exists idx_share_comments_link
  on public.share_comments (share_link_id, created_at asc);

alter table public.share_links enable row level security;
alter table public.share_comments enable row level security;

drop policy if exists "share_links: own rows" on public.share_links;
create policy "share_links: own rows" on public.share_links
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Comments are auth-only in v1. A signed-in user may comment on an
-- active link that allows comments; they can only ever touch their own rows.
drop policy if exists "share_comments: read own + active links" on public.share_comments;
create policy "share_comments: read own + active links" on public.share_comments
  for select using (
    auth.uid() = author_id
    or exists (
      select 1 from public.share_links l
      where l.id = share_link_id and l.is_active
        and (l.expires_at is null or l.expires_at > now())
    )
  );
drop policy if exists "share_comments: insert own on active links" on public.share_comments;
create policy "share_comments: insert own on active links" on public.share_comments
  for insert with check (
    auth.uid() = author_id
    and exists (
      select 1 from public.share_links l
      where l.id = share_link_id and l.is_active and l.allow_comments
        and (l.expires_at is null or l.expires_at > now())
    )
  );
drop policy if exists "share_comments: delete own" on public.share_comments;
create policy "share_comments: delete own" on public.share_comments
  for delete using (auth.uid() = author_id);

-- ------------------------------------------- public read (no auth needed)
-- Returns one row for a valid token, nothing for an unknown / inactive /
-- expired link or a deleted resource. Never exposes user_id.
create or replace function public.get_shared_resource(p_token text)
returns table (
  resource_type text,
  resource_id uuid,
  title text,
  allow_comments boolean,
  payload jsonb
)
language sql
security definer
set search_path = public
as $$
  select
    l.resource_type,
    l.resource_id,
    coalesce(l.title, ''),
    l.allow_comments,
    case l.resource_type
      when 'conversation' then (
        select to_jsonb(c) from public.conversations c where c.id = l.resource_id
      )
      when 'project' then (
        select to_jsonb(p) from public.projects p where p.id = l.resource_id
      )
      when 'assistant' then (
        select to_jsonb(a) from public.custom_assistants a where a.id = l.resource_id
      )
    end
  from public.share_links l
  where l.token = p_token
    and l.is_active
    and (l.expires_at is null or l.expires_at > now())
    and (
      (l.resource_type = 'conversation' and exists (select 1 from public.conversations c where c.id = l.resource_id))
      or (l.resource_type = 'project' and exists (select 1 from public.projects p where p.id = l.resource_id))
      or (l.resource_type = 'assistant' and exists (select 1 from public.custom_assistants a where a.id = l.resource_id))
    );
$$;

create or replace function public.get_share_comments(p_token text)
returns table (
  id uuid,
  author_id uuid,
  body text,
  created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select sc.id, sc.author_id, sc.body, sc.created_at
  from public.share_comments sc
  join public.share_links l on l.id = sc.share_link_id
  where l.token = p_token
    and l.is_active
    and (l.expires_at is null or l.expires_at > now())
  order by sc.created_at asc;
$$;
