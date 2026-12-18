-- =============================================================================
-- Phase 1: Identity, RBAC, profiles, audit log
-- Idempotent: safe to re-run. Every table has RLS enabled (not FORCEd: definer
-- functions run as owner; clients are anon/authenticated and always subject to RLS).
-- Writes to roles / suspension / audit go through SECURITY DEFINER RPCs only.
-- =============================================================================

begin;

create extension if not exists citext with schema extensions;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'app_role' and n.nspname = 'public') then
    create type public.app_role as enum ('student', 'instructor', 'admin', 'affiliate');
  end if;
end$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         extensions.citext not null,
  full_name     text check (full_name is null or char_length(full_name) between 1 and 120),
  avatar_url    text check (avatar_url is null or avatar_url ~ '^https://'),
  phone_e164    text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  headline      text check (headline is null or char_length(headline) <= 160),
  bio           text check (bio is null or char_length(bio) <= 2000),
  state_code    text check (state_code is null or state_code ~ '^[0-9]{2}$'),  -- GST state code (Phase 3 place-of-supply)
  gstin         text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  is_suspended  boolean not null default false,
  suspended_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists profiles_email_key on public.profiles (email);
create index if not exists profiles_created_at_idx on public.profiles (created_at desc);

create table if not exists public.user_roles (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  role        public.app_role not null,
  granted_by  uuid references public.profiles(id) on delete set null,
  granted_at  timestamptz not null default now(),
  primary key (user_id, role)
);
create index if not exists user_roles_role_idx on public.user_roles (role);

create table if not exists public.audit_log (
  id           bigint generated always as identity primary key,
  actor_id     uuid,                        -- null = system / service role
  action       text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),
  entity_type  text not null,
  entity_id    text,
  before       jsonb,
  after        jsonb,
  metadata     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);
create index if not exists audit_log_entity_idx on public.audit_log (entity_type, entity_id);
create index if not exists audit_log_actor_idx on public.audit_log (actor_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so RLS policies can call them without recursion)
-- ---------------------------------------------------------------------------
create or replace function public.has_role(_role public.app_role, _uid uuid default auth.uid())
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles r
    join public.profiles p on p.id = r.user_id
    where r.user_id = _uid and r.role = _role and not p.is_suspended
  );
$$;

create or replace function public.current_user_roles()
returns public.app_role[]
language sql stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(r.role order by r.role), '{}')
  from public.user_roles r
  join public.profiles p on p.id = r.user_id
  where r.user_id = auth.uid() and not p.is_suspended;
$$;

create or replace function public.write_audit(
  _action text, _entity_type text, _entity_id text,
  _before jsonb default null, _after jsonb default null, _metadata jsonb default '{}'::jsonb)
returns void
language sql security definer
set search_path = ''
as $$
  insert into public.audit_log (actor_id, action, entity_type, entity_id, before, after, metadata)
  values (auth.uid(), _action, _entity_type, _entity_id, _before, _after, coalesce(_metadata, '{}'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at before update on public.profiles
  for each row execute function public.touch_updated_at();

-- New auth user -> profile + default 'student' role. ON CONFLICT keeps it idempotent.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', '')), ''),
    case when new.raw_user_meta_data->>'avatar_url' ~ '^https://' then new.raw_user_meta_data->>'avatar_url' end
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role) values (new.id, 'student')
  on conflict do nothing;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, after)
  values (new.id, 'user.signed_up', 'profile', new.id::text, jsonb_build_object('email', new.email));
  return new;
end$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep profile email in sync when the auth email changes.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- Audit self-service profile edits (diff only).
create or replace function public.audit_profile_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  -- suspension changes are audited by admin_set_suspended; skip them here.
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
end$$;

drop trigger if exists profiles_audit_update on public.profiles;
create trigger profiles_audit_update after update on public.profiles
  for each row execute function public.audit_profile_update();

-- Audit log is append-only, even for the table owner path via triggers.
create or replace function public.audit_log_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'audit_log is append-only' using errcode = '42501';
end$$;

drop trigger if exists audit_log_no_update on public.audit_log;
create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function public.audit_log_immutable();

-- ---------------------------------------------------------------------------
-- Admin RPCs (the only write path for roles + suspension)
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_role(_target uuid, _role public.app_role, _grant boolean)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  _actor uuid := auth.uid();
begin
  if not public.has_role('admin', _actor) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = _target) then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  -- Serialise role mutations so the last-admin check can't race.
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
    -- Defence in depth: never leave zero active admins.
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
end$$;

create or replace function public.admin_set_suspended(_target uuid, _suspended boolean, _reason text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  _actor uuid := auth.uid();
begin
  if not public.has_role('admin', _actor) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if _target = _actor then
    raise exception 'cannot suspend yourself' using errcode = '42501';
  end if;
  update public.profiles
     set is_suspended = _suspended,
         suspended_at = case when _suspended then now() else null end
   where id = _target and is_suspended is distinct from _suspended;
  if found then
    perform public.write_audit(case when _suspended then 'user.suspended' else 'user.reinstated' end,
                               'user', _target::text, null, null,
                               jsonb_build_object('reason', left(_reason, 500)));
  end if;
end$$;

-- ---------------------------------------------------------------------------
-- Optional: Supabase Custom Access Token Hook -> adds `app_roles` claim.
-- Enable in Dashboard > Auth > Hooks. Used for UI routing only; RLS always
-- re-checks has_role() so a stale JWT can't outlive a revocation.
-- ---------------------------------------------------------------------------
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  _claims jsonb := coalesce(event->'claims', '{}'::jsonb);
  _roles  jsonb;
begin
  select coalesce(jsonb_agg(r.role order by r.role), '[]'::jsonb) into _roles
  from public.user_roles r join public.profiles p on p.id = r.user_id
  where r.user_id = (event->>'user_id')::uuid and not p.is_suspended;
  _claims := jsonb_set(_claims, '{app_roles}', _roles);
  return jsonb_set(event, '{claims}', _claims);
end$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.user_roles, public.audit_log from anon, authenticated;
grant select on public.profiles, public.user_roles, public.audit_log to authenticated;
-- Column-level: users may only edit their own descriptive fields. Never email/is_suspended/ids.
grant update (full_name, avatar_url, phone_e164, headline, bio, state_code, gstin) on public.profiles to authenticated;

revoke execute on function public.has_role(public.app_role, uuid), public.current_user_roles(),
  public.write_audit(text, text, text, jsonb, jsonb, jsonb),
  public.admin_set_role(uuid, public.app_role, boolean),
  public.admin_set_suspended(uuid, boolean, text),
  public.custom_access_token_hook(jsonb),
  public.handle_new_user(), public.handle_user_email_change(), public.audit_profile_update()
  from public, anon;
grant execute on function public.has_role(public.app_role, uuid), public.current_user_roles(),
  public.admin_set_role(uuid, public.app_role, boolean),
  public.admin_set_suspended(uuid, boolean, text) to authenticated;
-- write_audit is internal: callable only from definer functions / service_role.
revoke execute on function public.write_audit(text, text, text, jsonb, jsonb, jsonb) from authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'grant usage on schema public to supabase_auth_admin';
    execute 'grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin';
    execute 'grant select on public.user_roles, public.profiles to supabase_auth_admin';
    execute 'revoke execute on function public.custom_access_token_hook(jsonb) from authenticated';
  end if;
end$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.user_roles enable row level security;
alter table public.audit_log  enable row level security;

drop policy if exists profiles_select_self_or_admin on public.profiles;
create policy profiles_select_self_or_admin on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.has_role('admin')));

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and not is_suspended)
  with check (id = (select auth.uid()));

drop policy if exists user_roles_select_self_or_admin on public.user_roles;
create policy user_roles_select_self_or_admin on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role('admin')));

drop policy if exists audit_log_select_admin on public.audit_log;
create policy audit_log_select_admin on public.audit_log
  for select to authenticated
  using ((select public.has_role('admin')));

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'drop policy if exists user_roles_auth_admin_read on public.user_roles';
    execute 'create policy user_roles_auth_admin_read on public.user_roles for select to supabase_auth_admin using (true)';
    execute 'drop policy if exists profiles_auth_admin_read on public.profiles';
    execute 'create policy profiles_auth_admin_read on public.profiles for select to supabase_auth_admin using (true)';
  end if;
end$$;

commit;
