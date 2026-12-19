import { z } from "zod";
import { couponCode } from "@academy/shared/billing";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optInt = (min: number, max?: number) =>
  z.preprocess(blank, z.coerce.number().int().min(min).max(max ?? Number.MAX_SAFE_INTEGER).optional());
/** datetime-local (IST wall clock) -> ISO with +05:30 */
const istDate = z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).transform((v) => `${v}:00+05:30`).optional());

/** Admin coupon form. Flat amounts are entered in rupees and stored in paise. */
export const couponFormSchema = z.object({
  code: couponCode,
  description: z.preprocess(blank, z.string().trim().max(200).optional()),
  kind: z.enum(["percent", "flat"]),
  percentOff: optInt(1, 100),
  amountOffRupees: z.preprocess(blank, z.coerce.number().positive().max(10_000_000).optional()),
  courseId: z.preprocess(blank, z.uuid().optional()),
  maxRedemptions: optInt(1),
  perUserLimit: z.preprocess(blank, z.coerce.number().int().min(1).max(100).default(1)),
  startsAt: istDate,
  endsAt: istDate,
}).superRefine((v, ctx) => {
  if (v.kind === "percent" && v.percentOff == null) ctx.addIssue({ code: "custom", path: ["percentOff"], message: "Required for a percent coupon" });
  if (v.kind === "flat" && v.amountOffRupees == null) ctx.addIssue({ code: "custom", path: ["amountOffRupees"], message: "Required for a flat coupon" });
  if (v.startsAt && v.endsAt && new Date(v.endsAt) <= new Date(v.startsAt)) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Must be after the start" });
});

export const couponActiveSchema = z.object({ couponId: z.uuid(), active: z.enum(["true", "false"]).transform((v) => v === "true") });
