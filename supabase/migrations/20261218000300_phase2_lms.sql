-- =============================================================================
-- Phase 2 (v1): LMS core. Learning paths, courses, modules, lessons, gated lesson
-- content, practice quizzes, enrollments, progress.
-- Idempotent: safe to re-run.
--
-- Access model
--   * Catalog metadata (paths/courses/modules/lessons) of PUBLISHED courses is public
--     (anon + authenticated) so the marketing site and SEO work without a session.
--   * Lesson content + quiz questions: enrolled, preview lesson, or staff
--     (admin/instructor). Enforced by RLS via can_access_lesson().
--   * Quiz answer keys (correct_option_ids, explanation) are never selectable by
--     clients (column grants); grading happens in submit_quiz() (SECURITY DEFINER).
--   * Enrollments / progress / attempts are written only through RPCs.
--     Paid enrollment arrives in Phase 3 via the Razorpay webhook (service role).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'content_status' and typnamespace = 'public'::regnamespace) then
    create type public.content_status as enum ('draft', 'published', 'archived');
  end if;
  if not exists (select 1 from pg_type where typname = 'course_level' and typnamespace = 'public'::regnamespace) then
    create type public.course_level as enum ('beginner', 'intermediate', 'advanced');
  end if;
  if not exists (select 1 from pg_type where typname = 'lesson_kind' and typnamespace = 'public'::regnamespace) then
    create type public.lesson_kind as enum ('video', 'article', 'quiz', 'lab');
  end if;
  if not exists (select 1 from pg_type where typname = 'enrollment_source' and typnamespace = 'public'::regnamespace) then
    create type public.enrollment_source as enum ('free', 'purchase', 'admin', 'path');
  end if;
end$$;

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table if not exists public.learning_paths (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title        text not null check (char_length(title) between 3 and 120),
  subtitle     text check (char_length(subtitle) <= 200),
  description  text check (char_length(description) <= 4000),
  level        public.course_level not null default 'beginner',
  accent       text not null default 'indigo' check (accent in ('indigo','violet','emerald','amber','rose','sky')),
  outcomes     text[] not null default '{}',
  status       public.content_status not null default 'draft',
  position     int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.courses (
  id               uuid primary key default gen_random_uuid(),
  slug             text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title            text not null check (char_length(title) between 3 and 120),
  subtitle         text check (char_length(subtitle) <= 200),
  description      text check (char_length(description) <= 8000),
  level            public.course_level not null default 'beginner',
  accent           text not null default 'indigo' check (accent in ('indigo','violet','emerald','amber','rose','sky')),
  tags             text[] not null default '{}',
  outcomes         text[] not null default '{}',
  instructor_name  text check (char_length(instructor_name) <= 120),
  instructor_id    uuid references public.profiles(id) on delete set null,
  price_paise      bigint not null default 0 check (price_paise >= 0),   -- GST-exclusive list price
  status           public.content_status not null default 'draft',
  published_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists courses_status_idx on public.courses (status);

create table if not exists public.learning_path_courses (
  path_id    uuid not null references public.learning_paths(id) on delete cascade,
  course_id  uuid not null references public.courses(id) on delete cascade,
  position   int not null,
  primary key (path_id, course_id),
  unique (path_id, position) deferrable initially deferred
);
create index if not exists learning_path_courses_course_idx on public.learning_path_courses (course_id);

create table if not exists public.course_modules (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references public.courses(id) on delete cascade,
  position   int not null,
  title      text not null check (char_length(title) between 1 and 160),
  summary    text check (char_length(summary) <= 1000),
  unique (course_id, position) deferrable initially deferred
);

create table if not exists public.lessons (
  id                uuid primary key default gen_random_uuid(),
  course_id         uuid not null references public.courses(id) on delete cascade,
  module_id         uuid not null references public.course_modules(id) on delete cascade,
  position          int not null,                       -- order within module
  slug              text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title             text not null check (char_length(title) between 1 and 160),
  kind              public.lesson_kind not null,
  duration_minutes  int not null default 5 check (duration_minutes between 1 and 600),
  is_preview        boolean not null default false,
  pass_pct          int not null default 70 check (pass_pct between 1 and 100),  -- quiz lessons
  created_at        timestamptz not null default now(),
  unique (course_id, slug),
  unique (module_id, position) deferrable initially deferred
);
create index if not exists lessons_course_idx on public.lessons (course_id);

-- Gated payload, split from lessons so metadata can be public and content can't.
create table if not exists public.lesson_content (
  lesson_id       uuid primary key references public.lessons(id) on delete cascade,
  video_provider  text check (video_provider in ('youtube', 'url', 'mux', 'bunny', 'cloudflare')),
  video_ref       text check (char_length(video_ref) <= 500),
  body_md         text check (char_length(body_md) <= 100000),
  resources       jsonb not null default '[]'::jsonb check (jsonb_typeof(resources) = 'array'),
  updated_at      timestamptz not null default now(),
  check ((video_provider is null) = (video_ref is null))
);

create table if not exists public.quiz_questions (
  id                  uuid primary key default gen_random_uuid(),
  lesson_id           uuid not null references public.lessons(id) on delete cascade,
  position            int not null,
  prompt              text not null check (char_length(prompt) between 1 and 2000),
  multi               boolean not null default false,
  options             jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 8),
  correct_option_ids  text[] not null check (cardinality(correct_option_ids) >= 1),
  explanation         text check (char_length(explanation) <= 2000),
  unique (lesson_id, position) deferrable initially deferred
);

-- ---------------------------------------------------------------------------
-- Learner state
-- ---------------------------------------------------------------------------
create table if not exists public.enrollments (
  user_id       uuid not null references public.profiles(id) on delete cascade,
  course_id     uuid not null references public.courses(id) on delete cascade,
  source        public.enrollment_source not null,
  enrolled_at   timestamptz not null default now(),
  completed_at  timestamptz,
  primary key (user_id, course_id)
);
create index if not exists enrollments_course_idx on public.enrollments (course_id);

create table if not exists public.lesson_progress (
  user_id                uuid not null references public.profiles(id) on delete cascade,
  lesson_id              uuid not null references public.lessons(id) on delete cascade,
  course_id              uuid not null references public.courses(id) on delete cascade,
  completed_at           timestamptz,
  last_position_seconds  int check (last_position_seconds >= 0),
  last_viewed_at         timestamptz not null default now(),
  primary key (user_id, lesson_id)
);
create index if not exists lesson_progress_user_course_idx on public.lesson_progress (user_id, course_id, last_viewed_at desc);

create table if not exists public.quiz_attempts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id) on delete cascade,
  lesson_id        uuid not null references public.lessons(id) on delete cascade,
  idempotency_key  uuid not null,
  answers          jsonb not null,
  score            int not null,
  max_score        int not null,
  passed           boolean not null,
  results          jsonb not null,
  created_at       timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index if not exists quiz_attempts_user_lesson_idx on public.quiz_attempts (user_id, lesson_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
drop trigger if exists learning_paths_touch on public.learning_paths;
create trigger learning_paths_touch before update on public.learning_paths
  for each row execute function public.touch_updated_at();
drop trigger if exists courses_touch on public.courses;
create trigger courses_touch before update on public.courses
  for each row execute function public.touch_updated_at();
drop trigger if exists lesson_content_touch on public.lesson_content;
create trigger lesson_content_touch before update on public.lesson_content
  for each row execute function public.touch_updated_at();

-- lessons.course_id must match its module's course (denormalised for RLS/indexing).
create or replace function public.lessons_check_course()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.course_modules m where m.id = new.module_id and m.course_id = new.course_id) then
    raise exception 'lesson.course_id does not match module' using errcode = '23514';
  end if;
  return new;
end$$;
drop trigger if exists lessons_check_course on public.lessons;
create trigger lessons_check_course before insert or update of module_id, course_id on public.lessons
  for each row execute function public.lessons_check_course();

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_staff(_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_role('admin', _uid) or public.has_role('instructor', _uid);
$$;

create or replace function public.is_enrolled(_course_id uuid, _uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.enrollments e join public.profiles p on p.id = e.user_id
    where e.user_id = _uid and e.course_id = _course_id and not p.is_suspended);
$$;

create or replace function public.can_access_lesson(_lesson_id uuid, _uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.lessons l join public.courses c on c.id = l.course_id
    where l.id = _lesson_id
      and (
        public.is_staff(_uid)
        or (c.status = 'published' and (l.is_preview or public.is_enrolled(c.id, _uid)))
      ));
$$;

-- ---------------------------------------------------------------------------
-- Course progress view (security_invoker => caller's RLS applies)
-- ---------------------------------------------------------------------------
create or replace view public.course_stats with (security_invoker = true) as
  select c.id as course_id,
         count(l.id)::int as lesson_count,
         coalesce(sum(l.duration_minutes), 0)::int as total_minutes,
         count(distinct l.module_id)::int as module_count
  from public.courses c
  left join public.lessons l on l.course_id = c.id
  group by c.id;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
create or replace function public.recompute_course_completion(_uid uuid, _course_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _total int; _done int; _was timestamptz;
begin
  select count(*) into _total from public.lessons where course_id = _course_id;
  select count(*) into _done from public.lesson_progress lp
    join public.lessons l on l.id = lp.lesson_id
   where lp.user_id = _uid and l.course_id = _course_id and lp.completed_at is not null;
  select completed_at into _was from public.enrollments where user_id = _uid and course_id = _course_id for update;
  if not found then return; end if;
  if _total > 0 and _done >= _total and _was is null then
    update public.enrollments set completed_at = now() where user_id = _uid and course_id = _course_id;
    insert into public.audit_log (actor_id, action, entity_type, entity_id)
      values (_uid, 'course.completed', 'course', _course_id::text);
  elsif _done < _total and _was is not null then
    update public.enrollments set completed_at = null where user_id = _uid and course_id = _course_id;
  end if;
end$$;

-- Free self-enrollment. Idempotent. Paid courses -> Phase 3 checkout.
create or replace function public.enroll_free(_course_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid();
begin
  if _uid is null or exists (select 1 from public.profiles where id = _uid and is_suspended) then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from public.courses where id = _course_id and status = 'published') then
    raise exception 'course not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.courses where id = _course_id and price_paise > 0) and not public.is_staff(_uid) then
    raise exception 'payment required' using errcode = '42501';
  end if;
  insert into public.enrollments (user_id, course_id, source)
    values (_uid, _course_id, case when public.is_staff(_uid) then 'admin' else 'free' end::public.enrollment_source)
    on conflict do nothing;
  if found then
    insert into public.audit_log (actor_id, action, entity_type, entity_id)
      values (_uid, 'course.enrolled', 'course', _course_id::text);
  end if;
  return true;
end$$;

-- Enroll in every free published course of a path. Returns number of new enrollments.
create or replace function public.enroll_path_free(_path_id uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid(); _n int := 0; _c record;
begin
  if _uid is null or exists (select 1 from public.profiles where id = _uid and is_suspended) then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from public.learning_paths where id = _path_id and status = 'published') then
    raise exception 'path not found' using errcode = 'P0002';
  end if;
  for _c in
    select c.id from public.learning_path_courses pc join public.courses c on c.id = pc.course_id
     where pc.path_id = _path_id and c.status = 'published' and c.price_paise = 0
  loop
    insert into public.enrollments (user_id, course_id, source) values (_uid, _c.id, 'path') on conflict do nothing;
    if found then
      _n := _n + 1;
      insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
        values (_uid, 'course.enrolled', 'course', _c.id::text, jsonb_build_object('path_id', _path_id));
    end if;
  end loop;
  return _n;
end$$;

-- Record a view / video position (resume point). No-op for staff without enrollment.
create or replace function public.record_lesson_view(_lesson_id uuid, _position_seconds int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid(); _course uuid;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select course_id into _course from public.lessons where id = _lesson_id;
  if _course is null or not public.can_access_lesson(_lesson_id, _uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not public.is_enrolled(_course, _uid) then return; end if;
  insert into public.lesson_progress (user_id, lesson_id, course_id, last_position_seconds, last_viewed_at)
    values (_uid, _lesson_id, _course, case when _position_seconds is not null then greatest(_position_seconds, 0) end, now())
  on conflict (user_id, lesson_id) do update
    set last_viewed_at = now(),
        last_position_seconds = coalesce(excluded.last_position_seconds, public.lesson_progress.last_position_seconds);
end$$;

-- Mark complete / incomplete. Quiz lessons complete only via a passing submit_quiz().
create or replace function public.set_lesson_complete(_lesson_id uuid, _completed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid(); _course uuid; _kind public.lesson_kind;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select course_id, kind into _course, _kind from public.lessons where id = _lesson_id;
  if _course is null or not public.is_enrolled(_course, _uid) then
    raise exception 'enroll to track progress' using errcode = '42501';
  end if;
  if _completed and _kind = 'quiz' then
    raise exception 'pass the quiz to complete it' using errcode = '42501';
  end if;
  insert into public.lesson_progress (user_id, lesson_id, course_id, completed_at)
    values (_uid, _lesson_id, _course, case when _completed then now() end)
  on conflict (user_id, lesson_id) do update
    set completed_at = case when _completed then coalesce(public.lesson_progress.completed_at, now()) end,
        last_viewed_at = now();
  perform public.recompute_course_completion(_uid, _course);
end$$;

-- Grade a practice quiz. Idempotent on (user, idempotency_key): replays return the stored result.
-- _answers: {"<question_id>": ["<option_id>", ...], ...}
create or replace function public.submit_quiz(_lesson_id uuid, _answers jsonb, _idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  if _out is null then  -- lost a race with a concurrent replay of the same key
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
end$$;

-- Staff: publish / unpublish / archive. Audited.
create or replace function public.staff_set_course_status(_course_id uuid, _status public.content_status)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _old public.content_status;
begin
  if not public.is_staff(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select status into _old from public.courses where id = _course_id for update;
  if _old is null then raise exception 'course not found' using errcode = 'P0002'; end if;
  if _old = _status then return; end if;
  update public.courses
     set status = _status,
         published_at = case when _status = 'published' then coalesce(published_at, now()) else published_at end
   where id = _course_id;
  perform public.write_audit('course.status_changed', 'course', _course_id::text,
                             jsonb_build_object('status', _old), jsonb_build_object('status', _status));
end$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on public.learning_paths, public.learning_path_courses, public.courses, public.course_modules,
              public.lessons, public.lesson_content, public.quiz_questions, public.enrollments,
              public.lesson_progress, public.quiz_attempts, public.course_stats
  from anon, authenticated;

grant select on public.learning_paths, public.learning_path_courses, public.courses, public.course_modules,
                public.lessons, public.course_stats
  to anon, authenticated;
grant select on public.lesson_content, public.enrollments, public.lesson_progress to authenticated;
-- Answer key + explanation are never client-readable.
grant select (id, lesson_id, position, prompt, multi, options) on public.quiz_questions to authenticated;
grant select (id, user_id, lesson_id, score, max_score, passed, results, created_at) on public.quiz_attempts to authenticated;

revoke execute on function
  public.is_staff(uuid), public.is_enrolled(uuid, uuid), public.can_access_lesson(uuid, uuid),
  public.recompute_course_completion(uuid, uuid), public.enroll_free(uuid), public.enroll_path_free(uuid),
  public.record_lesson_view(uuid, int), public.set_lesson_complete(uuid, boolean),
  public.submit_quiz(uuid, jsonb, uuid), public.staff_set_course_status(uuid, public.content_status),
  public.lessons_check_course()
  from public, anon;
grant execute on function
  public.is_staff(uuid), public.is_enrolled(uuid, uuid), public.can_access_lesson(uuid, uuid),
  public.enroll_free(uuid), public.enroll_path_free(uuid), public.record_lesson_view(uuid, int),
  public.set_lesson_complete(uuid, boolean), public.submit_quiz(uuid, jsonb, uuid),
  public.staff_set_course_status(uuid, public.content_status)
  to authenticated;
-- RLS policies on catalog tables call is_staff() for anon too (returns false).
grant execute on function public.is_staff(uuid) to anon;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.learning_paths        enable row level security;
alter table public.learning_path_courses enable row level security;
alter table public.courses               enable row level security;
alter table public.course_modules        enable row level security;
alter table public.lessons               enable row level security;
alter table public.lesson_content        enable row level security;
alter table public.quiz_questions        enable row level security;
alter table public.enrollments           enable row level security;
alter table public.lesson_progress       enable row level security;
alter table public.quiz_attempts         enable row level security;

drop policy if exists learning_paths_read on public.learning_paths;
create policy learning_paths_read on public.learning_paths for select to anon, authenticated
  using (status = 'published' or (select public.is_staff()));

drop policy if exists learning_path_courses_read on public.learning_path_courses;
create policy learning_path_courses_read on public.learning_path_courses for select to anon, authenticated
  using (exists (select 1 from public.learning_paths p where p.id = path_id));  -- inherits paths RLS

drop policy if exists courses_read on public.courses;
create policy courses_read on public.courses for select to anon, authenticated
  using (status = 'published' or (select public.is_staff()));

drop policy if exists course_modules_read on public.course_modules;
create policy course_modules_read on public.course_modules for select to anon, authenticated
  using (exists (select 1 from public.courses c where c.id = course_id));  -- inherits courses RLS

drop policy if exists lessons_read on public.lessons;
create policy lessons_read on public.lessons for select to anon, authenticated
  using (exists (select 1 from public.courses c where c.id = course_id));

drop policy if exists lesson_content_read on public.lesson_content;
create policy lesson_content_read on public.lesson_content for select to authenticated
  using (public.can_access_lesson(lesson_id));

drop policy if exists quiz_questions_read on public.quiz_questions;
create policy quiz_questions_read on public.quiz_questions for select to authenticated
  using (public.can_access_lesson(lesson_id));

drop policy if exists enrollments_read on public.enrollments;
create policy enrollments_read on public.enrollments for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));

drop policy if exists lesson_progress_read on public.lesson_progress;
create policy lesson_progress_read on public.lesson_progress for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists quiz_attempts_read on public.quiz_attempts;
create policy quiz_attempts_read on public.quiz_attempts for select to authenticated
  using (user_id = (select auth.uid()));

commit;
