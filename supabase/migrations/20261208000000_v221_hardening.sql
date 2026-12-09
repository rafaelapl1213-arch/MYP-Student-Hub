-- MYP Student Hub 2.2.1 — cloud hardening. Run AFTER the two earlier migrations (2.0.0 schema, 2.0.1 quotas).
-- Re-runnable. Changes no student data. Works with "automatic API grants for new tables" turned OFF: every grant this
-- file needs is written out explicitly below.
--
-- 1. Version guard: a record written by a newer app version can no longer be overwritten (or deleted) by an older
--    app version. Older apps get an UPDATE_REQUIRED error and keep their changes on the device; nothing is lost.
-- 2. Optional minimum app version for ALL writes (public.app_config 'min_client_schema'), for when every device has
--    been updated. Default 3 = every app from 2.0.0 on may still write records it does not share with a newer device.
-- 3. storage_allows_upload() only answers for the signed-in account (it used to accept any account id).

-- ---------------------------------------------------------------- 1. public, read-only app configuration
create table if not exists public.app_config (
  key text primary key check (key ~ '^[a-z_]{1,40}$'),
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_config enable row level security;
alter table public.app_config force row level security;
drop policy if exists "app config: read" on public.app_config;
create policy "app config: read" on public.app_config for select to anon, authenticated using (true);
revoke all on public.app_config from anon, authenticated;
grant select on public.app_config to anon, authenticated;
-- Students can read it (the app uses it to explain "update required"); only the owner (SQL editor) can change it.
insert into public.app_config (key, value) values ('min_client_schema', '3'::jsonb) on conflict (key) do nothing;

create or replace function public.min_client_schema() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from public.app_config where key = 'min_client_schema'), 3);
$$;
revoke all on function public.min_client_schema() from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. version guard on every write path
-- Runs for sync_push() AND for direct table writes through the API, so no client can bypass it.
create or replace function public.sync_records_version_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare minv int := public.min_client_schema();
begin
  if new.schema_version < minv then
    raise exception 'UPDATE_REQUIRED: this version of Student Hub is too old to sync (record format %, minimum %). Update the app; nothing on this device was changed.', new.schema_version, minv
      using errcode = 'P0001', hint = 'update_required';
  end if;
  if tg_op = 'UPDATE' and new.schema_version < old.schema_version then
    raise exception 'UPDATE_REQUIRED: % was last saved by a newer version of Student Hub (record format %, this app %). Update the app; nothing was overwritten.', old.tbl, old.schema_version, new.schema_version
      using errcode = 'P0001', hint = 'update_required';
  end if;
  return new;
end $$;
revoke all on function public.sync_records_version_guard() from public, anon, authenticated;
drop trigger if exists sync_records_version_guard on public.sync_records;
create trigger sync_records_version_guard before insert or update on public.sync_records for each row execute function public.sync_records_version_guard();

-- What the app asks before syncing (cheap, no data): the minimum record format the cloud accepts.
create or replace function public.sync_requirements() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('min_client_schema', public.min_client_schema(), 'protocol', 1);
$$;
revoke all on function public.sync_requirements() from public, anon;
grant execute on function public.sync_requirements() to authenticated;

-- ---------------------------------------------------------------- 3. attachment allowance: own account only
create or replace function public.storage_allows_upload(uid uuid) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select uid is not null and uid = auth.uid()
     and coalesce((select sum(coalesce((o.metadata->>'size')::bigint, 0)) from storage.objects o
                    where o.bucket_id = 'attachments' and (storage.foldername(o.name))[1] = uid::text), 0)
         < (select max_file_bytes from public.account_quota(uid));
$$;
revoke all on function public.storage_allows_upload(uuid) from public, anon;
grant execute on function public.storage_allows_upload(uuid) to authenticated;

-- ---------------------------------------------------------------- 4. tighten function privileges
-- Trigger functions are never called directly; remove the default PUBLIC execute right anyway.
revoke all on function public.sync_records_bump() from public, anon, authenticated;
revoke all on function public.sync_records_quota() from public, anon, authenticated;
