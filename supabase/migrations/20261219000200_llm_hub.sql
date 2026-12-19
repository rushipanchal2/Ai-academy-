-- =============================================================================
-- LLM hub service: schema `llm_hub` (owned by services/llm-hub). Idempotent.
--
-- Holds ONLY metadata: hashed virtual keys, routing state (circuit breakers, EWMA
-- latency), per-deployment quota counters, request telemetry (token counts, never
-- prompt/response text), an exact-match response cache for public prompts, and
-- content-creation jobs. Provider API keys never touch the database (env only).
-- Not exposed through PostgREST.
-- =============================================================================

create schema if not exists llm_hub;
revoke all on schema llm_hub from public, anon, authenticated;

-- Scoped virtual keys (FR-07). Plaintext is shown once at creation; only sha256 is stored.
create table if not exists llm_hub.virtual_keys (
  id                 uuid primary key default gen_random_uuid(),
  project_name       text not null check (char_length(project_name) between 1 and 128),
  key_hash           text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_prefix         text not null check (char_length(key_prefix) between 8 and 16),
  allowed_aliases    text[] not null check (cardinality(allowed_aliases) >= 1),
  allow_sensitive    boolean not null default false,   -- may send data_class=sensitive / use tier-private
  allow_content      boolean not null default false,   -- may call /v1/content/* (content-creation tasks)
  allow_eval_terms   boolean not null default false,   -- may use providers whose free terms are evaluation-only (NVIDIA, Cohere trial)
  rpm_limit          int not null default 60 check (rpm_limit between 1 and 10000),
  monthly_budget_usd numeric(10,4) not null default 0 check (monthly_budget_usd >= 0),
  status             text not null default 'active' check (status in ('active', 'revoked')),
  expires_at         timestamptz,
  note               text,
  created_at         timestamptz not null default now(),
  revoked_at         timestamptz
);

-- Live routing state per deployment id (ids come from services/llm-hub/config/routes.json).
create table if not exists llm_hub.route_state (
  deployment_id        text primary key check (char_length(deployment_id) between 1 and 96),
  circuit_state        text not null default 'closed' check (circuit_state in ('closed', 'open', 'half_open')),
  consecutive_failures int not null default 0,
  cooldown_until       timestamptz,
  ewma_latency_ms      int,
  last_status          int,
  last_error           text,
  last_success_at      timestamptz,
  updated_at           timestamptz not null default now()
);

-- Quota counters per deployment per provider-day (FR: use every free allowance, never exceed it).
create table if not exists llm_hub.quota_usage (
  deployment_id text not null,
  day           date not null,
  requests      int not null default 0,
  tokens        bigint not null default 0,
  primary key (deployment_id, day)
);

-- Telemetry (FR-08). Metadata only: no prompt or completion text is ever stored.
create table if not exists llm_hub.request_logs (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  request_id    text not null,
  key_id        uuid references llm_hub.virtual_keys(id) on delete set null,
  endpoint      text not null,
  alias_used    text not null,
  data_class    text not null default 'public',
  deployment_id text,
  provider_used text,
  model_used    text,
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  latency_ms    int not null default 0,
  status_code   int not null,
  was_fallback  boolean not null default false,
  attempts      int not null default 1,
  cache_hit     boolean not null default false,
  est_cost_usd  numeric(12,6) not null default 0
);
create index if not exists request_logs_key_month_idx on llm_hub.request_logs (key_id, created_at);
create index if not exists request_logs_created_idx on llm_hub.request_logs (created_at);

-- Exact-match response cache (public data class only; enforced by the service).
create table if not exists llm_hub.response_cache (
  cache_key  text primary key check (cache_key ~ '^[0-9a-f]{64}$'),
  alias      text not null,
  response   jsonb not null,
  hits       int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists response_cache_expiry_idx on llm_hub.response_cache (expires_at);

-- Synthetic probe results (probe agent).
create table if not exists llm_hub.health_probes (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  deployment_id text not null,
  ok            boolean not null,
  status_code   int,
  latency_ms    int,
  error         text
);

-- Every automated remediation (heal agent, model sync) is auditable.
create table if not exists llm_hub.agent_actions (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  agent      text not null,
  action     text not null,
  detail     jsonb not null default '{}'::jsonb
);

-- Content-creation jobs (lesson card decks, quizzes, AI shorts). Idempotent by key.
create table if not exists llm_hub.content_jobs (
  id              uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 128),
  key_id          uuid references llm_hub.virtual_keys(id) on delete set null,
  kind            text not null check (kind in ('card_deck', 'quiz', 'short_card')),
  prompt_version  text not null,
  data_class      text not null default 'public' check (data_class in ('public', 'confidential')),
  input           jsonb,                 -- null for confidential jobs (only input_sha256 kept)
  input_sha256    text not null,
  status          text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  output          jsonb,
  alias_used      text,
  deployment_id   text,
  attempts        int not null default 0,
  error           text,
  created_at      timestamptz not null default now(),
  completed_at    timestamptz
);

-- Registry (FR-02 / FR-03): metadata only, never secrets.
create table if not exists llm_hub.provider_accounts (
  provider_id     text primary key,
  account_label   text,
  env_var_name    text,
  billing_tier    text not null check (billing_tier in ('free', 'trial', 'paid', 'local')),
  trains_on_data  boolean not null,
  dashboard_url   text,
  last_rotated_at timestamptz,
  expires_at      timestamptz,
  notes           text
);
create table if not exists llm_hub.subscriptions (
  id               uuid primary key default gen_random_uuid(),
  service_name     text not null,
  monthly_cost_inr numeric(10,2) not null default 0,
  renewal_date     date,
  seat_type        text,
  notes            text
);

-- Atomic outcome recording: circuit breaker + EWMA + quota counters in one statement set.
-- 429: immediate cooldown (Retry-After honoured, capped 24h). Other failures: open after 3 in a row.
create or replace function llm_hub.record_route_outcome(
  _deployment_id text, _ok boolean, _status int, _latency_ms int, _tokens int,
  _day date, _cooldown_seconds int default null, _error text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into llm_hub.route_state as s (deployment_id) values (_deployment_id) on conflict do nothing;
  if _ok then
    update llm_hub.route_state set
      circuit_state = 'closed', consecutive_failures = 0, cooldown_until = null, last_status = _status, last_error = null,
      ewma_latency_ms = case when ewma_latency_ms is null then _latency_ms else round(0.3 * _latency_ms + 0.7 * ewma_latency_ms)::int end,
      last_success_at = now(), updated_at = now()
    where deployment_id = _deployment_id;
  else
    update llm_hub.route_state set
      consecutive_failures = consecutive_failures + 1,
      circuit_state = case when _status = 429 or consecutive_failures + 1 >= 3 or circuit_state = 'half_open' then 'open' else circuit_state end,
      cooldown_until = case
        when _status = 429 then now() + make_interval(secs => least(greatest(coalesce(_cooldown_seconds, 60), 1), 86400))
        when consecutive_failures + 1 >= 3 or circuit_state = 'half_open' then now() + make_interval(secs => coalesce(_cooldown_seconds, 120))
        else cooldown_until end,
      last_status = _status, last_error = left(_error, 500), updated_at = now()
    where deployment_id = _deployment_id;
  end if;
  if _ok or _tokens > 0 then
    insert into llm_hub.quota_usage as q (deployment_id, day, requests, tokens) values (_deployment_id, _day, 1, greatest(_tokens, 0))
    on conflict (deployment_id, day) do update set requests = q.requests + 1, tokens = q.tokens + greatest(excluded.tokens, 0);
  end if;
end$$;

-- Heal agent: expired open circuits -> half_open (next call is the trial request).
create or replace function llm_hub.half_open_expired()
returns setof text
language sql security definer
set search_path = ''
as $$
  update llm_hub.route_state set circuit_state = 'half_open', updated_at = now()
   where circuit_state = 'open' and cooldown_until <= now()
  returning deployment_id;
$$;

-- Heal agent: keep the free 500 MB database small. Quota rows are tiny and kept 400 days
-- (lifetime free grants are summed from them).
create or replace function llm_hub.prune_old_telemetry(_days int default 14)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare _logs int; _probes int; _cache int; _quota int;
begin
  delete from llm_hub.request_logs where created_at < now() - make_interval(days => greatest(_days, 1));
  get diagnostics _logs = row_count;
  delete from llm_hub.health_probes where created_at < now() - make_interval(days => greatest(_days, 1));
  get diagnostics _probes = row_count;
  delete from llm_hub.response_cache where expires_at < now();
  get diagnostics _cache = row_count;
  delete from llm_hub.quota_usage where day < current_date - 400;
  get diagnostics _quota = row_count;
  return jsonb_build_object('request_logs', _logs, 'health_probes', _probes, 'response_cache', _cache, 'quota_usage', _quota);
end$$;

do $$
declare t text;
begin
  foreach t in array array['virtual_keys','route_state','quota_usage','request_logs','response_cache','health_probes',
                           'agent_actions','content_jobs','provider_accounts','subscriptions'] loop
    execute format('alter table llm_hub.%I enable row level security', t);
    execute format('revoke all on llm_hub.%I from public, anon, authenticated', t);
  end loop;
end$$;
revoke execute on function llm_hub.record_route_outcome(text, boolean, int, int, int, date, int, text) from public, anon, authenticated;
revoke execute on function llm_hub.half_open_expired() from public, anon, authenticated;
revoke execute on function llm_hub.prune_old_telemetry(int) from public, anon, authenticated;

-- Least-privilege role. Create a LOGIN user out of band and `grant llm_hub_service to <user>`.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'llm_hub_service') then
    create role llm_hub_service nologin;
  end if;
end$$;
grant usage on schema llm_hub to llm_hub_service;
grant select on llm_hub.virtual_keys, llm_hub.provider_accounts, llm_hub.subscriptions to llm_hub_service;
grant select, insert, update on llm_hub.route_state, llm_hub.quota_usage, llm_hub.content_jobs to llm_hub_service;
grant select, insert, update, delete on llm_hub.response_cache to llm_hub_service;
grant select, insert on llm_hub.request_logs, llm_hub.health_probes, llm_hub.agent_actions to llm_hub_service;
grant usage on all sequences in schema llm_hub to llm_hub_service;
grant execute on function llm_hub.record_route_outcome(text, boolean, int, int, int, date, int, text) to llm_hub_service;
grant execute on function llm_hub.half_open_expired() to llm_hub_service;
grant execute on function llm_hub.prune_old_telemetry(int) to llm_hub_service;

do $$
declare t text;
begin
  foreach t in array array['virtual_keys','route_state','quota_usage','request_logs','response_cache','health_probes',
                           'agent_actions','content_jobs','provider_accounts','subscriptions'] loop
    execute format('drop policy if exists %I on llm_hub.%I', t || '_service_all', t);
    execute format('create policy %I on llm_hub.%I for all to llm_hub_service using (true) with check (true)', t || '_service_all', t);
  end loop;
end$$;
