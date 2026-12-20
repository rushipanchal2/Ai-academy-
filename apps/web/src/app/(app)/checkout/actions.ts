"use server";
import { refresh } from "next/cache";
import { z } from "zod";
import { couponCode, type CheckoutOrder, type Quote } from "@academy/shared/billing";
import { getSessionUser } from "@/lib/auth/dal";
import { BillingError, billing } from "@/lib/billing/client";
import { rateLimit, tooManyMessage } from "@/lib/security/rate-limit";

type Result<T> = { ok: true; data: T } | { ok: false; message: string; code?: string };

/** Auth + rate limit + Zod for JSON-argument server actions (the checkout client calls these directly, not via forms). */
function authed<S extends z.ZodType, T>(schema: S, fn: (input: z.output<S>, userId: string) => Promise<T>) {
  return async (input: unknown): Promise<Result<T>> => {
    const user = await getSessionUser();
    if (!user || user.profile.is_suspended) return { ok: false, message: "Please sign in again.", code: "unauthorized" };
    const rl = await rateLimit("checkout_user", `user:${user.id}`);
    if (!rl.ok) return { ok: false, message: tooManyMessage(rl.retryAfter), code: "rate_limited" };
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input", code: "invalid_request" };
    try {
      return { ok: true, data: await fn(parsed.data, user.id) };
    } catch (err) {
      if (err instanceof BillingError) return { ok: false, message: err.message, code: err.code };
      console.error(JSON.stringify({ level: "error", msg: "checkout action failed", err: String(err) }));
      return { ok: false, message: "Something went wrong. Please try again." };
    }
  };
}

const optionalCoupon = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), couponCode.optional());

export const quoteCheckout = authed(
  z.object({ courseId: z.uuid(), couponCode: optionalCoupon }),
  async (i, userId) => (await billing<{ quote: Quote }>("/v1/quote", { ...i, userId })).quote,
);

export const startCheckout = authed(
  z.object({ courseId: z.uuid(), couponCode: optionalCoupon, idempotencyKey: z.uuid() }),
  async (i, userId) => {
    const order = await billing<CheckoutOrder>("/v1/orders", { ...i, userId });
    if (order.free) refresh();
    return order;
  },
);

export const confirmPayment = authed(
  z.object({
    orderId: z.uuid(),
    razorpayOrderId: z.string().regex(/^order_[A-Za-z0-9]+$/),
    razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/),
    razorpaySignature: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  async (i, userId) => {
    const r = await billing<{ status: "paid" | "pending" | "failed"; invoiceNumber?: string }>("/v1/payments/verify", { ...i, userId });
    if (r.status === "paid") refresh();
    return r;
  },
);
