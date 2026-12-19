-- RLS / RBAC assertions. Run after migrations. Fails loudly via RAISE.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@test.in',   '{"full_name":"Ada Admin"}'),
  ('00000000-0000-0000-0000-00000000000b', 'student@test.in', '{"name":"Sam Student","avatar_url":"http://insecure"}'),
  ('00000000-0000-0000-0000-00000000000c', 'other@test.in',   '{}');

-- bootstrap first admin as the owner (what the README tells you to do via SQL editor)
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'admin');

create or replace function pg_temp.as_user(_uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.reset_user() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
create or replace function pg_temp.expect(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if not coalesce(_cond, false) then raise exception 'ASSERTION FAILED: %', _msg; end if;
  raise notice 'ok - %', _msg;
end $$;
create or replace function pg_temp.expect_error(_sql text, _msg text) returns void language plpgsql as $$
begin
  begin
    execute _sql;
  exception when others then
    raise notice 'ok - % (%)', _msg, sqlerrm;
    return;
  end;
  raise exception 'ASSERTION FAILED (no error): %', _msg;
end $$;

-- signup trigger
select pg_temp.expect((select count(*) from public.profiles) = 3, 'signup trigger creates profiles');
select pg_temp.expect((select count(*) from public.user_roles where role='student') = 3, 'signup grants student role');
select pg_temp.expect((select full_name from public.profiles where email='student@test.in') = 'Sam Student', 'name taken from OAuth metadata');
select pg_temp.expect((select avatar_url from public.profiles where email='student@test.in') is null, 'non-https avatar dropped');

-- notifications outbox
select pg_temp.expect((select count(*) from notify.outbox where template='welcome') = 3, 'signup enqueues one welcome email per user');
insert into public.profiles (id, email) values ('00000000-0000-0000-0000-00000000000a', 'dup@test.in') on conflict do nothing;
select notify.enqueue('welcome:00000000-0000-0000-0000-00000000000a', 'x.y', 'email', 'a@b.in', 'welcome');
select pg_temp.expect((select count(*) from notify.outbox where template='welcome') = 3, 'enqueue is idempotent on key');

-- student
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect((select count(*) from public.profiles) = 1, 'student sees only own profile');
select pg_temp.expect((select count(*) from public.user_roles) = 1, 'student sees only own roles');
select pg_temp.expect((select count(*) from public.audit_log) = 0, 'student cannot read audit log');
select pg_temp.expect(public.current_user_roles() = array['student']::public.app_role[], 'current_user_roles()');
update public.profiles set full_name = 'Sam S', headline = 'ML eng' where id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect((select full_name from public.profiles) = 'Sam S', 'student updates own profile');
update public.profiles set full_name = 'pwned' where id = '00000000-0000-0000-0000-00000000000c';
select pg_temp.expect_error($q$update public.profiles set is_suspended = false where id = auth.uid()$q$, 'student cannot touch is_suspended (column grant)');
select pg_temp.expect_error($q$update public.profiles set email = 'x@y.z' where id = auth.uid()$q$, 'student cannot change email');
select pg_temp.expect_error($q$insert into public.user_roles (user_id, role) values (auth.uid(), 'admin')$q$, 'student cannot self-grant admin');
select pg_temp.expect_error($q$select public.admin_set_role(auth.uid(), 'admin', true)$q$, 'student cannot call admin_set_role');
select pg_temp.expect_error($q$select public.write_audit('x.y','x','1')$q$, 'student cannot forge audit rows');
select pg_temp.expect_error($q$select * from notify.outbox$q$, 'student cannot read outbox');
select pg_temp.expect_error($q$select notify.enqueue('aaaaaaaa1','x','email','a@b.in','generic')$q$, 'student cannot enqueue notifications');
select pg_temp.expect_error($q$insert into public.audit_log (action, entity_type) values ('x.y','x')$q$, 'student cannot insert audit rows');
select pg_temp.expect_error($q$update public.profiles set gstin = 'BADGSTIN' where id = auth.uid()$q$, 'GSTIN format enforced');
select pg_temp.reset_user();
select pg_temp.expect((select full_name from public.profiles where email='other@test.in') is null, 'student cannot update another profile');

-- anon
set local role anon;
select pg_temp.expect_error($q$select * from public.profiles$q$, 'anon has no table access');
reset role;

-- notifications service role: outbox only, nothing in identity
set local role notifications_service;
select pg_temp.expect((select count(*) from notify.outbox) = 3, 'notifications_service reads outbox');
select pg_temp.expect_error($q$select * from public.profiles$q$, 'notifications_service cannot read profiles');
reset role;

-- admin
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((select count(*) from public.profiles) = 3, 'admin sees all profiles');
select public.admin_set_role('00000000-0000-0000-0000-00000000000b', 'instructor', true);
select public.admin_set_role('00000000-0000-0000-0000-00000000000b', 'instructor', true); -- idempotent
select pg_temp.expect((select count(*) from public.user_roles where user_id='00000000-0000-0000-0000-00000000000b' and role='instructor') = 1, 'grant role idempotent');
select pg_temp.expect((select count(*) from public.audit_log where action='role.granted') = 1, 'single audit row for idempotent grant');
select pg_temp.expect_error($q$select public.admin_set_role(auth.uid(), 'admin', false)$q$, 'admin cannot revoke own admin');
select pg_temp.expect_error($q$select public.admin_set_suspended(auth.uid(), true)$q$, 'admin cannot suspend self');
select public.admin_set_suspended('00000000-0000-0000-0000-00000000000b', true, 'chargeback');
select pg_temp.expect((select count(*) from public.audit_log where action='user.suspended') = 1, 'suspension audited');
select pg_temp.expect((select count(*) from public.audit_log where action='profile.updated' and entity_id='00000000-0000-0000-0000-00000000000b') = 1, 'suspension not double-audited as profile edit');
select pg_temp.expect_error($q$delete from public.audit_log$q$, 'audit log is append-only');
select pg_temp.reset_user();

-- suspended user
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect(not public.has_role('instructor'), 'suspended user loses effective roles');
update public.profiles set full_name = 'after suspend' where id = auth.uid();
select pg_temp.reset_user();
select pg_temp.expect((select full_name from public.profiles where email='student@test.in') = 'Sam S', 'suspended user cannot edit profile');

-- admin hand-over: A promotes C, C demotes A, C can't then orphan the system
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.admin_set_role('00000000-0000-0000-0000-00000000000c', 'admin', true);
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select public.admin_set_role('00000000-0000-0000-0000-00000000000a', 'admin', false);
select pg_temp.expect_error($q$select public.admin_set_role('00000000-0000-0000-0000-00000000000c', 'admin', false)$q$, 'sole remaining admin cannot demote self');
select pg_temp.reset_user();

-- access token hook
select pg_temp.expect(
  (public.custom_access_token_hook('{"user_id":"00000000-0000-0000-0000-00000000000c","claims":{"sub":"x"}}')->'claims'->'app_roles') = '["student","admin"]'::jsonb,
  'access token hook injects app_roles');

rollback;
\echo 'PHASE 1 RLS TESTS PASSED'
