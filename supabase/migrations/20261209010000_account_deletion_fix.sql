create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not signed in'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from storage.objects
    where bucket_id = 'attachments'
    and (storage.foldername(name))[1] = uid::text
  ) then
    raise exception 'ATTACHMENTS_REMAIN: Remove your cloud files before deleting your account.'
      using errcode = 'P0001';
  end if;

  delete from public.sync_records
  where user_id = uid;

  delete from public.account_usage_totals
  where user_id = uid;

  delete from private.rate_limits
  where user_id = uid;

  delete from auth.users
  where id = uid;
end;
$function$;
