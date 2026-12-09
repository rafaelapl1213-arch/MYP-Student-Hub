-- Student Hub: additional database security hardening.

begin;

alter function public.sync_records_bump()
set search_path = '';

revoke execute on function public.rls_auto_enable()
from public, anon, authenticated;

commit;
