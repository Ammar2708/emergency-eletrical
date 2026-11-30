begin;

-- Keep device history public under its existing read policies. The Auth session
-- associated with an installation is private and is never returned by the API.
create table reporting_private.device_sessions (
  device_row_id uuid primary key references public.devices(id) on delete cascade,
  session_id uuid not null
);
alter table reporting_private.device_sessions enable row level security;
revoke all on reporting_private.device_sessions from public, anon, authenticated;

revoke insert, update on public.devices from public, anon, authenticated;
revoke update(device_id, device_name, platform, last_seen, active) on public.devices from public, anon, authenticated;
drop policy devices_insert_self on public.devices;
drop policy devices_update_self on public.devices;
-- The existing administrative endpoints update the device flag or disable the
-- employee profile. Preserve those operations without relying on default grants.
grant select(id, employee_id), update(active) on public.devices to service_role;
grant update(active) on public.profiles to service_role;

create function public.register_device(p_device_id uuid, p_device_name text, p_platform text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  employee uuid;
  session uuid;
  device_row uuid;
  device_label text := trim(p_device_name);
begin
  if p_device_id is null or p_device_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or device_label is null or char_length(device_label) not between 1 and 80
      or device_label ~ '[[:cntrl:]]' or p_platform is null or p_platform not in ('android', 'ios', 'web') then
    raise exception 'Invalid device details.' using errcode = '22023';
  end if;

  -- Serialize with account removal, self sign-out and owner session revocation.
  select p.id into employee from public.profiles p
  where p.id = auth.uid() and p.role = 'employee' and p.active for no key update;
  if employee is null or not public.app_session_valid() then
    raise exception 'An active employee session is required.' using errcode = '42501';
  end if;
  session := (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'session_id')::uuid;

  insert into public.devices(employee_id, device_id, device_name, platform, last_seen, active)
  values (employee, p_device_id::text, device_label, p_platform, now(), true)
  on conflict (employee_id, device_id) do update
  set device_name = excluded.device_name, platform = excluded.platform, last_seen = excluded.last_seen, active = true
  returning id into device_row;

  insert into reporting_private.device_sessions(device_row_id, session_id) values (device_row, session)
  on conflict (device_row_id) do update set session_id = excluded.session_id;
end $$;

create function public.sign_out_current_device() returns void
language plpgsql security definer set search_path = '' as $$
declare
  employee uuid;
  session uuid;
begin
  select p.id into employee from public.profiles p
  where p.id = auth.uid() and p.role = 'employee' and p.active for no key update;
  if employee is null or not public.app_session_valid() then
    raise exception 'An active employee session is required.' using errcode = '42501';
  end if;
  session := (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'session_id')::uuid;

  -- Stop late heartbeats from reviving this session while Auth sign-out runs.
  insert into reporting_private.blocked_sessions(session_id)
  select s.id from auth.sessions s where s.id = session and s.user_id = employee
  on conflict do nothing;
  update public.devices d set active = false from reporting_private.device_sessions ds
  where d.employee_id = employee and d.id = ds.device_row_id and ds.session_id = session and d.active;
end $$;

-- These admin actions already revoke all employee sessions. Also mark their
-- devices inactive in the same transaction as revocation.
create or replace function public.revoke_employee_sessions(p_employee_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  revoked integer;
begin
  perform 1 from public.profiles p where p.id = p_employee_id and p.role = 'employee' for no key update;
  if not found then
    raise exception 'An employee account is required.' using errcode = '22023';
  end if;
  delete from auth.refresh_tokens r where r.user_id::text = p_employee_id::text;
  delete from auth.sessions s where s.user_id = p_employee_id;
  get diagnostics revoked = row_count;
  update public.devices d set active = false where d.employee_id = p_employee_id and d.active;
  return revoked;
end $$;

-- The device list and directory counts use the same status and server clock.
create function public.owner_employee_devices(p_employee_ids uuid[], p_include_devices boolean default false)
returns table(employee_id uuid, active_device_count integer, devices jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare
  seen_at constant timestamptz := statement_timestamp();
  active_window constant interval := interval '10 minutes';
begin
  if not public.is_owner() then
    raise exception 'An active owner session is required.' using errcode = '42501';
  end if;
  if p_employee_ids is null or cardinality(p_employee_ids) > 100 then
    raise exception 'Request up to 100 employees at a time.' using errcode = '22023';
  end if;

  return query with presence as (
    select p.id as employee, d.id, d.device_name, d.platform, d.last_seen,
      case
        when not p.active or not d.active then 'signed_out'
        when ds.session_id is null then 'stale'
        when s.id is null or s.not_after <= seen_at or u.banned_until > seen_at
          or b.session_id is not null then 'signed_out'
        when d.last_seen >= seen_at - active_window then 'active'
        else 'stale'
      end as status
    from public.profiles p
    left join public.devices d on d.employee_id = p.id
    left join reporting_private.device_sessions ds on ds.device_row_id = d.id
    left join auth.sessions s on s.id = ds.session_id and s.user_id = p.id
    left join auth.users u on u.id = p.id
    left join reporting_private.blocked_sessions b on b.session_id = s.id
    where p.role = 'employee' and p.id = any(p_employee_ids)
  )
  select r.employee, count(*) filter (where r.status = 'active')::integer,
    case when p_include_devices then coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'device_name', r.device_name, 'platform', r.platform, 'status', r.status,
      'last_seen_minutes', greatest(0, floor(extract(epoch from (seen_at - r.last_seen)) / 60))
    ) order by r.last_seen desc, r.id) filter (where r.id is not null), '[]'::jsonb) else '[]'::jsonb end
  from presence r group by r.employee;
end $$;

revoke all on function public.register_device(uuid,text,text), public.sign_out_current_device(),
  public.owner_employee_devices(uuid[],boolean) from public, anon, authenticated;
grant execute on function public.register_device(uuid,text,text), public.sign_out_current_device(),
  public.owner_employee_devices(uuid[],boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
