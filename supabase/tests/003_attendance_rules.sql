-- Paste this entire single statement into the dashboard SQL Editor after migrations 001–003.
do $$
declare
  employee uuid := gen_random_uuid(); colleague uuid := gen_random_uuid(); owner_id uuid := gen_random_uuid();
  shift_id uuid; accepted timestamptz; ctx jsonb; before_time timestamptz; after_time timestamptz;
  denied boolean; span interval; day_start timestamptz := date_trunc('day', clock_timestamp() at time zone 'Asia/Dubai') at time zone 'Asia/Dubai';
begin
  begin
    insert into auth.users(id) values(employee), (colleague), (owner_id);
    insert into public.profiles(id, role, full_name) values(employee, 'employee', 'Attendance A'), (colleague, 'employee', 'Attendance B'), (owner_id, 'owner', 'Attendance Owner');
    insert into public.attendance(employee_id, clock_in_at, clock_in_lat, clock_in_lng, clock_out_at, clock_out_lat, clock_out_lng)
      values(employee, day_start - interval '1 hour', 25, 55, day_start + interval '1 hour', 25, 55),
            (colleague, day_start - interval '1 hour', 25, 55, day_start + interval '1 hour', 25, 55);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', employee, 'role', 'authenticated')::text, true);
    set local role authenticated;

    denied := false;
    begin perform public.clock_in(25.2,55.3); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: clock-in must require consent'; end if;
    before_time := clock_timestamp();
    accepted := public.accept_location_consent();
    if accepted < before_time or accepted > clock_timestamp() then raise exception 'FAIL: consent must use server time'; end if;
    if public.accept_location_consent() <> accepted then raise exception 'FAIL: consent must be idempotent'; end if;
    denied := false;
    begin update public.profiles set location_consent_at = '2000-01-01' where id = employee; exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: employee must not forge consent time'; end if;
    denied := false;
    begin update public.profiles set role = 'owner' where id = employee; exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: employee must not change their own role'; end if;
    denied := false;
    begin update public.profiles set active = false where id = employee; exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: employee must not change their own active flag'; end if;

    -- A caller cannot send their phone time or someone else's employee ID.
    denied := false;
    begin insert into public.attendance(employee_id, clock_in_at, clock_in_lat, clock_in_lng) values(employee, '2000-01-01',25,55); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: caller must not choose clock-in timestamp'; end if;
    denied := false;
    begin insert into public.attendance(employee_id, clock_in_lat, clock_in_lng) values(colleague,25,55); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: employee cannot clock in another employee'; end if;
    before_time := clock_timestamp();
    ctx := public.clock_in(25.2,55.3);
    after_time := clock_timestamp();
    shift_id := (ctx->'open_shift'->>'id')::uuid;
    if shift_id is null or (ctx->'open_shift'->>'clock_in_at')::timestamptz not between before_time and after_time then raise exception 'FAIL: clock-in must use server time'; end if;
    if not exists(select 1 from public.employee_locations where employee_id = employee and lat = 25.2 and lng = 55.3) then raise exception 'FAIL: clock-in must save location atomically'; end if;
    denied := false;
    begin perform public.clock_in(25,55); exception when unique_violation then denied := true; end;
    if not denied then raise exception 'FAIL: partial unique index must reject a second open shift'; end if;
    if exists(select 1 from public.attendance where employee_id = colleague) then raise exception 'FAIL: employee can read colleague attendance'; end if;
    update public.attendance set clock_out_at = now(), clock_out_lat = 25, clock_out_lng = 55 where employee_id = colleague;
    if found then raise exception 'FAIL: employee can update colleague attendance'; end if;
    denied := false;
    begin perform public.owner_attendance_context(); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: employee must not access owner attendance'; end if;
    perform public.record_employee_location(25.4,55.5);
    denied := false;
    begin insert into public.employee_locations(employee_id,lat,lng) values(colleague,25,55); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: employee cannot write colleague location'; end if;
    update public.employee_locations set lat = 0 where employee_id = colleague;
    if found then raise exception 'FAIL: employee can update colleague location'; end if;
    before_time := clock_timestamp();
    -- Even a direct update with a fake clock-out time is replaced by server time.
    update public.attendance set clock_out_at = '2099-01-01', clock_out_lat = 25.6, clock_out_lng = 55.7 where id = shift_id;
    if not exists(select 1 from public.attendance where id = shift_id and clock_out_at between before_time and clock_timestamp() and clock_out_lat = 25.6 and clock_out_lng = 55.7) then raise exception 'FAIL: clock-out must use server time and save coordinates'; end if;
    denied := false;
    begin update public.attendance set clock_out_at = null where id = shift_id; exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: closed attendance cannot be reopened'; end if;
    denied := false;
    begin perform public.record_employee_location(25,55); exception when insufficient_privilege then denied := true; end;
    if not denied then raise exception 'FAIL: location writes must stop after clock-out'; end if;

    reset role;
    -- Deterministic day-total fixture independent of the time the script runs.
    delete from public.attendance where employee_id = employee;
    insert into public.attendance(employee_id,clock_in_at,clock_in_lat,clock_in_lng,clock_out_at,clock_out_lat,clock_out_lng)
      values(employee,day_start - interval '1 hour',25,55,day_start,25,55);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', employee,'role','authenticated')::text,true);
    set local role authenticated;
    ctx := public.attendance_context();
    if (ctx->>'total_today_seconds')::numeric <> 0 or (ctx->>'day_start')::timestamptz <> day_start then raise exception 'FAIL: totals must clip at Dubai midnight'; end if;
    reset role;
    span := least((clock_timestamp() - day_start) / 4, interval '15 minutes');
    insert into public.attendance(employee_id,clock_in_at,clock_in_lat,clock_in_lng,clock_out_at,clock_out_lat,clock_out_lng)
      values(employee,day_start - interval '1 hour',25,55,day_start + span,25,55),
            (employee,day_start + span * 2,25,55,day_start + span * 3,25,55);
    set local role authenticated;
    ctx := public.attendance_context();
    if abs((ctx->>'total_today_seconds')::numeric - extract(epoch from span) * 2) > 0.001 then raise exception 'FAIL: total must sum multiple shifts and clip overnight hours'; end if;
    ctx := public.clock_in(25,55);
    shift_id := (ctx->'open_shift'->>'id')::uuid;
    ctx := public.clock_out(shift_id,25.8,55.9);
    if ctx->'open_shift' <> 'null'::jsonb then raise exception 'FAIL: clock-out RPC must close the shift'; end if;

    perform set_config('request.jwt.claims', jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
    ctx := public.owner_attendance_context();
    if (select count(*) from jsonb_array_elements(ctx->'employees') e where (e->>'id')::uuid in(employee,colleague)) <> 2 then raise exception 'FAIL: owner must see all active employees'; end if;
    reset role;
    if (select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('profiles','attendance','employee_locations')) <> 3 then raise exception 'FAIL: live attendance tables must be published'; end if;
    raise exception using errcode = 'ZX003', message = 'attendance fixtures rollback';
  exception when sqlstate 'ZX003' then
    if sqlerrm <> 'attendance fixtures rollback' then raise; end if;
  end;
  if exists(select 1 from auth.users where id in(employee,colleague,owner_id)) then raise exception 'FAIL: attendance test fixtures were not rolled back'; end if;
  raise notice 'All attendance checks passed; test data rolled back';
end $$;
