-- Local regression only: run by run-schema-tests.mjs in a disposable database.
do $$
declare
  owner_id uuid := gen_random_uuid();
  employee_id uuid := gen_random_uuid();
  owner_session uuid := gen_random_uuid();
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '{}', true);
    insert into auth.users(id) values (owner_id), (employee_id);
    insert into public.profiles(id, role) values (owner_id, 'owner');
    insert into auth.sessions(id, user_id) values (owner_session, owner_id);

    -- The admin client's table access must work without the caller's session claims.
    set local role service_role;
    if not exists(select 1 from public.profiles where id=owner_id and role='owner' and active) then
      raise exception 'Service role must be able to read the owner profile';
    end if;
    insert into public.profiles(id, role, active, email, full_name, phone, must_change_password)
      values (employee_id, 'employee', true, 'grant-test@example.com', 'Grant Test', '0501234567', true);
    if not exists(select 1 from public.profiles where id=employee_id and must_change_password) then
      raise exception 'Employee creation must retain first-login password rotation';
    end if;
    reset role;

    -- The separate owner RPC still runs as authenticated with the real JWT context.
    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', owner_id, 'role', 'authenticated', 'session_id', owner_session)::text, true);
    set local role authenticated;
    if not public.is_owner() then raise exception 'Owner session verification must still succeed'; end if;
    reset role;
    if not exists(select 1 from auth.sessions where id=owner_session) then
      raise exception 'The owner session must remain untouched';
    end if;

    raise exception using errcode='ZX007', message='employee_grants_rollback_sentinel';
  exception when sqlstate 'ZX007' then
    if sqlerrm <> 'employee_grants_rollback_sentinel' then raise; end if;
  end;
end;
$$;
