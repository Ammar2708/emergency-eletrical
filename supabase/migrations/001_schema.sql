-- Apply once as the Supabase database administrator.
-- Supports both a fresh database and the original id/role-only profiles table.
begin;

create schema if not exists extensions;
create extension if not exists postgis with schema extensions;
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'postgis' and n.nspname = 'extensions'
  ) then
    raise exception 'PostGIS already exists outside extensions; resolve its schema before applying this migration.';
  end if;
end;
$$;

-- Keep existing user IDs and roles intact when upgrading the starter schema.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'employee'))
);
alter table public.profiles
  add column if not exists full_name text,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists active boolean not null default true,
  add column if not exists created_at timestamptz not null default now();

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  clock_in_at timestamptz not null default now(),
  clock_in_lat double precision not null check (clock_in_lat between -90 and 90),
  clock_in_lng double precision not null check (clock_in_lng between -180 and 180),
  clock_out_at timestamptz,
  clock_out_lat double precision check (clock_out_lat between -90 and 90),
  clock_out_lng double precision check (clock_out_lng between -180 and 180),
  check (clock_out_at is null or clock_out_at >= clock_in_at)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  assigned_to uuid references public.profiles(id) on delete set null,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  dest_lat double precision check (dest_lat between -90 and 90),
  dest_lng double precision check (dest_lng between -180 and 180),
  dest_address text,
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.task_photos (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  type text not null check (type in ('before', 'after')),
  storage_path text not null unique,
  uploaded_at timestamptz not null default now()
);

create table public.employee_locations (
  employee_id uuid primary key references public.profiles(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  updated_at timestamptz not null default now()
);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  device_id text not null,
  device_name text,
  platform text,
  last_seen timestamptz not null default now(),
  active boolean not null default true,
  unique (employee_id, device_id)
);

-- Primary/unique indexes already cover profiles.id, employee_locations.employee_id,
-- and devices.employee_id. The attendance composite index also covers its FK.
create index attendance_employee_clock_in_idx on public.attendance (employee_id, clock_in_at);
create index tasks_assigned_to_idx on public.tasks (assigned_to);
create index tasks_created_by_idx on public.tasks (created_by);
create index task_photos_task_id_idx on public.task_photos (task_id);

-- These helpers read the database, never editable JWT user metadata. They must be
-- owned by the trusted migration role (postgres), so profile RLS cannot recurse.
create or replace function public.is_owner()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'owner' and p.active
  );
$$;

create or replace function public.is_active_employee()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'employee' and p.active
  );
$$;

revoke all on function public.is_owner(), public.is_active_employee() from public, anon, authenticated;
grant execute on function public.is_owner(), public.is_active_employee() to authenticated;

-- RLS controls rows; a trigger additionally protects privileged profile columns.
-- SECURITY INVOKER preserves the caller's SQL role for the administrator check.
create function public.guard_profile_admin_fields()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if (new.role is distinct from old.role or new.active is distinct from old.active)
     and not exists (
       select 1 from pg_catalog.pg_roles r
       where r.rolname = current_user and (r.rolsuper or r.rolbypassrls)
     ) then
    if not public.is_owner() then
      raise exception 'Only owners can change profile role or active status.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_profile_admin_fields() from public, anon, authenticated;
create trigger profiles_guard_admin_fields
before update of role, active on public.profiles
for each row execute function public.guard_profile_admin_fields();

create function public.touch_employee_location()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.touch_employee_location() from public, anon, authenticated;
create trigger employee_locations_touch_updated_at
before insert or update on public.employee_locations
for each row execute function public.touch_employee_location();

alter table public.profiles enable row level security;
alter table public.attendance enable row level security;
alter table public.tasks enable row level security;
alter table public.task_photos enable row level security;
alter table public.employee_locations enable row level security;
alter table public.devices enable row level security;

-- Remove the starter policy and reset its grants. No client receives DELETE.
drop policy if exists "Users can read their own profile" on public.profiles;
revoke all on table public.profiles, public.attendance, public.tasks,
  public.task_photos, public.employee_locations, public.devices from public, anon, authenticated;

grant select, insert on public.profiles to authenticated;
grant update (full_name, phone, email, role, active) on public.profiles to authenticated;
grant select, insert on public.attendance, public.devices, public.employee_locations to authenticated;
grant update (clock_in_at, clock_in_lat, clock_in_lng, clock_out_at, clock_out_lat, clock_out_lng)
  on public.attendance to authenticated;
grant update (device_id, device_name, platform, last_seen, active) on public.devices to authenticated;
grant update (lat, lng, updated_at) on public.employee_locations to authenticated;
grant select, insert on public.tasks to authenticated;
grant update (title, description, assigned_to, dest_lat, dest_lng, dest_address, status, completed_at)
  on public.tasks to authenticated;
grant select, insert on public.task_photos to authenticated;

create policy profiles_read on public.profiles for select to authenticated
  using ((select public.is_owner()) or id = (select auth.uid()));
create policy profiles_insert_owner on public.profiles for insert to authenticated
  with check ((select public.is_owner()));
create policy profiles_update on public.profiles for update to authenticated
  using ((select public.is_owner()) or (id = (select auth.uid()) and (select public.is_active_employee())))
  with check ((select public.is_owner()) or (id = (select auth.uid()) and (select public.is_active_employee())));

create policy attendance_read on public.attendance for select to authenticated
  using ((select public.is_owner()) or (employee_id = (select auth.uid()) and (select public.is_active_employee())));
create policy attendance_insert_self on public.attendance for insert to authenticated
  with check (employee_id = (select auth.uid()) and (select public.is_active_employee()));
create policy attendance_update_self on public.attendance for update to authenticated
  using (employee_id = (select auth.uid()) and (select public.is_active_employee()))
  with check (employee_id = (select auth.uid()) and (select public.is_active_employee()));

create policy devices_read on public.devices for select to authenticated
  using ((select public.is_owner()) or (employee_id = (select auth.uid()) and (select public.is_active_employee())));
create policy devices_insert_self on public.devices for insert to authenticated
  with check (employee_id = (select auth.uid()) and (select public.is_active_employee()));
create policy devices_update_self on public.devices for update to authenticated
  using (employee_id = (select auth.uid()) and (select public.is_active_employee()))
  with check (employee_id = (select auth.uid()) and (select public.is_active_employee()));

create policy locations_read on public.employee_locations for select to authenticated
  using ((select public.is_owner()) or (employee_id = (select auth.uid()) and (select public.is_active_employee())));
create policy locations_insert_self on public.employee_locations for insert to authenticated
  with check (employee_id = (select auth.uid()) and (select public.is_active_employee()));
create policy locations_update_self on public.employee_locations for update to authenticated
  using (employee_id = (select auth.uid()) and (select public.is_active_employee()))
  with check (employee_id = (select auth.uid()) and (select public.is_active_employee()));

create policy tasks_read on public.tasks for select to authenticated
  using ((select public.is_owner()) or (assigned_to = (select auth.uid()) and (select public.is_active_employee())));
create policy tasks_insert_owner on public.tasks for insert to authenticated
  with check ((select public.is_owner()) and created_by = (select auth.uid()));
create policy tasks_update on public.tasks for update to authenticated
  using ((select public.is_owner()) or (assigned_to = (select auth.uid()) and (select public.is_active_employee())))
  with check ((select public.is_owner()) or (assigned_to = (select auth.uid()) and (select public.is_active_employee())));

-- Photo metadata must match the same employee/task folder used by Storage.
-- Comparing UUIDs as text rejects malformed paths without unsafe casts.
create policy photos_read on public.task_photos for select to authenticated
  using (
    (select public.is_owner()) or (
      (select public.is_active_employee())
      and (storage.foldername(storage_path))[1] = (select auth.uid())::text
      and (storage.foldername(storage_path))[2] = task_id::text
      and exists (select 1 from public.tasks t where t.id = task_id and t.assigned_to = (select auth.uid()))
    )
  );
create policy photos_insert_self on public.task_photos for insert to authenticated
  with check (
    (select public.is_active_employee())
    and (storage.foldername(storage_path))[1] = (select auth.uid())::text
    and (storage.foldername(storage_path))[2] = task_id::text
    and exists (select 1 from public.tasks t where t.id = task_id and t.assigned_to = (select auth.uid()))
  );

insert into storage.buckets (id, name, public)
values ('task-photos', 'task-photos', false)
on conflict (id) do update set public = false;

-- storage.objects already has RLS enabled by Supabase Storage.
create policy task_photos_objects_read on storage.objects for select to authenticated
  using (
    bucket_id = 'task-photos' and (
      (select public.is_owner()) or (
        (select public.is_active_employee())
        and (storage.foldername(name))[1] = (select auth.uid())::text
        and exists (
          select 1 from public.tasks t
          where t.id::text = (storage.foldername(name))[2] and t.assigned_to = (select auth.uid())
        )
      )
    )
  );
create policy task_photos_objects_insert_self on storage.objects for insert to authenticated
  with check (
    bucket_id = 'task-photos' and (select public.is_active_employee())
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.tasks t
      where t.id::text = (storage.foldername(name))[2] and t.assigned_to = (select auth.uid())
    )
  );
-- Also deny anonymous access if another bucket has a broad permissive policy.
create policy task_photos_objects_no_anon on storage.objects as restrictive for all to anon
  using (bucket_id <> 'task-photos') with check (bucket_id <> 'task-photos');
-- No object UPDATE/DELETE policy: upload with upsert:false and a unique filename.

create function public.nearest_employees(task_lat float, task_lng float)
returns table (
  employee_id uuid, full_name text, phone text, email text,
  lat double precision, lng double precision, updated_at timestamptz,
  distance_meters double precision
)
language plpgsql stable security invoker
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'Only owners can find nearby employees.' using errcode = '42501';
  end if;
  if task_lat is null or task_lng is null
     or not (task_lat between -90 and 90) or not (task_lng between -180 and 180) then
    raise exception 'Invalid destination latitude or longitude.' using errcode = '22023';
  end if;

  return query
  select p.id, p.full_name, p.phone, p.email, l.lat, l.lng, l.updated_at, d.meters
  from public.profiles p
  join public.employee_locations l on l.employee_id = p.id
  cross join lateral (select extensions.st_distance(
      extensions.st_setsrid(extensions.st_makepoint(l.lng, l.lat), 4326)::extensions.geography,
      extensions.st_setsrid(extensions.st_makepoint(task_lng, task_lat), 4326)::extensions.geography
    ) as meters) d
  where p.role = 'employee' and p.active
  order by d.meters, p.id;
end;
$$;
revoke all on function public.nearest_employees(float, float) from public, anon, authenticated;
grant usage on schema extensions to authenticated;
grant execute on function public.nearest_employees(float, float) to authenticated;

commit;
