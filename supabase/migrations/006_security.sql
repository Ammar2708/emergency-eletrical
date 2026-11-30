begin;

alter table public.profiles add column must_change_password boolean not null default false;
-- One-time rotation for existing employee accounts; owners retain their current password.
update public.profiles set must_change_password=true where role='employee';

create table reporting_private.blocked_sessions (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  blocked_at timestamptz not null default clock_timestamp()
);
revoke all on reporting_private.blocked_sessions from public,anon,authenticated;
alter table reporting_private.blocked_sessions enable row level security;

create function public.app_session_valid() returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(
    select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.user_id=auth.uid()
      and (s.not_after is null or s.not_after>now()) and (u.banned_until is null or u.banned_until<=now())
      and s.id::text = nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id'
      and not exists(select 1 from reporting_private.blocked_sessions b where b.session_id=s.id)
  );
$$;
revoke all on function public.app_session_valid() from public,anon,authenticated;
grant execute on function public.app_session_valid() to authenticated;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path='' as $$
  select public.app_session_valid() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='owner' and p.active and not p.must_change_password);
$$;
create or replace function public.is_active_employee() returns boolean
language sql stable security definer set search_path='' as $$
  select public.app_session_valid() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='employee' and p.active and not p.must_change_password);
$$;

create or replace function public.guard_profile_admin_fields() returns trigger
language plpgsql security invoker set search_path='' as $$
declare trusted boolean;
begin
  select coalesce(bool_or(rolsuper or rolbypassrls),false) into trusted from pg_catalog.pg_roles where rolname=current_user;
  if tg_op='INSERT' then
    new.must_change_password := new.role='employee';
  elsif not trusted then
    if new.must_change_password is distinct from old.must_change_password then raise exception 'Password rotation is managed by Authentication.' using errcode='42501'; end if;
    if (new.role,new.active) is distinct from (old.role,old.active) and not public.is_owner() then
      raise exception 'Only owners can change profile role or active status.' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
drop trigger profiles_guard_admin_fields on public.profiles;
create trigger profiles_guard_admin_fields before insert or update on public.profiles for each row execute function public.guard_profile_admin_fields();
revoke update(must_change_password) on public.profiles from public,anon,authenticated;

-- A real Auth password update clears the flag. An administrative reset changes
-- a protected app_metadata nonce in the same request and requires another change.
-- Invalidate all pre-change JWT sessions without disrupting GoTrue's transaction.
create function reporting_private.auth_password_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare issued boolean;
begin
  issued := (new.raw_app_meta_data->>'password_issue_id') is distinct from (old.raw_app_meta_data->>'password_issue_id');
  if new.encrypted_password is distinct from old.encrypted_password or issued then
    insert into reporting_private.blocked_sessions(session_id) select id from auth.sessions where user_id=new.id on conflict do nothing;
    update public.profiles set must_change_password=issued where id=new.id;
  end if;
  return new;
end $$;
revoke all on function reporting_private.auth_password_changed() from public,anon,authenticated;
create trigger workforce_password_changed after update of encrypted_password,raw_app_meta_data on auth.users
for each row execute function reporting_private.auth_password_changed();

-- A disabled profile also blocks Auth login, not just application reads. This
-- transaction covers direct owner changes and partial/retried Edge operations.
create function reporting_private.sync_account_access() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not new.active then
    update auth.users set banned_until=greatest(coalesce(banned_until,clock_timestamp()),clock_timestamp()+interval '100 years') where id=new.id;
    delete from auth.refresh_tokens where user_id::text=new.id::text;
    delete from auth.sessions where user_id=new.id;
    update public.devices set active=false where employee_id=new.id;
  elsif tg_op='UPDATE' and not old.active then
    update auth.users set banned_until=null where id=new.id;
  end if;
  return new;
end $$;
revoke all on function reporting_private.sync_account_access() from public,anon,authenticated;
create trigger profiles_sync_account_access after insert or update of active on public.profiles for each row execute function reporting_private.sync_account_access();
update auth.users u set banned_until=greatest(coalesce(u.banned_until,clock_timestamp()),clock_timestamp()+interval '100 years')
  from public.profiles p where p.id=u.id and not p.active;
delete from auth.refresh_tokens r using public.profiles p where r.user_id::text=p.id::text and not p.active;
delete from auth.sessions s using public.profiles p where s.user_id=p.id and not p.active;
update public.devices d set active=false from public.profiles p where d.employee_id=p.id and not p.active;

drop policy profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using(public.is_owner() or (id=auth.uid() and public.app_session_valid()));
-- Restrictive policies cannot be bypassed by another permissive policy.
create policy profiles_security_boundary on public.profiles as restrictive for all to authenticated
  using(public.app_session_valid() and (public.is_owner() or id=auth.uid()))
  with check(public.app_session_valid() and (public.is_owner() or id=auth.uid()));
create policy attendance_security_boundary on public.attendance as restrictive for all to authenticated
  using(public.is_owner() or (public.is_active_employee() and employee_id=auth.uid()))
  with check(public.is_owner() or (public.is_active_employee() and employee_id=auth.uid()));
create policy devices_security_boundary on public.devices as restrictive for all to authenticated
  using(public.is_owner() or (public.is_active_employee() and employee_id=auth.uid()))
  with check(public.is_owner() or (public.is_active_employee() and employee_id=auth.uid()));
create policy locations_security_boundary on public.employee_locations as restrictive for all to authenticated
  using(public.is_owner() or (public.is_active_employee() and employee_id=auth.uid()))
  with check(public.is_owner() or (public.is_active_employee() and employee_id=auth.uid()));
create policy tasks_security_boundary on public.tasks as restrictive for all to authenticated
  using(public.is_owner() or (public.is_active_employee() and assigned_to=auth.uid()))
  with check(public.is_owner() or (public.is_active_employee() and assigned_to=auth.uid()));
create policy photos_security_boundary on public.task_photos as restrictive for all to authenticated
  using(public.is_owner() or (public.is_active_employee() and (storage.foldername(storage_path))[1]=auth.uid()::text
    and (storage.foldername(storage_path))[2]=task_id::text and exists(select 1 from public.tasks t where t.id=task_id and t.assigned_to=auth.uid())))
  with check(public.is_active_employee() and (storage.foldername(storage_path))[1]=auth.uid()::text
    and (storage.foldername(storage_path))[2]=task_id::text and exists(select 1 from public.tasks t where t.id=task_id and t.assigned_to=auth.uid()));
create policy settings_security_boundary on public.company_settings as restrictive for all to authenticated using(public.is_owner()) with check(public.is_owner());

create policy photo_objects_security_read on storage.objects as restrictive for select to authenticated
  using(bucket_id<>'task-photos' or public.is_owner() or (public.is_active_employee() and (storage.foldername(name))[1]=auth.uid()::text
    and exists(select 1 from public.tasks t where t.id::text=(storage.foldername(name))[2] and t.assigned_to=auth.uid())));
create policy photo_objects_security_insert on storage.objects as restrictive for insert to authenticated
  with check(bucket_id<>'task-photos' or (public.is_active_employee() and cardinality(storage.foldername(name))=2 and (storage.foldername(name))[1]=auth.uid()::text
    and name ~ '\.(jpg|jpeg|png|webp)$' and exists(select 1 from public.tasks t where t.id::text=(storage.foldername(name))[2] and t.assigned_to=auth.uid() and t.status='in_progress')));
update storage.buckets set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'] where id='task-photos';

create or replace function public.accept_location_consent() returns timestamptz
language plpgsql security definer set search_path='' as $$
declare accepted timestamptz;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode='42501'; end if;
  update public.profiles set location_consent_at=coalesce(location_consent_at,clock_timestamp()) where id=auth.uid() returning location_consent_at into accepted;
  return accepted;
end $$;
notify pgrst,'reload schema';
commit;
