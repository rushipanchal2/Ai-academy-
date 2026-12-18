-- P1 hardening: move role helpers out of the exposed API schema, collapse
-- permissive SELECT policies, index user_roles.granted_by. Idempotent.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.has_role(_role public.app_role)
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
revoke execute on function private.has_role(public.app_role) from public, anon;
grant execute on function private.has_role(public.app_role) to authenticated;

-- Policies: one permissive SELECT policy per table.
drop policy if exists "profiles: read own" on public.profiles;
drop policy if exists "profiles: admin read all" on public.profiles;
drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.has_role('admin')));

drop policy if exists "user_roles: read own" on public.user_roles;
drop policy if exists "user_roles: admin read all" on public.user_roles;
drop policy if exists "user_roles: read own or admin" on public.user_roles;
create policy "user_roles: read own or admin" on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_role('admin')));

drop policy if exists "audit_logs: admin read" on public.audit_logs;
create policy "audit_logs: admin read" on public.audit_logs
  for select to authenticated
  using ((select private.has_role('admin')));

-- Admin RPCs now use private.has_role.
create or replace function public.admin_set_role(_user_id uuid, _role public.app_role, _grant boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_role('admin') then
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
  if not private.has_role('admin') then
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

drop function if exists public.has_role(public.app_role);
drop function if exists public.my_roles();

create index if not exists user_roles_granted_by_idx on public.user_roles (granted_by);
