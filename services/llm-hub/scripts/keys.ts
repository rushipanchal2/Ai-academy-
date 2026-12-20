/**
 * Virtual key admin (run by the operator with an admin DATABASE_URL, never by the service):
 *   pnpm --filter @academy/llm-hub keys create <project> <alias,alias,...> [--budget 0] [--rpm 60] [--content] [--sensitive] [--eval-terms] [--days 90]
 *   pnpm --filter @academy/llm-hub keys revoke <key-prefix-or-id>
 *   pnpm --filter @academy/llm-hub keys list
 * --budget is USD/month for PAID routes only; 0 (default) = free and local routes only.
 */
import pg from "pg";
import { generateKey } from "../src/auth.js";
import { loadCatalog } from "../src/catalog.js";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.includes(`--${name}`);
const opt = (name: string, d: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 && rest[i + 1] ? rest[i + 1]! : d; };
const url = process.env.ADMIN_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("set ADMIN_DATABASE_URL (a role that can write llm_hub.virtual_keys)");
const pool = new pg.Pool({ connectionString: url, max: 1 });

try {
  if (cmd === "create") {
    const [project, aliasCsv] = rest;
    if (!project || !aliasCsv) throw new Error("usage: keys create <project> <alias,alias> [flags]");
    const aliases = aliasCsv.split(",").map((s) => s.trim()).filter(Boolean);
    const catalog = loadCatalog(undefined, {});
    const unknown = aliases.filter((a) => !catalog.aliases.has(a));
    if (unknown.length) throw new Error(`unknown aliases: ${unknown.join(", ")}`);
    const privateAlias = aliases.some((a) => ["private", "local"].includes(catalog.aliases.get(a)!.dataClass));
    const { key, hash, prefix } = generateKey();
    const days = Number(opt("days", "0"));
    const r = await pool.query<{ id: string }>(
      `insert into llm_hub.virtual_keys (project_name, key_hash, key_prefix, allowed_aliases, allow_sensitive, allow_content, allow_eval_terms, rpm_limit, monthly_budget_usd, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9, case when $10 > 0 then now() + make_interval(days => $10) end) returning id`,
      [project, hash, prefix, aliases, flag("sensitive") || privateAlias, flag("content"), flag("eval-terms"), Number(opt("rpm", "60")), Number(opt("budget", "0")), days]);
    console.log(`Created key ${r.rows[0]!.id} for ${project} (${aliases.join(", ")}).`);
    console.log(`\n  OMNILLM_API_KEY=${key}\n\nShown once. Store it in the consuming app's env (never in git).`);
  } else if (cmd === "revoke") {
    const ref = rest[0];
    if (!ref) throw new Error("usage: keys revoke <key-prefix-or-id>");
    const r = await pool.query(`update llm_hub.virtual_keys set status = 'revoked', revoked_at = now()
                                 where (key_prefix = $1 or id::text = $1) and status = 'active' returning id, project_name`, [ref]);
    console.log(r.rowCount ? `Revoked ${JSON.stringify(r.rows)} (takes effect within 30 s).` : "No active key matched.");
  } else if (cmd === "list") {
    const r = await pool.query(`select key_prefix, project_name, allowed_aliases, allow_content, allow_sensitive, allow_eval_terms, rpm_limit,
                                       monthly_budget_usd, status, expires_at from llm_hub.virtual_keys order by created_at`);
    console.table(r.rows);
  } else {
    console.log("usage: keys create|revoke|list");
  }
} finally {
  await pool.end();
}
