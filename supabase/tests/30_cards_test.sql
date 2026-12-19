-- Card-deck lessons (kind = 'cards'): envelope constraint, seeded free course, RLS, quiz grading.
-- Run after migrations + seed.sql + seeds/*.sql.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.as_user(_uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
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

insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000c1', 'card-learner@test.in', '{}');

-- shape of the seeded course
select pg_temp.expect((select count(*) from public.lessons l join public.courses c on c.id = l.course_id
  where c.slug = 'llm-foundations-for-builders' and l.kind = 'cards') = 8, 'free course has 8 card decks');
select pg_temp.expect((select count(*) from public.lesson_content lc join public.lessons l on l.id = lc.lesson_id
  join public.courses c on c.id = l.course_id where c.slug = 'llm-foundations-for-builders' and l.kind = 'cards'
  and lc.cards ->> 'version' = '1' and jsonb_array_length(lc.cards -> 'cards') >= 5) = 8, 'every deck has a v1 payload');
select pg_temp.expect((select price_paise from public.courses where slug = 'llm-foundations-for-builders') = 0, 'course is free');

-- envelope constraint
select pg_temp.expect_error($q$update public.lesson_content set cards = '{"version":2,"cards":[{},{}]}'
  where lesson_id = (select id from public.lessons where slug = 'tokens-the-unit-of-everything')$q$, 'rejects unknown deck version');
select pg_temp.expect_error($q$update public.lesson_content set cards = '{"version":1,"cards":{}}'
  where lesson_id = (select id from public.lessons where slug = 'tokens-the-unit-of-everything')$q$, 'rejects non-array cards');
select pg_temp.expect_error($q$update public.lesson_content set cards = '[]'
  where lesson_id = (select id from public.lessons where slug = 'tokens-the-unit-of-everything')$q$, 'rejects non-object payload');

-- correct answers for module 1's checkpoint, computed as owner (learners can't read the key)
select (select id from public.lessons where slug = 'checkpoint-tokens-and-decoding') as quiz_id \gset
select jsonb_object_agg(id, to_jsonb(correct_option_ids))::text as answers from public.quiz_questions where lesson_id = :'quiz_id' \gset

-- RLS: not enrolled => previews only
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((select count(*) from public.lesson_content lc join public.lessons l on l.id = lc.lesson_id
  join public.courses c on c.id = l.course_id where c.slug = 'llm-foundations-for-builders') = 2, 'non-enrolled learner sees 2 preview decks');
select pg_temp.expect((select count(*) from public.lessons l join public.courses c on c.id = l.course_id
  where c.slug = 'llm-foundations-for-builders') = 12, 'lesson metadata is public');

-- enroll, read everything, pass a checkpoint
select public.enroll_free((select id from public.courses where slug = 'llm-foundations-for-builders'));
select pg_temp.expect((select count(*) from public.lesson_content lc join public.lessons l on l.id = lc.lesson_id
  join public.courses c on c.id = l.course_id where c.slug = 'llm-foundations-for-builders') = 12, 'enrolled learner sees all 12 lessons');
select pg_temp.expect((select count(*) from public.quiz_questions where lesson_id = :'quiz_id') = 5, 'enrolled learner sees checkpoint questions');
select pg_temp.expect((public.submit_quiz(:'quiz_id', :'answers'::jsonb, gen_random_uuid()) ->> 'passed')::boolean, 'seeded answer key grades as a pass');
select public.set_lesson_complete((select id from public.lessons where slug = 'tokens-the-unit-of-everything'), true);
select pg_temp.expect((select count(*) from public.lesson_progress where completed_at is not null) = 2, 'card deck + quiz completed');

rollback;
\echo 'CARDS TESTS PASSED'
