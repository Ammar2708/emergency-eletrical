begin;

-- 008 already belongs to address search. Keep the deployed migration history.
-- The legacy field remains for compatibility, but never gates app access.
alter table public.profiles alter column must_change_password set default false;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path='' as $$
  select public.app_session_valid() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='owner' and p.active);
$$;
create or replace function public.is_active_employee() returns boolean
language sql stable security definer set search_path='' as $$
  select public.app_session_valid() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='employee' and p.active);
$$;

-- Retain protection for role/active and the compatibility column. Stop forcing
-- newly inserted employee profiles into the former password-change flow.
create or replace function public.guard_profile_admin_fields() returns trigger
language plpgsql security invoker set search_path='' as $$
declare trusted boolean;
begin
  select coalesce(bool_or(rolsuper or rolbypassrls),false) into trusted from pg_catalog.pg_roles where rolname=current_user;
  if tg_op='INSERT' then
    new.must_change_password:=false;
  elsif not trusted then
    if new.must_change_password is distinct from old.must_change_password then raise exception 'Password status is managed by Authentication.' using errcode='42501'; end if;
    if (new.role,new.active) is distinct from (old.role,old.active) and not public.is_owner() then
      raise exception 'Only owners can change profile role or active status.' using errcode='42501';
    end if;
  end if;
  return new;
end $$;

update public.profiles set must_change_password=false where must_change_password;

-- Keep password-change/reset session invalidation, including resets to the same
-- password (the protected admin nonce changes). Do not reinstate a login gate.
create or replace function reporting_private.auth_password_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare issued boolean;
begin
  issued := (new.raw_app_meta_data->>'password_issue_id') is distinct from (old.raw_app_meta_data->>'password_issue_id');
  if new.encrypted_password is distinct from old.encrypted_password or issued then
    insert into reporting_private.blocked_sessions(session_id) select id from auth.sessions where user_id=new.id on conflict do nothing;
    update public.profiles set must_change_password=false where id=new.id;
  end if;
  return new;
end $$;

-- Preserve the service-only address limiter, lock order, limits and refunds.
-- The retired compatibility flag must not exclude otherwise active owners.
create or replace function public.reserve_address_search(p_owner_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare moment_at timestamptz:=clock_timestamp(); window_at timestamptz; count_used integer; expired integer; reservation uuid;
begin
  if not exists(select 1 from public.profiles where id=p_owner_id and role='owner' and active) then
    return jsonb_build_object('allowed',false);
  end if;
  insert into reporting_private.address_search_limits(owner_id,window_started_at,requests)
    values(p_owner_id,moment_at,0) on conflict(owner_id) do nothing;
  select window_started_at,requests into window_at,count_used from reporting_private.address_search_limits where owner_id=p_owner_id for update;
  if window_at<=moment_at-interval '1 minute' then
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

-- Existing function ACLs, RLS, account-ban triggers, password rules and private
-- Storage settings are preserved. This migration neither changes passwords nor
-- revokes sessions merely to clear a retired profile flag.
notify pgrst,'reload schema';
commit;
