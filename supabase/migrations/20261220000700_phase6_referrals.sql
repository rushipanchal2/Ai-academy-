-- =============================================================================
-- Phase 6: referrals, affiliate commissions, wallet, withdrawals, payout approvals. Schema `referrals`.
--
-- Rules:
--   * Every signed-in user gets a referral code (lazily, on first visit to /referrals). Users with the `affiliate`
--     role earn the affiliate rate and may pick a vanity code; everyone else earns the referral rate. A per-account
--     rate override exists for negotiated deals. Rates and windows live in referrals.settings (admin-editable).
--   * Attribution is first-touch and per *user*, not per order: a visitor lands on /r/<code> (click row, cookie),
--     signs in, and the web binds them once (public.referral_attribute). Binding is refused for self-referral,
--     2-cycles (A->B->A), inactive codes and existing paying customers. It lasts settings.attribution_days.
--   * Commission is accrued ONLY when billing marks an order paid (billing.mark_order_paid is the sole writer of
--     status = 'paid', and it runs only after Razorpay HMAC + captured-amount checks). An AFTER trigger on
--     billing.orders calls referrals.accrue_for_order() in the SAME transaction; unique(order_id) makes it
--     idempotent. A bug here must never block a payment: the call runs in a subtransaction and failures land in
--     referrals.accrual_failures for an admin re-run (also idempotent). Billing code is unchanged.
--   * Base = taxable value (GST-exclusive, after coupon). amount = floor(base * rate_bp / 10000), CHECK-enforced.
--   * Money moves only through an append-only ledger (unique (kind, ref_id) = idempotency). Balances are sums:
--     available = entries effective by now, pending = entries effective later (commissions are held for
--     settings.hold_days so refunds/chargebacks can be reversed before payout). A withdrawal debits at request time;
--     reject/cancel/failure credits it back. The account row lock serialises withdrawals (no overdraw).
--   * TDS (Income-tax Act 2025 s.393, ex-194H): deducted at payout, on the FY's cumulative gross once it exceeds
--     settings.tds_threshold_paise (catch-up on the earlier part), at tds_rate_bp with PAN, tds_no_pan_rate_bp
--     without. Defaults (2% / 20% / Rs 20,000) are configuration, to be confirmed with the CA.
--   * Withdrawals are Razorpay-Payouts-ready (reference_id, X-Payout-Idempotency key, mode, fund account columns)
--     but paid manually for now: admin approves (not their own), pays, records the UTR. Every step is audited.
--   * user_id / order_id / course_id are identity / billing / LMS ids: no cross-schema FKs (same seam rule).
-- Idempotent.
-- =============================================================================

create schema if not exists referrals;
revoke all on schema referrals from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists referrals.settings (
  id                    boolean primary key default true check (id),
  referral_rate_bp      int not null default 1000 check (referral_rate_bp between 0 and 5000),
  affiliate_rate_bp     int not null default 2000 check (affiliate_rate_bp between 0 and 5000),
  attribution_days      int not null default 90 check (attribution_days between 1 and 730),
  hold_days             int not null default 30 check (hold_days between 0 and 180),
  min_withdrawal_paise  bigint not null default 50000 check (min_withdrawal_paise >= 100),
  tds_rate_bp           int not null default 200 check (tds_rate_bp between 0 and 3000),
  tds_no_pan_rate_bp    int not null default 2000 check (tds_no_pan_rate_bp between 0 and 3000),
  tds_threshold_paise   bigint not null default 2000000 check (tds_threshold_paise >= 0),
  updated_at            timestamptz not null default now(),
  updated_by            uuid
);
insert into referrals.settings (id) values (true) on conflict (id) do nothing;

create table if not exists referrals.accounts (
  user_id                   uuid primary key,
  code                      text not null unique check (code ~ '^[A-Z0-9]{4,16}$'),
  status                    text not null default 'active' check (status in ('active', 'suspended')),
  status_reason             text check (char_length(status_reason) <= 500),
  rate_bp                   int check (rate_bp between 0 and 5000),          -- null = program default
  payout_method             text check (payout_method in ('upi', 'bank')),
  upi_vpa                   text check (upi_vpa ~ '^[A-Za-z0-9._-]{2,128}@[A-Za-z][A-Za-z0-9]{1,63}$'),
  bank_account_name         text check (char_length(bank_account_name) between 2 and 120),
  bank_ifsc                 text check (bank_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  bank_account_number       text check (bank_account_number ~ '^[0-9]{9,18}$'),
  pan                       text check (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  razorpay_contact_id       text check (razorpay_contact_id ~ '^cont_[A-Za-z0-9]+$'),       -- RazorpayX, later
  razorpay_fund_account_id  text check (razorpay_fund_account_id ~ '^fa_[A-Za-z0-9]+$'),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  check (payout_method is null
      or (payout_method = 'upi' and upi_vpa is not null)
      or (payout_method = 'bank' and bank_account_name is not null and bank_ifsc is not null and bank_account_number is not null))
);

create table if not exists referrals.clicks (
  id                uuid primary key default gen_random_uuid(),
  referrer_user_id  uuid not null,
  code              text not null,
  landing_path      text check (char_length(landing_path) <= 300),
  visitor_hash      text check (visitor_hash ~ '^[0-9a-f]{64}$'),   -- sha256(ip|ua|day): dedupe, not identity
  created_at        timestamptz not null default now()
);
create index if not exists clicks_referrer_idx on referrals.clicks (referrer_user_id, created_at desc);
create index if not exists clicks_visitor_idx on referrals.clicks (visitor_hash, created_at desc) where visitor_hash is not null;

create table if not exists referrals.attributions (
  referred_user_id  uuid primary key,              -- first touch wins: one referrer per user, ever
  referrer_user_id  uuid not null,
  code              text not null,
  click_id          uuid references referrals.clicks(id),
  source            text not null check (source in ('link', 'code')),
  attributed_at     timestamptz not null default now(),
  expires_at        timestamptz not null,
  check (referred_user_id <> referrer_user_id),
  check (expires_at > attributed_at)
);
create index if not exists attributions_referrer_idx on referrals.attributions (referrer_user_id, attributed_at desc);
create index if not exists attributions_click_idx on referrals.attributions (click_id) where click_id is not null;

create table if not exists referrals.commissions (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null unique,          -- billing order: one commission per order, ever
  referrer_user_id  uuid not null,
  referred_user_id  uuid not null,
  course_id         uuid not null,
  course_title      text not null,
  program           text not null check (program in ('referral', 'affiliate')),
  base_paise        bigint not null check (base_paise > 0),          -- taxable value, GST-exclusive
  rate_bp           int not null check (rate_bp between 0 and 5000),
  amount_paise      bigint not null check (amount_paise >= 0),
  order_paid_at     timestamptz not null,
  available_at      timestamptz not null,
  created_at        timestamptz not null default now(),
  reversed_at       timestamptz,
  reversed_reason   text check (char_length(reversed_reason) between 3 and 500),
  reversed_by       uuid,
  check (amount_paise = (base_paise * rate_bp) / 10000),
  check (available_at >= order_paid_at),
  check ((reversed_at is null) = (reversed_reason is null)),
  check (referrer_user_id <> referred_user_id)
);
create index if not exists commissions_referrer_idx on referrals.commissions (referrer_user_id, created_at desc);

create table if not exists referrals.withdrawals (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null,
  idempotency_key         text not null check (char_length(idempotency_key) between 8 and 128),
  amount_paise            bigint not null check (amount_paise > 0),      -- gross, debited from the wallet
  tds_rate_bp             int not null check (tds_rate_bp between 0 and 3000),
  tds_paise               bigint not null check (tds_paise >= 0),
  net_paise               bigint not null check (net_paise > 0),        -- what is sent
  fy                      text not null check (fy ~ '^[0-9]{4}$'),
  pan_provided            boolean not null,
  method                  text not null check (method in ('upi', 'bank')),
  destination             jsonb not null,                               -- snapshot of payout details at request
  status                  text not null default 'requested'
                          check (status in ('requested', 'approved', 'processing', 'paid', 'rejected', 'cancelled', 'failed')),
  requested_at            timestamptz not null default now(),
  decided_at              timestamptz,
  decided_by              uuid,
  decision_note           text check (char_length(decision_note) <= 500),
  paid_at                 timestamptz,
  utr                     text check (utr ~ '^[A-Za-z0-9]{6,40}$'),
  -- Razorpay Payouts fields (POST /v1/payouts): reference_id <= 40 chars, X-Payout-Idempotency header, mode, purpose.
  payout_reference        text not null unique check (char_length(payout_reference) <= 40),
  payout_idempotency_key  uuid not null unique default gen_random_uuid(),
  payout_mode             text not null check (payout_mode in ('UPI', 'IMPS', 'NEFT', 'RTGS')),
  payout_purpose          text not null default 'payout',
  razorpay_payout_id      text unique check (razorpay_payout_id ~ '^pout_[A-Za-z0-9]+$'),
  unique (user_id, idempotency_key),
  check (net_paise = amount_paise - tds_paise),
  check ((status = 'paid') = (paid_at is not null)),
  check (status <> 'paid' or utr is not null or razorpay_payout_id is not null),
  check (status in ('requested', 'cancelled') or decided_at is not null)
);
-- One open withdrawal per user keeps the approval queue and the TDS maths simple.
create unique index if not exists withdrawals_one_open_uq on referrals.withdrawals (user_id)
  where status in ('requested', 'approved', 'processing');
create index if not exists withdrawals_status_idx on referrals.withdrawals (status, requested_at);
create index if not exists withdrawals_user_fy_idx on referrals.withdrawals (user_id, fy);

-- The wallet. Append-only; (kind, ref_id) unique = every money movement happens at most once.
create table if not exists referrals.ledger (
  id            bigint generated always as identity primary key,
  user_id       uuid not null,
  kind          text not null check (kind in ('commission', 'commission_reversal', 'withdrawal', 'withdrawal_release')),
  ref_id        uuid not null,                   -- commission id or withdrawal id
  amount_paise  bigint not null check (amount_paise <> 0),
  effective_at  timestamptz not null,            -- commissions: paid_at + hold; everything else: now
  created_at    timestamptz not null default now(),
  unique (kind, ref_id),
  check ((kind in ('commission', 'withdrawal_release')) = (amount_paise > 0))
);
create index if not exists ledger_user_idx on referrals.ledger (user_id, effective_at);

-- Accrual errors never roll back a payment; they are parked here for an admin re-run.
create table if not exists referrals.accrual_failures (
  order_id     uuid primary key,
  error        text not null,
  failed_at    timestamptz not null default now(),
  resolved_at  timestamptz
);

create or replace function referrals.ledger_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'the referral ledger is append-only' using errcode = '42501';
end$$;
drop trigger if exists ledger_immutable on referrals.ledger;
create trigger ledger_immutable before update or delete on referrals.ledger
  for each row execute function referrals.ledger_immutable();

-- Commissions: only the reversal columns may change; never deleted.
create or replace function referrals.commissions_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'commissions cannot be deleted; reverse instead' using errcode = '42501'; end if;
  if (new.id, new.order_id, new.referrer_user_id, new.referred_user_id, new.course_id, new.program, new.base_paise,
      new.rate_bp, new.amount_paise, new.order_paid_at, new.available_at, new.created_at)
     is distinct from
     (old.id, old.order_id, old.referrer_user_id, old.referred_user_id, old.course_id, old.program, old.base_paise,
      old.rate_bp, old.amount_paise, old.order_paid_at, old.available_at, old.created_at)
     or (old.reversed_at is not null and new.reversed_at is distinct from old.reversed_at) then
    raise exception 'commissions are immutable' using errcode = '42501';
  end if;
  return new;
end$$;
drop trigger if exists commissions_guard on referrals.commissions;
create trigger commissions_guard before update or delete on referrals.commissions
  for each row execute function referrals.commissions_guard();

drop trigger if exists accounts_touch on referrals.accounts;
create trigger accounts_touch before update on referrals.accounts for each row execute function public.touch_updated_at();

-- Clients never touch referrals.* directly: RLS on, no policies, no grants. Access is through the RPCs below.
alter table referrals.settings         enable row level security;
alter table referrals.accounts         enable row level security;
alter table referrals.clicks           enable row level security;
alter table referrals.attributions     enable row level security;
alter table referrals.commissions      enable row level security;
alter table referrals.withdrawals      enable row level security;
alter table referrals.ledger           enable row level security;
alter table referrals.accrual_failures enable row level security;
revoke all on all tables in schema referrals from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers (definer; not executable by clients)
-- ---------------------------------------------------------------------------

-- 8 chars of Crockford base32 (no I, L, O, U) from the random bytes of a v4 UUID: 40 bits.
create or replace function referrals.new_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  _b bytea := uuid_send(gen_random_uuid());
  _abc constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  _s text := '';
  _i int;
begin
  foreach _i in array array[0, 1, 2, 3, 4, 5, 9, 10] loop
    _s := _s || substr(_abc, (get_byte(_b, _i) % 32) + 1, 1);
  end loop;
  return _s;
end$$;

create or replace function referrals.ensure_account(_uid uuid)
returns referrals.accounts language plpgsql security definer set search_path = '' as $$
declare _a referrals.accounts; _try int := 0;
begin
  select * into _a from referrals.accounts where user_id = _uid;
  while _a.user_id is null loop
    _try := _try + 1;
    begin
      insert into referrals.accounts (user_id, code) values (_uid, referrals.new_code())
        on conflict (user_id) do nothing;
    exception when unique_violation then
      if _try >= 5 then raise; end if;   -- code collision (2^-40 each); retry with a fresh code
    end;
    select * into _a from referrals.accounts where user_id = _uid;
  end loop;
  return _a;
end$$;

create or replace function referrals.settings_row()
returns referrals.settings language sql stable security definer set search_path = '' as $$
  select * from referrals.settings where id;
$$;

create or replace function referrals.balance(_uid uuid)
returns table (available_paise bigint, pending_paise bigint)
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount_paise) filter (where effective_at <= now()), 0)::bigint,
         coalesce(sum(amount_paise) filter (where effective_at > now()), 0)::bigint
    from referrals.ledger where user_id = _uid;
$$;

-- "9876543210" -> "••••3210"
create or replace function referrals.mask(_s text, _keep int default 4)
returns text language sql immutable set search_path = '' as $$
  select case when _s is null then null else repeat('•', greatest(char_length(_s) - _keep, 0)) || right(_s, _keep) end
$$;

create or replace function referrals.program_of(_uid uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when public.has_role('affiliate'::public.app_role, _uid) then 'affiliate' else 'referral' end
$$;

create or replace function referrals.withdrawal_view(_w referrals.withdrawals, _full boolean default false)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', _w.id, 'status', _w.status, 'amount_paise', _w.amount_paise, 'tds_rate_bp', _w.tds_rate_bp,
    'tds_paise', _w.tds_paise, 'net_paise', _w.net_paise, 'fy', _w.fy, 'pan_provided', _w.pan_provided,
    'method', _w.method, 'requested_at', _w.requested_at, 'decided_at', _w.decided_at, 'decision_note', _w.decision_note,
    'paid_at', _w.paid_at, 'utr', _w.utr, 'payout_reference', _w.payout_reference, 'payout_mode', _w.payout_mode,
    'destination', case when _full then _w.destination
                        else _w.destination - 'bank_account_number'
                             || case when _w.destination ? 'bank_account_number'
                                     then jsonb_build_object('bank_account_last4', right(_w.destination->>'bank_account_number', 4))
                                     else '{}'::jsonb end end)
$$;

-- Notify the account owner by email (outbox; same transaction).
create or replace function referrals.notify_payout(_w referrals.withdrawals)
returns void language plpgsql security definer set search_path = '' as $$
declare _p record;
begin
  select email, full_name into _p from public.profiles where id = _w.user_id;
  if _p.email is null then return; end if;
  perform notify.enqueue('payout:' || _w.id::text || ':' || _w.status, 'referrals.withdrawal_' || _w.status || '.v1', 'email',
    _p.email::text, 'payout_update',
    jsonb_build_object('fullName', _p.full_name, 'status', _w.status, 'amountPaise', _w.amount_paise,
                       'tdsPaise', _w.tds_paise, 'netPaise', _w.net_paise, 'utr', _w.utr, 'note', _w.decision_note));
end$$;

/**
 * Accrues the commission for a paid order, exactly once. Safe to call any number of times, concurrently.
 * Returns one of: accrued | duplicate | not_paid | unattributed | outside_window | referrer_inactive | zero_value.
 */
create or replace function referrals.accrue_for_order(_order_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  _o billing.orders;
  _a referrals.attributions;
  _acc referrals.accounts;
  _s referrals.settings := referrals.settings_row();
  _program text; _rate int; _amount bigint; _cid uuid; _avail timestamptz; _p record;
begin
  select * into _o from billing.orders where id = _order_id;
  if _o.id is null or _o.status <> 'paid' then return 'not_paid'; end if;
  if exists (select 1 from referrals.commissions where order_id = _o.id) then return 'duplicate'; end if;

  select * into _a from referrals.attributions where referred_user_id = _o.user_id;
  if _a.referred_user_id is null then return 'unattributed'; end if;
  if _o.paid_at < _a.attributed_at or _o.paid_at > _a.expires_at then return 'outside_window'; end if;

  select * into _acc from referrals.accounts where user_id = _a.referrer_user_id;
  if _acc.user_id is null or _acc.status <> 'active'
     or exists (select 1 from public.profiles where id = _acc.user_id and is_suspended) then
    return 'referrer_inactive';
  end if;
  if _o.taxable_paise <= 0 then return 'zero_value'; end if;

  _program := referrals.program_of(_acc.user_id);
  _rate := coalesce(_acc.rate_bp, case when _program = 'affiliate' then _s.affiliate_rate_bp else _s.referral_rate_bp end);
  _amount := (_o.taxable_paise * _rate) / 10000;
  _avail := _o.paid_at + make_interval(days => _s.hold_days);

  insert into referrals.commissions (order_id, referrer_user_id, referred_user_id, course_id, course_title, program,
                                     base_paise, rate_bp, amount_paise, order_paid_at, available_at)
  values (_o.id, _acc.user_id, _o.user_id, _o.course_id, _o.course_title, _program,
          _o.taxable_paise, _rate, _amount, _o.paid_at, _avail)
  on conflict (order_id) do nothing
  returning id into _cid;
  if _cid is null then return 'duplicate'; end if;

  if _amount > 0 then
    insert into referrals.ledger (user_id, kind, ref_id, amount_paise, effective_at)
      values (_acc.user_id, 'commission', _cid, _amount, _avail);
    select email, full_name into _p from public.profiles where id = _acc.user_id;
    if _p.email is not null then
      perform notify.enqueue('commission:' || _cid::text, 'referrals.commission_earned.v1', 'email', _p.email::text,
        'referral_commission', jsonb_build_object('fullName', _p.full_name, 'amountPaise', _amount,
          'courseTitle', _o.course_title, 'availableAt', _avail));
    end if;
  end if;
  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
    values (null, 'referral.commission_accrued', 'order', _o.id::text,
            jsonb_build_object('commission_id', _cid, 'referrer', _acc.user_id, 'amount_paise', _amount, 'rate_bp', _rate));
  return 'accrued';
end$$;

-- Reverses a commission (refund, chargeback, fraud). Idempotent. A reversal after payout drives the balance
-- negative (a clawback that future commissions repay); withdrawals are blocked until it is positive again.
create or replace function referrals.reverse_commission(_order_id uuid, _reason text, _actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _c referrals.commissions;
begin
  if char_length(btrim(coalesce(_reason, ''))) < 3 then raise exception 'a reason is required' using errcode = '23514'; end if;
  select * into _c from referrals.commissions where order_id = _order_id for update;
  if _c.id is null then raise exception 'no commission for this order' using errcode = 'P0002'; end if;
  if _c.reversed_at is not null then return jsonb_build_object('reversed', false, 'commission_id', _c.id); end if;
  update referrals.commissions set reversed_at = now(), reversed_reason = btrim(_reason), reversed_by = _actor where id = _c.id;
  if _c.amount_paise > 0 then
    insert into referrals.ledger (user_id, kind, ref_id, amount_paise, effective_at)
      values (_c.referrer_user_id, 'commission_reversal', _c.id, -_c.amount_paise, greatest(now(), _c.available_at))
      on conflict (kind, ref_id) do nothing;
  end if;
  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
    values (_actor, 'referral.commission_reversed', 'order', _order_id::text,
            jsonb_build_object('commission_id', _c.id, 'amount_paise', _c.amount_paise, 'reason', btrim(_reason)));
  return jsonb_build_object('reversed', true, 'commission_id', _c.id);
end$$;

-- In-transaction hook on billing fulfilment. Never raises: a referral bug must not fail a payment.
create or replace function referrals.on_order_paid()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    begin
      perform referrals.accrue_for_order(new.id);
    exception when others then
      insert into referrals.accrual_failures (order_id, error) values (new.id, left(sqlerrm, 500))
        on conflict (order_id) do update set error = excluded.error, failed_at = now(), resolved_at = null;
    end;
  end if;
  return null;
end$$;
drop trigger if exists orders_referral_commission on billing.orders;
create trigger orders_referral_commission after insert or update of status on billing.orders
  for each row execute function referrals.on_order_paid();

-- ---------------------------------------------------------------------------
-- Public (anon) RPC: click tracking for /r/<code>
-- ---------------------------------------------------------------------------

-- Returns {click_id, referrer} for an active code, null otherwise. Same visitor + code within 30 min = same click.
create or replace function public.referral_track_click(_code text, _path text default null, _visitor_hash text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  _c text := upper(btrim(coalesce(_code, '')));
  _acc referrals.accounts; _id uuid; _name text;
  _vh text := case when _visitor_hash ~ '^[0-9a-f]{64}$' then _visitor_hash end;
  _lp text := case when char_length(_path) <= 300 and _path ~ '^/[A-Za-z0-9/_.~%?=&-]*$' and _path !~ '^//' then _path end;
begin
  if _c !~ '^[A-Z0-9]{4,16}$' then return null; end if;
  select * into _acc from referrals.accounts where code = _c;
  if _acc.user_id is null or _acc.status <> 'active'
     or exists (select 1 from public.profiles where id = _acc.user_id and is_suspended) then
    return null;
  end if;
  if _vh is not null then
    select id into _id from referrals.clicks
     where visitor_hash = _vh and referrer_user_id = _acc.user_id and created_at > now() - interval '30 minutes'
     order by created_at desc limit 1;
  end if;
  if _id is null then
    insert into referrals.clicks (referrer_user_id, code, landing_path, visitor_hash)
      values (_acc.user_id, _c, _lp, _vh) returning id into _id;
  end if;
  select achievements.display_name(full_name, id) into _name from public.profiles where id = _acc.user_id;
  return jsonb_build_object('click_id', _id, 'code', _c, 'referrer', _name);
end$$;

-- ---------------------------------------------------------------------------
-- Learner / affiliate RPCs
-- ---------------------------------------------------------------------------

-- Binds the caller to a referrer, once. Returns a status string (never raises for business rejections, so the
-- sign-in path that calls it can ignore the result).
create or replace function public.referral_attribute(_code text, _click_id uuid default null, _source text default 'link')
returns text language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid();
  _c text := upper(btrim(coalesce(_code, '')));
  _acc referrals.accounts;
  _s referrals.settings := referrals.settings_row();
  _click uuid; _n int;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if _source not in ('link', 'code') then raise exception 'bad source' using errcode = '22023'; end if;
  if exists (select 1 from referrals.attributions where referred_user_id = _uid) then return 'already_attributed'; end if;
  if _c !~ '^[A-Z0-9]{4,16}$' then return 'unknown_code'; end if;
  select * into _acc from referrals.accounts where code = _c;
  if _acc.user_id is null then return 'unknown_code'; end if;
  if _acc.user_id = _uid then return 'self'; end if;
  if _acc.status <> 'active' or exists (select 1 from public.profiles where id = _acc.user_id and is_suspended) then
    return 'inactive';
  end if;
  if exists (select 1 from referrals.attributions where referred_user_id = _acc.user_id and referrer_user_id = _uid) then
    return 'cycle';
  end if;
  if exists (select 1 from billing.orders where user_id = _uid and status = 'paid' and total_paise > 0) then
    return 'existing_customer';
  end if;
  if _click_id is not null then
    select id into _click from referrals.clicks
     where id = _click_id and referrer_user_id = _acc.user_id and created_at > now() - interval '30 days';
  end if;
  insert into referrals.attributions (referred_user_id, referrer_user_id, code, click_id, source, expires_at)
    values (_uid, _acc.user_id, _c, _click, _source, now() + make_interval(days => _s.attribution_days))
    on conflict (referred_user_id) do nothing;
  get diagnostics _n = row_count;
  if _n = 0 then return 'already_attributed'; end if;
  perform public.write_audit('referral.attributed', 'user', _uid::text, null,
    jsonb_build_object('referrer', _acc.user_id, 'code', _c, 'source', _source, 'click_id', _click));
  return 'attributed';
end$$;

-- Everything /referrals needs in one round trip. Creates the caller's account (and code) on first call.
create or replace function public.referral_dashboard()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid();
  _acc referrals.accounts;
  _s referrals.settings := referrals.settings_row();
  _bal record; _fy text := billing.financial_year(now()); _program text;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  _acc := referrals.ensure_account(_uid);
  _program := referrals.program_of(_uid);
  select * into _bal from referrals.balance(_uid);
  return jsonb_build_object(
    'code', _acc.code, 'status', _acc.status, 'program', _program,
    'rate_bp', coalesce(_acc.rate_bp, case when _program = 'affiliate' then _s.affiliate_rate_bp else _s.referral_rate_bp end),
    'can_set_code', _program = 'affiliate' or public.has_role('admin'::public.app_role, _uid),
    'terms', jsonb_build_object('attribution_days', _s.attribution_days, 'hold_days', _s.hold_days,
                                'min_withdrawal_paise', _s.min_withdrawal_paise, 'tds_rate_bp', _s.tds_rate_bp,
                                'tds_no_pan_rate_bp', _s.tds_no_pan_rate_bp, 'tds_threshold_paise', _s.tds_threshold_paise),
    'balance', jsonb_build_object(
      'available_paise', _bal.available_paise, 'pending_paise', _bal.pending_paise,
      'in_flight_paise', (select coalesce(sum(amount_paise), 0) from referrals.withdrawals
                           where user_id = _uid and status in ('requested', 'approved', 'processing')),
      'paid_out_paise', (select coalesce(sum(net_paise), 0) from referrals.withdrawals where user_id = _uid and status = 'paid'),
      'lifetime_paise', (select coalesce(sum(amount_paise), 0) from referrals.commissions
                          where referrer_user_id = _uid and reversed_at is null)),
    'fy', jsonb_build_object('fy', _fy,
      'gross_paise', (select coalesce(sum(amount_paise), 0) from referrals.withdrawals
                       where user_id = _uid and fy = _fy and status not in ('rejected', 'cancelled', 'failed')),
      'tds_paise', (select coalesce(sum(tds_paise), 0) from referrals.withdrawals
                     where user_id = _uid and fy = _fy and status not in ('rejected', 'cancelled', 'failed'))),
    'stats', jsonb_build_object(
      'clicks', (select count(*) from referrals.clicks where referrer_user_id = _uid),
      'clicks_30d', (select count(*) from referrals.clicks where referrer_user_id = _uid and created_at > now() - interval '30 days'),
      'signups', (select count(*) from referrals.attributions where referrer_user_id = _uid),
      'customers', (select count(distinct referred_user_id) from referrals.commissions where referrer_user_id = _uid and reversed_at is null)),
    'payout', jsonb_build_object(
      'method', _acc.payout_method, 'upi_vpa', _acc.upi_vpa, 'bank_account_name', _acc.bank_account_name,
      'bank_ifsc', _acc.bank_ifsc, 'bank_account_last4', right(_acc.bank_account_number, 4),
      'pan_masked', referrals.mask(_acc.pan, 4), 'has_pan', _acc.pan is not null),
    'referred_by', (select jsonb_build_object('name', achievements.display_name(p.full_name, a.referrer_user_id),
                                              'code', a.code, 'attributed_at', a.attributed_at, 'expires_at', a.expires_at)
                      from referrals.attributions a join public.profiles p on p.id = a.referrer_user_id
                     where a.referred_user_id = _uid),
    'can_enter_code', not exists (select 1 from referrals.attributions where referred_user_id = _uid)
                      and not exists (select 1 from billing.orders where user_id = _uid and status = 'paid' and total_paise > 0),
    'commissions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'created_at', c.created_at, 'course_title', c.course_title,
               'buyer', achievements.display_name(p.full_name, c.referred_user_id), 'program', c.program,
               'base_paise', c.base_paise, 'rate_bp', c.rate_bp, 'amount_paise', c.amount_paise, 'available_at', c.available_at,
               'state', case when c.reversed_at is not null then 'reversed' when c.available_at > now() then 'pending' else 'available' end)
             order by c.created_at desc)
        from (select * from referrals.commissions where referrer_user_id = _uid order by created_at desc limit 50) c
        left join public.profiles p on p.id = c.referred_user_id), '[]'::jsonb),
    'withdrawals', coalesce((
      select jsonb_agg(referrals.withdrawal_view(w) order by w.requested_at desc)
        from (select * from referrals.withdrawals where user_id = _uid order by requested_at desc limit 50) w), '[]'::jsonb));
end$$;

-- Affiliates (and admins) may choose a vanity code. The old code stops working (links break): the UI says so.
create or replace function public.referral_set_code(_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _c text := upper(btrim(coalesce(_code, ''))); _old referrals.accounts;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if not (public.has_role('affiliate'::public.app_role, _uid) or public.has_role('admin'::public.app_role, _uid)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if _c !~ '^[A-Z0-9]{4,16}$' then raise exception 'invalid_code' using errcode = '23514'; end if;
  if _c in ('ADMIN', 'ACADEMY', 'AIACADEMY', 'SUPPORT', 'OFFICIAL', 'FREE', 'DISCOUNT', 'COUPON', 'REFUND', 'TEST') then
    raise exception 'code_reserved' using errcode = '23514';
  end if;
  _old := referrals.ensure_account(_uid);
  if _old.code = _c then return _c; end if;
  begin
    update referrals.accounts set code = _c where user_id = _uid;
  exception when unique_violation then
    raise exception 'code_taken' using errcode = '23505';
  end;
  perform public.write_audit('referral.code_changed', 'referral_account', _uid::text,
    jsonb_build_object('code', _old.code), jsonb_build_object('code', _c));
  return _c;
end$$;

-- Payout destination + PAN. Locked while a withdrawal is open (an account takeover must not redirect money in flight).
-- _pan null keeps the stored PAN.
create or replace function public.referral_set_payout(
  _method text, _upi_vpa text default null, _bank_account_name text default null, _bank_ifsc text default null,
  _bank_account_number text default null, _pan text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare _uid uuid := auth.uid(); _old referrals.accounts;
begin
  if _uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if _method not in ('upi', 'bank') then raise exception 'invalid_method' using errcode = '23514'; end if;
  _old := referrals.ensure_account(_uid);
  perform 1 from referrals.accounts where user_id = _uid for update;
  if exists (select 1 from referrals.withdrawals where user_id = _uid and status in ('requested', 'approved', 'processing')) then
    raise exception 'withdrawal_open' using errcode = '55000';
  end if;
  update referrals.accounts set
    payout_method = _method,
    upi_vpa = case when _method = 'upi' then lower(btrim(_upi_vpa)) end,
    bank_account_name = case when _method = 'bank' then btrim(_bank_account_name) end,
    bank_ifsc = case when _method = 'bank' then upper(btrim(_bank_ifsc)) end,
    bank_account_number = case when _method = 'bank' then btrim(_bank_account_number) end,
    pan = coalesce(upper(nullif(btrim(_pan), '')), pan),
    razorpay_fund_account_id = null          -- destination changed: any RazorpayX fund account is stale
  where user_id = _uid;
  perform public.write_audit('referral.payout_details_changed', 'referral_account', _uid::text,
    jsonb_build_object('method', _old.payout_method, 'upi_vpa', _old.upi_vpa, 'bank_ifsc', _old.bank_ifsc,
                       'bank_account_last4', right(_old.bank_account_number, 4), 'pan', referrals.mask(_old.pan)),
    jsonb_build_object('method', _method, 'upi_vpa', lower(btrim(_upi_vpa)), 'bank_ifsc', upper(btrim(_bank_ifsc)),
                       'bank_account_last4', right(btrim(_bank_account_number), 4),
                       'pan', referrals.mask(coalesce(upper(nullif(btrim(_pan), '')), _old.pan))));
end$$;

/**
 * Withdrawal request. Idempotent on (caller, _idempotency_key): a retry returns the same row. Debits the wallet
 * immediately under the account row lock, so concurrent requests cannot overdraw. TDS is computed on the FY's
 * cumulative gross (see header).
 */
create or replace function public.referral_request_withdrawal(_amount_paise bigint, _idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  _uid uuid := auth.uid();
  _acc referrals.accounts;
  _s referrals.settings := referrals.settings_row();
  _w referrals.withdrawals;
  _avail bigint; _fy text := billing.financial_year(now());
  _gross_before bigint; _tds_before bigint; _rate int; _tds bigint := 0; _id uuid := gen_random_uuid();
begin
  if _uid is null or exists (select 1 from public.profiles where id = _uid and is_suspended) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(coalesce(_idempotency_key, '')) not between 8 and 128 then
    raise exception 'bad idempotency key' using errcode = '22023';
  end if;
  select * into _w from referrals.withdrawals where user_id = _uid and idempotency_key = _idempotency_key;
  if _w.id is not null then return referrals.withdrawal_view(_w); end if;

  perform referrals.ensure_account(_uid);
  select * into _acc from referrals.accounts where user_id = _uid for update;
  -- re-check after the lock (a concurrent retry with the same key may have just committed)
  select * into _w from referrals.withdrawals where user_id = _uid and idempotency_key = _idempotency_key;
  if _w.id is not null then return referrals.withdrawal_view(_w); end if;

  if _acc.status <> 'active' then raise exception 'account_suspended' using errcode = '42501'; end if;
  if _acc.payout_method is null then raise exception 'payout_details_required' using errcode = '55000'; end if;
  if exists (select 1 from referrals.withdrawals where user_id = _uid and status in ('requested', 'approved', 'processing')) then
    raise exception 'withdrawal_open' using errcode = '55000';
  end if;
  if _amount_paise is null or _amount_paise < _s.min_withdrawal_paise then
    raise exception 'below_minimum' using errcode = '23514';
  end if;
  select available_paise into _avail from referrals.balance(_uid);
  if _amount_paise > _avail then raise exception 'insufficient_balance' using errcode = '23514'; end if;

  select coalesce(sum(amount_paise), 0), coalesce(sum(tds_paise), 0) into _gross_before, _tds_before
    from referrals.withdrawals where user_id = _uid and fy = _fy and status not in ('rejected', 'cancelled', 'failed');
  _rate := case when _acc.pan is not null then _s.tds_rate_bp else _s.tds_no_pan_rate_bp end;
  if _gross_before + _amount_paise > _s.tds_threshold_paise then
    _tds := greatest(0, round((_gross_before + _amount_paise) * _rate / 10000.0)::bigint - _tds_before);
    _tds := least(_tds, _amount_paise - 100);   -- always send at least Rs 1; any shortfall is caught up next time
  end if;

  insert into referrals.withdrawals (id, user_id, idempotency_key, amount_paise, tds_rate_bp, tds_paise, net_paise, fy,
                                     pan_provided, method, destination, payout_reference, payout_mode)
  values (_id, _uid, _idempotency_key, _amount_paise, case when _tds > 0 then _rate else 0 end, _tds, _amount_paise - _tds, _fy,
          _acc.pan is not null, _acc.payout_method,
          case when _acc.payout_method = 'upi' then jsonb_build_object('upi_vpa', _acc.upi_vpa)
               else jsonb_build_object('bank_account_name', _acc.bank_account_name, 'bank_ifsc', _acc.bank_ifsc,
                                       'bank_account_number', _acc.bank_account_number) end
            || jsonb_build_object('razorpay_fund_account_id', _acc.razorpay_fund_account_id),
          'AIA-WD-' || upper(left(replace(_id::text, '-', ''), 16)),
          case when _acc.payout_method = 'upi' then 'UPI' else 'IMPS' end)
  returning * into _w;
  insert into referrals.ledger (user_id, kind, ref_id, amount_paise, effective_at)
    values (_uid, 'withdrawal', _w.id, -_amount_paise, now());
  perform public.write_audit('referral.withdrawal_requested', 'withdrawal', _w.id::text, null,
    jsonb_build_object('amount_paise', _w.amount_paise, 'tds_paise', _w.tds_paise, 'net_paise', _w.net_paise, 'method', _w.method));
  return referrals.withdrawal_view(_w);
end$$;

create or replace function referrals.release_withdrawal(_w referrals.withdrawals)
returns void language sql security definer set search_path = '' as $$
  insert into referrals.ledger (user_id, kind, ref_id, amount_paise, effective_at)
    values (_w.user_id, 'withdrawal_release', _w.id, _w.amount_paise, now())
    on conflict (kind, ref_id) do nothing;
$$;

create or replace function public.referral_cancel_withdrawal(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare _w referrals.withdrawals;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into _w from referrals.withdrawals where id = _id and user_id = auth.uid() for update;
  if _w.id is null then raise exception 'withdrawal not found' using errcode = 'P0002'; end if;
  if _w.status = 'cancelled' then return; end if;
  if _w.status <> 'requested' then raise exception 'already_decided' using errcode = '55000'; end if;
  update referrals.withdrawals set status = 'cancelled' where id = _id returning * into _w;
  perform referrals.release_withdrawal(_w);
  perform public.write_audit('referral.withdrawal_cancelled', 'withdrawal', _id::text, null, jsonb_build_object('amount_paise', _w.amount_paise));
end$$;

-- ---------------------------------------------------------------------------
-- Admin RPCs (payout panel). All re-check the admin role; all writes audited.
-- ---------------------------------------------------------------------------
create or replace function referrals.require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role('admin'::public.app_role, auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
end$$;

create or replace function public.staff_referral_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare _s referrals.settings := referrals.settings_row(); _fy text := billing.financial_year(now());
begin
  perform referrals.require_admin();
  return jsonb_build_object(
    'settings', to_jsonb(_s) - 'id',
    'fy', _fy,
    'liability', jsonb_build_object(
      'available_paise', (select coalesce(sum(amount_paise), 0) from referrals.ledger where effective_at <= now()),
      'pending_paise', (select coalesce(sum(amount_paise), 0) from referrals.ledger where effective_at > now())),
    'queue', jsonb_build_object(
      'requested', (select count(*) from referrals.withdrawals where status = 'requested'),
      'approved', (select count(*) from referrals.withdrawals where status in ('approved', 'processing')),
      'open_net_paise', (select coalesce(sum(net_paise), 0) from referrals.withdrawals where status in ('requested', 'approved', 'processing'))),
    'paid_fy', jsonb_build_object(
      'gross_paise', (select coalesce(sum(amount_paise), 0) from referrals.withdrawals where status = 'paid' and fy = _fy),
      'net_paise', (select coalesce(sum(net_paise), 0) from referrals.withdrawals where status = 'paid' and fy = _fy),
      'tds_paise', (select coalesce(sum(tds_paise), 0) from referrals.withdrawals where status = 'paid' and fy = _fy)),
    -- TDS is deposited monthly and filed quarterly (Form 26Q / its 2025-Act successor): group by IST quarter of payment.
    'tds_by_quarter', coalesce((
      select jsonb_agg(jsonb_build_object('quarter', q, 'payees', payees, 'gross_paise', gross, 'tds_paise', tds) order by q)
        from (select 'Q' || ((extract(month from (paid_at at time zone 'Asia/Kolkata'))::int + 8) % 12 / 3 + 1) as q,
                     count(distinct user_id) as payees, sum(amount_paise) as gross, sum(tds_paise) as tds
                from referrals.withdrawals where status = 'paid' and fy = _fy group by 1) t), '[]'::jsonb),
    'commissions_30d', (select jsonb_build_object('count', count(*), 'amount_paise', coalesce(sum(amount_paise), 0))
                          from referrals.commissions where created_at > now() - interval '30 days' and reversed_at is null),
    'clicks_30d', (select count(*) from referrals.clicks where created_at > now() - interval '30 days'),
    'signups_30d', (select count(*) from referrals.attributions where attributed_at > now() - interval '30 days'),
    'failures', coalesce((select jsonb_agg(jsonb_build_object('order_id', order_id, 'error', error, 'failed_at', failed_at) order by failed_at desc)
                            from referrals.accrual_failures where resolved_at is null), '[]'::jsonb),
    'recent_commissions', coalesce((
      select jsonb_agg(jsonb_build_object('order_id', c.order_id, 'created_at', c.created_at, 'course_title', c.course_title,
               'referrer_email', p.email, 'program', c.program, 'base_paise', c.base_paise, 'rate_bp', c.rate_bp,
               'amount_paise', c.amount_paise, 'available_at', c.available_at, 'reversed', c.reversed_at is not null,
               'reversed_reason', c.reversed_reason) order by c.created_at desc)
        from (select * from referrals.commissions order by created_at desc limit 30) c
        left join public.profiles p on p.id = c.referrer_user_id), '[]'::jsonb));
end$$;

create or replace function public.staff_withdrawals(_status text default null, _limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform referrals.require_admin();
  return coalesce((
    select jsonb_agg(referrals.withdrawal_view(w, true)
             || jsonb_build_object('user_id', w.user_id, 'email', p.email, 'full_name', p.full_name,
                                   'pan_masked', referrals.mask(a.pan), 'account_status', a.status,
                                   'payout_idempotency_key', w.payout_idempotency_key, 'is_me', w.user_id = auth.uid())
             order by (w.status = 'requested') desc, (w.status in ('approved', 'processing')) desc, w.requested_at)
      from (select * from referrals.withdrawals
             where _status is null
                or (_status = 'open' and status in ('requested', 'approved', 'processing'))
                or status = _status
             order by requested_at desc
             limit least(greatest(coalesce(_limit, 100), 1), 500)) w
      left join public.profiles p on p.id = w.user_id
      left join referrals.accounts a on a.user_id = w.user_id), '[]'::jsonb);
end$$;

-- requested -> approved | rejected. Four-eyes: an admin cannot decide their own withdrawal. Idempotent per target.
create or replace function public.staff_withdrawal_decide(_id uuid, _approve boolean, _note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _w referrals.withdrawals; _target text := case when _approve then 'approved' else 'rejected' end;
begin
  perform referrals.require_admin();
  select * into _w from referrals.withdrawals where id = _id for update;
  if _w.id is null then raise exception 'withdrawal not found' using errcode = 'P0002'; end if;
  if _w.user_id = auth.uid() then raise exception 'cannot_decide_own' using errcode = '42501'; end if;
  if _w.status = _target then return referrals.withdrawal_view(_w, true); end if;
  if _w.status <> 'requested' then raise exception 'already_decided' using errcode = '55000'; end if;
  if not _approve and char_length(btrim(coalesce(_note, ''))) < 3 then
    raise exception 'a reason is required' using errcode = '23514';
  end if;
  if _approve and exists (select 1 from referrals.accounts where user_id = _w.user_id and status <> 'active') then
    raise exception 'account_suspended' using errcode = '55000';
  end if;
  update referrals.withdrawals
     set status = _target, decided_at = now(), decided_by = auth.uid(), decision_note = nullif(btrim(_note), '')
   where id = _id returning * into _w;
  if not _approve then perform referrals.release_withdrawal(_w); end if;
  perform public.write_audit('referral.withdrawal_' || _target, 'withdrawal', _id::text,
    jsonb_build_object('status', 'requested'), jsonb_build_object('status', _target, 'note', _w.decision_note, 'net_paise', _w.net_paise));
  perform referrals.notify_payout(_w);
  return referrals.withdrawal_view(_w, true);
end$$;

-- approved | processing -> paid, with the bank UTR (manual transfer) or the RazorpayX payout id.
create or replace function public.staff_withdrawal_mark_paid(_id uuid, _utr text default null, _razorpay_payout_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _w referrals.withdrawals; _u text := nullif(upper(btrim(coalesce(_utr, ''))), ''); _rp text := nullif(btrim(coalesce(_razorpay_payout_id, '')), '');
begin
  perform referrals.require_admin();
  if _u is null and _rp is null then raise exception 'utr_required' using errcode = '23514'; end if;
  select * into _w from referrals.withdrawals where id = _id for update;
  if _w.id is null then raise exception 'withdrawal not found' using errcode = 'P0002'; end if;
  if _w.user_id = auth.uid() then raise exception 'cannot_decide_own' using errcode = '42501'; end if;
  if _w.status = 'paid' then
    if _w.utr is not distinct from coalesce(_u, _w.utr) and _w.razorpay_payout_id is not distinct from coalesce(_rp, _w.razorpay_payout_id) then
      return referrals.withdrawal_view(_w, true);
    end if;
    raise exception 'already_paid' using errcode = '55000';
  end if;
  if _w.status not in ('approved', 'processing') then raise exception 'not_approved' using errcode = '55000'; end if;
  update referrals.withdrawals set status = 'paid', paid_at = now(), utr = _u, razorpay_payout_id = _rp
   where id = _id returning * into _w;
  perform public.write_audit('referral.withdrawal_paid', 'withdrawal', _id::text, null,
    jsonb_build_object('utr', _u, 'razorpay_payout_id', _rp, 'net_paise', _w.net_paise, 'tds_paise', _w.tds_paise));
  perform referrals.notify_payout(_w);
  return referrals.withdrawal_view(_w, true);
end$$;

-- approved | processing -> failed (bank bounce, wrong VPA): money returns to the wallet.
create or replace function public.staff_withdrawal_mark_failed(_id uuid, _note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _w referrals.withdrawals;
begin
  perform referrals.require_admin();
  if char_length(btrim(coalesce(_note, ''))) < 3 then raise exception 'a reason is required' using errcode = '23514'; end if;
  select * into _w from referrals.withdrawals where id = _id for update;
  if _w.id is null then raise exception 'withdrawal not found' using errcode = 'P0002'; end if;
  if _w.status = 'failed' then return referrals.withdrawal_view(_w, true); end if;
  if _w.status not in ('approved', 'processing') then raise exception 'not_approved' using errcode = '55000'; end if;
  update referrals.withdrawals set status = 'failed', decision_note = btrim(_note) where id = _id returning * into _w;
  perform referrals.release_withdrawal(_w);
  perform public.write_audit('referral.withdrawal_failed', 'withdrawal', _id::text, null, jsonb_build_object('note', btrim(_note)));
  perform referrals.notify_payout(_w);
  return referrals.withdrawal_view(_w, true);
end$$;

create or replace function public.staff_referral_accounts(_query text default null, _limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare _q text := nullif(btrim(_query), '');
begin
  perform referrals.require_admin();
  return coalesce((
    select jsonb_agg(x order by (x->>'lifetime_paise')::bigint desc, x->>'email') from (
      select jsonb_build_object(
               'user_id', a.user_id, 'email', p.email, 'full_name', p.full_name, 'code', a.code, 'status', a.status,
               'status_reason', a.status_reason, 'rate_bp', a.rate_bp, 'program', referrals.program_of(a.user_id),
               'payout_method', a.payout_method, 'has_pan', a.pan is not null,
               'signups', (select count(*) from referrals.attributions t where t.referrer_user_id = a.user_id),
               'lifetime_paise', (select coalesce(sum(amount_paise), 0) from referrals.commissions c
                                   where c.referrer_user_id = a.user_id and c.reversed_at is null),
               'available_paise', b.available_paise, 'pending_paise', b.pending_paise) as x
        from referrals.accounts a
        left join public.profiles p on p.id = a.user_id
        cross join lateral referrals.balance(a.user_id) b
       where _q is null or a.code = upper(_q) or p.email::text ilike '%' || _q || '%' or p.full_name ilike '%' || _q || '%'
       limit least(greatest(coalesce(_limit, 100), 1), 500)) s), '[]'::jsonb);
end$$;

create or replace function public.staff_referral_account_update(_user_id uuid, _status text, _rate_bp int default null, _reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare _old referrals.accounts;
begin
  perform referrals.require_admin();
  if _status not in ('active', 'suspended') then raise exception 'invalid status' using errcode = '23514'; end if;
  if _status = 'suspended' and char_length(btrim(coalesce(_reason, ''))) < 3 then
    raise exception 'a reason is required' using errcode = '23514';
  end if;
  select * into _old from referrals.accounts where user_id = _user_id for update;
  if _old.user_id is null then raise exception 'account not found' using errcode = 'P0002'; end if;
  update referrals.accounts
     set status = _status, rate_bp = _rate_bp, status_reason = case when _status = 'suspended' then btrim(_reason) end
   where user_id = _user_id;
  perform public.write_audit('referral.account_updated', 'referral_account', _user_id::text,
    jsonb_build_object('status', _old.status, 'rate_bp', _old.rate_bp),
    jsonb_build_object('status', _status, 'rate_bp', _rate_bp, 'reason', nullif(btrim(_reason), '')));
end$$;

-- Applies to commissions accrued after the change; existing rows keep their snapshot rate.
create or replace function public.staff_referral_settings_update(
  _referral_rate_bp int, _affiliate_rate_bp int, _attribution_days int, _hold_days int, _min_withdrawal_paise bigint,
  _tds_rate_bp int, _tds_no_pan_rate_bp int, _tds_threshold_paise bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare _old referrals.settings := referrals.settings_row(); _new referrals.settings;
begin
  perform referrals.require_admin();
  update referrals.settings set
    referral_rate_bp = _referral_rate_bp, affiliate_rate_bp = _affiliate_rate_bp, attribution_days = _attribution_days,
    hold_days = _hold_days, min_withdrawal_paise = _min_withdrawal_paise, tds_rate_bp = _tds_rate_bp,
    tds_no_pan_rate_bp = _tds_no_pan_rate_bp, tds_threshold_paise = _tds_threshold_paise,
    updated_at = now(), updated_by = auth.uid()
  where id returning * into _new;
  perform public.write_audit('referral.settings_updated', 'referral_settings', 'singleton',
    to_jsonb(_old) - 'id' - 'updated_at' - 'updated_by', to_jsonb(_new) - 'id' - 'updated_at' - 'updated_by');
end$$;

create or replace function public.staff_commission_reverse(_order_id uuid, _reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform referrals.require_admin();
  return referrals.reverse_commission(_order_id, _reason, auth.uid());
end$$;

-- Re-run accrual for an order (after fixing whatever parked it in accrual_failures). Idempotent.
create or replace function public.staff_referral_recompute(_order_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare _r text;
begin
  perform referrals.require_admin();
  _r := referrals.accrue_for_order(_order_id);
  update referrals.accrual_failures set resolved_at = now() where order_id = _order_id and resolved_at is null;
  perform public.write_audit('referral.recomputed', 'order', _order_id::text, null, jsonb_build_object('result', _r));
  return _r;
end$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema referrals from public, anon, authenticated;

revoke execute on function
  public.referral_track_click(text, text, text), public.referral_attribute(text, uuid, text), public.referral_dashboard(),
  public.referral_set_code(text), public.referral_set_payout(text, text, text, text, text, text),
  public.referral_request_withdrawal(bigint, text), public.referral_cancel_withdrawal(uuid),
  public.staff_referral_overview(), public.staff_withdrawals(text, int), public.staff_withdrawal_decide(uuid, boolean, text),
  public.staff_withdrawal_mark_paid(uuid, text, text), public.staff_withdrawal_mark_failed(uuid, text),
  public.staff_referral_accounts(text, int), public.staff_referral_account_update(uuid, text, int, text),
  public.staff_referral_settings_update(int, int, int, int, bigint, int, int, bigint),
  public.staff_commission_reverse(uuid, text), public.staff_referral_recompute(uuid)
  from public, anon;
grant execute on function public.referral_track_click(text, text, text) to anon, authenticated;
grant execute on function
  public.referral_attribute(text, uuid, text), public.referral_dashboard(),
  public.referral_set_code(text), public.referral_set_payout(text, text, text, text, text, text),
  public.referral_request_withdrawal(bigint, text), public.referral_cancel_withdrawal(uuid),
  public.staff_referral_overview(), public.staff_withdrawals(text, int), public.staff_withdrawal_decide(uuid, boolean, text),
  public.staff_withdrawal_mark_paid(uuid, text, text), public.staff_withdrawal_mark_failed(uuid, text),
  public.staff_referral_accounts(text, int), public.staff_referral_account_update(uuid, text, int, text),
  public.staff_referral_settings_update(int, int, int, int, bigint, int, int, bigint),
  public.staff_commission_reverse(uuid, text), public.staff_referral_recompute(uuid)
  to authenticated;
