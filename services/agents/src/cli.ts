/**
 * Run one pipeline now, outside the schedule (operator / smoke test):
 *   pnpm --filter @academy/agents run-once news-fetch|news-draft|news-digest|content-factory|marketing-plan|marketing-draft|ops
 */
import { loadConfig } from "./config.js";
import { buildDeps } from "./deps.js";
import { runLogged } from "./runner.js";
import { jobs } from "./worker.js";

const cfg = loadConfig();
const name = process.argv[2];
const job = jobs(cfg).find((j) => j.name === name);
if (!job) {
  console.error(`usage: run-once <${jobs(cfg).map((j) => j.name).join("|")}>`);
  process.exit(2);
}
const { pool, deps } = buildDeps(cfg);
try {
  const out = await runLogged(deps, job.name, "cli", job.fn);
  console.log(JSON.stringify(out, null, 2));
} finally {
  await pool.end();
}
