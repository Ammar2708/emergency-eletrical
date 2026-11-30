begin;

alter table public.profiles add column location_consent_version integer not null default 1 check (location_consent_version > 0);
alter table public.company_settings add column location_retention_days integer not null default 90 check (location_retention_days > 0);
alter table public.employee_locations add column captured_at timestamptz;
alter table public.employee_locations add column attendance_id uuid references public.attendance(id) on delete set null;

create table public.employee_location_points (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  attendance_id uuid not null references public.attendance(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m double precision check (accuracy_m >= 0 and accuracy_m < 'Infinity'::double precision),
  captured_at timestamptz not null check (isfinite(captured_at)),
  recorded_at timestamptz not null default now(),
  source text not null check (source in ('native', 'web')),
  gap_before boolean not null default false,
  address text
);
create index employee_location_points_attendance_time on public.employee_location_points(attendance_id, recorded_at);
create index employee_location_points_employee_time on public.employee_location_points(employee_id, recorded_at);
create index employee_location_points_capture_time on public.employee_location_points(attendance_id, captured_at);
create index employee_location_points_retention on public.employee_location_points(captured_at);

alter table public.employee_location_points enable row level security;
revoke all on public.employee_location_points from public, anon, authenticated, service_role;
grant select on public.employee_location_points to authenticated;
grant insert(id, employee_id, attendance_id, lat, lng, accuracy_m, captured_at, source, gap_before)
  on public.employee_location_points to authenticated;

create policy location_points_owner_read on public.employee_location_points
  for select to authenticated using ((select public.is_owner()));
create policy location_points_open_shift_insert on public.employee_location_points
  for insert to authenticated with check (
    employee_id = (select auth.uid()) and (select public.is_active_employee()) and exists (
      select 1 from public.attendance a
      where a.id = attendance_id and a.employee_id = (select auth.uid()) and a.clock_out_at is null
    )
  );

create function reporting_private.guard_location_point() returns trigger
language plpgsql security definer set search_path = '' as $$
declare started_at timestamptz;
begin
  if new.employee_id is distinct from auth.uid() or not public.is_active_employee() or not exists (
    select 1 from public.profiles where id = auth.uid() and location_consent_version = 2
  ) then
    raise exception 'Current employee location consent is required.' using errcode = '42501';
  end if;
  -- Serialize points with each other and with clock-out, including dashboard writes.
  select clock_in_at into started_at from public.attendance
    where id = new.attendance_id and employee_id = new.employee_id and clock_out_at is null for update;
  if not found then raise exception 'Location points require your open shift.' using errcode = '42501'; end if;
  if new.captured_at < started_at - interval '30 seconds' or new.captured_at > clock_timestamp() + interval '30 seconds' then
    raise exception 'Capture time is outside the shift.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.employee_location_points p
    where p.attendance_id = new.attendance_id and p.lat = new.lat and p.lng = new.lng
      and p.captured_at between new.captured_at - interval '10 seconds' and new.captured_at + interval '10 seconds'
  ) then
    raise exception 'Duplicate location point within ten seconds.' using errcode = '23505';
  end if;
  return new;
end $$;
revoke all on function reporting_private.guard_location_point() from public, anon, authenticated;
create trigger location_point_validate before insert on public.employee_location_points
  for each row execute function reporting_private.guard_location_point();

create function reporting_private.update_latest_location() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.employee_locations as latest(employee_id, lat, lng, captured_at, attendance_id)
    values(new.employee_id, new.lat, new.lng, new.captured_at, new.attendance_id)
  on conflict(employee_id) do update set lat = excluded.lat, lng = excluded.lng,
    captured_at = excluded.captured_at, attendance_id = excluded.attendance_id
    where latest.attendance_id is distinct from excluded.attendance_id or latest.captured_at <= excluded.captured_at;
  return new;
end $$;
revoke all on function reporting_private.update_latest_location() from public, anon, authenticated;
create trigger location_point_latest after insert on public.employee_location_points
  for each row execute function reporting_private.update_latest_location();

revoke insert, update on public.employee_locations from authenticated;
revoke update(lat, lng, updated_at) on public.employee_locations from authenticated;
drop function public.record_employee_location(double precision, double precision);

create function public.require_current_clock_in_consent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and not exists (
    select 1 from public.profiles where id = auth.uid() and location_consent_version = 2 and location_consent_at is not null
  ) then
    raise exception 'Current employee location consent is required.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.require_current_clock_in_consent() from public, anon, authenticated;
create trigger attendance_current_consent before insert on public.attendance
  for each row execute function public.require_current_clock_in_consent();

create or replace function public.accept_location_consent() returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare accepted timestamptz;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode = '42501'; end if;
  update public.profiles set
    location_consent_at = case when location_consent_version = 2 then coalesce(location_consent_at, clock_timestamp()) else clock_timestamp() end,
    location_consent_version = 2
  where id = auth.uid() returning location_consent_at into accepted;
  return accepted;
end $$;

create or replace function public.attendance_context() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare stamp timestamptz := clock_timestamp(); day_start timestamptz; result jsonb;
begin
  if not public.is_active_employee() then raise exception 'An active employee account is required.' using errcode = '42501'; end if;
  day_start := date_trunc('day', stamp at time zone 'Asia/Dubai') at time zone 'Asia/Dubai';
  select jsonb_build_object(
    'server_time', stamp, 'day_start', day_start, 'day_end', day_start + interval '1 day',
    'full_name', p.full_name, 'location_consent_at', p.location_consent_at, 'location_consent_version', p.location_consent_version,
    'open_shift', (select to_jsonb(a) from public.attendance a where a.employee_id = auth.uid() and a.clock_out_at is null),
    'first_clock_in_today', (select min(a.clock_in_at) from public.attendance a where a.employee_id = auth.uid() and a.clock_in_at >= day_start and a.clock_in_at < day_start + interval '1 day'),
    'total_today_seconds', (select coalesce(sum(extract(epoch from (least(coalesce(a.clock_out_at, stamp), stamp) - greatest(a.clock_in_at, day_start)))), 0)
      from public.attendance a where a.employee_id = auth.uid() and a.clock_in_at <= stamp and coalesce(a.clock_out_at, stamp) > day_start)
  ) into result from public.profiles p where p.id = auth.uid();
  return result;
end $$;

drop function public.clock_in(double precision, double precision);
create function public.clock_in(p_lat double precision, p_lng double precision, p_source text,
  p_accuracy_m double precision, p_captured_at timestamptz) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare shift_id uuid; started_at timestamptz;
begin
  insert into public.attendance(employee_id, clock_in_lat, clock_in_lng) values(auth.uid(), p_lat, p_lng)
    returning id, clock_in_at into shift_id, started_at;
  insert into public.employee_location_points(employee_id, attendance_id, lat, lng, accuracy_m, captured_at, source)
    values(auth.uid(), shift_id, p_lat, p_lng, p_accuracy_m,
      case when p_captured_at between started_at - interval '30 seconds' and clock_timestamp() + interval '30 seconds'
        then p_captured_at else started_at end, p_source);
  return public.attendance_context();
end $$;

drop function public.clock_out(uuid, double precision, double precision);
create function public.clock_out(p_attendance_id uuid, p_lat double precision, p_lng double precision,
  p_source text, p_accuracy_m double precision, p_captured_at timestamptz) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare started_at timestamptz;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode = '42501'; end if;
  select clock_in_at into started_at from public.attendance
    where id = p_attendance_id and employee_id = auth.uid() and clock_out_at is null for update;
  if not found then raise exception 'This shift is already closed. Refresh your attendance.' using errcode = '22023'; end if;
  if exists(select 1 from public.profiles where id = auth.uid() and location_consent_version = 2) then
    begin
      insert into public.employee_location_points(employee_id, attendance_id, lat, lng, accuracy_m, captured_at, source)
        values(auth.uid(), p_attendance_id, p_lat, p_lng, p_accuracy_m,
          case when p_captured_at between started_at - interval '30 seconds' and clock_timestamp() + interval '30 seconds'
            then p_captured_at else clock_timestamp() end, p_source);
    exception when unique_violation then
      -- The attendance row still preserves the closing coordinates for a short shift.
      null;
    end;
  end if;
  update public.attendance set clock_out_at = clock_timestamp(), clock_out_lat = p_lat, clock_out_lng = p_lng
    where id = p_attendance_id;
  return public.attendance_context();
end $$;

revoke all on function public.clock_in(double precision, double precision, text, double precision, timestamptz),
  public.clock_out(uuid, double precision, double precision, text, double precision, timestamptz) from public, anon, authenticated;
grant execute on function public.clock_in(double precision, double precision, text, double precision, timestamptz),
  public.clock_out(uuid, double precision, double precision, text, double precision, timestamptz) to authenticated;

create or replace function public.owner_attendance_context() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare stamp timestamptz := clock_timestamp(); day_start timestamptz; result jsonb;
begin
  if not public.is_owner() then raise exception 'An active owner account is required.' using errcode = '42501'; end if;
  day_start := date_trunc('day', stamp at time zone 'Asia/Dubai') at time zone 'Asia/Dubai';
  select jsonb_build_object('server_time', stamp, 'employees', coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'attendance_id', a.id, 'clock_in_at', a.clock_in_at,
    'lat', coalesce(l.lat, a.clock_in_lat), 'lng', coalesce(l.lng, a.clock_in_lng),
    'location_updated_at', coalesce(l.captured_at, l.updated_at, a.clock_in_at),
    'has_worked_today', exists(select 1 from public.attendance t where t.employee_id = p.id and t.clock_in_at <= stamp and coalesce(t.clock_out_at, stamp) > day_start)
  ) order by p.full_name), '[]'::jsonb)) into result
  from public.profiles p left join public.attendance a on a.employee_id = p.id and a.clock_out_at is null
  left join public.employee_locations l on l.employee_id = p.id
    and (l.attendance_id = a.id or (l.attendance_id is null and l.updated_at >= a.clock_in_at))
  where p.role = 'employee' and p.active;
  return result;
end $$;

alter publication supabase_realtime add table public.employee_location_points;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
create function reporting_private.purge_expired_location_points() returns void
language sql security definer set search_path = '' as $$
  delete from public.employee_location_points where captured_at < now() - make_interval(days =>
    (select location_retention_days from public.company_settings));
$$;
revoke all on function reporting_private.purge_expired_location_points() from public, anon, authenticated;
select cron.schedule('purge-expired-employee-location-points', '20 2 * * *',
  'select reporting_private.purge_expired_location_points()');

notify pgrst, 'reload schema';
commit;
