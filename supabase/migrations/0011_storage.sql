-- ANVIX AI — migration 0011: `user-files` Storage bucket
-- WARNING: apply ONLY to the NEW dedicated ANVIX project. NEVER run this against the SkillGrid project (ref afyprzeoadhsaojbqmgf) or any other project — it already has tables with these names and different schemas.
-- Run after 0010. Idempotent — safe to re-run.
-- Private bucket. Object keys are <user_id>/<kind>/<uuid>-<filename>.
-- The owner can read/write/delete only objects under their own user_id
-- folder; nobody else can read them. Public access is never granted —
-- shared files are served through the app, not through public URLs.
-- Used for: RAG uploads, assistant files, chat attachments.

insert into storage.buckets (id, name, public)
values ('user-files', 'user-files', false)
on conflict (id) do nothing;

drop policy if exists "user-files: owner read" on storage.objects;
create policy "user-files: owner read" on storage.objects
  for select using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "user-files: owner write" on storage.objects;
create policy "user-files: owner write" on storage.objects
  for insert with check (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "user-files: owner update" on storage.objects;
create policy "user-files: owner update" on storage.objects
  for update using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  ) with check (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "user-files: owner delete" on storage.objects;
create policy "user-files: owner delete" on storage.objects
  for delete using (
    bucket_id = 'user-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
