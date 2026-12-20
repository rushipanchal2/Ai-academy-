-- Agents: review queue isolation, admin-only decisions, publish paths, auto-publish gate. Run after migrations.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'boss@test.in'),
  ('00000000-0000-0000-0000-0000000000a2', 'student@test.in');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000a1', 'admin');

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

-- a cards lesson and a quiz lesson to publish into
insert into public.courses (id, slug, title, status, instructor_id) values ('20000000-0000-4000-8000-0000000000a1', 'agents-test', 'Agents test', 'draft', '00000000-0000-0000-0000-0000000000a1');
insert into public.course_modules (id, course_id, position, title) values ('30000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-0000000000a1', 1, 'M');
insert into public.lessons (id, course_id, module_id, position, slug, title, kind) values
  ('40000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-0000000000a1', 1, 'deck', 'Deck', 'cards'),
  ('40000000-0000-4000-8000-0000000000a2', '20000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-0000000000a1', 2, 'quiz', 'Quiz', 'quiz');

insert into public.content_plans (id, kind, title, input, target_lesson_id, status)
  values ('50000000-0000-4000-8000-0000000000a1', 'card_deck', 'Deck plan', '{"course":"C","lesson":"L","objectives":["o"]}', '40000000-0000-4000-8000-0000000000a1', 'drafted'),
         ('50000000-0000-4000-8000-0000000000a2', 'quiz', 'Quiz plan', '{"topic":"T","objectives":["o"]}', '40000000-0000-4000-8000-0000000000a2', 'drafted');

-- ---------------------------------------------------------------- worker role
set local role agents_service;
insert into public.review_items (id, kind, title, payload, origin, origin_id, idempotency_key, checks) values
  ('60000000-0000-4000-8000-0000000000a1', 'short_card', 'Short', '{"short":{"headline":"Tiny model beats big one","summary":"s","takeaway":"t","tags":["llm","eval"]},"report":{"executive_summary":"e"},"sourceUrl":"https://arxiv.org/abs/1","sourceTitle":"Paper"}', 'news', null, 'short:test-0001', '{"passed":true,"score":0.9}'),
  ('60000000-0000-4000-8000-0000000000a2', 'card_deck', 'Deck', '{"deck":{"version":1,"cards":[{"id":"a"},{"id":"b"}]}}', 'content_plan', '50000000-0000-4000-8000-0000000000a1', 'deck:test-0001', '{}'),
  ('60000000-0000-4000-8000-0000000000a3', 'quiz', 'Quiz', '{"quiz":{"questions":[{"prompt":"Q1","multi":false,"options":[{"id":"a","text":"x"},{"id":"b","text":"y"}],"correct_option_ids":["a"],"explanation":"e"}]}}', 'content_plan', '50000000-0000-4000-8000-0000000000a2', 'quiz:test-0001', '{}'),
  ('60000000-0000-4000-8000-0000000000a4', 'short_card', 'Short 2', '{"short":{"headline":"Second","summary":"s","takeaway":"t","tags":["x1"]},"report":{},"sourceUrl":"https://example.com/2"}', 'news', null, 'short:test-0002', '{"passed":true,"score":0.95}');
select pg_temp.expect_error($$update public.review_items set status = 'published' where id = '60000000-0000-4000-8000-0000000000a1'$$, 'worker cannot change review status');
select pg_temp.expect_error($$select public.review_decide('60000000-0000-4000-8000-0000000000a1', true)$$, 'worker cannot call review_decide');
select pg_temp.expect_error($$insert into public.ai_shorts (review_item_id, slug, headline, summary, source_url) values ('60000000-0000-4000-8000-0000000000a1', 'x', 'h', 's', 'https://x')$$, 'worker cannot publish shorts directly');
-- auto-publish refused while the gate is "review"
select pg_temp.expect(public.agents_auto_publish('60000000-0000-4000-8000-0000000000a4') = 'pending', 'auto-publish blocked by news.gate=review');
reset role;

-- ---------------------------------------------------------------- learners / anon
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect((select count(*) = 0 from public.review_items), 'student sees no review items');
select pg_temp.expect((select count(*) = 0 from public.agent_settings), 'student sees no agent settings');
select pg_temp.expect_error($$select public.review_decide('60000000-0000-4000-8000-0000000000a1', true)$$, 'student cannot approve');
select pg_temp.expect_error($$insert into public.content_plans (kind, title, input, created_by) values ('quiz', 't', '{}', '00000000-0000-0000-0000-0000000000a2')$$, 'student cannot queue content');
select pg_temp.reset_user();

-- ---------------------------------------------------------------- admin
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect((select count(*) = 4 from public.review_items), 'admin sees the queue');
select pg_temp.expect(public.review_decide('60000000-0000-4000-8000-0000000000a1', true, 'good') = 'published', 'approve short -> published');
select pg_temp.expect(public.review_decide('60000000-0000-4000-8000-0000000000a1', false) = 'published', 'second decision is a no-op');
select pg_temp.expect((select count(*) = 1 from public.ai_shorts where slug like 'tiny-model-beats-big-one-%' and tags = '{llm,eval}'), 'short row with slug and tags');
select pg_temp.expect(public.review_decide('60000000-0000-4000-8000-0000000000a2', true) = 'published', 'approve deck -> published');
select pg_temp.expect((select cards -> 'cards' -> 1 ->> 'id' = 'b' from public.lesson_content where lesson_id = '40000000-0000-4000-8000-0000000000a1'), 'deck written to the cards lesson');
select pg_temp.expect(public.review_decide('60000000-0000-4000-8000-0000000000a3', true) = 'published', 'approve quiz -> published');
select pg_temp.expect((select count(*) = 1 from public.quiz_questions where lesson_id = '40000000-0000-4000-8000-0000000000a2'), 'quiz questions appended');
select pg_temp.expect((select count(*) = 3 from public.audit_log where action like 'review.%'), 'decisions audited');
update public.agent_settings set value = '"auto"' where key = 'news.gate';
insert into public.content_plans (kind, title, input, created_by) values ('quiz', 'Admin plan', '{"topic":"x"}', '00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect((select count(*) = 1 from public.content_plans where title = 'Admin plan' and status = 'pending'), 'admin can queue content');
select pg_temp.expect_error($$update public.content_plans set status = 'drafted' where title = 'Admin plan'$$, 'admin cannot fake a drafted status');
select pg_temp.reset_user();

set local role agents_service;
select pg_temp.expect(public.agents_auto_publish('60000000-0000-4000-8000-0000000000a4') = 'published', 'auto-publish once gate=auto and checks passed');
reset role;

set local role anon;
select pg_temp.expect((select count(*) = 2 from public.ai_shorts), 'anon reads published shorts');
select pg_temp.expect_error('select * from public.news_items', 'anon cannot read raw news items');
reset role;

\echo AGENTS TESTS PASSED
rollback;
