do $$
declare
  worker uuid := gen_random_uuid(); colleague uuid := gen_random_uuid(); owner_id uuid := gen_random_uuid();
  worker_session uuid := gen_random_uuid(); colleague_session uuid := gen_random_uuid(); owner_session uuid := gen_random_uuid();
  shift_id uuid; other_shift uuid; point_id uuid := gen_random_uuid(); older_id uuid := gen_random_uuid();
  owner_claims text; worker_claims text; colleague_claims text;
  ctx jsonb; sample_at timestamptz; accepted timestamptz; denied boolean;
begin
  begin
    perform set_config('request.jwt.claim.sub','',true);
    insert into auth.users(id) values(worker), (colleague), (owner_id);
    insert into public.profiles(id, role, location_consent_at) values(worker, 'employee', now()), (colleague, 'employee', now()), (owner_id, 'owner', null);
    insert into auth.sessions(id,user_id) values(worker_session,worker),(colleague_session,colleague),(owner_session,owner_id);
    if has_table_privilege('anon','public.employee_location_points','select') or
       has_table_privilege('service_role','public.employee_location_points','select') then raise exception 'Only the app owner should have a trail read policy'; end if;
    if has_column_privilege('authenticated','public.profiles','location_consent_version','update') then
      raise exception 'Employees must use the consent RPC to set the version';
    end if;
    worker_claims := jsonb_build_object('sub',worker,'role','authenticated','session_id',worker_session)::text;
    colleague_claims := jsonb_build_object('sub',colleague,'role','authenticated','session_id',colleague_session)::text;
    owner_claims := jsonb_build_object('sub',owner_id,'role','authenticated','session_id',owner_session)::text;
    perform set_config('request.jwt.claims',worker_claims,true);
    set local role authenticated;
    denied := false;
    begin perform public.clock_in(25, 55, 'native', 9, now()); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'Legacy consent must be accepted again'; end if;
    accepted := public.accept_location_consent();
    if public.accept_location_consent() <> accepted or (public.attendance_context()->>'location_consent_version')::int <> 2 then
      raise exception 'Consent must be versioned and idempotent';
    end if;
    ctx := public.clock_in(25, 55, 'native', 9, clock_timestamp());
    shift_id := (ctx->'open_shift'->>'id')::uuid;
    sample_at := (ctx->'open_shift'->>'clock_in_at')::timestamptz;
    if has_column_privilege('authenticated','public.employee_location_points','recorded_at','insert') then raise exception 'Recorded time must be server-owned'; end if;
    insert into public.employee_location_points(id, employee_id, attendance_id, lat, lng, accuracy_m, captured_at, source)
      values(point_id,worker,shift_id,25.2,55.3,5,sample_at,'native');
    denied := false;
    begin insert into public.employee_location_points(employee_id, attendance_id, lat, lng, captured_at, source)
      values(worker,shift_id,25.2,55.3,sample_at + interval '9 seconds','native'); exception when unique_violation then denied := true; end;
    if not denied then raise exception 'Duplicate location inside ten seconds was accepted'; end if;
    insert into public.employee_location_points(id, employee_id, attendance_id, lat, lng, captured_at, source)
      values(older_id,worker,shift_id,25.1,55.2,sample_at - interval '1 second','native');
    if exists(select 1 from public.employee_location_points) then raise exception 'Employee can read trail points'; end if;
    denied := false;
    begin insert into public.employee_location_points(employee_id, attendance_id, lat, lng, captured_at, source)
      values(worker,shift_id,90.1,55,sample_at,'web'); exception when check_violation then denied := true; end;
    if not denied then raise exception 'Out-of-range latitude was accepted'; end if;

    perform set_config('request.jwt.claims',colleague_claims,true);
    perform public.accept_location_consent();
    ctx := public.clock_in(25, 55, 'web', 7, clock_timestamp());
    other_shift := (ctx->'open_shift'->>'id')::uuid;
    denied := false;
    begin insert into public.employee_location_points(employee_id, attendance_id, lat, lng, captured_at, source)
      values(colleague,shift_id,25.4,55.4,sample_at,'web'); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'Employee can insert for another attendance row'; end if;
    denied := false;
    begin insert into public.employee_location_points(employee_id, attendance_id, lat, lng, captured_at, source)
      values(worker,shift_id,25.4,55.4,sample_at,'web'); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'Employee can impersonate another employee'; end if;
    if exists(select 1 from public.employee_location_points where attendance_id=other_shift) then raise exception 'Employee can read own shift'; end if;

    perform set_config('request.jwt.claims',worker_claims,true);
    perform public.clock_out(shift_id, 25.22, 55.32, 'native', 8, clock_timestamp());
    denied := false;
    begin insert into public.employee_location_points(employee_id, attendance_id, lat, lng, captured_at, source)
      values(worker,shift_id,25.45,55.45,sample_at,'native'); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'Employee can write after clock-out'; end if;
    denied := false;
    begin update public.employee_location_points set lat=0 where id=point_id; exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'Employee can update a location'; end if;
    denied := false;
    begin delete from public.employee_location_points where id=point_id; exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'Employee can delete a location'; end if;

    perform set_config('request.jwt.claims',owner_claims,true);
    if (select count(*) from public.employee_location_points where attendance_id=shift_id) <> 4
       or (select count(*) from public.employee_location_points where attendance_id=other_shift) <> 1 then
      raise exception 'Owner must see both trails including atomic clock-in and clock-out points';
    end if;
    if not exists(select 1 from public.employee_locations where employee_id=worker and attendance_id=shift_id and lat=25.22) then
      raise exception 'Latest position must follow the final point';
    end if;
    reset role;
    if exists (select 1 from public.employee_location_points where id=point_id and (recorded_at <> now() or captured_at <> sample_at)) then
      raise exception 'Recorded and capture times must be preserved separately';
    end if;
    update public.employee_location_points set captured_at=now()-interval '91 days' where id=older_id;
    perform reporting_private.purge_expired_location_points();
    if exists(select 1 from public.employee_location_points where id=older_id) or not exists(select 1 from public.employee_location_points where id=point_id) then
      raise exception 'Retention must purge expired locations only';
    end if;
    delete from public.attendance where id=shift_id;
    if exists(select 1 from public.employee_location_points where attendance_id=shift_id) then raise exception 'Attendance deletion must cascade'; end if;
    raise exception using errcode='ZX012', message='location_trail_rollback_sentinel';
  exception when sqlstate 'ZX012' then
    if sqlerrm <> 'location_trail_rollback_sentinel' then raise; end if;
  end;
end $$;
