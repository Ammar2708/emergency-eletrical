-- Read-only deployment inventory. Outputs schema metadata, never staff records or keys.
select jsonb_build_object(
  'tables',(select jsonb_agg(to_jsonb(t)) from (select n.nspname as schema_name,c.relname as table_name,c.relrowsecurity as rls_enabled
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where c.relkind='r' and ((n.nspname='public' and c.relname in ('profiles','attendance','tasks','task_photos','employee_locations','devices','company_settings')) or (n.nspname='storage' and c.relname='objects')) order by 1,2) t),
  'bucket',(select jsonb_agg(to_jsonb(t)) from (select id,public,file_size_limit,allowed_mime_types from storage.buckets where id='task-photos') t),
  'columns',(select jsonb_agg(to_jsonb(t)) from (select table_schema,table_name,column_name from information_schema.columns where (table_schema='public' and table_name='profiles' and column_name in ('active','must_change_password','location_consent_at')) or (table_schema='auth' and table_name='sessions' and column_name in ('not_after','id','user_id')) order by 1,2,3) t),
  'functions',(select jsonb_agg(to_jsonb(t)) from (select n.nspname as schema_name,p.proname,p.prosecdef as security_definer,p.proconfig as function_settings
from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('app_session_valid','is_owner','is_active_employee','revoke_employee_sessions','nearest_employees','clock_in','start_task','owner_reports') order by 1,2) t),
  'policies',(select jsonb_agg(to_jsonb(t)) from (select schemaname,tablename,policyname,permissive,roles,cmd from pg_catalog.pg_policies where (schemaname='public' and tablename in ('profiles','attendance','tasks','task_photos','employee_locations','devices','company_settings')) or (schemaname='storage' and tablename='objects') order by 1,2,3) t)
) as security_status;
