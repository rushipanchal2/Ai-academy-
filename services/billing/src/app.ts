import { Hono, type Context } from "hono";
import type { z } from "zod";
import {
  COUPON_MESSAGES, RAZORPAY_MIN_PAISE, adminCouponActive, adminCouponUpsert, adminRequest, checkCoupon, createOrderRequest,
  invoicePdfRequest, listOrdersRequest, quote, quoteRequest, verifyPaymentRequest, type CheckoutOrder, type Quote,
} from "@academy/shared/billing";
import { SIGNATURE_HEADER, verifyRequest } from "@academy/shared/service-auth";
import type { Seller } from "./config.js";
import { renderInvoicePdf } from "./invoice-pdf.js";
import { verifyCheckoutSignature, verifyWebhookSignature, type Razorpay, type RzpPayment } from "./razorpay.js";
import type { BillingRepo, Buyer, CourseRow } from "./repo.js";

export type Deps = {
  repo: BillingRepo;
  razorpay: Razorpay;
  hmacSecret: string;
  keySecret: string;
  webhookSecret: string;
  seller: Seller;
  brand: string;
  ready: () => Promise<boolean>;
  now?: () => Date;
  log?: (level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>) => void;
};

/** Client-visible failure: { error: code, message }. */
class Fail extends Error {
  constructor(public status: 400 | 403 | 404 | 409 | 422, public code: string, message: string) { super(message); }
}

const MAX_BODY = 64 * 1024;

export function createApp(d: Deps) {
  const app = new Hono();
  const now = d.now ?? (() => new Date());
  const log = d.log ?? ((level, msg, extra) => console[level === "info" ? "log" : level](JSON.stringify({ level, msg, ...extra })));

  /** Reads + HMAC-verifies an internal request, then Zod-parses it. */
  async function signed<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
    const raw = await c.req.text();
    if (raw.length > MAX_BODY) throw new Fail(422, "payload_too_large", "Payload too large");
    if (!verifyRequest(d.hmacSecret, c.req.header(SIGNATURE_HEADER), "POST", c.req.path, raw)) {
      throw Object.assign(new Error("unauthorized"), { unauthorized: true });
    }
    let json: unknown;
    try { json = JSON.parse(raw); } catch { throw new Fail(400, "invalid_json", "Invalid JSON"); }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new Fail(422, "invalid_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return parsed.data;
  }

  async function requireAdmin(actorId: string) {
    if (!(await d.repo.isAdmin(actorId))) throw new Fail(403, "forbidden", "Admins only");
  }

  /** Validates buyer + course and prices the purchase. Shared by /quote and /orders. */
  async function price(userId: string, courseId: string, code?: string): Promise<{ q: Quote; buyer: Buyer; course: CourseRow; couponId: string | null }> {
    const [buyer, course] = await Promise.all([d.repo.buyer(userId), d.repo.course(courseId)]);
    if (!buyer || buyer.is_suspended) throw new Fail(403, "forbidden", "Account not allowed to purchase");
    if (!course || !course.published) throw new Fail(404, "course_not_found", "Course not found");
    if (course.price_paise <= 0) throw new Fail(409, "free_course", "This course is free; enroll directly");
    if (await d.repo.isEnrolled(userId, courseId)) throw new Fail(409, "already_enrolled", "You already have access to this course");

    let coupon = null;
    if (code) {
      coupon = await d.repo.couponByCode(code);
      if (!coupon) throw new Fail(422, "coupon_not_found", COUPON_MESSAGES.not_found);
      const why = checkCoupon(coupon, { courseId, now: now(), usage: await d.repo.couponUsage(coupon.id, userId) });
      if (why) throw new Fail(422, `coupon_${why}`, COUPON_MESSAGES[why]);
    }
    const q = quote({ listPaise: course.price_paise, sellerState: d.seller.state_code, buyerState: buyer.state_code, buyerGstin: buyer.gstin, coupon });
    if (q.totalPaise > 0 && q.totalPaise < RAZORPAY_MIN_PAISE) throw new Fail(422, "coupon_below_minimum", COUPON_MESSAGES.below_minimum);
    return { q, buyer, course, couponId: coupon?.id ?? null };
  }

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/ready", async (c) => ((await d.ready()) ? c.json({ ok: true }) : c.json({ ok: false }, 503)));

  // ---------------------------------------------------------------- learner (internal, signed by web)
  app.post("/v1/quote", async (c) => {
    const r = await signed(c, quoteRequest);
    const { q } = await price(r.userId, r.courseId, r.couponCode);
    return c.json({ quote: q });
  });

  /**
   * Idempotent on (userId, idempotencyKey). Our row is written BEFORE the Razorpay call (receipt = our order id),
   * so a crash between the two is healed by the retry: the row exists, razorpay_order_id is null, we create it.
   */
  app.post("/v1/orders", async (c) => {
    const r = await signed(c, createOrderRequest);
    let order = await d.repo.orderByIdempotency(r.userId, r.idempotencyKey);
    if (!order) {
      const { q, buyer, course, couponId } = await price(r.userId, r.courseId, r.couponCode);
      order = await d.repo.insertOrder({
        userId: r.userId, courseId: course.id, courseTitle: course.title, quote: q, couponId, idempotencyKey: r.idempotencyKey,
        buyer: { name: buyer.full_name, email: buyer.email, phone: buyer.phone_e164, state_code: buyer.state_code, gstin: buyer.gstin },
      });
    }
    if (order.course_id !== r.courseId) throw new Fail(409, "idempotency_conflict", "Idempotency key reused for another course");
    if (order.status !== "created" && order.status !== "paid") throw new Fail(409, "order_closed", "Order is closed; start a new checkout");

    if (order.quote.totalPaise === 0) {
      await d.repo.markPaid(order.id, null, d.seller); // 100% coupon: fulfil now, no gateway
      return c.json({ free: true, orderId: order.id, quote: order.quote } satisfies CheckoutOrder);
    }
    if (!order.razorpay_order_id) {
      const rzp = await d.razorpay.createOrder({
        amount: order.quote.totalPaise, receipt: order.id,
        notes: { order_id: order.id, course_id: order.course_id, user_id: order.user_id },
      });
      if (rzp.amount !== order.quote.totalPaise) throw new Error("razorpay order amount mismatch");
      await d.repo.setRazorpayOrderId(order.id, rzp.id);
      order = (await d.repo.order(order.id))!;
    }
    return c.json({
      free: false, orderId: order.id, quote: order.quote, keyId: d.razorpay.keyId, razorpayOrderId: order.razorpay_order_id!,
      prefill: { name: order.buyer.name ?? undefined, email: order.buyer.email, contact: order.buyer.phone ?? undefined },
    } satisfies CheckoutOrder);
  });

  /**
   * Checkout success callback (fast path for UX). Signature check alone is not trusted for fulfilment:
   * we fetch the payment from Razorpay and require captured + matching order + amount. The webhook is the
   * source of truth and converges to the same state via the same idempotent DB function.
   */
  app.post("/v1/payments/verify", async (c) => {
    const r = await signed(c, verifyPaymentRequest);
    const order = await d.repo.order(r.orderId);
    if (!order || order.user_id !== r.userId) throw new Fail(404, "order_not_found", "Order not found");
    if (!order.razorpay_order_id || order.razorpay_order_id !== r.razorpayOrderId
        || !verifyCheckoutSignature(d.keySecret, order.razorpay_order_id, r.razorpayPaymentId, r.razorpaySignature)) {
      log("warn", "checkout signature mismatch", { orderId: order.id });
      throw new Fail(422, "bad_signature", "Payment could not be verified");
    }
    if (order.status === "paid") return c.json({ status: "paid", orderId: order.id });
    const p = await d.razorpay.fetchPayment(r.razorpayPaymentId);
    if (p.order_id !== order.razorpay_order_id) throw new Fail(422, "bad_payment", "Payment does not belong to this order");
    if (p.status !== "captured") {
      await d.repo.recordPayment(order.id, p);
      return c.json({ status: p.status === "failed" ? "failed" : "pending", orderId: order.id });
    }
    const res = await d.repo.markPaid(order.id, p, d.seller);
    log("info", "order paid", { orderId: order.id, via: "checkout", newly: res.newly_paid });
    return c.json({ status: "paid", orderId: order.id, invoiceNumber: res.invoice_number });
  });

  app.post("/v1/orders/list", async (c) => {
    const r = await signed(c, listOrdersRequest);
    return c.json({ orders: await d.repo.listOrders({ userId: r.userId, limit: 100 }) });
  });

  /** Owner, or an admin, may download. Rendered on demand from the immutable invoice snapshot. */
  app.post("/v1/invoices/pdf", async (c) => {
    const r = await signed(c, invoicePdfRequest);
    const inv = await d.repo.invoice(r.invoiceId);
    if (!inv || (inv.user_id !== r.userId && !(await d.repo.isAdmin(r.userId)))) throw new Fail(404, "invoice_not_found", "Invoice not found");
    const pdf = await renderInvoicePdf(inv, d.brand);
    return c.body(new Uint8Array(pdf), 200, {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="invoice-${inv.number.replaceAll("/", "-")}.pdf"`,
      "cache-control": "private, no-store",
    });
  });

  // ---------------------------------------------------------------- admin (internal; web checks role, we re-check)
  app.post("/v1/admin/orders", async (c) => {
    const r = await signed(c, adminRequest);
    await requireAdmin(r.actorId);
    const [orders, stats] = await Promise.all([d.repo.listOrders({ limit: 200 }), d.repo.stats()]);
    return c.json({ orders, stats });
  });
  app.post("/v1/admin/coupons", async (c) => {
    const r = await signed(c, adminRequest);
    await requireAdmin(r.actorId);
    return c.json({ coupons: await d.repo.listCoupons() });
  });
  app.post("/v1/admin/coupons/upsert", async (c) => {
    const r = await signed(c, adminCouponUpsert);
    await requireAdmin(r.actorId);
    if (r.courseId) {
      const course = await d.repo.course(r.courseId);
      if (!course) throw new Fail(404, "course_not_found", "Course not found");
    }
    const id = await d.repo.upsertCoupon({
      code: r.code, description: r.description ?? null, kind: r.kind,
      percent_off: r.kind === "percent" ? r.percentOff! : null, amount_off_paise: r.kind === "flat" ? r.amountOffPaise! : null,
      course_id: r.courseId ?? null, max_redemptions: r.maxRedemptions ?? null, per_user_limit: r.perUserLimit,
      starts_at: r.startsAt ?? null, ends_at: r.endsAt ?? null, active: true, created_by: r.actorId,
    });
    log("info", "coupon upserted", { code: r.code, actorId: r.actorId });
    return c.json({ id });
  });
  app.post("/v1/admin/coupons/active", async (c) => {
    const r = await signed(c, adminCouponActive);
    await requireAdmin(r.actorId);
    if (!(await d.repo.setCouponActive(r.couponId, r.active))) throw new Fail(404, "coupon_not_found", "Coupon not found");
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- Razorpay webhook (public via web proxy)
  /**
   * 1. HMAC over the RAW body (before any parsing) with the webhook secret -> 400 if bad (no info leak).
   * 2. Inbox dedupe on x-razorpay-event-id; replays of processed events are acked with 200.
   * 3. Events may arrive in any order; every handler is idempotent and never downgrades state.
   * 4. Non-2xx makes Razorpay retry, so only transient failures return 500.
   */
  app.post("/webhooks/razorpay", async (c) => {
    const raw = await c.req.text();
    if (raw.length > 256 * 1024) return c.json({ error: "payload_too_large" }, 413);
    if (!verifyWebhookSignature(d.webhookSecret, raw, c.req.header("x-razorpay-signature"))) {
      log("warn", "webhook signature mismatch");
      return c.json({ error: "invalid_signature" }, 400);
    }
    const body = JSON.parse(raw) as {
      event: string; created_at?: number;
      payload?: { payment?: { entity?: RzpPayment }; order?: { entity?: { id: string; status: string } } };
    };
    const payment = body.payload?.payment?.entity;
    const eventId = c.req.header("x-razorpay-event-id")
      ?? `${body.event}:${payment?.id ?? body.payload?.order?.entity?.id ?? "unknown"}:${body.created_at ?? ""}`;

    const claim = await d.repo.claimWebhook(eventId, body.event, body);
    if (claim === "done") return c.json({ ok: true, duplicate: true });

    try {
      const result = await handleEvent(body.event, payment);
      await d.repo.finishWebhook(eventId, result);
      log("info", "webhook processed", { eventId, event: body.event, result });
      return c.json({ ok: true, result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if ((err as { code?: string }).code === "22023") {
        // Permanent (amount mismatch, not captured): retrying can't fix it. Ack + keep for manual review.
        await d.repo.finishWebhook(eventId, `rejected:${msg}`);
        log("error", "webhook rejected", { eventId, event: body.event, err: msg });
        return c.json({ ok: false, result: "rejected" });
      }
      await d.repo.finishWebhook(eventId, "error", msg);
      log("error", "webhook failed", { eventId, event: body.event, err: msg });
      return c.json({ error: "processing_failed" }, 500);
    }
  });

  async function handleEvent(event: string, payment: RzpPayment | undefined): Promise<string> {
    if (!payment?.order_id) return "ignored:no_payment";
    const order = await d.repo.orderByRazorpayId(payment.order_id);
    if (!order) return "ignored:unknown_order"; // another integration on the same Razorpay account
    switch (event) {
      case "payment.captured":
      case "order.paid": {
        if (payment.status !== "captured") return `ignored:status_${payment.status}`;
        const r = await d.repo.markPaid(order.id, payment, d.seller);
        return r.newly_paid ? "paid" : "already_paid";
      }
      case "payment.authorized":
      case "payment.failed":
        await d.repo.recordPayment(order.id, payment);
        return `recorded:${payment.status}`;
      default:
        return "ignored:event";
    }
  }

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    if (err instanceof Fail) return c.json({ error: err.code, message: err.message }, err.status);
    if ((err as { unauthorized?: boolean }).unauthorized) return c.json({ error: "unauthorized" }, 401);
    if ((err as { code?: string }).code === "22023") {
      log("error", "payment rejected", { err: err.message, path: c.req.path });
      return c.json({ error: "payment_rejected", message: "Payment could not be matched to this order" }, 422);
    }
    log("error", "unhandled", { err: err.message, path: c.req.path });
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
