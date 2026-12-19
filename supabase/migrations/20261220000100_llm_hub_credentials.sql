-- LLM hub key store: several provider accounts (API keys) per provider, encrypted by the hub.
-- The hub encrypts with AES-256-GCM under KEY_STORE_KEY (env, never in the DB). The database only ever sees
-- ciphertext; the web admin writes keys through the hub and can never read them back.
create table if not exists llm_hub.provider_credentials (
  id               uuid primary key default gen_random_uuid(),
  provider_id      text not null check (provider_id ~ '^[a-z0-9_]+$'),
  -- Operator-chosen name ("work", "gmail-2"). Never an email address: labels show up in logs and route ids.
  label            text not null check (label ~ '^[a-z0-9][a-z0-9-]{0,31}$' and label <> 'env'),
  -- primary: normal traffic. standby: used only when every primary route of that model fails for non-quota reasons.
  mode             text not null default 'standby' check (mode in ('primary', 'standby')),
  status           text not null default 'active' check (status in ('active', 'disabled', 'invalid')),
  secret_enc       bytea not null,
  kek_id           text not null,          -- which master key encrypted it (rotation)
  secret_hint      text not null default '', -- last 4 characters, for humans
  var_names        text[] not null default '{}',
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  last_verified_at timestamptz,
  last_error       text,
  unique (provider_id, label)
);

alter table llm_hub.provider_credentials enable row level security;
revoke all on llm_hub.provider_credentials from public, anon, authenticated;
grant select, insert, update, delete on llm_hub.provider_credentials to llm_hub_service;
drop policy if exists provider_credentials_service_all on llm_hub.provider_credentials;
create policy provider_credentials_service_all on llm_hub.provider_credentials
  for all to llm_hub_service using (true) with check (true);
