#!/usr/bin/env node
// Fails a PR that changes architecture-relevant code without touching the docs.
// Env: BASE_SHA, HEAD_SHA (default origin/main...HEAD), PR_LABELS (JSON array of label names).
// Escape hatch: label the PR `docs-not-needed` (say why in the PR body).
import { execFileSync } from "node:child_process";

const base = process.env.BASE_SHA || "origin/main";
const head = process.env.HEAD_SHA || "HEAD";
const labels = JSON.parse(process.env.PR_LABELS || "[]");

const changed = execFileSync("git", ["diff", "--name-only", `${base}...${head}`], { encoding: "utf8" })
  .split("\n").filter(Boolean);

// path pattern -> the page(s) that usually need an edit when it changes
const WATCH = [
  [/^services\/([^/]+)\//, (m) => `docs/services/${m[1]}.md (create it for a new service), docs/services/index.md`],
  [/^supabase\/migrations\//, () => "docs/architecture/data-model.md, docs/architecture/security.md (RLS), then `pnpm --filter @academy/docs schema`"],
  [/^packages\/shared\/src\//, () => "docs/services/shared.md (contracts, events)"],
  [/^apps\/web\/src\/(proxy\.ts|lib\/auth\/|lib\/action\.ts|app\/api\/)/, () => "docs/services/web.md, docs/architecture/security.md"],
  [/^(deploy\/|docker-compose\.yml|\.github\/workflows\/(deploy|_deploy)\.yml)/, () => "docs/deploy.md, docs/operations/environments.md, docs/operations/runbook.md"],
  [/^(infra\/|\.github\/workflows\/(infra|uptime)\.yml)/, () => "docs/operations/servers.md, docs/deploy.md"],
  [/(^|\/)\.env\.example$|^docs\/secrets\//, () => "docs/deploy.md (env/secret tables)"],
];
// Edits that count as "docs updated". The generated schema page does not count: it changes automatically.
const isDoc = (f) =>
  (f.startsWith("docs/") && f !== "docs/reference/schema.md" && !f.startsWith("docs/secrets/")) ||
  /(^|\/)README\.md$/.test(f) || f === "AGENTS.md";

const hits = new Map();
for (const f of changed)
  for (const [re, hint] of WATCH) {
    const m = f.match(re);
    if (m) hits.set(hint(m), [...(hits.get(hint(m)) ?? []), f]);
  }

if (!hits.size) { console.log("No architecture-relevant changes."); process.exit(0); }
if (changed.some(isDoc)) { console.log("Architecture-relevant changes come with doc edits."); process.exit(0); }
if (labels.includes("docs-not-needed")) { console.log("Label docs-not-needed set: skipping."); process.exit(0); }

console.log("::error title=Docs not updated::This PR changes architecture-relevant code but no docs. Update the pages below, or add the label `docs-not-needed` and say why in the PR body.");
for (const [hint, files] of hits) {
  console.log(`\nUpdate: ${hint}`);
  for (const f of files.slice(0, 8)) console.log(`  - ${f}`);
  if (files.length > 8) console.log(`  - … ${files.length - 8} more`);
}
process.exit(1);
