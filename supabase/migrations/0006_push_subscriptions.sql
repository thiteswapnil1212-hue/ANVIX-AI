-- ANVIX AI — migration 0006: Web Push subscriptions (VAPID)
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0005. Idempotent — safe to re-run.
-- The browser inserts its subscription after the user grants notification
-- permission. The server push route reads rows with the service-role
-- client (RLS bypass) and sends via VAPID. `endpoint` is unique so
-- re-subscribing upserts instead of duplicating; expired endpoints
-- (HTTP 410 from the push service) are deleted by the sender.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions: own rows" on public.push_subscriptions;
create policy "push_subscriptions: own rows" on public.push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
