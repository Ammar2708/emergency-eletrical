-- Run after 016. Test fixtures, Auth sessions and role changes roll back.
do $$
declare
  employee uuid := gen_random_uuid();
  coworker uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  browser_session uuid := gen_random_uuid();
  phone_session uuid := gen_random_uuid();
  new_browser_session uuid := gen_random_uuid();
  owner_session uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  browser_row uuid;
  phone uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  browser_claims text;
  owner_claims text;
  bypassed boolean;
  presence record;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    insert into auth.users(id) values (employee), (coworker), (owner_id);
    insert into public.profiles(id, role) values (employee, 'employee'), (coworker, 'employee'), (owner_id, 'owner');
    insert into auth.sessions(id, user_id) values (browser_session, employee), (phone_session, employee), (owner_session, owner_id);
    insert into public.devices(employee_id, device_id, device_name, platform)
    values (employee, legacy::text, 'Legacy device', 'web');
    browser_claims := jsonb_build_object('sub', employee, 'role', 'authenticated', 'session_id', browser_session)::text;
    owner_claims := jsonb_build_object('sub', owner_id, 'role', 'authenticated', 'session_id', owner_session)::text;
    perform set_config('request.jwt.claims', browser_claims, true);
    set local role authenticated;
    perform public.register_device(browser, ' Chrome on Windows ', 'web');
    if not exists (select 1 from public.devices where employee_id = employee and device_id = browser::text
        and device_name = 'Chrome on Windows' and platform = 'web' and active and last_seen = now()) then
      raise exception 'Registration must create an active row for the caller with server time';
    end if;
    bypassed := false;
    begin
      insert into public.devices(employee_id, device_id) values (coworker, browser::text);
      bypassed := true;
    exception when insufficient_privilege then null; end;
    if bypassed then raise exception 'A direct insert for another employee succeeded'; end if;
    bypassed := false;
    begin
      update public.devices set last_seen = now() where employee_id = employee;
      bypassed := true;
    exception when insufficient_privilege then null; end;
    if bypassed then raise exception 'A direct heartbeat bypassed the device RPC'; end if;
    bypassed := false;
    begin
      perform public.register_device(browser, E'Invalid\nName', 'web');
      bypassed := true;
    exception when invalid_parameter_value then null; end;
    if bypassed then raise exception 'Invalid device details were accepted'; end if;
    bypassed := false;
    begin
      perform public.owner_employee_devices(array[employee]);
      bypassed := true;
    exception when insufficient_privilege then null; end;
    if bypassed then raise exception 'An employee could call the owner device RPC'; end if;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', employee, 'role', 'authenticated',
      'session_id', phone_session)::text, true);
    perform public.register_device(phone, 'iOS · iPhone', 'ios');
    reset role;
    -- Model elapsed time without sleeping or changing the production clock.
    update public.devices set last_seen = now() - interval '11 minutes' where device_id in (browser::text, phone::text);
    perform set_config('request.jwt.claims', browser_claims, true);
    set local role authenticated;
    perform public.register_device(browser, 'Chrome on Windows', 'web');
    if (select count(*) from public.devices where device_id = browser::text and last_seen = now()) <> 1 then
      raise exception 'A heartbeat must refresh last_seen on the same row';
    end if;

    perform set_config('request.jwt.claims', owner_claims, true);
    select * into strict presence from public.owner_employee_devices(array[employee], true);
    if presence.active_device_count <> 1 or jsonb_array_length(presence.devices) <> 3
      or not presence.devices @> '[{"device_name":"Chrome on Windows","status":"active","last_seen_minutes":0}]'
      or not presence.devices @> '[{"device_name":"iOS · iPhone","status":"stale","last_seen_minutes":11}]'
      or not presence.devices @> '[{"device_name":"Legacy device","status":"stale"}]' then
      raise exception 'Only recently seen devices with live sessions must count, with complete device history';
    end if;
    if (select active_device_count from public.owner_employee_devices(array[employee, coworker])
        where employee_id = employee) is distinct from presence.active_device_count then
      raise exception 'Directory and detail counts disagree';
    end if;
    if (select active_device_count from public.owner_employee_devices(array[coworker])) is distinct from 0 then
      raise exception 'An employee with no devices must have an empty count';
    end if;

    perform set_config('request.jwt.claims', browser_claims, true);
    perform public.sign_out_current_device();
    bypassed := false;
    begin
      perform public.register_device(browser, 'Chrome on Windows', 'web');
      bypassed := true;
    exception when insufficient_privilege then null; end;
    if bypassed then raise exception 'A late heartbeat reactivated a signed-out device'; end if;
    perform set_config('request.jwt.claims', owner_claims, true);
    select * into strict presence from public.owner_employee_devices(array[employee], true);
    if presence.active_device_count <> 0
      or not presence.devices @> '[{"device_name":"Chrome on Windows","status":"signed_out"}]'
      or not presence.devices @> '[{"device_name":"iOS · iPhone","status":"stale"}]' then
      raise exception 'Self sign-out must affect only the current device';
    end if;

    reset role;
    insert into auth.sessions(id, user_id) values (new_browser_session, employee);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', employee, 'role', 'authenticated',
      'session_id', new_browser_session)::text, true);
    set local role authenticated;
    perform public.register_device(browser, 'Chrome on Windows', 'web');
    reset role;
    -- The existing owner endpoint clears the selected row, then calls this RPC.
    select id into strict browser_row from public.devices where device_id = browser::text;
    set local role service_role;
    update public.devices d set active = false
    where d.id = browser_row;
    if public.revoke_employee_sessions(employee) <> 3 then
      raise exception 'Owner sign-out must revoke all employee sessions';
    end if;
    reset role;
    if exists (select 1 from public.devices d where d.employee_id = employee and d.active) then
      raise exception 'Owner revocation must leave all of the employee devices inactive';
    end if;

    insert into auth.sessions(id, user_id) values (new_browser_session, employee);
    set local role authenticated;
    perform public.register_device(browser, 'Chrome on Windows', 'web');
    reset role;
    set local role service_role;
    update public.profiles set active = false where id = employee and role = 'employee';
    reset role;
    if exists (select 1 from public.devices d where d.employee_id = employee and d.active) then
      raise exception 'Employee removal must deactivate devices';
    end if;
    if (select count(*) from public.devices d where d.employee_id = employee) <> 3
      or exists (select 1 from public.devices d where d.employee_id = coworker) then
      raise exception 'Device history or employee isolation was lost';
    end if;

    delete from auth.sessions where id = owner_session;
    perform set_config('request.jwt.claims', owner_claims, true);
    set local role authenticated;
    bypassed := false;
    begin
      perform public.owner_employee_devices(array[employee]);
      bypassed := true;
    exception when insufficient_privilege then null; end;
    if bypassed then raise exception 'A revoked owner session could read employee devices'; end if;
    reset role;

    raise sqlstate 'PT000' using message = 'rollback_device_presence_fixtures';
  exception when sqlstate 'PT000' then
    if sqlerrm <> 'rollback_device_presence_fixtures' then raise; end if;
    raise notice 'Device registration, heartbeat, sign-out, permissions and owner counts passed. Fixtures rolled back.';
  end;
end $$;
