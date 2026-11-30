begin;

-- Store counters only, never search text or provider responses.
create table reporting_private.address_search_limits (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  window_started_at timestamptz not null,
  requests integer not null check (requests between 1 and 61)
);
revoke all on reporting_private.address_search_limits from public, anon, authenticated;
alter table reporting_private.address_search_limits enable row level security;

-- Atomic across Edge instances. Only the authenticated owner Edge endpoint can
-- call this via its server client, after checking the caller's live session.
create function public.consume_address_search(p_owner_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare current_time_at timestamptz := clock_timestamp(); allowed boolean;
begin
  if not exists(select 1 from public.profiles where id=p_owner_id and role='owner' and active) then
    return false;
  end if;
  insert into reporting_private.address_search_limits as limits(owner_id, window_started_at, requests)
    values(p_owner_id, current_time_at, 1)
  on conflict(owner_id) do update set
    window_started_at = case when limits.window_started_at <= current_time_at - interval '1 minute' then current_time_at else limits.window_started_at end,
    requests = case when limits.window_started_at <= current_time_at - interval '1 minute' then 1 else least(limits.requests+1,61) end
  returning requests <= 60 into allowed;
  return allowed;
end $$;
revoke all on function public.consume_address_search(uuid) from public, anon, authenticated;
grant execute on function public.consume_address_search(uuid) to service_role;

notify pgrst,'reload schema';
commit;
