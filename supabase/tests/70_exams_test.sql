-- Exam engine: privileges, key secrecy, start/resume idempotency, attempt limits, deadline enforcement,
-- auto-scoring, idempotent submit, LLM grading queue, staff override, anti-cheat flags.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'examinee@test.in', '{"full_name":"Esha Examinee"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'outsider@test.in', '{}'),
  ('00000000-0000-0000-0000-0000000000e3', 'exam-admin@test.in', '{}');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000e3', 'admin');
insert into public.enrollments (user_id, course_id, source)
  values ('00000000-0000-0000-0000-0000000000e1', '20000000-0000-4000-8000-000000000001', 'free');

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

-- ---------------------------------------------------------------- clients can't touch the schema
set local role anon;
select pg_temp.expect_error($q$select * from exams.questions$q$, 'anon cannot read exams.questions');
select pg_temp.expect_error($q$select public.exam_overview(gen_random_uuid())$q$, 'anon cannot call exam RPCs');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_error($q$select * from exams.exams$q$, 'authenticated cannot read exams.exams');
select pg_temp.expect_error($q$select exams.claim_grading(1, 60)$q$, 'authenticated cannot claim grading jobs');
select pg_temp.expect_error($q$select public.staff_exam_save(null, '20000000-0000-4000-8000-000000000001', '{"title":"Nope"}')$q$,
  'student cannot create exams');
select pg_temp.reset_user();

-- ---------------------------------------------------------------- staff builds an exam
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select set_config('t.exam', public.staff_exam_save(null, '20000000-0000-4000-8000-000000000001',
  '{"title":"RAG fundamentals check","duration_minutes":20,"pass_pct":60,"max_attempts":2,"shuffle_questions":true}')::text, true);
select pg_temp.expect_error(format($q$select public.staff_exam_set_status(%L, 'published')$q$, current_setting('t.exam')),
  'cannot publish an exam without questions');
select pg_temp.expect_error(format($q$select public.staff_exam_set_questions(%L, '[{"kind":"single","prompt":"x","options":[{"id":"a","text":"A"},{"id":"b","text":"B"}],"correct_option_ids":["z"]}]')$q$,
  current_setting('t.exam')), 'correct option ids must exist');
select pg_temp.expect_error(format($q$select public.staff_exam_set_questions(%L, '[{"kind":"single","prompt":"x","options":[{"id":"a","text":"A"},{"id":"b","text":"B"}],"correct_option_ids":["a","b"]}]')$q$,
  current_setting('t.exam')), 'single-choice needs exactly one correct option');
select pg_temp.expect(public.staff_exam_set_questions(current_setting('t.exam')::uuid, $j$[
  {"kind":"single","prompt":"Chunk overlap mainly helps…","points":2,"options":[{"id":"a","text":"Recall at boundaries"},{"id":"b","text":"Latency"},{"id":"c","text":"Cost"}],"correct_option_ids":["a"],"explanation":"Facts split across chunks."},
  {"kind":"multi","prompt":"Which are retrieval metrics?","points":2,"options":[{"id":"a","text":"Recall@k"},{"id":"b","text":"MRR"},{"id":"c","text":"BLEU"}],"correct_option_ids":["a","b"]},
  {"kind":"short","prompt":"Acronym for reciprocal rank fusion?","accepted_answers":["RRF"]},
  {"kind":"descriptive","prompt":"Why rerank?","points":5,"rubric":"Mentions precision at top-k and cross-encoders.","reference_answer":"Cross-encoders score query-doc pairs jointly."},
  {"kind":"code","prompt":"Write cosine similarity.","points":5,"language":"python","rubric":"Correct dot / norms; handles zero vectors.","starter_code":"def cos(a, b):\n    ..."}
]$j$::jsonb) = 5, 'staff sets 5 questions');
select public.staff_exam_set_status(current_setting('t.exam')::uuid, 'published');
select pg_temp.expect((public.staff_exam_get(current_setting('t.exam')::uuid)->'questions'->0->'correct_option_ids') is not null,
  'staff sees the answer key');
select pg_temp.reset_user();
select pg_temp.expect((select count(*) from public.audit_log where entity_type = 'exam' and entity_id = current_setting('t.exam')) = 3,
  'exam create, questions and publish are audited');

-- ---------------------------------------------------------------- outsider (not enrolled)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect((public.exam_overview(current_setting('t.exam')::uuid)->>'blocked_reason') = 'not_enrolled', 'outsider is told to enroll');
select pg_temp.expect_error(format($q$select public.exam_start(%L, gen_random_uuid())$q$, current_setting('t.exam')), 'outsider cannot start');
select pg_temp.reset_user();

-- ---------------------------------------------------------------- learner attempt 1
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect((public.exam_overview(current_setting('t.exam')::uuid)->>'can_start')::boolean, 'enrolled learner may start');
select set_config('t.a1', public.exam_start(current_setting('t.exam')::uuid, 'a1000000-0000-4000-8000-000000000001', 'vitest')::text, true);
select pg_temp.expect(public.exam_start(current_setting('t.exam')::uuid, 'a1000000-0000-4000-8000-000000000001')::text = current_setting('t.a1'),
  'start is idempotent on the key');
select pg_temp.expect(public.exam_start(current_setting('t.exam')::uuid, 'a1000000-0000-4000-8000-000000000099')::text = current_setting('t.a1'),
  'a new key resumes the in-progress attempt (one active attempt)');
select set_config('t.view', public.exam_attempt(current_setting('t.a1')::uuid)::text, true);
select pg_temp.expect(jsonb_array_length(current_setting('t.view')::jsonb->'questions') = 5, 'attempt shows 5 questions');
select pg_temp.expect(position('correct_option_ids' in current_setting('t.view')) = 0
  and position('accepted_answers' in current_setting('t.view')) = 0
  and position('rubric' in current_setting('t.view')) = 0
  and position('Cross-encoders score' in current_setting('t.view')) = 0, 'no keys, rubric or reference answer during the attempt');
select pg_temp.expect((current_setting('t.view')::jsonb->'attempt'->>'deadline_at')::timestamptz between now() + interval '19 minutes' and now() + interval '21 minutes',
  'deadline = start + duration');

select pg_temp.reset_user();
create temp table q on commit drop as select id, kind from exams.questions where exam_id = current_setting('t.exam')::uuid;
grant select on q to authenticated, exams_service;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');

select pg_temp.expect_error(format($q$select public.exam_save_answer(%L, %L, '["a","b"]')$q$, current_setting('t.a1'),
  (select id from q where kind = 'single')), 'single-choice rejects two options');
select pg_temp.expect_error(format($q$select public.exam_save_answer(%L, %L, '["zz"]')$q$, current_setting('t.a1'),
  (select id from q where kind = 'multi')), 'unknown option id rejected');
select public.exam_save_answer(current_setting('t.a1')::uuid, (select id from q where kind = 'single'), '["a"]');
select public.exam_save_answer(current_setting('t.a1')::uuid, (select id from q where kind = 'multi'), '["b","a"]');
select public.exam_save_answer(current_setting('t.a1')::uuid, (select id from q where kind = 'short'), '"  rrf "');
select public.exam_save_answer(current_setting('t.a1')::uuid, (select id from q where kind = 'descriptive'), '"Rerankers improve precision@k with cross-encoders."');
select public.exam_log_event(current_setting('t.a1')::uuid, 'hidden');
select public.exam_log_event(current_setting('t.a1')::uuid, 'paste');
select pg_temp.expect_error(format($q$select public.exam_log_event(%L, 'screenshot')$q$, current_setting('t.a1')), 'unknown proctor event rejected');
select pg_temp.reset_user();

-- another user can't save into or read this attempt
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect_error(format($q$select public.exam_attempt(%L)$q$, current_setting('t.a1')), 'outsider cannot read the attempt');
select pg_temp.expect_error(format($q$select public.exam_submit(%L)$q$, current_setting('t.a1')), 'outsider cannot submit the attempt');
select pg_temp.reset_user();

-- submit with a final flush (code answer), then replay
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select set_config('t.res', public.exam_submit(current_setting('t.a1')::uuid,
  jsonb_build_object((select id from q where kind = 'code')::text, 'import math\ndef cos(a,b): ...'))::text, true);
select pg_temp.expect((current_setting('t.res')::jsonb->'attempt'->>'status') = 'grading', 'subjective answers leave the attempt grading');
select pg_temp.expect((current_setting('t.res')::jsonb->'attempt'->>'score')::int = 5, 'objective answers auto-scored (2 + 2 + 1)');
select pg_temp.expect((current_setting('t.res')::jsonb->>'replayed')::boolean = false, 'first submit is not a replay');
select pg_temp.expect((public.exam_submit(current_setting('t.a1')::uuid)->>'replayed')::boolean, 'second submit replays');
select pg_temp.expect_error(format($q$select public.exam_save_answer(%L, %L, '["b"]')$q$, current_setting('t.a1'),
  (select id from q where kind = 'single')), 'no saves after submit');
select pg_temp.expect((current_setting('t.res')::jsonb->'questions'->0->>'correct_option_ids') is null
  or (current_setting('t.res')::jsonb->>'reveal')::boolean, 'keys only when the reveal policy allows');
select pg_temp.reset_user();

select pg_temp.expect((select flagged from exams.attempts where id = current_setting('t.a1')::uuid) = false
  and (select focus_losses + paste_events from exams.attempts where id = current_setting('t.a1')::uuid) = 2, 'proctor events counted, under threshold');

-- ---------------------------------------------------------------- grader
set local role exams_service;
select pg_temp.expect_error($q$select * from exams.answers$q$, 'grader has no direct table access');
create temp table claimed on commit drop as select * from exams.claim_grading(10, 120);
grant select on claimed to exams_service;
select pg_temp.expect((select count(*) from claimed) = 2, 'grader claims the descriptive + code answers');
select pg_temp.expect((select count(*) from exams.claim_grading(10, 120)) = 0, 'leased answers are not claimed twice');
select pg_temp.expect(exams.record_grade((select answer_id from claimed where kind = 'descriptive'), 99, 'Good.', 'groq/gpt-oss-120b', 0.9, false),
  'record descriptive grade');
select pg_temp.expect(not exams.record_grade((select answer_id from claimed where kind = 'descriptive'), 1, 'again', 'x', 0.9, false),
  'recording twice is a no-op');
select exams.grading_failed((select answer_id from claimed where kind = 'code'), 'hub 503', 5);
reset role;
select pg_temp.expect((select points from exams.answers where id = (select answer_id from claimed where kind = 'descriptive')) = 5,
  'LLM points are clamped to the question max');
select pg_temp.expect((select next_try_at > now() and lease_until is null from exams.answers where id = (select answer_id from claimed where kind = 'code')),
  'transient failure backs off');
update exams.answers set next_try_at = now() - interval '1 second', grade_tries = 5 where id = (select answer_id from claimed where kind = 'code');
set local role exams_service;
select pg_temp.expect((select count(*) from exams.claim_grading(10, 120)) = 1, 'retry is claimable after backoff');
select exams.grading_failed((select answer_id from claimed where kind = 'code'), 'hub 503', 5);
reset role;
select pg_temp.expect((select status from exams.attempts where id = current_setting('t.a1')::uuid) = 'needs_review',
  'exhausted retries -> needs_review');

-- ---------------------------------------------------------------- staff override finishes grading + emails
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect(jsonb_array_length(public.staff_exam_attempts(current_setting('t.exam')::uuid)) = 1, 'staff lists attempts');
select pg_temp.expect_error(format($q$select public.staff_grade_answer(%L, %L, 6, 'x')$q$, current_setting('t.a1'),
  (select id from q where kind = 'code')), 'override bounded by question points');
select set_config('t.g', public.staff_grade_answer(current_setting('t.a1')::uuid, (select id from q where kind = 'code'), 4, 'Misses zero vectors.')::text, true);
select pg_temp.expect((current_setting('t.g')::jsonb->'attempt'->>'status') = 'graded' and (current_setting('t.g')::jsonb->'attempt'->>'score')::int = 14,
  'override completes grading: 5 auto + 5 AI + 4 manual');
select pg_temp.expect((current_setting('t.g')::jsonb->'attempt'->>'passed')::boolean, '14/15 passes at 60%');
select pg_temp.expect_error(format($q$select public.staff_exam_set_questions(%L, '[]')$q$, current_setting('t.exam')),
  'questions locked after a learner attempt');
select set_config('t.copy', public.staff_exam_duplicate(current_setting('t.exam')::uuid)::text, true);
select pg_temp.expect((select jsonb_array_length(public.staff_exam_get(current_setting('t.copy')::uuid)->'questions')) = 5
  and (public.staff_exam_get(current_setting('t.copy')::uuid)->>'status') = 'draft', 'duplicate copies questions as a draft');
select pg_temp.reset_user();
select pg_temp.expect((select count(*) from notify.outbox where idempotency_key = 'exam-graded:' || current_setting('t.a1')) = 1,
  'learner emailed once grading completes');
select pg_temp.expect((select count(*) from public.audit_log where action = 'exam.answer_graded') = 1, 'override audited');

-- ---------------------------------------------------------------- attempt 2: timer runs out
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select set_config('t.a2', public.exam_start(current_setting('t.exam')::uuid, 'a1000000-0000-4000-8000-000000000002')::text, true);
select pg_temp.expect(current_setting('t.a2') <> current_setting('t.a1'), 'second attempt is a new row');
select public.exam_save_answer(current_setting('t.a2')::uuid, (select id from q where kind = 'single'), '["a"]');
select public.exam_log_event(current_setting('t.a2')::uuid, 'blur');
select public.exam_log_event(current_setting('t.a2')::uuid, 'blur');
select public.exam_log_event(current_setting('t.a2')::uuid, 'fullscreen_exit');
select pg_temp.reset_user();
select pg_temp.expect((select flagged from exams.attempts where id = current_setting('t.a2')::uuid), 'third focus loss flags the attempt');
update exams.attempts set deadline_at = now() - interval '2 minutes' where id = current_setting('t.a2')::uuid;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_error(format($q$select public.exam_save_answer(%L, %L, '["b"]')$q$, current_setting('t.a2'),
  (select id from q where kind = 'single')), 'saves refused after the deadline');
select set_config('t.r2', public.exam_submit(current_setting('t.a2')::uuid,
  jsonb_build_object((select id from q where kind = 'short')::text, 'RRF'))::text, true);
select pg_temp.expect((current_setting('t.r2')::jsonb->'attempt'->>'auto_submitted')::boolean, 'late submit is marked auto-submitted');
select pg_temp.expect((current_setting('t.r2')::jsonb->'attempt'->>'score')::int = 2, 'late flush ignored: only the saved single-choice counts');
select pg_temp.expect((current_setting('t.r2')::jsonb->'attempt'->>'status') = 'graded', 'unanswered subjective questions score 0 without the LLM');
select pg_temp.expect((public.exam_overview(current_setting('t.exam')::uuid)->>'blocked_reason') = 'no_attempts_left', 'max_attempts enforced');
select pg_temp.expect_error(format($q$select public.exam_start(%L, gen_random_uuid())$q$, current_setting('t.exam')), 'third start refused');
select pg_temp.reset_user();

-- ---------------------------------------------------------------- worker expiry
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select set_config('t.p', public.exam_start(current_setting('t.exam')::uuid, 'a1000000-0000-4000-8000-0000000000a1')::text, true);
select pg_temp.reset_user();
select pg_temp.expect((select is_preview from exams.attempts where id = current_setting('t.p')::uuid), 'staff attempt is a preview');
update exams.attempts set deadline_at = now() - interval '1 minute' where id = current_setting('t.p')::uuid;
set local role exams_service;
select pg_temp.expect(exams.expire_overdue(100) = 1, 'worker expires the overdue attempt');
reset role;
select pg_temp.expect((select status <> 'in_progress' and auto_submitted from exams.attempts where id = current_setting('t.p')::uuid), 'expired attempt auto-submitted');

-- ---------------------------------------------------------------- dashboard
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect(jsonb_array_length(public.my_exams()) = 1 and (public.my_exams()->0->>'passed')::boolean, 'dashboard lists the exam as passed');
select pg_temp.expect(jsonb_array_length(public.exam_list_for_course('20000000-0000-4000-8000-000000000001')) = 1, 'course lists its exam');
select pg_temp.reset_user();

\echo EXAM TESTS PASSED
rollback;
