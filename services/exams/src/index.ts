import { serve } from "@hono/node-server";
import { buildExams } from "./build.js";

const { app, pool, cfg, runTick, log } = buildExams();
const server = serve({ fetch: app.fetch, port: cfg.PORT });
log("info", "exams listening", { port: cfg.PORT, aiGrading: Boolean(cfg.LLM_HUB_URL), intervalMs: cfg.GRADER_INTERVAL_MS });

// Background loop: expire overdue attempts + grade queued answers. Never overlaps itself.
let stopping = false;
let timer: NodeJS.Timeout | undefined;
async function loop() {
  if (stopping) return;
  try {
    const r = await runTick();
    if (r.expired || r.claimed) log("info", "tick", r);
  } catch (e) {
    log("error", "tick failed", { error: (e as Error).message });
  }
  if (!stopping) timer = setTimeout(loop, cfg.GRADER_INTERVAL_MS);
}
if (cfg.GRADER_INTERVAL_MS > 0) timer = setTimeout(loop, 1000);

async function shutdown() {
  stopping = true;
  clearTimeout(timer);
  server.close();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
