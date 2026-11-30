begin;

-- Bucket, ticket, registration and app settings share these defaults.
create function reporting_private.task_photo_limits()
returns table (max_before integer, max_after integer, max_bytes integer, mime_types text[])
language sql immutable set search_path='' as $$
  select 10, 10, 3 * 1024 * 1024, array['image/jpeg', 'image/webp']::text[];
$$;

update storage.buckets b
set public=false, file_size_limit=l.max_bytes, allowed_mime_types=l.mime_types
from reporting_private.task_photo_limits() l where b.id='task-photos';

alter table public.task_photos
  add column position integer,
  add column deleted_at timestamptz,
  add column deleted_by uuid,
  add column deleted_by_name text,
  add column capture_time_estimated boolean not null default false,
  add constraint task_photo_removal_check check (
    (deleted_at is null and deleted_by is null and deleted_by_name is null) or
    (deleted_at is not null and deleted_by is not null and deleted_by_name is not null)
  );

-- Preserve every existing row, including historical images outside the new format limits.
with ordered as (
  select id, row_number() over (partition by task_id, type order by uploaded_at, id) as position
  from public.task_photos
)
update public.task_photos p set position=o.position from ordered o where p.id=o.id;

alter table public.task_photos alter column position set not null,
  add constraint task_photo_position_positive check (position > 0),
  add constraint task_photo_position_key unique (task_id,type,position);
create index task_photos_active_idx on public.task_photos(task_id,type) where deleted_at is null;

alter table reporting_private.photo_capture_tickets
  add column mime_type text not null default 'image/jpeg',
  add column capture_time_estimated boolean not null default false;
create index photo_capture_tickets_task_type_idx on reporting_private.photo_capture_tickets(task_id,type);

-- A clock reference is scoped to the assigned employee and task. Retain it for
-- the same seven-day window as an unused capture ticket.
create table reporting_private.task_photo_clocks (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  server_at timestamptz not null default date_trunc('milliseconds', clock_timestamp())
);
alter table reporting_private.task_photo_clocks enable row level security;
revoke all on reporting_private.task_photo_clocks from public,anon,authenticated;
create index task_photo_clocks_employee_idx on reporting_private.task_photo_clocks(employee_id,server_at);

create function public.task_photo_settings(p_task_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare limits record; anchor reporting_private.task_photo_clocks; employee_name text;
begin
  if not (public.is_owner() or (public.is_active_employee() and exists(
    select 1 from public.tasks where id=p_task_id and assigned_to=auth.uid()
  ))) then raise exception 'Task photo access is required.' using errcode='42501'; end if;
  select * into limits from reporting_private.task_photo_limits();
  if public.is_active_employee() and exists(
    select 1 from public.tasks where id=p_task_id and assigned_to=auth.uid() and status='in_progress'
  ) then
    delete from reporting_private.task_photo_clocks
      where employee_id=auth.uid() and server_at<clock_timestamp()-interval '7 days';
    insert into reporting_private.task_photo_clocks(task_id,employee_id)
      values (p_task_id,auth.uid()) returning * into anchor;
    select coalesce(nullif(trim(full_name),''),'Employee') into employee_name from public.profiles where id=auth.uid();
  end if;
  return to_jsonb(limits) || jsonb_build_object(
    'clock_id',anchor.id,'server_at',anchor.server_at,'employee_name',employee_name
  );
end $$;

create function reporting_private.lock_photo_task(p_task_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_active_employee() then
    raise exception 'Active employee access is required.' using errcode='42501';
  end if;
  perform 1 from public.tasks where id=p_task_id and assigned_to=auth.uid() and status='in_progress' for update;
  if not found then raise exception 'Use your assigned in-progress task.' using errcode='42501'; end if;
end $$;

create function reporting_private.check_task_photo_limit(p_task uuid,p_type text,p_include_staged boolean default false)
returns void language plpgsql set search_path='' as $$
declare photo_limit integer; active_count integer; staged_count integer:=0;
begin
  select case p_type when 'before' then max_before else max_after end into photo_limit
    from reporting_private.task_photo_limits();
  select count(*) into active_count from public.task_photos
    where task_id=p_task and type=p_type and deleted_at is null;
  if p_include_staged then
    select count(*) into staged_count from reporting_private.photo_capture_tickets t
      join storage.objects o on o.bucket_id='task-photos' and o.name=t.storage_path
      where t.task_id=p_task and t.type=p_type and t.captured_at>=clock_timestamp()-interval '7 days';
  end if;
  if active_count+staged_count>=photo_limit then
    raise exception 'The % photo limit of % has been reached.',p_type,photo_limit using errcode='PT409';
  end if;
end $$;

-- Optional clock arguments identify an offline shutter event. The reported
-- elapsed time is bounded to the server-issued clock interval and marked estimated.
drop function public.issue_task_photo_capture(uuid,text);
create function public.issue_task_photo_capture(
  p_task_id uuid, p_type text, p_mime_type text default 'image/jpeg',
  p_capture_id uuid default null, p_clock_id uuid default null, p_elapsed_ms bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare capture_uuid uuid:=coalesce(p_capture_id,gen_random_uuid());
  capture_row reporting_private.photo_capture_tickets;
  employee_name text; anchor timestamptz; stamp timestamptz:=clock_timestamp();
begin
  perform reporting_private.lock_photo_task(p_task_id);
  if p_type is null or p_type not in ('before','after') or p_mime_type is null or
     not exists(select 1 from reporting_private.task_photo_limits() where p_mime_type=any(mime_types)) or
     (p_clock_id is null)<>(p_elapsed_ms is null) or (p_capture_id is null)<>(p_clock_id is null) then
    raise exception 'Invalid photo capture settings.' using errcode='22023';
  end if;
  if p_clock_id is not null then
    select server_at into anchor from reporting_private.task_photo_clocks
      where id=p_clock_id and task_id=p_task_id and employee_id=auth.uid();
    if not found or anchor<stamp-interval '7 days' or p_elapsed_ms not between 0 and 604800000 then
      raise exception 'The offline capture clock has expired or is invalid.' using errcode='PT410';
    end if;
    stamp:=anchor+p_elapsed_ms*interval '1 millisecond';
    if stamp>clock_timestamp() then
      raise exception 'The capture time is outside the server clock interval.' using errcode='22023';
    end if;
  end if;
  select * into capture_row from reporting_private.photo_capture_tickets where id=capture_uuid;
  if found then
    if (capture_row.task_id,capture_row.employee_id,capture_row.type,capture_row.mime_type,capture_row.captured_at)
      is distinct from (p_task_id,auth.uid(),p_type,p_mime_type,stamp) then
      raise exception 'The capture ticket is already in use.' using errcode='22023';
    end if;
  else
    if exists(select 1 from public.task_photos where capture_id=capture_uuid) then
      raise exception 'The capture ticket has already been used.' using errcode='22023';
    end if;
    delete from reporting_private.photo_capture_tickets
      where employee_id=auth.uid() and captured_at<clock_timestamp()-interval '7 days';
    perform reporting_private.check_task_photo_limit(p_task_id,p_type,true);
    insert into reporting_private.photo_capture_tickets(id,employee_id,task_id,type,storage_path,captured_at,mime_type,capture_time_estimated)
      values(capture_uuid,auth.uid(),p_task_id,p_type,
        auth.uid()::text||'/'||p_task_id::text||'/'||p_type||'-'||capture_uuid::text||
          case p_mime_type when 'image/webp' then '.webp' else '.jpg' end,
        stamp,p_mime_type,p_clock_id is not null) returning * into capture_row;
  end if;
  select coalesce(nullif(trim(full_name),''),'Employee') into employee_name from public.profiles where id=auth.uid();
  return jsonb_build_object('capture_id',capture_row.id,'captured_at',capture_row.captured_at,
    'storage_path',capture_row.storage_path,'employee_name',employee_name);
end $$;

drop trigger task_photos_capture_validate on public.task_photos;
drop trigger task_photos_validate on public.task_photos;
drop function reporting_private.guard_photo_capture();
drop function public.guard_task_photo();
drop policy photos_insert_self on public.task_photos;
revoke insert(task_id,type,storage_path,capture_id,capture_lat,capture_lng) on public.task_photos from authenticated;

-- Employee uploads go through the byte-validating Edge Function. Its first
-- operation uses the employee JWT to authorize the exact ticket and folder.
drop policy task_photos_objects_insert_self on storage.objects;
drop policy photo_objects_security_insert on storage.objects;
create policy photo_objects_security_insert on storage.objects as restrictive for insert to authenticated
  with check(bucket_id<>'task-photos');

create function public.authorize_task_photo_upload(p_capture_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ticket reporting_private.photo_capture_tickets; limits record;
begin
  select * into ticket from reporting_private.photo_capture_tickets
    where id=p_capture_id and employee_id=auth.uid() and captured_at>=clock_timestamp()-interval '7 days';
  if not found then raise exception 'A valid, unused capture ticket is required.' using errcode='42501'; end if;
  perform reporting_private.lock_photo_task(ticket.task_id);
  if not exists(select 1 from storage.objects where bucket_id='task-photos' and name=ticket.storage_path) then
    perform reporting_private.check_task_photo_limit(ticket.task_id,ticket.type,true);
  end if;
  select * into limits from reporting_private.task_photo_limits();
  return jsonb_build_object('storage_path',ticket.storage_path,'mime_type',ticket.mime_type,'max_bytes',limits.max_bytes);
end $$;

create function reporting_private.valid_task_photo_object(p_metadata jsonb,p_mime_type text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(p_metadata->>'mimetype'=p_mime_type and p_mime_type=any(l.mime_types)
    and case when p_metadata->>'size' ~ '^[0-9]{1,15}$'
      then (p_metadata->>'size')::bigint between 1 and l.max_bytes else false end,false)
  from reporting_private.task_photo_limits() l;
$$;

-- Check the final Storage write under the same parent lock as registration,
-- removal and completion. The Storage service can probe with partial metadata.
create function reporting_private.validate_task_photo_object() returns trigger
language plpgsql security definer set search_path='' as $$
declare ticket reporting_private.photo_capture_tickets; parent public.tasks;
begin
  select * into ticket from reporting_private.photo_capture_tickets where storage_path=new.name
    and captured_at>=clock_timestamp()-interval '7 days';
  if not found then raise exception 'A valid task photo ticket is required.' using errcode='42501'; end if;
  select * into parent from public.tasks where id=ticket.task_id for update;
  if parent.assigned_to is distinct from ticket.employee_id or parent.status is distinct from 'in_progress' or
      not exists(select 1 from public.profiles where id=ticket.employee_id and role='employee' and active) or
      not exists(select 1 from reporting_private.photo_capture_tickets where id=ticket.id) then
    raise exception 'The task is locked or has changed assignment.' using errcode='42501';
  end if;
  if coalesce(new.metadata ? 'size',false) and
    not reporting_private.valid_task_photo_object(new.metadata,ticket.mime_type) then
    raise exception 'Invalid task photo type or size.' using errcode='23514';
  end if;
  if not exists(select 1 from storage.objects where bucket_id='task-photos' and name=new.name) then
    perform reporting_private.check_task_photo_limit(ticket.task_id,ticket.type,true);
  end if;
  return new;
end $$;
create trigger validate_task_photo_object before insert or update on storage.objects
  for each row when (new.bucket_id='task-photos') execute function reporting_private.validate_task_photo_object();

create or replace function public.register_task_photo(p_task_id uuid,p_type text,p_storage_path text,p_capture_id uuid,
  p_capture_lat double precision default null,p_capture_lng double precision default null) returns public.task_photos
language plpgsql security definer set search_path='' as $$
declare result public.task_photos; ticket reporting_private.photo_capture_tickets; object_metadata jsonb; next_position integer;
begin
  -- An exact retry returns the original active row, even if completion won
  -- the race after it committed. No new association is made in that case.
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode='42501'; end if;
  perform 1 from public.tasks where id=p_task_id and assigned_to=auth.uid() for update;
  if not found then raise exception 'Use your assigned task.' using errcode='42501'; end if;
  select * into result from public.task_photos where task_id=p_task_id and type=p_type and storage_path=p_storage_path
    and capture_id=p_capture_id and deleted_at is null and (storage.foldername(storage_path))[1]=auth.uid()::text;
  if found then return result; end if;
  perform reporting_private.lock_photo_task(p_task_id);
  select * into ticket from reporting_private.photo_capture_tickets where id=p_capture_id and employee_id=auth.uid()
    and task_id=p_task_id and type=p_type and storage_path=p_storage_path and captured_at>=clock_timestamp()-interval '7 days';
  if not found then raise exception 'A new camera capture for this photo set is required.' using errcode='22023'; end if;
  perform reporting_private.check_task_photo_limit(p_task_id,p_type);
  if p_type='after' and not exists(select 1 from public.task_photos where task_id=p_task_id and type='before' and deleted_at is null) then
    raise exception 'Save a BEFORE photo before saving an AFTER photo.' using errcode='23514';
  end if;
  select metadata into object_metadata from storage.objects where bucket_id='task-photos' and name=p_storage_path;
  if not found or not reporting_private.valid_task_photo_object(object_metadata,ticket.mime_type) then
    raise exception 'Upload a valid task photo before saving it.' using errcode='23514';
  end if;
  select coalesce(max(position),0)+1 into next_position from public.task_photos where task_id=p_task_id and type=p_type;
  insert into public.task_photos(task_id,type,storage_path,capture_id,capture_lat,capture_lng,
    captured_at,uploaded_at,source,position,capture_time_estimated)
    values(p_task_id,p_type,p_storage_path,p_capture_id,p_capture_lat,p_capture_lng,
      ticket.captured_at,clock_timestamp(),'camera',next_position,ticket.capture_time_estimated) returning * into result;
  delete from reporting_private.photo_capture_tickets where id=ticket.id;
  return result;
end $$;

create function public.remove_task_photo(p_task_id uuid,p_photo_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare employee_name text;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode='42501'; end if;
  perform 1 from public.tasks where id=p_task_id and assigned_to=auth.uid() and status<>'completed' for update;
  if not found then raise exception 'Use your assigned task before completion.' using errcode='42501'; end if;
  select coalesce(nullif(trim(full_name),''),'Employee') into employee_name from public.profiles where id=auth.uid();
  update public.task_photos set deleted_at=clock_timestamp(),deleted_by=auth.uid(),deleted_by_name=employee_name
    where id=p_photo_id and task_id=p_task_id and deleted_at is null
      and (storage.foldername(storage_path))[1]=auth.uid()::text;
  if not found and not exists(select 1 from public.task_photos where id=p_photo_id and task_id=p_task_id
    and deleted_by=auth.uid()) then
    raise exception 'Only your own task photos can be removed.' using errcode='42501';
  end if;
end $$;

create policy task_photos_removed_read on public.task_photos as restrictive for select to authenticated
  using(deleted_at is null or public.is_owner());

create function public.cancel_task_photo_capture(p_capture_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare task uuid;
begin
  if not public.is_active_employee() then raise exception 'Active employee access is required.' using errcode='42501'; end if;
  select task_id into task from reporting_private.photo_capture_tickets where id=p_capture_id and employee_id=auth.uid();
  if not found then return; end if;
  perform 1 from public.tasks where id=task for update;
  delete from reporting_private.photo_capture_tickets where id=p_capture_id and employee_id=auth.uid();
end $$;
revoke all on function public.cancel_task_photo_capture(uuid) from public,anon,authenticated;
grant execute on function public.cancel_task_photo_capture(uuid) to authenticated;

-- Employees can sign only active, registered evidence. Use a definer to
-- distinguish removed objects from rows hidden by the photo RLS policy.
create function public.can_read_active_task_photo(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select public.is_active_employee() and (storage.foldername(p_path))[1]=auth.uid()::text and exists(
    select 1 from public.task_photos p join public.tasks t on t.id=p.task_id
    where p.storage_path=p_path and p.deleted_at is null and t.assigned_to=auth.uid()
  );
$$;
create policy photo_objects_removed_read on storage.objects as restrictive for select to authenticated
  using(bucket_id<>'task-photos' or public.is_owner() or public.can_read_active_task_photo(name));

revoke all on function public.task_photo_settings(uuid),public.issue_task_photo_capture(uuid,text,text,uuid,uuid,bigint),
  public.authorize_task_photo_upload(uuid),public.remove_task_photo(uuid,uuid),
  public.can_read_active_task_photo(text) from public,anon,authenticated;
grant execute on function public.task_photo_settings(uuid),public.issue_task_photo_capture(uuid,text,text,uuid,uuid,bigint),
  public.authorize_task_photo_upload(uuid),public.remove_task_photo(uuid,uuid),
  public.can_read_active_task_photo(text) to authenticated;

create or replace function public.guard_task_rules() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare owner_access boolean := public.is_owner(); trusted boolean;
begin
  select coalesce(bool_or(rolsuper or rolbypassrls),false) into trusted from pg_catalog.pg_roles where rolname = current_user;
  if tg_op = 'INSERT' then
    if not owner_access and not trusted then raise exception 'Only owners can create tasks.' using errcode = '42501'; end if;
    if new.status <> 'pending' then raise exception 'New tasks must be pending.' using errcode = '23514'; end if;
    if not trusted then new.created_by := auth.uid(); end if;
    new.created_at := clock_timestamp(); new.assigned_at := new.created_at;
    new.started_at := null; new.completed_at := null; new.cancelled_at := null;
  else
    if (new.id,new.created_by,new.created_at) is distinct from (old.id,old.created_by,old.created_at) then
      raise exception 'Task identity and creation history cannot be changed.' using errcode = '42501';
    end if;
    if owner_access or trusted then
      if old.status <> 'pending' or new.status not in ('pending','cancelled') then
        raise exception 'Owners can only edit, reassign or cancel pending tasks.' using errcode = '23514';
      end if;
      new.assigned_at := case when new.assigned_to is distinct from old.assigned_to then clock_timestamp() else old.assigned_at end;
      new.started_at := old.started_at; new.completed_at := old.completed_at;
      new.cancelled_at := case when new.status = 'cancelled' then clock_timestamp() else null end;
    else
      if not public.is_active_employee() or old.assigned_to <> auth.uid() then raise exception 'Only the assigned employee can work on this task.' using errcode = '42501'; end if;
      if (new.title,new.description,new.assigned_to,new.dest_lat,new.dest_lng,new.dest_address,new.assigned_at) is distinct from
         (old.title,old.description,old.assigned_to,old.dest_lat,old.dest_lng,old.dest_address,old.assigned_at) then
        raise exception 'Employees cannot edit task details or assignment.' using errcode = '42501';
      end if;
      if old.status = 'pending' and new.status = 'in_progress' then
        new.started_at := clock_timestamp(); new.completed_at := null; new.cancelled_at := null;
      elsif old.status = 'in_progress' and new.status = 'completed' then
        if (select count(distinct p.type) from public.task_photos p join storage.objects o on o.bucket_id = 'task-photos' and o.name = p.storage_path
            where p.task_id = old.id and p.deleted_at is null and p.type in ('before','after')) <> 2 then
          raise exception 'Both BEFORE and AFTER photos must be uploaded before completing the task.' using errcode = '23514';
        end if;
        new.started_at := old.started_at; new.completed_at := clock_timestamp(); new.cancelled_at := null;
      else
        raise exception 'Invalid task transition. Refresh the task and follow Start, BEFORE, AFTER, Complete.' using errcode = '23514';
      end if;
    end if;
  end if;
  if (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) and not exists
    (select 1 from public.profiles where id = new.assigned_to and role = 'employee' and active) then
    raise exception 'Assign the task to an active employee.' using errcode = '23514';
  end if;
  if length(trim(new.title)) = 0 or length(new.title) > 200 or length(coalesce(new.description,'')) > 5000 then
    raise exception 'A title (up to 200 characters) and description (up to 5000 characters) are required.' using errcode = '23514';
  end if;
  if (new.dest_lat is null) <> (new.dest_lng is null) or
    ((new.dest_lat is not null) <> (length(trim(coalesce(new.dest_address,''))) > 0)) then
    raise exception 'A destination needs an address, latitude and longitude together.' using errcode = '23514';
  end if;
  return new;
end $$;

create or replace function public.owner_reports(p_start_date date, p_end_date date, p_employee_id uuid default null) returns jsonb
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
    select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'completed_at',t.completed_at,
        'before_count',p.before_count,'after_count',p.after_count,'photo_paths',p.photo_paths)
        order by t.completed_at,t.id),'[]'::jsonb) into completed
      from public.tasks t
      cross join lateral (
        select count(*) filter (where type='before') as before_count,
          count(*) filter (where type='after') as after_count,
          coalesce(jsonb_agg(storage_path order by type desc,position) filter (where type_rank<=2),'[]'::jsonb) as photo_paths
        from (
          select type,position,storage_path,row_number() over(partition by type order by position) as type_rank
          from public.task_photos where task_id=t.id and deleted_at is null
        ) photos
      ) p
      where t.assigned_to=p_employee_id and t.status='completed'
        and t.completed_at>=range_start and t.completed_at<range_end and t.completed_at<=stamp;
    select e into total from jsonb_array_elements(summaries) e where e->>'employee_id' = p_employee_id::text;
    detail := jsonb_build_object('employee',person,'days',days,'totals',total,'completed_tasks',completed);
  end if;
  return jsonb_build_object('server_time',stamp,'time_zone','Asia/Dubai','start_date',p_start_date,'end_date',p_end_date,
    'settings',settings,'employees',staff,'summaries',summaries,'employee_report',detail);
end $$;

notify pgrst,'reload schema';
commit;

