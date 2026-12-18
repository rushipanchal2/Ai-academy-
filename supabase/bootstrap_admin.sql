-- Run ONCE in the Supabase SQL editor (as postgres) after you've signed in for the first time.
-- Promotes your account to admin; every later role change goes through admin_set_role() and is audited.
insert into public.user_roles (user_id, role)
select id, 'admin' from public.profiles where email = 'YOUR_EMAIL_HERE'
on conflict do nothing;

insert into public.audit_log (actor_id, action, entity_type, entity_id, after, metadata)
select null, 'role.granted', 'user', id::text, '{"role":"admin"}', '{"via":"bootstrap_admin.sql"}'
from public.profiles where email = 'YOUR_EMAIL_HERE';
