-- =============================================================================
-- Phase 5: scoring dashboard, leaderboards, verifiable certificates. Schema `achievements`.
--
-- Rules:
--   * XP is derived, never stored: lesson completed = 10, course completed = 100, exam passed = best % on that exam
--     (graded, non-preview attempts only). One function (achievements.xp_events) defines it for every board and
--     dashboard, so the rules can change without a backfill. Compute-on-read is fine at our size; swap for a
--     materialized view refreshed by a job if a board query passes ~50 ms (docs/services/certificates.md).
--   * Leaderboards: signed-in users only, staff and suspended users excluded, learners can opt out
--     (public.leaderboard_prefs). Names are shortened to "First L." to limit exposure.
--   * Certificates are claimed by the learner (not auto-issued) so they can fix the printed name first. Claim is
--     idempotent: it returns the learner's latest row for the course if any (valid or revoked, so a revoked
--     certificate is never self-re-issued); a concurrent second claim returns the first row (partial unique index on
--     valid rows). Rows are immutable snapshots; only revocation changes. Admins can reissue (e.g. corrected name):
--     the old row is revoked with a pointer, a new row gets a new code. Both audited.
--   * Eligibility: course published, enrollment completed (every lesson done), and every *published* exam of the
--     course passed with a graded, non-preview attempt.
--   * Public verification by code (anon RPC) returns only what is printed on the certificate plus the salted email
--     hash used by the Open Badges 3.0 credential. The database is the source of truth; signed credentials are a
--     portable copy rendered by services/certificates.
--   * user_id / course_id are identity / LMS ids: no cross-schema FKs (same seam rule as billing and exams).
-- Idempotent.
-- =============================================================================

create schema if not exists achievements;
revoke all on schema achievements from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists achievements.certificates (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique check (code ~ '^AIA-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$'),
  user_id         uuid not null,
  course_id       uuid not null,
  recipient_name  text not null check (char_length(recipient_name) between 1 and 120),
  course_title    text not null check (char_length(course_title) between 1 and 160),
  course_slug     text not null,
  course_level    text,
  completed_at    timestamptz not null,
  issued_at       timestamptz not null default now(),
  score_pct       int check (score_pct between 0 and 100),            -- mean best % over the course's exams; null = no exams
  exams_passed    int not null default 0 check (exams_passed >= 0),
  identity_salt   text not null check (identity_salt ~ '^[0-9a-f]{32}$'),
  identity_hash   text not null check (identity_hash ~ '^sha256\$[0-9a-f]{64}$'),
  revoked_at      timestamptz,
  revoked_reason  text check (char_length(revoked_reason) between 3 and 500),
  revoked_by      uuid,
  check ((revoked_at is null) = (revoked_reason is null))
);
-- One *valid* certificate per learner per course. Revoked rows stay (history); an admin reissue revokes + inserts.
create unique index if not exists certificates_active_uq on achievements.certificates (user_id, course_id) where revoked_at is null;
create index if not exists certificates_user_course_idx on achievements.certificates (user_id, course_id, issued_at desc);
create index if not exists certificates_course_idx on achievements.certificates (course_id, issued_at desc);
create index if not exists certificates_issued_idx on achievements.certificates (issued_at desc);

-- Learner preference; written only through public.set_leaderboard_visible.
create table if not exists public.leaderboard_prefs (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  visible     boolean not null default true,
  updated_at  timestamptz not null default now()
);

-- Indexes the XP queries lean on.
create index if not exists lesson_progress_completed_idx on public.lesson_progress (completed_at) where completed_at is not null;
create index if not exists enrollments_completed_idx on public.enrollments (completed_at) where completed_at is not null;
create index if not exists attempts_graded_idx on exams.attempts (exam_id, user_id) where status = 'graded' and not is_preview;

-- Certificates are snapshots: only the revocation columns may change.
create or replace function achievements.certificates_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'certificates cannot be deleted; revoke instead' using errcode = '42501'; end if;
  if (new.id, new.code, new.user_id, new.course_id, new.recipient_name, new.course_title, new.course_slug, new.course_level,
      new.completed_at, new.issued_at, new.score_pct, new.exams_passed, new.identity_salt, new.identity_hash)
     is distinct from
     (old.id, old.code, old.user_id, old.course_id, old.recipient_name, old.course_title, old.course_slug, old.course_level,
      old.completed_at, old.issued_at, old.score_pct, old.exams_passed, old.identity_salt, old.identity_hash) then
    raise exception 'certificates are immutable' using errcode = '42501';
  end if;
  return new;
end$$;
drop trigger if exists certificates_immutable on achievements.certificates;
create trigger certificates_immutable before update or delete on achievements.certificates
  for each row execute function achievements.certificates_immutable();

drop trigger if exists leaderboard_prefs_touch on public.leaderboard_prefs;
create trigger leaderboard_prefs_touch before update on public.leaderboard_prefs
  for each row execute function public.touch_updated_at();

-- Client access: none to achievements.*; own row (read-only) on leaderboard_prefs.
revoke all on achievements.certificates from public, anon, authenticated;
alter table achievements.certificates enable row level security;
revoke all on public.leaderboard_prefs from public, anon, authenticated;
grant select on public.leaderboard_prefs to authenticated;
alter table public.leaderboard_prefs enable row level security;
drop policy if exists leaderboard_prefs_select_self on public.leaderboard_prefs;
create policy leaderboard_prefs_select_self on public.leaderboard_prefs
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Internal helpers (definer; not executable by clients)
-- ---------------------------------------------------------------------------

-- 10 chars of Crockford base32 from the random bytes of a v4 UUID (skips the version/variant bytes): 50 bits.
create or replace function achievements.new_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  _b bytea := uuid_send(gen_random_uuid());
  _abc constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  _s text := '';
  _i int;
begin
  foreach _i in array array[0, 1, 2, 3, 4, 5, 9, 10, 11, 12] loop
    _s := _s || substr(_abc, (get_byte(_b, _i) % 32) + 1, 1);
  end loop;
  return 'AIA-' || substr(_s, 1, 5) || '-' || substr(_s, 6, 5);
end$$;

-- "Asha Rao Kumar" -> "Asha K."; no name -> "Learner 3F2A".
create or replace function achievements.display_name(_full_name text, _uid uuid)
returns text language sql immutable set search_path = '' as $$
  select case
    when nullif(btrim(_full_name), '') is null then 'Learner ' || upper(left(replace(_uid::text, '-', ''), 4))
    when array_length(regexp_split_to_array(btrim(_full_name), '\s+'), 1) = 1 then btrim(_full_name)
    else split_part(btrim(_full_name), ' ', 1) || ' ' ||
         upper(left((regexp_split_to_array(btrim(_full_name), '\s+'))[array_length(regexp_split_to_array(btrim(_full_name), '\s+'), 1)], 1)) || '.'
  end
$$;

-- The XP ledger, derived. Exam XP = best % per exam among passed graded attempts, dated by that attempt.
create or replace function achievements.xp_events(_since timestamptz, _course_id uuid)
returns table (user_id uuid, xp int, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select lp.user_id, 10, lp.completed_at
    from public.lesson_progress lp
   where lp.completed_at is not null and lp.completed_at >= _since and (_course_id is null or lp.course_id = _course_id)
  union all
  select e.user_id, 100, e.completed_at
    from public.enrollments e
   where e.completed_at is not null and e.completed_at >= _since and (_course_id is null or e.course_id = _course_id)
  union all
  select b.user_id, b.pct, b.graded_at from (
    select distinct on (a.user_id, a.exam_id)
           a.user_id, round(a.score * 100.0 / greatest(a.max_score, 1))::int as pct, a.graded_at
      from exams.attempts a join exams.exams x on x.id = a.exam_id
     where a.status = 'graded' and a.passed and not a.is_preview
       and (_course_id is null or x.course_id = _course_id)
     order by a.user_id, a.exam_id, a.score desc, a.graded_at
  ) b
   where b.graded_at >= _since
$$;

-- Users who can appear on a board: not suspended, not staff, not opted out.
create or replace function achievements.board_member(_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = _uid and not p.is_suspended)
     and not public.is_staff(_uid)
     and coalesce((select visible from public.leaderboard_prefs where user_id = _uid), true)
$$;

create or replace function achievements.eligibility(_uid uuid, _course_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with c as (select id, status from public.courses where id = _course_id),
  en as (select completed_at from public.enrollments where user_id = _uid and course_id = _course_id),
  lt as (
    select (select count(*) from public.lessons where course_id = _course_id)::int as total,
           (select count(*) from public.lesson_progress lp join public.lessons l on l.id = lp.lesson_id
             where lp.user_id = _uid and l.course_id = _course_id and lp.completed_at is not null)::int as done),
  ex as (
    select e.id, e.title, e.pass_pct,
           (select max(round(a.score * 100.0 / greatest(a.max_score, 1)))::int from exams.attempts a
             where a.exam_id = e.id and a.user_id = _uid and a.status = 'graded' and not a.is_preview) as best_pct,
           coalesce((select bool_or(a.passed) from exams.attempts a
             where a.exam_id = e.id and a.user_id = _uid and a.status = 'graded' and not a.is_preview), false) as passed
      from exams.exams e where e.course_id = _course_id and e.status = 'published')
  select jsonb_build_object(
    'course_published', coalesce((select status = 'published' from c), false),
    'enrolled', exists (select 1 from en),
    'completed_at', (select completed_at from en),
    'lessons_done', (select done from lt),
    'lessons_total', (select total from lt),
    'exams', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'pass_pct', pass_pct,
                                                           'best_pct', best_pct, 'passed', passed) order by title) from ex), '[]'::jsonb),
    'score_pct', (select round(avg(coalesce(best_pct, 0)))::int from ex),
    'exams_passed', (select count(*) from ex where passed)::int,
    'eligible', coalesce((select status = 'published' from c), false)
                and (select completed_at from en) is not null
                and not exists (select 1 from ex where not passed))
$$;

create or replace function achievements.public_view(_c achievements.certificates)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', _c.id, 'code', _c.code, 'recipient_name', _c.recipient_name, 'course_title', _c.course_title,
    'course_slug', _c.course_slug, 'course_level', _c.course_level, 'completed_at', _c.completed_at,
    'issued_at', _c.issued_at, 'score_pct', _c.score_pct, 'exams_passed', _c.exams_passed,
    'identity_salt', _c.identity_salt, 'identity_hash', _c.identity_hash,
    'revoked', _c.revoked_at is not null, 'revoked_at', _c.revoked_at)
$$;

-- ---------------------------------------------------------------------------
-- Learner RPCs
-- ---------------------------------------------------------------------------

-- Idempotent claim. Errors (P0001): not_eligible, name_required.
create or replace function public.certificate_claim(_course_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid();
  _p record; _course record; _el jsonb; _salt text; _row achievements.certificates; _tries int := 0;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select id, email, full_name, is_suspended into _p from public.profiles where id = _uid;
  if _p.id is null or _p.is_suspended then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into _row from achievements.certificates where user_id = _uid and course_id = _course_id
   order by revoked_at is null desc, issued_at desc limit 1;
  if found then return achievements.public_view(_row) || jsonb_build_object('created', false); end if;

  _el := achievements.eligibility(_uid, _course_id);
  if not (_el->>'eligible')::boolean then raise exception 'not_eligible' using errcode = 'P0001'; end if;
  if nullif(btrim(_p.full_name), '') is null then raise exception 'name_required' using errcode = 'P0001'; end if;

  select title, slug, level into _course from public.courses where id = _course_id;
  _salt := encode(uuid_send(gen_random_uuid()), 'hex');
  loop
    begin
      insert into achievements.certificates (code, user_id, course_id, recipient_name, course_title, course_slug, course_level,
                                             completed_at, score_pct, exams_passed, identity_salt, identity_hash)
      values (achievements.new_code(), _uid, _course_id, btrim(_p.full_name), _course.title, _course.slug, _course.level::text,
              (_el->>'completed_at')::timestamptz, (_el->>'score_pct')::int, (_el->>'exams_passed')::int, _salt,
              'sha256$' || encode(sha256(convert_to(lower(_p.email::text) || _salt, 'UTF8')), 'hex'))
      on conflict (user_id, course_id) where revoked_at is null do nothing
      returning * into _row;
      exit;
    exception when unique_violation then          -- code collision (2^-50 per pair); retry with a new code
      _tries := _tries + 1;
      if _tries >= 5 then raise; end if;
    end;
  end loop;

  if _row.id is null then                         -- lost the race to a concurrent claim: return the winner
    select * into _row from achievements.certificates where user_id = _uid and course_id = _course_id and revoked_at is null;
    return achievements.public_view(_row) || jsonb_build_object('created', false);
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, after)
    values (_uid, 'certificate.issued', 'certificate', _row.id::text,
            jsonb_build_object('code', _row.code, 'course_id', _course_id, 'score_pct', _row.score_pct));
  perform notify.enqueue('certificate-issued:' || _row.id::text, 'achievements.certificate_issued.v1', 'email', _p.email::text,
    'certificate_issued', jsonb_build_object('fullName', _row.recipient_name, 'courseTitle', _row.course_title, 'code', _row.code));
  return achievements.public_view(_row) || jsonb_build_object('created', true);
end$$;

-- Public verification (anon). Unknown code -> null.
create or replace function public.certificate_verify(_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select achievements.public_view(c) from achievements.certificates c where c.code = upper(btrim(_code))
$$;

create or replace function public.set_leaderboard_visible(_visible boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  insert into public.leaderboard_prefs (user_id, visible) values (auth.uid(), coalesce(_visible, true))
  on conflict (user_id) do update set visible = excluded.visible;
end$$;

-- Ranked board for a period ('week' | 'month' | 'all'), optionally one course. Also returns the caller's own
-- standing: rank = 1 + number of board members strictly ahead (computed even if the caller opted out).
create or replace function public.leaderboard(_period text default 'all', _course_id uuid default null, _limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid();
  _since timestamptz;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if _period is null or _period not in ('week', 'month', 'all') then raise exception 'invalid period' using errcode = '22023'; end if;
  if _course_id is not null and not exists (select 1 from public.courses where id = _course_id and status = 'published') then
    raise exception 'course not found' using errcode = 'P0002';
  end if;
  _since := case _period when 'week' then now() - interval '7 days' when 'month' then now() - interval '30 days' else '-infinity'::timestamptz end;
  _limit := least(greatest(coalesce(_limit, 50), 1), 100);

  return (
    with t as (
      select user_id, sum(xp)::int as xp, max(at) as last_at
        from achievements.xp_events(_since, _course_id) group by user_id),
    m as (
      select t.*, achievements.board_member(t.user_id) as member from t where t.xp > 0),
    board as (
      select m.user_id, m.xp, m.last_at, rank() over (order by m.xp desc) as rnk
        from m where m.member
       order by m.xp desc, m.last_at
       limit _limit),
    me as (select coalesce((select xp from t where user_id = _uid), 0) as xp)
    select jsonb_build_object(
      'period', _period, 'course_id', _course_id,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object('rank', b.rnk, 'name', achievements.display_name(p.full_name, b.user_id),
                                            'xp', b.xp, 'is_me', b.user_id = _uid) order by b.rnk, b.last_at)
          from board b join public.profiles p on p.id = b.user_id), '[]'::jsonb),
      'me', jsonb_build_object(
        'xp', me.xp,
        'rank', case when me.xp > 0 then 1 + (select count(*) from m where m.member and m.xp > me.xp and m.user_id <> _uid) end,
        'visible', achievements.board_member(_uid),
        'staff', public.is_staff(_uid)))
      from me);
end$$;

-- Everything the learner's scoring dashboard needs in one round trip.
create or replace function public.my_progress()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid();
  _today date := (now() at time zone 'Asia/Kolkata')::date;
  _days date[]; _streak int := 0; _d date;
  _xp_all int; _xp_week int; _xp_month int;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;

  select coalesce(sum(xp), 0)::int,
         coalesce(sum(xp) filter (where at >= now() - interval '7 days'), 0)::int,
         coalesce(sum(xp) filter (where at >= now() - interval '30 days'), 0)::int
    into _xp_all, _xp_week, _xp_month
    from achievements.xp_events('-infinity', null) where user_id = _uid;

  -- Streak: consecutive IST days with XP, ending today (or yesterday, so it doesn't reset at midnight).
  select array_agg(distinct (at at time zone 'Asia/Kolkata')::date) into _days
    from achievements.xp_events(now() - interval '400 days', null) where user_id = _uid;
  _d := case when _today = any (coalesce(_days, '{}')) then _today else _today - 1 end;
  while _d = any (coalesce(_days, '{}')) loop
    _streak := _streak + 1; _d := _d - 1;
  end loop;

  return jsonb_build_object(
    'xp', jsonb_build_object('all', _xp_all, 'week', _xp_week, 'month', _xp_month),
    'rank', case when _xp_all > 0 and achievements.board_member(_uid) then 1 + (
        select count(*) from (select user_id, sum(xp) as xp from achievements.xp_events('-infinity', null) group by user_id) t
         where t.xp > _xp_all and t.user_id <> _uid and achievements.board_member(t.user_id)) end,
    'leaderboard_visible', coalesce((select visible from public.leaderboard_prefs where user_id = _uid), true),
    'streak_days', _streak,
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object('day', d::date, 'xp', coalesce(x.xp, 0)) order by d)
        from generate_series((_today - 83)::timestamp, _today::timestamp, interval '1 day') d
        left join (select (at at time zone 'Asia/Kolkata')::date as day, sum(xp)::int as xp
                     from achievements.xp_events(now() - interval '90 days', null) where user_id = _uid group by 1) x
          on x.day = d::date), '[]'::jsonb),
    'exams', (
      select jsonb_build_object(
               'attempts', count(*) filter (where a.status <> 'in_progress'),
               'graded', count(*) filter (where a.status = 'graded'),
               'passed', count(distinct a.exam_id) filter (where a.passed),
               'pending', count(*) filter (where a.status in ('grading', 'needs_review')),
               'avg_pct', round(avg(a.score * 100.0 / greatest(a.max_score, 1)) filter (where a.status = 'graded')))
        from exams.attempts a where a.user_id = _uid and not a.is_preview),
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object(
               'course_id', c.id, 'slug', c.slug, 'title', c.title, 'accent', c.accent,
               'enrolled_at', en.enrolled_at, 'completed_at', en.completed_at,
               'last_activity_at', (select max(lp.last_viewed_at) from public.lesson_progress lp where lp.user_id = _uid and lp.course_id = c.id),
               'lessons_done', (el->>'lessons_done')::int, 'lessons_total', (el->>'lessons_total')::int,
               'exams', el->'exams', 'eligible', (el->>'eligible')::boolean,
               'certificate', (select jsonb_build_object('code', ce.code, 'issued_at', ce.issued_at, 'revoked', ce.revoked_at is not null)
                                 from achievements.certificates ce where ce.user_id = _uid and ce.course_id = c.id
                                order by ce.revoked_at is null desc, ce.issued_at desc limit 1))
             order by en.completed_at is null, coalesce(en.completed_at, en.enrolled_at) desc)
        from public.enrollments en
        join public.courses c on c.id = en.course_id
        cross join lateral achievements.eligibility(_uid, c.id) el
       where en.user_id = _uid), '[]'::jsonb));
end$$;

-- ---------------------------------------------------------------------------
-- Staff RPCs
-- ---------------------------------------------------------------------------

-- Per-course funnel for courses the caller can edit (admins: all).
create or replace function public.staff_course_analytics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(s)::jsonb order by s.enrolled desc, s.title)
      from (
        select c.id as course_id, c.slug, c.title, c.status,
               (select count(*) from public.enrollments e where e.course_id = c.id)::int as enrolled,
               (select count(distinct lp.user_id) from public.lesson_progress lp
                 where lp.course_id = c.id and lp.last_viewed_at >= now() - interval '7 days')::int as active_7d,
               (select count(*) from public.enrollments e where e.course_id = c.id and e.completed_at is not null)::int as completed,
               (select round(avg(least(100, coalesce(d.done, 0) * 100.0 / nullif(t.total, 0))))::int
                  from public.enrollments e
                  cross join (select count(*) as total from public.lessons l where l.course_id = c.id) t
                  left join (select lp.user_id, count(*) as done from public.lesson_progress lp
                              where lp.course_id = c.id and lp.completed_at is not null group by lp.user_id) d on d.user_id = e.user_id
                 where e.course_id = c.id) as avg_progress_pct,
               (select count(*) from exams.attempts a join exams.exams x on x.id = a.exam_id
                 where x.course_id = c.id and a.status = 'graded' and not a.is_preview)::int as exam_attempts,
               (select round(100.0 * count(*) filter (where a.passed) / nullif(count(*), 0))::int
                  from exams.attempts a join exams.exams x on x.id = a.exam_id
                 where x.course_id = c.id and a.status = 'graded' and not a.is_preview) as pass_rate_pct,
               (select round(avg(a.score * 100.0 / greatest(a.max_score, 1)))::int
                  from exams.attempts a join exams.exams x on x.id = a.exam_id
                 where x.course_id = c.id and a.status = 'graded' and not a.is_preview) as avg_score_pct,
               (select count(*) from achievements.certificates ce where ce.course_id = c.id and ce.revoked_at is null)::int as certificates
          from public.courses c
         where public.can_edit_course(c.id, auth.uid())) s), '[]'::jsonb);
end$$;

create or replace function public.staff_certificates(_query text default null, _limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare _q text := nullif(btrim(_query), '');
begin
  if not public.is_staff(auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(x order by (x->>'issued_at') desc) from (
      select achievements.public_view(ce) - 'identity_salt' - 'identity_hash'
             || jsonb_build_object('email', p.email, 'revoked_reason', ce.revoked_reason) as x
        from achievements.certificates ce
        left join public.profiles p on p.id = ce.user_id
       where public.can_edit_course(ce.course_id, auth.uid())
         and (_q is null or ce.code = upper(_q) or ce.recipient_name ilike '%' || _q || '%'
              or p.email::text ilike '%' || _q || '%' or ce.course_title ilike '%' || _q || '%')
       order by ce.issued_at desc
       limit least(greatest(coalesce(_limit, 100), 1), 500)) s), '[]'::jsonb);
end$$;

-- Admin only. Revoke needs a reason; reinstate clears it. Both audited.
create or replace function public.staff_certificate_set_revoked(_id uuid, _revoked boolean, _reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare _old achievements.certificates;
begin
  if not public.has_role('admin', auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into _old from achievements.certificates where id = _id for update;
  if _old.id is null then raise exception 'certificate not found' using errcode = 'P0002'; end if;
  if _revoked and char_length(btrim(coalesce(_reason, ''))) < 3 then
    raise exception 'a reason is required' using errcode = '23514';
  end if;
  if _revoked = (_old.revoked_at is not null) then return; end if;
  if not _revoked and exists (select 1 from achievements.certificates
                               where user_id = _old.user_id and course_id = _old.course_id and revoked_at is null) then
    raise exception 'the learner already has a valid certificate for this course' using errcode = '23514';
  end if;
  update achievements.certificates
     set revoked_at = case when _revoked then now() end,
         revoked_reason = case when _revoked then btrim(_reason) end,
         revoked_by = case when _revoked then auth.uid() end
   where id = _id;
  perform public.write_audit(case when _revoked then 'certificate.revoked' else 'certificate.reinstated' end,
    'certificate', _id::text, jsonb_build_object('revoked_reason', _old.revoked_reason),
    jsonb_build_object('code', _old.code, 'revoked_reason', case when _revoked then btrim(_reason) end));
end$$;

-- Admin only. Revokes the given certificate (if still valid) and issues a fresh snapshot with the learner's *current*
-- profile name and email (same completion date, score and course). Returns the new code. For name corrections.
create or replace function public.staff_certificate_reissue(_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _old achievements.certificates; _new achievements.certificates; _p record; _salt text; _code text;
begin
  if not public.has_role('admin', auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into _old from achievements.certificates where id = _id for update;
  if _old.id is null then raise exception 'certificate not found' using errcode = 'P0002'; end if;
  select email, full_name into _p from public.profiles where id = _old.user_id;
  if _p.email is null or nullif(btrim(_p.full_name), '') is null then
    raise exception 'the learner needs a name on their profile' using errcode = '23514';
  end if;
  if exists (select 1 from achievements.certificates where user_id = _old.user_id and course_id = _old.course_id
              and revoked_at is null and id <> _old.id) then
    raise exception 'reissue the valid certificate instead' using errcode = '23514';
  end if;
  _code := achievements.new_code();
  if _old.revoked_at is null then
    update achievements.certificates set revoked_at = now(), revoked_reason = 'Reissued as ' || _code, revoked_by = auth.uid()
     where id = _old.id;
  end if;
  _salt := encode(uuid_send(gen_random_uuid()), 'hex');
  insert into achievements.certificates (code, user_id, course_id, recipient_name, course_title, course_slug, course_level,
                                         completed_at, score_pct, exams_passed, identity_salt, identity_hash)
  values (_code, _old.user_id, _old.course_id, btrim(_p.full_name), _old.course_title, _old.course_slug, _old.course_level,
          _old.completed_at, _old.score_pct, _old.exams_passed, _salt,
          'sha256$' || encode(sha256(convert_to(lower(_p.email::text) || _salt, 'UTF8')), 'hex'))
  returning * into _new;
  perform public.write_audit('certificate.reissued', 'certificate', _new.id::text,
    jsonb_build_object('code', _old.code, 'recipient_name', _old.recipient_name),
    jsonb_build_object('code', _new.code, 'recipient_name', _new.recipient_name));
  return achievements.public_view(_new);
end$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema achievements from public, anon, authenticated;

revoke execute on function
  public.certificate_claim(uuid), public.certificate_verify(text), public.set_leaderboard_visible(boolean),
  public.leaderboard(text, uuid, int), public.my_progress(), public.staff_course_analytics(),
  public.staff_certificates(text, int), public.staff_certificate_set_revoked(uuid, boolean, text),
  public.staff_certificate_reissue(uuid)
  from public, anon;
grant execute on function public.certificate_verify(text) to anon, authenticated;
grant execute on function
  public.certificate_claim(uuid), public.set_leaderboard_visible(boolean), public.leaderboard(text, uuid, int),
  public.my_progress(), public.staff_course_analytics(), public.staff_certificates(text, int),
  public.staff_certificate_set_revoked(uuid, boolean, text), public.staff_certificate_reissue(uuid)
  to authenticated;
