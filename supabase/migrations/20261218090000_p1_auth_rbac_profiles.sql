-- P1: Auth, RBAC, Profiles, Audit log
-- Idempotent: safe to re-run.

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------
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
  id           uuid primary key references auth.users (id) on delete cascade,
  email        extensions.citext not null,
  full_name    text check (full_name is null or char_length(full_name) between 1 and 120),
  headline     text check (headline is null or char_length(headline) <= 160),
  bio          text check (bio is null or char_length(bio) <= 2000),
  avatar_url   text check (avatar_url is null or avatar_url ~ '^https://'),
  phone        text check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$'),
  is_suspended boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists profiles_email_key on public.profiles (email);
create index if not exists profiles_created_at_idx on public.profiles (created_at desc);

-- Many-to-many: a user can hold several roles (e.g. instructor + affiliate).
create table if not exists public.user_roles (
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       public.app_role not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);
create index if not exists user_roles_role_idx on public.user_roles (role);

-- Append-only audit trail. Written only by SECURITY DEFINER code paths.
create table if not exists public.audit_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid references auth.users (id) on delete set null,
  action      text not null,
  entity      text not null,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  metadata    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index if not exists audit_logs_entity_idx on public.audit_logs (entity, entity_id);
create index if not exists audit_logs_actor_idx on public.audit_logs (actor_id);

-- ---------------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------------
-- Authoritative role check against the table (not the JWT), so revocations
-- take effect immediately. SECURITY DEFINER avoids RLS recursion on user_roles.
create or replace function public.has_role(_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid()) and ur.role = _role
  );
$$;

create or replace function public.my_roles()
returns setof public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select ur.role from public.user_roles ur where ur.user_id = (select auth.uid());
$$;

create or replace function public.write_audit(
  _action text, _entity text, _entity_id text,
  _before jsonb default null, _after jsonb default null, _metadata jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, action, entity, entity_id, before, after, metadata)
  values ((select auth.uid()), _action, _entity, _entity_id, _before, _after, coalesce(_metadata, '{}'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- New auth user -> profile + default 'student' role.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    nullif(left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120), '')
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'student')
  on conflict do nothing;

  insert into public.audit_logs (actor_id, action, entity, entity_id, after)
  values (new.id, 'user.signup', 'profile', new.id::text, jsonb_build_object('email', new.email));

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep profiles.email in sync when the auth email changes (after confirmation).
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- Audit every role change, whoever made it (RPC, SQL editor, service role).
create or replace function public.audit_user_roles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_logs (actor_id, action, entity, entity_id, after)
    values ((select auth.uid()), 'role.grant', 'user_role', new.user_id::text,
            jsonb_build_object('role', new.role));
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.audit_logs (actor_id, action, entity, entity_id, before)
    values ((select auth.uid()), 'role.revoke', 'user_role', old.user_id::text,
            jsonb_build_object('role', old.role));
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists user_roles_audit on public.user_roles;
create trigger user_roles_audit
  after insert or delete on public.user_roles
  for each row execute function public.audit_user_roles();

-- ---------------------------------------------------------------------------
-- Admin RPCs (the only write path for roles / suspension)
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_role(_user_id uuid, _role public.app_role, _grant boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = _user_id) then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  if _grant then
    insert into public.user_roles (user_id, role, granted_by)
    values (_user_id, _role, (select auth.uid()))
    on conflict (user_id, role) do nothing;
  else
    -- Serialize admin revocations so two concurrent revokes can't remove the last admin.
    if _role = 'admin' then
      perform pg_advisory_xact_lock(hashtext('public.user_roles:admin'));
      if (select count(*) from public.user_roles where role = 'admin') <= 1
         and exists (select 1 from public.user_roles where user_id = _user_id and role = 'admin') then
        raise exception 'cannot remove the last admin' using errcode = 'P0001';
      end if;
    end if;
    delete from public.user_roles where user_id = _user_id and role = _role;
  end if;
end;
$$;

create or replace function public.admin_set_suspended(_user_id uuid, _suspended boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _prev boolean;
begin
  if not public.has_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if _user_id = (select auth.uid()) then
    raise exception 'cannot suspend yourself' using errcode = 'P0001';
  end if;

  select is_suspended into _prev from public.profiles where id = _user_id for update;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  if _prev is distinct from _suspended then
    update public.profiles set is_suspended = _suspended where id = _user_id;
    perform public.write_audit(
      case when _suspended then 'user.suspend' else 'user.unsuspend' end,
      'profile', _user_id::text,
      jsonb_build_object('is_suspended', _prev),
      jsonb_build_object('is_suspended', _suspended)
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (least privilege; RLS still applies on top)
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.user_roles, public.audit_logs from anon, authenticated;

grant select on public.profiles to authenticated;
-- Column-level: users can never write email / is_suspended / timestamps.
grant update (full_name, headline, bio, avatar_url, phone) on public.profiles to authenticated;
grant select on public.user_roles to authenticated;
grant select on public.audit_logs to authenticated;

revoke execute on function public.write_audit(text, text, text, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_email_change() from public, anon, authenticated;
revoke execute on function public.audit_user_roles() from public, anon, authenticated;
revoke execute on function public.has_role(public.app_role) from public, anon;
revoke execute on function public.my_roles() from public, anon;
revoke execute on function public.admin_set_role(uuid, public.app_role, boolean) from public, anon;
revoke execute on function public.admin_set_suspended(uuid, boolean) from public, anon;
grant execute on function public.has_role(public.app_role) to authenticated;
grant execute on function public.my_roles() to authenticated;
grant execute on function public.admin_set_role(uuid, public.app_role, boolean) to authenticated;
grant execute on function public.admin_set_suspended(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.user_roles enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "profiles: read own" on public.profiles;
create policy "profiles: read own" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists "profiles: admin read all" on public.profiles;
create policy "profiles: admin read all" on public.profiles
  for select to authenticated
  using ((select public.has_role('admin')));

drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and not is_suspended)
  with check (id = (select auth.uid()));

drop policy if exists "user_roles: read own" on public.user_roles;
create policy "user_roles: read own" on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "user_roles: admin read all" on public.user_roles;
create policy "user_roles: admin read all" on public.user_roles
  for select to authenticated
  using ((select public.has_role('admin')));

drop policy if exists "audit_logs: admin read" on public.audit_logs;
create policy "audit_logs: admin read" on public.audit_logs
  for select to authenticated
  using ((select public.has_role('admin')));
-- No insert/update/delete policies: audit log is append-only via SECURITY DEFINER.
