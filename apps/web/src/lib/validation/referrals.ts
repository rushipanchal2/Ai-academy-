import { z } from "zod";
import { bankAccountNumber, ifsc, pan, referralCode, upiVpa, WITHDRAWAL_STATUSES } from "@academy/shared/referrals";

const optional = <S extends z.ZodType>(s: S) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), s.optional());
/** "1,500.50" -> 150050 paise. */
const rupees = z.string().trim().transform((v) => v.replace(/,/g, ""))
  .pipe(z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter an amount in rupees"))
  .transform((v) => Math.round(Number(v) * 100));
/** "2.5" -> 250 basis points. */
const percent = (max: number) => z.string().trim()
  .pipe(z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, "Enter a percentage"))
  .transform((v) => Math.round(Number(v) * 100))
  .refine((bp) => bp <= max * 100, `At most ${max}%`);
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const reason = z.string().trim().min(3, "Give a reason (3+ characters)").max(500);

export const attributeCodeForm = z.object({ code: referralCode });
export const vanityCodeForm = z.object({ code: referralCode });
export const payoutForm = z.discriminatedUnion("method", [
  z.object({ method: z.literal("upi"), upiVpa: upiVpa, pan: optional(pan) }),
  z.object({ method: z.literal("bank"), bankAccountName: z.string().trim().min(2).max(120), bankIfsc: ifsc,
             bankAccountNumber: bankAccountNumber, pan: optional(pan) }),
]);
export const withdrawalForm = z.object({ amount: rupees, idempotencyKey: z.uuid() });
export const withdrawalIdForm = z.object({ id: z.uuid() });

export const decideWithdrawalForm = z.object({
  id: z.uuid(),
  approve: z.enum(["true", "false"]).transform((v) => v === "true"),
  note: optional(z.string().trim().max(500)),
}).refine((v) => v.approve || (v.note?.length ?? 0) >= 3, { path: ["note"], message: "Give a reason (3+ characters)" });
export const markPaidForm = z.object({ id: z.uuid(), utr: z.string().trim().regex(/^[A-Za-z0-9]{6,40}$/, "6–40 letters or digits") });
export const markFailedForm = z.object({ id: z.uuid(), note: reason });
export const orderReasonForm = z.object({ orderId: z.uuid(), reason });
export const orderIdForm = z.object({ orderId: z.uuid() });
export const accountUpdateForm = z.object({
  userId: z.uuid(),
  status: z.enum(["active", "suspended"]),
  ratePct: optional(percent(50)),
  reason: optional(z.string().trim().max(500)),
}).refine((v) => v.status === "active" || (v.reason?.length ?? 0) >= 3, { path: ["reason"], message: "Give a reason (3+ characters)" });
export const settingsForm = z.object({
  referralPct: percent(50),
  affiliatePct: percent(50),
  attributionDays: int(1, 730),
  holdDays: int(0, 180),
  minWithdrawal: rupees.refine((p) => p >= 100, "At least ₹1"),
  tdsPct: percent(30),
  tdsNoPanPct: percent(30),
  tdsThreshold: rupees,
});
export const withdrawalsQuery = z.object({ status: z.enum(["open", ...WITHDRAWAL_STATUSES]).optional().catch(undefined) });
