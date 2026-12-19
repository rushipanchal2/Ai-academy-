-- Run ONCE per environment in the Supabase SQL editor (as postgres), after the llm_hub migrations are applied.
-- Creates the hub's LOGIN user. Replace the password (openssl rand -base64 24) and keep it only in the server's
-- llm-hub.env. Connect through the session pooler (port 5432) with user `llm_hub_app.<project-ref>`.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'llm_hub_app') then
    create role llm_hub_app login password 'REPLACE_WITH_A_LONG_RANDOM_PASSWORD' in role llm_hub_service;
  end if;
end $$;
