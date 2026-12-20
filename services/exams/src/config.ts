import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().default(8084),
  APP_ENV: z.enum(["development", "test", "production"]).default("development"),
  // LOGIN user in `exams_service` (migration 20261219000700). Serverless/embedded: Supavisor transaction pooler :6543.
  EXAMS_DATABASE_URL: z.string().startsWith("postgres"),
  INTERNAL_HMAC_SECRET: z.string().min(32),
  // Unset hub => no AI grading; subjective answers stay queued for staff.
  LLM_HUB_URL: z.url().optional(),
  LLM_HUB_API_KEY: z.string().min(8).optional(),
  GRADER_MODEL_TEXT: z.string().min(1).default("tier-smart"),
  GRADER_MODEL_CODE: z.string().min(1).default("tier-code"),
  GRADER_INTERVAL_MS: z.coerce.number().int().min(0).default(5000),
  GRADER_BATCH: z.coerce.number().int().min(1).max(20).default(4),
  GRADER_MAX_TRIES: z.coerce.number().int().min(1).max(20).default(5),
  GRADER_TIMEOUT_MS: z.coerce.number().int().min(5000).max(300000).default(120000),
}).superRefine((c, ctx) => {
  if (Boolean(c.LLM_HUB_URL) !== Boolean(c.LLM_HUB_API_KEY)) {
    ctx.addIssue({ code: "custom", path: ["LLM_HUB_API_KEY"], message: "set LLM_HUB_URL and LLM_HUB_API_KEY together" });
  }
});
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => schema.parse(env);
