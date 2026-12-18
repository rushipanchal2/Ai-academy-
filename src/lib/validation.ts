import { z } from "zod";
import { APP_ROLES } from "@/lib/database.types";

export type ActionState = {
  ok?: boolean;
  message?: string;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

export const fieldErrors = (error: z.ZodError) =>
  z.flattenError(error).fieldErrors as Record<string, string[] | undefined>;

const email = z.email("Enter a valid email").trim().toLowerCase().max(254);
const password = z
  .string()
  .min(10, "At least 10 characters")
  .max(72, "At most 72 characters") // bcrypt input limit
  .regex(/[a-z]/, "Add a lowercase letter")
  .regex(/[A-Z]/, "Add an uppercase letter")
  .regex(/[0-9]/, "Add a number");

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Required").max(72),
  next: z.string().optional(),
});

export const signUpSchema = z.object({
  fullName: z.string().trim().min(1, "Required").max(120),
  email,
  password,
});

export const forgotPasswordSchema = z.object({ email });

export const updatePasswordSchema = z
  .object({ password, confirm: z.string() })
  .refine((d) => d.password === d.confirm, { path: ["confirm"], message: "Passwords don't match" });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v));

export const profileSchema = z.object({
  fullName: z.string().trim().min(1, "Required").max(120),
  headline: optionalText(160),
  bio: optionalText(2000),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, ""))
    .refine((v) => v === "" || /^\+[1-9][0-9]{7,14}$/.test(v), "Use E.164, e.g. +919876543210")
    .transform((v) => (v === "" ? null : v)),
  avatarUrl: z
    .string()
    .trim()
    .max(2048)
    .refine((v) => v === "" || /^https:\/\/[^\s]+$/.test(v), "Must be an https URL")
    .transform((v) => (v === "" ? null : v)),
});

export const setRoleSchema = z.object({
  userId: z.uuid(),
  role: z.enum(APP_ROLES),
  grant: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const setSuspendedSchema = z.object({
  userId: z.uuid(),
  suspended: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const userSearchSchema = z.object({
  q: z.string().trim().max(120).optional().catch(undefined),
  role: z.enum(APP_ROLES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});
