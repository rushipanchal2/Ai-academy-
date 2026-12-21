-- LLM hub bootstrap. Run in the Supabase SQL editor (as postgres) after the llm_hub migrations are applied.
-- Not a migration: it mints secrets, so it never runs in CI. Safe to re-run: it ROTATES both secrets
-- (new llm_hub_app password, previous admin-console keys revoked), so update the hub and Vercel after a re-run.
--
-- Prints one row:
--   database_url    -> hub env DATABASE_URL (session pooler, user llm_hub_app.<ref>)
--   llm_hub_api_key -> Vercel env LLM_HUB_API_KEY (virtual key "admin-console", content tasks allowed, free routes only)
-- Both are shown once and live only in the SQL editor output; nothing secret is stored in plaintext.
--
-- Edit the two values in `cfg` for another project: ref = project ref, pooler = host prefix from
-- Supabase -> Connect -> Session pooler (aws-0-… or aws-1-…).
create temp table if not exists _llm_hub_boot (ref text, pooler text, pw text, api_key text);
truncate _llm_hub_boot;
insert into _llm_hub_boot
select 'eavcyvnrwrgkcunjqaxx', 'aws-1-eu-west-1',
       encode(extensions.gen_random_bytes(24), 'hex'),
       'sk-omni-' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');

do $$
declare p text;
begin
  if not exists (select 1 from pg_roles where rolname = 'llm_hub_service') then
    raise exception 'llm_hub migrations are not applied (role llm_hub_service missing)';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'llm_hub_app') then
    create role llm_hub_app login in role llm_hub_service;
  end if;
  select pw into p from _llm_hub_boot;
  execute format('alter role llm_hub_app with login password %L', p);
end $$;

update llm_hub.virtual_keys set status = 'revoked', revoked_at = now()
 where project_name = 'admin-console' and status = 'active';

insert into llm_hub.virtual_keys (project_name, key_hash, key_prefix, allowed_aliases, allow_content, rpm_limit, monthly_budget_usd, note)
select 'admin-console', encode(sha256(convert_to(api_key, 'UTF8')), 'hex'), left(api_key, 14),
       array['tier-free', 'tier-fast', 'tier-content', 'tier-smart', 'tier-code'], true, 60, 0,
       'web /admin/llm-hub + exam grading; minted by supabase/bootstrap_llm_hub.sql'
  from _llm_hub_boot;

-- delete ... returning prints the row and leaves nothing behind in the session.
delete from _llm_hub_boot
returning format('postgresql://llm_hub_app.%s:%s@%s.pooler.supabase.com:5432/postgres', ref, pw, pooler) as database_url,
          api_key as llm_hub_api_key;
