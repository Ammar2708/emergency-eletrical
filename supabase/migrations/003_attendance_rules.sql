begin;

alter table public.profiles add column location_consent_at timestamptz;

-- Resolve existing duplicate open shifts explicitly rather than inventing history.
do $$ begin
  if exists (select 1 from public.attendance where clock_out_at is null group by employee_id having count(*) > 1) then
    raise exception 'Duplicate open attendance rows exist. Resolve these shifts before applying 003_attendance_rules.sql.';
  end if;
end $$;
create unique index attendance_one_open_per_employee on public.attendance(employee_id) where clock_out_at is null;

create function public.guard_attendance_times() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Dashboard migrations and service administration can preserve historical data.
  if current_user in ('postgres', 'supabase_admin', 'service_role') or
    exists (select 1 from pg_catalog.pg_roles where rolname = current_user and rolbypassrls) then
    return new;
  end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'employee' and active and location_consent_at is not null) then
    raise exception 'An active employee must accept location consent first.' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.clock_out_at is not null or new.clock_out_lat is not null or new.clock_out_lng is not null then
      raise exception 'A new shift must be open.' using errcode = '22023';
    end if;
    new.clock_in_at := clock_timestamp();
  else
    if (new.id, new.employee_id, new.clock_in_at, new.clock_in_lat, new.clock_in_lng) is distinct from
       (old.id, old.employee_id, old.clock_in_at, old.clock_in_lat, old.clock_in_lng) or old.clock_out_at is not null then
      raise exception 'Attendance history cannot be changed or reopened.' using errcode = '42501';
    end if;
    if new.clock_out_at is null or new.clock_out_lat is null or new.clock_out_lng is null then
      raise exception 'Clock-out requires a current location.' using errcode = '22023';
    end if;
    new.clock_out_at := clock_timestamp();
  end if;
  return new;
end $$;
revoke all on function public.guard_attendance_times() from public, anon, authenticated;
create trigger attendance_server_times before insert or update on public.attendance
for each row execute function public.guard_attendance_times();

revoke insert on public.attendance from authenticated;
grant insert(employee_id, clock_in_lat, clock_in_lng) on public.attendance to authenticated;
revoke update(clock_in_at, clock_in_lat, clock_in_lng) on public.attendance from authenticated;

create function public.guard_tracking_shift() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('postgres', 'supabase_admin', 'service_role') or
    exists (select 1 from pg_catalog.pg_roles where rolname = current_user and rolbypassrls) then
    return new;
  end if;
  if new.employee_id <> auth.uid() or not exists
    (select 1 from public.profiles where id = auth.uid() and active and role = 'employee' and location_consent_at is not null) then
    raise exception 'Location updates require your active employee account and consent.' using errcode = '42501';
  end if;
  -- Serialize against clock-out: an in-flight GPS sample cannot write after it.
  perform 1 from public.attendance where employee_id = auth.uid() and clock_out_at is null for update;
  if not found then
    raise exception 'Location updates require an open shift.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_tracking_shift() from public, anon, authenticated;
create trigger employee_locations_require_shift before insert or update on public.employee_locations
for each row execute function public.guard_tracking_shift();

-- This is the only employee-facing way to write consent; the timestamp is never supplied by the phone.
create function public.accept_location_consent() returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare accepted timestamptz;
begin
  update public.profiles set location_consent_at = coalesce(location_consent_at, clock_timestamp())
  where id = auth.uid() and role = 'employee' and active
  returning location_consent_at into accepted;
  if accepted is null then raise exception 'An active employee account is required.' using errcode = '42501'; end if;
  return accepted;
end $$;

-- All company-day boundaries use Asia/Dubai, including overnight shifts.
create function public.attendance_context() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare stamp timestamptz := clock_timestamp(); day_start timestamptz; result jsonb;
begin
  if not public.is_active_employee() then raise exception 'An active employee account is required.' using errcode = '42501'; end if;
  day_start := date_trunc('day', stamp at time zone 'Asia/Dubai') at time zone 'Asia/Dubai';
  select jsonb_build_object(
    'server_time', stamp, 'day_start', day_start, 'day_end', day_start + interval '1 day',
    'full_name', p.full_name, 'location_consent_at', p.location_consent_at,
    'open_shift', (select to_jsonb(a) from public.attendance a where a.employee_id = auth.uid() and a.clock_out_at is null),
    'first_clock_in_today', (select min(a.clock_in_at) from public.attendance a where a.employee_id = auth.uid() and a.clock_in_at >= day_start and a.clock_in_at < day_start + interval '1 day'),
    'total_today_seconds', (select coalesce(sum(extract(epoch from (least(coalesce(a.clock_out_at, stamp), stamp) - greatest(a.clock_in_at, day_start)))), 0)
      from public.attendance a where a.employee_id = auth.uid() and a.clock_in_at <= stamp and coalesce(a.clock_out_at, stamp) > day_start)
  ) into result from public.profiles p where p.id = auth.uid();
  return result;
end $$;

create function public.clock_in(p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.attendance(employee_id, clock_in_lat, clock_in_lng) values(auth.uid(), p_lat, p_lng);
  insert into public.employee_locations(employee_id, lat, lng) values(auth.uid(), p_lat, p_lng)
  on conflict(employee_id) do update set lat = excluded.lat, lng = excluded.lng;
  return public.attendance_context();
end $$;

create function public.clock_out(p_attendance_id uuid, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security invoker set search_path = '' as $$
begin
  update public.attendance set clock_out_at = clock_timestamp(), clock_out_lat = p_lat, clock_out_lng = p_lng
  where id = p_attendance_id and employee_id = auth.uid() and clock_out_at is null;
  if not found then raise exception 'This shift is already closed. Refresh your attendance.' using errcode = '22023'; end if;
  return public.attendance_context();
end $$;

create function public.record_employee_location(p_lat double precision, p_lng double precision) returns void
language sql security invoker set search_path = '' as $$
  insert into public.employee_locations(employee_id, lat, lng) values(auth.uid(), p_lat, p_lng)
  on conflict(employee_id) do update set lat = excluded.lat, lng = excluded.lng;
$$;

create function public.owner_attendance_context() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare stamp timestamptz := clock_timestamp(); day_start timestamptz; result jsonb;
begin
  if not public.is_owner() then raise exception 'An active owner account is required.' using errcode = '42501'; end if;
  day_start := date_trunc('day', stamp at time zone 'Asia/Dubai') at time zone 'Asia/Dubai';
  select jsonb_build_object('server_time', stamp, 'employees', coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'clock_in_at', a.clock_in_at,
    'lat', coalesce(l.lat, a.clock_in_lat), 'lng', coalesce(l.lng, a.clock_in_lng),
    'location_updated_at', coalesce(l.updated_at, a.clock_in_at),
    'has_worked_today', exists(select 1 from public.attendance t where t.employee_id = p.id and t.clock_in_at <= stamp and coalesce(t.clock_out_at, stamp) > day_start)
  ) order by p.full_name), '[]'::jsonb)) into result
  from public.profiles p left join public.attendance a on a.employee_id = p.id and a.clock_out_at is null
  left join public.employee_locations l on l.employee_id = p.id and l.updated_at >= a.clock_in_at
  where p.role = 'employee' and p.active;
  return result;
end $$;

revoke all on function public.accept_location_consent(), public.attendance_context(), public.clock_in(double precision, double precision),
  public.clock_out(uuid, double precision, double precision), public.record_employee_location(double precision, double precision), public.owner_attendance_context() from public, anon, authenticated;
grant execute on function public.accept_location_consent(), public.attendance_context(), public.clock_in(double precision, double precision),
  public.clock_out(uuid, double precision, double precision), public.record_employee_location(double precision, double precision), public.owner_attendance_context() to authenticated;

-- Only authorized SELECT rows are delivered by Realtime; RLS remains enabled.
do $$ declare tab text; begin
  if not exists(select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach tab in array array['attendance', 'employee_locations', 'profiles'] loop
    if not exists(select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tab) then
      execute format('alter publication supabase_realtime add table public.%I', tab);
    end if;
  end loop;
end $$;
commit;
