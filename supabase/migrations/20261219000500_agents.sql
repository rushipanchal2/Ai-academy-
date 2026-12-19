-- =============================================================================
-- Agents worker (services/agents): pipelines that draft content around the clock,
-- and the human review queue that decides what gets published. Idempotent.
--
-- Rule: LLM advises, code decides. The worker only INSERTS drafts. Publishing is a
-- SECURITY DEFINER function reached from review_decide() (admin) or, for AI news only,
-- agents_auto_publish() when the admin has set news.gate = 'auto' and every check passed.
-- Nothing in this schema sends anything outside the platform.
--
-- Worker DB access: NOLOGIN role agents_service. Create a LOGIN user out of band:
--   create user agents_app login password '...'; grant agents_service to agents_app;
-- pg-boss keeps its queue tables in schema `pgboss` (worker installs them, createSchema=false).
-- =============================================================================

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'agents_service') then create role agents_service nologin; end if;
end $$;

create schema if not exists pgboss;
revoke all on schema pgboss from public;
grant usage, create on schema pgboss to agents_service;
grant usage on schema public to agents_service;

-- ---------------------------------------------------------------------------
-- Settings (gates, daily caps, pause switch). Values are JSON scalars.
-- ---------------------------------------------------------------------------
create table if not exists public.agent_settings (
  key         text primary key check (key ~ '^[a-z][a-z0-9_.]{1,63}$'),
  value       jsonb not null,
  description text,
  updated_by  uuid references public.profiles(id) on delete set null,
  updated_at  timestamptz not null default now()
);

insert into public.agent_settings (key, value, description) values
  ('pipelines.paused',     'false',    'Stop every scheduled pipeline (the worker keeps running)'),
  ('news.gate',            '"review"', 'off | review | auto. auto publishes a short only when every check passed'),
  ('news.daily_cap',       '20',       'Max AI shorts drafted per day (protects free LLM quotas)'),
  ('news.auto_min_score',  '0.8',      'Reviewer score (0-1) needed for auto-publish'),
  ('content.daily_cap',    '10',       'Max course drafts (decks/quizzes) generated per day'),
  ('digest.enabled',       'true',     'Draft a daily AI news digest for review (never sent automatically)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- News sources (RSS/Atom feeds, Hugging Face daily papers)
-- ---------------------------------------------------------------------------
create table if not exists public.agent_sources (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (char_length(name) between 1 and 80),
  kind            text not null check (kind in ('rss', 'hf_daily_papers')),
  url             text not null unique check (url ~ '^https://' and char_length(url) <= 500),
  source_type     text not null default 'blog' check (source_type in ('paper', 'youtube', 'professor_post', 'university_lab', 'blog', 'release')),
  enabled         boolean not null default true,
  max_items       int not null default 15 check (max_items between 1 and 100),
  last_fetched_at timestamptz,
  last_status     int,
  last_error      text check (char_length(last_error) <= 500),
  created_at      timestamptz not null default now()
);

insert into public.agent_sources (name, kind, url, source_type, max_items) values
  ('Hugging Face daily papers', 'hf_daily_papers', 'https://huggingface.co/api/daily_papers', 'paper', 20),
  ('arXiv cs.CL',               'rss',             'https://rss.arxiv.org/rss/cs.CL',         'paper', 10),
  ('arXiv cs.LG',               'rss',             'https://rss.arxiv.org/rss/cs.LG',         'paper', 10),
  ('Hugging Face blog',         'rss',             'https://huggingface.co/blog/feed.xml',    'blog', 10),
  ('Google DeepMind blog',      'rss',             'https://deepmind.google/blog/rss.xml',    'university_lab', 10),
  ('OpenAI news',               'rss',             'https://openai.com/news/rss.xml',         'release', 10),
  ('Simon Willison',            'rss',             'https://simonwillison.net/atom/everything/', 'blog', 10)
on conflict (url) do nothing;

-- ---------------------------------------------------------------------------
-- Run log (one row per pipeline job execution)
-- ---------------------------------------------------------------------------
create table if not exists public.agent_runs (
  id          bigint generated always as identity primary key,
  pipeline    text not null check (char_length(pipeline) between 1 and 64),
  job_id      text,
  status      text not null default 'running' check (status in ('running', 'succeeded', 'failed', 'skipped')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  stats       jsonb not null default '{}'::jsonb,
  error       text check (char_length(error) <= 2000)
);
create index if not exists agent_runs_started_idx on public.agent_runs (started_at desc);
create index if not exists agent_runs_pipeline_idx on public.agent_runs (pipeline, started_at desc);

-- ---------------------------------------------------------------------------
-- News items: fetched, deduped, then drafted into shorts
-- ---------------------------------------------------------------------------
create table if not exists public.news_items (
  id           uuid primary key default gen_random_uuid(),
  source_id    uuid references public.agent_sources(id) on delete set null,
  url          text not null check (url ~ '^https?://' and char_length(url) <= 1000),
  url_hash     text not null unique check (url_hash ~ '^[0-9a-f]{64}$'),
  title        text not null check (char_length(title) between 1 and 500),
  title_key    text not null check (char_length(title_key) <= 500),
  abstract     text check (char_length(abstract) <= 30000),
  source_type  text not null default 'blog',
  published_at timestamptz,
  score        numeric(6,3) not null default 0,
  status       text not null default 'new' check (status in ('new', 'queued', 'drafted', 'skipped', 'failed')),
  note         text check (char_length(note) <= 500),
  created_at   timestamptz not null default now()
);
create index if not exists news_items_title_key_idx on public.news_items (title_key);
create index if not exists news_items_status_idx on public.news_items (status, score desc);

-- ---------------------------------------------------------------------------
-- Course content plans (admin queues a lesson; the factory drafts it)
-- ---------------------------------------------------------------------------
create table if not exists public.content_plans (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('card_deck', 'quiz')),
  title            text not null check (char_length(title) between 1 and 160),
  input            jsonb not null check (jsonb_typeof(input) = 'object' and octet_length(input::text) <= 40000),
  target_lesson_id uuid references public.lessons(id) on delete set null,
  status           text not null default 'pending' check (status in ('pending', 'generating', 'drafted', 'failed', 'cancelled')),
  attempts         int not null default 0,
  last_error       text check (char_length(last_error) <= 2000),
  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists content_plans_status_idx on public.content_plans (status, created_at);

-- ---------------------------------------------------------------------------
-- Review queue: every draft any agent produces lands here
-- ---------------------------------------------------------------------------
create table if not exists public.review_items (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('card_deck', 'quiz', 'short_card', 'newsletter', 'social_post', 'blog_post')),
  title           text not null check (char_length(title) between 1 and 300),
  payload         jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 250000),
  origin          text not null check (origin in ('content_plan', 'news', 'digest', 'marketing')),
  origin_id       uuid,
  checks          jsonb not null default '{}'::jsonb,
  model           text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'published')),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 200),
  decided_by      uuid references public.profiles(id) on delete set null,
  decided_at      timestamptz,
  decision_note   text check (char_length(decision_note) <= 1000),
  published_ref   text,
  created_at      timestamptz not null default now()
);
create index if not exists review_items_status_idx on public.review_items (status, created_at desc);

-- ---------------------------------------------------------------------------
-- Published AI shorts (public site + digest)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_shorts (
  id             uuid primary key default gen_random_uuid(),
  review_item_id uuid not null unique references public.review_items(id) on delete restrict,
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  headline       text not null check (char_length(headline) between 1 and 160),
  summary        text not null check (char_length(summary) between 1 and 1000),
  takeaway       text check (char_length(takeaway) <= 300),
  tags           text[] not null default '{}',
  source_url     text not null check (source_url ~ '^https?://'),
  source_title   text,
  report         jsonb not null default '{}'::jsonb,
  published_at   timestamptz not null default now()
);
create index if not exists ai_shorts_published_idx on public.ai_shorts (published_at desc);

-- ---------------------------------------------------------------------------
-- Publishing (internal). Called only by review_decide / agents_auto_publish.
-- ---------------------------------------------------------------------------
create or replace function public.agents_publish(_id uuid)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  r public.review_items;
  lesson record;
  ref text;
  base_pos int;
begin
  select * into r from public.review_items where id = _id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status = 'published' then return r.published_ref; end if;

  if r.kind = 'short_card' then
    insert into public.ai_shorts (review_item_id, slug, headline, summary, takeaway, tags, source_url, source_title, report)
    values (
      r.id,
      coalesce(nullif(trim(both '-' from left(regexp_replace(lower(r.payload #>> '{short,headline}'), '[^a-z0-9]+', '-', 'g'), 70)), ''), 'short')
        || '-' || left(replace(r.id::text, '-', ''), 6),
      r.payload #>> '{short,headline}',
      r.payload #>> '{short,summary}',
      r.payload #>> '{short,takeaway}',
      coalesce(array(select jsonb_array_elements_text(r.payload #> '{short,tags}')), '{}'),
      r.payload ->> 'sourceUrl',
      r.payload ->> 'sourceTitle',
      coalesce(r.payload -> 'report', '{}'::jsonb))
    on conflict (review_item_id) do nothing;
    select id::text into ref from public.ai_shorts where review_item_id = r.id;

  elsif r.kind in ('card_deck', 'quiz') and r.origin = 'content_plan' then
    select l.id, l.kind::text as kind into lesson
      from public.content_plans p join public.lessons l on l.id = p.target_lesson_id
     where p.id = r.origin_id;
    if lesson.id is null then
      return null; -- no target lesson: stays "approved" in the library
    end if;
    if r.kind = 'card_deck' then
      if lesson.kind <> 'cards' then raise exception 'target lesson is not a cards lesson' using errcode = '22023'; end if;
      insert into public.lesson_content (lesson_id, cards) values (lesson.id, r.payload -> 'deck')
      on conflict (lesson_id) do update set cards = excluded.cards, updated_at = now();
    else
      if lesson.kind <> 'quiz' then raise exception 'target lesson is not a quiz lesson' using errcode = '22023'; end if;
      select coalesce(max(position), 0) into base_pos from public.quiz_questions where lesson_id = lesson.id;
      insert into public.quiz_questions (lesson_id, position, prompt, multi, options, correct_option_ids, explanation)
      select lesson.id, base_pos + q.ord::int, q.v ->> 'prompt', (q.v ->> 'multi')::boolean, q.v -> 'options',
             array(select jsonb_array_elements_text(q.v -> 'correct_option_ids')), q.v ->> 'explanation'
        from jsonb_array_elements(r.payload #> '{quiz,questions}') with ordinality as q(v, ord);
    end if;
    ref := 'lesson:' || lesson.id::text;

  else
    return null; -- newsletters / social / blog drafts: approved for a human to post; nothing is sent from here
  end if;

  update public.review_items set status = 'published', published_ref = ref where id = r.id;
  return ref;
end $$;

-- Admin decision. Idempotent: a second call on a decided item returns its current status.
create or replace function public.review_decide(_id uuid, _approve boolean, _note text default null)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  r public.review_items;
  ref text;
begin
  if not public.has_role('admin', auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if _note is not null and char_length(_note) > 1000 then raise exception 'note too long' using errcode = '22023'; end if;
  select * into r from public.review_items where id = _id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then return r.status; end if;

  update public.review_items
     set status = case when _approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = _note
   where id = _id;
  if _approve then ref := public.agents_publish(_id); end if;
  perform public.write_audit(case when _approve then 'review.approve' else 'review.reject' end, 'review_item', _id::text,
    jsonb_build_object('status', r.status), jsonb_build_object('kind', r.kind, 'published_ref', ref), jsonb_build_object('note', _note));
  return (select status from public.review_items where id = _id);
end $$;

-- Worker path for AI news only, gated by the admin's setting and the stored checks.
create or replace function public.agents_auto_publish(_id uuid)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  r public.review_items;
  gate text;
  min_score numeric;
begin
  select value #>> '{}' into gate from public.agent_settings where key = 'news.gate';
  select (value #>> '{}')::numeric into min_score from public.agent_settings where key = 'news.auto_min_score';
  select * into r from public.review_items where id = _id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then return r.status; end if;
  if r.kind <> 'short_card' or coalesce(gate, 'review') <> 'auto'
     or coalesce((r.checks ->> 'passed')::boolean, false) is not true
     or coalesce((r.checks ->> 'score')::numeric, 0) < coalesce(min_score, 1) then
    return 'pending';
  end if;
  update public.review_items set status = 'approved', decided_at = now(), decision_note = 'auto-published (news.gate=auto)' where id = _id;
  perform public.agents_publish(_id);
  return (select status from public.review_items where id = _id);
end $$;

create or replace function public.touch_content_plan() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists content_plans_touch on public.content_plans;
create trigger content_plans_touch before update on public.content_plans for each row execute function public.touch_content_plan();

-- ---------------------------------------------------------------------------
-- Grants + RLS
-- ---------------------------------------------------------------------------
alter table public.agent_settings enable row level security;
alter table public.agent_sources  enable row level security;
alter table public.agent_runs     enable row level security;
alter table public.news_items     enable row level security;
alter table public.content_plans  enable row level security;
alter table public.review_items   enable row level security;
alter table public.ai_shorts      enable row level security;

revoke all on public.agent_settings, public.agent_sources, public.agent_runs, public.news_items,
              public.content_plans, public.review_items, public.ai_shorts from anon, authenticated;
grant select on public.ai_shorts to anon, authenticated;
grant select on public.agent_settings, public.agent_sources, public.agent_runs, public.news_items,
                public.content_plans, public.review_items to authenticated;
grant update (value, updated_by, updated_at) on public.agent_settings to authenticated;
grant update (enabled, max_items) on public.agent_sources to authenticated;
grant insert (kind, title, input, target_lesson_id, created_by) on public.content_plans to authenticated;
grant update (status) on public.content_plans to authenticated;

grant select on public.agent_settings, public.lessons to agents_service;
grant select, update (last_fetched_at, last_status, last_error) on public.agent_sources to agents_service;
grant select, insert, update, delete on public.agent_runs, public.news_items to agents_service;
grant select, update (status, attempts, last_error) on public.content_plans to agents_service;
grant select, insert on public.review_items to agents_service;
grant select on public.ai_shorts to agents_service;
grant usage on all sequences in schema public to agents_service;

-- admin (web, user JWT)
drop policy if exists agent_settings_admin_read on public.agent_settings;
create policy agent_settings_admin_read on public.agent_settings for select to authenticated using ((select public.has_role('admin')));
drop policy if exists agent_settings_admin_update on public.agent_settings;
create policy agent_settings_admin_update on public.agent_settings for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
drop policy if exists agent_sources_admin_read on public.agent_sources;
create policy agent_sources_admin_read on public.agent_sources for select to authenticated using ((select public.has_role('admin')));
drop policy if exists agent_sources_admin_update on public.agent_sources;
create policy agent_sources_admin_update on public.agent_sources for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
drop policy if exists agent_runs_admin_read on public.agent_runs;
create policy agent_runs_admin_read on public.agent_runs for select to authenticated using ((select public.has_role('admin')));
drop policy if exists news_items_admin_read on public.news_items;
create policy news_items_admin_read on public.news_items for select to authenticated using ((select public.has_role('admin')));
drop policy if exists content_plans_admin_read on public.content_plans;
create policy content_plans_admin_read on public.content_plans for select to authenticated using ((select public.has_role('admin')));
drop policy if exists content_plans_admin_insert on public.content_plans;
create policy content_plans_admin_insert on public.content_plans for insert to authenticated
  with check ((select public.has_role('admin')) and created_by = (select auth.uid()));
drop policy if exists content_plans_admin_cancel on public.content_plans;
create policy content_plans_admin_cancel on public.content_plans for update to authenticated
  using ((select public.has_role('admin')) and status in ('pending', 'failed'))
  with check ((select public.has_role('admin')) and status in ('cancelled', 'pending'));
drop policy if exists review_items_admin_read on public.review_items;
create policy review_items_admin_read on public.review_items for select to authenticated using ((select public.has_role('admin')));
drop policy if exists ai_shorts_public_read on public.ai_shorts;
create policy ai_shorts_public_read on public.ai_shorts for select to anon, authenticated using (true);

-- worker
drop policy if exists agent_settings_worker on public.agent_settings;
create policy agent_settings_worker on public.agent_settings for select to agents_service using (true);
drop policy if exists agent_sources_worker on public.agent_sources;
create policy agent_sources_worker on public.agent_sources for all to agents_service using (true) with check (true);
drop policy if exists agent_runs_worker on public.agent_runs;
create policy agent_runs_worker on public.agent_runs for all to agents_service using (true) with check (true);
drop policy if exists news_items_worker on public.news_items;
create policy news_items_worker on public.news_items for all to agents_service using (true) with check (true);
drop policy if exists content_plans_worker on public.content_plans;
create policy content_plans_worker on public.content_plans for all to agents_service using (true) with check (true);
drop policy if exists review_items_worker on public.review_items;
create policy review_items_worker on public.review_items for all to agents_service using (true) with check (true);
drop policy if exists ai_shorts_worker on public.ai_shorts;
create policy ai_shorts_worker on public.ai_shorts for select to agents_service using (true);
drop policy if exists lessons_worker on public.lessons;
create policy lessons_worker on public.lessons for select to agents_service using (true);

revoke execute on function public.agents_publish(uuid), public.review_decide(uuid, boolean, text),
  public.agents_auto_publish(uuid), public.touch_content_plan() from public, anon, authenticated;
grant execute on function public.review_decide(uuid, boolean, text) to authenticated;
grant execute on function public.agents_auto_publish(uuid) to agents_service;
