-- =============================================================================
-- Notifications service: schema `notify` (owned by services/notifications)
-- Transactional outbox: producers enqueue in the SAME transaction as their state
-- change; the notifications worker claims rows with FOR UPDATE SKIP LOCKED.
-- Not exposed through PostgREST (schema is not in the API's exposed list).
-- Idempotent.
-- =============================================================================
begin;

create schema if not exists notify;
revoke all on schema notify from public, anon, authenticated;

create table if not exists notify.outbox (
  id                  bigint generated always as identity primary key,
  idempotency_key     text not null unique check (char_length(idempotency_key) between 8 and 128),
  event_type          text not null,
  channel             text not null check (channel in ('email', 'whatsapp')),
  recipient           text not null check (char_length(recipient) between 3 and 254),
  template            text not null,
  payload             jsonb not null default '{}'::jsonb,
  status              text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'dead')),
  attempts            int not null default 0,
  available_at        timestamptz not null default now(),
  locked_at           timestamptz,
  last_error          text,
  provider_message_id text,
  created_at          timestamptz not null default now(),
  sent_at             timestamptz
);
create index if not exists outbox_ready_idx on notify.outbox (available_at) where status = 'pending';
create index if not exists outbox_stuck_idx on notify.outbox (locked_at) where status = 'processing';
alter table notify.outbox enable row level security;   -- no policies: only owner / service role
revoke all on notify.outbox from public, anon, authenticated;

-- Producer API. ON CONFLICT makes every producer retry-safe.
create or replace function notify.enqueue(
  _idempotency_key text, _event_type text, _channel text, _recipient text, _template text, _payload jsonb default '{}'::jsonb)
returns void
language sql security definer
set search_path = ''
as $$
  insert into notify.outbox (idempotency_key, event_type, channel, recipient, template, payload)
  values (_idempotency_key, _event_type, _channel, _recipient, _template, coalesce(_payload, '{}'::jsonb))
  on conflict (idempotency_key) do nothing;
$$;
revoke execute on function notify.enqueue(text, text, text, text, text, jsonb) from public, anon, authenticated;

-- Least-privilege role for the notifications service. Create a LOGIN user out of band
-- (never in a migration) and `grant notifications_service to <that user>`.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'notifications_service') then
    create role notifications_service nologin;
  end if;
end$$;
grant usage on schema notify to notifications_service;
grant select, insert, update on notify.outbox to notifications_service;
grant execute on function notify.enqueue(text, text, text, text, text, jsonb) to notifications_service;
drop policy if exists outbox_service_all on notify.outbox;
create policy outbox_service_all on notify.outbox for all to notifications_service using (true) with check (true);

-- Identity -> notifications: welcome email on profile creation (same txn as signup).
create or replace function public.enqueue_welcome_email()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform notify.enqueue(
    'welcome:' || new.id::text, 'identity.user_signed_up.v1', 'email', new.email::text, 'welcome',
    jsonb_build_object('userId', new.id, 'fullName', new.full_name));
  return new;
end$$;
revoke execute on function public.enqueue_welcome_email() from public, anon, authenticated;

drop trigger if exists profiles_enqueue_welcome on public.profiles;
create trigger profiles_enqueue_welcome after insert on public.profiles
  for each row execute function public.enqueue_welcome_email();

commit;
