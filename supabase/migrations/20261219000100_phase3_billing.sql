-- =============================================================================
-- Phase 3: billing (owned by services/billing). Schema `billing`, role `billing_service`.
-- Razorpay orders/payments, coupons, webhook inbox, GST invoices with gapless per-FY numbering.
--
-- Rules:
--   * Money is integer paise. List prices are GST-exclusive; 18% GST is added on the taxable value.
--   * Intra-state supply (buyer state = seller state, or buyer state unknown): CGST 9% + SGST 9%.
--     Inter-state: IGST 18%. Arithmetic is enforced by CHECK constraints, not just app code.
--   * Fulfillment is ONE function, billing.mark_order_paid(), in ONE transaction: payment row, order
--     status, coupon redemption, invoice number + snapshot, enrollment, receipt email (outbox), audit.
--     Row lock on the order makes it idempotent and race-free (webhook vs client callback).
--   * Not exposed through PostgREST; clients never touch billing.* (no anon/authenticated grants).
--   * Cross-service seams are SECURITY DEFINER functions owned by the data owner (public.billing_*).
-- Idempotent.
-- =============================================================================

create schema if not exists billing;
revoke all on schema billing from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'billing_service') then
    create role billing_service nologin;
  end if;
end$$;
grant usage on schema billing to billing_service;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists billing.coupons (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
  description      text check (char_length(description) <= 200),
  kind             text not null check (kind in ('percent', 'flat')),
  percent_off      int check (percent_off between 1 and 100),
  amount_off_paise bigint check (amount_off_paise > 0),
  course_id        uuid,                                     -- null = any course (lms-owned id, no cross-schema FK)
  max_redemptions  int check (max_redemptions > 0),          -- null = unlimited
  per_user_limit   int not null default 1 check (per_user_limit > 0),
  starts_at        timestamptz,
  ends_at          timestamptz,
  active           boolean not null default true,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check ((kind = 'percent' and percent_off is not null and amount_off_paise is null)
      or (kind = 'flat' and amount_off_paise is not null and percent_off is null)),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table if not exists billing.orders (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null,
  course_id          uuid not null,
  course_title       text not null,
  status             text not null default 'created' check (status in ('created', 'paid', 'failed', 'cancelled')),
  currency           text not null default 'INR' check (currency = 'INR'),
  list_paise         bigint not null check (list_paise >= 0),
  discount_paise     bigint not null default 0 check (discount_paise >= 0),
  taxable_paise      bigint not null check (taxable_paise >= 0),
  gst_rate_bp        int not null default 1800 check (gst_rate_bp between 0 and 2800),  -- basis points
  cgst_paise         bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise         bigint not null default 0 check (sgst_paise >= 0),
  igst_paise         bigint not null default 0 check (igst_paise >= 0),
  total_paise        bigint not null check (total_paise >= 0),
  supply_type        text not null check (supply_type in ('intra', 'inter')),
  place_of_supply    text not null check (place_of_supply ~ '^[0-9]{2}$'),
  coupon_id          uuid references billing.coupons(id),
  coupon_code        text,
  buyer              jsonb not null,     -- snapshot: name, email, phone, state_code, gstin
  idempotency_key    text not null check (char_length(idempotency_key) between 8 and 128),
  razorpay_order_id  text unique,
  created_at         timestamptz not null default now(),
  paid_at            timestamptz,
  unique (user_id, idempotency_key),
  check (taxable_paise = list_paise - discount_paise),
  check (total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise),
  check ((supply_type = 'intra' and igst_paise = 0 and cgst_paise = sgst_paise)
      or (supply_type = 'inter' and cgst_paise = 0 and sgst_paise = 0)),
  check ((status = 'paid') = (paid_at is not null))
);
create index if not exists orders_user_idx on billing.orders (user_id, created_at desc);
create index if not exists orders_status_idx on billing.orders (status, created_at desc);
create index if not exists orders_coupon_idx on billing.orders (coupon_id) where coupon_id is not null;

create table if not exists billing.payments (
  id            text primary key check (id ~ '^pay_[A-Za-z0-9]+$'),   -- Razorpay payment id
  order_id      uuid not null references billing.orders(id),
  status        text not null,           -- created | authorized | captured | failed | refunded
  method        text,                    -- upi | card | netbanking | wallet | emi ...
  amount_paise  bigint not null check (amount_paise >= 0),
  error_code    text,
  error_reason  text,
  raw           jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists payments_order_idx on billing.payments (order_id);

-- Webhook inbox: dedupe on Razorpay's x-razorpay-event-id; keeps the raw (verified) payload for replay/audit.
create table if not exists billing.webhook_events (
  event_id      text primary key check (char_length(event_id) between 1 and 128),
  event         text not null,
  payload       jsonb not null,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  attempts      int not null default 1,
  result        text,
  last_error    text
);
create index if not exists webhook_events_unprocessed_idx on billing.webhook_events (received_at) where processed_at is null;

create table if not exists billing.coupon_redemptions (
  order_id     uuid primary key references billing.orders(id),
  coupon_id    uuid not null references billing.coupons(id),
  user_id      uuid not null,
  redeemed_at  timestamptz not null default now()
);
create index if not exists coupon_redemptions_coupon_user_idx on billing.coupon_redemptions (coupon_id, user_id);

-- Gapless per financial year (Apr-Mar, Asia/Kolkata). Row lock on the FY row serialises issuers.
create table if not exists billing.invoice_sequences (
  fy          text primary key check (fy ~ '^[0-9]{4}$'),   -- '2627' = FY 2026-27
  last_value  int not null default 0
);

create table if not exists billing.invoices (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null unique references billing.orders(id),
  user_id          uuid not null,
  number           text not null unique check (char_length(number) <= 16 and number ~ '^[A-Za-z0-9/-]+$'),
  fy               text not null,
  seq              int not null,
  issued_at        timestamptz not null default now(),
  seller           jsonb not null,     -- legal name, GSTIN, state code, address (snapshot)
  buyer            jsonb not null,
  sac_code         text not null,
  description      text not null,
  supply_type      text not null,
  place_of_supply  text not null,
  taxable_paise    bigint not null,
  discount_paise   bigint not null,
  list_paise       bigint not null,
  gst_rate_bp      int not null,
  cgst_paise       bigint not null,
  sgst_paise       bigint not null,
  igst_paise       bigint not null,
  total_paise      bigint not null,
  payment_id       text,
  payment_method   text,
  unique (fy, seq)
);
create index if not exists invoices_user_idx on billing.invoices (user_id, issued_at desc);

-- No UPDATE/DELETE on issued invoices (GST: corrections are credit notes, a later phase).
create or replace function billing.invoices_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'invoices are immutable; issue a credit note' using errcode = '42501';
end$$;
drop trigger if exists invoices_immutable on billing.invoices;
create trigger invoices_immutable before update or delete on billing.invoices
  for each row execute function billing.invoices_immutable();

-- RLS on, no client policies: only the owner (migrations) and billing_service.
alter table billing.coupons            enable row level security;
alter table billing.orders             enable row level security;
alter table billing.payments           enable row level security;
alter table billing.webhook_events     enable row level security;
alter table billing.coupon_redemptions enable row level security;
alter table billing.invoice_sequences  enable row level security;
alter table billing.invoices           enable row level security;
revoke all on all tables in schema billing from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['coupons','orders','payments','webhook_events','coupon_redemptions','invoice_sequences','invoices'] loop
    execute format('drop policy if exists %I on billing.%I', t || '_service_all', t);
    execute format('create policy %I on billing.%I for all to billing_service using (true) with check (true)', t || '_service_all', t);
  end loop;
end$$;
grant select, insert, update on billing.coupons, billing.orders, billing.payments, billing.webhook_events to billing_service;
grant select on billing.coupon_redemptions, billing.invoices, billing.invoice_sequences to billing_service;
-- invoices / redemptions / sequences are written only by billing.mark_order_paid() (definer).

-- ---------------------------------------------------------------------------
-- Seams owned by identity / LMS, callable by billing_service only
-- ---------------------------------------------------------------------------
create or replace function public.billing_buyer(_uid uuid)
returns table (id uuid, email text, full_name text, phone_e164 text, state_code text, gstin text, is_suspended boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.email::text, p.full_name, p.phone_e164, p.state_code, p.gstin, p.is_suspended
    from public.profiles p where p.id = _uid;
$$;

create or replace function public.billing_course(_course_id uuid)
returns table (id uuid, slug text, title text, price_paise bigint, published boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.slug::text, c.title, c.price_paise, c.status = 'published' from public.courses c where c.id = _course_id;
$$;

create or replace function public.billing_is_enrolled(_uid uuid, _course_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.enrollments where user_id = _uid and course_id = _course_id);
$$;

create or replace function public.billing_is_admin(_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_role('admin'::public.app_role, _uid);
$$;

-- Paid enrollment. Keeps an existing enrollment (free/admin) as is. Returns true if newly enrolled.
create or replace function public.grant_purchase_enrollment(_uid uuid, _course_id uuid, _order_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare _n int;
begin
  insert into public.enrollments (user_id, course_id, source) values (_uid, _course_id, 'purchase')
    on conflict (user_id, course_id) do nothing;
  get diagnostics _n = row_count;
  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
    values (_uid, case when _n = 1 then 'course.purchased' else 'course.purchased_duplicate' end, 'course', _course_id::text,
            jsonb_build_object('order_id', _order_id));
  return _n = 1;
end$$;

revoke execute on function public.billing_buyer(uuid), public.billing_course(uuid), public.billing_is_enrolled(uuid, uuid),
  public.billing_is_admin(uuid), public.grant_purchase_enrollment(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.billing_buyer(uuid), public.billing_course(uuid), public.billing_is_enrolled(uuid, uuid),
  public.billing_is_admin(uuid) to billing_service;
-- grant_purchase_enrollment is called only from billing.mark_order_paid (definer), never directly.

-- ---------------------------------------------------------------------------
-- Fulfillment (the only way an order becomes paid)
-- ---------------------------------------------------------------------------
create or replace function billing.financial_year(_at timestamptz default now())
returns text language sql immutable set search_path = '' as $$
  -- FY starts 1 April (IST). '2627' = 2026-27.
  select case when extract(month from (_at at time zone 'Asia/Kolkata')) >= 4
              then to_char(_at at time zone 'Asia/Kolkata', 'YY') || to_char((_at at time zone 'Asia/Kolkata') + interval '1 year', 'YY')
              else to_char((_at at time zone 'Asia/Kolkata') - interval '1 year', 'YY') || to_char(_at at time zone 'Asia/Kolkata', 'YY') end;
$$;

/**
 * Marks an order paid exactly once. Safe to call any number of times, concurrently, from the webhook
 * and from the checkout callback. Returns newly_paid = false on replays.
 *  _payment: {id, amount, currency, method, status, ...} from Razorpay (status must be 'captured'),
 *            or null for a zero-total order (100% coupon).
 *  _seller:  {legal_name, gstin, state_code, address, invoice_prefix, sac_code} from billing config.
 */
create or replace function billing.mark_order_paid(_order_id uuid, _payment jsonb, _seller jsonb)
returns table (order_id uuid, newly_paid boolean, invoice_id uuid, invoice_number text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  _o billing.orders;
  _fy text;
  _seq int;
  _prefix text := upper(coalesce(nullif(_seller->>'invoice_prefix', ''), 'AIA'));
  _inv_id uuid;
  _inv_no text;
  _pay_id text := _payment->>'id';
begin
  select * into _o from billing.orders o where o.id = _order_id for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;

  if _payment is not null then
    if (_payment->>'amount')::bigint is distinct from _o.total_paise or coalesce(_payment->>'currency', 'INR') <> _o.currency then
      raise exception 'payment amount mismatch for order %', _o.id using errcode = '22023';
    end if;
    if _payment->>'status' <> 'captured' then
      raise exception 'payment % is not captured', _pay_id using errcode = '22023';
    end if;
    if _payment ? 'order_id' and _payment->>'order_id' is distinct from _o.razorpay_order_id then
      raise exception 'payment belongs to another order' using errcode = '22023';
    end if;
    insert into billing.payments (id, order_id, status, method, amount_paise, raw)
      values (_pay_id, _o.id, 'captured', _payment->>'method', (_payment->>'amount')::bigint, _payment)
      on conflict (id) do update set status = 'captured', method = excluded.method, raw = excluded.raw, updated_at = now()
      where billing.payments.order_id = excluded.order_id;
  elsif _o.total_paise <> 0 then
    raise exception 'payment required' using errcode = '22023';
  end if;

  if _o.status = 'paid' then
    -- Replay, or a second captured payment on the same order (Razorpay order = one successful payment, so
    -- this is a replay in practice). Return the existing result.
    select i.id, i.number into _inv_id, _inv_no from billing.invoices i where i.order_id = _o.id;
    return query select _o.id, false, _inv_id, _inv_no;
    return;
  end if;

  update billing.orders set status = 'paid', paid_at = now() where id = _o.id;

  if _o.coupon_id is not null then
    insert into billing.coupon_redemptions (order_id, coupon_id, user_id) values (_o.id, _o.coupon_id, _o.user_id)
      on conflict do nothing;
  end if;

  if _o.total_paise > 0 then
    _fy := billing.financial_year(now());
    insert into billing.invoice_sequences as s (fy, last_value) values (_fy, 1)
      on conflict (fy) do update set last_value = s.last_value + 1
      returning last_value into _seq;
    _inv_no := left(_prefix, 4) || '/' || _fy || '/' || lpad(_seq::text, 6, '0');
    insert into billing.invoices (order_id, user_id, number, fy, seq, seller, buyer, sac_code, description,
                                  supply_type, place_of_supply, list_paise, discount_paise, taxable_paise, gst_rate_bp,
                                  cgst_paise, sgst_paise, igst_paise, total_paise, payment_id, payment_method)
      values (_o.id, _o.user_id, _inv_no, _fy, _seq, _seller - 'invoice_prefix' - 'sac_code', _o.buyer,
              coalesce(nullif(_seller->>'sac_code', ''), '999293'), 'Online course: ' || _o.course_title,
              _o.supply_type, _o.place_of_supply, _o.list_paise, _o.discount_paise, _o.taxable_paise, _o.gst_rate_bp,
              _o.cgst_paise, _o.sgst_paise, _o.igst_paise, _o.total_paise, _pay_id, _payment->>'method')
      returning id into _inv_id;
  end if;

  perform public.grant_purchase_enrollment(_o.user_id, _o.course_id, _o.id);

  perform notify.enqueue('purchase:' || _o.id::text, 'billing.order_paid.v1', 'email', _o.buyer->>'email', 'purchase_receipt',
    jsonb_build_object('fullName', _o.buyer->>'name', 'courseTitle', _o.course_title, 'courseId', _o.course_id,
                       'totalPaise', _o.total_paise, 'invoiceNumber', _inv_no, 'orderId', _o.id));

  return query select _o.id, true, _inv_id, _inv_no;
end$$;

revoke execute on function billing.mark_order_paid(uuid, jsonb, jsonb), billing.financial_year(timestamptz)
  from public, anon, authenticated;
grant execute on function billing.mark_order_paid(uuid, jsonb, jsonb), billing.financial_year(timestamptz) to billing_service;

drop trigger if exists coupons_touch on billing.coupons;
create trigger coupons_touch before update on billing.coupons for each row execute function public.touch_updated_at();
