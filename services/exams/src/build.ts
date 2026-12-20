import pg from "pg";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { hubLlm } from "./grader.js";
import { PgExamsRepo } from "./repo.js";
import { tick, type Log } from "./worker.js";

const log: Log = (level, msg, extra) => console[level === "info" ? "log" : level](JSON.stringify({ level, msg, ...extra }));

/** Wires the service from env. Used by the standalone server and by apps/web in embedded mode. */
export function buildExams(env: NodeJS.ProcessEnv = process.env, poolMax = 4) {
  const cfg = loadConfig(env);
  const pool = new pg.Pool({ connectionString: cfg.EXAMS_DATABASE_URL, max: poolMax, idleTimeoutMillis: 10_000 });
  const repo = new PgExamsRepo(pool);
  const llm = cfg.LLM_HUB_URL && cfg.LLM_HUB_API_KEY ? hubLlm(cfg.LLM_HUB_URL, cfg.LLM_HUB_API_KEY, cfg.GRADER_TIMEOUT_MS) : null;
  const runTick = () => tick({
    repo, llm, models: { text: cfg.GRADER_MODEL_TEXT, code: cfg.GRADER_MODEL_CODE },
    batch: cfg.GRADER_BATCH, maxTries: cfg.GRADER_MAX_TRIES, log,
  });
  const app = createApp({
    repo, hmacSecret: cfg.INTERNAL_HMAC_SECRET, aiGrading: Boolean(llm), runTick,
    ready: () => pool.query("select 1").then(() => true, () => false),
  });
  return { app, pool, cfg, runTick, log };
}
