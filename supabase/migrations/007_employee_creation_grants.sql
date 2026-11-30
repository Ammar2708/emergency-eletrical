begin;

-- service_role bypasses RLS but still needs explicit table privileges.
-- Owner authorization reads profiles; employee creation inserts a profile.
grant select, insert on table public.profiles to service_role;

commit;
