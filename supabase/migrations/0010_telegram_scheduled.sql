-- ANVIX AI — migration 0010: Telegram linkage + scheduled tasks
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0009. Idempotent — safe to re-run.
-- telegram_links is 1:1 per user. Linking happens via a bot deep-link
-- with a one-time token; the bot webhook (server route) verifies the
-- token and writes the row with the service role.
-- scheduled_tasks.cron is a standard 5-field cron expression, validated
-- in code. Execution is external (cron-job.org / QStash) calling a server
-- endpoint with a shared CRON_SECRET — the endpoint uses the service
-- role and never trusts the caller for a user_id. Results land in-app
-- as a chat message (in_app) or via Telegram / push when linked.

create table if not exists public.telegram_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade unique,
  telegram_chat_id bigint not null,
  telegram_username text,
  is_active boolean not null default true,
  linked_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.scheduled_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  prompt text not null,
  cron text not null,
  timezone text not null default 'Asia/Kolkata',
  channel text not null default 'in_app' check (channel in ('in_app', 'telegram', 'push')),
  next_run_at timestamptz,
  last_run_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scheduled_tasks_user
  on public.scheduled_tasks (user_id, next_run_at);

alter table public.telegram_links enable row level security;
alter table public.scheduled_tasks enable row level security;

drop policy if exists "telegram_links: own row" on public.telegram_links;
create policy "telegram_links: own row" on public.telegram_links
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "scheduled_tasks: own rows" on public.scheduled_tasks;
create policy "scheduled_tasks: own rows" on public.scheduled_tasks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
