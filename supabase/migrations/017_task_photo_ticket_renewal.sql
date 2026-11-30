begin;

-- Keep the server-verified shutter time immutable when refreshing an upload
-- authorization. An expired capture remains renewable for up to seven days.
alter table reporting_private.photo_capture_tickets add column expires_at timestamptz;
update reporting_private.photo_capture_tickets set expires_at=captured_at+interval '7 days';
alter table reporting_private.photo_capture_tickets alter column expires_at set not null;

create or replace function reporting_private.check_task_photo_limit(p_task uuid,p_type text,p_include_staged boolean default false)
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
      where t.task_id=p_task and t.type=p_type and t.expires_at>clock_timestamp();
  end if;
  if active_count+staged_count>=photo_limit then
    raise exception 'The % photo limit of % has been reached.',p_type,photo_limit using errcode='PT409';
  end if;
end $$;

create or replace function public.issue_task_photo_capture(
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
      where employee_id=auth.uid() and captured_at<=clock_timestamp()-interval '14 days';
    perform reporting_private.check_task_photo_limit(p_task_id,p_type,true);
    insert into reporting_private.photo_capture_tickets(id,employee_id,task_id,type,storage_path,captured_at,mime_type,capture_time_estimated,expires_at)
      values(capture_uuid,auth.uid(),p_task_id,p_type,
        auth.uid()::text||'/'||p_task_id::text||'/'||p_type||'-'||capture_uuid::text||
          case p_mime_type when 'image/webp' then '.webp' else '.jpg' end,
        stamp,p_mime_type,p_clock_id is not null,stamp+interval '7 days') returning * into capture_row;
  end if;
  select coalesce(nullif(trim(full_name),''),'Employee') into employee_name from public.profiles where id=auth.uid();
  return jsonb_build_object('capture_id',capture_row.id,'captured_at',capture_row.captured_at,
    'storage_path',capture_row.storage_path,'employee_name',employee_name);
end $$;

-- Lock the assigned task before re-reading the ticket. This also serializes
-- renewal with registration, cancellation and writes to the photo bucket.
create function reporting_private.lock_task_photo_ticket(p_capture_id uuid)
returns reporting_private.photo_capture_tickets language plpgsql set search_path='' as $$
declare ticket reporting_private.photo_capture_tickets;
begin
  if not public.is_active_employee() then
    raise exception 'Active employee access is required.' using errcode='PT401';
  end if;
  select * into ticket from reporting_private.photo_capture_tickets
    where id=p_capture_id and employee_id=auth.uid();
  if not found then raise exception 'A valid capture ticket is required.' using errcode='PT404'; end if;
  perform reporting_private.lock_photo_task(ticket.task_id);
  select * into ticket from reporting_private.photo_capture_tickets
    where id=p_capture_id and employee_id=auth.uid();
  if not found then raise exception 'A valid capture ticket is required.' using errcode='PT404'; end if;
  return ticket;
end $$;
revoke all on function reporting_private.lock_task_photo_ticket(uuid) from public, anon, authenticated;

create or replace function public.authorize_task_photo_upload(p_capture_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ticket reporting_private.photo_capture_tickets; limits record;
begin
  ticket:=reporting_private.lock_task_photo_ticket(p_capture_id);
  if ticket.expires_at<=clock_timestamp() then
    raise exception 'The capture ticket has expired.' using errcode='PT410';
  end if;
  if not exists(select 1 from storage.objects where bucket_id='task-photos' and name=ticket.storage_path) then
    perform reporting_private.check_task_photo_limit(ticket.task_id,ticket.type,true);
  end if;
  select * into limits from reporting_private.task_photo_limits();
  return jsonb_build_object('storage_path',ticket.storage_path,'mime_type',ticket.mime_type,'max_bytes',limits.max_bytes);
end $$;

create function public.renew_task_photo_capture(p_capture_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ticket reporting_private.photo_capture_tickets; renewed_at timestamptz;
begin
  ticket:=reporting_private.lock_task_photo_ticket(p_capture_id);
  renewed_at:=clock_timestamp();
  if ticket.captured_at<=renewed_at-interval '14 days' then
    raise exception 'The capture is past the renewal window.' using errcode='PT410';
  end if;
  if ticket.expires_at<=renewed_at then
    -- A staged image counts against the task limit again once renewed.
    perform reporting_private.check_task_photo_limit(ticket.task_id,ticket.type,true);
    update reporting_private.photo_capture_tickets
      set expires_at=least(renewed_at+interval '7 days',ticket.captured_at+interval '14 days')
      where id=ticket.id;
  end if;
  return jsonb_build_object('capture_id',ticket.id,'captured_at',ticket.captured_at,'storage_path',ticket.storage_path);
end $$;
revoke all on function public.renew_task_photo_capture(uuid) from public, anon, authenticated;
grant execute on function public.renew_task_photo_capture(uuid) to authenticated;

create or replace function reporting_private.validate_task_photo_object() returns trigger
language plpgsql security definer set search_path='' as $$
declare ticket reporting_private.photo_capture_tickets; parent public.tasks;
begin
  select * into ticket from reporting_private.photo_capture_tickets where storage_path=new.name;
  if not found then raise exception 'A valid task photo ticket is required.' using errcode='42501'; end if;
  select * into parent from public.tasks where id=ticket.task_id for update;
  select * into ticket from reporting_private.photo_capture_tickets where storage_path=new.name;
  if not found then raise exception 'A valid task photo ticket is required.' using errcode='42501'; end if;
  if ticket.expires_at<=clock_timestamp() then
    raise exception 'The capture ticket has expired.' using errcode='PT410';
  end if;
  if parent.assigned_to is distinct from ticket.employee_id or parent.status is distinct from 'in_progress' or
      not exists(select 1 from public.profiles where id=ticket.employee_id and role='employee' and active) then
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
    and task_id=p_task_id and type=p_type and storage_path=p_storage_path;
  if not found then raise exception 'A new camera capture for this photo set is required.' using errcode='22023'; end if;
  if ticket.expires_at<=clock_timestamp() then
    raise exception 'The capture ticket has expired.' using errcode='PT410';
  end if;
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

notify pgrst, 'reload schema';
commit;
