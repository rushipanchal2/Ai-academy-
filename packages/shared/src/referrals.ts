import { z } from "zod";

/**
 * Phase 6 contracts: referral codes, payout details, the referral cookie and a TDS preview that mirrors
 * public.referral_request_withdrawal. The database is the source of truth for every amount; these exist so forms
 * reject bad input before a round trip and the UI can explain the numbers.
 */
export const REFERRAL_CODE_RE = /^[A-Z0-9]{4,16}$/;
export const REF_COOKIE = "aia_ref";
export const REF_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;

/** Accepts user-typed codes (" arjun20 "), returns the canonical form or null. */
export function normalizeReferralCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const c = input.trim().toUpperCase();
  return REFERRAL_CODE_RE.test(c) ? c : null;
}

/** Cookie value: "<CODE>.<click uuid>" (click optional). Anything else is ignored. */
export function parseRefCookie(value: string | undefined): { code: string; clickId: string | null } | null {
  if (!value || value.length > 64) return null;
  const [rawCode, rawClick] = value.split(".", 2);
  const code = normalizeReferralCode(rawCode);
  if (!code) return null;
  const click = z.uuid().safeParse(rawClick);
  return { code, clickId: click.success ? click.data : null };
}
export function formatRefCookie(code: string, clickId: string | null): string {
  return clickId ? `${code}.${clickId}` : code;
}

export const referralCode = z.string().trim().toUpperCase().regex(REFERRAL_CODE_RE, "4–16 letters or digits");
export const upiVpa = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{2,128}@[a-z][a-z0-9]{1,63}$/, "Enter a UPI ID like name@okaxis");
export const ifsc = z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter an 11-character IFSC like HDFC0001234");
export const bankAccountNumber = z.string().trim().regex(/^[0-9]{9,18}$/, "9–18 digits");
export const pan = z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Enter a PAN like ABCDE1234F");

export const WITHDRAWAL_STATUSES = ["requested", "approved", "processing", "paid", "rejected", "cancelled", "failed"] as const;
export type WithdrawalStatus = (typeof WITHDRAWAL_STATUSES)[number];

export type TdsTerms = { tds_rate_bp: number; tds_no_pan_rate_bp: number; tds_threshold_paise: number };

/**
 * TDS on a new withdrawal (Income-tax Act 2025 s.393, ex-194H), computed on the FY's cumulative gross once it
 * passes the threshold, minus TDS already deducted this FY. Same maths as the SQL; the SQL result is what counts.
 */
export function tdsPreview(amountPaise: number, fy: { gross_paise: number; tds_paise: number }, hasPan: boolean, t: TdsTerms) {
  const rate = hasPan ? t.tds_rate_bp : t.tds_no_pan_rate_bp;
  const total = fy.gross_paise + amountPaise;
  let tds = 0;
  if (total > t.tds_threshold_paise) {
    tds = Math.max(0, Math.round((total * rate) / 10000) - fy.tds_paise);
    tds = Math.min(tds, amountPaise - 100);
  }
  return { tdsPaise: Math.max(tds, 0), netPaise: amountPaise - Math.max(tds, 0), rateBp: tds > 0 ? rate : 0 };
}

/** Commission on a paid order: floor(taxable * rate / 10000), GST excluded (CHECK-enforced in SQL). */
export function commissionPaise(taxablePaise: number, rateBp: number): number {
  return Math.floor((taxablePaise * rateBp) / 10000);
}
