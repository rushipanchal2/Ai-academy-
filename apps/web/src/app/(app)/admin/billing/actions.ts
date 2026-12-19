"use server";
import { refresh } from "next/cache";
import { action } from "@/lib/action";
import { BillingError, billing } from "@/lib/billing/client";
import { couponActiveSchema, couponFormSchema } from "@/lib/validation/billing";

// Web checks the admin role (action wrapper); billing re-checks it against the DB before any write.

export const saveCoupon = action({ schema: couponFormSchema, roles: ["admin"] }, async (i, user) => {
  try {
    await billing("/v1/admin/coupons/upsert", {
      actorId: user!.id, code: i.code, description: i.description, kind: i.kind,
      percentOff: i.kind === "percent" ? i.percentOff : undefined,
      amountOffPaise: i.kind === "flat" && i.amountOffRupees != null ? Math.round(i.amountOffRupees * 100) : undefined,
      courseId: i.courseId, maxRedemptions: i.maxRedemptions, perUserLimit: i.perUserLimit, startsAt: i.startsAt, endsAt: i.endsAt,
    });
  } catch (err) {
    return { status: "error", message: err instanceof BillingError ? err.message : "Could not save the coupon" };
  }
  refresh();
  return { status: "ok", message: `Saved ${i.code}` };
});

export const setCouponActive = action({ schema: couponActiveSchema, roles: ["admin"] }, async (i, user) => {
  try {
    await billing("/v1/admin/coupons/active", { actorId: user!.id, couponId: i.couponId, active: i.active });
  } catch (err) {
    return { status: "error", message: err instanceof BillingError ? err.message : "Could not update the coupon" };
  }
  refresh();
  return { status: "ok" };
});
