-- Disposable local database only. The subtransaction rolls back all fixtures.
do $$
declare owner_one uuid := gen_random_uuid(); owner_two uuid := gen_random_uuid(); employee uuid := gen_random_uuid();
begin
  begin
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{}',true);
    insert into auth.users(id) values(owner_one),(owner_two),(employee);
    insert into public.profiles(id,role) values(owner_one,'owner'),(owner_two,'owner'),(employee,'employee');
    if has_function_privilege('anon','public.consume_address_search(uuid)','EXECUTE') or
      has_function_privilege('authenticated','public.consume_address_search(uuid)','EXECUTE') then
      raise exception 'Browser roles must not invoke or reset the address limiter';
    end if;
    if has_table_privilege('authenticated','reporting_private.address_search_limits','SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'Browser roles must not access owner counters';
    end if;
    set local role service_role;
    for i in 1..60 loop
      if not public.consume_address_search(owner_one) then raise exception 'Search % should be permitted',i; end if;
    end loop;
    if public.consume_address_search(owner_one) or public.consume_address_search(owner_one) then
      raise exception 'Searches beyond 60 per minute must be denied';
    end if;
    if not public.consume_address_search(owner_two) then raise exception 'Owner limits must be independent'; end if;
    if public.consume_address_search(employee) then raise exception 'An employee must not consume searches'; end if;
    reset role;
    if (select requests from reporting_private.address_search_limits where owner_id=owner_one) <> 61 then
      raise exception 'Denied counter must remain bounded';
    end if;
    update reporting_private.address_search_limits set window_started_at=clock_timestamp()-interval '61 seconds' where owner_id=owner_one;
    set local role service_role;
    if not public.consume_address_search(owner_one) then raise exception 'An expired window must reset'; end if;
    reset role;
    if (select requests from reporting_private.address_search_limits where owner_id=owner_one) <> 1 then
      raise exception 'The next window must start with one search';
    end if;
    raise exception using errcode='ZX008',message='address_limit_rollback_sentinel';
  exception when sqlstate 'ZX008' then
    if sqlerrm <> 'address_limit_rollback_sentinel' then raise; end if;
  end;
end $$;
