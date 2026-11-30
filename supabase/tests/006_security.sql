-- Employee attack tests using real SQL roles, JWT claims and Auth session rows.
-- Paste whole after migrations 001–006. No keys, temp tables or leftover data.
do $$
declare
  owner_id uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  os uuid:=gen_random_uuid(); sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid(); fresh uuid:=gen_random_uuid();
  ta uuid; tb uuid; closed_row uuid; shift uuid; photo_path text; denied boolean; tab text; report jsonb;
  suffix text:=replace(gen_random_uuid()::text,'-','');
begin
  begin
    perform set_config('request.jwt.claim.sub','',true);perform set_config('request.jwt.claims','{}',true);
    insert into auth.users(id,encrypted_password,raw_app_meta_data) values(owner_id,'owner-hash','{}'),(a,'a-issued-hash','{}'),(b,'b-issued-hash','{}');
    insert into public.profiles(id,role,full_name,location_consent_at) values(owner_id,'owner','Security Owner',null),(a,'employee','Security A',now()),(b,'employee','Security B',now());
    if not exists(select 1 from public.profiles where id=a and must_change_password) then raise exception 'FAIL: new employee must change password';end if;
    -- Trusted setup simulates employees who have already changed passwords.
    update public.profiles set must_change_password=false where id in(a,b);
    insert into auth.sessions(id,user_id) values(os,owner_id),(sa,a),(sb,b);
    insert into auth.refresh_tokens(token,user_id,session_id) values(suffix,a::text,sa);
    insert into public.attendance(employee_id,clock_in_at,clock_in_lat,clock_in_lng,clock_out_at,clock_out_lat,clock_out_lng)
      values(a,now()-interval '2 hours',25,55,now()-interval '1 hour',25,55) returning id into closed_row;
    insert into public.attendance(employee_id,clock_in_at,clock_in_lat,clock_in_lng,clock_out_at,clock_out_lat,clock_out_lng)
      values(b,now()-interval '2 hours',25,55,now()-interval '1 hour',25,55);
    insert into public.employee_locations(employee_id,lat,lng) values(a,25,55),(b,25,55);
    insert into public.devices(employee_id,device_id) values(a,suffix||'a'),(b,suffix||'b');
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','session_id',os)::text,true);
    set local role authenticated;
    if not public.is_owner() then raise exception 'FAIL: owner session positive control';end if;
    insert into public.tasks(title,assigned_to) values('Security task A',a) returning id into ta;
    insert into public.tasks(title,assigned_to) values('Security task B',b) returning id into tb;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','session_id',sb)::text,true);
    update public.tasks set status='in_progress' where id=tb;
    photo_path:=b::text||'/'||tb::text||'/before-security.jpg';
    insert into storage.objects(bucket_id,name,metadata) values('task-photos',photo_path,'{"mimetype":"image/jpeg","size":100}');
    perform public.register_task_photo(tb,'before',photo_path);
    reset role;
    -- Deliberately broad permissive policies must not defeat restrictive boundaries.
    foreach tab in array array['profiles','attendance','tasks','task_photos','devices','employee_locations','company_settings'] loop
      execute format('create policy %I on public.%I for select to authenticated using(true)','security_test_'||suffix,tab);
    end loop;
    execute format('create policy %I on storage.objects for select to authenticated using(true)','security_read_'||suffix);
    execute format('create policy %I on storage.objects for insert to authenticated with check(true)','security_write_'||suffix);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',sa)::text,true);
    set local role authenticated;
    if not public.is_active_employee() then raise exception 'FAIL: employee session positive control';end if;
    if exists(select 1 from public.attendance where employee_id=b) then raise exception 'FAIL: employee read another attendance';end if;
    if exists(select 1 from public.tasks where assigned_to=b) then raise exception 'FAIL: employee read another tasks';end if;
    if exists(select 1 from public.task_photos where task_id=tb) then raise exception 'FAIL: employee read another photo metadata';end if;
    if exists(select 1 from storage.objects where name=photo_path) then raise exception 'FAIL: employee read another private photo';end if;
    if exists(select 1 from public.devices where employee_id=b) then raise exception 'FAIL: employee read another devices';end if;
    if exists(select 1 from public.employee_locations where employee_id=b) then raise exception 'FAIL: employee read another locations';end if;
    if exists(select 1 from public.company_settings) then raise exception 'FAIL: employee read company settings';end if;
    if exists(select 1 from public.profiles where id=b) then raise exception 'FAIL: employee read another profile';end if;
    denied:=false;begin update public.profiles set role='owner' where id=a;exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee changed own role';end if;
    denied:=false;begin update public.profiles set active=false where id=a;exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee changed own active flag';end if;
    denied:=false;begin update public.profiles set must_change_password=false where id=a;exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee changed password flag';end if;
    denied:=false;begin update public.attendance set clock_in_at=now() where id=closed_row;exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee edited historical clock-in';end if;
    denied:=false;begin update public.attendance set clock_out_at=null where id=closed_row;exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee reopened a closed shift';end if;
    denied:=false;begin update public.attendance set clock_out_lat=0 where id=closed_row;exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee edited historical location';end if;
    denied:=false;begin delete from public.attendance where id=closed_row;exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee deleted attendance';end if;
    denied:=false;begin insert into public.attendance(employee_id,clock_in_lat,clock_in_lng) values(b,25,55);exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee clocked in another person';end if;
    denied:=false;begin insert into storage.objects(bucket_id,name) values('task-photos',b::text||'/'||tb::text||'/stolen.jpg');exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee uploaded to another folder';end if;
    denied:=false;begin insert into storage.objects(bucket_id,name) values('task-photos',a::text||'/'||tb::text||'/stolen.jpg');exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee uploaded to another task';end if;
    denied:=false;begin perform public.owner_reports(current_date,current_date,b);exception when insufficient_privilege then denied:=true;end;
    if not denied then raise exception 'FAIL: employee called owner report';end if;
    report:=public.clock_in(25.1,55.1);shift:=(report->'open_shift'->>'id')::uuid;
    perform public.clock_out(shift,25.2,55.2);
    reset role;
    update public.profiles set must_change_password=true where id=a;
    set local role authenticated;
    if public.is_active_employee() or exists(select 1 from public.attendance) or exists(select 1 from public.tasks) then raise exception 'FAIL: temporary-password account bypassed forced change';end if;
    if not exists(select 1 from public.profiles where id=a and must_change_password) then raise exception 'FAIL: forced account cannot read own routing flags';end if;
    reset role;
    update auth.users set encrypted_password='a-private-new-hash' where id=a;
    set local role authenticated;
    if public.app_session_valid() then raise exception 'FAIL: pre-password-change JWT/session remains valid';end if;
    reset role;
    if exists(select 1 from public.profiles where id=a and must_change_password) then raise exception 'FAIL: real Auth password change did not clear flag';end if;
    insert into auth.sessions(id,user_id) values(fresh,a);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',fresh)::text,true);
    set local role authenticated;
    if not public.is_active_employee() then raise exception 'FAIL: new session after password change is unusable';end if;
    reset role;
    update auth.users set encrypted_password='owner-reset-hash',raw_app_meta_data=jsonb_build_object('password_issue_id',suffix) where id=a;
    if not exists(select 1 from public.profiles where id=a and must_change_password) then raise exception 'FAIL: admin password reset must require another change';end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','session_id',os)::text,true);
    set local role authenticated;
    update public.profiles set active=false where id=b;
    if (select count(*) from public.attendance where employee_id=b)<>1 or not exists(select 1 from public.tasks where id=tb) then raise exception 'FAIL: owner lost disabled employee history';end if;
    reset role;
    if not exists(select 1 from auth.users where id=b and banned_until>clock_timestamp()) or exists(select 1 from auth.sessions where user_id=b) or exists(select 1 from public.devices where employee_id=b and active) then raise exception 'FAIL: disabling must ban Auth, revoke sessions and deactivate devices atomically';end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','session_id',sb)::text,true);
    set local role authenticated;
    if public.app_session_valid() or exists(select 1 from public.attendance) or exists(select 1 from storage.objects where bucket_id='task-photos') then raise exception 'FAIL: disabled/revoked JWT retains data access';end if;
    reset role;
    if (select count(*) from pg_class where oid in('public.profiles'::regclass,'public.attendance'::regclass,'public.tasks'::regclass,'public.task_photos'::regclass,'public.devices'::regclass,'public.employee_locations'::regclass,'public.company_settings'::regclass,'storage.objects'::regclass) and relrowsecurity)<>8 then raise exception 'FAIL: RLS is not enabled on every application/storage table';end if;
    if not exists(select 1 from storage.buckets where id='task-photos' and not public and file_size_limit=5242880 and allowed_mime_types=array['image/jpeg','image/png','image/webp']) then raise exception 'FAIL: private image bucket limits changed';end if;
    raise exception using errcode='ZX006',message='security fixtures rollback';
  exception when sqlstate 'ZX006' then if sqlerrm<>'security fixtures rollback' then raise;end if;end;
  if exists(select 1 from auth.users where id in(owner_id,a,b)) then raise exception 'FAIL: security test fixtures were not rolled back';end if;
  raise notice 'All security attack checks passed; fixtures and policies rolled back';
end $$;
