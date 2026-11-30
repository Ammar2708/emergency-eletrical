-- Run after 015. The test fixtures and role changes are rolled back.
do $$
declare
  worker uuid := gen_random_uuid(); owner_id uuid := gen_random_uuid();
  worker_session uuid := gen_random_uuid(); owner_session uuid := gen_random_uuid();
  walking uuid; noisy uuid; worker_claims text; owner_claims text;
  base timestamptz := clock_timestamp() - interval '4 minutes';
  quality jsonb; report jsonb; denied boolean;
begin
  begin
    perform set_config('request.jwt.claim.sub','',true);
    insert into auth.users(id) values(worker),(owner_id);
    insert into public.profiles(id,role,location_consent_at,location_consent_version)
      values(worker,'employee',now(),2),(owner_id,'owner',null,1);
    insert into auth.sessions(id,user_id) values(worker_session,worker),(owner_session,owner_id);
    worker_claims := jsonb_build_object('sub',worker,'role','authenticated','session_id',worker_session)::text;
    owner_claims := jsonb_build_object('sub',owner_id,'role','authenticated','session_id',owner_session)::text;
    perform set_config('request.jwt.claims',worker_claims,true);
    set local role authenticated;
    noisy := (public.clock_in(25,55,'web',1200,clock_timestamp(),'browser')->'open_shift'->>'id')::uuid;
    perform public.clock_out(noisy,25.2,55.2,'web',1800,clock_timestamp(),'browser');
    walking := (public.clock_in(25,55,'native',5,clock_timestamp(),'android')->'open_shift'->>'id')::uuid;
    reset role;
    if (select count(*) from public.employee_location_points where attendance_id=noisy and low_accuracy) <> 2 then
      raise exception 'Poor clock-in/out coordinates must be saved and flagged';
    end if;
    update public.attendance set clock_in_at=base where id in (noisy,walking);
    update public.employee_location_points set captured_at=base where attendance_id=walking;
    set local role authenticated;

    insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type)
      values(worker,walking,25.0004,55,5,base+interval '10 seconds','native','android');
    denied := false;
    begin
      insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source)
        values(worker,walking,25.0008,55,5,base+interval '19 seconds','native');
    exception when unique_violation then denied := true; end;
    if not denied then raise exception 'A different coordinate inside ten seconds must be rejected'; end if;
    denied := false;
    begin
      insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source)
        values(worker,walking,25,181,5,base+interval '22 seconds','native');
    exception when check_violation then denied := true; end;
    if not denied then raise exception 'Out-of-range longitude must be rejected'; end if;
    denied := false;
    begin
      insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source)
        values(worker,walking,25,55,-1,base+interval '22 seconds','native');
    exception when check_violation then denied := true; end;
    if not denied then raise exception 'Negative accuracy must be rejected'; end if;
    denied := false;
    begin
      insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type)
        values(worker,walking,25.3,55,800,base+interval '22 seconds','web','browser');
    exception when sqlstate 'PT422' then denied := true; end;
    if not denied then raise exception 'Poor scheduled GPS readings must be rejected'; end if;
    denied := false;
    begin
      insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type)
        values(worker,walking,25.001,55,60,base+interval '22 seconds','native','android');
    exception when sqlstate 'PT422' then denied := true; end;
    if not denied then raise exception 'Movement smaller than twice the accuracy must be rejected before heartbeat'; end if;
    denied := false;
    begin
      insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type)
        values(worker,walking,25.3,55,5,base+interval '22 seconds','native','android');
    exception when sqlstate 'PT422' then denied := true; end;
    if not denied then raise exception 'Unconfirmed impossible speed must be rejected'; end if;

    insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type)
      values(worker,walking,25.0008,55,5,base+interval '22 seconds','native','android'),
      (worker,walking,25.00099,55,18,base+interval '82 seconds','native','android'),
      (worker,walking,25.0012,55,5,base+interval '94 seconds','native','android');
    insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type,confirmation)
      values(worker,walking,25.3,55,5,base+interval '106 seconds','native','android',
        jsonb_build_object('lat',25.30001,'lng',55,'accuracy_m',5,'captured_at',base+interval '103 seconds'));
    perform public.clock_out(walking,25.3,55,'native',null,clock_timestamp(),'android');
    denied := false;
    begin perform public.shift_location_quality(walking);
    exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'The route quality RPC must be owner-only'; end if;
    reset role;

    -- Seed preserved legacy laptop readings, including a falsely precise spike.
    perform set_config('request.jwt.claims',owner_claims,true);
    update public.employee_location_points set captured_at=base where attendance_id=noisy and point_kind='clock_in';
    update public.employee_location_points set lat=25, lng=55, accuracy_m=4, point_kind='legacy'
      where attendance_id=noisy and point_kind='clock_in';
    -- A fixture copy of a saved endpoint can be amended to simulate rows from before 015.
    alter table public.employee_location_points disable trigger location_point_validate;
    alter table public.employee_location_points disable trigger location_point_latest;
    insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,point_kind)
      values(worker,noisy,25.1,55.1,900,base+interval '11 seconds','web','legacy'),
      (worker,noisy,25.2,55.2,2200,base+interval '22 seconds','web','legacy'),
      (worker,noisy,24.9,55.9,5,base+interval '33 seconds','web','legacy'),
      (worker,noisy,25.5,55.5,null,base+interval '44 seconds','web','legacy');
    alter table public.employee_location_points enable trigger location_point_latest;
    alter table public.employee_location_points enable trigger location_point_validate;

    set local role authenticated;
    quality := public.shift_location_quality(noisy);
    if (quality->>'distance_meters')::numeric <> 0 or (quality->>'low_accuracy_count')::int <> 4
      or (select count(*) from jsonb_array_elements(quality->'points') p where (p->>'accepted')::boolean) <> 1 then
      raise exception 'Legacy laptop readings inflated the distance or disappeared';
    end if;
    quality := public.shift_location_quality(walking);
    if (quality->>'distance_meters')::numeric not between 130 and 138
      or (quality->>'low_accuracy_count')::int <> 1 or not quality->'device_types' ? 'android'
      or not exists(select 1 from jsonb_array_elements(quality->'points') p
        where (p->>'heartbeat')::boolean and (p->>'lat')::numeric = 25.0008)
      or not exists(select 1 from jsonb_array_elements(quality->'points') p
        where (p->>'lat')::numeric = 25.3 and (p->>'gap_before')::boolean and (p->>'accepted')::boolean) then
      raise exception 'Walking distance, heartbeat or confirmed jump was incorrect';
    end if;
    report := public.owner_reports(timezone('Asia/Dubai',base)::date,timezone('Asia/Dubai',clock_timestamp())::date,worker);
    if not exists(select 1 from jsonb_array_elements(report#>'{employee_report,days}') d
      cross join jsonb_array_elements(d->'shifts') s where s->>'id'=walking::text
        and s->'route_quality'->>'distance_meters'=quality->>'distance_meters') then
      raise exception 'Reports must use the same shift distance as the route screen';
    end if;
    reset role;
    raise exception using errcode='ZX015',message='location_quality_rollback_sentinel';
  exception when sqlstate 'ZX015' then
    if sqlerrm <> 'location_quality_rollback_sentinel' then raise; end if;
  end;
end $$;
