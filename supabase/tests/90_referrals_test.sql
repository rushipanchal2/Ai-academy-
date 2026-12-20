-- Phase 6: referral codes, click tracking, attribution rules, commission accrual from billing fulfilment
-- (idempotent, failure-isolated), hold period, wallet ledger, withdrawals with TDS, admin approvals, reversals.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'aff@test.in',     '{"full_name":"Arjun Affiliate"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'buyer6@test.in',  '{"full_name":"Bela Buyer"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'friend@test.in',  '{"full_name":"Chitra Friend"}'),
  ('00000000-0000-0000-0000-0000000000c4', 'payadmin@test.in','{"full_name":"Dev Admin"}'),
  ('00000000-0000-0000-0000-0000000000c5', 'old@test.in',     '{"full_name":"Old Customer"}');
insert into public.user_roles (user_id, role) values
  ('00000000-0000-0000-0000-0000000000c1', 'affiliate'),
  ('00000000-0000-0000-0000-0000000000c4', 'admin');

create or replace function pg_temp.as_user(_uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.reset_user() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.expect(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if not coalesce(_cond, false) then raise exception 'ASSERTION FAILED: %', _msg; end if;
  raise notice 'ok - %', _msg;
end $$;
create or replace function pg_temp.expect_error(_sql text, _msg text, _like text default null) returns void language plpgsql as $$
begin
  begin execute _sql;
  exception when others then
    if _like is not null and sqlerrm not like _like then raise exception 'ASSERTION FAILED: % (wrong error: %)', _msg, sqlerrm; end if;
    raise notice 'ok - % (%)', _msg, sqlerrm; return;
  end;
  raise exception 'ASSERTION FAILED (no error): %', _msg;
end $$;
-- An inter-state order (IGST 18%) for the paid seed course; paid through the real fulfilment function.
create or replace function pg_temp.pay_order(_id uuid, _uid uuid, _taxable bigint) returns void language plpgsql as $$
declare _igst bigint := round(_taxable * 0.18);
begin
  insert into billing.orders (id, user_id, course_id, course_title, list_paise, discount_paise, taxable_paise, igst_paise, total_paise,
    supply_type, place_of_supply, buyer, idempotency_key, razorpay_order_id)
  values (_id, _uid, '20000000-0000-4000-8000-000000000002', 'Shipping RAG to Production', _taxable, 0, _taxable, _igst, _taxable + _igst,
    'inter', '29', '{"name":"x","email":"x@test.in"}', 'ref-' || right(_id::text, 12), 'order_R' || right(replace(_id::text, '-', ''), 12));
  perform billing.mark_order_paid(_id, jsonb_build_object('id', 'pay_R' || right(replace(_id::text, '-', ''), 12),
    'amount', _taxable + _igst, 'currency', 'INR', 'status', 'captured', 'method', 'upi',
    'order_id', 'order_R' || right(replace(_id::text, '-', ''), 12)), '{"legal_name":"T","state_code":"27"}');
end $$;

-- ---------------------------------------------------------------- privileges
set local role anon;
select pg_temp.expect_error($q$select * from referrals.accounts$q$, 'anon cannot read accounts');
select pg_temp.expect_error($q$select public.referral_dashboard()$q$, 'anon cannot open the dashboard');
select pg_temp.expect(public.referral_track_click('NOPE1234') is null, 'anon can track clicks; unknown code -> null');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_error($q$select * from referrals.ledger$q$, 'learner cannot read the ledger');
select pg_temp.expect_error($q$select * from referrals.withdrawals$q$, 'learner cannot read withdrawals table');
select pg_temp.expect_error($q$select referrals.accrue_for_order(gen_random_uuid())$q$, 'learner cannot call accrual');
select pg_temp.expect_error($q$select public.staff_withdrawals()$q$, 'learner cannot list withdrawals', '%forbidden%');
select pg_temp.expect_error($q$select public.staff_referral_overview()$q$, 'learner cannot read payout overview', '%forbidden%');
select pg_temp.expect_error($q$select public.staff_withdrawal_decide(gen_random_uuid(), true)$q$, 'learner cannot approve', '%forbidden%');
select pg_temp.expect_error($q$select public.referral_set_code('MYCODE')$q$, 'non-affiliate cannot set a vanity code', '%forbidden%');

-- ---------------------------------------------------------------- codes + clicks
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((public.referral_dashboard()->>'code') ~ '^[0-9A-HJKMNP-TV-Z]{8}$', 'first dashboard visit creates an 8-char code');
select pg_temp.expect((public.referral_dashboard()->>'program') = 'affiliate' and (public.referral_dashboard()->>'rate_bp')::int = 2000,
  'affiliate program at 20%');
select pg_temp.expect_error($q$select public.referral_set_code('ADMIN')$q$, 'reserved code rejected', '%code_reserved%');
select pg_temp.expect_error($q$select public.referral_set_code('a!')$q$, 'malformed code rejected', '%invalid_code%');
select pg_temp.expect(public.referral_set_code('arjun20') = 'ARJUN20', 'affiliate sets a vanity code (upper-cased)');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect((public.referral_dashboard()->>'program') = 'referral' and (public.referral_dashboard()->>'rate_bp')::int = 1000,
  'learner program at 10%');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_error($q$select public.referral_set_code('ARJUN20')$q$, 'learner still cannot take a vanity code');
select pg_temp.reset_user();
select code as c3code from referrals.accounts where user_id = '00000000-0000-0000-0000-0000000000c3' \gset

set local role anon;
select public.referral_track_click('arjun20', '/courses/x', repeat('a', 64)) as clk \gset
select pg_temp.expect((:'clk'::jsonb)->>'referrer' = 'Arjun A.', 'click returns the shortened referrer name');
select pg_temp.expect(public.referral_track_click('ARJUN20', '/courses/x', repeat('a', 64))->>'click_id' = (:'clk'::jsonb)->>'click_id',
  'same visitor within 30 min reuses the click');
select pg_temp.expect(public.referral_track_click('ARJUN20', '//evil.com', repeat('b', 64)) is not null, 'protocol-relative path dropped, click kept');
reset role;
select pg_temp.expect((select count(*) from referrals.clicks where code = 'ARJUN20') = 2, 'two distinct clicks stored');
select pg_temp.expect((select landing_path from referrals.clicks where visitor_hash = repeat('b', 64)) is null, 'unsafe landing path not stored');

-- ---------------------------------------------------------------- attribution rules
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect(public.referral_attribute('ARJUN20') = 'self', 'self-referral refused');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect(public.referral_attribute('ZZZZ9999') = 'unknown_code', 'unknown code refused');
select pg_temp.expect(public.referral_attribute('ARJUN20', ((:'clk'::jsonb)->>'click_id')::uuid) = 'attributed', 'buyer attributed via link');
select pg_temp.expect(public.referral_attribute(:'c3code', null, 'code') = 'already_attributed', 'second attribution is a no-op (first touch wins)');
select pg_temp.expect((public.referral_dashboard()->'referred_by'->>'code') = 'ARJUN20', 'buyer sees who referred them');
select pg_temp.expect(not (public.referral_dashboard()->>'can_enter_code')::boolean, 'buyer can no longer enter a code');
select pg_temp.reset_user();
select pg_temp.expect((select click_id from referrals.attributions where referred_user_id = '00000000-0000-0000-0000-0000000000c2')
  = ((:'clk'::jsonb)->>'click_id')::uuid, 'attribution keeps the click id');
select code as c2code from referrals.accounts where user_id = '00000000-0000-0000-0000-0000000000c2' \gset
-- cycle: c2 cannot refer c1 back
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect(public.referral_attribute(:'c2code') = 'cycle',
  '2-cycle refused');
select pg_temp.reset_user();
-- existing paying customer cannot be claimed
select pg_temp.pay_order('0c000000-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-0000000000c5', 100000);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c5');
select pg_temp.expect(public.referral_attribute('ARJUN20', null, 'code') = 'existing_customer', 'existing customer refused');
select pg_temp.reset_user();
select pg_temp.expect(not exists (select 1 from referrals.commissions where order_id = '0c000000-0000-4000-8000-0000000000e1'),
  'unattributed order accrues nothing');

-- ---------------------------------------------------------------- accrual from fulfilment
select pg_temp.pay_order('0c000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000c2', 499900);
select pg_temp.expect((select amount_paise from referrals.commissions where order_id = '0c000000-0000-4000-8000-000000000001') = 99980,
  'commission = 20% of taxable (GST-exclusive) = Rs 999.80');
select pg_temp.expect((select available_at - order_paid_at from referrals.commissions where order_id = '0c000000-0000-4000-8000-000000000001')
  = interval '30 days', 'held for 30 days');
-- replays: webhook + callback + manual re-run
select billing.mark_order_paid('0c000000-0000-4000-8000-000000000001', '{"id":"pay_R000000000001","amount":589882,"currency":"INR","status":"captured"}', '{}');
select pg_temp.expect(referrals.accrue_for_order('0c000000-0000-4000-8000-000000000001') = 'duplicate', 'direct re-run is a no-op');
select pg_temp.expect((select count(*) from referrals.commissions where referrer_user_id = '00000000-0000-0000-0000-0000000000c1') = 1, 'one commission');
select pg_temp.expect((select count(*) from referrals.ledger where user_id = '00000000-0000-0000-0000-0000000000c1') = 1, 'one ledger entry');
select pg_temp.expect((select count(*) from notify.outbox where template = 'referral_commission') = 1, 'one commission email');
select pg_temp.expect_error($q$update referrals.ledger set amount_paise = 1$q$, 'ledger is append-only');
select pg_temp.expect_error($q$update referrals.commissions set amount_paise = 1$q$, 'commission amounts are immutable');
select pg_temp.expect_error($q$insert into referrals.commissions (order_id, referrer_user_id, referred_user_id, course_id, course_title, program,
  base_paise, rate_bp, amount_paise, order_paid_at, available_at) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  gen_random_uuid(), 'x', 'referral', 1000, 1000, 999, now(), now())$q$, 'commission arithmetic enforced by CHECK');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((public.referral_dashboard()->'balance'->>'pending_paise')::bigint = 99980
  and (public.referral_dashboard()->'balance'->>'available_paise')::bigint = 0, 'commission is pending, not withdrawable');
select pg_temp.expect((public.referral_dashboard()->'stats'->>'customers')::int = 1 and (public.referral_dashboard()->'stats'->>'clicks')::int = 2,
  'dashboard stats');
select pg_temp.expect((public.referral_dashboard()->'commissions'->0->>'buyer') = 'Bela B.', 'buyer shown by short name');
select pg_temp.reset_user();

-- an accrual bug never fails the payment
create or replace function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'simulated'; end $$;
create trigger boom before insert on referrals.commissions for each row execute function pg_temp.boom();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c6', 'second@test.in');
insert into referrals.attributions (referred_user_id, referrer_user_id, code, source, expires_at)
  values ('00000000-0000-0000-0000-0000000000c6', '00000000-0000-0000-0000-0000000000c1', 'ARJUN20', 'code', now() + interval '1 day');
select pg_temp.pay_order('0c000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000c6', 200000);
select pg_temp.expect((select status from billing.orders where id = '0c000000-0000-4000-8000-000000000002') = 'paid', 'order still paid when accrual fails');
select pg_temp.expect(exists (select 1 from referrals.accrual_failures where order_id = '0c000000-0000-4000-8000-000000000002' and error like '%simulated%'),
  'failure parked for re-run');
drop trigger boom on referrals.commissions;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect(public.staff_referral_recompute('0c000000-0000-4000-8000-000000000002') = 'accrued', 'admin re-run accrues');
select pg_temp.expect(public.staff_referral_recompute('0c000000-0000-4000-8000-000000000002') = 'duplicate', 'second re-run is a no-op');
select pg_temp.expect(jsonb_array_length(public.staff_referral_overview()->'failures') = 0, 'failure resolved');
-- make commissions withdrawable now for the rest of the test (hold 0 applies to new accruals only)
select public.staff_referral_settings_update(1000, 2000, 90, 0, 50000, 200, 2000, 2000000);
select pg_temp.reset_user();

-- ---------------------------------------------------------------- suspended referrer / window
update referrals.accounts set status = 'suspended', status_reason = 'test' where user_id = '00000000-0000-0000-0000-0000000000c1';
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c7', 'third@test.in');
insert into referrals.attributions (referred_user_id, referrer_user_id, code, source, expires_at)
  values ('00000000-0000-0000-0000-0000000000c7', '00000000-0000-0000-0000-0000000000c1', 'ARJUN20', 'code', now() + interval '1 day');
select pg_temp.pay_order('0c000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-0000000000c7', 100000);
select pg_temp.expect(not exists (select 1 from referrals.commissions where order_id = '0c000000-0000-4000-8000-000000000003'),
  'suspended referrer earns nothing');
update referrals.accounts set status = 'active', status_reason = null where user_id = '00000000-0000-0000-0000-0000000000c1';
select pg_temp.expect(referrals.accrue_for_order('0c000000-0000-4000-8000-000000000003') = 'accrued', 'reactivated + re-run accrues (hold 0)');
update referrals.attributions set attributed_at = now() - interval '10 days', expires_at = now() - interval '1 day'
 where referred_user_id = '00000000-0000-0000-0000-0000000000c6';
select pg_temp.pay_order('0c000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-0000000000c6', 100000);
select pg_temp.expect(referrals.accrue_for_order('0c000000-0000-4000-8000-000000000004') = 'outside_window', 'expired attribution earns nothing');

-- give the affiliate an available balance: Rs 20,000 commission on a Rs 1,00,000 order (hold 0)
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c8', 'big@test.in');
insert into referrals.attributions (referred_user_id, referrer_user_id, code, source, expires_at)
  values ('00000000-0000-0000-0000-0000000000c8', '00000000-0000-0000-0000-0000000000c1', 'ARJUN20', 'code', now() + interval '1 day');
select pg_temp.pay_order('0c000000-0000-4000-8000-000000000005', '00000000-0000-0000-0000-0000000000c8', 10000000);

-- ---------------------------------------------------------------- withdrawals
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((public.referral_dashboard()->'balance'->>'available_paise')::bigint = 2000000 + 20000,
  'available = Rs 20,000 + Rs 200 (pending Rs 999.80 + Rs 400 still held)');
select pg_temp.expect_error($q$select public.referral_request_withdrawal(100000, 'idem-0000-1')$q$, 'payout details required', '%payout_details_required%');
select pg_temp.expect_error($q$select public.referral_set_payout('upi', 'not a vpa')$q$, 'bad VPA rejected by CHECK');
select public.referral_set_payout('upi', 'Arjun@okaxis');
select pg_temp.expect((public.referral_dashboard()->'payout'->>'upi_vpa') = 'arjun@okaxis', 'VPA stored lower-case');
select pg_temp.expect_error($q$select public.referral_request_withdrawal(10000, 'idem-0000-1')$q$, 'below minimum', '%below_minimum%');
select pg_temp.expect_error($q$select public.referral_request_withdrawal(99999999, 'idem-0000-1')$q$, 'more than available', '%insufficient_balance%');
-- Rs 15,000 without PAN: under the Rs 20,000 FY threshold -> no TDS
create temp table w1 as select public.referral_request_withdrawal(1500000, 'idem-0000-1') as w;
select pg_temp.expect((select (w->>'tds_paise')::bigint = 0 and (w->>'net_paise')::bigint = 1500000 from w1), 'under threshold: no TDS');
select pg_temp.expect(public.referral_request_withdrawal(1500000, 'idem-0000-1')->>'id' = (select w->>'id' from w1), 'retry with same key returns same row');
select pg_temp.expect_error($q$select public.referral_request_withdrawal(100000, 'idem-0000-2')$q$, 'one open withdrawal at a time', '%withdrawal_open%');
select pg_temp.expect_error($q$select public.referral_set_payout('upi', 'thief@ybl')$q$, 'payout details locked while a withdrawal is open', '%withdrawal_open%');
select pg_temp.expect((public.referral_dashboard()->'balance'->>'available_paise')::bigint = 520000, 'wallet debited at request');
select pg_temp.expect_error($q$select public.staff_withdrawal_decide((select (w->>'id')::uuid from w1), true)$q$, 'affiliate cannot approve', '%forbidden%');
select pg_temp.reset_user();
select pg_temp.expect(length((select payout_reference from referrals.withdrawals where id = (select (w->>'id')::uuid from w1))) <= 40,
  'Razorpay reference_id <= 40 chars');

-- the admin approves and pays
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect((public.staff_withdrawals('open')->0->'destination'->>'upi_vpa') = 'arjun@okaxis', 'admin sees full destination');
select pg_temp.expect_error($q$select public.staff_withdrawal_mark_paid((select (w->>'id')::uuid from w1), 'UTR123456')$q$, 'cannot pay before approval', '%not_approved%');
select pg_temp.expect_error($q$select public.staff_withdrawal_decide((select (w->>'id')::uuid from w1), false, '')$q$, 'reject needs a reason');
select public.staff_withdrawal_decide((select (w->>'id')::uuid from w1), true, 'ok');
select pg_temp.expect((public.staff_withdrawal_decide((select (w->>'id')::uuid from w1), true)->>'status') = 'approved', 'approve is idempotent');
select pg_temp.expect_error($q$select public.staff_withdrawal_decide((select (w->>'id')::uuid from w1), false, 'changed my mind')$q$, 'cannot reject after approval', '%already_decided%');
select pg_temp.expect_error($q$select public.staff_withdrawal_mark_paid((select (w->>'id')::uuid from w1), null)$q$, 'UTR required', '%utr_required%');
select public.staff_withdrawal_mark_paid((select (w->>'id')::uuid from w1), 'utr0001234');
select pg_temp.expect((public.staff_withdrawal_mark_paid((select (w->>'id')::uuid from w1), 'UTR0001234')->>'status') = 'paid', 'mark paid is idempotent');
select pg_temp.expect_error($q$select public.staff_withdrawal_mark_paid((select (w->>'id')::uuid from w1), 'OTHERUTR99')$q$, 'different UTR on a paid row refused', '%already_paid%');
select pg_temp.reset_user();
select pg_temp.expect((select count(*) from notify.outbox where template = 'payout_update') = 2, 'approved + paid emails');
select pg_temp.expect((select count(*) from public.audit_log where action like 'referral.withdrawal_%') >= 3, 'withdrawal steps audited');

-- second withdrawal, Rs 5,000, no PAN: FY gross 20,000 is not over the threshold
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
create temp table w2 as select public.referral_request_withdrawal(500000, 'idem-0000-2') as w;
select pg_temp.expect((select (w->>'tds_paise')::bigint from w2) = 0, 'exactly at threshold: no TDS');
select public.referral_cancel_withdrawal((select (w->>'id')::uuid from w2));
select pg_temp.expect((public.referral_dashboard()->'balance'->>'available_paise')::bigint = 520000, 'cancel returns the money');
select pg_temp.expect((select w->>'status' from (select jsonb_array_elements(public.referral_dashboard()->'withdrawals') w) x
                        where w->>'id' = (select w->>'id' from w2)) = 'cancelled', 'cancelled row kept');
-- Rs 5,200 crosses the threshold: catch-up at 20% (no PAN) on 15,000 + 5,200 = Rs 4,040
create temp table w3 as select public.referral_request_withdrawal(520000, 'idem-0000-3') as w;
select pg_temp.expect((select (w->>'tds_paise')::bigint = 404000 and (w->>'net_paise')::bigint = 116000 and (w->>'tds_rate_bp')::int = 2000 from w3),
  'threshold crossed without PAN: 20% catch-up on FY gross');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select public.staff_withdrawal_decide((select (w->>'id')::uuid from w3), true);
select public.staff_withdrawal_mark_failed((select (w->>'id')::uuid from w3), 'VPA closed');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((public.referral_dashboard()->'balance'->>'available_paise')::bigint = 520000, 'failed payout returns the money');
-- with PAN: 2% catch-up on 15,000 + 5,200 = Rs 404
select public.referral_set_payout('bank', null, 'Arjun A', 'hdfc0001234', '50100012345678', 'abcde1234f');
select pg_temp.expect((public.referral_dashboard()->'payout'->>'bank_account_last4') = '5678'
  and (public.referral_dashboard()->'payout'->>'pan_masked') = '••••••234F', 'bank + PAN stored, shown masked');
create temp table w4 as select public.referral_request_withdrawal(520000, 'idem-0000-4') as w;
select pg_temp.expect((select (w->>'tds_paise')::bigint = 40400 and (w->>'tds_rate_bp')::int = 200 from w4), 'with PAN: 2% catch-up');
select pg_temp.expect((select w->'destination'->>'bank_account_last4' = '5678' and not (w->'destination' ? 'bank_account_number') from w4),
  'learner view masks the account number');
select pg_temp.reset_user();
select pg_temp.expect((select payout_mode from referrals.withdrawals where id = (select (w->>'id')::uuid from w4)) = 'IMPS', 'bank payouts default to IMPS');

-- four eyes: an admin cannot approve their own withdrawal
-- (the admin has no commissions, so the row is inserted directly to exercise the guard)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select public.referral_dashboard();
select public.referral_set_payout('upi', 'dev@ybl');
select pg_temp.reset_user();
insert into referrals.withdrawals (user_id, idempotency_key, amount_paise, tds_rate_bp, tds_paise, net_paise, fy, pan_provided, method,
  destination, payout_reference, payout_mode)
  values ('00000000-0000-0000-0000-0000000000c4', 'self-0001', 100000, 0, 0, 100000, billing.financial_year(), false, 'upi', '{}', 'AIA-WD-SELF', 'UPI')
  returning id as self_wd \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect_error($q$select public.staff_withdrawal_decide('$q$ || :'self_wd' || $q$', true)$q$,
  'admin cannot approve own withdrawal', '%cannot_decide_own%');
select pg_temp.reset_user();

-- ---------------------------------------------------------------- reversal
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect_error($q$select public.staff_commission_reverse('0c000000-0000-4000-8000-000000000001', '')$q$, 'reversal needs a reason');
select pg_temp.expect((public.staff_commission_reverse('0c000000-0000-4000-8000-000000000001', 'refund')->>'reversed')::boolean, 'pending commission reversed');
select pg_temp.expect(not (public.staff_commission_reverse('0c000000-0000-4000-8000-000000000001', 'refund')->>'reversed')::boolean, 'reversal is idempotent');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((public.referral_dashboard()->'balance'->>'pending_paise')::bigint = 40000, 'reversed pending commission nets to zero (Rs 400 left pending)');
select pg_temp.reset_user();
select pg_temp.expect((select effective_at from referrals.ledger where kind = 'commission_reversal')
  = (select available_at from referrals.commissions where order_id = '0c000000-0000-4000-8000-000000000001'),
  'pending reversal lands in the same bucket as the commission');

-- ---------------------------------------------------------------- admin views
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect((public.staff_referral_overview()->'paid_fy'->>'net_paise')::bigint = 1500000, 'paid this FY');
select pg_temp.expect(jsonb_array_length(public.staff_referral_overview()->'tds_by_quarter') = 1, 'TDS grouped by quarter');
select pg_temp.expect((select x->>'code' from jsonb_array_elements(public.staff_referral_accounts('arjun')) x) = 'ARJUN20', 'account search');
select pg_temp.expect_error($q$select public.staff_referral_account_update('00000000-0000-0000-0000-0000000000c1', 'suspended', null, '')$q$, 'suspend needs a reason');
select public.staff_referral_account_update('00000000-0000-0000-0000-0000000000c1', 'active', 2500, null);
select pg_temp.expect_error($q$select public.staff_referral_settings_update(9000, 2000, 90, 0, 50000, 200, 2000, 2000000)$q$, 'settings bounded by CHECKs');
select pg_temp.reset_user();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((public.referral_dashboard()->>'rate_bp')::int = 2500, 'per-account rate override');
select pg_temp.reset_user();

\echo 'REFERRALS TESTS PASSED'
rollback;
