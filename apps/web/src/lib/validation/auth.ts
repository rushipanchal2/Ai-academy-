import { z } from "zod";

// Normalise first: in Zod 4 the format check runs before chained trim/lowercase.
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const otpRequestSchema = z.object({
  email: emailSchema,
  next: z.string().max(512).optional(),
});

export const otpVerifySchema = z.object({
  email: emailSchema,
  token: z.string().trim().regex(/^\d{6,10}$/, "Enter the code from your email"),
  next: z.string().max(512).optional(),
});

export const oauthStartSchema = z.object({
  provider: z.literal("google"),
  next: z.string().max(512).optional(),
});
