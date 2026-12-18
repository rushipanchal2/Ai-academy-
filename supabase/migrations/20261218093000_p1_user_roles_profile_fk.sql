-- Lets PostgREST embed user_roles under profiles (admin user list). Idempotent.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_roles_profile_fkey') then
    alter table public.user_roles
      add constraint user_roles_profile_fkey
      foreign key (user_id) references public.profiles (id) on delete cascade;
  end if;
end$$;
