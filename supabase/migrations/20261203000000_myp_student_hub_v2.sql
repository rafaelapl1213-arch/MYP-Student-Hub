-- MYP Student Hub 2.0.0 — cloud schema (Supabase / PostgreSQL)
-- Cloud schema version 1, sync protocol version 1.
-- Every table is private to its owner via Row Level Security (RLS). Clients only ever use the publishable
-- (anon) key + the signed-in user's session; the service-role key is used solely by the server-side edge function.

-- ---------------------------------------------------------------- sync records
create sequence if not exists public.sync_rev_seq;

create table if not exists public.sync_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tbl text not null check (tbl ~ '^[a-z_]{1,40}$'),
  id text not null check (char_length(id) between 1 and 120),
  data jsonb,
  deleted boolean not null default false,
  rev bigint not null default nextval('public.sync_rev_seq'),
  client_updated_at timestamptz,
  device_id text check (device_id is null or char_length(device_id) <= 80),
  schema_version int not null default 3,
  updated_at timestamptz not null default now(),
  primary key (user_id, tbl, id),
  constraint data_size check (data is null or pg_column_size(data) < 600000)
);
create index if not exists sync_records_user_rev on public.sync_records (user_id, rev);

-- The server, not the client, assigns revisions (monotonic, so "pull everything after rev N" never misses changes).
create or replace function public.sync_records_bump() returns trigger language plpgsql as $$
begin
  new.rev := nextval('public.sync_rev_seq');
  new.updated_at := now();
  if new.user_id is distinct from auth.uid() then
    raise exception 'user_id must be the signed-in user' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists sync_records_bump on public.sync_records;
create trigger sync_records_bump before insert or update on public.sync_records for each row execute function public.sync_records_bump();

alter table public.sync_records enable row level security;
alter table public.sync_records force row level security;
drop policy if exists "own records: select" on public.sync_records;
drop policy if exists "own records: insert" on public.sync_records;
drop policy if exists "own records: update" on public.sync_records;
drop policy if exists "own records: delete" on public.sync_records;
create policy "own records: select" on public.sync_records for select to authenticated using (user_id = (select auth.uid()));
create policy "own records: insert" on public.sync_records for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own records: update" on public.sync_records for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own records: delete" on public.sync_records for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- push (conflict-aware, idempotent)
-- changes: [{ tbl, id, data, deleted, base_rev, client_updated_at, device_id, force }]
-- Returns one result per change: ok | conflict (with the newer server copy) | unchanged.
create or replace function public.sync_push(changes jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  c jsonb;
  cur public.sync_records;
  results jsonb := '[]'::jsonb;
  uid uuid := auth.uid();
  new_rev bigint;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) > 500 then raise exception 'changes must be an array of at most 500 items'; end if;
  for c in select * from jsonb_array_elements(changes) loop
    select * into cur from public.sync_records where user_id = uid and tbl = c->>'tbl' and id = c->>'id' for update;
    if found then
      -- Idempotent retry: same device already wrote exactly this content.
      if cur.device_id = c->>'device_id' and cur.data is not distinct from (c->'data') and cur.deleted = coalesce((c->>'deleted')::boolean, false) then
        results := results || jsonb_build_object('tbl', cur.tbl, 'id', cur.id, 'status', 'unchanged', 'rev', cur.rev);
        continue;
      end if;
      -- Someone else changed it since this device last saw it: report a conflict instead of overwriting.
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
  return results;
end $$;

-- Per-table counts for verifying the first upload of local data.
create or replace function public.sync_counts() returns jsonb language sql security invoker set search_path = public as $$
  select coalesce(jsonb_object_agg(tbl, n), '{}'::jsonb) from (select tbl, count(*) n from public.sync_records where user_id = auth.uid() and not deleted group by tbl) t;
$$;

-- ---------------------------------------------------------------- devices, push subscriptions, server reminders
create table if not exists public.devices (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device_id text not null check (char_length(device_id) <= 80),
  name text not null default '' check (char_length(name) <= 120),
  platform text not null default '' check (char_length(platform) <= 40),
  last_seen timestamptz not null default now(),
  push_endpoint text check (push_endpoint is null or char_length(push_endpoint) <= 1000),
  push_p256dh text check (push_p256dh is null or char_length(push_p256dh) <= 200),
  push_auth text check (push_auth is null or char_length(push_auth) <= 100),
  receives_reminders boolean not null default true,
  primary key (user_id, device_id)
);
alter table public.devices enable row level security;
alter table public.devices force row level security;
drop policy if exists "own devices" on public.devices;
create policy "own devices" on public.devices for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create table if not exists public.push_reminders (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null check (char_length(key) <= 300),
  fire_at timestamptz not null,
  title text not null check (char_length(title) <= 300),
  body text not null default '' check (char_length(body) <= 1000),
  url text not null default '/' check (char_length(url) <= 300),
  sent_at timestamptz,
  primary key (user_id, key)
);
create index if not exists push_reminders_due on public.push_reminders (fire_at) where sent_at is null;
alter table public.push_reminders enable row level security;
alter table public.push_reminders force row level security;
drop policy if exists "own reminders" on public.push_reminders;
create policy "own reminders" on public.push_reminders for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- account deletion (self-service)
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  -- The app deletes the files through the Storage API first. This is a fallback for older projects; newer ones refuse
  -- direct deletes from storage tables, which must not block deleting the account.
  begin
    delete from storage.objects where bucket_id = 'attachments' and (storage.foldername(name))[1] = uid::text;
  exception when others then null;
  end;
  delete from auth.users where id = uid; -- cascades to all public tables above
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------- explicit grants (required for new Supabase projects)
revoke all on public.sync_records, public.devices, public.push_reminders from anon;
grant select, insert, update, delete on public.sync_records, public.devices, public.push_reminders to authenticated;
grant usage on sequence public.sync_rev_seq to authenticated;
revoke all on function public.sync_push(jsonb), public.sync_counts() from public, anon;
grant execute on function public.sync_push(jsonb), public.sync_counts() to authenticated;

-- ---------------------------------------------------------------- realtime (live updates)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.sync_records;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------- private attachment storage
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit) values ('attachments', 'attachments', false, 52428800)
      on conflict (id) do update set public = false;
    drop policy if exists "own attachments: read" on storage.objects;
    drop policy if exists "own attachments: write" on storage.objects;
    drop policy if exists "own attachments: update" on storage.objects;
    drop policy if exists "own attachments: delete" on storage.objects;
    create policy "own attachments: read" on storage.objects for select to authenticated using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
    create policy "own attachments: write" on storage.objects for insert to authenticated with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
    create policy "own attachments: update" on storage.objects for update to authenticated using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
    create policy "own attachments: delete" on storage.objects for delete to authenticated using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
  end if;
end $$;
