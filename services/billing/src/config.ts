import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().default(8082),
  APP_ENV: z.enum(["development", "test", "production"]).default("development"),
  // LOGIN user that is a member of `billing_service` (see migration 20261219000100). Serverless: use the
  // Supavisor transaction pooler (port 6543) with user `billing_app.<project-ref>`.
  BILLING_DATABASE_URL: z.string().startsWith("postgres"),
  INTERNAL_HMAC_SECRET: z.string().min(32),
  RAZORPAY_KEY_ID: z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]+$/),
  RAZORPAY_KEY_SECRET: z.string().min(8),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(8),
  // Live keys are refused unless explicitly allowed (and never outside production).
  ALLOW_LIVE_PAYMENTS: z.enum(["true", "false"]).default("false"),
  RAZORPAY_API_BASE: z.url().default("https://api.razorpay.com"),
  // Seller (supplier) details printed on every GST invoice.
  SELLER_LEGAL_NAME: z.string().min(2),
  SELLER_GSTIN: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).optional(),
  SELLER_STATE_CODE: z.string().regex(/^[0-9]{2}$/),
  SELLER_ADDRESS: z.string().min(5),
  SELLER_EMAIL: z.email().optional(),
  INVOICE_PREFIX: z.string().regex(/^[A-Z]{1,4}$/).default("AIA"),
  SAC_CODE: z.string().regex(/^[0-9]{6}$/).default("999293"),
  BRAND_NAME: z.string().default("AI Academy"),
}).superRefine((c, ctx) => {
  if (c.RAZORPAY_KEY_ID.startsWith("rzp_live_") && (c.APP_ENV !== "production" || c.ALLOW_LIVE_PAYMENTS !== "true")) {
    ctx.addIssue({ code: "custom", path: ["RAZORPAY_KEY_ID"], message: "live Razorpay keys need APP_ENV=production and ALLOW_LIVE_PAYMENTS=true" });
  }
  if (c.APP_ENV === "production" && !c.SELLER_GSTIN) {
    // Charging 18% GST requires registration; refuse to issue "tax" invoices in production without a GSTIN.
    ctx.addIssue({ code: "custom", path: ["SELLER_GSTIN"], message: "required in production" });
  }
  if (c.SELLER_GSTIN && c.SELLER_GSTIN.slice(0, 2) !== c.SELLER_STATE_CODE) {
    ctx.addIssue({ code: "custom", path: ["SELLER_STATE_CODE"], message: "must match the first two digits of SELLER_GSTIN" });
  }
});
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => schema.parse(env);

export type Seller = {
  legal_name: string; gstin: string | null; state_code: string; address: string; email: string | null;
  invoice_prefix: string; sac_code: string;
};
export const sellerFrom = (c: Config): Seller => ({
  legal_name: c.SELLER_LEGAL_NAME, gstin: c.SELLER_GSTIN ?? null, state_code: c.SELLER_STATE_CODE,
  address: c.SELLER_ADDRESS, email: c.SELLER_EMAIL ?? null, invoice_prefix: c.INVOICE_PREFIX, sac_code: c.SAC_CODE,
});
