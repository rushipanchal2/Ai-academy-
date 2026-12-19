import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().default(8083),
  HOST: z.string().default("127.0.0.1"),
  // LOGIN user that is a member of role agents_service (migration 20261219000500).
  DATABASE_URL: z.string().startsWith("postgres"),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(10).default(3),
  // The only LLM entry point. Key minted with: keys create agents tier-content,tier-free,tier-fast --content
  LLM_HUB_URL: z.url(),
  LLM_HUB_API_KEY: z.string().startsWith("sk-omni-"),
  // Optional: hub AGENT_SECRET, enables quota-aware preflight via /internal/state.
  LLM_HUB_AGENT_SECRET: z.string().min(32).optional().or(z.literal("").transform(() => undefined)),
  NTFY_TOPIC_URL: z.url().optional().or(z.literal("").transform(() => undefined)),
  SITE_URL: z.url().default("http://localhost:3000"),
  TZ_SCHEDULE: z.string().default("Asia/Kolkata"),
  // Cron overrides (pg-boss syntax, evaluated in TZ_SCHEDULE).
  CRON_NEWS_FETCH: z.string().default("*/30 * * * *"),
  CRON_NEWS_DRAFT: z.string().default("10,40 * * * *"),
  CRON_NEWS_DIGEST: z.string().default("30 7 * * *"),
  CRON_CONTENT: z.string().default("*/10 * * * *"),
  CRON_OPS: z.string().default("*/15 * * * *"),
  CRON_MARKETING_PLAN: z.string().default("0 8 * * *"),
  CRON_MARKETING_DRAFT: z.string().default("20 * * * *"),
  FETCH_USER_AGENT: z.string().default("AIAcademyNewsBot/0.1 (+https://github.com/rushipanchal2/ai-academy-)"),
});
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => schema.parse(env);
