-- TEST ONLY: minimal stand-ins for Supabase's auth/storage schemas so the real migration can run on plain PostgreSQL.
-- auth.uid() is defined exactly like Supabase's (it reads the verified JWT claims PostgREST puts in the session).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true), (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, data bytea);
alter table storage.objects add column if not exists metadata jsonb;
create or replace function storage.foldername(name text) returns text[] language plpgsql as $$
declare _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts, 1) - 1];
end $$;
alter table storage.objects enable row level security;
alter table storage.objects force row level security;
grant usage on schema storage, public to anon, authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
grant select on storage.buckets to authenticated;
-- 2.2.2: the auth.users columns the invitation trigger reads (as in Supabase), and a stand-in for Supabase's
-- rls_auto_enable() event-trigger function that the owner's advisor hardening migration revokes.
alter table auth.users add column if not exists raw_user_meta_data jsonb;
alter table auth.users add column if not exists raw_app_meta_data jsonb;
alter table auth.users add column if not exists email_confirmed_at timestamptz;
alter table auth.users add column if not exists is_anonymous boolean not null default false;
alter table auth.users add column if not exists created_at timestamptz default now();
create or replace function public.rls_auto_enable() returns void language sql as $$ select $$;
