-- Phase 7: Postgres rate limiter (GCRA), PostgREST pre-request hook, and schema-wide hardening invariants that
-- every future migration must keep (RLS everywhere, pinned search_path on definer functions, no API-callable
-- trigger functions, security_invoker views).
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.expect(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if not coalesce(_cond, false) then raise exception 'ASSERTION FAILED: %', _msg; end if;
  raise notice 'ok - %', _msg;
end $$;
create or replace function pg_temp.expect_error(_sql text, _msg text, _like text default null) returns void language plpgsql as $$
begin
  begin execute _sql;
  exception when others then
    if _like is not null and sqlerrm not like _like then raise exception 'ASSERTION FAILED: % (wrong error: %)', _msg, sqlerrm; end if;
    raise notice 'ok - % (%)', _msg, sqlerrm; return;
  end;
  raise exception 'ASSERTION FAILED (no error): %', _msg;
end $$;
create or replace function pg_temp.as_user(_uid text, _method text, _path text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  perform set_config('request.method', _method, true);
  perform set_config('request.path', _path, true);
  execute 'set local role authenticated';
end $$;

-- ---------------------------------------------------------------- GCRA core
insert into ratelimit.policies (bucket, max_requests, per_seconds) values ('app:test_burst', 3, 60)
  on conflict (bucket) do update set max_requests = 3, per_seconds = 60, enabled = true;
select pg_temp.expect((select allowed and remaining = 2 from ratelimit.take('app:test_burst', 'k1')), 'first request allowed, 2 left');
select pg_temp.expect((select allowed from ratelimit.take('app:test_burst', 'k1')), 'second allowed');
select pg_temp.expect((select allowed and remaining = 0 from ratelimit.take('app:test_burst', 'k1')), 'third allowed, burst used up');
select pg_temp.expect((select not allowed and retry_after_s between 1 and 20 from ratelimit.take('app:test_burst', 'k1')),
  'fourth denied with Retry-After about one emission interval (20 s)');
select pg_temp.expect((select allowed from ratelimit.take('app:test_burst', 'k2')), 'other key has its own bucket');
-- Time passes: pull tat back by 20 s (one emission interval) and one more request fits.
update ratelimit.buckets set tat = tat - interval '20 seconds' where bucket = 'app:test_burst' and key = 'k1';
select pg_temp.expect((select allowed from ratelimit.take('app:test_burst', 'k1')), 'refills at max/per rate');
select pg_temp.expect((select allowed and remaining is null from ratelimit.take('app:unknown_bucket', 'k')), 'unknown bucket = allowed (fail open)');
update ratelimit.policies set enabled = false where bucket = 'app:test_burst';
select pg_temp.expect((select allowed from ratelimit.take('app:test_burst', 'k1')), 'disabled policy = allowed');
update ratelimit.policies set enabled = true where bucket = 'app:test_burst';

-- ---------------------------------------------------------------- app layer RPC
set local role anon;
select pg_temp.expect((public.rate_limit('app:test_burst', repeat('a', 64)) ->> 'allowed')::boolean, 'anon can call public.rate_limit with an HMAC key');
select pg_temp.expect_error($$ select public.rate_limit('app:test_burst', 'alice@example.com') $$, 'raw identities are refused (no PII in the table)', '%invalid rate limit%');
select pg_temp.expect_error($$ select public.rate_limit('rest:*', repeat('a', 64)) $$, 'rest buckets are not reachable from the app RPC', '%invalid rate limit%');
select pg_temp.expect_error($$ select * from ratelimit.buckets $$, 'anon cannot read limiter state', '%permission denied%');
select pg_temp.expect_error($$ select * from ratelimit.take('app:test_burst', 'x') $$, 'anon cannot call the core limiter', '%permission denied%');
reset role;

-- ---------------------------------------------------------------- PostgREST pre-request hook
insert into ratelimit.policies (bucket, max_requests, per_seconds) values ('rest:/rpc/test_rpc', 2, 60)
  on conflict (bucket) do update set max_requests = 2, per_seconds = 60, enabled = true;
select pg_temp.as_user('00000000-0000-0000-0000-00000000f001', 'POST', '/rpc/test_rpc');
select ratelimit.pre_request();
select ratelimit.pre_request();
select pg_temp.expect_error($$ select ratelimit.pre_request() $$, 'third write in the window -> 429 via PGRST', '%RL429%');
select set_config('request.method', 'GET', true);
select ratelimit.pre_request();
select pg_temp.expect(true, 'GET requests are never limited (read-only transactions)');
select set_config('request.method', 'POST', true);
select set_config('request.path', '/rpc/something_else', true);
select ratelimit.pre_request();
select pg_temp.expect(true, 'unconfigured paths fall back to rest:*');
reset role;
select pg_temp.expect((select count(*) = 1 from ratelimit.buckets where bucket = 'rest:*' and key = '00000000-0000-0000-0000-00000000f001'),
  'rest:* keyed by JWT sub');
select set_config('request.jwt.claims', '', true);
select set_config('request.method', 'POST', true);
set local role anon;
select ratelimit.pre_request();
select pg_temp.expect(true, 'anonymous writes are skipped (they come from web''s IP; app layer limits them)');
reset role;

-- ---------------------------------------------------------------- schema-wide invariants
select pg_temp.expect(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p') and not c.relrowsecurity
     and n.nspname in ('public', 'notify', 'billing', 'llm_hub', 'exams', 'achievements', 'referrals', 'ratelimit')),
  'RLS enabled on every table in app schemas');
select pg_temp.expect(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.prosecdef
     and n.nspname in ('public', 'notify', 'billing', 'llm_hub', 'exams', 'achievements', 'referrals', 'ratelimit')
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  'every SECURITY DEFINER function pins search_path');
select pg_temp.expect(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.prorettype = 'trigger'::regtype
     and n.nspname in ('public', 'notify', 'billing', 'llm_hub', 'exams', 'achievements', 'referrals', 'ratelimit')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
  'no trigger function is executable by anon/authenticated (advisor 0029)');
select pg_temp.expect(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'v' and n.nspname = 'public'
     and not coalesce('security_invoker=true' = any (c.reloptions), false)),
  'public views run as the caller (security_invoker)');
select pg_temp.expect((
  select coalesce(array_agg(p.proname::text order by p.proname), '{}') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
) <@ array['certificate_verify', 'is_staff', 'rate_limit', 'referral_track_click']::text[],
  'anon-callable definer RPCs are exactly the reviewed allowlist');

rollback;
\echo HARDENING TESTS PASSED
