begin;

-- 007 already belongs to employee grants; use the next migration version.
alter table public.task_photos
  add column captured_at timestamptz not null default now(),
  add column capture_lat double precision,
  add column capture_lng double precision,
  add column source text not null default 'camera' check(source='camera'),
  add column capture_id uuid unique,
  add column location_missing boolean generated always as (capture_lat is null or capture_lng is null) stored,
  add constraint photo_capture_coordinates check(
    (capture_lat is null)=(capture_lng is null) and
    (capture_lat is null or (capture_lat between -90 and 90 and capture_lng between -180 and 180))
  );
-- Older evidence has no verified shutter time. Preserve its server upload time;
-- a null capture_id lets the UI identify it as a legacy photo.
update public.task_photos set captured_at=uploaded_at;

create table reporting_private.photo_capture_tickets (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  type text not null check(type in ('before','after')),
  captured_at timestamptz not null default clock_timestamp(),
  storage_path text not null unique
);
revoke all on reporting_private.photo_capture_tickets from public,anon,authenticated;
create index photo_capture_tickets_employee_idx on reporting_private.photo_capture_tickets(employee_id,captured_at);
alter table reporting_private.photo_capture_tickets enable row level security;

-- The shutter requests this RPC. Its timestamp is stamped into the image and
-- later copied into task_photos; client clocks/timestamps are never accepted.
create function public.issue_task_photo_capture(p_task_id uuid,p_type text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare capture_uuid uuid:=gen_random_uuid(); capture_row reporting_private.photo_capture_tickets; employee_name text;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode='42501'; end if;
  perform 1 from public.tasks where id=p_task_id and assigned_to=auth.uid() and status='in_progress' for update;
  if not found or p_type not in ('before','after') or p_type is null then raise exception 'Capture a photo for your in-progress task.' using errcode='42501'; end if;
  delete from reporting_private.photo_capture_tickets where employee_id=auth.uid() and captured_at<clock_timestamp()-interval '7 days';
  insert into reporting_private.photo_capture_tickets(id,employee_id,task_id,type,storage_path)
    values(capture_uuid,auth.uid(),p_task_id,p_type,auth.uid()::text||'/'||p_task_id::text||'/'||p_type||'-'||capture_uuid::text||'.jpg') returning * into capture_row;
  select coalesce(nullif(trim(full_name),''),'Employee') into employee_name from public.profiles where id=auth.uid();
  return jsonb_build_object('capture_id',capture_row.id,'captured_at',capture_row.captured_at,
    'storage_path',capture_row.storage_path,'employee_name',employee_name);
end $$;
revoke all on function public.issue_task_photo_capture(uuid,text) from public,anon,authenticated;
grant execute on function public.issue_task_photo_capture(uuid,text) to authenticated;

create function reporting_private.guard_photo_capture() returns trigger
language plpgsql security definer set search_path='' as $$
declare capture_row reporting_private.photo_capture_tickets;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode='42501'; end if;
  delete from reporting_private.photo_capture_tickets where id=new.capture_id and employee_id=auth.uid()
    and task_id=new.task_id and type=new.type and storage_path=new.storage_path returning * into capture_row;
  if not found then raise exception 'A new camera capture is required.' using errcode='22023'; end if;
  new.captured_at:=capture_row.captured_at;
  new.source:='camera';
  return new;
end $$;
revoke all on function reporting_private.guard_photo_capture() from public,anon,authenticated;
create trigger task_photos_capture_validate before insert on public.task_photos for each row execute function reporting_private.guard_photo_capture();

-- Preserve the existing invoker/RLS boundary and own-folder Storage rules.
-- Remove the old overload so cached gallery-enabled clients cannot attach files.
drop function public.register_task_photo(uuid,text,text);
create function public.register_task_photo(p_task_id uuid,p_type text,p_storage_path text,p_capture_id uuid,
  p_capture_lat double precision default null,p_capture_lng double precision default null) returns public.task_photos
language plpgsql security invoker set search_path='' as $$
declare result public.task_photos;
begin
  if not public.is_active_employee() then raise exception 'An active employee account is required.' using errcode='42501'; end if;
  perform 1 from public.tasks where id=p_task_id and assigned_to=auth.uid() for update;
  if not found then raise exception 'This task is not assigned to you.' using errcode='42501'; end if;
  select * into result from public.task_photos where storage_path=p_storage_path and task_id=p_task_id and type=p_type and capture_id=p_capture_id;
  if found then return result; end if;
  insert into public.task_photos(task_id,type,storage_path,capture_id,capture_lat,capture_lng)
    values(p_task_id,p_type,p_storage_path,p_capture_id,p_capture_lat,p_capture_lng) returning * into result;
  return result;
end $$;
revoke all on function public.register_task_photo(uuid,text,text,uuid,double precision,double precision) from public,anon,authenticated;
grant execute on function public.register_task_photo(uuid,text,text,uuid,double precision,double precision) to authenticated;
grant insert(capture_id,capture_lat,capture_lng) on public.task_photos to authenticated;

-- No policies, bucket visibility, MIME allowlist or upload limits are changed.
notify pgrst,'reload schema';
commit;
