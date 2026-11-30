-- Service-only revocation: no account/history deletion and no other user's logout.
do $$
declare
  employee_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  session_one uuid := gen_random_uuid();
  session_two uuid := gen_random_uuid();
  other_session uuid := gen_random_uuid();
  denied boolean;
  revoked integer;
begin
  begin
    insert into auth.users (id) values (employee_id), (other_id);
    insert into public.profiles (id, role) values (employee_id, 'employee'), (other_id, 'employee');
    insert into auth.sessions (id, user_id) values
      (session_one, employee_id), (session_two, employee_id), (other_session, other_id);
    insert into auth.refresh_tokens (token, user_id, session_id) values
      (gen_random_uuid()::text, employee_id::text, session_one),
      (gen_random_uuid()::text, employee_id::text, session_two),
      (gen_random_uuid()::text, other_id::text, other_session);
    set local role authenticated;
    denied := false;
    begin
      perform public.revoke_employee_sessions(employee_id);
    exception when insufficient_privilege then
      denied := true;
    end;
    if not denied then raise exception 'Authenticated clients must not execute session revocation'; end if;
    set local role anon;
    denied := false;
    begin
      perform public.revoke_employee_sessions(employee_id);
    exception when insufficient_privilege then
      denied := true;
    end;
    if not denied then raise exception 'Anonymous clients must not execute session revocation'; end if;
    set local role service_role;
    revoked := public.revoke_employee_sessions(employee_id);
    if revoked <> 2 then raise exception 'Service must revoke exactly the target employee sessions'; end if;
    set local role none;
    if exists (select 1 from auth.sessions s where s.user_id = employee_id)
      or exists (select 1 from auth.refresh_tokens t where t.user_id::text = employee_id::text) then
      raise exception 'Employee sessions or refresh tokens survived revocation';
    end if;
    if (select count(*) from auth.sessions s where s.user_id = other_id) <> 1
      or (select count(*) from auth.refresh_tokens t where t.user_id::text = other_id::text) <> 1 then
      raise exception 'Another employee sessions must remain untouched';
    end if;
    if (select count(*) from auth.users u where u.id in (employee_id, other_id)) <> 2
      or (select count(*) from public.profiles p where p.id in (employee_id, other_id)) <> 2 then
      raise exception 'Revocation must not delete users or profiles';
    end if;
    raise exception using errcode = 'ZX002', message = 'admin_sessions_rollback_sentinel';
  exception when sqlstate 'ZX002' then
    if sqlerrm <> 'admin_sessions_rollback_sentinel' then raise; end if;
  end;
  raise notice 'Session revocation checks passed; test data rolled back';
end;
$$;
