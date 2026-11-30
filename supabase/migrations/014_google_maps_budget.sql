begin;

create table reporting_private.google_maps_requests (
  id uuid primary key default gen_random_uuid(),
  utc_day date not null,
  expires_at timestamptz
);
create index google_maps_requests_day_idx on reporting_private.google_maps_requests (utc_day);
alter table reporting_private.google_maps_requests enable row level security;
revoke all on reporting_private.google_maps_requests from public, anon, authenticated;

-- Keep in-flight calls inside the cap across both functions and all regions.
create function public.reserve_google_maps_request(p_daily_cap integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  now_at timestamptz;
  today date;
  reservation uuid;
begin
  if p_daily_cap is null or p_daily_cap < 1 then return null; end if;
  perform pg_advisory_xact_lock(62179401);
  now_at := clock_timestamp();
  today := timezone('UTC', now_at)::date;
  delete from reporting_private.google_maps_requests
  where utc_day < today - 1 or expires_at <= now_at;
  if (select count(*) from reporting_private.google_maps_requests where utc_day = today) >= p_daily_cap
    then return null;
  end if;
  insert into reporting_private.google_maps_requests(utc_day, expires_at)
  values (today, now_at + interval '1 minute') returning id into reservation;
  return reservation;
end $$;

create function public.finish_google_maps_request(p_reservation_id uuid, p_success boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_success then
    update reporting_private.google_maps_requests set expires_at = null where id = p_reservation_id;
  else
    delete from reporting_private.google_maps_requests
    where id = p_reservation_id and expires_at is not null;
  end if;
end $$;

revoke all on function public.reserve_google_maps_request(integer), public.finish_google_maps_request(uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.reserve_google_maps_request(integer), public.finish_google_maps_request(uuid,boolean)
  to service_role;
notify pgrst, 'reload schema';
commit;
