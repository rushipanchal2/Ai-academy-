import { z } from "zod";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optionalText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable());

/** Indian mobile numbers are normalised to E.164 (+91XXXXXXXXXX). Other countries must include "+". */
export function normalisePhone(raw: string): string | null {
  const digits = raw.replace(/[\s\-()]/g, "");
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  return null;
}

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const profileUpdateSchema = z
  .object({
    full_name: z.preprocess(blankToNull, z.string().trim().min(1).max(120).nullable()),
    headline: optionalText(160),
    bio: optionalText(2000),
    avatar_url: z.preprocess(blankToNull, z.url({ protocol: /^https$/ }).max(2048).nullable()),
    phone_e164: z.preprocess(blankToNull, z.string().max(20).nullable()).transform((v, ctx) => {
      if (v === null) return null;
      const n = normalisePhone(v);
      if (!n) {
        ctx.addIssue({ code: "custom", message: "Enter a valid mobile number" });
        return z.NEVER;
      }
      return n;
    }),
    state_code: z.preprocess(blankToNull, z.string().regex(/^\d{2}$/, "Select a state").nullable()),
    gstin: z.preprocess(
      (v) => (typeof v === "string" ? blankToNull(v.toUpperCase().replace(/\s/g, "")) : v),
      z.string().regex(GSTIN_RE, "Invalid GSTIN").nullable(),
    ),
  })
  .refine((p) => !p.gstin || !p.state_code || p.gstin.slice(0, 2) === p.state_code, {
    message: "GSTIN state code must match the selected state",
    path: ["gstin"],
  });

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
