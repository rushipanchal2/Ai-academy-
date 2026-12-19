/**
 * Real-Postgres integration test for PgBillingRepo + billing.mark_order_paid, with a fake Razorpay.
 * Runs only when BILLING_TEST_DATABASE_URL points at a DB with migrations + seed applied (supabase/tests/run.sh)
 * and a LOGIN user in role billing_service, e.g.:
 *   create role billing_app login password 'x' in role billing_service;
 *   BILLING_TEST_DATABASE_URL=postgresql://billing_app:x@localhost:5432/academy pnpm --filter @academy/billing test
 */
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { signRequest } from "@academy/shared/service-auth";
import { createApp } from "../src/app.js";
import { PgBillingRepo } from "../src/repo.js";
import type { RzpPayment } from "../src/razorpay.js";

const url = process.env.BILLING_TEST_DATABASE_URL;
const HMAC = "i".repeat(48), KEY = "key_secret_it", WH = "webhook_secret_it";
const PAID_COURSE = "20000000-0000-4000-8000-000000000002";

describe.skipIf(!url)("billing against Postgres", () => {
  // Collected even when skipped, so nothing here may assume `url` is set.
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const admin = new pg.Pool({ connectionString: (url ?? "").replace(/\/\/[^@]+@/, "//postgres@"), max: 1 });
  afterAll(async () => { await pool.end(); await admin.end(); });
  const payments: Record<string, RzpPayment> = {};
  let n = 0;
  const app = createApp({
    repo: new PgBillingRepo(pool),
    razorpay: {
      keyId: "rzp_test_it",
      createOrder: async (a) => ({ id: `order_IT${Date.now()}${++n}`, amount: a.amount, currency: "INR", receipt: a.receipt, status: "created" }),
      fetchPayment: async (id) => payments[id]!,
    },
    hmacSecret: HMAC, keySecret: KEY, webhookSecret: WH, brand: "AI Academy", ready: async () => true, log: () => {},
    seller: { legal_name: "Boldsage Private Limited", gstin: "27AABCB1234C1Z5", state_code: "27", address: "Pune", email: null, invoice_prefix: "AIA", sac_code: "999293" },
  });
  const call = async (path: string, body: unknown) => {
    const raw = JSON.stringify(body);
    return app.request(path, { method: "POST", body: raw, headers: { "x-academy-signature": signRequest(HMAC, "POST", path, raw) } });
  };

  it("checkout -> concurrent webhook + callback -> exactly one fulfilment, invoice PDF", async () => {
    const userId = randomUUID();
    await admin.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, '{"full_name":"Integration Buyer"}')`, [userId, `${userId}@it.in`]);
    await admin.query(`update public.profiles set state_code = '29' where id = $1`, [userId]);
    await admin.query(`insert into billing.coupons (code, kind, percent_off) values ('IT10', 'percent', 10) on conflict (code) do nothing`);

    const o = await (await call("/v1/orders", { userId, courseId: PAID_COURSE, idempotencyKey: randomUUID(), couponCode: "IT10" })).json();
    expect(o.quote).toMatchObject({ listPaise: 499900, discountPaise: 49990, supplyType: "inter", igstPaise: 80984, totalPaise: 530894 });

    const p: RzpPayment = { id: `pay_IT${Date.now()}`, order_id: o.razorpayOrderId, amount: 530894, currency: "INR", status: "captured", method: "upi" };
    payments[p.id] = p;
    const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: p } } });
    const sig = createHmac("sha256", WH).update(raw).digest("hex");
    const csig = createHmac("sha256", KEY).update(`${o.razorpayOrderId}|${p.id}`).digest("hex");
    const results = await Promise.all([
      app.request("/webhooks/razorpay", { method: "POST", body: raw, headers: { "x-razorpay-signature": sig, "x-razorpay-event-id": `evt_${p.id}` } }),
      call("/v1/payments/verify", { userId, orderId: o.orderId, razorpayOrderId: o.razorpayOrderId, razorpayPaymentId: p.id, razorpaySignature: csig }),
      app.request("/webhooks/razorpay", { method: "POST", body: raw, headers: { "x-razorpay-signature": sig, "x-razorpay-event-id": `evt_${p.id}` } }),
    ]);
    expect(results.map((r) => r.status).every((s) => s === 200)).toBe(true);

    const { rows: [db] } = await admin.query(
      `select (select count(*) from billing.invoices where order_id = $1)::int as invoices,
              (select count(*) from public.enrollments where user_id = $2 and course_id = $3 and source = 'purchase')::int as enrollments,
              (select count(*) from notify.outbox where idempotency_key = 'purchase:' || $1)::int as emails,
              (select status from billing.orders where id = $1) as status`, [o.orderId, userId, PAID_COURSE]);
    expect(db).toEqual({ invoices: 1, enrollments: 1, emails: 1, status: "paid" });

    const list = await (await call("/v1/orders/list", { userId })).json();
    expect(list.orders[0]).toMatchObject({ status: "paid", payment_method: "upi", coupon_code: "IT10" });
    const pdf = await call("/v1/invoices/pdf", { userId, invoiceId: list.orders[0].invoice_id });
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect((await call("/v1/invoices/pdf", { userId: randomUUID(), invoiceId: list.orders[0].invoice_id })).status).toBe(404);

    // already enrolled -> new checkout refused
    expect((await call("/v1/quote", { userId, courseId: PAID_COURSE })).status).toBe(409);
  }, 30_000);
});
