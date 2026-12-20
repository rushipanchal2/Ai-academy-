-- =============================================================================
-- Phase 7: production hardening. Schema `ratelimit` + advisor fixes.
--
-- Rate limiting lives in Postgres (no Redis, no vendor KV), in two layers that share one GCRA limiter:
--   * Data API layer: ratelimit.pre_request() is PostgREST's db_pre_request hook. It limits every signed-in WRITE
--     (non-GET, read-write transaction) per JWT `sub`, so a client calling an RPC directly with the publishable key
--     hits the same limit as one going through web. Buckets: 'rest:<request.path>' if configured, else 'rest:*'.
--     Anonymous and service traffic is not limited here (anon writes all arrive from web's own IP).
--   * App layer: public.rate_limit(bucket, key) for things Postgres does not see (OTP requests to Supabase Auth,
--     checkout calls to billing, webhooks, route handlers). Web derives the key as HMAC(secret, identity), so a
--     caller of this anon-callable RPC cannot target someone else's bucket; only 'app' scope buckets are accepted.
--
-- GCRA keeps one row per (bucket, key): `tat` (theoretical arrival time). A request of cost c is allowed when
-- tat' = max(tat, now) + c*T is <= now + W, with T = W / max_requests. That gives a burst of max_requests and a
-- steady rate of max_requests per W, with O(1) state and one row lock. The table is UNLOGGED: no WAL, not in
-- replicas or PITR, emptied after a crash. Losing limiter state is harmless; write amplification on every request
-- is not. Rows whose tat is in the past carry no information and are garbage-collected inline.
--
-- Failure mode: fail OPEN. Any unexpected error inside the limiter is logged as a warning and the request goes
-- through; a limiter bug must never take down sign-in, checkout or exams. Supabase Auth's own limits remain.
-- Idempotent.
-- =============================================================================

create schema if not exists ratelimit;
revoke all on schema ratelimit from public, anon, authenticated;

create table if not exists ratelimit.policies (
  bucket        text primary key check (bucket ~ '^(app|rest):[A-Za-z0-9_:/*.-]{1,80}$'),
  scope         text not null generated always as (split_part(bucket, ':', 1)) stored,
  max_requests  int not null check (max_requests between 1 and 100000),
  per_seconds   int not null check (per_seconds between 1 and 86400),
  enabled       boolean not null default true,
  note          text check (char_length(note) <= 300),
  updated_at    timestamptz not null default now()
);
alter table ratelimit.policies enable row level security;

create unlogged table if not exists ratelimit.buckets (
  bucket  text not null,
  key     text not null check (char_length(key) <= 80),
  tat     timestamptz not null,
  primary key (bucket, key)
);
alter table ratelimit.buckets enable row level security;
create index if not exists buckets_tat_idx on ratelimit.buckets (tat);
-- No policies on either table: only the SECURITY DEFINER functions below (owner) and postgres touch them.

-- Defaults. `do nothing` so values tuned in production survive re-runs; change them with plain UPDATEs.
insert into ratelimit.policies (bucket, max_requests, per_seconds, note) values
  ('app:otp_request_ip',     10,  600, 'email code requests per client IP'),
  ('app:otp_request_email',   5,  600, 'email code requests per address (stops inbox bombing)'),
  ('app:otp_verify_ip',      30,  600, 'code verifications per client IP'),
  ('app:otp_verify_email',   10,  600, 'code verifications per address (6-digit brute force)'),
  ('app:oauth_ip',           20,  600, 'Google sign-in starts per client IP'),
  ('app:checkout_user',      30,  600, 'quote / order / verify calls to billing per user'),
  ('app:webhook_ip',        600,   60, 'Razorpay webhook deliveries per source IP (Razorpay retries 429)'),
  ('app:referral_click_ip',  30,   60, '/r/<code> clicks per client IP'),
  ('app:api_ip',            120,   60, 'route handlers under /api per client IP'),
  ('app:cert_ip',            60,   60, 'certificate PDF / credential renders per client IP'),
  ('app:client_error_ip',    20,   60, 'browser error reports per client IP'),
  ('app:csp_report_ip',      20,   60, 'CSP violation reports per client IP'),
  ('rest:*',                600,   60, 'default for any signed-in Data API write'),
  ('rest:/rpc/exam_start',          10,  60, 'exam attempt starts'),
  ('rest:/rpc/exam_save_answer',   240,  60, 'autosave; the runner saves on change'),
  ('rest:/rpc/exam_log_event',      60,  60, 'anti-cheat signals'),
  ('rest:/rpc/exam_submit',         10,  60, 'exam submissions'),
  ('rest:/rpc/submit_quiz',         30,  60, 'lesson quiz submissions'),
  ('rest:/rpc/certificate_claim',   10,  60, 'certificate claims'),
  ('rest:/rpc/referral_request_withdrawal', 5, 3600, 'withdrawal requests'),
  ('rest:/rpc/referral_set_code',   10, 3600, 'vanity code changes'),
  ('rest:/rpc/referral_attribute',  10,  600, 'referral binding attempts'),
  ('rest:/rpc/enroll_free',         30,   60, 'free enrolments'),
  ('rest:/rpc/enroll_path_free',    10,   60, 'free path enrolments')
on conflict (bucket) do nothing;

-- ---------------------------------------------------------------------------
-- Core limiter. Returns (allowed, remaining, retry_after_s). Unknown or disabled bucket = allowed.
-- ---------------------------------------------------------------------------
create or replace function ratelimit.take(_bucket text, _key text, _cost int default 1)
returns table (allowed boolean, remaining int, retry_after_s int)
language plpgsql security definer set search_path = '' as $$
declare
  p         ratelimit.policies%rowtype;
  v_now     timestamptz := clock_timestamp();
  v_window  interval;
  v_t       interval;
  v_tat     timestamptz;
  v_new     timestamptz;
begin
  select * into p from ratelimit.policies where bucket = _bucket;
  if not found or not p.enabled then
    return query select true, null::int, 0; return;
  end if;
  v_window := make_interval(secs => p.per_seconds);
  v_t      := v_window / p.max_requests;

  insert into ratelimit.buckets (bucket, key, tat) values (_bucket, _key, v_now) on conflict do nothing;
  select b.tat into v_tat from ratelimit.buckets b where b.bucket = _bucket and b.key = _key for update;
  v_tat := greatest(v_tat, v_now);
  v_new := v_tat + v_t * greatest(_cost, 1);

  if v_new > v_now + v_window then
    return query select false, 0, greatest(1, ceil(extract(epoch from (v_new - v_window - v_now)))::int);
    return;
  end if;
  update ratelimit.buckets set tat = v_new where bucket = _bucket and key = _key;

  -- Inline GC, ~1% of calls, bounded and non-blocking.
  if random() < 0.01 then
    delete from ratelimit.buckets where ctid = any (array(
      select ctid from ratelimit.buckets where tat < v_now limit 500 for update skip locked));
  end if;

  return query select true,
    floor(extract(epoch from (v_now + v_window - v_new)) / extract(epoch from v_t))::int, 0;
end $$;
revoke execute on function ratelimit.take(text, text, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- App layer (web). The key is an HMAC computed by web; reject anything else so the table can't hold raw PII.
-- ---------------------------------------------------------------------------
create or replace function public.rate_limit(_bucket text, _key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if _bucket is null or _bucket !~ '^app:' or _key is null or _key !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate limit request' using errcode = '22023';
  end if;
  select * into r from ratelimit.take(_bucket, _key, 1);
  return jsonb_build_object('allowed', r.allowed, 'remaining', r.remaining, 'retry_after_s', r.retry_after_s);
end $$;
revoke execute on function public.rate_limit(text, text) from public;
grant execute on function public.rate_limit(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Data API layer: PostgREST db_pre_request hook.
-- ---------------------------------------------------------------------------
create or replace function ratelimit.pre_request()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_method  text := current_setting('request.method', true);
  v_path    text := current_setting('request.path', true);
  v_claims  text := current_setting('request.jwt.claims', true);
  v_sub     text;
  v_bucket  text;
  v_allowed boolean := true;
  v_retry   int := 0;
begin
  if v_method is null or upper(v_method) in ('GET', 'HEAD', 'OPTIONS') then return; end if;
  if current_setting('transaction_read_only') = 'on' then return; end if;   -- stable RPCs run read-only
  begin
    v_sub := nullif(v_claims, '')::jsonb ->> 'sub';
    if v_sub is null or coalesce(nullif(v_claims, '')::jsonb ->> 'role', '') <> 'authenticated' then return; end if;
    v_bucket := 'rest:' || coalesce(v_path, '');
    if not exists (select 1 from ratelimit.policies where bucket = v_bucket) then v_bucket := 'rest:*'; end if;
    select t.allowed, t.retry_after_s into v_allowed, v_retry from ratelimit.take(v_bucket, v_sub, 1) t;
  exception when others then
    raise warning 'ratelimit.pre_request failed open: % (%)', sqlerrm, sqlstate;
    return;
  end;
  if not v_allowed then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'RL429', 'message', 'Too many requests',
                                  'details', null, 'hint', format('Retry in %s s', v_retry))::text,
      detail  = json_build_object('status', 429, 'headers', json_build_object('Retry-After', v_retry::text))::text;
  end if;
end $$;
revoke execute on function ratelimit.pre_request() from public;
grant usage on schema ratelimit to anon, authenticated;            -- to resolve the hook; tables stay ungranted
grant execute on function ratelimit.pre_request() to anon, authenticated;

-- Register the hook. `authenticator` exists on Supabase (hosted and CLI), not in the CI stub. Never overwrite a
-- different hook someone configured by hand.
do $$
declare v_cur text;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    select split_part(c, '=', 2) into v_cur
      from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c
     where r.rolname = 'authenticator' and s.setdatabase = 0 and c like 'pgrst.db_pre_request=%';
    if v_cur is null or v_cur = 'ratelimit.pre_request' then
      execute 'alter role authenticator set pgrst.db_pre_request = ''ratelimit.pre_request''';
      perform pg_notify('pgrst', 'reload config');
    else
      raise warning 'pgrst.db_pre_request already set to %; ratelimit.pre_request not registered', v_cur;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Advisor fixes
-- ---------------------------------------------------------------------------
-- 0029 (security definer / trigger functions executable via the API): trigger functions are never called directly.
-- Supabase's default privileges grant EXECUTE on new functions to anon/authenticated; take it back for every
-- trigger function in app schemas (also covers ones added later, when this file is re-applied).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where p.prorettype = 'trigger'::regtype
       and n.nspname in ('public', 'notify', 'billing', 'llm_hub', 'exams', 'achievements', 'referrals', 'ratelimit')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

-- 0011 (function_search_path_mutable)
do $$
begin
  if to_regprocedure('exams.grace()') is not null then
    alter function exams.grace() set search_path = '';
  end if;
end $$;

-- 0001 (unindexed foreign keys): user_roles.granted_by is already indexed by 20261218000400.
