-- Apply after 001_schema.sql, before deploying the administrative Edge Functions.
begin;

create function public.revoke_employee_sessions(p_employee_id uuid)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  revoked integer;
begin
  if not exists (select 1 from public.profiles p where p.id = p_employee_id and p.role = 'employee') then
    raise exception 'An employee account is required.' using errcode = '22023';
  end if;
  -- Includes legacy refresh tokens without a session_id. Auth users/history stay.
  delete from auth.refresh_tokens r where r.user_id::text = p_employee_id::text;
  delete from auth.sessions s where s.user_id = p_employee_id;
  get diagnostics revoked = row_count;
  return revoked;
end;
$$;

revoke all on function public.revoke_employee_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_employee_sessions(uuid) to service_role;

commit;
