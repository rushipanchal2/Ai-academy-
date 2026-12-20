-- Marketing: campaigns/briefs RLS, worker limits, mark-as-posted gate. Run after migrations.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'boss@test.in'),
  ('00000000-0000-0000-0000-0000000000b2', 'student@test.in');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000b1', 'admin');

create or replace function pg_temp.as_user(_uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.reset_user() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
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

select pg_temp.expect((select value ->> 'name' = 'AI Academy' from public.agent_settings where key = 'brand.profile'), 'brand profile seeded');

-- worker: auto-brief + social draft with a calendar slot
set local role agents_service;
insert into public.marketing_briefs (kind, topic, source_ref) values ('social_pack', 'Tiny reasoners', 'short:abc123');
insert into public.marketing_briefs (kind, topic, source_ref) values ('social_pack', 'dup', 'short:abc123') on conflict (source_ref) do nothing;
select pg_temp.expect((select count(*) = 1 from public.marketing_briefs), 'auto-briefs are idempotent by source_ref');
insert into public.review_items (id, kind, title, payload, origin, idempotency_key, channel, scheduled_for)
  values ('60000000-0000-4000-8000-0000000000b1', 'social_post', 'LinkedIn: Tiny reasoners', '{"text":"t"}', 'marketing', 'mkt:test-0001', 'linkedin', now() + interval '1 day');
select pg_temp.expect_error($$select public.marketing_mark_posted('60000000-0000-4000-8000-0000000000b1')$$, 'worker cannot mark posted');
select pg_temp.expect_error($$insert into public.marketing_campaigns (name, goal, starts_on, ends_on) values ('x', 'y', current_date, current_date)$$, 'worker cannot create campaigns');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect((select count(*) = 0 from public.marketing_briefs), 'student sees no briefs');
select pg_temp.expect_error($$select public.marketing_mark_posted('60000000-0000-4000-8000-0000000000b1')$$, 'student cannot mark posted');
select pg_temp.reset_user();

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into public.marketing_campaigns (name, goal, starts_on, ends_on, channels, created_by)
  values ('Launch', 'Fill the free course', current_date, current_date + 14, '{linkedin,instagram}', '00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_error($$insert into public.marketing_campaigns (name, goal, starts_on, ends_on, channels, created_by) values ('Bad', 'g', current_date, current_date, '{tiktok}', '00000000-0000-0000-0000-0000000000b1')$$, 'unknown channel rejected');
select pg_temp.expect_error($$select public.marketing_mark_posted('60000000-0000-4000-8000-0000000000b1', 'https://linkedin.com/x')$$, 'must approve before marking posted');
select pg_temp.expect(public.review_decide('60000000-0000-4000-8000-0000000000b1', true) = 'approved', 'approve social post -> approved, not published');
select pg_temp.expect_error($$select public.marketing_mark_posted('60000000-0000-4000-8000-0000000000b1', 'http://insecure')$$, 'non-https URL rejected');
select pg_temp.expect(public.marketing_mark_posted('60000000-0000-4000-8000-0000000000b1', 'https://linkedin.com/feed/x') = 'published', 'mark posted');
select pg_temp.expect(public.marketing_mark_posted('60000000-0000-4000-8000-0000000000b1') = 'published', 'mark posted is idempotent');
select pg_temp.expect((select published_ref = 'https://linkedin.com/feed/x' from public.review_items where id = '60000000-0000-4000-8000-0000000000b1'), 'post URL recorded');
select pg_temp.reset_user();

\echo MARKETING TESTS PASSED
rollback;
