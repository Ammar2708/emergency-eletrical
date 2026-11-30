-- Single SQL Editor statement. Fixtures, settings edits and claims roll back together.
do $$
declare
  owner_id uuid := gen_random_uuid(); employee uuid := gen_random_uuid(); colleague uuid := gen_random_uuid(); disabled uuid := gen_random_uuid();
  base_day date := (clock_timestamp() at time zone 'Asia/Dubai')::date - 2;
  base_time timestamptz; as_of timestamptz; report jsonb; hours jsonb; day_row record; denied boolean;
  task_id uuid; path text; settings_before jsonb; before_time timestamptz;
begin
  select to_jsonb(s) into settings_before from public.company_settings s;
  base_time := base_day::timestamp at time zone 'Asia/Dubai';
  as_of := base_time + interval '1 day 10 hours';
  begin
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{}',true);
    insert into auth.users(id) values(owner_id),(employee),(colleague),(disabled);
    insert into public.profiles(id,role,full_name,active) values(owner_id,'owner','Report Owner',true),(employee,'employee','Report A',true),(colleague,'employee','Report B',true),(disabled,'employee','Report Disabled',false);
    update public.company_settings set expected_start_time='08:00', grace_minutes=10;
    insert into public.attendance(employee_id,clock_in_at,clock_in_lat,clock_in_lng,clock_out_at,clock_out_lat,clock_out_lng) values
      (employee,base_time+interval '8 hours',25,55,base_time+interval '12 hours',25.1,55.1),
      (employee,base_time+interval '13 hours',25,55,base_time+interval '17 hours',25.1,55.1),
      (employee,base_time+interval '23 hours',25,55,base_time+interval '1 day 1 hour',25.1,55.1),
      (employee,base_time+interval '1 day 8 hours 11 minutes',25,55,null,null,null),
      (colleague,base_time+interval '8 hours 10 minutes 1 second',25,55,base_time+interval '9 hours',25.1,55.1),
      (colleague,base_time+interval '1 day 8 hours 10 minutes',25,55,base_time+interval '1 day 10 hours',25.1,55.1);
    select * into day_row from reporting_private.daily_attendance(employee,base_day,base_day+2,as_of) where work_date=base_day;
    if day_row.total_seconds <> 32400 or day_row.first_clock_in <> base_time+interval '8 hours' or day_row.last_clock_out <> base_time+interval '1 day 1 hour' or day_row.shift_count <> 3 or day_row.is_late then raise exception 'FAIL: several shifts and overnight work must total nine hours on first Dubai day'; end if;
    select * into day_row from reporting_private.daily_attendance(employee,base_day,base_day+2,as_of) where work_date=base_day+1;
    if day_row.total_seconds <> 10140 or not day_row.has_open_shift or day_row.is_late or day_row.shift_count <> 2 then raise exception 'FAIL: overnight carry plus open shift must clip to server snapshot (2h49m)'; end if;
    select * into day_row from reporting_private.daily_attendance(employee,base_day,base_day+2,as_of) where work_date=base_day+2;
    if day_row.total_seconds <> 0 or day_row.shift_count <> 0 or day_row.is_late is not null then raise exception 'FAIL: future/no-attendance days must have zero hours and no late flag'; end if;
    select * into day_row from reporting_private.daily_attendance(colleague,base_day,base_day+1,as_of) where work_date=base_day;
    if not day_row.is_late then raise exception 'FAIL: clock-in one second after grace must be late'; end if;
    select * into day_row from reporting_private.daily_attendance(colleague,base_day,base_day+1,as_of) where work_date=base_day+1;
    if day_row.is_late then raise exception 'FAIL: exactly on grace threshold must be on time'; end if;

    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
    set local role authenticated;
    if not exists(select 1 from public.company_settings) then raise exception 'FAIL: owner must read settings'; end if;
    before_time := clock_timestamp();
    update public.company_settings set grace_minutes=10;
    if not exists(select 1 from public.company_settings where updated_by=owner_id and updated_at between before_time and clock_timestamp()) then raise exception 'FAIL: settings audit fields must use server identity/time'; end if;
    denied := false;
    begin update public.company_settings set grace_minutes=-1; exception when check_violation then denied:=true; end;
    if not denied then raise exception 'FAIL: negative grace must be rejected'; end if;
    insert into public.tasks(title,assigned_to) values('Report completed task',employee) returning id into task_id;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'role','authenticated')::text,true);
    update public.tasks set status='in_progress' where id=task_id;
    path := employee::text||'/'||task_id::text||'/before-report.jpg';
    insert into storage.objects(bucket_id,name,metadata) values('task-photos',path,'{"mimetype":"image/jpeg","size":1024}');
    perform public.register_task_photo(task_id,'before',path);
    path := employee::text||'/'||task_id::text||'/after-report.jpg';
    insert into storage.objects(bucket_id,name,metadata) values('task-photos',path,'{"mimetype":"image/jpeg","size":1024}');
    perform public.register_task_photo(task_id,'after',path);
    update public.tasks set status='completed' where id=task_id;

    if exists(select 1 from public.company_settings) then raise exception 'FAIL: employee can read owner-only settings'; end if;
    update public.company_settings set grace_minutes=100;
    if found then raise exception 'FAIL: employee can change settings'; end if;
    denied := false;
    begin perform public.owner_reports(base_day,base_day+2,colleague); exception when insufficient_privilege then denied:=true; end;
    if not denied then raise exception 'FAIL: employee can use owner reports'; end if;
    denied := false;
    begin perform reporting_private.daily_attendance(colleague,base_day,base_day+2,as_of); exception when insufficient_privilege then denied:=true; end;
    if not denied then raise exception 'FAIL: employee can access private rollup or spoof server snapshot'; end if;
    hours := public.my_hours_report(base_day,base_day+2);
    if hours->>'employee_id' <> employee::text or jsonb_array_length(hours->'days') <> 3 or hours ? 'settings' or hours ? 'employees' or hours ? 'summaries' or (hours->'days'->0) ? 'shifts' or (hours->'days'->0) ? 'is_late' then raise exception 'FAIL: employee hours payload must contain only their own read-only hours'; end if;
    denied := false;
    begin perform public.my_hours_report(base_day+1,base_day); exception when invalid_parameter_value then denied:=true; end;
    if not denied then raise exception 'FAIL: inverted date range must be rejected'; end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',disabled,'role','authenticated')::text,true);
    denied := false;
    begin perform public.my_hours_report(base_day,base_day+2); exception when insufficient_privilege then denied:=true; end;
    if not denied then raise exception 'FAIL: disabled employee can access hours reports'; end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
    before_time := clock_timestamp();
    report := public.owner_reports(base_day,base_day+2,employee);
    if (report->>'server_time')::timestamptz not between before_time and clock_timestamp() or report->>'time_zone' <> 'Asia/Dubai' then raise exception 'FAIL: report snapshot and timezone must come from server'; end if;
    if (report->'employee_report'->'totals'->>'tasks_completed')::integer <> 1 or jsonb_array_length(report->'employee_report'->'completed_tasks') <> 1 then raise exception 'FAIL: completed tasks must count exactly once by Dubai completion date'; end if;
    if (select count(*) from jsonb_array_elements(report->'summaries') e where e->>'employee_id' in(employee::text,colleague::text,disabled::text)) <> 3 then raise exception 'FAIL: all-employee summaries must include disabled staff history'; end if;
    if (select (e->>'late_days')::integer from jsonb_array_elements(report->'summaries') e where e->>'employee_id'=colleague::text) <> 1 then raise exception 'FAIL: summary late days must match daily flags'; end if;
    denied := false;
    begin perform public.owner_reports(base_day,base_day+366); exception when invalid_parameter_value then denied:=true; end;
    if not denied then raise exception 'FAIL: report ranges must be bounded to 366 days'; end if;
    reset role;
    if not exists(select 1 from pg_class where oid='public.company_settings'::regclass and relrowsecurity) or has_function_privilege('anon','public.owner_reports(date,date,uuid)','execute') or has_function_privilege('anon','public.my_hours_report(date,date)','execute') then raise exception 'FAIL: report RLS/function permissions are unsafe'; end if;
    raise exception using errcode='ZX005', message='report fixtures rollback';
  exception when sqlstate 'ZX005' then
    if sqlerrm <> 'report fixtures rollback' then raise; end if;
  end;
  if exists(select 1 from auth.users where id in(owner_id,employee,colleague,disabled)) or (select to_jsonb(s) from public.company_settings s) is distinct from settings_before then raise exception 'FAIL: report fixtures or settings did not roll back'; end if;
  raise notice 'All report checks passed; test data and settings rolled back';
end $$;
