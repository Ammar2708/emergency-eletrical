begin;

alter table public.tasks drop constraint tasks_status_check;
alter table public.tasks add constraint tasks_status_check check (status in ('pending', 'in_progress', 'completed', 'cancelled'));
alter table public.tasks add column assigned_at timestamptz, add column started_at timestamptz, add column cancelled_at timestamptz;
-- Existing assignment time is represented by creation time; unknown start times remain unknown.
update public.tasks set assigned_at = created_at where assigned_to is not null;
create index tasks_status_created_idx on public.tasks(status, created_at desc);

update storage.buckets set public = false, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'] where id = 'task-photos';

create function public.guard_task_rules() returns trigger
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
            where p.task_id = old.id and p.type in ('before','after')) <> 2 then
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
revoke all on function public.guard_task_rules() from public, anon, authenticated;
create trigger tasks_enforce_rules before insert or update on public.tasks for each row execute function public.guard_task_rules();
revoke update(completed_at) on public.tasks from authenticated;
revoke insert on public.tasks from authenticated;
grant insert(title,description,assigned_to,created_by,dest_lat,dest_lng,dest_address) on public.tasks to authenticated;

-- Metadata cannot stand in for a file: require the actual private Storage object.
-- Lock the parent so uploads and completion serialize against each other.
create function public.guard_task_photo() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare task public.tasks; obj storage.objects;
begin
  select * into task from public.tasks where id = new.task_id for update;
  if not public.is_active_employee() or task.assigned_to is distinct from auth.uid() or task.status <> 'in_progress' then
    raise exception 'Photos can only be added to your in-progress task.' using errcode = '42501';
  end if;
  if cardinality(storage.foldername(new.storage_path)) <> 2 or (storage.foldername(new.storage_path))[1] <> auth.uid()::text or
     (storage.foldername(new.storage_path))[2] <> new.task_id::text or new.storage_path !~ '\.(jpg|jpeg|png|webp)$' then
    raise exception 'Use your own employee/task image folder.' using errcode = '42501';
  end if;
  if new.type = 'after' and not exists(select 1 from public.task_photos where task_id = new.task_id and type = 'before') then
    raise exception 'Upload the BEFORE photo before the AFTER photo.' using errcode = '23514';
  end if;
  select * into obj from storage.objects where bucket_id = 'task-photos' and name = new.storage_path;
  if not found or coalesce(obj.metadata->>'mimetype','') not in ('image/jpeg','image/png','image/webp') or
    coalesce((obj.metadata->>'size')::numeric,0) not between 1 and 5242880 then
    raise exception 'Upload a valid image of at most 5 MB before saving the photo record.' using errcode = '23514';
  end if;
  new.uploaded_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.guard_task_photo() from public, anon, authenticated;
create trigger task_photos_validate before insert on public.task_photos for each row execute function public.guard_task_photo();
revoke insert on public.task_photos from authenticated;
grant insert(task_id,type,storage_path) on public.task_photos to authenticated;

-- Idempotent retry after a successful file upload or a lost metadata response.
create function public.register_task_photo(p_task_id uuid, p_type text, p_storage_path text) returns public.task_photos
language plpgsql security invoker set search_path = '' as $$
declare result public.task_photos;
begin
  if not public.is_active_employee() then raise exception 'An active employee account is required.' using errcode = '42501'; end if;
  perform 1 from public.tasks where id = p_task_id and assigned_to = auth.uid() for update;
  if not found then raise exception 'This task is not assigned to you.' using errcode = '42501'; end if;
  select * into result from public.task_photos where storage_path = p_storage_path and task_id = p_task_id and type = p_type;
  if found then return result; end if;
  insert into public.task_photos(task_id,type,storage_path) values(p_task_id,p_type,p_storage_path) returning * into result;
  return result;
end $$;
revoke all on function public.register_task_photo(uuid,text,text) from public, anon, authenticated;
grant execute on function public.register_task_photo(uuid,text,text) to authenticated;

drop policy task_photos_objects_insert_self on storage.objects;
create policy task_photos_objects_insert_self on storage.objects for insert to authenticated with check (
  bucket_id = 'task-photos' and public.is_active_employee() and cardinality(storage.foldername(name)) = 2
  and (storage.foldername(name))[1] = auth.uid()::text and name ~ '\.(jpg|jpeg|png|webp)$'
  and exists(select 1 from public.tasks t where t.id::text = (storage.foldername(name))[2] and t.assigned_to = auth.uid() and t.status = 'in_progress')
);
create policy task_photos_objects_immutable_update on storage.objects as restrictive for update to authenticated
  using(bucket_id <> 'task-photos') with check(bucket_id <> 'task-photos');
create policy task_photos_objects_immutable_delete on storage.objects as restrictive for delete to authenticated
  using(bucket_id <> 'task-photos');

do $$ declare tab text; begin
  foreach tab in array array['tasks','task_photos'] loop
    if not exists(select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tab) then
      execute format('alter publication supabase_realtime add table public.%I', tab);
    end if;
  end loop;
end $$;
commit;
