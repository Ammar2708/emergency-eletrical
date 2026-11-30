do $$
declare
  owner_id uuid:=gen_random_uuid(); employee uuid:=gen_random_uuid(); other_employee uuid:=gen_random_uuid();
  owner_session uuid:=gen_random_uuid(); employee_session uuid:=gen_random_uuid(); other_session uuid:=gen_random_uuid();
  job uuid; other_job uuid; ticket jsonb; first_before public.task_photos; row_photo public.task_photos;
  first_after public.task_photos; settings jsonb; staged jsonb; report jsonb; stamp timestamptz; i integer;
begin
  begin
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{}',true);
    insert into auth.users(id) values(owner_id),(employee),(other_employee);
    insert into public.profiles(id,role,full_name,location_consent_at) values
      (owner_id,'owner','Photo Owner',null),(employee,'employee','Camera Employee',now()),(other_employee,'employee','Other Employee',now());
    insert into auth.sessions(id,user_id) values(owner_session,owner_id),(employee_session,employee),(other_session,other_employee);
    if not exists(select 1 from storage.buckets where id='task-photos' and not public
      and file_size_limit=3145728 and allowed_mime_types=array['image/jpeg','image/webp']) then
      raise exception 'Invalid photo bucket limits';
    end if;
    if has_table_privilege('authenticated','public.task_photos','UPDATE') or
      has_column_privilege('authenticated','public.task_photos','task_id','INSERT') or
      has_function_privilege('anon','public.remove_task_photo(uuid,uuid)','EXECUTE') then
      raise exception 'Client writes must use authorized functions';
    end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','session_id',owner_session)::text,true);
    set local role authenticated;
    insert into public.tasks(title,assigned_to) values('Multiple photo task',employee) returning id into job;
    insert into public.tasks(title,assigned_to) values('Other photo assignment',other_employee) returning id into other_job;

    perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'role','authenticated','session_id',employee_session)::text,true);
    update public.tasks set status='in_progress' where id=job;
    begin
      perform public.issue_task_photo_capture(other_job,'before');
      raise exception 'Another employee task was accepted';
    exception when insufficient_privilege then null; end;
    begin
      update public.tasks set status='completed' where id=job;
      raise exception 'Completed with no evidence';
    exception when check_violation then null; end;

    settings:=public.task_photo_settings(job);
    if (settings->>'max_before')::int<>10 or (settings->>'max_after')::int<>10 or settings->>'clock_id' is null then
      raise exception 'Missing capture clock or limits';
    end if;
    begin
      perform public.issue_task_photo_capture(job,'before','image/png');
      raise exception 'Issued a PNG ticket';
    exception when invalid_parameter_value then null; end;
    stamp:=clock_timestamp();
    ticket:=public.issue_task_photo_capture(job,'before');
    if (ticket->>'captured_at')::timestamptz not between stamp and clock_timestamp() then
      raise exception 'Online timestamp must come from the server';
    end if;
    begin
      insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/jpeg","size":1024}');
      raise exception 'Direct upload bypassed byte validation';
    exception when insufficient_privilege then null; end;

    -- The service uploads only after the employee's JWT authorizes the exact path.
    if public.authorize_task_photo_upload((ticket->>'capture_id')::uuid)->>'storage_path'<>ticket->>'storage_path' then
      raise exception 'Upload was not bound to its ticket';
    end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',other_employee,'role','authenticated','session_id',other_session)::text,true);
    begin
      perform public.authorize_task_photo_upload((ticket->>'capture_id')::uuid);
      raise exception 'Another employee ticket could be uploaded';
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'role','authenticated','session_id',employee_session)::text,true);
    reset role;
    begin
      insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/png","size":1024}');
      raise exception 'Accepted a wrong file type';
    exception when check_violation then null; end;
    begin
      insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/jpeg","size":3145729}');
      raise exception 'Accepted an oversize image';
    exception when check_violation then null; end;
    insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/jpeg","size":1024}');
    set local role authenticated;
    begin
      perform public.register_task_photo(job,'after',ticket->>'storage_path',(ticket->>'capture_id')::uuid);
      raise exception 'BEFORE ticket was accepted for AFTER';
    exception when invalid_parameter_value then null; end;
    first_before:=public.register_task_photo(job,'before',ticket->>'storage_path',(ticket->>'capture_id')::uuid,25.2,55.3);
    if first_before.position<>1 or first_before.captured_at<>(ticket->>'captured_at')::timestamptz or
      first_before.capture_lat<>25.2 or first_before.source<>'camera' then
      raise exception 'Incorrect first photo metadata';
    end if;
    row_photo:=public.register_task_photo(job,'before',ticket->>'storage_path',(ticket->>'capture_id')::uuid);
    if row_photo.id<>first_before.id then raise exception 'Exact retry created a second photo'; end if;
    begin
      perform public.register_task_photo(job,'before',first_before.storage_path||'-copy',(ticket->>'capture_id')::uuid);
      raise exception 'A used ticket attached a different object';
    exception when invalid_parameter_value then null; end;
    begin
      perform public.authorize_task_photo_upload((ticket->>'capture_id')::uuid);
      raise exception 'Consumed ticket could upload again';
    exception when insufficient_privilege then null; end;
    begin
      update public.tasks set status='completed' where id=job;
      raise exception 'Completed without an AFTER photo';
    exception when check_violation then null; end;
    for i in 2..10 loop
      ticket:=public.issue_task_photo_capture(job,'before');
      reset role;
      insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/jpeg","size":1024}');
      set local role authenticated;
      row_photo:=public.register_task_photo(job,'before',ticket->>'storage_path',(ticket->>'capture_id')::uuid);
      if row_photo.position<>i then raise exception 'Unstable BEFORE sequence'; end if;
    end loop;
    begin
      perform public.issue_task_photo_capture(job,'before');
      raise exception 'Accepted a ticket above the BEFORE limit';
    exception when sqlstate 'PT409' then null; end;
    perform public.remove_task_photo(job,first_before.id);
    if exists(select 1 from public.task_photos where id=first_before.id) or
      exists(select 1 from storage.objects where name=first_before.storage_path) then
      raise exception 'Employee could still read removed evidence';
    end if;
    begin
      perform public.register_task_photo(job,'before',first_before.storage_path,first_before.capture_id);
      raise exception 'Reused ticket for a removed photo';
    exception when invalid_parameter_value then null; end;
    ticket:=public.issue_task_photo_capture(job,'before','image/webp',gen_random_uuid(),(settings->>'clock_id')::uuid,0);
    reset role;
    insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/webp","size":3145728}');
    set local role authenticated;
    row_photo:=public.register_task_photo(job,'before',ticket->>'storage_path',(ticket->>'capture_id')::uuid);
    if row_photo.position<>11 or not row_photo.capture_time_estimated or row_photo.captured_at<>(settings->>'server_at')::timestamptz then
      raise exception 'Retake sequence or offline time was not preserved';
    end if;

    for i in 1..10 loop
      ticket:=public.issue_task_photo_capture(job,'after');
      reset role;
      insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/jpeg","size":1024}');
      set local role authenticated;
      row_photo:=public.register_task_photo(job,'after',ticket->>'storage_path',(ticket->>'capture_id')::uuid);
      if i=1 then first_after:=row_photo; end if;
      if row_photo.position<>i then raise exception 'Unstable AFTER sequence'; end if;
    end loop;
    begin
      perform public.issue_task_photo_capture(job,'after');
      raise exception 'Accepted a ticket above the AFTER limit';
    exception when sqlstate 'PT409' then null; end;
    for row_photo in select * from public.task_photos where task_id=job and type='after' loop
      perform public.remove_task_photo(job,row_photo.id);
    end loop;
    begin
      update public.tasks set status='completed' where id=job;
      raise exception 'A removed AFTER photo counted toward completion';
    exception when check_violation then null; end;
    ticket:=public.issue_task_photo_capture(job,'after');
    staged:=public.issue_task_photo_capture(job,'after');
    reset role;
    insert into storage.objects(bucket_id,name,metadata) values('task-photos',ticket->>'storage_path','{"mimetype":"image/jpeg","size":1024}');
    set local role authenticated;
    row_photo:=public.register_task_photo(job,'after',ticket->>'storage_path',(ticket->>'capture_id')::uuid);
    update public.tasks set status='completed' where id=job;
    if not found then raise exception 'Expected completion with active photos'; end if;
    begin
      perform public.remove_task_photo(job,row_photo.id);
      raise exception 'Removed a photo from a completed task';
    exception when insufficient_privilege then null; end;
    begin
      perform public.issue_task_photo_capture(job,'after');
      raise exception 'Issued a ticket for completed task';
    exception when insufficient_privilege then null; end;
    begin
      perform public.register_task_photo(job,'after',staged->>'storage_path',(staged->>'capture_id')::uuid);
      raise exception 'Registered a new photo after completion';
    exception when insufficient_privilege then null; end;
    reset role;
    begin
      insert into storage.objects(bucket_id,name,metadata) values('task-photos',staged->>'storage_path','{"mimetype":"image/jpeg","size":1024}');
      raise exception 'Storage accepted a write after completion';
    exception when insufficient_privilege then null; end;

    perform set_config('request.jwt.claims',jsonb_build_object('sub',other_employee,'role','authenticated','session_id',other_session)::text,true);
    set local role authenticated;
    begin
      perform public.remove_task_photo(job,first_after.id);
      raise exception 'Another employee removed a photo';
    exception when insufficient_privilege then null; end;
    if exists(select 1 from public.task_photos where task_id=job) then raise exception 'Photo metadata leaked across employees'; end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','session_id',owner_session)::text,true);
    if not exists(select 1 from public.task_photos where id=first_before.id and deleted_at is not null
      and deleted_by=employee and deleted_by_name='Camera Employee') or
      not exists(select 1 from storage.objects where name=first_before.storage_path) then
      raise exception 'Owner lost audit or retained object';
    end if;
    report:=public.owner_reports((now() at time zone 'Asia/Dubai')::date,(now() at time zone 'Asia/Dubai')::date,employee);
    if report#>>'{employee_report,completed_tasks,0,before_count}' is distinct from '10' or
      report#>>'{employee_report,completed_tasks,0,after_count}' is distinct from '1' or
      jsonb_array_length(report#>'{employee_report,completed_tasks,0,photo_paths}') is distinct from 3 then
      raise exception 'Owner report photo counts or thumbnails are incorrect';
    end if;
    reset role;
    raise exception using errcode='ZX013',message='multiple_photos_rollback_sentinel';
  exception when sqlstate 'ZX013' then
    if sqlerrm<>'multiple_photos_rollback_sentinel' then raise; end if;
  end;
end $$;

