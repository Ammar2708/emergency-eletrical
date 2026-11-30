begin;

create table public.company_settings (
  id boolean primary key default true check (id),
  expected_start_time time not null default '08:00' check (expected_start_time < time '24:00' and extract(second from expected_start_time) = 0),
  grace_minutes integer not null default 0 check (grace_minutes between 0 and 1440),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index company_settings_updated_by_idx on public.company_settings(updated_by);
create index tasks_completed_report_idx on public.tasks(assigned_to, completed_at) where status = 'completed';
insert into public.company_settings(id) values(true);
alter table public.company_settings enable row level security;
revoke all on public.company_settings from public, anon, authenticated;
grant select on public.company_settings to authenticated;
grant update(expected_start_time, grace_minutes) on public.company_settings to authenticated;
create policy company_settings_read_owner on public.company_settings for select to authenticated using(public.is_owner());
create policy company_settings_update_owner on public.company_settings for update to authenticated using(public.is_owner()) with check(public.is_owner());

create function public.stamp_company_settings() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := clock_timestamp(); new.updated_by := auth.uid();
  return new;
end $$;
revoke all on function public.stamp_company_settings() from public, anon, authenticated;
create trigger company_settings_stamp before update of expected_start_time,grace_minutes on public.company_settings for each row execute function public.stamp_company_settings();

-- Internal rollup: not exposed through PostgREST and not executable by API roles.
-- Only guarded public entry points can choose an employee or the server snapshot time.
create schema if not exists reporting_private;
revoke all on schema reporting_private from public, anon, authenticated;
create function reporting_private.validate_dates(p_start date, p_end date) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 365 then
    raise exception 'Choose a valid date range of up to 366 days.' using errcode = '22023';
  end if;
end $$;

create function reporting_private.daily_attendance(p_employee uuid, p_start date, p_end date, p_as_of timestamptz)
returns table(work_date date, first_clock_in timestamptz, last_clock_out timestamptz, total_seconds double precision,
  has_open_shift boolean, shift_count integer, is_late boolean, shifts jsonb)
language sql stable security invoker set search_path = '' as $$
  with days as (
    select p_start + n as work_date,
      (p_start + n)::timestamp at time zone 'Asia/Dubai' as day_start,
      (p_start + n + 1)::timestamp at time zone 'Asia/Dubai' as day_end
    from generate_series(0,p_end-p_start) n
  )
  select d.work_date, min(a.clock_in_at), max(a.clock_out_at) filter(where a.clock_out_at <= p_as_of),
    coalesce(sum(extract(epoch from least(coalesce(a.clock_out_at,p_as_of),p_as_of,d.day_end) - greatest(a.clock_in_at,d.day_start))) filter(where a.id is not null),0)::double precision,
    coalesce(bool_or(a.clock_out_at is null or a.clock_out_at > p_as_of) filter(where a.id is not null),false), count(a.id)::integer,
    case when count(a.id) = 0 then null else
      min(a.clock_in_at) > ((d.work_date + s.expected_start_time) at time zone 'Asia/Dubai') + make_interval(mins => s.grace_minutes)
    end,
    coalesce(jsonb_agg(jsonb_build_object(
      'id',a.id,'clock_in_at',a.clock_in_at,'clock_out_at',case when a.clock_out_at <= p_as_of then a.clock_out_at else null end,
      'clock_in_lat',a.clock_in_lat,'clock_in_lng',a.clock_in_lng,'clock_out_lat',a.clock_out_lat,'clock_out_lng',a.clock_out_lng,
      'seconds',extract(epoch from least(coalesce(a.clock_out_at,p_as_of),p_as_of,d.day_end) - greatest(a.clock_in_at,d.day_start)),
      'carried_in',a.clock_in_at < d.day_start,'continues_next_day',coalesce(a.clock_out_at,p_as_of) > d.day_end
    ) order by a.clock_in_at,a.id) filter(where a.id is not null),'[]'::jsonb)
  from days d cross join public.company_settings s
  left join public.attendance a on a.employee_id = p_employee and a.clock_in_at < least(d.day_end,p_as_of)
    and coalesce(a.clock_out_at,p_as_of) > d.day_start
  group by d.work_date,s.expected_start_time,s.grace_minutes
  order by d.work_date;
$$;
revoke all on function reporting_private.validate_dates(date,date), reporting_private.daily_attendance(uuid,date,date,timestamptz) from public, anon, authenticated;

create function public.owner_reports(p_start_date date, p_end_date date, p_employee_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  stamp timestamptz := clock_timestamp(); range_start timestamptz; range_end timestamptz;
  settings jsonb; staff jsonb; summaries jsonb; detail jsonb := null; days jsonb; completed jsonb; person jsonb; total jsonb;
begin
  if not public.is_owner() then raise exception 'An active owner account is required.' using errcode = '42501'; end if;
  perform reporting_private.validate_dates(p_start_date,p_end_date);
  range_start := p_start_date::timestamp at time zone 'Asia/Dubai';
  range_end := (p_end_date + 1)::timestamp at time zone 'Asia/Dubai';
  select jsonb_build_object('expected_start_time',s.expected_start_time,'grace_minutes',s.grace_minutes,'updated_at',s.updated_at)
    into settings from public.company_settings s where id;
  if settings is null then raise exception 'Company settings are missing.' using errcode = '55000'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'full_name',full_name,'phone',phone,'email',email,'active',active)
    order by full_name nulls last,id),'[]'::jsonb) into staff from public.profiles where role = 'employee';
  select coalesce(jsonb_agg(jsonb_build_object('employee_id',p.id,'full_name',p.full_name,'active',p.active,
    'days_worked',d.days_worked,'total_seconds',d.total_seconds,'late_days',d.late_days,'has_open_shift',d.has_open_shift,'tasks_completed',t.count)
    order by p.full_name nulls last,p.id),'[]'::jsonb) into summaries
  from public.profiles p
  cross join lateral(select count(*) filter(where shift_count > 0) as days_worked,coalesce(sum(total_seconds),0) as total_seconds,
    count(*) filter(where is_late) as late_days,coalesce(bool_or(has_open_shift),false) as has_open_shift
    from reporting_private.daily_attendance(p.id,p_start_date,p_end_date,stamp)) d
  cross join lateral(select count(*) from public.tasks t where t.assigned_to = p.id and t.status = 'completed'
    and t.completed_at >= range_start and t.completed_at < range_end and t.completed_at <= stamp) t
  where p.role = 'employee';
  if p_employee_id is not null then
    select jsonb_build_object('id',id,'full_name',full_name,'phone',phone,'email',email,'active',active) into person
      from public.profiles where id = p_employee_id and role = 'employee';
    if person is null then raise exception 'The employee was not found.' using errcode = '22023'; end if;
    select coalesce(jsonb_agg(to_jsonb(d) order by work_date),'[]'::jsonb) into days
      from reporting_private.daily_attendance(p_employee_id,p_start_date,p_end_date,stamp) d;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'completed_at',completed_at) order by completed_at,id),'[]'::jsonb) into completed
      from public.tasks where assigned_to = p_employee_id and status = 'completed' and completed_at >= range_start and completed_at < range_end and completed_at <= stamp;
    select e into total from jsonb_array_elements(summaries) e where e->>'employee_id' = p_employee_id::text;
    detail := jsonb_build_object('employee',person,'days',days,'totals',total,'completed_tasks',completed);
  end if;
  return jsonb_build_object('server_time',stamp,'time_zone','Asia/Dubai','start_date',p_start_date,'end_date',p_end_date,
    'settings',settings,'employees',staff,'summaries',summaries,'employee_report',detail);
end $$;

-- No employee ID argument, settings, late flags, task details or locations are exposed here.
create function public.my_hours_report(p_start_date date, p_end_date date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare stamp timestamptz := clock_timestamp(); days jsonb; total jsonb;
begin
  if not public.is_active_employee() then raise exception 'An active employee account is required.' using errcode = '42501'; end if;
  perform reporting_private.validate_dates(p_start_date,p_end_date);
  select coalesce(jsonb_agg(jsonb_build_object('work_date',work_date,'first_clock_in',first_clock_in,'last_clock_out',last_clock_out,
    'total_seconds',total_seconds,'has_open_shift',has_open_shift,'shift_count',shift_count) order by work_date),'[]'::jsonb),
    jsonb_build_object('days_worked',count(*) filter(where shift_count > 0),'total_seconds',coalesce(sum(total_seconds),0),'has_open_shift',coalesce(bool_or(has_open_shift),false))
    into days,total from reporting_private.daily_attendance(auth.uid(),p_start_date,p_end_date,stamp);
  return jsonb_build_object('employee_id',auth.uid(),'server_time',stamp,'time_zone','Asia/Dubai','start_date',p_start_date,'end_date',p_end_date,'days',days,'totals',total);
end $$;
revoke all on function public.owner_reports(date,date,uuid), public.my_hours_report(date,date) from public, anon, authenticated;
grant execute on function public.owner_reports(date,date,uuid), public.my_hours_report(date,date) to authenticated;
notify pgrst, 'reload schema';
commit;
