-- =============================================================================
-- Phase 2: course builder, live sessions, assignments.
--
-- RECONSTRUCTED 2026-12-19 from the live ai-academy-test database (dcqwtkahhvyiguhbsack), where this
-- version was applied out of band (no file in any branch, no statements stored in schema_migrations).
-- Generated from the catalog: pg_get_functiondef / pg_get_constraintdef / pg_get_indexdef /
-- pg_get_triggerdef / pg_policies / relacl + attacl / proacl, for every object that differs from the
-- state after 20261218000300. Idempotent, so `supabase db push` and `pnpm test:db` can replay it.
-- The test project already records this version, so db push skips it there; it applies on prod/local.
-- =============================================================================

-- ---------------------------------------------------------------- tables
create table if not exists public.live_sessions (
  id uuid default gen_random_uuid() not null,
  course_id uuid not null,
  title text not null,
  description text,
  starts_at timestamp with time zone not null,
  duration_minutes integer default 60 not null,
  provider text default 'google_meet'::text not null,
  join_url text not null,
  recording_url text,
  status text default 'scheduled'::text not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint live_sessions_pkey PRIMARY KEY (id),
  constraint live_sessions_duration_minutes_check CHECK (((duration_minutes >= 5) AND (duration_minutes <= 600))),
  constraint live_sessions_join_url_check CHECK (((join_url ~ '^https://[^[:space:]]+$'::text) AND (char_length(join_url) <= 500))),
  constraint live_sessions_title_check CHECK (((char_length(title) >= 3) AND (char_length(title) <= 160))),
  constraint live_sessions_description_check CHECK ((char_length(description) <= 2000)),
  constraint live_sessions_recording_url_check CHECK (((recording_url ~ '^https://[^[:space:]]+$'::text) AND (char_length(recording_url) <= 500))),
  constraint live_sessions_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'cancelled'::text]))),
  constraint live_sessions_provider_check CHECK ((provider = ANY (ARRAY['google_meet'::text, 'zoom'::text, 'youtube_live'::text, 'jitsi'::text, 'other'::text]))),
  constraint live_sessions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL,
  constraint live_sessions_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE
);
alter table public.live_sessions enable row level security;

create table if not exists public.assignments (
  id uuid default gen_random_uuid() not null,
  course_id uuid not null,
  lesson_id uuid,
  title text not null,
  instructions_md text,
  due_at timestamp with time zone,
  max_points integer default 100 not null,
  submission_kind text default 'text_or_link'::text not null,
  status public.content_status default 'draft'::public.content_status not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint assignments_pkey PRIMARY KEY (id),
  constraint assignments_max_points_check CHECK (((max_points >= 1) AND (max_points <= 1000))),
  constraint assignments_title_check CHECK (((char_length(title) >= 3) AND (char_length(title) <= 160))),
  constraint assignments_instructions_md_check CHECK ((char_length(instructions_md) <= 20000)),
  constraint assignments_submission_kind_check CHECK ((submission_kind = ANY (ARRAY['text'::text, 'link'::text, 'text_or_link'::text]))),
  constraint assignments_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
  constraint assignments_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES public.lessons(id) ON DELETE SET NULL
);
alter table public.assignments enable row level security;

create table if not exists public.assignment_submissions (
  id uuid default gen_random_uuid() not null,
  assignment_id uuid not null,
  course_id uuid not null,
  user_id uuid not null,
  body_text text,
  link_url text,
  status text default 'submitted'::text not null,
  revision integer default 1 not null,
  is_late boolean default false not null,
  submitted_at timestamp with time zone default now() not null,
  points integer,
  feedback text,
  graded_by uuid,
  graded_at timestamp with time zone,
  constraint assignment_submissions_pkey PRIMARY KEY (id),
  constraint assignment_submissions_assignment_id_user_id_key UNIQUE (assignment_id, user_id),
  constraint assignment_submissions_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'graded'::text, 'returned'::text]))),
  constraint assignment_submissions_check CHECK (((body_text IS NOT NULL) OR (link_url IS NOT NULL))),
  constraint assignment_submissions_points_check CHECK ((points >= 0)),
  constraint assignment_submissions_feedback_check CHECK ((char_length(feedback) <= 5000)),
  constraint assignment_submissions_body_text_check CHECK ((char_length(body_text) <= 20000)),
  constraint assignment_submissions_link_url_check CHECK (((link_url ~ '^https://[^[:space:]]+$'::text) AND (char_length(link_url) <= 500))),
  constraint assignment_submissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE,
  constraint assignment_submissions_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
  constraint assignment_submissions_graded_by_fkey FOREIGN KEY (graded_by) REFERENCES public.profiles(id) ON DELETE SET NULL,
  constraint assignment_submissions_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.assignments(id) ON DELETE CASCADE
);
alter table public.assignment_submissions enable row level security;

-- ---------------------------------------------------------------- indexes (incl. FK indexes from the advisor)
CREATE INDEX IF NOT EXISTS assignment_submissions_course_idx ON public.assignment_submissions USING btree (course_id, status);
CREATE INDEX IF NOT EXISTS assignment_submissions_graded_by_idx ON public.assignment_submissions USING btree (graded_by);
CREATE INDEX IF NOT EXISTS assignment_submissions_user_idx ON public.assignment_submissions USING btree (user_id);
CREATE INDEX IF NOT EXISTS assignments_course_idx ON public.assignments USING btree (course_id);
CREATE INDEX IF NOT EXISTS assignments_lesson_idx ON public.assignments USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS courses_instructor_idx ON public.courses USING btree (instructor_id);
CREATE INDEX IF NOT EXISTS lesson_progress_course_idx ON public.lesson_progress USING btree (course_id);
CREATE INDEX IF NOT EXISTS lesson_progress_lesson_idx ON public.lesson_progress USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS lessons_module_idx ON public.lessons USING btree (module_id);
CREATE INDEX IF NOT EXISTS live_sessions_course_starts_idx ON public.live_sessions USING btree (course_id, starts_at);
CREATE INDEX IF NOT EXISTS live_sessions_created_by_idx ON public.live_sessions USING btree (created_by);
CREATE INDEX IF NOT EXISTS quiz_attempts_lesson_idx ON public.quiz_attempts USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS user_roles_granted_by_idx ON public.user_roles USING btree (granted_by);

-- ---------------------------------------------------------------- functions
CREATE OR REPLACE FUNCTION public.audit_profile_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _b jsonb := to_jsonb(old) - array['updated_at','is_suspended','suspended_at'];
  _a jsonb := to_jsonb(new) - array['updated_at','is_suspended','suspended_at'];
  _changed jsonb;
begin
  select jsonb_object_agg(k, _a->k) into _changed
  from jsonb_object_keys(_a) k where _a->k is distinct from _b->k;
  if _changed is not null then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, before, after)
    values (auth.uid(), 'profile.updated', 'profile', new.id::text,
            (select jsonb_object_agg(k, _b->k) from jsonb_object_keys(_changed) k), _changed);
  end if;
  return new;
end$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_role(_target uuid, _role public.app_role, _grant boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _actor uuid := auth.uid();
begin
  if not public.has_role('admin', _actor) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = _target) then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtext('public.user_roles'));

  if _grant then
    insert into public.user_roles (user_id, role, granted_by) values (_target, _role, _actor)
    on conflict do nothing;
    if found then
      perform public.write_audit('role.granted', 'user', _target::text, null, jsonb_build_object('role', _role));
    end if;
  else
    if _role = 'admin' and _target = _actor then
      raise exception 'cannot revoke your own admin role' using errcode = '42501';
    end if;
    if _role = 'admin' and not exists (
         select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
         where r.role = 'admin' and not p.is_suspended and r.user_id <> _target) then
      raise exception 'cannot remove the last admin' using errcode = '42501';
    end if;
    delete from public.user_roles where user_id = _target and role = _role;
    if found then
      perform public.write_audit('role.revoked', 'user', _target::text, jsonb_build_object('role', _role), null);
    end if;
  end if;
end$function$
;

CREATE OR REPLACE FUNCTION public.submit_quiz(_lesson_id uuid, _answers jsonb, _idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _uid uuid := auth.uid();
  _lesson record;
  _existing jsonb;
  _q record;
  _sel text[];
  _ok boolean;
  _score int := 0; _max int := 0;
  _results jsonb := '[]'::jsonb;
  _passed boolean;
  _out jsonb;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if _answers is null or jsonb_typeof(_answers) <> 'object' then
    raise exception 'answers must be an object' using errcode = '22023';
  end if;
  select l.id, l.course_id, l.kind, l.pass_pct into _lesson from public.lessons l where l.id = _lesson_id;
  if _lesson.id is null or _lesson.kind <> 'quiz' then raise exception 'quiz not found' using errcode = 'P0002'; end if;
  if not public.can_access_lesson(_lesson_id, _uid) then raise exception 'forbidden' using errcode = '42501'; end if;

  select jsonb_build_object('attempt_id', a.id, 'score', a.score, 'max_score', a.max_score, 'passed', a.passed,
                            'pass_pct', _lesson.pass_pct, 'results', a.results, 'replayed', true)
    into _existing
    from public.quiz_attempts a where a.user_id = _uid and a.idempotency_key = _idempotency_key;
  if _existing is not null then return _existing; end if;

  for _q in select id, correct_option_ids, explanation from public.quiz_questions where lesson_id = _lesson_id order by position loop
    _max := _max + 1;
    select coalesce(array_agg(distinct v order by v), '{}') into _sel
      from jsonb_array_elements_text(case when jsonb_typeof(_answers->(_q.id::text)) = 'array'
                                          then _answers->(_q.id::text) else '[]'::jsonb end) v;
    _ok := _sel = (select array_agg(distinct x order by x) from unnest(_q.correct_option_ids) x);
    if _ok then _score := _score + 1; end if;
    _results := _results || jsonb_build_object('question_id', _q.id, 'correct', _ok, 'selected', to_jsonb(_sel),
                                               'correct_option_ids', to_jsonb(_q.correct_option_ids), 'explanation', _q.explanation);
  end loop;
  if _max = 0 then raise exception 'quiz has no questions' using errcode = 'P0002'; end if;
  _passed := (_score * 100) >= (_lesson.pass_pct * _max);

  insert into public.quiz_attempts (user_id, lesson_id, idempotency_key, answers, score, max_score, passed, results)
    values (_uid, _lesson_id, _idempotency_key, _answers, _score, _max, _passed, _results)
  on conflict (user_id, idempotency_key) do nothing
  returning jsonb_build_object('attempt_id', id, 'score', score, 'max_score', max_score, 'passed', passed,
                               'pass_pct', _lesson.pass_pct, 'results', results, 'replayed', false) into _out;
  if _out is null then
    select jsonb_build_object('attempt_id', a.id, 'score', a.score, 'max_score', a.max_score, 'passed', a.passed,
                              'pass_pct', _lesson.pass_pct, 'results', a.results, 'replayed', true)
      into _out from public.quiz_attempts a where a.user_id = _uid and a.idempotency_key = _idempotency_key;
    return _out;
  end if;

  if _passed and public.is_enrolled(_lesson.course_id, _uid) then
    insert into public.lesson_progress (user_id, lesson_id, course_id, completed_at)
      values (_uid, _lesson_id, _lesson.course_id, now())
    on conflict (user_id, lesson_id) do update
      set completed_at = coalesce(public.lesson_progress.completed_at, now()), last_viewed_at = now();
    perform public.recompute_course_completion(_uid, _lesson.course_id);
  end if;
  return _out;
end$function$
;

CREATE OR REPLACE FUNCTION public.staff_set_course_status(_course_id uuid, _status public.content_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _old public.content_status;
begin
  if not public.can_edit_course(_course_id, auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select status into _old from public.courses where id = _course_id for update;
  if _old is null then raise exception 'course not found' using errcode = 'P0002'; end if;
  if _old = _status then return; end if;
  if _status = 'published' and not exists (select 1 from public.lessons where course_id = _course_id) then
    raise exception 'add at least one lesson before publishing' using errcode = '23514';
  end if;
  perform set_config('app.course_status_rpc', 'on', true);
  update public.courses
     set status = _status,
         published_at = case when _status = 'published' then coalesce(published_at, now()) else published_at end
   where id = _course_id;
  perform set_config('app.course_status_rpc', 'off', true);
  perform public.write_audit('course.status_changed', 'course', _course_id::text,
                             jsonb_build_object('status', _old), jsonb_build_object('status', _status));
end$function$
;

CREATE OR REPLACE FUNCTION public.can_edit_course(_course_id uuid, _uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.has_role('admin', _uid)
      or (public.has_role('instructor', _uid)
          and exists (select 1 from public.courses c where c.id = _course_id and c.instructor_id = _uid));
$function$
;

CREATE OR REPLACE FUNCTION public.can_restructure_course(_course_id uuid, _uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.can_edit_course(_course_id, _uid)
     and exists (select 1 from public.courses c where c.id = _course_id and c.status <> 'published');
$function$
;

CREATE OR REPLACE FUNCTION public.can_edit_lesson(_lesson_id uuid, _uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.lessons l where l.id = _lesson_id and public.can_edit_course(l.course_id, _uid));
$function$
;

CREATE OR REPLACE FUNCTION public.course_has_enrollments(_course_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.enrollments e where e.course_id = _course_id);
$function$
;

CREATE OR REPLACE FUNCTION public.courses_before_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _uid uuid := auth.uid();
begin
  if _uid is null then return new; end if;
  if tg_op = 'INSERT' then
    if not public.has_role('admin', _uid) then new.instructor_id := _uid; end if;
    new.status := 'draft';
    new.published_at := null;
  else
    if not public.has_role('admin', _uid) then new.instructor_id := old.instructor_id; end if;
    if (new.status is distinct from old.status or new.published_at is distinct from old.published_at)
       and coalesce(current_setting('app.course_status_rpc', true), '') <> 'on' then
      raise exception 'use staff_set_course_status to change status' using errcode = '42501';
    end if;
  end if;
  return new;
end$function$
;

CREATE OR REPLACE FUNCTION public.course_modules_default_position()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.position is null then
    select coalesce(max(position), 0) + 1 into new.position from public.course_modules where course_id = new.course_id;
  end if;
  return new;
end$function$
;

CREATE OR REPLACE FUNCTION public.lessons_default_position()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.position is null then
    select coalesce(max(position), 0) + 1 into new.position from public.lessons where module_id = new.module_id;
  end if;
  return new;
end$function$
;

CREATE OR REPLACE FUNCTION public.staff_reorder_modules(_course_id uuid, _module_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _n int;
begin
  if not public.can_edit_course(_course_id, auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select count(*) into _n from public.course_modules where course_id = _course_id;
  if _n <> coalesce(cardinality(_module_ids), 0)
     or _n <> (select count(distinct x) from unnest(_module_ids) x)
     or exists (select 1 from unnest(_module_ids) x
                where not exists (select 1 from public.course_modules m where m.id = x and m.course_id = _course_id)) then
    raise exception 'module list must contain every module of the course exactly once' using errcode = '22023';
  end if;
  set constraints all deferred;
  update public.course_modules m set position = o.ord
    from unnest(_module_ids) with ordinality o(id, ord) where m.id = o.id;
end$function$
;

CREATE OR REPLACE FUNCTION public.staff_reorder_lessons(_module_id uuid, _lesson_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _course uuid; _n int;
begin
  select course_id into _course from public.course_modules where id = _module_id;
  if _course is null or not public.can_edit_course(_course, auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select count(*) into _n from public.lessons where module_id = _module_id;
  if _n <> coalesce(cardinality(_lesson_ids), 0)
     or _n <> (select count(distinct x) from unnest(_lesson_ids) x)
     or exists (select 1 from unnest(_lesson_ids) x
                where not exists (select 1 from public.lessons l where l.id = x and l.module_id = _module_id)) then
    raise exception 'lesson list must contain every lesson of the module exactly once' using errcode = '22023';
  end if;
  set constraints all deferred;
  update public.lessons l set position = o.ord
    from unnest(_lesson_ids) with ordinality o(id, ord) where l.id = o.id;
end$function$
;

CREATE OR REPLACE FUNCTION public.staff_get_quiz(_lesson_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.can_edit_lesson(_lesson_id, auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'prompt', q.prompt, 'multi', q.multi, 'options', q.options,
                                        'correct_option_ids', to_jsonb(q.correct_option_ids), 'explanation', q.explanation)
                     order by q.position)
      from public.quiz_questions q where q.lesson_id = _lesson_id), '[]'::jsonb);
end$function$
;

CREATE OR REPLACE FUNCTION public.staff_save_quiz(_lesson_id uuid, _questions jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _q jsonb; _i int := 0; _opts jsonb; _ids text[]; _correct text[]; _multi boolean;
begin
  if not public.can_edit_lesson(_lesson_id, auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.lessons where id = _lesson_id and kind = 'quiz') then
    raise exception 'not a quiz lesson' using errcode = '22023';
  end if;
  if _questions is null or jsonb_typeof(_questions) <> 'array' or jsonb_array_length(_questions) > 50 then
    raise exception 'questions must be an array of at most 50' using errcode = '22023';
  end if;
  delete from public.quiz_questions where lesson_id = _lesson_id;
  for _q in select value from jsonb_array_elements(_questions) loop
    _i := _i + 1;
    _opts := _q->'options';
    if jsonb_typeof(_opts) <> 'array' or jsonb_array_length(_opts) not between 2 and 8 then
      raise exception 'question %: 2 to 8 options', _i using errcode = '22023';
    end if;
    select array_agg(o->>'id') into _ids from jsonb_array_elements(_opts) o;
    if exists (select 1 from jsonb_array_elements(_opts) o
               where coalesce(o->>'id', '') !~ '^[a-z0-9]{1,8}$' or char_length(coalesce(o->>'text', '')) not between 1 and 500)
       or cardinality(_ids) <> (select count(distinct x) from unnest(_ids) x) then
      raise exception 'question %: each option needs a unique short id and text', _i using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct x), '{}') into _correct
      from jsonb_array_elements_text(case when jsonb_typeof(_q->'correct_option_ids') = 'array' then _q->'correct_option_ids' else '[]' end) x;
    _multi := coalesce((_q->>'multi')::boolean, false);
    if cardinality(_correct) = 0 or not (_correct <@ _ids) or (not _multi and cardinality(_correct) <> 1) then
      raise exception 'question %: mark the correct option(s)', _i using errcode = '22023';
    end if;
    insert into public.quiz_questions (lesson_id, position, prompt, multi, options, correct_option_ids, explanation)
      values (_lesson_id, _i, _q->>'prompt', _multi,
              (select jsonb_agg(jsonb_build_object('id', o->>'id', 'text', o->>'text')) from jsonb_array_elements(_opts) o),
              _correct, nullif(_q->>'explanation', ''));
  end loop;
  perform public.write_audit('quiz.saved', 'lesson', _lesson_id::text, null, jsonb_build_object('questions', _i));
  return _i;
end$function$
;

CREATE OR REPLACE FUNCTION public.set_created_by()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is not null then new.created_by := auth.uid(); end if;
  return new;
end$function$
;

CREATE OR REPLACE FUNCTION public.live_session_links(_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _uid uuid := auth.uid(); _s public.live_sessions; _editor boolean; _open boolean;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _s from public.live_sessions where id = _session_id;
  if _s.id is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  _editor := public.can_edit_course(_s.course_id, _uid);
  if not _editor and not (public.is_enrolled(_s.course_id, _uid)
       and exists (select 1 from public.courses c where c.id = _s.course_id and c.status = 'published')) then
    raise exception 'enroll to join live sessions' using errcode = '42501';
  end if;
  _open := _s.status = 'scheduled'
       and now() between _s.starts_at - interval '15 minutes' and _s.starts_at + make_interval(mins => _s.duration_minutes);
  return jsonb_build_object(
    'join_url', case when _editor or _open then _s.join_url end,
    'join_opens_at', _s.starts_at - interval '15 minutes',
    'recording_url', _s.recording_url);
end$function$
;

CREATE OR REPLACE FUNCTION public.assignments_check_lesson()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.lesson_id is not null
     and not exists (select 1 from public.lessons l where l.id = new.lesson_id and l.course_id = new.course_id) then
    raise exception 'assignment lesson must belong to the same course' using errcode = '23514';
  end if;
  return new;
end$function$
;

CREATE OR REPLACE FUNCTION public.submit_assignment(_assignment_id uuid, _body_text text, _link_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _uid uuid := auth.uid(); _a public.assignments; _cur public.assignment_submissions; _late boolean; _out public.assignment_submissions;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _a from public.assignments where id = _assignment_id;
  if _a.id is null or _a.status <> 'published' then raise exception 'assignment not found' using errcode = 'P0002'; end if;
  if not public.is_enrolled(_a.course_id, _uid) then raise exception 'enroll to submit' using errcode = '42501'; end if;
  _body_text := nullif(btrim(_body_text), ''); _link_url := nullif(btrim(_link_url), '');
  if (_a.submission_kind = 'text' and _body_text is null)
     or (_a.submission_kind = 'link' and _link_url is null)
     or (_body_text is null and _link_url is null) then
    raise exception 'add your answer before submitting' using errcode = '22023';
  end if;
  _late := _a.due_at is not null and now() > _a.due_at;
  select * into _cur from public.assignment_submissions where assignment_id = _assignment_id and user_id = _uid for update;
  if _cur.id is null then
    insert into public.assignment_submissions (assignment_id, course_id, user_id, body_text, link_url, is_late)
      values (_assignment_id, _a.course_id, _uid, _body_text, _link_url, _late)
      on conflict (assignment_id, user_id) do nothing
      returning * into _out;
    if _out.id is null then raise exception 'submission changed, try again' using errcode = '40001'; end if;
  elsif _cur.status = 'graded' then
    raise exception 'already graded' using errcode = '42501';
  else
    update public.assignment_submissions
       set body_text = _body_text, link_url = _link_url, is_late = _late, submitted_at = now(),
           status = 'submitted', revision = revision + case when _cur.status = 'returned' then 1 else 0 end
     where id = _cur.id returning * into _out;
  end if;
  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
    values (_uid, 'assignment.submitted', 'assignment', _assignment_id::text, jsonb_build_object('revision', _out.revision, 'late', _late));
  return jsonb_build_object('submission_id', _out.id, 'status', _out.status, 'revision', _out.revision, 'is_late', _out.is_late);
end$function$
;

CREATE OR REPLACE FUNCTION public.grade_submission(_submission_id uuid, _points integer, _feedback text, _return_for_revision boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _uid uuid := auth.uid(); _s public.assignment_submissions; _max int;
begin
  select * into _s from public.assignment_submissions where id = _submission_id for update;
  if _s.id is null then raise exception 'submission not found' using errcode = 'P0002'; end if;
  if not public.can_edit_course(_s.course_id, _uid) then raise exception 'forbidden' using errcode = '42501'; end if;
  select max_points into _max from public.assignments where id = _s.assignment_id;
  if not _return_for_revision and (_points is null or _points < 0 or _points > _max) then
    raise exception 'points must be between 0 and %', _max using errcode = '22023';
  end if;
  update public.assignment_submissions
     set status = case when _return_for_revision then 'returned' else 'graded' end,
         points = case when _return_for_revision then null else _points end,
         feedback = nullif(btrim(_feedback), ''), graded_by = _uid, graded_at = now()
   where id = _submission_id;
  perform public.write_audit(case when _return_for_revision then 'assignment.returned' else 'assignment.graded' end,
                             'assignment_submission', _submission_id::text,
                             jsonb_build_object('status', _s.status, 'points', _s.points),
                             jsonb_build_object('points', _points));
end$function$
;

CREATE OR REPLACE FUNCTION public.staff_course_roster(_course_id uuid)
 RETURNS TABLE(user_id uuid, full_name text, email text, source public.enrollment_source, enrolled_at timestamp with time zone, completed_at timestamp with time zone, lessons_done integer, lessons_total integer, last_viewed_at timestamp with time zone, quizzes_passed integer, submissions_pending integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.can_edit_course(_course_id, auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select e.user_id, p.full_name, p.email::text, e.source, e.enrolled_at, e.completed_at,
           (select count(*)::int from public.lesson_progress lp where lp.user_id = e.user_id and lp.course_id = _course_id and lp.completed_at is not null),
           (select count(*)::int from public.lessons l where l.course_id = _course_id),
           (select max(lp.last_viewed_at) from public.lesson_progress lp where lp.user_id = e.user_id and lp.course_id = _course_id),
           (select count(distinct qa.lesson_id)::int from public.quiz_attempts qa join public.lessons l on l.id = qa.lesson_id
             where qa.user_id = e.user_id and l.course_id = _course_id and qa.passed),
           (select count(*)::int from public.assignment_submissions s where s.user_id = e.user_id and s.course_id = _course_id and s.status = 'submitted')
      from public.enrollments e join public.profiles p on p.id = e.user_id
     where e.course_id = _course_id
     order by e.enrolled_at desc;
end$function$
;

-- ---------------------------------------------------------------- triggers
drop trigger if exists assignments_check_lesson on public.assignments;
CREATE TRIGGER assignments_check_lesson BEFORE INSERT OR UPDATE OF lesson_id, course_id ON public.assignments FOR EACH ROW EXECUTE FUNCTION public.assignments_check_lesson();
drop trigger if exists assignments_touch on public.assignments;
CREATE TRIGGER assignments_touch BEFORE UPDATE ON public.assignments FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
drop trigger if exists course_modules_default_position on public.course_modules;
CREATE TRIGGER course_modules_default_position BEFORE INSERT ON public.course_modules FOR EACH ROW EXECUTE FUNCTION public.course_modules_default_position();
drop trigger if exists courses_before_write on public.courses;
CREATE TRIGGER courses_before_write BEFORE INSERT OR UPDATE ON public.courses FOR EACH ROW EXECUTE FUNCTION public.courses_before_write();
drop trigger if exists lessons_default_position on public.lessons;
CREATE TRIGGER lessons_default_position BEFORE INSERT ON public.lessons FOR EACH ROW EXECUTE FUNCTION public.lessons_default_position();
drop trigger if exists live_sessions_created_by on public.live_sessions;
CREATE TRIGGER live_sessions_created_by BEFORE INSERT ON public.live_sessions FOR EACH ROW EXECUTE FUNCTION public.set_created_by();
drop trigger if exists live_sessions_touch on public.live_sessions;
CREATE TRIGGER live_sessions_touch BEFORE UPDATE ON public.live_sessions FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------- RLS policies
drop policy if exists assignment_submissions_read on public.assignment_submissions;
create policy assignment_submissions_read on public.assignment_submissions as PERMISSIVE for SELECT to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) OR public.can_edit_course(course_id)));
drop policy if exists assignments_delete on public.assignments;
create policy assignments_delete on public.assignments as PERMISSIVE for DELETE to authenticated
  using ((public.can_edit_course(course_id) AND (NOT (EXISTS ( SELECT 1
   FROM public.assignment_submissions s
  WHERE (s.assignment_id = assignments.id))))));
drop policy if exists assignments_insert on public.assignments;
create policy assignments_insert on public.assignments as PERMISSIVE for INSERT to authenticated
  with check (public.can_edit_course(course_id));
drop policy if exists assignments_read on public.assignments;
create policy assignments_read on public.assignments as PERMISSIVE for SELECT to authenticated
  using ((public.can_edit_course(course_id) OR ((status = 'published'::public.content_status) AND public.is_enrolled(course_id) AND (EXISTS ( SELECT 1
   FROM public.courses c
  WHERE ((c.id = assignments.course_id) AND (c.status = 'published'::public.content_status)))))));
drop policy if exists assignments_update on public.assignments;
create policy assignments_update on public.assignments as PERMISSIVE for UPDATE to authenticated
  using (public.can_edit_course(course_id))
  with check (public.can_edit_course(course_id));
drop policy if exists course_modules_delete on public.course_modules;
create policy course_modules_delete on public.course_modules as PERMISSIVE for DELETE to authenticated
  using (public.can_restructure_course(course_id));
drop policy if exists course_modules_insert on public.course_modules;
create policy course_modules_insert on public.course_modules as PERMISSIVE for INSERT to authenticated
  with check (public.can_edit_course(course_id));
drop policy if exists course_modules_update on public.course_modules;
create policy course_modules_update on public.course_modules as PERMISSIVE for UPDATE to authenticated
  using (public.can_edit_course(course_id))
  with check (public.can_edit_course(course_id));
drop policy if exists courses_delete on public.courses;
create policy courses_delete on public.courses as PERMISSIVE for DELETE to authenticated
  using ((public.can_restructure_course(id) AND (NOT public.course_has_enrollments(id))));
drop policy if exists courses_insert on public.courses;
create policy courses_insert on public.courses as PERMISSIVE for INSERT to authenticated
  with check ((( SELECT public.has_role('admin'::public.app_role) AS has_role) OR (( SELECT public.has_role('instructor'::public.app_role) AS has_role) AND (instructor_id = ( SELECT auth.uid() AS uid)))));
drop policy if exists courses_update on public.courses;
create policy courses_update on public.courses as PERMISSIVE for UPDATE to authenticated
  using (public.can_edit_course(id))
  with check ((( SELECT public.has_role('admin'::public.app_role) AS has_role) OR (( SELECT public.has_role('instructor'::public.app_role) AS has_role) AND (instructor_id = ( SELECT auth.uid() AS uid)))));
drop policy if exists lesson_content_delete on public.lesson_content;
create policy lesson_content_delete on public.lesson_content as PERMISSIVE for DELETE to authenticated
  using (public.can_edit_lesson(lesson_id));
drop policy if exists lesson_content_update on public.lesson_content;
create policy lesson_content_update on public.lesson_content as PERMISSIVE for UPDATE to authenticated
  using (public.can_edit_lesson(lesson_id))
  with check (public.can_edit_lesson(lesson_id));
drop policy if exists lesson_content_write on public.lesson_content;
create policy lesson_content_write on public.lesson_content as PERMISSIVE for INSERT to authenticated
  with check (public.can_edit_lesson(lesson_id));
drop policy if exists lessons_delete on public.lessons;
create policy lessons_delete on public.lessons as PERMISSIVE for DELETE to authenticated
  using (public.can_restructure_course(course_id));
drop policy if exists lessons_insert on public.lessons;
create policy lessons_insert on public.lessons as PERMISSIVE for INSERT to authenticated
  with check (public.can_edit_course(course_id));
drop policy if exists lessons_update on public.lessons;
create policy lessons_update on public.lessons as PERMISSIVE for UPDATE to authenticated
  using (public.can_edit_course(course_id))
  with check (public.can_edit_course(course_id));
drop policy if exists live_sessions_delete on public.live_sessions;
create policy live_sessions_delete on public.live_sessions as PERMISSIVE for DELETE to authenticated
  using (public.can_edit_course(course_id));
drop policy if exists live_sessions_insert on public.live_sessions;
create policy live_sessions_insert on public.live_sessions as PERMISSIVE for INSERT to authenticated
  with check (public.can_edit_course(course_id));
drop policy if exists live_sessions_read on public.live_sessions;
create policy live_sessions_read on public.live_sessions as PERMISSIVE for SELECT to anon, authenticated
  using ((EXISTS ( SELECT 1
   FROM public.courses c
  WHERE (c.id = live_sessions.course_id))));
drop policy if exists live_sessions_update on public.live_sessions;
create policy live_sessions_update on public.live_sessions as PERMISSIVE for UPDATE to authenticated
  using (public.can_edit_course(course_id))
  with check (public.can_edit_course(course_id));

-- ---------------------------------------------------------------- table / column grants (join_url is never column-granted for SELECT)
revoke all on table public.assignment_submissions from anon, authenticated;
grant SELECT on table public.assignment_submissions to authenticated;
revoke all on table public.assignments from anon, authenticated;
grant DELETE, INSERT, SELECT, UPDATE on table public.assignments to authenticated;
revoke all on table public.course_modules from anon, authenticated;
grant DELETE, INSERT, SELECT, UPDATE on table public.course_modules to authenticated;
grant SELECT on table public.course_modules to anon;
revoke all on table public.courses from anon, authenticated;
grant DELETE, SELECT on table public.courses to authenticated;
grant SELECT on table public.courses to anon;
grant INSERT (id, slug, title, subtitle, description, level, accent, tags, outcomes, instructor_name, instructor_id, price_paise) on table public.courses to authenticated;
grant UPDATE (slug, title, subtitle, description, level, accent, tags, outcomes, instructor_name, instructor_id, price_paise) on table public.courses to authenticated;
revoke all on table public.lesson_content from anon, authenticated;
grant DELETE, INSERT, SELECT, UPDATE on table public.lesson_content to authenticated;
revoke all on table public.lessons from anon, authenticated;
grant DELETE, INSERT, SELECT, UPDATE on table public.lessons to authenticated;
grant SELECT on table public.lessons to anon;
revoke all on table public.live_sessions from anon, authenticated;
grant DELETE on table public.live_sessions to authenticated;
grant INSERT (id, course_id, title, description, starts_at, duration_minutes, provider, join_url, recording_url, status) on table public.live_sessions to authenticated;
grant SELECT (id, course_id, title, description, starts_at, duration_minutes, provider, status, created_by, created_at, updated_at) on table public.live_sessions to anon;
grant SELECT (id, course_id, title, description, starts_at, duration_minutes, provider, status, created_by, created_at, updated_at) on table public.live_sessions to authenticated;
grant UPDATE (title, description, starts_at, duration_minutes, provider, join_url, recording_url, status) on table public.live_sessions to authenticated;

-- ---------------------------------------------------------------- function EXECUTE grants (exactly as on test)
revoke execute on function public.has_role(_role public.app_role, _uid uuid) from public, anon, authenticated;
grant execute on function public.has_role(_role public.app_role, _uid uuid) to authenticated;
revoke execute on function public.current_user_roles() from public, anon, authenticated;
grant execute on function public.current_user_roles() to authenticated;
revoke execute on function public.write_audit(_action text, _entity_type text, _entity_id text, _before jsonb, _after jsonb, _metadata jsonb) from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
grant execute on function public.touch_updated_at() to public;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_email_change() from public, anon, authenticated;
revoke execute on function public.audit_profile_update() from public, anon, authenticated;
revoke execute on function public.audit_log_immutable() from public, anon, authenticated;
grant execute on function public.audit_log_immutable() to public;
revoke execute on function public.admin_set_role(_target uuid, _role public.app_role, _grant boolean) from public, anon, authenticated;
grant execute on function public.admin_set_role(_target uuid, _role public.app_role, _grant boolean) to authenticated;
revoke execute on function public.admin_set_suspended(_target uuid, _suspended boolean, _reason text) from public, anon, authenticated;
grant execute on function public.admin_set_suspended(_target uuid, _suspended boolean, _reason text) to authenticated;
revoke execute on function public.custom_access_token_hook(event jsonb) from public, anon, authenticated;
revoke execute on function public.enqueue_welcome_email() from public, anon, authenticated;
revoke execute on function public.lessons_check_course() from public, anon, authenticated;
revoke execute on function public.is_staff(_uid uuid) from public, anon, authenticated;
grant execute on function public.is_staff(_uid uuid) to anon, authenticated;
revoke execute on function public.is_enrolled(_course_id uuid, _uid uuid) from public, anon, authenticated;
grant execute on function public.is_enrolled(_course_id uuid, _uid uuid) to authenticated;
revoke execute on function public.can_access_lesson(_lesson_id uuid, _uid uuid) from public, anon, authenticated;
grant execute on function public.can_access_lesson(_lesson_id uuid, _uid uuid) to authenticated;
revoke execute on function public.recompute_course_completion(_uid uuid, _course_id uuid) from public, anon, authenticated;
grant execute on function public.recompute_course_completion(_uid uuid, _course_id uuid) to authenticated;
revoke execute on function public.enroll_free(_course_id uuid) from public, anon, authenticated;
grant execute on function public.enroll_free(_course_id uuid) to authenticated;
revoke execute on function public.enroll_path_free(_path_id uuid) from public, anon, authenticated;
grant execute on function public.enroll_path_free(_path_id uuid) to authenticated;
revoke execute on function public.record_lesson_view(_lesson_id uuid, _position_seconds integer) from public, anon, authenticated;
grant execute on function public.record_lesson_view(_lesson_id uuid, _position_seconds integer) to authenticated;
revoke execute on function public.set_lesson_complete(_lesson_id uuid, _completed boolean) from public, anon, authenticated;
grant execute on function public.set_lesson_complete(_lesson_id uuid, _completed boolean) to authenticated;
revoke execute on function public.submit_quiz(_lesson_id uuid, _answers jsonb, _idempotency_key uuid) from public, anon, authenticated;
grant execute on function public.submit_quiz(_lesson_id uuid, _answers jsonb, _idempotency_key uuid) to authenticated;
revoke execute on function public.staff_set_course_status(_course_id uuid, _status public.content_status) from public, anon, authenticated;
grant execute on function public.staff_set_course_status(_course_id uuid, _status public.content_status) to authenticated;
revoke execute on function public.can_edit_course(_course_id uuid, _uid uuid) from public, anon, authenticated;
grant execute on function public.can_edit_course(_course_id uuid, _uid uuid) to authenticated;
revoke execute on function public.can_restructure_course(_course_id uuid, _uid uuid) from public, anon, authenticated;
grant execute on function public.can_restructure_course(_course_id uuid, _uid uuid) to authenticated;
revoke execute on function public.can_edit_lesson(_lesson_id uuid, _uid uuid) from public, anon, authenticated;
grant execute on function public.can_edit_lesson(_lesson_id uuid, _uid uuid) to authenticated;
revoke execute on function public.course_has_enrollments(_course_id uuid) from public, anon, authenticated;
grant execute on function public.course_has_enrollments(_course_id uuid) to authenticated;
revoke execute on function public.courses_before_write() from public, anon, authenticated;
revoke execute on function public.course_modules_default_position() from public, anon, authenticated;
revoke execute on function public.lessons_default_position() from public, anon, authenticated;
revoke execute on function public.staff_reorder_modules(_course_id uuid, _module_ids uuid[]) from public, anon, authenticated;
grant execute on function public.staff_reorder_modules(_course_id uuid, _module_ids uuid[]) to authenticated;
revoke execute on function public.staff_reorder_lessons(_module_id uuid, _lesson_ids uuid[]) from public, anon, authenticated;
grant execute on function public.staff_reorder_lessons(_module_id uuid, _lesson_ids uuid[]) to authenticated;
revoke execute on function public.staff_get_quiz(_lesson_id uuid) from public, anon, authenticated;
grant execute on function public.staff_get_quiz(_lesson_id uuid) to authenticated;
revoke execute on function public.staff_save_quiz(_lesson_id uuid, _questions jsonb) from public, anon, authenticated;
grant execute on function public.staff_save_quiz(_lesson_id uuid, _questions jsonb) to authenticated;
revoke execute on function public.set_created_by() from public, anon, authenticated;
revoke execute on function public.live_session_links(_session_id uuid) from public, anon, authenticated;
grant execute on function public.live_session_links(_session_id uuid) to authenticated;
revoke execute on function public.assignments_check_lesson() from public, anon, authenticated;
revoke execute on function public.submit_assignment(_assignment_id uuid, _body_text text, _link_url text) from public, anon, authenticated;
grant execute on function public.submit_assignment(_assignment_id uuid, _body_text text, _link_url text) to authenticated;
revoke execute on function public.grade_submission(_submission_id uuid, _points integer, _feedback text, _return_for_revision boolean) from public, anon, authenticated;
grant execute on function public.grade_submission(_submission_id uuid, _points integer, _feedback text, _return_for_revision boolean) to authenticated;
revoke execute on function public.staff_course_roster(_course_id uuid) from public, anon, authenticated;
grant execute on function public.staff_course_roster(_course_id uuid) to authenticated;
