-- =============================================================================
-- Phase 4: exam engine (owned by services/exams). Schema `exams`, role `exams_service`.
-- Timed exams with MCQ / short / descriptive / code questions, server-enforced deadlines, basic anti-cheat,
-- deterministic auto-scoring in SQL and LLM grading (through the LLM hub) for descriptive and code answers.
--
-- Rules:
--   * The clock is the database's. deadline_at = least(started_at + duration, closes_at). Saves after
--     deadline + 30 s grace are refused; overdue attempts are finalised lazily (any read) and by the worker.
--   * Answer keys, rubrics and reference answers never leave the database for learners: no table grants for
--     anon/authenticated; learners go through SECURITY DEFINER RPCs that strip them (reveal policy applies after
--     submit).
--   * Submit is idempotent: the attempt row lock serialises submit / auto-expiry / replays; a finished attempt
--     just returns its result. Start is idempotent on (user, idempotency_key) and resumes an in-progress attempt.
--   * The grader (exams_service) can only claim queued answers and record grades through functions. It never
--     sees who wrote an answer. LLM grades can be overridden by staff (audited); low confidence -> needs_review.
--   * Questions are locked once a learner has attempted the exam (staff preview attempts are discarded on edit).
--   * course_id / user_id are LMS / identity ids: no cross-schema FKs (same seam rule as billing).
-- Idempotent.
-- =============================================================================

create schema if not exists exams;
revoke all on schema exams from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'exams_service') then
    create role exams_service nologin;
  end if;
end$$;
grant usage on schema exams to exams_service;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists exams.exams (
  id                uuid primary key default gen_random_uuid(),
  course_id         uuid not null,
  title             text not null check (char_length(title) between 3 and 160),
  description_md    text check (char_length(description_md) <= 20000),
  status            public.content_status not null default 'draft',
  duration_minutes  int check (duration_minutes between 1 and 600),          -- null = untimed (take-home assignment)
  pass_pct          int not null default 60 check (pass_pct between 0 and 100),
  max_attempts      int check (max_attempts between 1 and 50),               -- null = unlimited
  shuffle_questions boolean not null default true,
  shuffle_options   boolean not null default true,
  reveal            text not null default 'after_submit' check (reveal in ('never', 'after_submit', 'after_close')),
  opens_at          timestamptz,
  closes_at         timestamptz,
  flag_threshold    int not null default 3 check (flag_threshold between 1 and 100),
  created_by        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (closes_at is null or opens_at is null or closes_at > opens_at),
  check (reveal <> 'after_close' or closes_at is not null)
);
create index if not exists exams_course_idx on exams.exams (course_id);

create table if not exists exams.questions (
  id                 uuid primary key default gen_random_uuid(),
  exam_id            uuid not null references exams.exams(id) on delete cascade,
  position           int not null check (position >= 1),
  kind               text not null check (kind in ('single', 'multi', 'short', 'descriptive', 'code')),
  prompt             text not null check (char_length(prompt) between 1 and 5000),
  points             int not null default 1 check (points between 1 and 100),
  options            jsonb check (options is null or (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 8)),
  correct_option_ids text[],
  accepted_answers   text[],                                              -- short: normalised exact match
  rubric             text check (char_length(rubric) <= 5000),
  reference_answer   text check (char_length(reference_answer) <= 20000),
  language           text check (language in ('python', 'javascript', 'typescript', 'sql', 'java', 'cpp', 'go', 'bash', 'other')),
  starter_code       text check (char_length(starter_code) <= 20000),
  explanation        text check (char_length(explanation) <= 2000),
  unique (exam_id, position) deferrable initially deferred,
  check (case kind
           when 'single' then options is not null and cardinality(correct_option_ids) = 1
           when 'multi' then options is not null and cardinality(correct_option_ids) >= 1
           when 'short' then cardinality(accepted_answers) >= 1
           when 'descriptive' then rubric is not null
           when 'code' then rubric is not null and language is not null
         end)
);
create index if not exists questions_exam_idx on exams.questions (exam_id, position);

create table if not exists exams.attempts (
  id               uuid primary key default gen_random_uuid(),
  exam_id          uuid not null references exams.exams(id) on delete cascade,
  user_id          uuid not null,
  attempt_no       int not null check (attempt_no >= 1),
  idempotency_key  uuid not null,
  is_preview       boolean not null default false,                         -- staff trying their own exam
  status           text not null default 'in_progress'
                   check (status in ('in_progress', 'grading', 'needs_review', 'graded')),
  started_at       timestamptz not null default now(),
  deadline_at      timestamptz,
  submitted_at     timestamptz,
  auto_submitted   boolean not null default false,
  graded_at        timestamptz,
  question_order   uuid[] not null,
  option_order     jsonb not null default '{}'::jsonb,
  score            int,
  max_score        int not null check (max_score >= 0),
  passed           boolean,
  focus_losses     int not null default 0,
  paste_events     int not null default 0,
  event_count      int not null default 0,
  flagged          boolean not null default false,
  user_agent       text check (char_length(user_agent) <= 400),
  unique (user_id, idempotency_key),
  unique (exam_id, user_id, attempt_no),
  check ((status = 'in_progress') = (submitted_at is null)),
  check (status <> 'graded' or (graded_at is not null and score is not null and passed is not null))
);
create unique index if not exists attempts_one_active_idx on exams.attempts (exam_id, user_id) where status = 'in_progress';
create index if not exists attempts_user_idx on exams.attempts (user_id, started_at desc);
create index if not exists attempts_exam_status_idx on exams.attempts (exam_id, status);
create index if not exists attempts_deadline_idx on exams.attempts (deadline_at) where status = 'in_progress';

create table if not exists exams.answers (
  id             uuid primary key default gen_random_uuid(),
  attempt_id     uuid not null references exams.attempts(id) on delete cascade,
  question_id    uuid not null references exams.questions(id) on delete cascade,
  response       jsonb,
  saved_at       timestamptz not null default now(),
  -- saved: during the attempt; auto: scored in SQL; queued: waiting for the LLM grader; ai: LLM-graded;
  -- needs_review: LLM unsure or failed, staff must confirm; manual: staff override (final).
  grade_status   text not null default 'saved' check (grade_status in ('saved', 'auto', 'queued', 'ai', 'needs_review', 'manual')),
  points         int check (points >= 0),
  max_points     int check (max_points >= 1),
  feedback       text check (char_length(feedback) <= 5000),
  ai_model       text check (char_length(ai_model) <= 200),
  ai_confidence  numeric(3,2) check (ai_confidence between 0 and 1),
  grade_tries    int not null default 0,
  next_try_at    timestamptz,
  lease_until    timestamptz,
  last_error     text check (char_length(last_error) <= 1000),
  graded_by      uuid,
  graded_at      timestamptz,
  unique (attempt_id, question_id),
  check (points is null or max_points is null or points <= max_points)
);
create index if not exists answers_queue_idx on exams.answers (next_try_at) where grade_status = 'queued';
create index if not exists answers_question_idx on exams.answers (question_id);

create table if not exists exams.proctor_events (
  id          bigint generated always as identity primary key,
  attempt_id  uuid not null references exams.attempts(id) on delete cascade,
  kind        text not null check (kind in ('blur', 'hidden', 'paste', 'copy', 'fullscreen_exit', 'context_menu')),
  detail      jsonb check (detail is null or pg_column_size(detail) <= 1024),
  at          timestamptz not null default now()
);
create index if not exists proctor_events_attempt_idx on exams.proctor_events (attempt_id, at);

drop trigger if exists exams_touch on exams.exams;
create trigger exams_touch before update on exams.exams for each row execute function public.touch_updated_at();

-- No client grants; RLS on with no policies (defence in depth if a grant ever slips in).
revoke all on exams.exams, exams.questions, exams.attempts, exams.answers, exams.proctor_events from public, anon, authenticated;
alter table exams.exams          enable row level security;
alter table exams.questions      enable row level security;
alter table exams.attempts       enable row level security;
alter table exams.answers        enable row level security;
alter table exams.proctor_events enable row level security;

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------
create or replace function exams.grace() returns interval language sql immutable as $$ select interval '30 seconds' $$;

create or replace function exams.norm(_s text) returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(coalesce(_s, '')), '\s+', ' ', 'g'))
$$;

-- Score totals + status from the answer rows. Emails the learner when async grading finishes.
create or replace function exams.recompute_attempt(_attempt_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _a record;
  _score int; _pending int; _review int;
  _status text; _passed boolean;
  _p record;
begin
  select at.*, e.pass_pct, e.title as exam_title into _a
    from exams.attempts at join exams.exams e on e.id = at.exam_id where at.id = _attempt_id;
  if _a.id is null or _a.status = 'in_progress' then return; end if;
  select coalesce(sum(points), 0),
         count(*) filter (where grade_status = 'queued'),
         count(*) filter (where grade_status = 'needs_review')
    into _score, _pending, _review
    from exams.answers where attempt_id = _attempt_id;
  _status := case when _pending > 0 then 'grading' when _review > 0 then 'needs_review' else 'graded' end;
  _passed := case when _status = 'graded' then (_score * 100) >= (_a.pass_pct * greatest(_a.max_score, 1)) end;
  update exams.attempts
     set score = _score, status = _status, passed = _passed,
         graded_at = case when _status = 'graded' then coalesce(graded_at, now()) end
   where id = _attempt_id;
  -- Results that took a while (LLM grading / staff review) get an email; instant MCQ results don't.
  if _status = 'graded' and _a.status in ('grading', 'needs_review') and not _a.is_preview then
    select email, full_name into _p from public.profiles where id = _a.user_id;
    if _p.email is not null then
      perform notify.enqueue('exam-graded:' || _attempt_id::text, 'exams.attempt_graded.v1', 'email', _p.email::text, 'exam_result',
        jsonb_build_object('fullName', _p.full_name, 'examTitle', _a.exam_title, 'examId', _a.exam_id, 'attemptId', _attempt_id,
                           'score', _score, 'maxScore', _a.max_score, 'passed', _passed));
    end if;
  end if;
end$$;

-- Close an in-progress attempt (caller holds the row lock): score objective answers, queue subjective ones.
create or replace function exams.finalize_attempt(_attempt_id uuid, _auto boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Every question gets a row, answered or not.
  insert into exams.answers (attempt_id, question_id, response)
    select _attempt_id, q, null from exams.attempts at, unnest(at.question_order) q where at.id = _attempt_id
  on conflict (attempt_id, question_id) do nothing;

  update exams.answers an
     set max_points = q.points,
         points = case
           when an.response is null or an.response = 'null'::jsonb or an.response = '""'::jsonb or an.response = '[]'::jsonb then 0
           when q.kind in ('single', 'multi') then
             case when (select coalesce(array_agg(distinct v order by v), '{}') from jsonb_array_elements_text(
                          case when jsonb_typeof(an.response) = 'array' then an.response else '[]'::jsonb end) v)
                     = (select array_agg(distinct x order by x) from unnest(q.correct_option_ids) x)
                  then q.points else 0 end
           when q.kind = 'short' then
             case when jsonb_typeof(an.response) = 'string'
                   and exams.norm(an.response #>> '{}') = any (select exams.norm(x) from unnest(q.accepted_answers) x)
                  then q.points else 0 end
           else null
         end,
         grade_status = case
           when q.kind in ('descriptive', 'code')
                and jsonb_typeof(an.response) = 'string' and btrim(an.response #>> '{}') <> '' then 'queued'
           else 'auto' end,
         feedback = case
           when q.kind in ('descriptive', 'code')
                and not (jsonb_typeof(an.response) = 'string' and btrim(an.response #>> '{}') <> '') then 'No answer submitted.'
         end,
         next_try_at = now(),
         graded_at = case when q.kind in ('single', 'multi', 'short') then now() end
    from exams.questions q
   where an.attempt_id = _attempt_id and q.id = an.question_id;

  update exams.attempts set status = 'grading', submitted_at = now(), auto_submitted = _auto where id = _attempt_id;
  perform exams.recompute_attempt(_attempt_id);
end$$;

-- Finalise attempts whose deadline (+ grace) has passed. Used by the worker and lazily by learner RPCs.
create or replace function exams.expire_overdue(_limit int default 200)
returns int language plpgsql security definer set search_path = '' as $$
declare _id uuid; _n int := 0;
begin
  for _id in
    select id from exams.attempts
     where status = 'in_progress' and deadline_at is not null and deadline_at + exams.grace() < now()
     order by deadline_at limit _limit
     for update skip locked
  loop
    perform exams.finalize_attempt(_id, true);
    _n := _n + 1;
  end loop;
  return _n;
end$$;

create or replace function exams.can_edit_exam(_exam_id uuid, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from exams.exams e where e.id = _exam_id and public.can_edit_course(e.course_id, _uid));
$$;

-- Learner-safe question payload (no keys) in the attempt's option order.
create or replace function exams.question_public(_q exams.questions, _option_order jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', _q.id, 'kind', _q.kind, 'prompt', _q.prompt, 'points', _q.points, 'language', _q.language,
    'starter_code', _q.starter_code,
    'options', case when _q.options is not null then (
      select jsonb_agg(jsonb_build_object('id', o->>'id', 'text', o->>'text')
                       order by coalesce(array_position(array(select jsonb_array_elements_text(_option_order->(_q.id::text))), o->>'id'), ord::int))
        from jsonb_array_elements(_q.options) with ordinality as t(o, ord)) end));
$$;

-- Full attempt view. Keys only when the reveal policy allows (or for staff).
create or replace function exams.attempt_view(_attempt_id uuid, _staff boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  _a exams.attempts; _e exams.exams; _reveal boolean; _course record; _out jsonb;
begin
  select * into _a from exams.attempts where id = _attempt_id;
  select * into _e from exams.exams where id = _a.exam_id;
  select id, slug, title into _course from public.courses where id = _e.course_id;
  _reveal := _staff or (_a.status <> 'in_progress' and (_e.reveal = 'after_submit' or (_e.reveal = 'after_close' and _e.closes_at < now())));
  _out := jsonb_build_object(
    'attempt', jsonb_build_object('id', _a.id, 'attempt_no', _a.attempt_no, 'status', _a.status, 'started_at', _a.started_at,
       'deadline_at', _a.deadline_at, 'submitted_at', _a.submitted_at, 'auto_submitted', _a.auto_submitted, 'score', _a.score,
       'max_score', _a.max_score, 'passed', _a.passed, 'flagged', _a.flagged, 'focus_losses', _a.focus_losses,
       'paste_events', _a.paste_events, 'is_preview', _a.is_preview, 'server_now', now()),
    'exam', jsonb_build_object('id', _e.id, 'title', _e.title, 'duration_minutes', _e.duration_minutes, 'pass_pct', _e.pass_pct,
       'reveal', _e.reveal, 'closes_at', _e.closes_at, 'status', _e.status),
    'course', jsonb_build_object('id', _course.id, 'slug', _course.slug, 'title', _course.title),
    'reveal', _reveal,
    'questions', coalesce((
      select jsonb_agg(exams.question_public(q, _a.option_order)
               || jsonb_build_object('response', an.response)
               || case when _a.status <> 'in_progress' then jsonb_strip_nulls(jsonb_build_object(
                    'points', an.points, 'max_points', coalesce(an.max_points, q.points), 'feedback', an.feedback,
                    'grade_status', an.grade_status)) else '{}'::jsonb end
               || case when _reveal then jsonb_strip_nulls(jsonb_build_object(
                    'correct_option_ids', to_jsonb(q.correct_option_ids), 'accepted_answers', to_jsonb(q.accepted_answers),
                    'explanation', q.explanation, 'reference_answer', q.reference_answer)) else '{}'::jsonb end
               || case when _staff then jsonb_strip_nulls(jsonb_build_object(
                    'rubric', q.rubric, 'ai_model', an.ai_model, 'ai_confidence', an.ai_confidence, 'last_error', an.last_error,
                    'graded_by', an.graded_by)) else '{}'::jsonb end
             order by ord)
        from unnest(_a.question_order) with ordinality as t(qid, ord)
        join exams.questions q on q.id = t.qid
        left join exams.answers an on an.attempt_id = _a.id and an.question_id = q.id), '[]'::jsonb));
  return _out;
end$$;

-- ---------------------------------------------------------------------------
-- Learner RPCs (authenticated)
-- ---------------------------------------------------------------------------

-- Exam card data for a course (published exams; drafts too for staff) with the caller's attempt summary.
create or replace function public.exam_list_for_course(_course_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'title', e.title, 'status', e.status, 'duration_minutes', e.duration_minutes, 'pass_pct', e.pass_pct,
           'max_attempts', e.max_attempts, 'opens_at', e.opens_at, 'closes_at', e.closes_at,
           'question_count', (select count(*) from exams.questions q where q.exam_id = e.id),
           'attempts_used', (select count(*) from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid() and not a.is_preview),
           'best_score', (select max(a.score) from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid() and a.status = 'graded'),
           'max_score', (select coalesce(sum(points), 0) from exams.questions q where q.exam_id = e.id),
           'passed', (select bool_or(a.passed) from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid()),
           'active_attempt_id', (select a.id from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid() and a.status = 'in_progress'))
         order by e.created_at), '[]'::jsonb)
    from exams.exams e
   where e.course_id = _course_id and auth.uid() is not null
     and (e.status = 'published' or public.can_edit_course(e.course_id, auth.uid()))
     and exists (select 1 from public.courses c where c.id = e.course_id and (c.status = 'published' or public.is_staff(auth.uid())));
$$;

-- Exams across the caller's enrolled courses (dashboard).
create or replace function public.my_exams()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by (x->>'active_attempt_id') is null, x->>'course_title', x->>'title'), '[]'::jsonb) from (
    select jsonb_build_object('id', e.id, 'title', e.title, 'course_title', c.title, 'course_slug', c.slug,
             'duration_minutes', e.duration_minutes, 'closes_at', e.closes_at,
             'attempts_used', (select count(*) from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid()),
             'max_attempts', e.max_attempts,
             'best_score', (select max(a.score) from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid() and a.status = 'graded'),
             'max_score', (select coalesce(sum(points), 0) from exams.questions q where q.exam_id = e.id),
             'passed', (select bool_or(a.passed) from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid()),
             'grading', (select bool_or(a.status in ('grading', 'needs_review')) from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid()),
             'active_attempt_id', (select a.id from exams.attempts a where a.exam_id = e.id and a.user_id = auth.uid() and a.status = 'in_progress')) x
      from exams.exams e
      join public.courses c on c.id = e.course_id and c.status = 'published'
      join public.enrollments en on en.course_id = e.course_id and en.user_id = auth.uid()
     where e.status = 'published') s;
$$;

-- Rules + the caller's attempts + whether they may start now (and why not).
create or replace function public.exam_overview(_exam_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid(); _e exams.exams; _staff boolean; _used int; _reason text; _course record;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _e from exams.exams where id = _exam_id;
  if _e.id is null then raise exception 'exam not found' using errcode = 'P0002'; end if;
  _staff := public.can_edit_course(_e.course_id, _uid);
  if _e.status <> 'published' and not _staff then raise exception 'exam not found' using errcode = 'P0002'; end if;
  select id, slug, title, status into _course from public.courses where id = _e.course_id;
  if _course.status <> 'published' and not public.is_staff(_uid) then raise exception 'exam not found' using errcode = 'P0002'; end if;

  -- Lazily close the caller's own overdue attempt so the page never shows a dead timer.
  perform exams.finalize_attempt(a.id, true) from exams.attempts a
   where a.exam_id = _exam_id and a.user_id = _uid and a.status = 'in_progress'
     and a.deadline_at is not null and a.deadline_at + exams.grace() < now();

  select count(*) into _used from exams.attempts where exam_id = _exam_id and user_id = _uid and not is_preview;
  _reason := case
    when exists (select 1 from exams.attempts where exam_id = _exam_id and user_id = _uid and status = 'in_progress') then null
    when _staff then null
    when not public.is_enrolled(_e.course_id, _uid) then 'not_enrolled'
    when _e.opens_at is not null and now() < _e.opens_at then 'not_open'
    when _e.closes_at is not null and now() >= _e.closes_at then 'closed'
    when _e.max_attempts is not null and _used >= _e.max_attempts then 'no_attempts_left'
    when not exists (select 1 from exams.questions where exam_id = _exam_id) then 'no_questions'
  end;
  return jsonb_build_object(
    'exam', jsonb_build_object('id', _e.id, 'title', _e.title, 'description_md', _e.description_md, 'status', _e.status,
      'duration_minutes', _e.duration_minutes, 'pass_pct', _e.pass_pct, 'max_attempts', _e.max_attempts, 'reveal', _e.reveal,
      'opens_at', _e.opens_at, 'closes_at', _e.closes_at,
      'question_count', (select count(*) from exams.questions where exam_id = _exam_id),
      'max_score', (select coalesce(sum(points), 0) from exams.questions where exam_id = _exam_id),
      'kinds', (select coalesce(jsonb_agg(distinct kind), '[]'::jsonb) from exams.questions where exam_id = _exam_id)),
    'course', jsonb_build_object('id', _course.id, 'slug', _course.slug, 'title', _course.title),
    'is_staff', _staff,
    'attempts_used', _used,
    'can_start', _reason is null,
    'blocked_reason', _reason,
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'attempt_no', a.attempt_no, 'status', a.status,
        'started_at', a.started_at, 'submitted_at', a.submitted_at, 'score', a.score, 'max_score', a.max_score, 'passed', a.passed,
        'auto_submitted', a.auto_submitted, 'is_preview', a.is_preview) order by a.attempt_no desc)
      from exams.attempts a where a.exam_id = _exam_id and a.user_id = _uid), '[]'::jsonb));
end$$;

-- Start (or resume) an attempt. Idempotent on (user, idempotency key).
create or replace function public.exam_start(_exam_id uuid, _idempotency_key uuid, _user_agent text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid(); _e exams.exams; _staff boolean; _id uuid; _used int; _no int;
  _order uuid[]; _opts jsonb; _max int; _deadline timestamptz;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if _idempotency_key is null then raise exception 'idempotency key required' using errcode = '22023'; end if;
  select id into _id from exams.attempts where user_id = _uid and idempotency_key = _idempotency_key;
  if _id is not null then return _id; end if;

  select * into _e from exams.exams where id = _exam_id;
  if _e.id is null then raise exception 'exam not found' using errcode = 'P0002'; end if;
  _staff := public.can_edit_course(_e.course_id, _uid);
  if _e.status <> 'published' and not _staff then raise exception 'exam not found' using errcode = 'P0002'; end if;
  if (select is_suspended from public.profiles where id = _uid) then raise exception 'forbidden' using errcode = '42501'; end if;

  -- Serialise starts per (exam, user): attempt numbering + the one-active rule without retry loops.
  perform pg_advisory_xact_lock(hashtextextended(_exam_id::text || _uid::text, 4));

  perform exams.finalize_attempt(a.id, true) from exams.attempts a
   where a.exam_id = _exam_id and a.user_id = _uid and a.status = 'in_progress'
     and a.deadline_at is not null and a.deadline_at + exams.grace() < now();
  select id into _id from exams.attempts where exam_id = _exam_id and user_id = _uid and status = 'in_progress';
  if _id is not null then return _id; end if;  -- resume

  if not _staff then
    if not public.is_enrolled(_e.course_id, _uid) then raise exception 'Enroll in the course to take this exam' using errcode = '42501'; end if;
    if _e.opens_at is not null and now() < _e.opens_at then raise exception 'This exam has not opened yet' using errcode = '42501'; end if;
    if _e.closes_at is not null and now() >= _e.closes_at then raise exception 'This exam is closed' using errcode = '42501'; end if;
    select count(*) into _used from exams.attempts where exam_id = _exam_id and user_id = _uid and not is_preview;
    if _e.max_attempts is not null and _used >= _e.max_attempts then
      raise exception 'No attempts left' using errcode = '42501';
    end if;
  end if;

  select array_agg(id order by case when _e.shuffle_questions then random() end, position), coalesce(sum(points), 0)
    into _order, _max from exams.questions where exam_id = _exam_id;
  if _order is null then raise exception 'This exam has no questions yet' using errcode = '42501'; end if;
  select coalesce(jsonb_object_agg(q.id, (select jsonb_agg(o->>'id' order by random()) from jsonb_array_elements(q.options) o)), '{}'::jsonb)
    into _opts from exams.questions q where q.exam_id = _exam_id and q.options is not null and _e.shuffle_options;

  _deadline := case
    when _e.duration_minutes is null then _e.closes_at
    when _e.closes_at is null then now() + make_interval(mins => _e.duration_minutes)
    else least(now() + make_interval(mins => _e.duration_minutes), _e.closes_at) end;
  select coalesce(max(attempt_no), 0) + 1 into _no from exams.attempts where exam_id = _exam_id and user_id = _uid;

  insert into exams.attempts (exam_id, user_id, attempt_no, idempotency_key, is_preview, deadline_at, question_order,
                              option_order, max_score, user_agent)
    values (_exam_id, _uid, _no, _idempotency_key, _staff, _deadline, _order, _opts, _max, left(_user_agent, 400))
    returning id into _id;
  return _id;
end$$;

-- Attempt for its owner (or course staff). Finalises it first if the time is up.
create or replace function public.exam_attempt(_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _a exams.attempts; _staff boolean;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _a from exams.attempts where id = _attempt_id;
  if _a.id is null then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  _staff := exams.can_edit_exam(_a.exam_id, _uid);
  if _a.user_id <> _uid and not _staff then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  if _a.status = 'in_progress' and _a.deadline_at is not null and _a.deadline_at + exams.grace() < now() then
    perform 1 from exams.attempts where id = _attempt_id and status = 'in_progress' for update;
    if found then perform exams.finalize_attempt(_attempt_id, true); end if;
  end if;
  return exams.attempt_view(_attempt_id, _staff and _a.user_id <> _uid);
end$$;

-- Validates a response against its question kind; raises on bad shape.
create or replace function exams.check_response(_q exams.questions, _r jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare _cap int := case _q.kind when 'short' then 500 when 'descriptive' then 20000 else 50000 end;
begin
  if _r is null or _r = 'null'::jsonb then return; end if;
  if _q.kind in ('single', 'multi') then
    if jsonb_typeof(_r) <> 'array' or jsonb_array_length(_r) > 8
       or (_q.kind = 'single' and jsonb_array_length(_r) > 1)
       or exists (select 1 from jsonb_array_elements(_r) v
                   where jsonb_typeof(v) <> 'string'
                      or not exists (select 1 from jsonb_array_elements(_q.options) o where o->>'id' = v #>> '{}')) then
      raise exception 'invalid answer' using errcode = '22023';
    end if;
  elsif jsonb_typeof(_r) <> 'string' or char_length(_r #>> '{}') > _cap then
    raise exception 'invalid answer' using errcode = '22023';
  end if;
end$$;

-- Autosave one answer while the clock runs.
create or replace function public.exam_save_answer(_attempt_id uuid, _question_id uuid, _response jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _a exams.attempts; _q exams.questions;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _a from exams.attempts where id = _attempt_id and user_id = _uid;
  if _a.id is null then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  if _a.status <> 'in_progress' then raise exception 'This attempt is already submitted' using errcode = '42501'; end if;
  if _a.deadline_at is not null and _a.deadline_at + exams.grace() < now() then
    raise exception 'Time is up' using errcode = '42501';
  end if;
  if not (_question_id = any (_a.question_order)) then raise exception 'question not in attempt' using errcode = 'P0002'; end if;
  select * into _q from exams.questions where id = _question_id;
  perform exams.check_response(_q, _response);
  insert into exams.answers (attempt_id, question_id, response, saved_at)
    values (_attempt_id, _question_id, _response, now())
  on conflict (attempt_id, question_id) do update set response = excluded.response, saved_at = now()
    where exams.answers.grade_status = 'saved';
  return now();
end$$;

-- Submit. Idempotent: replays (double click, retry, auto-submit racing a manual submit) return the stored result.
-- _responses (optional) is a final flush {question_id: response} applied only while the clock still allows saves.
create or replace function public.exam_submit(_attempt_id uuid, _responses jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _a exams.attempts; _k text; _v jsonb; _late boolean; _q exams.questions;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _a from exams.attempts where id = _attempt_id and user_id = _uid for update;
  if _a.id is null then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  if _a.status = 'in_progress' then
    _late := _a.deadline_at is not null and _a.deadline_at + exams.grace() < now();
    if _responses is not null and jsonb_typeof(_responses) = 'object' and not _late then
      for _k, _v in select key, value from jsonb_each(_responses) loop
        if _k !~ '^[0-9a-f-]{36}$' or not (_k::uuid = any (_a.question_order)) then continue; end if;
        select * into _q from exams.questions where id = _k::uuid;
        perform exams.check_response(_q, _v);
        insert into exams.answers (attempt_id, question_id, response) values (_attempt_id, _k::uuid, _v)
        on conflict (attempt_id, question_id) do update set response = excluded.response, saved_at = now();
      end loop;
    end if;
    perform exams.finalize_attempt(_attempt_id, _late);
  end if;
  return exams.attempt_view(_attempt_id, false) || jsonb_build_object('replayed', _a.status <> 'in_progress');
end$$;

-- Anti-cheat signals from the browser (tab switch, paste...). Counted, capped, flagged past the threshold.
create or replace function public.exam_log_event(_attempt_id uuid, _kind text, _detail jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _a exams.attempts; _t int;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _a from exams.attempts where id = _attempt_id and user_id = _uid for update;
  if _a.id is null or _a.status <> 'in_progress' or _a.event_count >= 500 then return; end if;
  if _kind not in ('blur', 'hidden', 'paste', 'copy', 'fullscreen_exit', 'context_menu') then
    raise exception 'invalid event' using errcode = '22023';
  end if;
  insert into exams.proctor_events (attempt_id, kind, detail) values (_attempt_id, _kind, _detail);
  select flag_threshold into _t from exams.exams where id = _a.exam_id;
  update exams.attempts
     set event_count = event_count + 1,
         focus_losses = focus_losses + (_kind in ('blur', 'hidden', 'fullscreen_exit'))::int,
         paste_events = paste_events + (_kind = 'paste')::int,
         flagged = flagged or (focus_losses + paste_events + (_kind in ('blur', 'hidden', 'fullscreen_exit', 'paste'))::int) >= _t
   where id = _attempt_id;
end$$;

-- ---------------------------------------------------------------------------
-- Staff RPCs (admin, or the course's instructor). All writes audited.
-- ---------------------------------------------------------------------------
create or replace function public.staff_exam_list()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'status', e.status, 'course_id', e.course_id, 'course_title', c.title,
      'duration_minutes', e.duration_minutes, 'updated_at', e.updated_at,
      'question_count', (select count(*) from exams.questions q where q.exam_id = e.id),
      'attempts', (select count(*) from exams.attempts a where a.exam_id = e.id and not a.is_preview),
      'needs_review', (select count(*) from exams.attempts a where a.exam_id = e.id and a.status = 'needs_review'),
      'grading', (select count(*) from exams.attempts a where a.exam_id = e.id and a.status = 'grading'),
      'flagged', (select count(*) from exams.attempts a where a.exam_id = e.id and a.flagged))
    order by e.updated_at desc), '[]'::jsonb)
  from exams.exams e join public.courses c on c.id = e.course_id
  where public.can_edit_course(e.course_id, auth.uid());
$$;

create or replace function public.staff_exam_get(_exam_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare _e exams.exams;
begin
  select * into _e from exams.exams where id = _exam_id;
  if _e.id is null or not public.can_edit_course(_e.course_id, auth.uid()) then raise exception 'exam not found' using errcode = 'P0002'; end if;
  return to_jsonb(_e) || jsonb_build_object(
    'locked', exists (select 1 from exams.attempts where exam_id = _exam_id and not is_preview),
    'questions', coalesce((select jsonb_agg(jsonb_strip_nulls(to_jsonb(q) - 'exam_id') order by q.position)
                             from exams.questions q where q.exam_id = _exam_id), '[]'::jsonb));
end$$;

-- Create (_exam_id null) or update exam settings.
create or replace function public.staff_exam_save(_exam_id uuid, _course_id uuid, _data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _old jsonb; _id uuid;
begin
  if _exam_id is null then
    if not public.can_edit_course(_course_id, _uid) then raise exception 'forbidden' using errcode = '42501'; end if;
    insert into exams.exams (course_id, title, description_md, duration_minutes, pass_pct, max_attempts, shuffle_questions,
                             shuffle_options, reveal, opens_at, closes_at, flag_threshold, created_by)
    values (_course_id, _data->>'title', nullif(_data->>'description_md', ''), (_data->>'duration_minutes')::int,
            coalesce((_data->>'pass_pct')::int, 60), (_data->>'max_attempts')::int,
            coalesce((_data->>'shuffle_questions')::boolean, true), coalesce((_data->>'shuffle_options')::boolean, true),
            coalesce(_data->>'reveal', 'after_submit'), (_data->>'opens_at')::timestamptz, (_data->>'closes_at')::timestamptz,
            coalesce((_data->>'flag_threshold')::int, 3), _uid)
    returning id into _id;
    perform public.write_audit('exam.created', 'exam', _id::text, null, _data);
    return _id;
  end if;
  select to_jsonb(e) into _old from exams.exams e where e.id = _exam_id for update;
  if _old is null or not public.can_edit_course((_old->>'course_id')::uuid, _uid) then raise exception 'exam not found' using errcode = 'P0002'; end if;
  update exams.exams set
    title = _data->>'title', description_md = nullif(_data->>'description_md', ''),
    duration_minutes = (_data->>'duration_minutes')::int, pass_pct = coalesce((_data->>'pass_pct')::int, 60),
    max_attempts = (_data->>'max_attempts')::int,
    shuffle_questions = coalesce((_data->>'shuffle_questions')::boolean, true),
    shuffle_options = coalesce((_data->>'shuffle_options')::boolean, true),
    reveal = coalesce(_data->>'reveal', 'after_submit'),
    opens_at = (_data->>'opens_at')::timestamptz, closes_at = (_data->>'closes_at')::timestamptz,
    flag_threshold = coalesce((_data->>'flag_threshold')::int, 3)
  where id = _exam_id;
  perform public.write_audit('exam.updated', 'exam', _exam_id::text,
    _old - 'updated_at' - 'created_at', (select to_jsonb(e) - 'updated_at' - 'created_at' from exams.exams e where e.id = _exam_id));
  return _exam_id;
end$$;

-- Replace the question set. Locked once a learner has attempted the exam; staff previews are discarded.
create or replace function public.staff_exam_set_questions(_exam_id uuid, _questions jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _course uuid; _n int;
begin
  select course_id into _course from exams.exams where id = _exam_id for update;
  if _course is null or not public.can_edit_course(_course, _uid) then raise exception 'exam not found' using errcode = 'P0002'; end if;
  if jsonb_typeof(_questions) <> 'array' or jsonb_array_length(_questions) > 200 then
    raise exception 'questions must be an array of at most 200' using errcode = '22023';
  end if;
  if exists (select 1 from exams.attempts where exam_id = _exam_id and not is_preview) then
    raise exception 'Questions are locked: learners have attempted this exam. Duplicate it to change questions.' using errcode = '42501';
  end if;
  delete from exams.attempts where exam_id = _exam_id and is_preview;
  delete from exams.questions where exam_id = _exam_id;
  insert into exams.questions (exam_id, position, kind, prompt, points, options, correct_option_ids, accepted_answers, rubric,
                               reference_answer, language, starter_code, explanation)
  select _exam_id, ord::int, q->>'kind', q->>'prompt', coalesce((q->>'points')::int, 1), q->'options',
         case when q ? 'correct_option_ids' then array(select jsonb_array_elements_text(q->'correct_option_ids')) end,
         case when q ? 'accepted_answers' then array(select jsonb_array_elements_text(q->'accepted_answers')) end,
         q->>'rubric', q->>'reference_answer', q->>'language', q->>'starter_code', q->>'explanation'
    from jsonb_array_elements(_questions) with ordinality as t(q, ord);
  get diagnostics _n = row_count;
  -- correct ids must exist among the options
  if exists (select 1 from exams.questions q, unnest(q.correct_option_ids) c
              where q.exam_id = _exam_id and not exists (select 1 from jsonb_array_elements(q.options) o where o->>'id' = c)) then
    raise exception 'a correct option id is not among the options' using errcode = '23514';
  end if;
  perform public.write_audit('exam.questions_set', 'exam', _exam_id::text, null, jsonb_build_object('count', _n));
  return _n;
end$$;

-- Copy an exam (settings + questions) as a new draft: how locked question sets get edited.
create or replace function public.staff_exam_duplicate(_exam_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare _e exams.exams; _id uuid;
begin
  select * into _e from exams.exams where id = _exam_id;
  if _e.id is null or not public.can_edit_course(_e.course_id, auth.uid()) then raise exception 'exam not found' using errcode = 'P0002'; end if;
  insert into exams.exams (course_id, title, description_md, duration_minutes, pass_pct, max_attempts, shuffle_questions,
                           shuffle_options, reveal, opens_at, closes_at, flag_threshold, created_by)
    values (_e.course_id, left(_e.title || ' (copy)', 160), _e.description_md, _e.duration_minutes, _e.pass_pct, _e.max_attempts,
            _e.shuffle_questions, _e.shuffle_options, case when _e.reveal = 'after_close' then 'after_submit' else _e.reveal end,
            null, null, _e.flag_threshold, auth.uid())
    returning id into _id;
  insert into exams.questions (exam_id, position, kind, prompt, points, options, correct_option_ids, accepted_answers, rubric,
                               reference_answer, language, starter_code, explanation)
    select _id, position, kind, prompt, points, options, correct_option_ids, accepted_answers, rubric, reference_answer,
           language, starter_code, explanation from exams.questions where exam_id = _exam_id;
  perform public.write_audit('exam.duplicated', 'exam', _id::text, jsonb_build_object('from', _exam_id), null);
  return _id;
end$$;

create or replace function public.staff_exam_set_status(_exam_id uuid, _status public.content_status)
returns void language plpgsql security definer set search_path = '' as $$
declare _e exams.exams;
begin
  select * into _e from exams.exams where id = _exam_id for update;
  if _e.id is null or not public.can_edit_course(_e.course_id, auth.uid()) then raise exception 'exam not found' using errcode = 'P0002'; end if;
  if _e.status = _status then return; end if;
  if _status = 'published' and not exists (select 1 from exams.questions where exam_id = _exam_id) then
    raise exception 'Add at least one question before publishing' using errcode = '23514';
  end if;
  update exams.exams set status = _status where id = _exam_id;
  perform public.write_audit('exam.status_changed', 'exam', _exam_id::text,
    jsonb_build_object('status', _e.status), jsonb_build_object('status', _status));
end$$;

create or replace function public.staff_exam_attempts(_exam_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exams.can_edit_exam(_exam_id, auth.uid()) then raise exception 'exam not found' using errcode = 'P0002'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'user_id', a.user_id, 'name', p.full_name, 'email', p.email, 'attempt_no', a.attempt_no, 'status', a.status,
      'started_at', a.started_at, 'submitted_at', a.submitted_at, 'auto_submitted', a.auto_submitted, 'score', a.score,
      'max_score', a.max_score, 'passed', a.passed, 'flagged', a.flagged, 'focus_losses', a.focus_losses,
      'paste_events', a.paste_events, 'is_preview', a.is_preview)
    order by (a.status = 'needs_review') desc, a.flagged desc, a.started_at desc)
    from exams.attempts a left join public.profiles p on p.id = a.user_id where a.exam_id = _exam_id), '[]'::jsonb);
end$$;

create or replace function public.staff_attempt_detail(_attempt_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare _a exams.attempts;
begin
  select * into _a from exams.attempts where id = _attempt_id;
  if _a.id is null or not exams.can_edit_exam(_a.exam_id, auth.uid()) then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  return exams.attempt_view(_attempt_id, true) || jsonb_build_object(
    'learner', (select jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email) from public.profiles p where p.id = _a.user_id),
    'events', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'at', at) order by at)
                          from exams.proctor_events where attempt_id = _attempt_id), '[]'::jsonb));
end$$;

-- Final say on one answer (overrides auto/AI scores). Audited; recomputes the attempt.
create or replace function public.staff_grade_answer(_attempt_id uuid, _question_id uuid, _points int, _feedback text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _a exams.attempts; _an exams.answers;
begin
  select * into _a from exams.attempts where id = _attempt_id for update;
  if _a.id is null or not exams.can_edit_exam(_a.exam_id, auth.uid()) then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  if _a.status = 'in_progress' then raise exception 'The attempt is still in progress' using errcode = '42501'; end if;
  select * into _an from exams.answers where attempt_id = _attempt_id and question_id = _question_id for update;
  if _an.id is null then raise exception 'answer not found' using errcode = 'P0002'; end if;
  if _points is null or _points < 0 or _points > _an.max_points then
    raise exception 'Points must be between 0 and %', _an.max_points using errcode = '22023';
  end if;
  update exams.answers set points = _points, feedback = nullif(left(_feedback, 5000), ''), grade_status = 'manual',
         graded_by = auth.uid(), graded_at = now(), lease_until = null
   where id = _an.id;
  perform public.write_audit('exam.answer_graded', 'exam_attempt', _attempt_id::text,
    jsonb_build_object('question_id', _question_id, 'points', _an.points, 'grade_status', _an.grade_status),
    jsonb_build_object('question_id', _question_id, 'points', _points, 'grade_status', 'manual'));
  perform exams.recompute_attempt(_attempt_id);
  return exams.attempt_view(_attempt_id, true);
end$$;

-- Send an attempt's descriptive/code answers back to the LLM grader (not staff-graded ones).
create or replace function public.staff_regrade_attempt(_attempt_id uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare _a exams.attempts; _n int;
begin
  select * into _a from exams.attempts where id = _attempt_id for update;
  if _a.id is null or not exams.can_edit_exam(_a.exam_id, auth.uid()) then raise exception 'attempt not found' using errcode = 'P0002'; end if;
  update exams.answers an set grade_status = 'queued', grade_tries = 0, next_try_at = now(), lease_until = null, last_error = null
    from exams.questions q
   where an.attempt_id = _attempt_id and q.id = an.question_id and q.kind in ('descriptive', 'code')
     and an.grade_status in ('ai', 'needs_review') and jsonb_typeof(an.response) = 'string';
  get diagnostics _n = row_count;
  if _n > 0 then
    perform public.write_audit('exam.regrade_requested', 'exam_attempt', _attempt_id::text, null, jsonb_build_object('answers', _n));
    perform exams.recompute_attempt(_attempt_id);
  end if;
  return _n;
end$$;

-- ---------------------------------------------------------------------------
-- Grader API (exams_service). Anonymous by design: no user ids, names or emails reach the LLM.
-- ---------------------------------------------------------------------------
create or replace function exams.claim_grading(_limit int default 5, _lease_seconds int default 180)
returns table (answer_id uuid, attempt_id uuid, kind text, prompt text, rubric text, reference_answer text,
               language text, max_points int, response text, tries int)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with picked as (
    select an.id from exams.answers an
     where an.grade_status = 'queued' and coalesce(an.next_try_at, '-infinity') <= now()
       and (an.lease_until is null or an.lease_until < now())
     order by an.next_try_at nulls first
     limit greatest(least(_limit, 50), 1)
     for update skip locked)
  update exams.answers an
     set lease_until = now() + make_interval(secs => greatest(least(_lease_seconds, 900), 30)), grade_tries = an.grade_tries + 1
    from picked, exams.questions q
   where an.id = picked.id and q.id = an.question_id
  returning an.id, an.attempt_id, q.kind, q.prompt, q.rubric, q.reference_answer, q.language, q.points, an.response #>> '{}', an.grade_tries;
end$$;

-- Record an LLM grade. Idempotent: only a still-queued answer is updated (a staff override always wins).
create or replace function exams.record_grade(_answer_id uuid, _points int, _feedback text, _model text,
                                              _confidence numeric, _needs_review boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare _an exams.answers;
begin
  -- Lock order everywhere: attempt, then answer (staff_grade_answer and finalize do the same).
  perform 1 from exams.attempts where id = (select attempt_id from exams.answers where id = _answer_id) for update;
  select * into _an from exams.answers where id = _answer_id for update;
  if _an.id is null or _an.grade_status <> 'queued' then return false; end if;
  update exams.answers set
    points = greatest(0, least(coalesce(_points, 0), max_points)),
    feedback = left(_feedback, 5000), ai_model = left(_model, 200),
    ai_confidence = greatest(0, least(coalesce(_confidence, 0), 1)),
    grade_status = case when _needs_review then 'needs_review' else 'ai' end,
    graded_at = now(), lease_until = null, last_error = null
   where id = _answer_id;
  perform exams.recompute_attempt(_an.attempt_id);
  return true;
end$$;

-- Transient failure: exponential backoff; after _max_tries the answer goes to staff review.
create or replace function exams.grading_failed(_answer_id uuid, _error text, _max_tries int default 5)
returns void language plpgsql security definer set search_path = '' as $$
declare _an exams.answers;
begin
  perform 1 from exams.attempts where id = (select attempt_id from exams.answers where id = _answer_id) for update;
  select * into _an from exams.answers where id = _answer_id for update;
  if _an.id is null or _an.grade_status <> 'queued' then return; end if;
  if _an.grade_tries >= _max_tries then
    update exams.answers set grade_status = 'needs_review', points = 0, lease_until = null, last_error = left(_error, 1000),
           feedback = 'Automatic grading was unavailable; an instructor will review this answer.'
     where id = _answer_id;
    perform exams.recompute_attempt(_an.attempt_id);
  else
    update exams.answers set lease_until = null, last_error = left(_error, 1000),
           next_try_at = now() + make_interval(secs => least(30 * power(2, _an.grade_tries)::int, 3600))
     where id = _answer_id;
  end if;
end$$;

create or replace function exams.queue_depth()
returns table (queued bigint, leased bigint, oldest timestamptz)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where lease_until is null or lease_until < now()),
         count(*) filter (where lease_until >= now()),
         min(next_try_at)
    from exams.answers where grade_status = 'queued';
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema exams from public, anon, authenticated;
grant execute on function exams.claim_grading(int, int), exams.record_grade(uuid, int, text, text, numeric, boolean),
  exams.grading_failed(uuid, text, int), exams.expire_overdue(int), exams.queue_depth()
  to exams_service;
-- touch_updated_at / norm / grace are called inside definer functions only.

revoke execute on function
  public.exam_list_for_course(uuid), public.my_exams(), public.exam_overview(uuid), public.exam_start(uuid, uuid, text),
  public.exam_attempt(uuid), public.exam_save_answer(uuid, uuid, jsonb), public.exam_submit(uuid, jsonb),
  public.exam_log_event(uuid, text, jsonb), public.staff_exam_list(), public.staff_exam_get(uuid),
  public.staff_exam_save(uuid, uuid, jsonb), public.staff_exam_set_questions(uuid, jsonb), public.staff_exam_duplicate(uuid),
  public.staff_exam_set_status(uuid, public.content_status), public.staff_exam_attempts(uuid), public.staff_attempt_detail(uuid),
  public.staff_grade_answer(uuid, uuid, int, text), public.staff_regrade_attempt(uuid)
  from public, anon;
grant execute on function
  public.exam_list_for_course(uuid), public.my_exams(), public.exam_overview(uuid), public.exam_start(uuid, uuid, text),
  public.exam_attempt(uuid), public.exam_save_answer(uuid, uuid, jsonb), public.exam_submit(uuid, jsonb),
  public.exam_log_event(uuid, text, jsonb), public.staff_exam_list(), public.staff_exam_get(uuid),
  public.staff_exam_save(uuid, uuid, jsonb), public.staff_exam_set_questions(uuid, jsonb), public.staff_exam_duplicate(uuid),
  public.staff_exam_set_status(uuid, public.content_status), public.staff_exam_attempts(uuid), public.staff_attempt_detail(uuid),
  public.staff_grade_answer(uuid, uuid, int, text), public.staff_regrade_attempt(uuid)
  to authenticated;
