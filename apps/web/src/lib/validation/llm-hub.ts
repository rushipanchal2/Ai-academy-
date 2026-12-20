import { z } from "zod";

const alias = z.string().regex(/^[a-z0-9-]{2,64}$/, "Pick an alias");
const num = (min: number, max: number, d: number) => z.coerce.number().min(min).max(max).catch(d);

export const playgroundSchema = z.object({
  alias,
  system: z.string().trim().max(4000).optional().transform((s) => s || undefined),
  prompt: z.string().trim().min(1, "Write a prompt").max(20_000),
  temperature: num(0, 2, 0.4),
  maxTokens: z.coerce.number().int().min(16).max(8000).catch(512),
  sensitive: z.literal("on").optional().transform((v) => v === "on"),
});

const lines = z.string().transform((s) => s.split("\n").map((l) => l.trim()).filter(Boolean));

export const contentSchema = z.object({
  kind: z.enum(["card_deck", "quiz"]),
  alias: alias.optional().or(z.literal("").transform(() => undefined)),
  course: z.string().trim().min(1).max(120),
  lesson: z.string().trim().min(1, "Lesson title is required").max(160),
  objectives: lines.pipe(z.array(z.string().max(200)).min(1, "Add at least one objective").max(8)),
  level: z.enum(["beginner", "intermediate", "advanced"]).catch("beginner"),
  count: z.coerce.number().int().min(3).max(16).catch(8),
  sourceNotes: z.string().trim().max(20_000).optional().transform((s) => s || undefined),
  fresh: z.literal("on").optional().transform((v) => v === "on"),
});

// Provider accounts. Labels are names, never email addresses (they appear in logs and route ids).
const label = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "Lowercase letters, digits and dashes, e.g. gmail-2 (not an email address)")
  .refine((l) => l !== "env", "env is reserved for the hub's own env key");

export const addAccountSchema = z.object({
  provider: z.string().regex(/^[a-z0-9_]+$/, "Pick a provider"),
  label,
  key: z.string().trim().max(1000).optional().transform((k) => k || undefined),
  mode: z.enum(["primary", "standby"]).catch("standby"),
  skipVerify: z.literal("on").optional().transform((v) => v === "on"),
}).catchall(z.unknown()).transform(({ provider, label, key, mode, skipVerify, ...rest }) => ({
  provider, label, key, mode, skipVerify,
  // Provider-specific extras arrive as var_<ENV_NAME> fields (e.g. var_CLOUDFLARE_ACCOUNT_ID); the hub re-validates them.
  vars: Object.fromEntries(Object.entries(rest)
    .filter(([k, v]) => /^var_[A-Z][A-Z0-9_]*$/.test(k) && typeof v === "string" && v.trim())
    .map(([k, v]) => [k.slice(4), String(v).trim().slice(0, 300)])),
}));

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
export const accountOpSchema = z.object({
  id: uuid,
  op: z.enum(["verify", "primary", "standby", "disable", "enable", "remove"]),
});
export const rotateKeySchema = z.object({
  id: uuid,
  key: z.string().trim().min(8, "Paste the new key").max(1000),
});
