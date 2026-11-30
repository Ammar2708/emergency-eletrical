-- Paste this ENTIRE file into the Supabase SQL Editor after 001_schema.sql.
-- Run as postgres. This is one statement: no session setup or service key needed.
-- Every fixture and role/JWT change is inside the sentinel's rollback boundary.
do $$
declare
  v_owner_id uuid := gen_random_uuid();
  v_employee_a_id uuid := gen_random_uuid();
  v_employee_b_id uuid := gen_random_uuid();
  v_inactive_id uuid := gen_random_uuid();
  v_task_a_id uuid := gen_random_uuid();
  v_task_b_id uuid := gen_random_uuid();
  v_attendance_a_id uuid := gen_random_uuid();
  v_attendance_b_id uuid := gen_random_uuid();
  v_initial_user text := current_user;
  v_initial_role text := current_setting('role');
  v_initial_claims text := current_setting('request.jwt.claims', true);
  v_initial_sub text := current_setting('request.jwt.claim.sub', true);
  v_check record;
  v_denial record;
  v_denied boolean;
  v_changed integer;
begin
  -- An EXCEPTION block creates a subtransaction. Only our exact sentinel is
  -- caught; any failed assertion escapes and rolls back the entire DO statement.
  begin
    insert into auth.users (id, aud, role, email, created_at, updated_at) values
      (v_owner_id, 'authenticated', 'authenticated', v_owner_id::text || '@example.invalid', now(), now()),
      (v_employee_a_id, 'authenticated', 'authenticated', v_employee_a_id::text || '@example.invalid', now(), now()),
      (v_employee_b_id, 'authenticated', 'authenticated', v_employee_b_id::text || '@example.invalid', now(), now()),
      (v_inactive_id, 'authenticated', 'authenticated', v_inactive_id::text || '@example.invalid', now(), now());

    insert into public.profiles (id, role, full_name, active) values
      (v_owner_id, 'owner', 'RLS Owner', true),
      (v_employee_a_id, 'employee', 'Employee A', true),
      (v_employee_b_id, 'employee', 'Employee B', true),
      (v_inactive_id, 'employee', 'Inactive Employee', false);
    insert into public.attendance (id, employee_id, clock_in_at, clock_in_lat, clock_in_lng) values
      (v_attendance_a_id, v_employee_a_id, now(), 25.2, 55.3),
      (v_attendance_b_id, v_employee_b_id, now(), 25.21, 55.3);
    insert into public.tasks (id, title, assigned_to, created_by) values
      (v_task_a_id, 'Task A', v_employee_a_id, v_owner_id),
      (v_task_b_id, 'Task B', v_employee_b_id, v_owner_id);
    insert into public.employee_locations (employee_id, lat, lng) values
      (v_owner_id, 25.2, 55.3), (v_employee_a_id, 25.2, 55.3),
      (v_employee_b_id, 25.21, 55.3), (v_inactive_id, 25.2, 55.3);
    insert into public.devices (employee_id, device_id) values
      (v_employee_a_id, 'rls-fixture-device'), (v_employee_b_id, 'rls-fixture-device');

    -- Metadata fixtures exercise Storage RLS; no file bytes are uploaded.
    insert into storage.objects (bucket_id, name) values
      ('task-photos', v_employee_a_id::text || '/' || v_task_a_id::text || '/before.jpg'),
      ('task-photos', v_employee_b_id::text || '/' || v_task_b_id::text || '/before.jpg');
    insert into public.task_photos (task_id, type, storage_path) values
      (v_task_a_id, 'before', v_employee_a_id::text || '/' || v_task_a_id::text || '/before.jpg'),
      (v_task_b_id, 'before', v_employee_b_id::text || '/' || v_task_b_id::text || '/before.jpg');

    -- JWT claims alone do not enforce RLS: also use the actual client SQL role.
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', v_employee_a_id, 'role', 'authenticated')::text, true);
    -- Clear any legacy claim left by the editor/connection before setting ours.
    perform set_config('request.jwt.claim.sub', v_employee_a_id::text, true);

    for v_check in select * from (values
      ('test must run as authenticated, not postgres', current_user = 'authenticated'),
      ('employee A identity must match the JWT', auth.uid() = v_employee_a_id),
      ('employee must not be an owner', not public.is_owner()),
      ('employee A can read their own attendance',
        (select count(*) from public.attendance where employee_id = v_employee_a_id) = 1),
      ('employee A cannot read employee B attendance',
        (select count(*) from public.attendance where employee_id = v_employee_b_id) = 0),
      ('employee A can read their assigned task',
        (select count(*) from public.tasks where id = v_task_a_id) = 1),
      ('employee A cannot read employee B task',
        (select count(*) from public.tasks where id = v_task_b_id) = 0),
      ('employee A sees only their own devices',
        (select count(*) from public.devices where employee_id in (v_employee_a_id, v_employee_b_id)) = 1),
      ('employee A sees only their own location',
        (select count(*) from public.employee_locations where employee_id in (v_employee_a_id, v_employee_b_id)) = 1),
      ('employee A sees only their own task photo metadata',
        (select count(*) from public.task_photos where task_id in (v_task_a_id, v_task_b_id)) = 1),
      ('employee A cannot read employee B photo object',
        (select count(*) from storage.objects where bucket_id = 'task-photos'
          and (storage.foldername(name))[1] in (v_employee_a_id::text, v_employee_b_id::text)) = 1)
    ) as checks(label, passed) loop
      if v_check.passed is distinct from true then
        raise exception 'RLS test failed: %', v_check.label;
      end if;
    end loop;

    update public.attendance set clock_out_at = now() where id = v_attendance_a_id;
    get diagnostics v_changed = row_count;
    if v_changed <> 1 then
      raise exception 'RLS test failed: employee A cannot update their own attendance';
    end if;
    update public.attendance set clock_out_at = now() where id = v_attendance_b_id;
    get diagnostics v_changed = row_count;
    if v_changed <> 0 then
      raise exception 'RLS test failed: employee A updated employee B attendance';
    end if;
    update public.profiles set full_name = 'Employee A edited' where id = v_employee_a_id;
    get diagnostics v_changed = row_count;
    if v_changed <> 1 then
      raise exception 'RLS test failed: ordinary self-profile updates must work';
    end if;
    update public.tasks set status = 'in_progress' where id = v_task_a_id;
    get diagnostics v_changed = row_count;
    if v_changed <> 1 then
      raise exception 'RLS test failed: employee cannot update their assigned task';
    end if;
    update public.tasks set status = 'in_progress' where id = v_task_b_id;
    get diagnostics v_changed = row_count;
    if v_changed <> 0 then
      raise exception 'RLS test failed: employee updated another employee task';
    end if;
    update public.devices set device_name = 'Own phone' where employee_id = v_employee_a_id;
    get diagnostics v_changed = row_count;
    if v_changed <> 1 then
      raise exception 'RLS test failed: employee cannot update their own device';
    end if;
    insert into public.employee_locations (employee_id, lat, lng)
    values (v_employee_a_id, 25.2, 55.3)
    on conflict (employee_id) do update set lat = excluded.lat, lng = excluded.lng;

    -- Every denied command has its own exception boundary. Catch ONLY 42501;
    -- a syntax error or any other unexpected failure must fail the test.
    for v_denial in select * from (values
      ('employee must not change their own role',
        format('update public.profiles set role = %L where id = %L::uuid', 'owner', v_employee_a_id)),
      ('employee must not change their own active flag',
        format('update public.profiles set active = false where id = %L::uuid', v_employee_a_id)),
      ('employee cannot insert another employee attendance',
        format('insert into public.attendance (employee_id, clock_in_lat, clock_in_lng) values (%L::uuid, 25.2, 55.3)', v_employee_b_id)),
      ('employee cannot reassign their task',
        format('update public.tasks set assigned_to = %L::uuid where id = %L::uuid', v_employee_b_id, v_task_a_id)),
      ('employee cannot create tasks', 'insert into public.tasks (title) values (''Employee-created task'')'),
      ('employee cannot query other employee locations through the RPC', 'select * from public.nearest_employees(25.2, 55.3)'),
      ('employee cannot register another employee device',
        format('insert into public.devices (employee_id, device_id) values (%L::uuid, %L)', v_employee_b_id, 'spoofed-device')),
      ('employee cannot overwrite another employee location',
        format('insert into public.employee_locations (employee_id, lat, lng) values (%L::uuid, 25.2, 55.3) on conflict (employee_id) do update set lat = excluded.lat', v_employee_b_id)),
      ('employee cannot upload to another employee folder',
        format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'task-photos', v_employee_b_id::text || '/' || v_task_b_id::text || '/spoof.jpg')),
      ('employee cannot upload to an unassigned task in their own folder',
        format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'task-photos', v_employee_a_id::text || '/' || v_task_b_id::text || '/wrong-task.jpg')),
      ('employee cannot insert photo metadata for another employee folder',
        format('insert into public.task_photos (task_id, type, storage_path) values (%L::uuid, %L, %L)', v_task_a_id, 'after', v_employee_b_id::text || '/' || v_task_a_id::text || '/spoof.jpg'))
    ) as denials(label, command) loop
      v_denied := false;
      begin
        execute v_denial.command;
      exception when insufficient_privilege then
        v_denied := true;
      end;
      if not v_denied then
        raise exception 'RLS test failed: % (command was allowed)', v_denial.label;
      end if;
    end loop;
    if (select role = 'employee' and active from public.profiles where id = v_employee_a_id) is distinct from true then
      raise exception 'RLS test failed: employee role or active flag changed';
    end if;

    insert into storage.objects (bucket_id, name) values
      ('task-photos', v_employee_a_id::text || '/' || v_task_a_id::text || '/after.jpg');
    insert into public.task_photos (task_id, type, storage_path) values
      (v_task_a_id, 'after', v_employee_a_id::text || '/' || v_task_a_id::text || '/after.jpg');

    -- Reverse direction: employee B also cannot read employee A's data.
    perform set_config('request.jwt.claims', json_build_object('sub', v_employee_b_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_employee_b_id::text, true);
    for v_check in select * from (values
      ('employee B can read their own attendance',
        (select count(*) from public.attendance where employee_id = v_employee_b_id) = 1),
      ('employee B cannot read employee A attendance',
        (select count(*) from public.attendance where employee_id = v_employee_a_id) = 0),
      ('employee B cannot read employee A task',
        (select count(*) from public.tasks where id = v_task_a_id) = 0)
    ) as checks(label, passed) loop
      if v_check.passed is distinct from true then
        raise exception 'RLS test failed: %', v_check.label;
      end if;
    end loop;

    perform set_config('request.jwt.claims', json_build_object('sub', v_inactive_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_inactive_id::text, true);
    v_denied := false;
    begin
      insert into public.attendance (employee_id, clock_in_lat, clock_in_lng) values (v_inactive_id, 25.2, 55.3);
    exception when insufficient_privilege then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'RLS test failed: inactive employee inserted attendance';
    end if;

    -- An application owner STILL uses SQL role authenticated, so RLS is tested.
    perform set_config('request.jwt.claims', json_build_object('sub', v_owner_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
    for v_check in select * from (values
      ('owner checks must still run as authenticated', current_user = 'authenticated'),
      ('is_owner must recognize the owner', public.is_owner()),
      ('owner can read all fixture profiles',
        (select count(*) from public.profiles where id in (v_owner_id, v_employee_a_id, v_employee_b_id, v_inactive_id)) = 4),
      ('owner can read both employees attendance',
        (select count(*) from public.attendance where id in (v_attendance_a_id, v_attendance_b_id)) = 2),
      ('owner can read both employees tasks',
        (select count(*) from public.tasks where id in (v_task_a_id, v_task_b_id)) = 2),
      ('owner can read both employees photo metadata',
        (select count(*) from public.task_photos where task_id in (v_task_a_id, v_task_b_id)) = 3),
      ('owner can read all fixture locations',
        (select count(*) from public.employee_locations where employee_id in (v_owner_id, v_employee_a_id, v_employee_b_id, v_inactive_id)) = 4),
      ('owner can read both employees devices',
        (select count(*) from public.devices where employee_id in (v_employee_a_id, v_employee_b_id)) = 2),
      ('owner can read both employees photo objects',
        (select count(*) from storage.objects where bucket_id = 'task-photos'
          and (storage.foldername(name))[1] in (v_employee_a_id::text, v_employee_b_id::text)) = 3),
      ('nearest employees are ordered by distance and exclude inactive employees',
        (select array_agg(n.employee_id) from public.nearest_employees(25.2, 55.3) n
          where n.employee_id in (v_employee_a_id, v_employee_b_id, v_inactive_id)) = array[v_employee_a_id, v_employee_b_id]),
      ('nearest employee distances are in meters',
        (select distance_meters < 1 from public.nearest_employees(25.2, 55.3) where employee_id = v_employee_a_id)
        and (select distance_meters between 1000 and 1200 from public.nearest_employees(25.2, 55.3) where employee_id = v_employee_b_id))
    ) as checks(label, passed) loop
      if v_check.passed is distinct from true then
        raise exception 'RLS test failed: %', v_check.label;
      end if;
    end loop;
    update public.profiles set role = 'owner', active = false where id = v_employee_b_id;
    if (select role = 'owner' and not active from public.profiles where id = v_employee_b_id) is distinct from true then
      raise exception 'RLS test failed: owner cannot change profile role and active flag';
    end if;
    update public.profiles set role = 'employee', active = true where id = v_employee_b_id;
    insert into public.tasks (title, assigned_to) values ('Owner-created task', v_employee_b_id);
    update public.tasks set status = 'completed', completed_at = now() where id = v_task_b_id;
    get diagnostics v_changed = row_count;
    if v_changed <> 1 then
      raise exception 'RLS test failed: owner cannot update another employee task';
    end if;
    v_denied := false;
    begin
      delete from public.attendance where id = v_attendance_a_id;
    exception when insufficient_privilege then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'RLS test failed: owner was granted attendance DELETE';
    end if;

    set local role anon;
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    for v_denial in select * from (values
      ('anon cannot read attendance', 'select * from public.attendance'),
      ('anon cannot read profiles', 'select * from public.profiles'),
      ('anon cannot call nearest_employees', 'select * from public.nearest_employees(25.2, 55.3)')
    ) as denials(label, command) loop
      v_denied := false;
      begin
        execute v_denial.command;
      exception when insufficient_privilege then
        v_denied := true;
      end;
      if not v_denied then
        raise exception 'RLS test failed: % (command was allowed)', v_denial.label;
      end if;
    end loop;
    if (select count(*) from storage.objects where bucket_id = 'task-photos'
      and (storage.foldername(name))[1] in (v_employee_a_id::text, v_employee_b_id::text)) <> 0 then
      raise exception 'RLS test failed: anon can read private task photo metadata';
    end if;

    -- Use the original administrator role only for managed-bucket/catalog checks.
    perform set_config('role', v_initial_role, true);
    if (select not b.public from storage.buckets b where b.id = 'task-photos') is distinct from true then
      raise exception 'RLS test failed: task-photos bucket is missing or public';
    end if;
    if (select count(*) from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in
        ('profiles', 'attendance', 'tasks', 'task_photos', 'employee_locations', 'devices')
        and c.relrowsecurity) <> 6 then
      raise exception 'RLS test failed: all six application tables must have RLS enabled';
    end if;

    -- Deliberately abort this subtransaction AFTER every assertion passes.
    raise exception using errcode = 'ZX001', message = 'schema_rls_success_rollback_sentinel';
  exception when sqlstate 'ZX001' then
    if sqlerrm <> 'schema_rls_success_rollback_sentinel' then
      raise;
    end if;
    -- PostgreSQL has now rolled back every row and every local role/JWT change
    -- made inside the nested block. Assertion errors are never caught here.
  end;

  if current_user is distinct from v_initial_user
    or current_setting('role') is distinct from v_initial_role
    or coalesce(current_setting('request.jwt.claims', true), '') is distinct from coalesce(v_initial_claims, '')
    or coalesce(current_setting('request.jwt.claim.sub', true), '') is distinct from coalesce(v_initial_sub, '') then
    raise exception 'RLS test failed: role or JWT settings were not restored';
  end if;
  if exists (select 1 from auth.users where id in (v_owner_id, v_employee_a_id, v_employee_b_id, v_inactive_id))
    or exists (select 1 from public.profiles where id in (v_owner_id, v_employee_a_id, v_employee_b_id, v_inactive_id))
    or exists (select 1 from public.attendance where employee_id in (v_employee_a_id, v_employee_b_id))
    or exists (select 1 from public.tasks where created_by = v_owner_id)
    or exists (select 1 from public.task_photos where task_id in (v_task_a_id, v_task_b_id))
    or exists (select 1 from public.devices where employee_id in (v_employee_a_id, v_employee_b_id))
    or exists (select 1 from public.employee_locations where employee_id in (v_owner_id, v_employee_a_id, v_employee_b_id, v_inactive_id))
    or exists (select 1 from storage.objects where bucket_id = 'task-photos'
      and (storage.foldername(name))[1] in (v_employee_a_id::text, v_employee_b_id::text)) then
    raise exception 'RLS test failed: test fixture data survived the rollback';
  end if;

  raise notice 'All schema/RLS checks passed; test data rolled back';
end;
$$;
