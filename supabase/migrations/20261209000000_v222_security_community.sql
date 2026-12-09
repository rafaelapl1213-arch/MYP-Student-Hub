-- MYP Student Hub 2.2.2 — invitation-only registration, security hardening, community & leaderboards.
-- Run AFTER every earlier migration (…_v2, …_quotas, …_v221_hardening, …_advisor_hardening).
-- Additive and re-runnable: creates or replaces objects, never deletes or rewrites student records.
-- Works with "automatic API grants" turned OFF: every grant is explicit.
--
--  1. private schema (never exposed through the API) and small helpers
--  2. invitation-only registration, enforced by a trigger on auth.users (the API cannot bypass it)
--  3. owner-only invitation management (SQL editor)
--  4. rate limits
--  5. sync: same-schema version guard (app build number), no hard deletes, fixed search paths
--  6. attachments: size-aware quota for new files AND replacements, serialised per account, smaller per-file cap
--  7. per-account caps on devices and push reminders
--  8. community directory and leaderboards (minimal profile, server-computed statistics)

-- =============================================================================== 1. private schema + helpers
create schema if not exists private;
revoke all on schema private from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema private from anon'; end if;
  -- authenticated may USE the schema only so that sync_push (security invoker) can call private.rate_hit(); the
  -- schema is not in the API's exposed schemas, so nothing in it is reachable over HTTP.
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant usage on schema private to authenticated'; end if;
end $$;

-- Safe casts: malformed JSON from one account must never break a query for everyone.
create or replace function private.try_ts(t text) returns timestamptz
language plpgsql immutable set search_path = '' as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}' then return null; end if;
  return t::timestamptz;
exception when others then return null;
end $$;
create or replace function private.try_local_ts(t text) returns timestamp
language plpgsql immutable set search_path = '' as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}' then return null; end if;
  return left(t, 16)::timestamp;
exception when others then return null;
end $$;
create or replace function private.try_num(t text) returns numeric
language sql immutable set search_path = '' as $$
  select case when t ~ '^\d{1,7}(\.\d{1,6})?$' then t::numeric end;
$$;
create or replace function private.valid_tz(t text) returns text
language sql stable set search_path = '' as $$
  select coalesce((select name from pg_catalog.pg_timezone_names where name = t limit 1), 'UTC');
$$;
revoke all on function private.try_ts(text), private.try_local_ts(text), private.try_num(text), private.valid_tz(text) from public;

-- =============================================================================== 2. invitation-only registration
create table if not exists private.invitations (
  id uuid primary key default gen_random_uuid(),
  code_hash bytea not null unique,                       -- sha256 of the normalised code; the code itself is never stored
  hint text not null,                                    -- last 4 characters, to recognise a code in the list
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  max_uses int not null default 1 check (max_uses between 1 and 50),
  uses int not null default 0 check (uses >= 0),
  revoked_at timestamptz
);
create table if not exists private.invitation_redemptions (
  invitation_id uuid not null references private.invitations(id) on delete cascade,
  user_id uuid not null,
  redeemed_at timestamptz not null default now(),
  primary key (invitation_id, user_id)
);
create table if not exists private.registration_settings (
  id boolean primary key default true check (id),
  invitations_required boolean not null default true
);
insert into private.registration_settings (id) values (true) on conflict (id) do nothing;
revoke all on private.invitations, private.invitation_redemptions, private.registration_settings from public;

create or replace function private.normalise_code(c text) returns text
language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(c, ''), '[^A-Za-z0-9]', '', 'g'));
$$;
create or replace function private.code_hash(c text) returns bytea
language sql immutable set search_path = '' as $$
  select pg_catalog.sha256(pg_catalog.convert_to('myp-invite:' || private.normalise_code(c), 'UTF8'));
$$;

-- Runs inside the sign-up transaction. Any failure aborts the creation of the account, whichever API created it.
create or replace function private.require_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  code text := private.normalise_code(new.raw_user_meta_data ->> 'invite_code');
  inv private.invitations;
begin
  -- The code is never kept in the account's metadata.
  if new.raw_user_meta_data ? 'invite_code' then new.raw_user_meta_data := new.raw_user_meta_data - 'invite_code'; end if;
  if not coalesce((select invitations_required from private.registration_settings where id), true) then return new; end if;
  if coalesce((to_jsonb(new) ->> 'is_anonymous')::boolean, false) then
    raise exception 'INVITATION_REQUIRED: anonymous accounts are not allowed' using errcode = 'P0001';
  end if;
  if char_length(code) <> 16 then
    raise exception 'INVITATION_INVALID: an invitation code is required' using errcode = 'P0001';
  end if;
  -- FOR UPDATE: two sign-ups with the same code are serialised, so a single-use code can never be used twice.
  select * into inv from private.invitations where code_hash = private.code_hash(code) for update;
  if not found or inv.revoked_at is not null or inv.expires_at <= now() or inv.uses >= inv.max_uses then
    raise exception 'INVITATION_INVALID: the invitation code is not valid, has expired or was already used' using errcode = 'P0001';
  end if;
  update private.invitations set uses = uses + 1 where id = inv.id;
  insert into private.invitation_redemptions (invitation_id, user_id) values (inv.id, new.id) on conflict do nothing;
  return new;
end $$;
revoke all on function private.require_invitation() from public;
drop trigger if exists myp_require_invitation on auth.users;
create trigger myp_require_invitation before insert on auth.users for each row execute function private.require_invitation();

-- =============================================================================== 3. owner-only invitation management
-- Run these in the Supabase SQL editor (they are not callable through the API):
--   select * from private.create_invitations(5, 14, 1, 'Grade 10 friends');   -- 5 single-use codes valid 14 days
--   select * from private.list_invitations();
--   select private.revoke_invitation('ABCD-EFGH-JKLM-NPQR');                   -- or the code's id
create or replace function private.new_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 symbols: 5 random bits each, 80 bits per code
  b bytea := pg_catalog.uuid_send(gen_random_uuid()) || pg_catalog.uuid_send(gen_random_uuid());
  idx int[] := array[0,1,2,3,4,5,7,9,10,11,12,13,14,15,16,17]; -- skips the uuid version/variant bytes (6, 8)
  out text := '';
  i int;
begin
  for i in 1..16 loop
    out := out || substr(alphabet, (get_byte(b, idx[i]) % 32) + 1, 1);
    if i % 4 = 0 and i < 16 then out := out || '-'; end if;
  end loop;
  return out;
end $$;
create or replace function private.create_invitations(how_many int default 1, valid_days int default 14, uses_each int default 1, note text default '')
returns table (code text, expires_at timestamptz, hint text)
language plpgsql volatile security definer set search_path = '' as $$
declare c text; n int;
begin
  if how_many not between 1 and 100 then raise exception 'how_many must be 1–100'; end if;
  if valid_days not between 1 and 365 then raise exception 'valid_days must be 1–365'; end if;
  for n in 1..how_many loop
    c := private.new_code();
    insert into private.invitations (code_hash, hint, note, expires_at, max_uses)
      values (private.code_hash(c), right(private.normalise_code(c), 4), coalesce(note, ''), now() + make_interval(days => valid_days), uses_each);
    code := c; expires_at := now() + make_interval(days => valid_days); hint := right(private.normalise_code(c), 4);
    return next;
  end loop;
end $$;
create or replace function private.revoke_invitation(code_or_id text) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  update private.invitations set revoked_at = coalesce(revoked_at, now())
    where code_hash = private.code_hash(code_or_id) or id::text = code_or_id;
  get diagnostics n = row_count;
  return n;
end $$;
create or replace function private.list_invitations()
returns table (id uuid, hint text, note text, created_at timestamptz, expires_at timestamptz, uses int, max_uses int, status text)
language sql stable security definer set search_path = '' as $$
  select i.id, i.hint, i.note, i.created_at, i.expires_at, i.uses, i.max_uses,
    case when i.revoked_at is not null then 'revoked' when i.expires_at <= now() then 'expired'
         when i.uses >= i.max_uses then 'used' else 'active' end
  from private.invitations i order by i.created_at desc;
$$;
create or replace function private.set_invitations_required(required boolean) returns void
language sql volatile security definer set search_path = '' as $$
  update private.registration_settings set invitations_required = required where id;
$$;
revoke all on function private.new_code(), private.create_invitations(int, int, int, text), private.revoke_invitation(text),
  private.list_invitations(), private.set_invitations_required(boolean), private.normalise_code(text), private.code_hash(text) from public;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function private.create_invitations(int, int, int, text), private.revoke_invitation(text), private.list_invitations(), private.set_invitations_required(boolean), private.require_invitation() from %I', r);
      execute format('revoke all on private.invitations, private.invitation_redemptions, private.registration_settings from %I', r);
    end if;
  end loop;
end $$;

-- =============================================================================== 4. rate limits
create table if not exists private.rate_limits (
  user_id uuid not null,
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (user_id, bucket)
);
revoke all on private.rate_limits from public;
-- Fixed one-minute windows per account and action. Raises RATE_LIMITED (the app retries later; nothing is lost).
create or replace function private.rate_hit(p_bucket text, p_max int) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid(); w timestamptz := date_trunc('minute', now()); h int;
begin
  if uid is null then return; end if;
  insert into private.rate_limits as r (user_id, bucket, window_start, hits) values (uid, p_bucket, w, 1)
    on conflict (user_id, bucket) do update set hits = case when r.window_start = w then r.hits + 1 else 1 end, window_start = w
    returning hits into h;
  if h > p_max then
    raise exception 'RATE_LIMITED: too many requests; try again in a minute' using errcode = 'P0001', hint = 'rate_limited';
  end if;
end $$;
revoke all on function private.rate_hit(text, int) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on function private.rate_hit(text, int) from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant execute on function private.rate_hit(text, int) to authenticated'; end if;
end $$;

-- =============================================================================== 5. sync hardening
-- 5a. Same-schema version guard: rows remember the app BUILD that last wrote them (2.2.2 = 20202). An older build can
--     no longer overwrite a row written by a newer one, even when both use the same database schema (e.g. 2.2.1 vs 2.2.2).
--     The build comes from sync_push (transaction setting myp.client_build); direct table writes count as build 0.
alter table public.sync_records add column if not exists client_build int not null default 0;
insert into public.app_config (key, value) values ('min_client_build', '0'::jsonb) on conflict (key) do nothing;

create or replace function public.min_client_schema() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::int from public.app_config where key = 'min_client_schema'), 3);
$$;
create or replace function public.min_client_build() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::int from public.app_config where key = 'min_client_build'), 0);
$$;
revoke all on function public.min_client_schema(), public.min_client_build() from public, anon, authenticated;

create or replace function public.sync_records_version_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  minv int := public.min_client_schema();
  minb int := public.min_client_build();
  b int := coalesce(nullif(current_setting('myp.client_build', true), '')::int, 0);
begin
  new.client_build := b;
  if new.schema_version < minv or b < minb then
    raise exception 'UPDATE_REQUIRED: this version of Student Hub is too old to sync (record format %, minimum %). Update the app; nothing on this device was changed.', new.schema_version, minv
      using errcode = 'P0001', hint = 'update_required';
  end if;
  if tg_op = 'UPDATE' and (new.schema_version < old.schema_version or b < old.client_build) then
    raise exception 'UPDATE_REQUIRED: % was last saved by a newer version of Student Hub. Update the app; nothing was overwritten.', old.tbl
      using errcode = 'P0001', hint = 'update_required';
  end if;
  return new;
end $$;
revoke all on function public.sync_records_version_guard() from public, anon, authenticated;

create or replace function public.sync_requirements() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('min_client_schema', public.min_client_schema(), 'min_client_build', public.min_client_build(), 'protocol', 1);
$$;
revoke all on function public.sync_requirements() from public, anon;
grant execute on function public.sync_requirements() to authenticated;

-- 5b. Students never hard-delete synced records (the app marks them deleted, which the version guard checks). Removing
--     the right closes a path around the guard. Account deletion still removes everything (delete_my_account).
revoke delete on public.sync_records from authenticated;
drop policy if exists "own records: delete" on public.sync_records;

-- 5c. sync_push: unchanged protocol; now passes the app build to the guard, is rate limited, and has a fixed search path.
create or replace function public.sync_push(changes jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  c jsonb;
  cur public.sync_records;
  results jsonb := '[]'::jsonb;
  uid uuid := auth.uid();
  new_rev bigint;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) > 500 then raise exception 'changes must be an array of at most 500 items'; end if;
  perform private.rate_hit('sync_push', 240);
  for c in select * from jsonb_array_elements(changes) loop
    perform set_config('myp.client_build', coalesce(nullif(c->>'client_build', ''), '0'), true);
    select * into cur from public.sync_records where user_id = uid and tbl = c->>'tbl' and id = c->>'id' for update;
    if found then
      if cur.device_id = c->>'device_id' and cur.data is not distinct from (c->'data') and cur.deleted = coalesce((c->>'deleted')::boolean, false) then
        results := results || jsonb_build_object('tbl', cur.tbl, 'id', cur.id, 'status', 'unchanged', 'rev', cur.rev);
        continue;
      end if;
      if cur.rev > coalesce((c->>'base_rev')::bigint, 0) and not coalesce((c->>'force')::boolean, false) then
        results := results || jsonb_build_object('tbl', cur.tbl, 'id', cur.id, 'status', 'conflict', 'rev', cur.rev, 'data', cur.data, 'deleted', cur.deleted, 'client_updated_at', cur.client_updated_at, 'device_id', cur.device_id);
        continue;
      end if;
      update public.sync_records set data = c->'data', deleted = coalesce((c->>'deleted')::boolean, false), client_updated_at = (c->>'client_updated_at')::timestamptz, device_id = c->>'device_id', schema_version = coalesce((c->>'schema_version')::int, 3)
        where user_id = uid and tbl = c->>'tbl' and id = c->>'id' returning rev into new_rev;
    else
      insert into public.sync_records (user_id, tbl, id, data, deleted, client_updated_at, device_id, schema_version)
        values (uid, c->>'tbl', c->>'id', c->'data', coalesce((c->>'deleted')::boolean, false), (c->>'client_updated_at')::timestamptz, c->>'device_id', coalesce((c->>'schema_version')::int, 3))
        returning rev into new_rev;
    end if;
    results := results || jsonb_build_object('tbl', c->>'tbl', 'id', c->>'id', 'status', 'ok', 'rev', new_rev);
  end loop;
  perform set_config('myp.client_build', '', true);
  return results;
end $$;
create or replace function public.sync_counts() returns jsonb language sql security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(tbl, n), '{}'::jsonb) from (select tbl, count(*) n from public.sync_records where user_id = auth.uid() and not deleted group by tbl) t;
$$;
revoke all on function public.sync_push(jsonb), public.sync_counts() from public, anon;
grant execute on function public.sync_push(jsonb), public.sync_counts() to authenticated;

-- 5d. Fixed search paths on the remaining privileged functions (same behaviour, fully qualified names).
create or replace function public.account_quota(uid uuid) returns table (max_records int, max_bytes bigint, max_file_bytes bigint)
language sql stable security definer set search_path = '' as $$
  select coalesce(l.max_records, 30000), coalesce(l.max_bytes, 12582912::bigint), coalesce(l.max_file_bytes, 31457280::bigint)
  from (select 1) d left join public.account_limits l on l.user_id = uid;
$$;
revoke all on function public.account_quota(uuid) from public, anon, authenticated;

create or replace function public.sync_records_quota() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  d_rec int := 0;
  d_bytes bigint := 0;
  t public.account_usage_totals;
  q record;
begin
  if tg_op = 'DELETE' then
    d_rec := case when old.deleted then 0 else -1 end;
    d_bytes := -coalesce(pg_column_size(old.data), 0);
    update public.account_usage_totals set records = greatest(records + d_rec, 0), bytes = greatest(bytes + d_bytes, 0) where user_id = old.user_id;
    return old;
  end if;
  if tg_op = 'INSERT' then
    d_rec := case when new.deleted then 0 else 1 end;
    d_bytes := coalesce(pg_column_size(new.data), 0);
  else
    d_rec := (case when new.deleted then 0 else 1 end) - (case when old.deleted then 0 else 1 end);
    d_bytes := coalesce(pg_column_size(new.data), 0) - coalesce(pg_column_size(old.data), 0);
  end if;
  insert into public.account_usage_totals (user_id) values (new.user_id) on conflict (user_id) do nothing;
  select * into t from public.account_usage_totals where user_id = new.user_id for update;
  select * into q from public.account_quota(new.user_id);
  if (d_rec > 0 and t.records + d_rec > q.max_records) or (d_bytes > 0 and t.bytes + d_bytes > q.max_bytes) then
    raise exception 'QUOTA_EXCEEDED: this account reached its cloud limit (% records, % MB). Nothing was deleted.', q.max_records, q.max_bytes / 1048576
      using errcode = 'P0001', hint = 'quota';
  end if;
  update public.account_usage_totals set records = greatest(records + d_rec, 0), bytes = greatest(bytes + d_bytes, 0) where user_id = new.user_id;
  return new;
end $$;
revoke all on function public.sync_records_quota() from public, anon, authenticated;

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if exists (
    select 1 from storage.objects
    where bucket_id = 'attachments'
    and (storage.foldername(name))[1] = uid::text
  ) then
    raise exception 'ATTACHMENTS_REMAIN: Remove your cloud files before deleting your account.'
      using errcode = 'P0001';
  end if;
  delete from private.rate_limits where user_id = uid;
  delete from auth.users where id = uid; -- cascades to every public table, the community profile included
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- =============================================================================== 6. attachments
-- Bytes the account stores in attachments, excluding one object name (the file being replaced).
create or replace function private.file_bytes(uid uuid, except_name text) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0) from storage.objects o
  where o.bucket_id = 'attachments' and (storage.foldername(o.name))[1] = uid::text and o.name is distinct from except_name;
$$;
-- Upload / replacement check used by the storage policies. VOLATILE + a per-account transaction lock: concurrent uploads
-- of one account are checked one after another, each seeing the files the previous one committed.
create or replace function public.storage_allows_object(obj_name text, obj_size bigint) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or obj_name is null or (storage.foldername(obj_name))[1] is distinct from uid::text then return false; end if;
  perform pg_advisory_xact_lock(hashtext('myp-files:' || uid::text));
  return private.file_bytes(uid, obj_name) + greatest(coalesce(obj_size, 0), 0) <= (select max_file_bytes from public.account_quota(uid));
end $$;
revoke all on function public.storage_allows_object(text, bigint), private.file_bytes(uuid, text) from public, anon;
grant execute on function public.storage_allows_object(text, bigint) to authenticated;

-- Kept for older apps that call it: own account only, and full when the allowance is used up.
create or replace function public.storage_allows_upload(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select uid is not null and uid = auth.uid() and private.file_bytes(uid, null) < (select max_file_bytes from public.account_quota(uid));
$$;
revoke all on function public.storage_allows_upload(uuid) from public, anon;
grant execute on function public.storage_allows_upload(uuid) to authenticated;

create or replace function public.account_usage() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); t public.account_usage_totals; q record; fb bigint; fc int;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into t from public.account_usage_totals where user_id = uid;
  select * into q from public.account_quota(uid);
  select coalesce(sum(coalesce((metadata->>'size')::bigint, 0)), 0), count(*) into fb, fc from storage.objects
    where bucket_id = 'attachments' and (storage.foldername(name))[1] = uid::text;
  return jsonb_build_object('records', coalesce(t.records, 0), 'bytes', coalesce(t.bytes, 0), 'files', fc, 'file_bytes', fb,
    'max_records', q.max_records, 'max_bytes', q.max_bytes, 'max_file_bytes', q.max_file_bytes, 'max_single_file', 20971520);
end $$;
revoke all on function public.account_usage() from public, anon;
grant execute on function public.account_usage() to authenticated;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    -- One file may be at most 20 MB (it was 50 MB, larger than the whole 30 MB allowance).
    update storage.buckets set file_size_limit = 20971520, public = false where id = 'attachments';
    drop policy if exists "own attachments: write" on storage.objects;
    create policy "own attachments: write" on storage.objects for insert to authenticated with check (
      bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text
      and public.storage_allows_object(name, (metadata ->> 'size')::bigint)
    );
    -- Replacing a file (upsert) is checked too: the account total minus the old file plus the new one.
    drop policy if exists "own attachments: update" on storage.objects;
    create policy "own attachments: update" on storage.objects for update to authenticated
      using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text)
      with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text
        and public.storage_allows_object(name, (metadata ->> 'size')::bigint));
  end if;
end $$;

-- =============================================================================== 7. per-account caps
create or replace function private.cap_rows() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int; cap int := tg_argv[0]::int;
begin
  execute format('select count(*) from %I.%I where user_id = $1', tg_table_schema, tg_table_name) into n using new.user_id;
  if n >= cap then
    raise exception 'QUOTA_EXCEEDED: at most % rows in %', cap, tg_table_name using errcode = 'P0001', hint = 'quota';
  end if;
  return new;
end $$;
revoke all on function private.cap_rows() from public;
drop trigger if exists cap_devices on public.devices;
create trigger cap_devices before insert on public.devices for each row execute function private.cap_rows('20');
drop trigger if exists cap_push_reminders on public.push_reminders;
create trigger cap_push_reminders before insert on public.push_reminders for each row execute function private.cap_rows('1000');

-- =============================================================================== 8. community & leaderboards
-- A separate, minimal profile. Students never read or write this table directly: only through the functions below,
-- which return usernames, companion looks and ranks — never e-mail addresses, grades, records or user ids.
create table if not exists public.community_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{2,19}$'),
  username_chosen boolean not null default false,
  share_study boolean not null default false,      -- hours, Atlas and achievement ranks (off: still listed, stats hidden)
  share_nova boolean not null default false,      -- Nova reflects grades: separate, explicit opt-in
  atlas_form int check (atlas_form between 1 and 26),
  atlas_aura text check (atlas_aura is null or atlas_aura ~ '^[a-z]{1,24}$'),
  nova_best int check (nova_best between 1 and 11),
  nova_form int check (nova_form between 1 and 11),
  nova_aura text check (nova_aura is null or nova_aura ~ '^[a-z]{1,24}$'),
  timezone text not null default 'UTC' check (char_length(timezone) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists community_profiles_username on public.community_profiles (lower(username));
alter table public.community_profiles enable row level security;
alter table public.community_profiles force row level security;
revoke all on public.community_profiles from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.community_profiles from anon, authenticated'; end if;
end $$;
-- No policies on purpose: with RLS forced and no grants, the table is unreachable through the API.

-- Every confirmed account gets a profile automatically (existing accounts by the backfill below).
create or replace function private.ensure_profile(uid uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare base text := 'scholar-' || substr(md5(uid::text), 1, 6); n int := 0;
begin
  if exists (select 1 from public.community_profiles where user_id = uid) then return; end if;
  loop
    begin
      insert into public.community_profiles (user_id, username) values (uid, case when n = 0 then base else base || n end);
      return;
    exception when unique_violation then
      if exists (select 1 from public.community_profiles where user_id = uid) then return; end if;
      n := n + 1;
      if n > 50 then raise; end if;
    end;
  end loop;
end $$;
create or replace function private.profile_on_confirm() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null then perform private.ensure_profile(new.id); end if;
  return new;
end $$;
revoke all on function private.ensure_profile(uuid), private.profile_on_confirm() from public;
drop trigger if exists myp_community_profile on auth.users;
create trigger myp_community_profile after insert or update of email_confirmed_at on auth.users for each row execute function private.profile_on_confirm();
do $$ declare u record; begin
  for u in select id from auth.users where email_confirmed_at is not null loop perform private.ensure_profile(u.id); end loop;
end $$;

-- Atlas thresholds (hours) — identical to shared/companions.ts ATLAS_STAGES.
create or replace function private.atlas_stage(minutes numeric) returns int
language sql immutable set search_path = '' as $$
  select count(*)::int from unnest(array[0,10,20,30,40,50,60,75,90,100,125,150,175,200,225,250,300,350,400,450,500,600,700,800,900,1000]) h
  where coalesce(minutes, 0) >= h * 60;
$$;
-- Rarity tier of a form (1 Common … 8 Absolute) — identical to the rarity columns in shared/companions.ts.
create or replace function private.atlas_tier(form int) returns int language sql immutable set search_path = '' as $$
  select case when form >= 26 then 8 when form >= 21 then 7 when form >= 17 then 6 when form >= 13 then 5 when form >= 10 then 4 when form >= 7 then 3 when form >= 4 then 2 else 1 end;
$$;
create or replace function private.nova_tier(form int) returns int language sql immutable set search_path = '' as $$
  select case when form >= 11 then 7 when form >= 10 then 6 when form >= 8 then 5 when form >= 6 then 4 when form >= 5 then 3 when form >= 3 then 2 else 1 end;
$$;
-- Aura id → Atlas form that unlocks it (shared/cosmetics.ts AURAS). Unknown or locked auras are not shown.
create or replace function private.atlas_aura_ok(aura text, form int) returns boolean language sql immutable set search_path = '' as $$
  select coalesce((select form >= s from (values ('sparks',4),('wisps',6),('shards',10),('runes',12),('constellation',13),('nebula',16),('ring',17),('planets',18),('lightning',19),('blackhole',20),('prismatic',21),('divine',22),('flames',23),('infinity',25),('absolute',26)) v(a, s) where a = aura), false);
$$;
create or replace function private.nova_aura_ok(aura text, form int) returns boolean language sql immutable set search_path = '' as $$
  select coalesce((select form >= s from (values ('dawn',2),('feathers',5),('crystals',6),('honor',8),('galaxy',10),('ascendant',11)) v(a, s) where a = aura), false);
$$;

-- Study statistics computed by the SERVER from each student's own synced focus logs and completed study sessions,
-- with the same rules as the app: breaks, cancelled and unfinished sessions never count, one interval ≤ 16 h, and
-- overlapping time (the same session saved twice, a timer plus a planned session) is merged so it counts once.
-- Leaderboards count at most 10 h per local day (Atlas itself still uses the full time, as in the app).
drop function if exists private.study_stats();
create or replace function private.study_stats(ids uuid[])
returns table (user_id uuid, total_minutes numeric, board_all numeric, board_week numeric, board_month numeric)
language sql stable security definer set search_path = '' as $$
  with prof as (
    select p.user_id, p.timezone tz from public.community_profiles p -- validated when written (community_update_profile)
    where p.user_id = any (ids)
  ), iv as (
    select r.user_id,
      private.try_ts(r.data ->> 'ended_at') - make_interval(secs => least(private.try_num(r.data ->> 'focus_minutes'), 960) * 60) s,
      private.try_ts(r.data ->> 'ended_at') e
    from public.sync_records r join prof on prof.user_id = r.user_id
    where r.tbl = 'focus_logs' and not r.deleted and r.data ->> 'deleted_at' is null and r.data ->> 'kind' = 'focus'
      and r.data ->> 'completed' in ('true', '1') and private.try_num(r.data ->> 'focus_minutes') > 0
    union all
    select r.user_id,
      private.try_local_ts(r.data ->> 'start') at time zone prof.tz,
      (private.try_local_ts(r.data ->> 'start') at time zone prof.tz) + make_interval(secs => least(private.try_num(r.data ->> 'actual_minutes'), 960) * 60)
    from public.sync_records r join prof on prof.user_id = r.user_id
    where r.tbl = 'study_sessions' and not r.deleted and r.data ->> 'deleted_at' is null and r.data ->> 'status' = 'completed'
      and private.try_num(r.data ->> 'actual_minutes') > 0
  ), valid as (
    select user_id, s, least(e, now()) e from iv where s is not null and e is not null and least(e, now()) > s
  ), ordered as (
    select user_id, s, e, max(e) over (partition by user_id order by s, e rows between unbounded preceding and 1 preceding) prev_end from valid
  ), grouped as (
    select user_id, s, e, sum(case when prev_end is null or s > prev_end then 1 else 0 end) over (partition by user_id order by s, e) g from ordered
  ), merged as (
    select user_id, min(s) s, max(e) e from grouped group by user_id, g
  ), days as (
    select m.user_id, d::date as sday,
      extract(epoch from least(m.e, (d + interval '1 day') at time zone prof.tz) - greatest(m.s, d at time zone prof.tz)) / 60 mins
    from merged m join prof on prof.user_id = m.user_id
    cross join lateral generate_series(date_trunc('day', m.s at time zone prof.tz), date_trunc('day', m.e at time zone prof.tz), interval '1 day') d
  ), daily as (
    select user_id, sday, sum(greatest(mins, 0)) mins from days group by user_id, sday
  ), local_now as (
    select prof.user_id, (now() at time zone prof.tz)::date today from prof
  )
  select prof.user_id,
    coalesce(sum(d.mins), 0),
    coalesce(sum(least(coalesce(d.mins, 0), 600)), 0),
    coalesce(sum(least(coalesce(d.mins, 0), 600)) filter (where d.sday >= date_trunc('week', ln.today)::date), 0),
    coalesce(sum(least(coalesce(d.mins, 0), 600)) filter (where d.sday >= date_trunc('month', ln.today)::date), 0)
  from prof join local_now ln on ln.user_id = prof.user_id
  left join daily d on d.user_id = prof.user_id
  group by prof.user_id;
$$;
-- Achievements: distinct, not withdrawn. Academic and effort awards reveal grades, so they are counted only for
-- students who share Nova (the same consent); the key list equals the 'academic' and 'effort' categories in
-- shared/achievements.ts (a unit test keeps them identical).
create or replace function private.grade_achievement(k text) returns boolean language sql immutable set search_path = '' as $$
  select k = any (array['academic_excellence','academic_transformation','comeback_student','consistent_excellence','high_honors',
    'honor_roll','perfect_report','effort_bronze','effort_silver','effort_gold']);
$$;
drop function if exists private.achievement_counts();
drop function if exists private.achievement_counts(uuid[]);
create or replace function private.achievement_counts(ids uuid[]) returns table (user_id uuid, general int, academic int)
language sql stable security definer set search_path = '' as $$
  select r.user_id,
    count(distinct r.data ->> 'key') filter (where not private.grade_achievement(r.data ->> 'key'))::int,
    count(distinct r.data ->> 'key') filter (where private.grade_achievement(r.data ->> 'key'))::int
  from public.sync_records r
  where r.user_id = any (ids) and r.tbl = 'achievements' and not r.deleted and coalesce(r.data ->> 'revoked_at', '') = '' and r.data ->> 'deleted_at' is null
    and r.data ->> 'key' ~ '^[a-z0-9_]{1,40}$'
  group by r.user_id;
$$;
revoke all on function private.atlas_stage(numeric), private.atlas_tier(int), private.nova_tier(int), private.atlas_aura_ok(text, int),
  private.nova_aura_ok(text, int), private.study_stats(uuid[]), private.achievement_counts(uuid[]), private.grade_achievement(text) from public;

-- Cache of the computed statistics, so a leaderboard does not re-read everyone's records. A student's row is marked
-- stale when their focus logs, study sessions or achievements change (trigger below), when their local week or month
-- rolls over, or after an hour; stale rows are recomputed on the next community request.
create table if not exists private.community_stats (
  user_id uuid primary key references auth.users(id) on delete cascade,
  total_minutes numeric not null default 0,
  board_all numeric not null default 0,
  board_week numeric not null default 0,
  board_month numeric not null default 0,
  ach_general int not null default 0,
  ach_academic int not null default 0,
  week_of date,
  month_of date,
  computed_at timestamptz not null default now(),
  stale boolean not null default true
);
revoke all on private.community_stats from public;

create or replace function private.mark_stats_stale() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
begin
  update private.community_stats set stale = true where user_id = uid and not stale;
  return null;
end $$;
revoke all on function private.mark_stats_stale() from public;
drop trigger if exists myp_community_stale on public.sync_records;
create trigger myp_community_stale after insert or update on public.sync_records for each row
  when (new.tbl in ('focus_logs', 'study_sessions', 'achievements')) execute function private.mark_stats_stale();
drop trigger if exists myp_community_stale_del on public.sync_records;
create trigger myp_community_stale_del after delete on public.sync_records for each row
  when (old.tbl in ('focus_logs', 'study_sessions', 'achievements')) execute function private.mark_stats_stale();

-- Recompute stale rows (at most `batch` per call, so one request never does unbounded work).
create or replace function private.refresh_stats(batch int default 400) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare ids uuid[];
begin
  select array_agg(p.user_id) into ids from (
    select p.user_id from public.community_profiles p left join private.community_stats c on c.user_id = p.user_id
    where c.user_id is null or c.stale or c.computed_at < now() - interval '1 hour'
       or c.week_of is distinct from date_trunc('week', now() at time zone p.timezone)::date
       or c.month_of is distinct from date_trunc('month', now() at time zone p.timezone)::date
    order by c.computed_at nulls first limit batch) p;
  if ids is null then return; end if;
  insert into private.community_stats as c (user_id, total_minutes, board_all, board_week, board_month, ach_general, ach_academic, week_of, month_of, computed_at, stale)
    select s.user_id, s.total_minutes, s.board_all, s.board_week, s.board_month, coalesce(a.general, 0), coalesce(a.academic, 0),
      date_trunc('week', now() at time zone p.timezone)::date, date_trunc('month', now() at time zone p.timezone)::date, now(), false
    from private.study_stats(ids) s
    join public.community_profiles p on p.user_id = s.user_id
    left join private.achievement_counts(ids) a on a.user_id = s.user_id
  on conflict (user_id) do update set total_minutes = excluded.total_minutes, board_all = excluded.board_all, board_week = excluded.board_week,
    board_month = excluded.board_month, ach_general = excluded.ach_general, ach_academic = excluded.ach_academic, week_of = excluded.week_of,
    month_of = excluded.month_of, computed_at = excluded.computed_at, stale = false;
end $$;
revoke all on function private.refresh_stats(int) from public;

-- Only confirmed members with a community profile may use the community.
create or replace function private.member() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from public.community_profiles p join auth.users u on u.id = p.user_id where p.user_id = uid and u.email_confirmed_at is not null) then
    raise exception 'NOT_A_MEMBER: sign in with a confirmed Student Hub account to see the community' using errcode = '42501';
  end if;
  return uid;
end $$;
revoke all on function private.member() from public;

-- Everything the app shows for one student (the community view of the profile; never e-mail, grades or records).
create or replace function private.community_rows()
returns table (user_id uuid, username text, username_chosen boolean, share_study boolean, share_nova boolean,
  atlas_stage int, atlas_form int, atlas_aura text, atlas_tier int, nova_best int, nova_form int, nova_aura text, nova_tier int,
  total_minutes numeric, board_all numeric, board_week numeric, board_month numeric, achievements int, ascension int)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.username, p.username_chosen, p.share_study, p.share_nova,
    st.stage,
    least(coalesce(p.atlas_form, st.stage), st.stage),
    case when private.atlas_aura_ok(p.atlas_aura, st.stage) then p.atlas_aura end,
    private.atlas_tier(st.stage),
    case when p.share_nova then p.nova_best end,
    case when p.share_nova then least(coalesce(p.nova_form, p.nova_best), p.nova_best) end,
    case when p.share_nova and private.nova_aura_ok(p.nova_aura, p.nova_best) then p.nova_aura end,
    case when p.share_nova and p.nova_best is not null then private.nova_tier(p.nova_best) end,
    s.total_minutes, s.board_all, s.board_week, s.board_month,
    s.ach_general + case when p.share_nova then s.ach_academic else 0 end,
    -- Galactic Ascension: the highest rarity tier reached (Atlas; Nova only when shared), then forms unlocked.
    greatest(private.atlas_tier(st.stage), case when p.share_nova and p.nova_best is not null then private.nova_tier(p.nova_best) else 0 end) * 100
      + st.stage + case when p.share_nova then coalesce(p.nova_best, 0) else 0 end
  from public.community_profiles p
  join private.community_stats s on s.user_id = p.user_id
  cross join lateral (select private.atlas_stage(s.total_minutes) stage) st;
$$;
revoke all on function private.community_rows() from public;

-- Directory: every member, searchable by username. Study-based companion forms are hidden for students who hide
-- their statistics (they stay listed).
create or replace function public.community_directory(search text default '', max_rows int default 100)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := private.member(); q text := coalesce(nullif(trim(search), ''), '');
begin
  perform private.rate_hit('community', 60);
  perform private.refresh_stats();
  return jsonb_build_object(
    'total', (select count(*) from public.community_profiles),
    'members', coalesce((select jsonb_agg(m order by m->>'username') from (
      select jsonb_build_object(
        'username', r.username, 'me', r.user_id = uid,
        'atlas_form', case when r.share_study or r.user_id = uid then r.atlas_form end,
        'atlas_aura', case when r.share_study or r.user_id = uid then r.atlas_aura end,
        'nova_form', r.nova_form, 'nova_aura', r.nova_aura, 'stats_hidden', not r.share_study) m
      from private.community_rows() r
      where q = '' or lower(r.username) like '%' || replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      order by r.username limit greatest(1, least(coalesce(max_rows, 100), 200))
    ) x), '[]'::jsonb));
end $$;

-- Leaderboards. board: week | month | all | atlas | nova | ascension | achievements. Returns the top rows plus the
-- signed-in student's own row (even if outside the top, or hidden from others).
create or replace function public.community_leaderboard(board text, max_rows int default 50)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := private.member(); lim int := greatest(1, least(coalesce(max_rows, 50), 100));
begin
  if board not in ('week', 'month', 'all', 'atlas', 'nova', 'ascension', 'achievements') then raise exception 'unknown board' using errcode = '22023'; end if;
  perform private.rate_hit('community', 60);
  perform private.refresh_stats();
  return (
    with allrows as materialized (select * from private.community_rows()),
    eligible as (
      select r.*, case board
        when 'week' then round(r.board_week / 60, 1) when 'month' then round(r.board_month / 60, 1) when 'all' then round(r.board_all / 60, 1)
        when 'atlas' then r.atlas_stage when 'nova' then r.nova_best when 'ascension' then r.ascension when 'achievements' then r.achievements end::numeric v,
        case board when 'atlas' then round(r.total_minutes / 60, 1) else 0 end::numeric tie
      from allrows r
      where (board = 'nova' and r.share_nova and r.nova_best is not null)
         or (board <> 'nova' and r.share_study)
    ), ranked as (
      select e.*, rank() over (order by e.v desc, e.tie desc) pos from eligible e where e.v > 0 or board in ('atlas')
    )
    select jsonb_build_object(
      'board', board,
      'eligible', (select count(*) from eligible),
      'ranked', (select count(*) from ranked),
      'rows', coalesce((select jsonb_agg(x order by (x->>'rank')::int, x->>'username') from (
          select jsonb_build_object('rank', pos, 'username', username, 'me', user_id = uid, 'value', v,
            'atlas_form', case when share_study or user_id = uid then atlas_form end,
            'atlas_aura', case when share_study or user_id = uid then atlas_aura end,
            'nova_form', nova_form, 'nova_aura', nova_aura) x
          from ranked order by pos, username limit lim) t), '[]'::jsonb),
      'me', (select jsonb_build_object('rank', pos, 'value', v, 'username', username) from ranked where user_id = uid),
      'mine', (select jsonb_build_object('share_study', p.share_study, 'share_nova', p.share_nova, 'username', p.username, 'username_chosen', p.username_chosen,
          'week_hours', round(r.board_week / 60, 1), 'month_hours', round(r.board_month / 60, 1), 'all_hours', round(r.board_all / 60, 1),
          'atlas_stage', r.atlas_stage, 'achievements', r.achievements)
        from public.community_profiles p join allrows r on r.user_id = p.user_id where p.user_id = uid)
    )
  );
end $$;

-- The student's own profile: username, privacy and the looks the app publishes. Each value is validated; the server
-- never accepts statistics from the app (hours, Atlas form limits and achievement counts are computed above).
create or replace function public.community_update_profile(patch jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := private.member(); p public.community_profiles; u text;
begin
  perform private.rate_hit('community_write', 20);
  if jsonb_typeof(patch) <> 'object' then raise exception 'patch must be an object' using errcode = '22023'; end if;
  select * into p from public.community_profiles where user_id = uid for update;
  if patch ? 'username' then
    u := trim(patch ->> 'username');
    if u !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{2,19}$' then raise exception 'USERNAME_INVALID: 3–20 letters, digits, dots, dashes or underscores' using errcode = '22023'; end if;
    if exists (select 1 from public.community_profiles where lower(username) = lower(u) and user_id <> uid) then raise exception 'USERNAME_TAKEN: that username is taken' using errcode = '23505'; end if;
    p.username := u; p.username_chosen := true;
  end if;
  if patch ? 'share_study' then p.share_study := coalesce((patch ->> 'share_study')::boolean, p.share_study); end if;
  if patch ? 'share_nova' then p.share_nova := coalesce((patch ->> 'share_nova')::boolean, false); end if;
  if patch ? 'timezone' then p.timezone := private.valid_tz(left(patch ->> 'timezone', 64)); end if;
  if patch ? 'atlas_form' then p.atlas_form := case when jsonb_typeof(patch -> 'atlas_form') = 'number' and (patch ->> 'atlas_form')::numeric between 1 and 26 then (patch ->> 'atlas_form')::int end; end if;
  if patch ? 'atlas_aura' then p.atlas_aura := case when (patch ->> 'atlas_aura') ~ '^[a-z]{1,24}$' then patch ->> 'atlas_aura' end; end if;
  if patch ? 'nova_aura' then p.nova_aura := case when (patch ->> 'nova_aura') ~ '^[a-z]{1,24}$' then patch ->> 'nova_aura' end; end if;
  if patch ? 'nova_best' then p.nova_best := case when jsonb_typeof(patch -> 'nova_best') = 'number' and (patch ->> 'nova_best')::numeric between 1 and 11 then (patch ->> 'nova_best')::int end; end if;
  if patch ? 'nova_form' then p.nova_form := case when jsonb_typeof(patch -> 'nova_form') = 'number' and (patch ->> 'nova_form')::numeric between 1 and 11 then (patch ->> 'nova_form')::int end; end if;
  -- Turning Nova sharing off removes the published Nova values from the server.
  if not p.share_nova then p.nova_best := null; p.nova_form := null; p.nova_aura := null; end if;
  update public.community_profiles set username = p.username, username_chosen = p.username_chosen, share_study = p.share_study,
    share_nova = p.share_nova, timezone = p.timezone, atlas_form = p.atlas_form, atlas_aura = p.atlas_aura,
    nova_best = p.nova_best, nova_form = p.nova_form, nova_aura = p.nova_aura, updated_at = now()
    where user_id = uid;
  if patch ? 'timezone' then update private.community_stats set stale = true where user_id = uid; end if;
  return jsonb_build_object('username', p.username, 'username_chosen', p.username_chosen, 'share_study', p.share_study, 'share_nova', p.share_nova);
end $$;

revoke all on function public.community_directory(text, int), public.community_leaderboard(text, int), public.community_update_profile(jsonb) from public, anon;
grant execute on function public.community_directory(text, int), public.community_leaderboard(text, int), public.community_update_profile(jsonb) to authenticated;

-- Explicitly prevent direct client access to internal tables.
revoke all on private.rate_limits, private.community_stats
from public, anon, authenticated;
