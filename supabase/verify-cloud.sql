-- MYP Student Hub — read-only check of the live cloud project. Paste into Supabase → SQL Editor → Run.
-- It changes nothing. Every row should say ok = true. Send the owner of the app the rows where ok = false.

with
tables as (select unnest(array['sync_records','devices','push_reminders','account_limits','account_usage_totals','app_config']) as t),
rls as (
  select 'RLS enabled and forced: ' || t.t as item, coalesce(c.relrowsecurity and c.relforcerowsecurity, false) as ok,
         case when c.oid is null then 'table missing' else '' end as detail
  from tables t left join pg_class c on c.relname = t.t and c.relnamespace = 'public'::regnamespace
),
anon_tables as (
  select 'anon cannot read or write ' || t.t as item,
         not (has_table_privilege('anon', 'public.' || t.t, 'INSERT') or has_table_privilege('anon', 'public.' || t.t, 'UPDATE')
              or has_table_privilege('anon', 'public.' || t.t, 'DELETE')
              or (t.t <> 'app_config' and has_table_privilege('anon', 'public.' || t.t, 'SELECT'))) as ok, '' as detail
  from tables t where to_regclass('public.' || t.t) is not null
),
auth_tables as (
  select 'signed-in students can use ' || t as item, has_table_privilege('authenticated', 'public.' || t, priv) as ok, priv as detail
  from (values ('sync_records','SELECT,INSERT,UPDATE'),('devices','SELECT,INSERT,UPDATE,DELETE'),('push_reminders','SELECT,INSERT,UPDATE,DELETE'),
               ('account_limits','SELECT'),('account_usage_totals','SELECT'),('app_config','SELECT')) v(t, priv)
  where to_regclass('public.' || t) is not null
),
students_cannot_raise_limits as (
  select 'students cannot change limits, usage or app config' as item,
         not (has_table_privilege('authenticated','public.account_limits','INSERT,UPDATE,DELETE')
              or has_table_privilege('authenticated','public.account_usage_totals','INSERT,UPDATE,DELETE')
              or case when to_regclass('public.app_config') is null then false else has_table_privilege('authenticated','public.app_config','INSERT,UPDATE,DELETE') end) as ok, '' as detail
),
fns as (
  select 'function ' || f || ' callable when signed in' as item,
         case when to_regprocedure(f) is null then false else has_function_privilege('authenticated', f, 'EXECUTE') end as ok,
         case when to_regprocedure(f) is null then 'missing — run the migrations' else '' end as detail
  from unnest(array['public.sync_push(jsonb)','public.sync_counts()','public.account_usage()','public.delete_my_account()','public.sync_requirements()']) f
),
anon_fns as (
  select 'function ' || f || ' NOT callable by anon' as item,
         case when to_regprocedure(f) is null then false else not has_function_privilege('anon', f, 'EXECUTE') end as ok,
         case when to_regprocedure(f) is null then 'missing — run the migrations' else '' end as detail
  from unnest(array['public.sync_push(jsonb)','public.sync_counts()','public.account_usage()','public.delete_my_account()','public.account_quota(uuid)','public.storage_allows_upload(uuid)']) f
),
seq as (select 'sequence usable by signed-in students' as item, has_sequence_privilege('authenticated','public.sync_rev_seq','USAGE') as ok, '' as detail),
triggers as (
  select 'trigger ' || n as item, exists (select 1 from pg_trigger where tgname = n and tgrelid = 'public.sync_records'::regclass) as ok, '' as detail
  from unnest(array['sync_records_bump','sync_records_quota','sync_records_version_guard']) n
),
bucket as (
  select 'attachments bucket exists and is private' as item, coalesce((select not public from storage.buckets where id = 'attachments'), false) as ok, '' as detail
),
storage_policies as (
  select 'storage policy ' || p as item, exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = p) as ok, '' as detail
  from unnest(array['own attachments: read','own attachments: write','own attachments: update','own attachments: delete']) p
),
quota as (
  select 'default quota (records, bytes, file bytes)' as item, (select row(q.max_records, q.max_bytes, q.max_file_bytes)::text from public.account_quota(null) q) = '(30000,12582912,31457280)' as ok,
         (select row(q.max_records, q.max_bytes, q.max_file_bytes)::text from public.account_quota(null) q) as detail
),
v222 as (
  select 'invitation-only sign-up trigger on auth.users' as item, exists (select 1 from pg_trigger where tgname = 'myp_require_invitation' and tgrelid = 'auth.users'::regclass and tgenabled <> 'D') as ok,
         case when to_regclass('private.invitations') is null then 'missing — run the 2.2.2 migration' else '' end as detail
  union all
  select 'invitations required (owner switch)',
         case when to_regclass('private.registration_settings') is null then false
              else coalesce((xpath('/row/v/text()', query_to_xml('select invitations_required::text as v from private.registration_settings', false, true, '')))[1]::text = 'true', false) end,
         case when to_regclass('private.registration_settings') is null then 'missing — run the 2.2.2 migration' else '' end
  union all
  select 'students cannot hard-delete synced records (the app marks them deleted)', not has_table_privilege('authenticated', 'public.sync_records', 'DELETE'), ''
  union all
  select 'private schema tables unreadable by students and anon: ' || t,
         not (has_table_privilege('authenticated', t, 'SELECT') or has_table_privilege('anon', t, 'SELECT')), ''
    from unnest(array['private.invitations','private.invitation_redemptions','private.registration_settings','private.rate_limits']) t where to_regclass(t) is not null
  union all
  select 'owner-only invitation functions NOT callable by students: ' || f,
         case when to_regprocedure(f) is null then false else not (has_function_privilege('authenticated', f, 'EXECUTE') or has_function_privilege('anon', f, 'EXECUTE')) end,
         case when to_regprocedure(f) is null then 'missing — run the 2.2.2 migration' else '' end
    from unnest(array['private.create_invitations(integer,integer,integer,text)','private.revoke_invitation(text)','private.list_invitations()','private.set_invitations_required(boolean)']) f
  union all
  select '2.2.2 function ' || f || ' callable when signed in, not by anon',
         case when to_regprocedure(f) is null then false else has_function_privilege('authenticated', f, 'EXECUTE') and not has_function_privilege('anon', f, 'EXECUTE') end,
         case when to_regprocedure(f) is null then 'missing — run the 2.2.2 migration' else '' end
    from unnest(array['public.community_directory(text,integer)','public.community_leaderboard(text,integer)','public.community_update_profile(jsonb)','public.storage_allows_object(text,bigint)']) f
  union all
  select 'community profiles: RLS forced, no direct access', coalesce((select relrowsecurity and relforcerowsecurity from pg_class where oid = to_regclass('public.community_profiles')), false)
    and not has_table_privilege('authenticated', 'public.community_profiles', 'SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege('anon', 'public.community_profiles', 'SELECT'),
    case when to_regclass('public.community_profiles') is null then 'missing — run the 2.2.2 migration' else '' end
  union all
  select 'privileged functions have a fixed search path: ' || p.oid::regprocedure::text, p.proconfig is not null and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'), ''
    from pg_proc p where p.prosecdef and p.pronamespace in ('public'::regnamespace, coalesce(to_regnamespace('private'), 'public'::regnamespace))
),
minv as (
  select 'minimum app record format (raise to 7 once every device runs 2.2.1)' as item, true as ok,
         case when to_regclass('public.app_config') is null then 'missing — run the 2.2.1 migration'
              else (xpath('/row/v/text()', query_to_xml('select value::text as v from public.app_config where key = ''min_client_schema''', false, true, '')))[1]::text end as detail
)
select * from rls union all select * from anon_tables union all select * from auth_tables union all select * from students_cannot_raise_limits
union all select * from fns union all select * from anon_fns union all select * from seq union all select * from triggers
union all select * from bucket union all select * from storage_policies union all select * from quota union all select * from v222 union all select * from minv
order by ok, item;
