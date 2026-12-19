import { z } from "zod";

/**
 * Billing contracts shared by apps/web (BFF) and services/billing.
 * Money is always integer paise. List prices are GST-exclusive.
 */

export const GST_RATE_BP = 1800; // 18% in basis points
export const RAZORPAY_MIN_PAISE = 100; // ₹1: smallest chargeable amount

/** Round-half-up of (amount * bp / 10000) in integer arithmetic. */
export const applyBp = (paise: number, bp: number) => Math.floor((paise * bp + 5000) / 10000);

export type SupplyType = "intra" | "inter";

export type Coupon = {
  id: string;
  code: string;
  kind: "percent" | "flat";
  percent_off: number | null;
  amount_off_paise: number | null;
  course_id: string | null;
  max_redemptions: number | null;
  per_user_limit: number;
  starts_at: string | null;
  ends_at: string | null;
  active: boolean;
};

export type Quote = {
  listPaise: number;
  discountPaise: number;
  taxablePaise: number;
  gstRateBp: number;
  supplyType: SupplyType;
  placeOfSupply: string;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  couponCode: string | null;
};

/**
 * Place of supply for B2B = state of the buyer's GSTIN; B2C = buyer's state on record; unknown = seller's state
 * (IGST Act s.12(2)(b)). Intra-state -> CGST + SGST (half each); inter-state -> IGST.
 */
export function placeOfSupply(seller: string, buyerState: string | null | undefined, buyerGstin?: string | null) {
  const pos = buyerGstin?.slice(0, 2) || buyerState || seller;
  return { placeOfSupply: pos, supplyType: (pos === seller ? "intra" : "inter") as SupplyType };
}

export function couponDiscount(listPaise: number, c: Pick<Coupon, "kind" | "percent_off" | "amount_off_paise">): number {
  const d = c.kind === "percent" ? applyBp(listPaise, (c.percent_off ?? 0) * 100) : (c.amount_off_paise ?? 0);
  return Math.max(0, Math.min(listPaise, d));
}

export function quote(args: {
  listPaise: number;
  sellerState: string;
  buyerState?: string | null;
  buyerGstin?: string | null;
  coupon?: Pick<Coupon, "code" | "kind" | "percent_off" | "amount_off_paise"> | null;
  rateBp?: number;
}): Quote {
  const rateBp = args.rateBp ?? GST_RATE_BP;
  const discountPaise = args.coupon ? couponDiscount(args.listPaise, args.coupon) : 0;
  const taxablePaise = args.listPaise - discountPaise;
  const { placeOfSupply: pos, supplyType } = placeOfSupply(args.sellerState, args.buyerState, args.buyerGstin);
  let cgstPaise = 0, sgstPaise = 0, igstPaise = 0;
  if (supplyType === "intra") {
    cgstPaise = sgstPaise = applyBp(taxablePaise, rateBp / 2);
  } else {
    igstPaise = applyBp(taxablePaise, rateBp);
  }
  return {
    listPaise: args.listPaise, discountPaise, taxablePaise, gstRateBp: rateBp, supplyType, placeOfSupply: pos,
    cgstPaise, sgstPaise, igstPaise, totalPaise: taxablePaise + cgstPaise + sgstPaise + igstPaise,
    couponCode: args.coupon?.code ?? null,
  };
}

export type CouponRejection = "inactive" | "not_started" | "expired" | "wrong_course" | "exhausted" | "already_used" | "below_minimum";

/** Pure eligibility check; `usage` counts paid redemptions. */
export function checkCoupon(
  c: Coupon, ctx: { courseId: string; now: Date; usage: { total: number; byUser: number } },
): CouponRejection | null {
  if (!c.active) return "inactive";
  if (c.starts_at && ctx.now < new Date(c.starts_at)) return "not_started";
  if (c.ends_at && ctx.now >= new Date(c.ends_at)) return "expired";
  if (c.course_id && c.course_id !== ctx.courseId) return "wrong_course";
  if (c.max_redemptions != null && ctx.usage.total >= c.max_redemptions) return "exhausted";
  if (ctx.usage.byUser >= c.per_user_limit) return "already_used";
  return null;
}

export const COUPON_MESSAGES: Record<CouponRejection | "not_found", string> = {
  not_found: "That coupon code doesn't exist.",
  inactive: "That coupon is no longer active.",
  not_started: "That coupon isn't valid yet.",
  expired: "That coupon has expired.",
  wrong_course: "That coupon doesn't apply to this course.",
  exhausted: "That coupon has been fully redeemed.",
  already_used: "You've already used this coupon.",
  below_minimum: "That coupon brings the total below the ₹1 minimum charge.",
};

export const couponCode = z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,31}$/, "3-32 letters, digits, - or _"));

export const GST_STATE_NAMES: Readonly<Record<string, string>> = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman & Nicobar Islands",
  "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};

// ---------------------------------------------------------------------------
// Internal API (web -> billing), HMAC-signed. userId is the DAL-verified caller.
// ---------------------------------------------------------------------------
const uuid = z.uuid();
export const quoteRequest = z.object({ userId: uuid, courseId: uuid, couponCode: couponCode.optional() });
export const createOrderRequest = quoteRequest.extend({ idempotencyKey: z.string().min(8).max(128) });
export const verifyPaymentRequest = z.object({
  userId: uuid,
  orderId: uuid,
  razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/),
  razorpayOrderId: z.string().regex(/^order_[A-Za-z0-9]+$/),
  razorpaySignature: z.string().regex(/^[0-9a-f]{64}$/),
});
export const listOrdersRequest = z.object({ userId: uuid });
export const invoicePdfRequest = z.object({ userId: uuid, invoiceId: uuid });
export const adminRequest = z.object({ actorId: uuid });
export const adminCouponUpsert = adminRequest.extend({
  code: couponCode,
  description: z.string().trim().max(200).optional(),
  kind: z.enum(["percent", "flat"]),
  percentOff: z.coerce.number().int().min(1).max(100).optional(),
  amountOffPaise: z.coerce.number().int().min(1).optional(),
  courseId: uuid.optional(),
  maxRedemptions: z.coerce.number().int().min(1).optional(),
  perUserLimit: z.coerce.number().int().min(1).max(100).default(1),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  endsAt: z.iso.datetime({ offset: true }).optional(),
}).refine((v) => (v.kind === "percent" ? v.percentOff != null : v.amountOffPaise != null), {
  message: "percent coupons need percentOff, flat coupons need amountOffPaise", path: ["kind"],
});
export const adminCouponActive = adminRequest.extend({ couponId: uuid, active: z.boolean() });

export type CheckoutOrder =
  | { free: true; orderId: string; quote: Quote }
  | {
      free: false; orderId: string; quote: Quote; keyId: string; razorpayOrderId: string;
      prefill: { name?: string; email?: string; contact?: string };
    };

export type OrderSummary = {
  id: string; course_id: string; course_title: string; status: string; total_paise: number; created_at: string;
  paid_at: string | null; coupon_code: string | null; invoice_id: string | null; invoice_number: string | null;
  payment_method: string | null; user_id?: string; buyer_email?: string;
};
