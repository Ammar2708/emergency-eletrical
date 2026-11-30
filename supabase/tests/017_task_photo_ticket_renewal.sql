do $$
declare
  owner_id uuid:=gen_random_uuid(); employee uuid:=gen_random_uuid(); other_employee uuid:=gen_random_uuid();
  owner_session uuid:=gen_random_uuid(); employee_session uuid:=gen_random_uuid(); other_session uuid:=gen_random_uuid();
  job uuid; ticket jsonb; renewed jsonb; capture uuid; stamp timestamptz; path text; saved public.task_photos;
  employee_claims text:=jsonb_build_object('sub',employee,'role','authenticated','session_id',employee_session)::text;
begin
  begin
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{}',true);
    insert into auth.users(id) values(owner_id),(employee),(other_employee);
    insert into public.profiles(id,role,full_name,location_consent_at) values
      (owner_id,'owner','Photo Owner',null),(employee,'employee','Camera Employee',now()),(other_employee,'employee','Other Employee',now());
    insert into auth.sessions(id,user_id) values(owner_session,owner_id),(employee_session,employee),(other_session,other_employee);
    if has_function_privilege('anon','public.renew_task_photo_capture(uuid)','EXECUTE') then
      raise exception 'Anonymous caller can renew a ticket';
    end if;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','session_id',owner_session)::text,true);
    set local role authenticated;
    insert into public.tasks(title,assigned_to) values('Renewable photo task',employee) returning id into job;
    perform set_config('request.jwt.claims',employee_claims,true);
    update public.tasks set status='in_progress' where id=job;
    ticket:=public.issue_task_photo_capture(job,'before');
    capture:=(ticket->>'capture_id')::uuid;
    path:=ticket->>'storage_path';
    reset role;

    -- Simulate a capture that was queued on the phone for more than seven days.
    update reporting_private.photo_capture_tickets set
      captured_at=clock_timestamp()-interval '8 days', expires_at=clock_timestamp()-interval '1 day'
      where id=capture returning captured_at into stamp;
    begin
      insert into storage.objects(bucket_id,name,metadata) values('task-photos',path,'{"mimetype":"image/jpeg","size":1024}');
      raise exception 'Storage accepted an expired ticket';
    exception when sqlstate 'PT410' then null; end;

    set local role authenticated;
    begin
      perform public.authorize_task_photo_upload(capture);
      raise exception 'Upload accepted an expired ticket';
    exception when sqlstate 'PT410' then null; end;
    begin
      perform public.register_task_photo(job,'before',path,capture);
      raise exception 'Registration accepted an expired ticket';
    exception when sqlstate 'PT410' then null; end;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',other_employee,'role','authenticated','session_id',other_session)::text,true);
    begin
      perform public.renew_task_photo_capture(capture);
      raise exception 'Another employee renewed a ticket';
    exception when sqlstate 'PT404' then null; end;
    perform set_config('request.jwt.claims',employee_claims,true);

    perform public.issue_task_photo_capture(job,'before'); -- Issuance must preserve renewable captures.
    renewed:=public.renew_task_photo_capture(capture);
    if renewed is distinct from jsonb_build_object('capture_id',capture,'captured_at',stamp,'storage_path',path)
      or public.renew_task_photo_capture(capture) is distinct from renewed
      or public.authorize_task_photo_upload(capture)->>'storage_path' is distinct from path then
      raise exception 'Renewal changed capture identity, time or path';
    end if;
    reset role;
    insert into storage.objects(bucket_id,name,metadata) values('task-photos',path,'{"mimetype":"image/jpeg","size":1024}');

    set local role authenticated;
    saved:=public.register_task_photo(job,'before',path,capture);
    if saved.captured_at is distinct from stamp then raise exception 'Registration lost the original timestamp'; end if;
    begin
      perform public.renew_task_photo_capture(capture);
      raise exception 'A consumed ticket renewed';
    exception when sqlstate 'PT404' then null; end;
    ticket:=public.issue_task_photo_capture(job,'before');
    capture:=(ticket->>'capture_id')::uuid;
    reset role;
    update reporting_private.photo_capture_tickets set
      captured_at=clock_timestamp()-interval '15 days', expires_at=clock_timestamp()-interval '8 days' where id=capture;
    set local role authenticated;
    begin
      perform public.renew_task_photo_capture(capture);
      raise exception 'A capture past the renewal window renewed';
    exception when sqlstate 'PT410' then null; end;
    raise exception using errcode='ZX001';
  exception when sqlstate 'ZX001' then null; end;
end $$;
