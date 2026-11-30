-- Run in the Supabase SQL editor AFTER creating the user in Authentication.
-- Replace the UUID and display name. Run as the database administrator.
insert into public.profiles (id, role, full_name, active)
values ('REPLACE_WITH_AUTH_USER_UUID'::uuid, 'owner', 'First Owner', true)
on conflict (id) do update
set role = 'owner', full_name = excluded.full_name, active = true;
