#!/usr/bin/env node
// Generates docs/reference/schema.md from supabase/migrations/*.sql so the schema reference
// can never drift from the migrations. Usage:
//   node docs/scripts/gen-schema.mjs           # rewrite the file
//   node docs/scripts/gen-schema.mjs --check   # exit 1 if the committed file is stale (CI)
// It is a convention-based parser, not a SQL engine: it understands the shapes our migrations use
// (create table / alter table ... enable rls / create policy / create function / create role).
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const migDir = join(root, "supabase", "migrations");
const out = join(root, "docs", "reference", "schema.md");

const files = readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();

const tables = new Map(); // "schema.table" -> { cols: [], fks: [], rls: false, policies: Map, file }
const functions = new Map(); // "schema.fn" -> { definer, file }
const roles = new Set();
const versions = new Map(); // version -> [files]
const rlsOn = new Set(); // RLS can be enabled inside DO blocks, so it is collected from the raw SQL

const norm = (s) => s.replace(/"/g, "").toLowerCase();
const qual = (s) => (norm(s).includes(".") ? norm(s) : `public.${norm(s)}`);

function splitTopLevel(body) {
  const parts = [];
  let depth = 0, cur = "", quote = false;
  for (const ch of body) {
    if (ch === "'") quote = !quote;
    if (!quote && ch === "(") depth++;
    if (!quote && ch === ")") depth--;
    if (!quote && depth === 0 && ch === ",") { parts.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

for (const file of files) {
  const version = file.split("_")[0];
  versions.set(version, [...(versions.get(version) ?? []), file]);
  let sql = readFileSync(join(migDir, file), "utf8");
  // Roles are often created inside DO blocks, so look for them before stripping bodies.
  for (const m of sql.matchAll(/create\s+role\s+([a-z_]+)\s+nologin/gi)) roles.add(m[1].toLowerCase());
  for (const m of sql.matchAll(/alter\s+table\s+(?:only\s+)?([\w."]+)\s+enable\s+row\s+level\s+security/gi)) rlsOn.add(qual(m[1]));
  // foreach t in array array['a','b'] loop execute format('alter table s.%I enable row level security', t)
  for (const m of sql.matchAll(/array\s*\[([^\]]+)\][\s\S]{0,400}?alter\s+table\s+(\w+)\.%I\s+enable\s+row\s+level\s+security/gi))
    for (const t of m[1].matchAll(/'(\w+)'/g)) rlsOn.add(`${m[2].toLowerCase()}.${t[1].toLowerCase()}`);
  sql = sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, "$BODY$");

  for (const stmt of sql.split(";")) {
    const s = stmt.trim();
    let m;
    if ((m = s.match(/^create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(([\s\S]*)\)\s*$/i))) {
      const name = qual(m[1]);
      const t = tables.get(name) ?? { cols: [], fks: [], rls: false, policies: new Map(), file };
      for (const part of splitTopLevel(m[2])) {
        const fk = part.match(/foreign\s+key\s*\(([\w", ]+)\)\s*references\s+([\w."]+)/i);
        if (fk) { t.fks.push({ col: norm(fk[1]), ref: qual(fk[2]) }); continue; }
        if (/^(constraint|primary\s+key|unique|check|exclude|foreign\s+key)\b/i.test(part)) continue;
        const col = part.match(/^("?[\w]+"?)\s+([\w.]+(?:\s*\([^)]*\))?(?:\[\])?)/);
        if (!col) continue;
        const ref = part.match(/references\s+([\w."]+)/i);
        t.cols.push({ name: norm(col[1]), type: col[2].toLowerCase().replace(/\s+/g, ""), pk: /primary\s+key/i.test(part) });
        if (ref) t.fks.push({ col: norm(col[1]), ref: qual(ref[1]) });
      }
      tables.set(name, t);
    } else if ((m = s.match(/^create\s+policy\s+(\w+)\s+on\s+([\w."]+)([\s\S]*)$/i))) {
      const t = tables.get(qual(m[2]));
      if (!t) continue;
      const cmd = (m[3].match(/\bfor\s+(all|select|insert|update|delete)\b/i)?.[1] ?? "all").toUpperCase();
      const to = (m[3].match(/\bto\s+([\w, ]+?)(?:\s+using|\s+with|\s*$)/i)?.[1] ?? "public").replace(/\s+/g, "");
      t.policies.set(m[1].toLowerCase(), `${cmd} → ${to.split(",").join(", ")}`);
    } else if ((m = s.match(/^drop\s+policy\s+if\s+exists\s+(\w+)\s+on\s+([\w."]+)/i))) {
      tables.get(qual(m[2]))?.policies.delete(m[1].toLowerCase());
    } else if ((m = s.match(/^create\s+(?:or\s+replace\s+)?function\s+([\w."]+)\s*\(/i))) {
      const name = qual(m[1]);
      if (/returns\s+trigger/i.test(s)) continue; // trigger functions are implementation detail
      functions.set(name, { definer: /security\s+definer/i.test(s), file });
    }
  }
}

for (const [name, t] of tables) t.rls = rlsOn.has(name);

const bySchema = new Map();
for (const [name, t] of tables) {
  const schema = name.split(".")[0];
  bySchema.set(schema, [...(bySchema.get(schema) ?? []), [name, t]]);
}

const L = [];
L.push("# Schema reference (generated)", "");
L.push("> Generated by `node docs/scripts/gen-schema.mjs` from `supabase/migrations/*.sql`. Do not edit by hand:");
L.push("> CI fails when this file is stale. For the *why* behind the model, see [Data model & RLS](../architecture/data-model.md).", "");
L.push(`Migrations: ${files.length} · tables: ${tables.size} · RPCs: ${functions.size} · service roles: ${[...roles].sort().map((r) => `\`${r}\``).join(", ") || "none"}`, "");

const dupes = [...versions].filter(([, f]) => f.length > 1);
if (dupes.length) {
  L.push("::: danger Duplicate migration versions", "");
  for (const [v, f] of dupes) L.push(`- \`${v}\`: ${f.map((x) => `\`${x}\``).join(", ")}`);
  L.push("", ":::", "");
}

L.push("## Migrations", "", "| Version | File |", "|---|---|");
for (const f of files) L.push(`| \`${f.split("_")[0]}\` | \`${f}\` |`);
L.push("");

for (const [schema, list] of [...bySchema].sort()) {
  L.push(`## Schema \`${schema}\``, "");
  // ER diagram: FKs within the schema plus references to other schemas' tables.
  const edges = [];
  for (const [name, t] of list)
    for (const fk of t.fks) edges.push(`  ${fk.ref.replace(".", "_")} ||--o{ ${name.replace(".", "_")} : "${fk.col}"`);
  if (edges.length) L.push("```mermaid", "erDiagram", ...[...new Set(edges)], "```", "");
  L.push("| Table | RLS | Policies | Defined in |", "|---|---|---|---|");
  for (const [name, t] of list.sort()) {
    const pol = [...t.policies].map(([n, d]) => `\`${n}\` (${d})`).join("<br>") || "none (no client access)";
    L.push(`| \`${name}\` | ${t.rls ? "on" : "**OFF**"} | ${pol} | \`${t.file}\` |`);
  }
  L.push("");
  for (const [name, t] of list.sort()) {
    L.push(`<details><summary><code>${name}</code> columns</summary>`, "");
    L.push("| Column | Type | Ref |", "|---|---|---|");
    for (const c of t.cols) {
      const ref = t.fks.find((f) => f.col === c.name)?.ref;
      L.push(`| \`${c.name}\`${c.pk ? " (pk)" : ""} | \`${c.type}\` | ${ref ? `\`${ref}\`` : ""} |`);
    }
    L.push("", "</details>", "");
  }
}

L.push("## RPCs and helper functions", "", "`SECURITY DEFINER` functions bypass RLS: each must re-check the caller (`auth.uid()`, `has_role()`).", "");
L.push("| Function | Security | Last defined in |", "|---|---|---|");
for (const [name, f] of [...functions].sort()) L.push(`| \`${name}()\` | ${f.definer ? "definer" : "invoker"} | \`${f.file}\` |`);
L.push("");

const text = L.join("\n");
if (process.argv.includes("--check")) {
  const current = existsSync(out) ? readFileSync(out, "utf8") : "";
  if (current !== text) {
    console.error("docs/reference/schema.md is stale. Run: node docs/scripts/gen-schema.mjs");
    process.exit(1);
  }
  const off = [...tables].filter(([, t]) => !t.rls).map(([n]) => n);
  if (off.length) { console.error(`RLS is not enabled on: ${off.join(", ")}`); process.exit(1); }
  if (dupes.length) { console.error(`Duplicate migration versions: ${dupes.map(([v]) => v).join(", ")}`); process.exit(1); }
  console.log("schema reference up to date");
} else {
  writeFileSync(out, text);
  console.log(`wrote ${out}`);
}
