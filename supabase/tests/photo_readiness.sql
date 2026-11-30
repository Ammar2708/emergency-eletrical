-- Paste this SELECT into the Supabase SQL editor. It reads configuration and
-- catalogs only. The Edge Function deployment is checked separately over HTTP.
with expected_functions(signature, arguments, defaults, definer) as (
  values
    ('public.task_photo_settings(uuid)', array['p_task_id'], 0, true),
    ('public.issue_task_photo_capture(uuid,text,text,uuid,uuid,bigint)',
      array['p_task_id','p_type','p_mime_type','p_capture_id','p_clock_id','p_elapsed_ms'], 4, true),
    ('public.authorize_task_photo_upload(uuid)', array['p_capture_id'], 0, true),
    ('public.register_task_photo(uuid,text,text,uuid,double precision,double precision)',
      array['p_task_id','p_type','p_storage_path','p_capture_id','p_capture_lat','p_capture_lng'], 2, true),
    ('public.remove_task_photo(uuid,uuid)', array['p_task_id','p_photo_id'], 0, true),
    ('public.cancel_task_photo_capture(uuid)', array['p_capture_id'], 0, true),
    ('public.can_read_active_task_photo(text)', array['p_path'], 0, true)
), expected_columns(schema_name, table_name, columns) as (
  values
    ('public', 'task_photos', array['id','task_id','type','storage_path','uploaded_at','captured_at','capture_id',
      'capture_lat','capture_lng','location_missing','source','position','deleted_at','deleted_by',
      'deleted_by_name','capture_time_estimated']),
    ('reporting_private', 'photo_capture_tickets', array['id','employee_id','task_id','type','captured_at',
      'storage_path','mime_type','capture_time_estimated']),
    ('reporting_private', 'task_photo_clocks', array['id','employee_id','task_id','server_at'])
), missing_columns as (
  select e.schema_name, e.table_name, array(
    select name from unnest(e.columns) as names(name)
    where not exists (
      select 1 from information_schema.columns c
      where (c.table_schema, c.table_name, c.column_name) = (e.schema_name, e.table_name, name)
    )
  ) as missing
  from expected_columns e
), expected_policies(name, roles, command, mode) as (
  values
    ('task_photos_objects_read', '{authenticated}'::name[], 'SELECT', 'PERMISSIVE'),
    ('photo_objects_security_read', '{authenticated}'::name[], 'SELECT', 'RESTRICTIVE'),
    ('photo_objects_removed_read', '{authenticated}'::name[], 'SELECT', 'RESTRICTIVE'),
    ('photo_objects_security_insert', '{authenticated}'::name[], 'INSERT', 'RESTRICTIVE'),
    ('task_photos_objects_immutable_update', '{authenticated}'::name[], 'UPDATE', 'RESTRICTIVE'),
    ('task_photos_objects_immutable_delete', '{authenticated}'::name[], 'DELETE', 'RESTRICTIVE'),
    ('task_photos_objects_no_anon', '{anon}'::name[], 'ALL', 'RESTRICTIVE')
), limits as (
  -- The CASE keeps this runnable before migration 013 exists. The limits
  -- function installed by 013 is immutable and returns only defaults.
  select case when exists (
    select 1 from pg_proc where oid = to_regprocedure('reporting_private.task_photo_limits()') and provolatile = 'i'
  ) then
    (xpath('/row/limits/text()', query_to_xml(
      'select row_to_json(l)::text as limits from reporting_private.task_photo_limits() l', false, true, ''
    )))[1]::text::jsonb
  end as config
), bucket as (
  select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'task-photos'
)
select 'RPC' as area, e.signature as check_name,
  coalesce(p.proargnames[1:p.pronargs] = e.arguments and p.pronargdefaults = e.defaults
    and p.prosecdef = e.definer and has_function_privilege('authenticated', p.oid, 'execute')
    and not has_function_privilege('anon', p.oid, 'execute'), false) as ready,
  case when p.oid is null then 'Missing function'
    else concat('Arguments: ', array_to_string(p.proargnames, ', '), '. Defaults: ', p.pronargdefaults) end as detail
from expected_functions e left join pg_proc p on p.oid = to_regprocedure(e.signature)
union all
select 'Columns', schema_name || '.' || table_name, cardinality(missing) = 0,
  case when cardinality(missing) = 0 then 'All expected columns present' else 'Missing: ' || array_to_string(missing, ', ') end
from missing_columns
union all
select 'Limits', 'task_photo_limits', coalesce(config = '{"max_before":10,"max_after":10,"max_bytes":3145728,"mime_types":["image/jpeg","image/webp"]}'::jsonb, false),
  coalesce(config::text, 'Missing or non-immutable limits function')
from limits
union all
select 'Storage', 'task-photos bucket',
  coalesce(not b.public and b.file_size_limit = (l.config->>'max_bytes')::bigint
    and to_jsonb(b.allowed_mime_types) = l.config->'mime_types', false),
  coalesce(to_jsonb(b)::text, 'Missing bucket')
from limits l left join bucket b on true
union all
select 'Storage policy', e.name, p.policyname is not null,
  case when p.policyname is null then 'Missing or wrong role, command, or policy mode'
    else coalesce(p.with_check, p.qual, 'Present') end
from expected_policies e left join pg_policies p on (p.schemaname, p.tablename, p.policyname) = ('storage', 'objects', e.name)
  and p.roles = e.roles and p.cmd = e.command and p.permissive = e.mode
  and (e.name <> 'photo_objects_security_insert' or p.with_check = '(bucket_id <> ''task-photos''::text)')
  and (e.name <> 'photo_objects_removed_read' or p.qual like '%can_read_active_task_photo(name)%')
union all
select 'Storage policy', 'legacy employee upload policy removed', not exists (
  select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'task_photos_objects_insert_self'
), 'Uploads use the upload-task-photo Edge Function'
union all
select 'Storage', 'validate_task_photo_object', exists (
  select 1 from pg_trigger where tgrelid = to_regclass('storage.objects') and tgname = 'validate_task_photo_object'
    and tgenabled in ('O','A')
), 'Enabled storage validation trigger'
order by area, check_name;
