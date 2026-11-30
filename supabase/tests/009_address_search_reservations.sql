do $$
declare owner_one uuid:=gen_random_uuid(); owner_two uuid:=gen_random_uuid(); slot jsonb; previous_slot uuid;
begin
  begin
    perform set_config('request.jwt.claim.sub','',true); perform set_config('request.jwt.claims','{}',true);
    insert into auth.users(id) values(owner_one),(owner_two);
    insert into public.profiles(id,role) values(owner_one,'owner'),(owner_two,'owner');
    if has_function_privilege('anon','public.reserve_address_search(uuid)','EXECUTE') or
      has_function_privilege('authenticated','public.reserve_address_search(uuid)','EXECUTE') or
      has_function_privilege('authenticated','public.finish_address_search(uuid,uuid,boolean)','EXECUTE') then
      raise exception 'Browser roles must not reserve or refund search slots';
    end if;
    set local role service_role;
    for i in 1..65 loop
      slot:=public.reserve_address_search(owner_one);
      if not (slot->>'allowed')::boolean then raise exception 'Failed provider calls must not consume quota'; end if;
      perform public.finish_address_search(owner_one,(slot->>'reservation_id')::uuid,false);
    end loop;
    previous_slot:=(slot->>'reservation_id')::uuid;
    slot:=public.reserve_address_search(owner_one);
    perform public.finish_address_search(owner_one,(slot->>'reservation_id')::uuid,true);
    -- A repeated refund of a failed request cannot refund another success.
    perform public.finish_address_search(owner_one,previous_slot,false);
    for i in 2..60 loop
      slot:=public.reserve_address_search(owner_one);
      if not (slot->>'allowed')::boolean then raise exception 'Successful searches 1..60 must be allowed'; end if;
      perform public.finish_address_search(owner_one,(slot->>'reservation_id')::uuid,true);
    end loop;
    if (public.reserve_address_search(owner_one)->>'allowed')::boolean then raise exception 'The 61st success must be blocked'; end if;
    slot:=public.reserve_address_search(owner_two);
    if not (slot->>'allowed')::boolean then raise exception 'Owner counters must be independent'; end if;
    reset role;
    update reporting_private.address_search_reservations set expires_at=clock_timestamp()-interval '1 second' where owner_id=owner_two;
    set local role service_role;
    slot:=public.reserve_address_search(owner_two);
    reset role;
    if (select requests from reporting_private.address_search_limits where owner_id=owner_two)<>1 then raise exception 'Abandoned reservations must expire and refund'; end if;
    previous_slot:=(slot->>'reservation_id')::uuid;
    update reporting_private.address_search_limits set window_started_at=clock_timestamp()-interval '61 seconds' where owner_id=owner_two;
    set local role service_role;
    slot:=public.reserve_address_search(owner_two);
    perform public.finish_address_search(owner_two,previous_slot,false);
    reset role;
    if (select requests from reporting_private.address_search_limits where owner_id=owner_two)<>1 then raise exception 'Late failures must not refund the new minute'; end if;
    raise exception using errcode='ZX009',message='address_reservations_rollback_sentinel';
  exception when sqlstate 'ZX009' then
    if sqlerrm<>'address_reservations_rollback_sentinel' then raise; end if;
  end;
end $$;
