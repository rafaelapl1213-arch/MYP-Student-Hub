-- MYP Student Hub 2.0.1 — per-account fair-use limits for a shared free Supabase project (~30 students).
-- Free plan (2026): 500 MB database, 1 GB file storage. Defaults leave headroom: 30 × 12 MB = 360 MB of records,
-- 30 × 30 MB = 900 MB of files. The owner can raise one account's limits by inserting into public.account_limits
-- from the SQL editor (students cannot write that table). Hitting a limit only blocks NEW data in the cloud:
-- nothing is deleted anywhere, edits/deletes still work, and everything stays on the student's devices.

create table if not exists public.account_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  max_records int not null,
  max_bytes bigint not null,
  max_file_bytes bigint not null
);
alter table public.account_limits enable row level security;
alter table public.account_limits force row level security;
drop policy if exists "own limits: read" on public.account_limits;
create policy "own limits: read" on public.account_limits for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.account_limits from anon, authenticated;
grant select on public.account_limits to authenticated;

-- Running totals so the check is O(1) per write. Maintained only by the triggers below (security definer).
create table if not exists public.account_usage_totals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  records int not null default 0,
  bytes bigint not null default 0
);
alter table public.account_usage_totals enable row level security;
alter table public.account_usage_totals force row level security;
drop policy if exists "own usage: read" on public.account_usage_totals;
create policy "own usage: read" on public.account_usage_totals for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.account_usage_totals from anon, authenticated;
grant select on public.account_usage_totals to authenticated;

create or replace function public.account_quota(uid uuid) returns table (max_records int, max_bytes bigint, max_file_bytes bigint)
language sql stable security definer set search_path = public as $$
  select coalesce(l.max_records, 30000), coalesce(l.max_bytes, 12582912::bigint), coalesce(l.max_file_bytes, 31457280::bigint)
  from (select 1) d left join public.account_limits l on l.user_id = uid;
$$;
revoke all on function public.account_quota(uuid) from public, anon, authenticated;

-- Backfill totals for existing accounts (idempotent).
insert into public.account_usage_totals (user_id, records, bytes)
  select user_id, count(*) filter (where not deleted), coalesce(sum(pg_column_size(data)), 0) from public.sync_records group by user_id
on conflict (user_id) do update set records = excluded.records, bytes = excluded.bytes;

create or replace function public.sync_records_quota() returns trigger language plpgsql security definer set search_path = public as $$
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
  -- Only growth is limited. Deleting, shrinking or editing in place is always allowed.
  if (d_rec > 0 and t.records + d_rec > q.max_records) or (d_bytes > 0 and t.bytes + d_bytes > q.max_bytes) then
    raise exception 'QUOTA_EXCEEDED: this account reached its cloud limit (% records, % MB). Nothing was deleted.', q.max_records, q.max_bytes / 1048576
      using errcode = 'P0001', hint = 'quota';
  end if;
  update public.account_usage_totals set records = greatest(records + d_rec, 0), bytes = greatest(bytes + d_bytes, 0) where user_id = new.user_id;
  return new;
end $$;
drop trigger if exists sync_records_quota on public.sync_records;
create trigger sync_records_quota before insert or update or delete on public.sync_records for each row execute function public.sync_records_quota();

-- Attachments: block uploads that would exceed the per-account file allowance.
create or replace function public.storage_allows_upload(uid uuid) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select coalesce((select sum(coalesce((o.metadata->>'size')::bigint, 0)) from storage.objects o
                   where o.bucket_id = 'attachments' and (storage.foldername(o.name))[1] = uid::text), 0)
         < (select max_file_bytes from public.account_quota(uid));
$$;
revoke all on function public.storage_allows_upload(uuid) from public, anon;
grant execute on function public.storage_allows_upload(uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    drop policy if exists "own attachments: write" on storage.objects;
    create policy "own attachments: write" on storage.objects for insert to authenticated with check (
      bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text and public.storage_allows_upload((select auth.uid()))
    );
  end if;
end $$;

-- What the app shows under Account → Usage.
create or replace function public.account_usage() returns jsonb language plpgsql stable security definer set search_path = public, storage as $$
declare uid uuid := auth.uid(); t public.account_usage_totals; q record; fb bigint; fc int;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into t from public.account_usage_totals where user_id = uid;
  select * into q from public.account_quota(uid);
  select coalesce(sum(coalesce((metadata->>'size')::bigint, 0)), 0), count(*) into fb, fc from storage.objects
    where bucket_id = 'attachments' and (storage.foldername(name))[1] = uid::text;
  return jsonb_build_object('records', coalesce(t.records, 0), 'bytes', coalesce(t.bytes, 0), 'files', fc, 'file_bytes', fb,
    'max_records', q.max_records, 'max_bytes', q.max_bytes, 'max_file_bytes', q.max_file_bytes);
end $$;
revoke all on function public.account_usage() from public, anon;
grant execute on function public.account_usage() to authenticated;
