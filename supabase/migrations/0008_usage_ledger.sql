-- ANVIX AI — migration 0008: usage / quota ledger
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0007. Idempotent — safe to re-run.
-- One row per user / day / provider / model, upserted by the server route
-- after each AI call (tokens + requests increment). The monthly view is
-- what the quota meter reads. RLS: owners may SELECT their own usage;
-- there is deliberately NO insert/update/delete policy for the
-- `authenticated` role — only the service-role client (API routes)
-- writes. A user can read their own usage but never inflate or erase it.

create table if not exists public.usage_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  period date not null,
  provider text not null,
  model text not null,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  requests integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, period, provider, model)
);

create index if not exists idx_usage_ledger_user_period
  on public.usage_ledger (user_id, period desc);

alter table public.usage_ledger enable row level security;

drop policy if exists "usage_ledger: own rows read-only" on public.usage_ledger;
create policy "usage_ledger: own rows read-only" on public.usage_ledger
  for select using (auth.uid() = user_id);

create or replace view public.usage_monthly as
  select
    user_id,
    date_trunc('month', period)::date as month,
    provider,
    model,
    sum(input_tokens) as input_tokens,
    sum(output_tokens) as output_tokens,
    sum(requests) as requests
  from public.usage_ledger
  group by user_id, date_trunc('month', period), provider, model;
