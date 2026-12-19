-- Billing: privileges, fulfilment idempotency, GST arithmetic constraints, invoice numbering, immutability.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.expect(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if not coalesce(_cond, false) then raise exception 'ASSERTION FAILED: %', _msg; end if;
  raise notice 'ok - %', _msg;
end $$;
create or replace function pg_temp.expect_error(_sql text, _msg text) returns void language plpgsql as $$
begin
  begin execute _sql; exception when others then raise notice 'ok - % (%)', _msg, sqlerrm; return; end;
  raise exception 'ASSERTION FAILED (no error): %', _msg;
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000b1', 'buyer@test.in', '{"full_name":"Bea Buyer"}');
update public.profiles set state_code = '29' where id = '00000000-0000-0000-0000-0000000000b1';

-- clients can't see billing at all
set local role authenticated;
select pg_temp.expect_error($q$select * from billing.orders$q$, 'authenticated cannot read billing.orders');
select pg_temp.expect_error($q$select billing.mark_order_paid(gen_random_uuid(), null, '{}')$q$, 'authenticated cannot call mark_order_paid');
select pg_temp.expect_error($q$select public.grant_purchase_enrollment(gen_random_uuid(), gen_random_uuid(), gen_random_uuid())$q$, 'authenticated cannot grant purchase enrollment');
select pg_temp.expect_error($q$select * from public.billing_buyer('00000000-0000-0000-0000-0000000000b1')$q$, 'authenticated cannot read billing_buyer');
reset role;
set local role anon;
select pg_temp.expect_error($q$select * from billing.invoices$q$, 'anon cannot read billing.invoices');
reset role;

-- the service role
set local role billing_service;
select pg_temp.expect((select price_paise from public.billing_course('20000000-0000-4000-8000-000000000002')) = 499900, 'billing_service reads course price via seam');
select pg_temp.expect((select state_code from public.billing_buyer('00000000-0000-0000-0000-0000000000b1')) = '29', 'billing_service reads buyer state via seam');
select pg_temp.expect(not public.billing_is_enrolled('00000000-0000-0000-0000-0000000000b1', '20000000-0000-4000-8000-000000000002'), 'buyer not enrolled yet');
select pg_temp.expect_error($q$update public.enrollments set source = 'free'$q$, 'billing_service has no direct access to LMS tables');
select pg_temp.expect_error($q$insert into billing.invoices (order_id, user_id, number, fy, seq, seller, buyer, sac_code, description, supply_type,
  place_of_supply, taxable_paise, discount_paise, list_paise, gst_rate_bp, cgst_paise, sgst_paise, igst_paise, total_paise)
  values (gen_random_uuid(), gen_random_uuid(), 'X', '2627', 1, '{}', '{}', '999293', 'x', 'intra', '27', 0,0,0,0,0,0,0,0)$q$,
  'billing_service cannot write invoices directly');

-- GST arithmetic is enforced by constraints
select pg_temp.expect_error($q$insert into billing.orders (user_id, course_id, course_title, list_paise, discount_paise, taxable_paise,
  cgst_paise, sgst_paise, igst_paise, total_paise, supply_type, place_of_supply, buyer, idempotency_key)
  values ('00000000-0000-0000-0000-0000000000b1', '20000000-0000-4000-8000-000000000002', 'x', 499900, 0, 499900, 44991, 44991, 0, 589882,
  'inter', '29', '{}', 'bad-supply-type')$q$, 'inter-state order cannot carry CGST/SGST');
select pg_temp.expect_error($q$insert into billing.orders (user_id, course_id, course_title, list_paise, discount_paise, taxable_paise,
  igst_paise, total_paise, supply_type, place_of_supply, buyer, idempotency_key)
  values ('00000000-0000-0000-0000-0000000000b1', '20000000-0000-4000-8000-000000000002', 'x', 499900, 0, 499900, 89982, 589881,
  'inter', '29', '{}', 'bad-total-000')$q$, 'total must equal taxable + taxes');

insert into billing.coupons (id, code, kind, percent_off) values ('c0000000-0000-4000-8000-000000000001', 'LAUNCH10', 'percent', 10);
insert into billing.orders (id, user_id, course_id, course_title, list_paise, discount_paise, taxable_paise, igst_paise, total_paise,
  supply_type, place_of_supply, coupon_id, coupon_code, buyer, idempotency_key, razorpay_order_id)
values ('0b000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000b1', '20000000-0000-4000-8000-000000000002',
  'Shipping RAG to Production', 499900, 49990, 449910, 80984, 530894, 'inter', '29', 'c0000000-0000-4000-8000-000000000001',
  'LAUNCH10', '{"name":"Bea Buyer","email":"buyer@test.in"}', 'idem-key-0001', 'order_TEST1');

select pg_temp.expect_error($q$select * from billing.mark_order_paid('0b000000-0000-4000-8000-000000000001',
  '{"id":"pay_T1","amount":100,"currency":"INR","status":"captured","order_id":"order_TEST1"}', '{}')$q$, 'amount mismatch is rejected');
select pg_temp.expect_error($q$select * from billing.mark_order_paid('0b000000-0000-4000-8000-000000000001',
  '{"id":"pay_T1","amount":530894,"currency":"INR","status":"authorized","order_id":"order_TEST1"}', '{}')$q$, 'uncaptured payment is rejected');
select pg_temp.expect_error($q$select * from billing.mark_order_paid('0b000000-0000-4000-8000-000000000001',
  '{"id":"pay_T1","amount":530894,"currency":"INR","status":"captured","order_id":"order_OTHER"}', '{}')$q$, 'payment for another order is rejected');
select pg_temp.expect_error($q$select * from billing.mark_order_paid('0b000000-0000-4000-8000-000000000001', null, '{}')$q$, 'non-zero order needs a payment');

create temp table r1 as select * from billing.mark_order_paid('0b000000-0000-4000-8000-000000000001',
  '{"id":"pay_T1","amount":530894,"currency":"INR","status":"captured","method":"upi","order_id":"order_TEST1"}',
  '{"legal_name":"Boldsage Private Limited","gstin":"27AABCB1234C1Z5","state_code":"27","address":"Pune","invoice_prefix":"AIA","sac_code":"999293"}');
create temp table r2 as select * from billing.mark_order_paid('0b000000-0000-4000-8000-000000000001',
  '{"id":"pay_T1","amount":530894,"currency":"INR","status":"captured","method":"upi","order_id":"order_TEST1"}', '{}');
select pg_temp.expect((select newly_paid from r1) and not (select newly_paid from r2), 'first call fulfils, replay is a no-op');
select pg_temp.expect((select invoice_number from r1) = (select invoice_number from r2), 'replay returns the same invoice');
select pg_temp.expect((select invoice_number from r1) ~ ('^AIA/' || billing.financial_year() || '/[0-9]{6}$'), 'invoice number AIA/<FY>/<seq>, <= 16 chars');
select pg_temp.expect((select count(*) from billing.invoices where order_id = '0b000000-0000-4000-8000-000000000001') = 1, 'exactly one invoice');
select pg_temp.expect((select count(*) from billing.payments where order_id = '0b000000-0000-4000-8000-000000000001' and status = 'captured') = 1, 'one captured payment');
select pg_temp.expect((select count(*) from billing.coupon_redemptions where coupon_id = 'c0000000-0000-4000-8000-000000000001') = 1, 'coupon redeemed once');
select pg_temp.expect(public.billing_is_enrolled('00000000-0000-0000-0000-0000000000b1', '20000000-0000-4000-8000-000000000002'), 'buyer enrolled');
select pg_temp.expect_error($q$update billing.invoices set total_paise = 0$q$, 'billing_service cannot update invoices');
reset role;

select pg_temp.expect((select source from public.enrollments where user_id = '00000000-0000-0000-0000-0000000000b1'
  and course_id = '20000000-0000-4000-8000-000000000002') = 'purchase', 'enrollment source = purchase');
select pg_temp.expect((select count(*) from notify.outbox where idempotency_key = 'purchase:0b000000-0000-4000-8000-000000000001') = 1, 'one receipt email queued');
select pg_temp.expect((select count(*) from public.audit_log where action = 'course.purchased' and metadata->>'order_id' = '0b000000-0000-4000-8000-000000000001') = 1, 'purchase audited once');
select pg_temp.expect((select seller->>'legal_name' from billing.invoices where order_id = '0b000000-0000-4000-8000-000000000001') = 'Boldsage Private Limited', 'seller snapshot stored');
select pg_temp.expect(not ((select seller from billing.invoices where order_id = '0b000000-0000-4000-8000-000000000001') ? 'invoice_prefix'), 'config keys stripped from snapshot');
select pg_temp.expect_error($q$delete from billing.invoices$q$, 'invoices are immutable even for the owner');

-- second order in the same FY gets the next number (gapless)
insert into billing.orders (id, user_id, course_id, course_title, list_paise, taxable_paise, cgst_paise, sgst_paise, total_paise,
  supply_type, place_of_supply, buyer, idempotency_key, razorpay_order_id)
values ('0b000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000b1', '20000000-0000-4000-8000-000000000001',
  'Intro', 1000, 1000, 90, 90, 1180, 'intra', '27', '{"email":"buyer@test.in"}', 'idem-key-0002', 'order_TEST2');
select billing.mark_order_paid('0b000000-0000-4000-8000-000000000002',
  '{"id":"pay_T2","amount":1180,"currency":"INR","status":"captured","order_id":"order_TEST2"}', '{}');
select pg_temp.expect((select max(seq) - min(seq) from billing.invoices) = 1, 'invoice sequence is consecutive');
select pg_temp.expect(billing.financial_year('2027-03-31T18:29:00Z') = '2627' and billing.financial_year('2027-03-31T18:31:00Z') = '2728',
  'financial year rolls over at 1 April IST');

-- zero-total (100% coupon) order: fulfilled, no invoice
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b2', 'free@test.in');
insert into billing.orders (id, user_id, course_id, course_title, list_paise, discount_paise, taxable_paise, total_paise,
  supply_type, place_of_supply, buyer, idempotency_key)
values ('0b000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-0000000000b2', '20000000-0000-4000-8000-000000000002',
  'Shipping RAG to Production', 499900, 499900, 0, 0, 'intra', '27', '{"email":"free@test.in"}', 'idem-key-0003');
select pg_temp.expect((select newly_paid and invoice_id is null from billing.mark_order_paid('0b000000-0000-4000-8000-000000000003', null, '{}')),
  'zero-total order fulfils without payment or invoice');

do $$ begin raise notice 'BILLING TESTS PASSED'; end $$;
rollback;
