-- LMS access control, quiz grading, idempotency, progress. Run after migrations + seed.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'learner@test.in', '{"full_name":"Lee Learner"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'other-learner@test.in', '{}'),
  ('00000000-0000-0000-0000-0000000000d3', 'teacher@test.in', '{}');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000d3', 'instructor');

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

-- a draft course that must stay invisible
insert into public.courses (id, slug, title, status, instructor_id) values ('20000000-0000-4000-8000-00000000dddd', 'secret-draft', 'Secret draft', 'draft', '00000000-0000-0000-0000-0000000000d3');
insert into public.course_modules (id, course_id, position, title) values ('30000000-0000-4000-8000-00000000dddd', '20000000-0000-4000-8000-00000000dddd', 1, 'M');
insert into public.lessons (id, course_id, module_id, position, slug, title, kind, is_preview)
  values ('40000000-0000-4000-8000-00000000dddd', '20000000-0000-4000-8000-00000000dddd', '30000000-0000-4000-8000-00000000dddd', 1, 'x', 'X', 'article', true);
insert into public.lesson_content (lesson_id, body_md) values ('40000000-0000-4000-8000-00000000dddd', 'draft body');
select pg_temp.expect_error($q$insert into public.lessons (course_id, module_id, position, slug, title, kind)
  values ('20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-00000000dddd', 9, 'y', 'Y', 'article')$q$,
  'lesson.course_id must match its module');

-- anon: public catalog only
set local role anon;
-- (+2 courses / +15 and +29 lessons from supabase/seeds/llm-foundations.sql and applied-llm-engineering.sql)
select pg_temp.expect((select count(*) from public.courses) = 4, 'anon sees published courses only');
select pg_temp.expect((select count(*) from public.lessons) = 62, 'anon sees published lesson metadata');
select pg_temp.expect((select lesson_count from public.course_stats where course_id='20000000-0000-4000-8000-000000000001') = 13, 'course_stats via invoker RLS');
select pg_temp.expect_error($q$select * from public.lesson_content$q$, 'anon cannot read lesson content');
select pg_temp.expect_error($q$select public.enroll_free('20000000-0000-4000-8000-000000000001')$q$, 'anon cannot enroll');
reset role;

-- learner, not enrolled
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect((select count(*) from public.lesson_content l join public.lessons x on x.id = l.lesson_id
  where x.course_id in ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002')) = 4, 'non-enrolled learner sees preview content only');
select pg_temp.expect((select count(*) from public.quiz_questions) = 0, 'no quiz questions before enrolling');
select pg_temp.expect_error($q$select correct_option_ids from public.quiz_questions$q$, 'answer key column not selectable');
select pg_temp.expect_error($q$select explanation from public.quiz_questions$q$, 'explanation column not selectable');
select pg_temp.expect_error($q$select answers from public.quiz_attempts$q$, 'raw answers column not selectable');
select pg_temp.expect_error($q$insert into public.enrollments (user_id, course_id, source) values (auth.uid(), '20000000-0000-4000-8000-000000000002', 'free')$q$, 'cannot insert enrollment directly');
select pg_temp.expect_error($q$select public.enroll_free('20000000-0000-4000-8000-000000000002')$q$, 'paid course needs payment');
select pg_temp.expect_error($q$select public.enroll_free('20000000-0000-4000-8000-00000000dddd')$q$, 'cannot enroll in draft');
select pg_temp.expect_error($q$select public.set_lesson_complete('40000000-0000-4000-8000-000000000102', true)$q$, 'progress requires enrollment');
select pg_temp.expect_error($q$select public.submit_quiz('40000000-0000-4000-8000-000000000104', '{}', gen_random_uuid())$q$, 'quiz requires access');

-- enroll via path (free courses only)
select pg_temp.expect(public.enroll_path_free('10000000-0000-4000-8000-000000000001') = 1, 'path enrolls the free course only');
select pg_temp.expect(public.enroll_path_free('10000000-0000-4000-8000-000000000001') = 0, 'path enrollment idempotent');
select public.enroll_free('20000000-0000-4000-8000-000000000001');
select pg_temp.expect((select count(*) from public.enrollments) = 1, 'single enrollment row');
select pg_temp.expect((select count(*) from public.lesson_content l join public.lessons x on x.id = l.lesson_id where x.course_id = '20000000-0000-4000-8000-000000000001') = 13, 'enrolled learner sees all course content');
select pg_temp.expect((select count(*) from public.quiz_questions where lesson_id='40000000-0000-4000-8000-000000000104') = 5, 'enrolled learner sees quiz questions');

-- progress
select public.record_lesson_view('40000000-0000-4000-8000-000000000101', 125);
select public.record_lesson_view('40000000-0000-4000-8000-000000000101', null);
select pg_temp.expect((select last_position_seconds from public.lesson_progress where lesson_id='40000000-0000-4000-8000-000000000101') = 125, 'resume position kept');
select public.set_lesson_complete('40000000-0000-4000-8000-000000000101', true);
select public.set_lesson_complete('40000000-0000-4000-8000-000000000101', true);
select pg_temp.expect((select count(*) from public.lesson_progress where completed_at is not null) = 1, 'complete is idempotent');
select pg_temp.expect_error($q$select public.set_lesson_complete('40000000-0000-4000-8000-000000000104', true)$q$, 'quiz cannot be self-completed');

-- quiz: fail, then pass, then replay
select pg_temp.expect((public.submit_quiz('40000000-0000-4000-8000-000000000104',
  '{"50000000-0000-4000-8000-000000010401":["a"]}', '11111111-1111-4111-8111-111111111111')->>'passed')::boolean = false, 'wrong answers fail');
select pg_temp.expect((select completed_at from public.lesson_progress where lesson_id='40000000-0000-4000-8000-000000000104') is null, 'failed quiz not completed');
select pg_temp.expect((public.submit_quiz('40000000-0000-4000-8000-000000000104',
  '{"50000000-0000-4000-8000-000000010401":["b"],"50000000-0000-4000-8000-000000010402":["b"],
    "50000000-0000-4000-8000-000000010403":["c","a","b","b"],"50000000-0000-4000-8000-000000010404":["b"],
    "50000000-0000-4000-8000-000000010405":["a"]}', '22222222-2222-4222-8222-222222222222')->>'score')::int = 4,
  'multi-select order/duplicates ignored, 4/5');
select pg_temp.expect((select completed_at from public.lesson_progress where lesson_id='40000000-0000-4000-8000-000000000104') is not null, '4/5 >= 60% completes quiz lesson');
select pg_temp.expect((public.submit_quiz('40000000-0000-4000-8000-000000000104', '{}', '22222222-2222-4222-8222-222222222222')->>'replayed')::boolean, 'same idempotency key replays stored result');
select pg_temp.expect((select count(*) from public.quiz_attempts) = 2, 'replay does not create an attempt');
select pg_temp.reset_user();

-- course completion
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select public.set_lesson_complete(id, true) from public.lessons
  where course_id = '20000000-0000-4000-8000-000000000001' and kind <> 'quiz';
select pg_temp.expect((select completed_at from public.enrollments) is null, 'not complete while quizzes pending');
select pg_temp.reset_user();
-- simulate passing the remaining quizzes as owner
insert into public.lesson_progress (user_id, lesson_id, course_id, completed_at)
  select '00000000-0000-0000-0000-0000000000d1', id, course_id, now() from public.lessons
  where course_id = '20000000-0000-4000-8000-000000000001' and kind = 'quiz'
  on conflict (user_id, lesson_id) do update set completed_at = now();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select public.set_lesson_complete('40000000-0000-4000-8000-000000000101', true);
select pg_temp.expect((select completed_at from public.enrollments) is not null, 'all lessons done => course completed');
select public.set_lesson_complete('40000000-0000-4000-8000-000000000101', false);
select pg_temp.expect((select completed_at from public.enrollments) is null, 'un-completing reopens course');
select pg_temp.expect_error($q$select public.staff_set_course_status('20000000-0000-4000-8000-000000000001', 'draft')$q$, 'learner cannot unpublish');
select pg_temp.reset_user();

-- isolation between learners
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
select pg_temp.expect((select count(*) from public.enrollments) = 0, 'cannot see others enrollments');
select pg_temp.expect((select count(*) from public.lesson_progress) = 0, 'cannot see others progress');
select pg_temp.expect((select count(*) from public.quiz_attempts) = 0, 'cannot see others attempts');
select pg_temp.reset_user();

-- staff
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect((select count(*) from public.courses) = 5, 'instructor sees drafts');
select pg_temp.expect((select count(*) from public.enrollments) >= 1, 'instructor sees enrollments');
select public.staff_set_course_status('20000000-0000-4000-8000-00000000dddd', 'published');
select pg_temp.expect((select published_at from public.courses where id='20000000-0000-4000-8000-00000000dddd') is not null, 'publish sets published_at');
select pg_temp.expect((select count(*) from public.audit_log where action='course.status_changed') = 0, 'instructor still cannot read audit log');
select pg_temp.reset_user();
select pg_temp.expect((select count(*) from public.audit_log where action='course.status_changed') = 1, 'status change audited');
select pg_temp.expect((select count(*) from public.audit_log where action='course.enrolled') = 1, 'enrollment audited once');

rollback;
\echo 'LMS TESTS PASSED'
