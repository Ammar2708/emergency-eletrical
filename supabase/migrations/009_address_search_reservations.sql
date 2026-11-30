begin;

-- Failed provider calls release their slot. Reservation IDs make completion
-- idempotent and prevent a late failure refunding a later minute's allowance.
alter table reporting_private.address_search_limits drop constraint address_search_limits_requests_check;
alter table reporting_private.address_search_limits add constraint address_search_limits_requests_check check (requests between 0 and 61);
create table reporting_private.address_search_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  window_started_at timestamptz not null,
  expires_at timestamptz not null
);
create index address_search_reservations_owner_idx on reporting_private.address_search_reservations(owner_id);
revoke all on reporting_private.address_search_reservations from public, anon, authenticated;
alter table reporting_private.address_search_reservations enable row level security;

create function public.reserve_address_search(p_owner_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare moment_at timestamptz := clock_timestamp(); window_at timestamptz; count_used integer; expired integer; reservation uuid;
begin
  if not exists(select 1 from public.profiles where id=p_owner_id and role='owner' and active and not must_change_password) then
    return jsonb_build_object('allowed',false);
  end if;
  insert into reporting_private.address_search_limits(owner_id,window_started_at,requests)
    values(p_owner_id,moment_at,0) on conflict(owner_id) do nothing;
  select window_started_at,requests into window_at,count_used from reporting_private.address_search_limits where owner_id=p_owner_id for update;
  if window_at <= moment_at-interval '1 minute' then
    window_at:=moment_at; count_used:=0;
  end if;
  with removed as (
    delete from reporting_private.address_search_reservations
    where owner_id=p_owner_id and (expires_at<=moment_at or window_started_at<>window_at)
    returning window_started_at
  ) select count(*) filter(where window_started_at=window_at)::integer into expired from removed;
  count_used:=greatest(count_used-expired,0);
  update reporting_private.address_search_limits set window_started_at=window_at,requests=count_used where owner_id=p_owner_id;
  if count_used>=60 then return jsonb_build_object('allowed',false); end if;
  insert into reporting_private.address_search_reservations(owner_id,window_started_at,expires_at)
    values(p_owner_id,window_at,moment_at+interval '30 seconds') returning id into reservation;
  update reporting_private.address_search_limits set requests=count_used+1 where owner_id=p_owner_id;
  return jsonb_build_object('allowed',true,'reservation_id',reservation);
end $$;

create function public.finish_address_search(p_owner_id uuid,p_reservation_id uuid,p_success boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare window_at timestamptz;
begin
  -- Match the reserve function's lock order to avoid completion/expiry deadlocks.
  perform 1 from reporting_private.address_search_limits where owner_id=p_owner_id for update;
  delete from reporting_private.address_search_reservations where id=p_reservation_id and owner_id=p_owner_id returning window_started_at into window_at;
  if found and p_success is not true then
    update reporting_private.address_search_limits set requests=greatest(requests-1,0)
    where owner_id=p_owner_id and window_started_at=window_at;
  end if;
  return true;
end $$;
revoke all on function public.reserve_address_search(uuid) from public,anon,authenticated;
revoke all on function public.finish_address_search(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.reserve_address_search(uuid) to service_role;
grant execute on function public.finish_address_search(uuid,uuid,boolean) to service_role;
notify pgrst,'reload schema';
commit;
