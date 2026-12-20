import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().default(4000),
  /** Bind address. Keep 127.0.0.1 / a private (Tailscale/Docker) interface; never expose publicly without a tunnel + access policy. */
  HOST: z.string().default("127.0.0.1"),
  // LOGIN user that is a member of `llm_hub_service` (see migration 20261219000100).
  DATABASE_URL: z.string().startsWith("postgres"),
  /** Bearer secret for /internal/* (probe/heal agents, usage). */
  AGENT_SECRET: z.string().min(32),
  CACHE_TTL_SECONDS: z.coerce.number().int().min(60).max(30 * 86_400).default(7 * 86_400),
  STATE_REFRESH_MS: z.coerce.number().int().min(1000).default(15_000),
  /** Built-in SRE timers (the hub is long-running, so no external cron is needed). 0 disables. */
  HEAL_INTERVAL_MIN: z.coerce.number().int().min(0).default(5),
  PROBE_INTERVAL_MIN: z.coerce.number().int().min(0).default(30),
  /** Optional ntfy topic URL for "alias has no healthy route" alerts (same topic as repo alerts is fine). */
  NTFY_TOPIC_URL: z.url().optional().or(z.literal("").transform(() => undefined)),
  TELEMETRY_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14),
});
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => schema.parse(env);
