-- Phase 5: certificate eligibility + idempotent claim, public verification, immutability, revocation,
-- leaderboard ranking / opt-out / staff exclusion, scoring dashboard, staff analytics, privileges.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'Learner.One@test.in', '{"full_name":"Asha Rao Kumar"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'learner2@test.in', '{}'),
  ('00000000-0000-0000-0000-0000000000a3', 'cert-admin@test.in', '{"full_name":"Ada Admin"}');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000a3', 'admin');
insert into public.enrollments (user_id, course_id, source) values
  ('00000000-0000-0000-0000-0000000000a1', '20000000-0000-4000-8000-000000000001', 'free'),
  ('00000000-0000-0000-0000-0000000000a2', '20000000-0000-4000-8000-000000000001', 'free');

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
create or replace function pg_temp.expect_error(_sql text, _msg text, _like text default null) returns void language plpgsql as $$
begin
  begin execute _sql;
  exception when others then
    if _like is not null and sqlerrm not like _like then raise exception 'ASSERTION FAILED: % (wrong error: %)', _msg, sqlerrm; end if;
    raise notice 'ok - % (%)', _msg, sqlerrm; return;
  end;
  raise exception 'ASSERTION FAILED (no error): %', _msg;
end $$;

-- ---------------------------------------------------------------- privileges
set local role anon;
select pg_temp.expect_error($q$select * from achievements.certificates$q$, 'anon cannot read certificates table');
select pg_temp.expect_error($q$select public.certificate_claim('20000000-0000-4000-8000-000000000001')$q$, 'anon cannot claim');
select pg_temp.expect_error($q$select public.leaderboard('all')$q$, 'anon cannot read leaderboards');
select pg_temp.expect(public.certificate_verify('AIA-00000-00000') is null, 'anon can verify; unknown code -> null');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_error($q$select * from achievements.certificates$q$, 'learner cannot read certificates table');
select pg_temp.expect_error($q$insert into public.leaderboard_prefs (user_id, visible) values ('00000000-0000-0000-0000-0000000000a1', false)$q$,
  'learner cannot write leaderboard_prefs directly');
select pg_temp.expect_error($q$select achievements.xp_events('-infinity', null)$q$, 'learner cannot call internal helpers');
select pg_temp.expect_error($q$select public.staff_course_analytics()$q$, 'learner cannot read staff analytics');
select pg_temp.expect_error($q$select public.staff_certificates()$q$, 'learner cannot list certificates');
select pg_temp.expect_error($q$select public.leaderboard('year')$q$, 'unknown period rejected');

-- ---------------------------------------------------------------- eligibility
select pg_temp.expect_error($q$select public.certificate_claim('20000000-0000-4000-8000-000000000001')$q$,
  'cannot claim before completing the course', '%not_eligible%');
select pg_temp.reset_user();

-- learner 1 completes every lesson (quizzes simulated as owner, as in 20_lms_test)
insert into public.lesson_progress (user_id, lesson_id, course_id, completed_at)
  select '00000000-0000-0000-0000-0000000000a1', id, course_id, now() - interval '1 hour' from public.lessons
   where course_id = '20000000-0000-4000-8000-000000000001'
  on conflict (user_id, lesson_id) do update set completed_at = excluded.completed_at;
select public.recompute_course_completion('00000000-0000-0000-0000-0000000000a1', '20000000-0000-4000-8000-000000000001');
-- learner 2 completes one lesson
insert into public.lesson_progress (user_id, lesson_id, course_id, completed_at)
  select '00000000-0000-0000-0000-0000000000a2', id, course_id, now() from public.lessons
   where course_id = '20000000-0000-4000-8000-000000000001' order by id limit 1;

-- admin publishes a one-question exam on the course
select set_config('t.q', '', true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
select set_config('t.exam', public.staff_exam_save(null, '20000000-0000-4000-8000-000000000001',
  '{"title":"Final check","pass_pct":50,"shuffle_questions":false,"shuffle_options":false}')::text, true);
select public.staff_exam_set_questions(current_setting('t.exam')::uuid,
  '[{"kind":"single","prompt":"2+2?","points":4,"options":[{"id":"a","text":"4"},{"id":"b","text":"5"}],"correct_option_ids":["a"]}]');
select public.staff_exam_set_status(current_setting('t.exam')::uuid, 'published');
select pg_temp.reset_user();
select set_config('t.q', (select id from exams.questions where exam_id = current_setting('t.exam')::uuid)::text, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
-- staff preview attempt must never count
select set_config('t.pa', public.exam_start(current_setting('t.exam')::uuid, gen_random_uuid())::text, true);
select public.exam_submit(current_setting('t.pa')::uuid,
  jsonb_build_object(current_setting('t.q'), '["a"]'::jsonb));
select pg_temp.reset_user();

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect((public.my_progress()->'courses'->0->>'eligible')::boolean = false, 'completed course with an unpassed exam is not eligible');
select pg_temp.expect_error($q$select public.certificate_claim('20000000-0000-4000-8000-000000000001')$q$,
  'cannot claim with a published exam not passed', '%not_eligible%');
-- fail once, then pass
select set_config('t.a1', public.exam_start(current_setting('t.exam')::uuid, gen_random_uuid())::text, true);
select public.exam_submit(current_setting('t.a1')::uuid,
  jsonb_build_object(current_setting('t.q'), '["b"]'::jsonb));
select pg_temp.expect_error($q$select public.certificate_claim('20000000-0000-4000-8000-000000000001')$q$,
  'a failed attempt does not unlock the certificate', '%not_eligible%');
select set_config('t.a2', public.exam_start(current_setting('t.exam')::uuid, gen_random_uuid())::text, true);
select public.exam_submit(current_setting('t.a2')::uuid,
  jsonb_build_object(current_setting('t.q'), '["a"]'::jsonb));
select pg_temp.expect((public.my_progress()->'courses'->0->>'eligible')::boolean, 'eligible after passing');

-- ---------------------------------------------------------------- claim (idempotent)
select set_config('t.c1', public.certificate_claim('20000000-0000-4000-8000-000000000001')::text, true);
select pg_temp.expect((current_setting('t.c1')::jsonb->>'created')::boolean, 'first claim creates');
select pg_temp.expect((current_setting('t.c1')::jsonb->>'code') ~ '^AIA-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$', 'code format');
select pg_temp.expect((current_setting('t.c1')::jsonb->>'recipient_name') = 'Asha Rao Kumar', 'name snapshot');
select pg_temp.expect((current_setting('t.c1')::jsonb->>'score_pct')::int = 100, 'score = best % across exams');
select set_config('t.c2', public.certificate_claim('20000000-0000-4000-8000-000000000001')::text, true);
select pg_temp.expect((current_setting('t.c2')::jsonb->>'created')::boolean = false
  and current_setting('t.c2')::jsonb->>'code' = current_setting('t.c1')::jsonb->>'code', 'second claim returns the same certificate');
select pg_temp.reset_user();
select set_config('t.code', current_setting('t.c1')::jsonb->>'code', true);
select set_config('t.cid', current_setting('t.c1')::jsonb->>'id', true);
select pg_temp.expect((select count(*) from achievements.certificates) = 1, 'exactly one certificate row');
select pg_temp.expect((select identity_hash from achievements.certificates)
  = 'sha256$' || encode(sha256(convert_to('learner.one@test.in' || (select identity_salt from achievements.certificates), 'UTF8')), 'hex'),
  'identity hash = sha256(lower(email) || salt)');
select pg_temp.expect(exists (select 1 from public.audit_log where action = 'certificate.issued' and entity_id = current_setting('t.cid')), 'issue audited');
select pg_temp.expect((select count(*) from notify.outbox where template = 'certificate_issued') = 1, 'one certificate email queued');

-- name required (learner 2 has no name; make them eligible as owner)
update public.enrollments set completed_at = now()
 where user_id = '00000000-0000-0000-0000-0000000000a2' and course_id = '20000000-0000-4000-8000-000000000001';
insert into exams.attempts (exam_id, user_id, attempt_no, idempotency_key, status, submitted_at, graded_at, question_order, score, max_score, passed)
  values (current_setting('t.exam')::uuid, '00000000-0000-0000-0000-0000000000a2', 1, gen_random_uuid(), 'graded', now(), now(),
          array(select id from exams.questions where exam_id = current_setting('t.exam')::uuid), 2, 4, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect_error($q$select public.certificate_claim('20000000-0000-4000-8000-000000000001')$q$,
  'claim needs a name on the profile', '%name_required%');
select pg_temp.reset_user();

-- ---------------------------------------------------------------- verification + immutability
set local role anon;
select pg_temp.expect((public.certificate_verify(lower(current_setting('t.code')))->>'recipient_name') = 'Asha Rao Kumar', 'anon verifies (case-insensitive)');
select pg_temp.expect((public.certificate_verify(current_setting('t.code'))->>'revoked')::boolean = false, 'valid certificate is not revoked');
select pg_temp.expect(public.certificate_verify(current_setting('t.code')) ? 'identity_hash'
  and not public.certificate_verify(current_setting('t.code')) ? 'user_id', 'verify exposes no internal ids');
reset role;
select pg_temp.expect_error($q$update achievements.certificates set recipient_name = 'Someone Else'$q$, 'certificate snapshot is immutable');
select pg_temp.expect_error($q$delete from achievements.certificates$q$, 'certificates cannot be deleted');

-- ---------------------------------------------------------------- leaderboard
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select set_config('t.lb', public.leaderboard('all')::text, true);
select pg_temp.expect((current_setting('t.lb')::jsonb->'rows'->0->>'name') = 'Asha K.', 'names shortened to First L.');
select pg_temp.expect((current_setting('t.lb')::jsonb->'rows'->0->>'is_me')::boolean, 'learner 1 ranks first');
select pg_temp.expect((current_setting('t.lb')::jsonb->'rows'->1->>'xp')::int = 160, 'learner 2: 10 (lesson) + 100 (course) + 50 (exam %)');
select pg_temp.expect(jsonb_array_length(current_setting('t.lb')::jsonb->'rows') = 2, 'staff are not on the board');
select pg_temp.expect((current_setting('t.lb')::jsonb->'me'->>'xp')::int
  = (select count(*) * 10 + 100 + 100 from public.lessons where course_id = '20000000-0000-4000-8000-000000000001'),
  'learner 1 XP = lessons*10 + course 100 + exam 100 (best attempt only)');
select pg_temp.expect((public.leaderboard('week', '20000000-0000-4000-8000-000000000001')->'me'->>'rank')::int = 1, 'course + week board');
select public.set_leaderboard_visible(false);
select set_config('t.lb', public.leaderboard('all')::text, true);
select pg_temp.expect(jsonb_array_length(current_setting('t.lb')::jsonb->'rows') = 1
  and (current_setting('t.lb')::jsonb->'rows'->0->>'rank')::int = 1, 'opted-out learner hidden; others re-ranked');
select pg_temp.expect((current_setting('t.lb')::jsonb->'me'->>'rank')::int = 1
  and (current_setting('t.lb')::jsonb->'me'->>'visible')::boolean = false, 'opted-out learner still sees own standing');
select public.set_leaderboard_visible(true);

-- ---------------------------------------------------------------- scoring dashboard
select set_config('t.p', public.my_progress()::text, true);
select pg_temp.expect((current_setting('t.p')::jsonb->>'streak_days')::int = 1, 'streak counts today');
select pg_temp.expect((current_setting('t.p')::jsonb->>'rank')::int = 1, 'dashboard rank');
select pg_temp.expect(jsonb_array_length(current_setting('t.p')::jsonb->'activity') = 84, '12-week activity grid');
select pg_temp.expect((current_setting('t.p')::jsonb->'exams'->>'attempts')::int = 2
  and (current_setting('t.p')::jsonb->'exams'->>'passed')::int = 1, 'exam stats: 2 attempts, 1 exam passed');
select pg_temp.expect((current_setting('t.p')::jsonb->'courses'->0->'certificate'->>'code') = current_setting('t.code'), 'course row links its certificate');
select pg_temp.reset_user();

-- ---------------------------------------------------------------- staff
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
select set_config('t.an', (select x::text from jsonb_array_elements(public.staff_course_analytics()) x
  where x->>'course_id' = '20000000-0000-4000-8000-000000000001'), true);
select pg_temp.expect((current_setting('t.an')::jsonb->>'enrolled')::int = 2
  and (current_setting('t.an')::jsonb->>'completed')::int = 2
  and (current_setting('t.an')::jsonb->>'certificates')::int = 1
  and (current_setting('t.an')::jsonb->>'pass_rate_pct')::int = 67, 'course analytics (2 of 3 graded attempts passed)');
select pg_temp.expect(jsonb_array_length(public.staff_certificates('asha')) = 1, 'staff search by name');
select pg_temp.expect_error(format($q$select public.staff_certificate_set_revoked(%L, true, '')$q$, current_setting('t.cid')), 'revoke needs a reason');
select public.staff_certificate_set_revoked(current_setting('t.cid')::uuid, true, 'Exam integrity review');
select public.staff_certificate_set_revoked(current_setting('t.cid')::uuid, true, 'Exam integrity review');
select pg_temp.expect((select count(*) from public.audit_log where action = 'certificate.revoked') = 1, 'revoke audited once (idempotent)');
select pg_temp.reset_user();
set local role anon;
select pg_temp.expect((public.certificate_verify(current_setting('t.code'))->>'revoked')::boolean, 'verification shows revocation');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect((public.certificate_claim('20000000-0000-4000-8000-000000000001')->>'revoked')::boolean, 'reclaim does not re-issue a revoked certificate');
select pg_temp.expect_error(format($q$select public.staff_certificate_set_revoked(%L, false)$q$, current_setting('t.cid')), 'learner cannot reinstate');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
select public.staff_certificate_set_revoked(current_setting('t.cid')::uuid, false);
select pg_temp.expect((public.certificate_verify(current_setting('t.code'))->>'revoked')::boolean = false, 'admin reinstates');
select pg_temp.reset_user();

-- reissue with a corrected name: old row revoked with a pointer, new code, learner's claim returns the new one
select set_config('request.jwt.claims', '{}', true);
update public.profiles set full_name = 'Asha R. Kumar' where id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_error(format($q$select public.staff_certificate_reissue(%L)$q$, current_setting('t.cid')), 'learner cannot reissue');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
select set_config('t.new', public.staff_certificate_reissue(current_setting('t.cid')::uuid)::text, true);
select pg_temp.expect((current_setting('t.new')::jsonb->>'recipient_name') = 'Asha R. Kumar'
  and current_setting('t.new')::jsonb->>'code' <> current_setting('t.code'), 'reissue snapshots the corrected name under a new code');
select pg_temp.expect((public.certificate_verify(current_setting('t.code'))->>'revoked')::boolean, 'old code now reads revoked');
select pg_temp.expect_error(format($q$select public.staff_certificate_set_revoked(%L, false)$q$, current_setting('t.cid')),
  'cannot reinstate the old one while a valid certificate exists', '%already has a valid%');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect((public.certificate_claim('20000000-0000-4000-8000-000000000001')->>'code') = current_setting('t.new')::jsonb->>'code',
  'claim returns the latest certificate');
select pg_temp.reset_user();
select pg_temp.expect((select count(*) from achievements.certificates where revoked_at is null) = 1, 'still one valid certificate');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect((public.my_progress()->'courses'->0->'certificate'->>'code') = current_setting('t.new')::jsonb->>'code',
  'dashboard shows the reissued certificate');
select pg_temp.reset_user();

\echo ACHIEVEMENTS TESTS PASSED
rollback;
