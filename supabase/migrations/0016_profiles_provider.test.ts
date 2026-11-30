import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for the stored profile row (auth wall, 2026-11-30).
//
// There is no live database in this environment, so these tests pin
// the SQL itself: the migration that stores the sign-in provider,
// the trigger that fills a profile row at sign-up, and the RLS
// policy that keeps one user's row invisible to every other user.
// The live proof (a real sign-up producing a row) is the user's own
// step after deploy — see the Phase 0 checklist.

const migration = readFileSync(
  new URL("./0016_profiles_provider.sql", import.meta.url),
  "utf8"
);
const schema = readFileSync(
  new URL("./0001_base.sql", import.meta.url),
  "utf8"
);

test("provider migration adds the column and backfills from auth.users", () => {
  assert.match(
    migration,
    /alter table public\.profiles\s+add column if not exists provider text/i
  );
  // Backfill reads the provider Supabase Auth stored at sign-up.
  assert.match(migration, /from auth\.users u/i);
  assert.match(migration, /raw_app_meta_data ->> 'provider'/i);
  assert.match(migration, /where u\.id = p\.id\s+and p\.provider is null/i);
});

test("sign-up trigger stores id, email, display name and provider", () => {
  // The trigger function (updated by the migration) inserts all four
  // stored fields; provider comes from the auth metadata, never from
  // client input.
  assert.match(
    migration,
    /insert into public\.profiles \(id, email, display_name, provider\)/i
  );
  assert.match(
    migration,
    /coalesce\(new\.raw_app_meta_data ->> 'provider', 'email'\)/i
  );
  assert.match(
    migration,
    /coalesce\(new\.raw_user_meta_data ->> 'display_name', new\.raw_user_meta_data ->> 'full_name'\)/i
  );
  // The trigger that fires it on every new auth user still exists in
  // the base schema.
  assert.match(
    schema,
    /create trigger on_auth_user_created\s+after insert on auth\.users/i
  );
  assert.match(
    schema,
    /for each row execute function public\.handle_new_user\(\)/i
  );
});

test("profiles table stores created_at for every row", () => {
  assert.match(
    schema,
    /create table if not exists public\.profiles \([\s\S]*?created_at timestamptz not null default now\(\)/i
  );
});

test("profiles RLS lets a user see and edit ONLY their own row", () => {
  assert.match(
    schema,
    /alter table public\.profiles enable row level security/i
  );
  // The one profiles policy keys every access to the caller's own id.
  const policy = /create policy "profiles: own row" on public\.profiles\s+for all using \(auth\.uid\(\) = id\) with check \(auth\.uid\(\) = id\)/i;
  assert.match(schema, policy);
  // No profiles policy ever grants blanket access.
  const profilesBlock = schema.slice(schema.indexOf("public.profiles"));
  assert.doesNotMatch(profilesBlock, /using \(true\)/i);
});
