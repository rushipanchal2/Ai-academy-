/** Print every provider, its env vars, billing/privacy flags and whether it is configured in this environment. */
import { loadCatalog } from "../src/catalog.js";

const c = loadCatalog();
const rows = [...c.providers.values()].map((p) => ({
  provider: p.id,
  env: [p.apiKeyEnv, ...p.requiresEnv].filter(Boolean).join(" + "),
  billing: p.billing,
  trains_on_data: p.trainsOnData,
  terms: p.terms,
  configured: c.providerAvailable(p) ? `yes (${c.accounts(p).map((a) => a.label).join(", ")})` : "-",
  models: [...c.targets.values()].filter((t) => t.providerId === p.id).length,
}));
console.table(rows);
for (const a of c.aliases.values()) console.log(`${a.name.padEnd(13)} ${String(c.chain(a.name).length).padStart(2)}/${a.chain.length} routes configured  ${a.description ?? ""}`);
