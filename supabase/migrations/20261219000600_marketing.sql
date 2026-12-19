-- =============================================================================
-- Marketing agents (services/agents): brand voice, campaigns, briefs, content calendar. Idempotent.
--
-- Drafts land in public.review_items (kinds social_post / blog_post / newsletter) like every other agent output.
-- Nothing is posted or sent by code: after approval a human posts it and records the URL with
-- marketing_mark_posted(). Social/email connectors can replace that step later behind the same gate.
-- =============================================================================

-- Brand profile + marketing caps live in agent_settings (admin-editable JSON).
insert into public.agent_settings (key, value, description) values
  ('brand.profile', jsonb_build_object(
      'name', 'AI Academy',
      'tagline', 'Build with LLMs, for real.',
      'audience', 'Indian college students and working software engineers who want to build production AI systems',
      'voice', jsonb_build_array('plain, precise English', 'practical and specific', 'confident without hype', 'teacher, not marketer'),
      'avoid', jsonb_build_array('revolutionary', 'game-changer', 'game changer', 'unleash', 'supercharge', 'skyrocket', 'guaranteed', 'mind-blowing', '10x'),
      'hashtags', jsonb_build_array('#AIEngineering', '#LLM', '#GenAI', '#AIAcademy'),
      'cta_url', 'https://example.com',
      'emoji', 'none'),
   'Brand voice used by every marketing draft and by the brand check'),
  ('marketing.daily_cap', '12', 'Max marketing drafts per day'),
  ('marketing.auto_briefs', 'true', 'Create social briefs from newly published AI shorts and a weekly blog brief')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Campaigns
-- ---------------------------------------------------------------------------
create table if not exists public.marketing_campaigns (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  goal        text not null check (char_length(goal) between 1 and 1000),
  key_message text check (char_length(key_message) <= 1000),
  channels    text[] not null default '{linkedin,x}' check (channels <@ array['linkedin', 'x', 'instagram', 'blog', 'email']::text[] and cardinality(channels) >= 1),
  starts_on   date not null,
  ends_on     date not null,
  posts_per_week int not null default 3 check (posts_per_week between 1 and 14),
  status      text not null default 'active' check (status in ('planned', 'active', 'paused', 'done')),
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  check (ends_on >= starts_on)
);

-- ---------------------------------------------------------------------------
-- Briefs: what to write. Admin-created or auto-created by the worker (source_ref = idempotency key).
-- ---------------------------------------------------------------------------
create table if not exists public.marketing_briefs (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('social_pack', 'blog_post', 'newsletter')),
  topic       text not null check (char_length(topic) between 1 and 300),
  input       jsonb not null default '{}'::jsonb check (jsonb_typeof(input) = 'object' and octet_length(input::text) <= 40000),
  channels    text[] not null default '{linkedin,x,instagram}' check (channels <@ array['linkedin', 'x', 'instagram', 'blog', 'email']::text[]),
  campaign_id uuid references public.marketing_campaigns(id) on delete set null,
  source_ref  text unique check (char_length(source_ref) between 4 and 200),
  status      text not null default 'pending' check (status in ('pending', 'generating', 'drafted', 'failed', 'cancelled')),
  attempts    int not null default 0,
  last_error  text check (char_length(last_error) <= 2000),
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists marketing_briefs_status_idx on public.marketing_briefs (status, created_at);

drop trigger if exists marketing_briefs_touch on public.marketing_briefs;
create trigger marketing_briefs_touch before update on public.marketing_briefs for each row execute function public.touch_content_plan();

-- Calendar fields on drafts (set by the worker from channel slots; editable by nobody else).
alter table public.review_items add column if not exists channel text check (channel in ('linkedin', 'x', 'instagram', 'blog', 'email'));
alter table public.review_items add column if not exists scheduled_for timestamptz;
create index if not exists review_items_calendar_idx on public.review_items (scheduled_for) where scheduled_for is not null;

-- After a human posts an approved draft, record where. Idempotent; admin only; audited.
create or replace function public.marketing_mark_posted(_id uuid, _url text default null)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  r public.review_items;
begin
  if not public.has_role('admin', auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if _url is not null and (char_length(_url) > 500 or _url !~ '^https://') then raise exception 'url must be https' using errcode = '22023'; end if;
  select * into r from public.review_items where id = _id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.kind not in ('social_post', 'blog_post', 'newsletter') then raise exception 'not a marketing draft' using errcode = '22023'; end if;
  if r.status = 'published' then return r.status; end if;
  if r.status <> 'approved' then raise exception 'approve it first' using errcode = '22023'; end if;
  update public.review_items set status = 'published', published_ref = coalesce(_url, 'posted') where id = _id;
  perform public.write_audit('marketing.posted', 'review_item', _id::text, null, jsonb_build_object('url', _url, 'channel', r.channel), '{}'::jsonb);
  return 'published';
end $$;

-- ---------------------------------------------------------------------------
-- Grants + RLS
-- ---------------------------------------------------------------------------
alter table public.marketing_campaigns enable row level security;
alter table public.marketing_briefs    enable row level security;

revoke all on public.marketing_campaigns, public.marketing_briefs from anon, authenticated;
grant select on public.marketing_campaigns, public.marketing_briefs to authenticated;
grant insert (name, goal, key_message, channels, starts_on, ends_on, posts_per_week, status, created_by) on public.marketing_campaigns to authenticated;
grant update (status) on public.marketing_campaigns to authenticated;
grant insert (kind, topic, input, channels, campaign_id, created_by) on public.marketing_briefs to authenticated;
grant update (status) on public.marketing_briefs to authenticated;

grant select on public.marketing_campaigns to agents_service;
grant select, insert, update (status, attempts, last_error) on public.marketing_briefs to agents_service;

drop policy if exists marketing_campaigns_admin_read on public.marketing_campaigns;
create policy marketing_campaigns_admin_read on public.marketing_campaigns for select to authenticated using ((select public.has_role('admin')));
drop policy if exists marketing_campaigns_admin_insert on public.marketing_campaigns;
create policy marketing_campaigns_admin_insert on public.marketing_campaigns for insert to authenticated
  with check ((select public.has_role('admin')) and created_by = (select auth.uid()));
drop policy if exists marketing_campaigns_admin_update on public.marketing_campaigns;
create policy marketing_campaigns_admin_update on public.marketing_campaigns for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
drop policy if exists marketing_briefs_admin_read on public.marketing_briefs;
create policy marketing_briefs_admin_read on public.marketing_briefs for select to authenticated using ((select public.has_role('admin')));
drop policy if exists marketing_briefs_admin_insert on public.marketing_briefs;
create policy marketing_briefs_admin_insert on public.marketing_briefs for insert to authenticated
  with check ((select public.has_role('admin')) and created_by = (select auth.uid()));
drop policy if exists marketing_briefs_admin_cancel on public.marketing_briefs;
create policy marketing_briefs_admin_cancel on public.marketing_briefs for update to authenticated
  using ((select public.has_role('admin')) and status in ('pending', 'failed'))
  with check ((select public.has_role('admin')) and status in ('cancelled', 'pending'));

drop policy if exists marketing_campaigns_worker on public.marketing_campaigns;
create policy marketing_campaigns_worker on public.marketing_campaigns for select to agents_service using (true);
drop policy if exists marketing_briefs_worker on public.marketing_briefs;
create policy marketing_briefs_worker on public.marketing_briefs for all to agents_service using (true) with check (true);

revoke execute on function public.marketing_mark_posted(uuid, text) from public, anon;
grant execute on function public.marketing_mark_posted(uuid, text) to authenticated;
