begin;

alter table public.employee_location_points
  add column point_kind text not null default 'legacy' check (point_kind in ('legacy','sample','clock_in','clock_out')),
  add column device_type text not null default 'unknown' check (device_type in ('unknown','browser','android','iphone','ipad')),
  add column low_accuracy boolean generated always as (accuracy_m is null or accuracy_m > 100) stored,
  add column heartbeat boolean not null default false,
  add column confirmation jsonb check (confirmation is null);
alter table public.employee_location_points alter column point_kind set default 'sample';
grant insert(device_type, confirmation) on public.employee_location_points to authenticated;

-- The recording constants mirror src/config/locationTrail.ts.
create function reporting_private.location_step_m(a_lat double precision, a_lng double precision,
  b_lat double precision, b_lng double precision) returns double precision
language sql immutable strict set search_path = '' as $$
  select 12742000 * asin(sqrt(least(1::double precision,
    power(sin(radians(b_lat-a_lat)/2),2) +
    cos(radians(a_lat))*cos(radians(b_lat))*power(sin(radians(b_lng-a_lng)/2),2))));
$$;

create or replace function reporting_private.guard_location_point() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  started_at timestamptz; previous public.employee_location_points;
  delta double precision; elapsed double precision;
  candidate_lat double precision; candidate_lng double precision;
  candidate_accuracy double precision; candidate_at timestamptz;
  -- Older builds already discard duplicate points from their offline queue.
  skip_code text := case when new.device_type = 'unknown' then '23505' else 'PT422' end;
begin
  if new.employee_id is distinct from auth.uid() or not public.is_active_employee() or not exists (
    select 1 from public.profiles where id = auth.uid() and location_consent_version = 2 and location_consent_at is not null
  ) then raise exception 'Current employee location consent is required.' using errcode = '42501'; end if;
  select clock_in_at into started_at from public.attendance
    where id = new.attendance_id and employee_id = new.employee_id and clock_out_at is null for update;
  if not found then raise exception 'Location points require your open shift.' using errcode = '42501'; end if;
  if new.lat is null or new.lng is null or new.lat not between -90 and 90 or new.lng not between -180 and 180
    or (new.accuracy_m is not null and not(new.accuracy_m >= 0 and new.accuracy_m < 'Infinity'::double precision)) then
    raise exception 'Invalid location coordinates or accuracy.' using errcode = '23514';
  end if;
  if new.source = 'web' and new.device_type = 'unknown' then new.device_type := 'browser'; end if;
  if new.point_kind in ('clock_in','clock_out') then return new; end if;
  if new.captured_at is null or not isfinite(new.captured_at) or new.captured_at < started_at - interval '30 seconds'
    or new.captured_at > clock_timestamp() + interval '30 seconds' then
    raise exception 'Capture time is outside the shift.' using errcode = '22023';
  end if;
  if new.accuracy_m is null or new.accuracy_m > 100 then
    raise exception 'Location accuracy is too low.' using errcode = skip_code;
  end if;
  if exists (
    select 1 from public.employee_location_points p
    where p.attendance_id = new.attendance_id and p.captured_at > new.captured_at - interval '10 seconds'
  ) then raise exception 'Wait at least ten seconds between ordered location samples.' using errcode = '23505'; end if;
  select * into previous from public.employee_location_points
    where attendance_id = new.attendance_id and not low_accuracy order by captured_at desc,id desc limit 1;
  if found then
    elapsed := extract(epoch from new.captured_at - previous.captured_at);
    delta := reporting_private.location_step_m(previous.lat, previous.lng, new.lat, new.lng);
    if delta > greatest(30,2*new.accuracy_m) then
      if delta > 50*elapsed then
        -- The device sends the suppressed candidate only with the confirming reading.
        -- It is validated here and erased before the point is written.
        begin
          candidate_lat := (new.confirmation->>'lat')::double precision;
          candidate_lng := (new.confirmation->>'lng')::double precision;
          candidate_accuracy := (new.confirmation->>'accuracy_m')::double precision;
          candidate_at := (new.confirmation->>'captured_at')::timestamptz;
        exception when data_exception then
          raise exception 'Invalid location confirmation.' using errcode = skip_code;
        end;
        if not coalesce(candidate_lat between -90 and 90 and candidate_lng between -180 and 180
            and candidate_accuracy between 0 and 100 and candidate_at > previous.captured_at
            and candidate_at >= new.captured_at - interval '60 seconds' and candidate_at < new.captured_at
            and reporting_private.location_step_m(candidate_lat,candidate_lng,new.lat,new.lng)
              <= greatest(30,2*candidate_accuracy,2*new.accuracy_m), false) then
          raise exception 'Location jump needs a confirming reading.' using errcode = skip_code;
        end if;
        new.gap_before := true;
      end if;
    elsif elapsed >= 60 then
      new.lat := previous.lat;
      new.lng := previous.lng;
      new.heartbeat := true;
    else
      raise exception 'Location has not moved beyond its accuracy radius.' using errcode = skip_code;
    end if;
  end if;
  new.confirmation := null;
  return new;
end $$;

-- Endpoints are trusted writes from the clock RPCs, exempt from the trail rate/accuracy gates.
-- Explicit auth and session checks are retained when writing as a definer.
drop function public.clock_in(double precision,double precision,text,double precision,timestamptz);
create function public.clock_in(p_lat double precision,p_lng double precision,p_source text,
  p_accuracy_m double precision,p_captured_at timestamptz,p_device_type text default 'unknown') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare shift_id uuid; stamp timestamptz := clock_timestamp();
begin
  if not public.is_active_employee() or not exists (
    select 1 from public.profiles where id = auth.uid() and location_consent_version = 2 and location_consent_at is not null
  ) then raise exception 'Current employee location consent is required.' using errcode = '42501'; end if;
  insert into public.attendance(employee_id,clock_in_at,clock_in_lat,clock_in_lng)
    values(auth.uid(),stamp,p_lat,p_lng) returning id into shift_id;
  insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type,point_kind)
    values(auth.uid(),shift_id,p_lat,p_lng,p_accuracy_m,stamp,p_source,p_device_type,'clock_in');
  return public.attendance_context();
end $$;

drop function public.clock_out(uuid,double precision,double precision,text,double precision,timestamptz);
create function public.clock_out(p_attendance_id uuid,p_lat double precision,p_lng double precision,p_source text,
  p_accuracy_m double precision,p_captured_at timestamptz,p_device_type text default 'unknown') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare stamp timestamptz;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode = '42501'; end if;
  perform 1 from public.attendance
    where id = p_attendance_id and employee_id = auth.uid() and clock_out_at is null for update;
  if not found then raise exception 'This shift is already closed. Refresh your attendance.' using errcode = '22023'; end if;
  stamp := clock_timestamp();
  if exists (select 1 from public.profiles where id = auth.uid() and location_consent_version = 2 and location_consent_at is not null) then
    insert into public.employee_location_points(employee_id,attendance_id,lat,lng,accuracy_m,captured_at,source,device_type,point_kind)
      values(auth.uid(),p_attendance_id,p_lat,p_lng,p_accuracy_m,stamp,p_source,p_device_type,'clock_out');
  end if;
  update public.attendance set clock_out_at = stamp, clock_out_lat = p_lat, clock_out_lng = p_lng
    where id = p_attendance_id;
  return public.attendance_context();
end $$;

revoke all on function public.clock_in(double precision,double precision,text,double precision,timestamptz,text),
  public.clock_out(uuid,double precision,double precision,text,double precision,timestamptz,text) from public, anon, authenticated;
grant execute on function public.clock_in(double precision,double precision,text,double precision,timestamptz,text),
  public.clock_out(uuid,double precision,double precision,text,double precision,timestamptz,text) to authenticated;

-- Re-evaluate preserved legacy rows and compute distance once for all consumers.
create function reporting_private.location_route_steps(p_attendance_id uuid)
returns table(point public.employee_location_points, accepted boolean, break_before boolean, is_heartbeat boolean, step_m double precision)
language plpgsql stable set search_path = '' as $$
declare row_data record; previous public.employee_location_points; anchor public.employee_location_points;
  elapsed double precision; delta double precision;
begin
  for row_data in
    select p as sample, lead(p) over capture_order as following
    from public.employee_location_points p where p.attendance_id = p_attendance_id
    window capture_order as (order by p.captured_at,
      case p.point_kind when 'clock_in' then 0 when 'clock_out' then 2 else 1 end,p.id)
    order by p.captured_at,case p.point_kind when 'clock_in' then 0 when 'clock_out' then 2 else 1 end,p.id
  loop
    point := row_data.sample;
    accepted := not point.low_accuracy;
    break_before := point.gap_before;
    is_heartbeat := point.heartbeat;
    step_m := 0;
    if accepted and previous.id is not null then
      elapsed := extract(epoch from point.captured_at - previous.captured_at);
      delta := reporting_private.location_step_m(previous.lat,previous.lng,point.lat,point.lng);
      if delta > greatest(point.accuracy_m,previous.accuracy_m) and delta > 50*elapsed then
        -- A confirmed jump resets the route without inventing distance across it.
        if point.point_kind = 'sample' and point.gap_before then
          break_before := true;
        elsif coalesce(not (row_data.following).low_accuracy and
          (row_data.following).captured_at > point.captured_at and
          (row_data.following).captured_at <= point.captured_at + interval '60 seconds' and
          reporting_private.location_step_m(point.lat,point.lng,(row_data.following).lat,(row_data.following).lng)
            <= greatest(30,2*point.accuracy_m,2*(row_data.following).accuracy_m), false) then
          break_before := true;
        else
          accepted := false;
        end if;
      end if;
      break_before := break_before or elapsed > 300;
      if accepted and point.point_kind = 'legacy' and not break_before
        and delta <= greatest(30,2*point.accuracy_m) then
        is_heartbeat := elapsed >= 60;
        accepted := is_heartbeat;
      end if;
    end if;
    if accepted then
      previous := point;
      if break_before then anchor := null; end if;
      if not is_heartbeat then
        if anchor.id is not null then
          delta := reporting_private.location_step_m(anchor.lat,anchor.lng,point.lat,point.lng);
          if delta > greatest(anchor.accuracy_m,point.accuracy_m) then step_m := delta; end if;
        end if;
        anchor := point;
      end if;
    end if;
    return next;
  end loop;
end $$;

create function reporting_private.location_route_quality(p_attendance_id uuid,p_include_points boolean) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'distance_meters',coalesce(sum(step_m),0),
    'low_accuracy_count',count(*) filter (where (point).low_accuracy),
    'point_count',count(*),
    'average_accuracy_m',avg((point).accuracy_m),
    'device_types',coalesce(jsonb_agg(distinct case when (point).device_type <> 'unknown' then (point).device_type
      when (point).source = 'web' then 'browser' else 'unknown' end),'[]'::jsonb),
    'points',coalesce(jsonb_agg((to_jsonb(point)-'confirmation') || jsonb_build_object(
      'accepted',accepted,'gap_before',break_before,'heartbeat',is_heartbeat)
      order by (point).captured_at,case (point).point_kind when 'clock_in' then 0 when 'clock_out' then 2 else 1 end,(point).id)
      filter (where p_include_points),'[]'::jsonb)
  ) from reporting_private.location_route_steps(p_attendance_id);
$$;

create function public.shift_location_quality(p_attendance_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'An active owner account is required.' using errcode = '42501'; end if;
  return reporting_private.location_route_quality(p_attendance_id,true) || jsonb_build_object('server_time',clock_timestamp());
end $$;
revoke all on function public.shift_location_quality(uuid) from public, anon, authenticated;
grant execute on function public.shift_location_quality(uuid) to authenticated;
revoke all on function reporting_private.location_step_m(double precision,double precision,double precision,double precision),
  reporting_private.location_route_steps(uuid), reporting_private.location_route_quality(uuid,boolean)
  from public, anon, authenticated;

-- Preserve the existing report and enrich each distinct shift once, including overnight shifts.
alter function public.owner_reports(date,date,uuid) rename to owner_reports_base;
alter function public.owner_reports_base(date,date,uuid) set schema reporting_private;
revoke all on function reporting_private.owner_reports_base(date,date,uuid) from public, anon, authenticated;
create function public.owner_reports(p_start_date date,p_end_date date,p_employee_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare report jsonb; days jsonb;
begin
  report := reporting_private.owner_reports_base(p_start_date,p_end_date,p_employee_id);
  if p_employee_id is null then return report; end if;
  with report_days as materialized (
    select day, day_index from jsonb_array_elements(report#>'{employee_report,days}') with ordinality d(day,day_index)
  ), shifts as materialized (
    select distinct (shift->>'id')::uuid as id from report_days cross join lateral jsonb_array_elements(day->'shifts') s(shift)
  ), quality as materialized (
    select id, reporting_private.location_route_quality(id,false)-'points' as stats from shifts
  )
  select coalesce(jsonb_agg(jsonb_set(day,'{shifts}',(select coalesce(jsonb_agg(
      shift || jsonb_build_object('route_quality',q.stats) order by shift_index),'[]'::jsonb)
    from jsonb_array_elements(day->'shifts') with ordinality s(shift,shift_index)
    join quality q on q.id = (shift->>'id')::uuid)) order by day_index),'[]'::jsonb) into days from report_days;
  return jsonb_set(report,'{employee_report,days}',days);
end $$;
revoke all on function public.owner_reports(date,date,uuid) from public, anon, authenticated;
grant execute on function public.owner_reports(date,date,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
