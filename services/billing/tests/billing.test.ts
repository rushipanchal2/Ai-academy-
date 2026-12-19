import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkCoupon, quote, type Coupon, type Quote } from "@academy/shared/billing";
import { signRequest } from "@academy/shared/service-auth";
import { createApp, type Deps } from "../src/app.js";
import { amountInWords, renderInvoicePdf } from "../src/invoice-pdf.js";
import { verifyCheckoutSignature, verifyWebhookSignature, type RzpPayment } from "../src/razorpay.js";
import type { BillingRepo, InvoiceRow, OrderRow, WebhookClaim } from "../src/repo.js";

const HMAC = "h".repeat(48);
const KEY_SECRET = "rzp_key_secret_test";
const WH_SECRET = "rzp_webhook_secret";
const USER = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000a2";
const COURSE = "20000000-0000-4000-8000-000000000002";
const seller = { legal_name: "Boldsage Private Limited", gstin: "27AABCB1234C1Z5", state_code: "27", address: "Pune, MH",
  email: null, invoice_prefix: "AIA", sac_code: "999293" };

describe("GST quote", () => {
  it("intra-state: CGST + SGST 9% each, integer paise", () => {
    const q = quote({ listPaise: 499900, sellerState: "27", buyerState: "27" });
    expect(q).toMatchObject({ supplyType: "intra", cgstPaise: 44991, sgstPaise: 44991, igstPaise: 0, totalPaise: 589882 });
  });
  it("inter-state: IGST 18%", () => {
    const q = quote({ listPaise: 499900, sellerState: "27", buyerState: "29" });
    expect(q).toMatchObject({ supplyType: "inter", placeOfSupply: "29", igstPaise: 89982, cgstPaise: 0, totalPaise: 589882 });
  });
  it("unknown buyer state falls back to the seller state; GSTIN state wins over profile state", () => {
    expect(quote({ listPaise: 1000, sellerState: "27" }).supplyType).toBe("intra");
    expect(quote({ listPaise: 1000, sellerState: "27", buyerState: "27", buyerGstin: "29ABCDE1234F1Z5" }).placeOfSupply).toBe("29");
  });
  it("rounds half up per component and keeps total = taxable + taxes", () => {
    const q = quote({ listPaise: 333, sellerState: "27", buyerState: "27" }); // 9% of 333 = 29.97
    expect(q.cgstPaise).toBe(30);
    expect(q.totalPaise).toBe(q.taxablePaise + q.cgstPaise + q.sgstPaise);
  });
  it("applies percent and flat coupons before tax, never below zero", () => {
    expect(quote({ listPaise: 499900, sellerState: "27", coupon: { code: "X", kind: "percent", percent_off: 20, amount_off_paise: null } }))
      .toMatchObject({ discountPaise: 99980, taxablePaise: 399920 });
    expect(quote({ listPaise: 1000, sellerState: "27", coupon: { code: "X", kind: "flat", percent_off: null, amount_off_paise: 5000 } }))
      .toMatchObject({ discountPaise: 1000, totalPaise: 0 });
  });
});

describe("coupon eligibility", () => {
  const base: Coupon = { id: "c", code: "LAUNCH", kind: "percent", percent_off: 10, amount_off_paise: null, course_id: null,
    max_redemptions: 2, per_user_limit: 1, starts_at: null, ends_at: null, active: true };
  const ctx = { courseId: COURSE, now: new Date("2026-12-19T10:00:00Z"), usage: { total: 0, byUser: 0 } };
  it("accepts a valid coupon", () => expect(checkCoupon(base, ctx)).toBeNull());
  it("rejects inactive, window, course, exhausted, per-user", () => {
    expect(checkCoupon({ ...base, active: false }, ctx)).toBe("inactive");
    expect(checkCoupon({ ...base, starts_at: "2027-01-01T00:00:00Z" }, ctx)).toBe("not_started");
    expect(checkCoupon({ ...base, ends_at: "2026-12-19T10:00:00Z" }, ctx)).toBe("expired");
    expect(checkCoupon({ ...base, course_id: OTHER }, ctx)).toBe("wrong_course");
    expect(checkCoupon(base, { ...ctx, usage: { total: 2, byUser: 0 } })).toBe("exhausted");
    expect(checkCoupon(base, { ...ctx, usage: { total: 1, byUser: 1 } })).toBe("already_used");
  });
});

describe("Razorpay signatures", () => {
  it("checkout: hmac(order|payment, key secret)", () => {
    const sig = createHmac("sha256", KEY_SECRET).update("order_A|pay_B").digest("hex");
    expect(verifyCheckoutSignature(KEY_SECRET, "order_A", "pay_B", sig)).toBe(true);
    expect(verifyCheckoutSignature(KEY_SECRET, "order_X", "pay_B", sig)).toBe(false);
    expect(verifyCheckoutSignature(KEY_SECRET, "order_A", "pay_B", "zz")).toBe(false);
  });
  it("webhook: hmac(raw body) only", () => {
    const raw = '{"event":"order.paid"}';
    const sig = createHmac("sha256", WH_SECRET).update(raw).digest("hex");
    expect(verifyWebhookSignature(WH_SECRET, raw, sig)).toBe(true);
    expect(verifyWebhookSignature(WH_SECRET, raw + " ", sig)).toBe(false);
    expect(verifyWebhookSignature(WH_SECRET, raw, undefined)).toBe(false);
  });
});

describe("amount in words (Indian numbering)", () => {
  it("handles lakh/crore and paise", () => {
    expect(amountInWords(589882)).toBe("Rupees Five Thousand Eight Hundred Ninety Eight and Eighty Two Paise Only");
    expect(amountInWords(1234567800)).toBe("Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only");
    expect(amountInWords(0)).toBe("Rupees Zero Only");
  });
});

// ---------------------------------------------------------------------------- HTTP app with an in-memory repo
function memRepo() {
  const orders = new Map<string, OrderRow & { idem: string }>();
  const events = new Map<string, { processed: boolean; result?: string }>();
  const paidCalls: string[] = [];
  const payments: RzpPayment[] = [];
  let n = 0;
  const repo: BillingRepo = {
    course: async (id) => (id === COURSE ? { id, slug: "rag", title: "Shipping RAG", price_paise: 499900, published: true } : null),
    buyer: async (id) => ({ id, email: `${id}@t.in`, full_name: "Lee", phone_e164: null, state_code: "29", gstin: null, is_suspended: false }),
    isEnrolled: async () => false,
    isAdmin: async (id) => id === OTHER,
    couponByCode: async (code) => (code === "FREE100"
      ? { id: "cf", code, kind: "percent", percent_off: 100, amount_off_paise: null, course_id: null, max_redemptions: null, per_user_limit: 1, starts_at: null, ends_at: null, active: true }
      : null),
    couponUsage: async () => ({ total: 0, byUser: 0 }),
    orderByIdempotency: async (u, k) => [...orders.values()].find((o) => o.user_id === u && o.idem === k) ?? null,
    insertOrder: async (o) => {
      const row = { id: `00000000-0000-4000-8000-00000000000${++n}`, user_id: o.userId, course_id: o.courseId, course_title: o.courseTitle,
        status: "created", total_paise: o.quote.totalPaise, razorpay_order_id: null, buyer: o.buyer, quote: o.quote as Quote, idem: o.idempotencyKey };
      orders.set(row.id, row);
      return row;
    },
    setRazorpayOrderId: async (id, r) => void (orders.get(id)!.razorpay_order_id ??= r),
    order: async (id) => orders.get(id) ?? null,
    orderByRazorpayId: async (r) => [...orders.values()].find((o) => o.razorpay_order_id === r) ?? null,
    markPaid: async (id, p) => {
      const o = orders.get(id)!;
      if (p && p.amount !== o.total_paise) throw Object.assign(new Error("payment amount mismatch"), { code: "22023" });
      paidCalls.push(id);
      const newly = o.status !== "paid";
      o.status = "paid";
      return { order_id: id, newly_paid: newly, invoice_id: null, invoice_number: newly ? "AIA/2627/000001" : "AIA/2627/000001" };
    },
    recordPayment: async (_id, p) => void payments.push(p),
    claimWebhook: async (id): Promise<WebhookClaim> => {
      const e = events.get(id);
      if (!e) { events.set(id, { processed: false }); return "new"; }
      return e.processed ? "done" : "retry";
    },
    finishWebhook: async (id, result, error) => void events.set(id, { processed: !error, result }),
    listOrders: async () => [],
    invoice: async () => null,
    stats: async () => ({ paid30_paise: 0, paid30_count: 0, pending7_count: 0 }),
    listCoupons: async () => [],
    upsertCoupon: async () => "id",
    setCouponActive: async () => true,
  };
  return { repo, orders, events, paidCalls, payments };
}

function setup() {
  const mem = memRepo();
  let created = 0;
  const fetched: Record<string, RzpPayment> = {};
  const deps: Deps = {
    repo: mem.repo,
    razorpay: {
      keyId: "rzp_test_abc",
      createOrder: async (a) => ({ id: `order_T${++created}`, amount: a.amount, currency: "INR", receipt: a.receipt, status: "created" }),
      fetchPayment: async (id) => fetched[id]!,
    },
    hmacSecret: HMAC, keySecret: KEY_SECRET, webhookSecret: WH_SECRET, seller, brand: "AI Academy",
    ready: async () => true, log: () => {},
  };
  return { app: createApp(deps), mem, fetched, createdCount: () => created };
}

const call = (app: ReturnType<typeof createApp>, path: string, body: unknown, sign = true) => {
  const raw = JSON.stringify(body);
  return app.request(path, { method: "POST", body: raw, headers: sign ? { "x-academy-signature": signRequest(HMAC, "POST", path, raw) } : {} });
};
const webhook = (app: ReturnType<typeof createApp>, body: unknown, eventId: string, secret = WH_SECRET) => {
  const raw = JSON.stringify(body);
  return app.request("/webhooks/razorpay", { method: "POST", body: raw, headers: {
    "x-razorpay-signature": createHmac("sha256", secret).update(raw).digest("hex"), "x-razorpay-event-id": eventId } });
};

describe("billing API", () => {
  it("rejects unsigned internal calls", async () => {
    const { app } = setup();
    expect((await call(app, "/v1/quote", { userId: USER, courseId: COURSE }, false)).status).toBe(401);
  });

  it("quotes IGST for an out-of-state buyer", async () => {
    const { app } = setup();
    const r = await call(app, "/v1/quote", { userId: USER, courseId: COURSE });
    expect(r.status).toBe(200);
    expect((await r.json()).quote).toMatchObject({ supplyType: "inter", igstPaise: 89982, totalPaise: 589882 });
  });

  it("creates one Razorpay order per idempotency key", async () => {
    const { app, createdCount } = setup();
    const body = { userId: USER, courseId: COURSE, idempotencyKey: "checkout-key-1" };
    const a = await (await call(app, "/v1/orders", body)).json();
    const b = await (await call(app, "/v1/orders", body)).json();
    expect(a).toMatchObject({ free: false, razorpayOrderId: "order_T1", keyId: "rzp_test_abc" });
    expect(b.orderId).toBe(a.orderId);
    expect(createdCount()).toBe(1);
  });

  it("fulfils a 100% coupon without the gateway", async () => {
    const { app, mem, createdCount } = setup();
    const r = await (await call(app, "/v1/orders", { userId: USER, courseId: COURSE, idempotencyKey: "free-key-01", couponCode: "free100" })).json();
    expect(r).toMatchObject({ free: true });
    expect(mem.paidCalls).toEqual([r.orderId]);
    expect(createdCount()).toBe(0);
  });

  it("rejects an unknown coupon with a friendly message", async () => {
    const { app } = setup();
    const r = await call(app, "/v1/quote", { userId: USER, courseId: COURSE, couponCode: "NOPE" });
    expect(r.status).toBe(422);
    expect((await r.json()).error).toBe("coupon_not_found");
  });

  it("verify: bad signature -> 422, valid + captured -> paid; other user's order -> 404", async () => {
    const { app, fetched, mem } = setup();
    const o = await (await call(app, "/v1/orders", { userId: USER, courseId: COURSE, idempotencyKey: "verify-key-1" })).json();
    const sig = createHmac("sha256", KEY_SECRET).update(`${o.razorpayOrderId}|pay_P1`).digest("hex");
    const base = { userId: USER, orderId: o.orderId, razorpayOrderId: o.razorpayOrderId, razorpayPaymentId: "pay_P1" };
    expect((await call(app, "/v1/payments/verify", { ...base, razorpaySignature: "0".repeat(64) })).status).toBe(422);
    expect((await call(app, "/v1/payments/verify", { ...base, userId: OTHER, razorpaySignature: sig })).status).toBe(404);
    fetched.pay_P1 = { id: "pay_P1", order_id: o.razorpayOrderId, amount: 589882, currency: "INR", status: "captured", method: "upi" };
    const r = await (await call(app, "/v1/payments/verify", { ...base, razorpaySignature: sig })).json();
    expect(r).toMatchObject({ status: "paid" });
    expect(mem.paidCalls).toEqual([o.orderId]);
  });

  it("verify: authorized-but-not-captured stays pending", async () => {
    const { app, fetched, mem } = setup();
    const o = await (await call(app, "/v1/orders", { userId: USER, courseId: COURSE, idempotencyKey: "verify-key-2" })).json();
    const sig = createHmac("sha256", KEY_SECRET).update(`${o.razorpayOrderId}|pay_P2`).digest("hex");
    fetched.pay_P2 = { id: "pay_P2", order_id: o.razorpayOrderId, amount: 589882, currency: "INR", status: "authorized", method: "card" };
    const r = await (await call(app, "/v1/payments/verify", { userId: USER, orderId: o.orderId, razorpayOrderId: o.razorpayOrderId, razorpayPaymentId: "pay_P2", razorpaySignature: sig })).json();
    expect(r.status).toBe("pending");
    expect(mem.paidCalls).toEqual([]);
  });
});

describe("Razorpay webhook", () => {
  async function paidEvent() {
    const s = setup();
    const o = await (await call(s.app, "/v1/orders", { userId: USER, courseId: COURSE, idempotencyKey: "webhook-key-1" })).json();
    const payment = { id: "pay_W1", order_id: o.razorpayOrderId, amount: 589882, currency: "INR", status: "captured", method: "netbanking" };
    return { ...s, o, event: { event: "order.paid", payload: { payment: { entity: payment }, order: { entity: { id: o.razorpayOrderId, status: "paid" } } } } };
  }

  it("rejects a bad signature with 400 and touches nothing", async () => {
    const { app, event, mem } = await paidEvent();
    expect((await webhook(app, event, "evt_1", "wrong-secret")).status).toBe(400);
    expect(mem.events.size).toBe(0);
  });

  it("fulfils once; duplicate deliveries are acked", async () => {
    const { app, event, mem, o } = await paidEvent();
    const a = await webhook(app, event, "evt_1");
    expect(await a.json()).toMatchObject({ ok: true, result: "paid" });
    expect(await (await webhook(app, event, "evt_1")).json()).toMatchObject({ duplicate: true });
    // same payment, different event (payment.captured after order.paid) -> idempotent
    expect(await (await webhook(app, { ...event, event: "payment.captured" }, "evt_2")).json()).toMatchObject({ result: "already_paid" });
    expect(mem.paidCalls).toEqual([o.orderId, o.orderId]);
  });

  it("acks amount mismatches as rejected (no retry storm) and never fulfils", async () => {
    const { app, event, mem } = await paidEvent();
    event.payload.payment.entity.amount = 100;
    const r = await webhook(app, event, "evt_3");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ result: "rejected" });
    expect(mem.paidCalls).toEqual([]);
  });

  it("records payment.failed without changing the order; ignores unknown orders", async () => {
    const { app, event, mem, o } = await paidEvent();
    const failed = { event: "payment.failed", payload: { payment: { entity: { ...event.payload.payment.entity, status: "failed" } } } };
    expect(await (await webhook(app, failed, "evt_4")).json()).toMatchObject({ result: "recorded:failed" });
    expect(mem.orders.get(o.orderId)!.status).toBe("created");
    const stranger = { event: "order.paid", payload: { payment: { entity: { ...event.payload.payment.entity, order_id: "order_ELSE" } } } };
    expect(await (await webhook(app, stranger, "evt_5")).json()).toMatchObject({ result: "ignored:unknown_order" });
  });
});

describe("invoice PDF", () => {
  it("renders a PDF from an invoice snapshot", async () => {
    const inv: InvoiceRow = {
      id: "i", order_id: "o", user_id: USER, number: "AIA/2627/000001", issued_at: "2026-12-19T10:00:00Z",
      seller: { legal_name: seller.legal_name, gstin: seller.gstin, state_code: "27", address: seller.address, email: null },
      buyer: { name: "Lee Learner", email: "lee@t.in", phone: null, state_code: "29", gstin: null },
      sac_code: "999293", description: "Online course: Shipping RAG", supply_type: "inter", place_of_supply: "29",
      list_paise: 499900, discount_paise: 0, taxable_paise: 499900, gst_rate_bp: 1800, cgst_paise: 0, sgst_paise: 0,
      igst_paise: 89982, total_paise: 589882, payment_id: "pay_1", payment_method: "upi", coupon_code: null,
    };
    const pdf = await renderInvoicePdf(inv, "AI Academy");
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1500);
  }, 20_000);
});
