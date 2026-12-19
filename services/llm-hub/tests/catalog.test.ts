import { describe, expect, it } from "vitest";
import { Catalog, loadCatalog, parseCatalog, quotaDay } from "../src/catalog.js";
import { testCatalogFile } from "./helpers.js";

describe("config/routes.json (CI gate for routing changes)", () => {
  const cat = loadCatalog(undefined, {});
  it("parses and passes the privacy invariants", () => {
    expect(cat.aliases.size).toBeGreaterThanOrEqual(6);
    for (const name of ["tier-free", "tier-fast", "tier-smart", "tier-code", "tier-private", "tier-local", "tier-content"]) expect(cat.aliases.has(name)).toBe(true);
  });
  it("tier-private and tier-local contain no provider that trains on data or is free", () => {
    for (const name of ["tier-private", "tier-local"]) {
      for (const id of cat.aliases.get(name)!.chain) {
        const p = cat.targets.get(id)!.providerRef;
        expect(p.trainsOnData, `${name} -> ${id}`).toBe(false);
        expect(["paid", "local"]).toContain(p.billing);
      }
    }
  });
  it("tier-content never uses tiny local models (JSON quality)", () => {
    expect(cat.aliases.get("tier-content")!.chain.some((id) => id.startsWith("ollama/"))).toBe(false);
  });
  it("is fully disabled without env vars, enabled per provider by its key", () => {
    expect(cat.chain("tier-free")).toEqual([]);
    const on = loadCatalog(undefined, { GROQ_API_KEY: "x", OLLAMA_BASE_URL: "http://ollama:11434" });
    expect(on.chain("tier-free").map((t) => t.providerId)).toEqual(["groq", "groq", "groq", "ollama"]);
    expect(on.baseUrl(on.providers.get("ollama")!)).toBe("http://ollama:11434/v1");
  });
  it("every provider names its env vars (operator checklist)", () => {
    const vars = cat.envVars().flatMap((p) => p.vars);
    for (const v of ["GROQ_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "NVIDIA_API_KEY", "DASHSCOPE_API_KEY", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "OLLAMA_BASE_URL"]) {
      expect(vars).toContain(v);
    }
  });
});

describe("parseCatalog rejects unsafe routing", () => {
  const base = testCatalogFile();
  it("free provider in a private alias", () => {
    const bad = structuredClone(base);
    bad.aliases["tier-private"]!.chain.push("freea/m1");
    expect(() => parseCatalog(bad)).toThrow(/trains on data/);
  });
  it("cloud provider in a local alias", () => {
    const bad = structuredClone(base);
    bad.aliases["tier-local"] = { dataClass: "local", strategy: "priority", timeoutMs: 5000, kind: "chat", chain: ["paid/m4"] };
    expect(() => parseCatalog(bad)).toThrow(/not local/);
  });
  it("cross-model embedding fallback and unknown models", () => {
    const bad = structuredClone(base);
    bad.aliases["embed-x"]!.chain.push("freea/m1");
    bad.aliases["tier-free"]!.chain.push("nope/x");
    expect(() => parseCatalog(bad)).toThrow(/exactly one model/);
    expect(() => parseCatalog(bad)).toThrow(/unknown model nope\/x/);
  });
  it("Catalog exposes availability by env", () => {
    const c = new Catalog(base, { A_KEY: "1" });
    expect(c.chain("tier-free").map((t) => t.id)).toEqual(["freea/m1"]);
  });
});

it("quotaDay follows the provider reset timezone", () => {
  const t = new Date("2026-12-19T05:00:00Z"); // 21:00 on the 18th in Los Angeles
  expect(quotaDay("UTC", t)).toBe("2026-12-19");
  expect(quotaDay("America/Los_Angeles", t)).toBe("2026-12-18");
});
