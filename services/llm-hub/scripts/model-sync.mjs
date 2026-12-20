// Weekly model-sync agent (GitHub Actions). Public endpoints only, no keys:
// lists OpenRouter :free models and flags configured :free models that disappeared.
// Writes a Markdown report to stdout and exits 2 when a configured model is gone.
import { readFileSync } from "node:fs";

const routes = JSON.parse(readFileSync(new URL("../config/routes.json", import.meta.url), "utf8"));
const res = await fetch("https://openrouter.ai/api/v1/models");
if (!res.ok) throw new Error(`openrouter models: ${res.status}`);
const { data } = await res.json();
const free = new Set(data.filter((m) => m.id.endsWith(":free")).map((m) => m.id));
const configured = Object.entries(routes.models).filter(([, m]) => m.provider === "openrouter").map(([id, m]) => ({ id, model: m.model }));
const missing = configured.filter((c) => !free.has(c.model));
const candidates = [...free].filter((id) => !configured.some((c) => c.model === id))
  .map((id) => data.find((m) => m.id === id))
  .sort((a, b) => (b.context_length ?? 0) - (a.context_length ?? 0))
  .slice(0, 25);

console.log(`## LLM hub model sync (${new Date().toISOString().slice(0, 10)})\n`);
console.log(missing.length ? `### Configured OpenRouter models no longer free\n${missing.map((m) => `- \`${m.id}\` -> \`${m.model}\``).join("\n")}\n` : "All configured OpenRouter :free models are still listed.\n");
console.log(`### Free models not yet configured (top ${candidates.length} by context)\n| model | context |\n|---|---|`);
for (const m of candidates) console.log(`| \`${m.id}\` | ${m.context_length ?? "?"} |`);
process.exit(missing.length ? 2 : 0);
