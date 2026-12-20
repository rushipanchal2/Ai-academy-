import { PgBoss } from "pg-boss";
import { buildDigest, draftNews, fetchNews } from "./pipelines/news.js";
import { runContent } from "./pipelines/content.js";
import { runOps } from "./pipelines/ops.js";
import { draftMarketing, planMarketing } from "./pipelines/marketing.js";
import { runLogged, type Deps, type Pipeline } from "./runner.js";
import type { Config } from "./config.js";

export type Job = { name: string; cron: string; fn: Pipeline; expireInSeconds: number };

export const jobs = (cfg: Config): Job[] => [
  { name: "news-fetch", cron: cfg.CRON_NEWS_FETCH, fn: (d) => fetchNews(d), expireInSeconds: 600 },
  { name: "news-draft", cron: cfg.CRON_NEWS_DRAFT, fn: draftNews, expireInSeconds: 1800 },
  { name: "news-digest", cron: cfg.CRON_NEWS_DIGEST, fn: buildDigest, expireInSeconds: 300 },
  { name: "content-factory", cron: cfg.CRON_CONTENT, fn: runContent, expireInSeconds: 1800 },
  { name: "marketing-plan", cron: cfg.CRON_MARKETING_PLAN, fn: planMarketing, expireInSeconds: 300 },
  { name: "marketing-draft", cron: cfg.CRON_MARKETING_DRAFT, fn: draftMarketing, expireInSeconds: 1800 },
  { name: "ops", cron: cfg.CRON_OPS, fn: (d) => runOps(d), expireInSeconds: 300 },
];

/**
 * pg-boss on the same Postgres: durable cron (one instance fires each tick, even with replicas), retries,
 * and `exclusive` queues so a slow run never overlaps the next tick. No Redis, no extra service.
 */
export async function startWorker(cfg: Config, deps: Deps) {
  const boss = new PgBoss({
    connectionString: cfg.DATABASE_URL,
    schema: "pgboss",
    createSchema: false,            // schema created by the migration; the worker role cannot create schemas
    max: 2,                         // Supabase free tier has few connections
    application_name: "academy-agents",
  });
  boss.on("error", (e) => console.error(JSON.stringify({ level: "error", msg: "pg-boss", err: String(e) })));
  await boss.start();
  const defined = jobs(cfg);
  for (const j of defined) {
    if (!(await boss.getQueue(j.name))) {
      await boss.createQueue(j.name, { policy: "exclusive", retryLimit: 1, retryDelay: 120, expireInSeconds: j.expireInSeconds, retentionSeconds: 3 * 86400, deleteAfterSeconds: 7 * 86400 });
    }
    await boss.schedule(j.name, j.cron, null, { tz: cfg.TZ_SCHEDULE });
    await boss.work(j.name, { pollingIntervalSeconds: 15 }, async ([job]) => {
      await runLogged(deps, j.name, job?.id ?? null, j.fn);
    });
  }
  console.log(JSON.stringify({ level: "info", msg: "worker started", jobs: defined.map((j) => `${j.name} @ ${j.cron}`), tz: cfg.TZ_SCHEDULE }));
  return boss;
}
