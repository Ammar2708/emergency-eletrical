-- Original session-based regression suite: run locally as postgres using psql
-- -v ON_ERROR_STOP=1. For the Dashboard SQL Editor, use 001_schema_rls.sql instead.
-- All fixtures, helper functions, and changes are rolled back. No real files upload.
-- Fixed test UUID collisions fail instead of modifying an existing account.
begin;

create temporary table _rls_test_scratch (id integer) on commit drop;
do $$
begin
  execute pg_catalog.format('grant usage on schema %I to authenticated, anon',
    (select nspname from pg_catalog.pg_namespace where oid = pg_catalog.pg_my_temp_schema()));
end;
$$;

create function pg_temp.assert_true(condition boolean, message text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if condition is distinct from true then
    raise exception 'RLS test failed: %', message;
  end if;
end;
$$;

create function pg_temp.expect_denied(statement text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  begin
    execute statement;
  exception when insufficient_privilege then
    return;
  end;
  raise exception 'RLS test failed: statement was allowed: %', statement;
end;
$$;

insert into auth.users (id, aud, role, email, created_at, updated_at) values
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'rls-owner@example.invalid', now(), now()),
  ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'rls-a@example.invalid', now(), now()),
  ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'rls-b@example.invalid', now(), now()),
  ('10000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'rls-inactive@example.invalid', now(), now());

insert into public.profiles (id, role, full_name, active) values
  ('10000000-0000-4000-8000-000000000001', 'owner', 'RLS Owner', true),
  ('10000000-0000-4000-8000-000000000002', 'employee', 'Employee A', true),
  ('10000000-0000-4000-8000-000000000003', 'employee', 'Employee B', true),
  ('10000000-0000-4000-8000-000000000004', 'employee', 'Inactive Employee', false);

insert into public.attendance (id, employee_id, clock_in_at, clock_in_lat, clock_in_lng) values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', now(), 25.2, 55.3),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', now(), 25.21, 55.3);
insert into public.tasks (id, title, assigned_to, created_by) values
  ('20000000-0000-4000-8000-000000000001', 'Task A', '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001'),
  ('20000000-0000-4000-8000-000000000002', 'Task B', '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001');
insert into public.employee_locations (employee_id, lat, lng) values
  ('10000000-0000-4000-8000-000000000001', 25.2, 55.3),
  ('10000000-0000-4000-8000-000000000002', 25.2, 55.3),
  ('10000000-0000-4000-8000-000000000003', 25.21, 55.3),
  ('10000000-0000-4000-8000-000000000004', 25.2, 55.3);
insert into public.devices (employee_id, device_id) values
  ('10000000-0000-4000-8000-000000000002', 'rls-fixture-device'),
  ('10000000-0000-4000-8000-000000000003', 'rls-fixture-device');

-- Storage metadata fixtures only; no object bytes are written and all rows roll back.
insert into storage.objects (bucket_id, name) values
  ('task-photos', '10000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000001/before.jpg'),
  ('task-photos', '10000000-0000-4000-8000-000000000003/20000000-0000-4000-8000-000000000002/before.jpg');
insert into public.task_photos (task_id, type, storage_path) values
  ('20000000-0000-4000-8000-000000000001', 'before', '10000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000001/before.jpg'),
  ('20000000-0000-4000-8000-000000000002', 'before', '10000000-0000-4000-8000-000000000003/20000000-0000-4000-8000-000000000002/before.jpg');

-- Impersonate employee A as the real authenticated SQL role, NOT as postgres.
set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

select pg_temp.assert_true(not public.is_owner(), 'employee must not be an owner');
select pg_temp.assert_true(
  (select count(*) from public.attendance where employee_id = auth.uid()) = 1,
  'employee A must be able to read their own attendance (positive control)'
);
select pg_temp.assert_true(
  (select count(*) from public.attendance where employee_id = '10000000-0000-4000-8000-000000000003') = 0,
  'employee A must NOT be able to read employee B attendance'
);
update public.attendance set clock_out_at = now()
where id = '30000000-0000-4000-8000-000000000001';
select pg_temp.assert_true(
  (select clock_out_at is not null from public.attendance where id = '30000000-0000-4000-8000-000000000001'),
  'employee A must be able to update their own attendance'
);
with attempted as (
  update public.attendance set clock_out_at = now()
  where id = '30000000-0000-4000-8000-000000000002' returning id
)
select pg_temp.assert_true((select count(*) from attempted) = 0, 'employee A cannot update employee B attendance');
select pg_temp.expect_denied($q$
  insert into public.attendance (employee_id, clock_in_lat, clock_in_lng)
  values ('10000000-0000-4000-8000-000000000003', 25.2, 55.3)
$q$);

-- Positive control: ordinary profile edits work, so these are column protections.
update public.profiles set full_name = 'Employee A edited' where id = auth.uid();
select pg_temp.assert_true(
  (select full_name = 'Employee A edited' from public.profiles where id = auth.uid()),
  'employee can edit their own ordinary profile fields'
);
select pg_temp.expect_denied($q$update public.profiles set role = 'owner' where id = auth.uid()$q$);
select pg_temp.expect_denied($q$update public.profiles set active = false where id = auth.uid()$q$);
select pg_temp.assert_true(
  (select role = 'employee' and active from public.profiles where id = auth.uid()),
  'failed self-promotion must leave role and active unchanged'
);

select pg_temp.assert_true(
  (select count(*) from public.tasks where id in ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002')) = 1,
  'employee sees only the assigned task'
);
update public.tasks set status = 'in_progress' where id = '20000000-0000-4000-8000-000000000001';
select pg_temp.expect_denied($q$
  update public.tasks set assigned_to = '10000000-0000-4000-8000-000000000003'
  where id = '20000000-0000-4000-8000-000000000001'
$q$);
select pg_temp.expect_denied($q$insert into public.tasks (title) values ('Employee-created task')$q$);
select pg_temp.expect_denied($q$select * from public.nearest_employees(25.2, 55.3)$q$);

select pg_temp.assert_true(
  (select count(*) from public.devices where device_id = 'rls-fixture-device') = 1,
  'employee sees only their own devices'
);
update public.devices set device_name = 'Own phone' where employee_id = auth.uid();
select pg_temp.expect_denied($q$
  insert into public.devices (employee_id, device_id)
  values ('10000000-0000-4000-8000-000000000003', 'spoofed-device')
$q$);
select pg_temp.assert_true((select count(*) from public.employee_locations) = 1, 'employee sees only their own location');
insert into public.employee_locations (employee_id, lat, lng)
values (auth.uid(), 25.2, 55.3)
on conflict (employee_id) do update set lat = excluded.lat, lng = excluded.lng;
select pg_temp.expect_denied($q$
  insert into public.employee_locations (employee_id, lat, lng)
  values ('10000000-0000-4000-8000-000000000003', 25.2, 55.3)
  on conflict (employee_id) do update set lat = excluded.lat
$q$);

select pg_temp.assert_true(
  (select count(*) from public.task_photos where task_id in ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002')) = 1,
  'employee sees only their own assigned task photo metadata'
);
select pg_temp.assert_true(
  (select count(*) from storage.objects where bucket_id = 'task-photos') = 1,
  'employee cannot read another employee photo object'
);
insert into storage.objects (bucket_id, name) values
  ('task-photos', '10000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000001/after.jpg');
insert into public.task_photos (task_id, type, storage_path) values
  ('20000000-0000-4000-8000-000000000001', 'after', '10000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000001/after.jpg');
select pg_temp.expect_denied($q$
  insert into storage.objects (bucket_id, name) values
  ('task-photos', '10000000-0000-4000-8000-000000000003/20000000-0000-4000-8000-000000000002/spoof.jpg')
$q$);
select pg_temp.expect_denied($q$
  insert into storage.objects (bucket_id, name) values
  ('task-photos', '10000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000002/wrong-task.jpg')
$q$);
select pg_temp.expect_denied($q$
  insert into public.task_photos (task_id, type, storage_path) values
  ('20000000-0000-4000-8000-000000000001', 'after', '10000000-0000-4000-8000-000000000003/20000000-0000-4000-8000-000000000001/spoof.jpg')
$q$);

-- Check the reverse direction with employee B.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select pg_temp.assert_true(
  (select count(*) from public.attendance where employee_id = '10000000-0000-4000-8000-000000000002') = 0,
  'employee B cannot read employee A attendance either'
);

-- Disabled employees cannot write attendance, even for their own user ID.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000004', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select pg_temp.expect_denied($q$insert into public.attendance (employee_id, clock_in_lat, clock_in_lng) values (auth.uid(), 25.2, 55.3)$q$);

-- Owners can see both attendance records, administer roles, and create/update tasks.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.assert_true(public.is_owner(), 'owner helper must recognize the owner');
select pg_temp.assert_true(
  (select count(*) from public.attendance where id in ('30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002')) = 2,
  'owner must read both employees attendance'
);
update public.profiles set role = 'owner', active = false where id = '10000000-0000-4000-8000-000000000003';
select pg_temp.assert_true(
  (select role = 'owner' and not active from public.profiles where id = '10000000-0000-4000-8000-000000000003'),
  'owner must be able to change role and active'
);
update public.profiles set role = 'employee', active = true where id = '10000000-0000-4000-8000-000000000003';
insert into public.tasks (title, assigned_to) values ('Owner-created task', '10000000-0000-4000-8000-000000000003');
update public.tasks set status = 'completed', completed_at = now() where id = '20000000-0000-4000-8000-000000000002';
select pg_temp.assert_true(
  (select count(*) from storage.objects where bucket_id = 'task-photos'
    and (storage.foldername(name))[1] in ('10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003')) = 3,
  'owner must read both employees photo objects'
);
select pg_temp.assert_true(
  (select array_agg(n.employee_id) from public.nearest_employees(25.2, 55.3) n
    where n.employee_id in ('10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004'))
    = array['10000000-0000-4000-8000-000000000002'::uuid, '10000000-0000-4000-8000-000000000003'::uuid],
  'nearest employees must be distance ordered and exclude inactive employees'
);
select pg_temp.assert_true(
  (select distance_meters < 1 from public.nearest_employees(25.2, 55.3) where employee_id = '10000000-0000-4000-8000-000000000002')
  and (select distance_meters between 1000 and 1200 from public.nearest_employees(25.2, 55.3) where employee_id = '10000000-0000-4000-8000-000000000003'),
  'geography distances must be in meters'
);
select pg_temp.expect_denied($q$delete from public.attendance where id = '30000000-0000-4000-8000-000000000001'$q$);

-- Anon has no application-table permissions and no private photo visibility.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select pg_temp.expect_denied($q$select * from public.attendance$q$);
select pg_temp.expect_denied($q$select * from public.profiles$q$);
select pg_temp.expect_denied($q$select * from public.nearest_employees(25.2, 55.3)$q$);
select pg_temp.assert_true(
  (select count(*) from storage.objects where bucket_id = 'task-photos') = 0,
  'anonymous callers cannot read private photo metadata'
);

reset role;
select pg_temp.assert_true(
  (select not public from storage.buckets where id = 'task-photos'),
  'task-photos bucket must be private'
);
select pg_temp.assert_true(
  (select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('profiles', 'attendance', 'tasks', 'task_photos', 'employee_locations', 'devices')
      and c.relrowsecurity) = 6,
  'all six application tables must have RLS enabled'
);
rollback;
select 'All schema/RLS checks passed; test changes rolled back.' as result;
