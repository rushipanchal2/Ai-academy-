-- LLM hub schema: isolation from app roles, circuit breaker + quota RPC, pruning. Run after migrations.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.expect(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if not coalesce(_cond, false) then raise exception 'ASSERTION FAILED: %', _msg; end if;
  raise notice 'ok - %', _msg;
end $$;
create or replace function pg_temp.expect_error(_sql text, _msg text) returns void language plpgsql as $$
begin
  begin execute _sql; exception when others then raise notice 'ok - % (%)', _msg, sqlerrm; return; end;
  raise exception 'ASSERTION FAILED (no error): %', _msg;
end $$;

-- App-facing roles cannot see the hub at all.
set local role authenticated;
select pg_temp.expect_error('select * from llm_hub.virtual_keys', 'authenticated cannot read virtual keys');
select pg_temp.expect_error('select llm_hub.record_route_outcome(''x'', true, 200, 1, 1, current_date)', 'authenticated cannot call record_route_outcome');
reset role;
set local role anon;
select pg_temp.expect_error('select * from llm_hub.request_logs', 'anon cannot read request logs');
reset role;

-- Service role: can read keys but not write them (keys are minted by the operator only).
set local role llm_hub_service;
select pg_temp.expect_error($$insert into llm_hub.virtual_keys (project_name, key_hash, key_prefix, allowed_aliases) values ('x', repeat('a', 64), 'sk-omni-abc', '{tier-free}')$$,
  'service cannot mint keys');
select pg_temp.expect((select count(*) = 0 from llm_hub.virtual_keys), 'service can read keys');

-- Success closes the circuit and counts quota; EWMA blends latency.
select llm_hub.record_route_outcome('groq/gpt-oss-120b', true, 200, 1000, 50, '2026-12-19');
select llm_hub.record_route_outcome('groq/gpt-oss-120b', true, 200, 2000, 70, '2026-12-19');
select pg_temp.expect((select ewma_latency_ms = 1300 and circuit_state = 'closed' from llm_hub.route_state where deployment_id = 'groq/gpt-oss-120b'), 'EWMA 0.3/0.7 and closed');
select pg_temp.expect((select requests = 2 and tokens = 120 from llm_hub.quota_usage where deployment_id = 'groq/gpt-oss-120b' and day = '2026-12-19'), 'quota counters accumulate');

-- 429 opens immediately with Retry-After cooldown; failed calls do not count against quota.
select llm_hub.record_route_outcome('gemini/flash', false, 429, 100, 0, '2026-12-19', 30, 'rate limited');
select pg_temp.expect((select circuit_state = 'open' and cooldown_until between now() + interval '29 s' and now() + interval '31 s'
                         from llm_hub.route_state where deployment_id = 'gemini/flash'), '429 -> open for Retry-After seconds');
select pg_temp.expect((select count(*) = 0 from llm_hub.quota_usage where deployment_id = 'gemini/flash'), '429 not counted as usage');

-- 5xx: open only after 3 consecutive failures.
select llm_hub.record_route_outcome('x/y', false, 502, 10, 0, '2026-12-19');
select llm_hub.record_route_outcome('x/y', false, 503, 10, 0, '2026-12-19');
select pg_temp.expect((select circuit_state = 'closed' from llm_hub.route_state where deployment_id = 'x/y'), 'two 5xx keep circuit closed');
select llm_hub.record_route_outcome('x/y', false, 500, 10, 0, '2026-12-19');
select pg_temp.expect((select circuit_state = 'open' from llm_hub.route_state where deployment_id = 'x/y'), 'third 5xx opens circuit');

-- Expired cooldown -> half_open via heal RPC.
update llm_hub.route_state set cooldown_until = now() - interval '1 s' where deployment_id = 'x/y';
select pg_temp.expect((select array_agg(x) = '{x/y}' from llm_hub.half_open_expired() x), 'half_open_expired returns expired circuit');
select pg_temp.expect((select circuit_state = 'half_open' from llm_hub.route_state where deployment_id = 'x/y'), 'circuit is half_open');
select llm_hub.record_route_outcome('x/y', false, 500, 10, 0, '2026-12-19');
select pg_temp.expect((select circuit_state = 'open' from llm_hub.route_state where deployment_id = 'x/y'), 'half_open failure re-opens');

-- Content jobs are unique per idempotency key.
insert into llm_hub.content_jobs (idempotency_key, kind, prompt_version, input_sha256) values ('card_deck:abc123', 'card_deck', 'content-v1', 'h');
insert into llm_hub.content_jobs (idempotency_key, kind, prompt_version, input_sha256) values ('card_deck:abc123', 'card_deck', 'content-v1', 'h') on conflict do nothing;
select pg_temp.expect((select count(*) = 1 from llm_hub.content_jobs), 'content job idempotency');

-- Telemetry pruning keeps the free 500 MB database small.
insert into llm_hub.request_logs (created_at, request_id, endpoint, alias_used, status_code) values (now() - interval '20 days', 'old', 'chat', 'tier-free', 200), (now(), 'new', 'chat', 'tier-free', 200);
select pg_temp.expect((select (llm_hub.prune_old_telemetry(14)->>'request_logs')::int = 1), 'prune removes logs older than 14 days');
select pg_temp.expect((select count(*) = 1 from llm_hub.request_logs), 'recent log kept');
reset role;

rollback;
