/**
 * Client for services/llm-hub, the only LLM entry point. The worker never names a vendor model:
 * it asks for an alias (tier-content, tier-fast) or a content task, and the hub routes across free quotas.
 */

export type ContentKind = "card_deck" | "quiz" | "short_card";
export type ContentResult =
  | { ok: true; output: unknown; model: string | null; jobId: string; reused: boolean }
  | { ok: false; retryable: boolean; status: number; error: string };
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type ChatOutcome = { ok: true; content: string; model: string | null } | { ok: false; retryable: boolean; status: number; error: string };

export interface Hub {
  content(kind: ContentKind, input: unknown, idempotencyKey: string): Promise<ContentResult>;
  chat(alias: string, system: string, user: string, maxTokens: number): Promise<ChatOutcome>;
  chatMessages(alias: string, messages: ChatMessage[], maxTokens: number, temperature?: number): Promise<ChatOutcome>;
  /** null = unknown (no agent secret); otherwise whether the alias has at least one usable route. */
  aliasUsable(alias: string): Promise<boolean | null>;
  health(): Promise<boolean>;
}

type HubOpts = { url: string; apiKey: string; agentSecret?: string; fetchImpl?: typeof fetch };

/** 429/5xx/timeouts are worth retrying later; 4xx means our input is wrong. */
const retryable = (status: number) => status === 0 || status === 408 || status === 409 || status === 429 || status >= 500;

export class HttpHub implements Hub {
  private base: string;
  private f: typeof fetch;
  constructor(private o: HubOpts) {
    this.base = o.url.replace(/\/+$/, "");
    this.f = o.fetchImpl ?? fetch;
  }

  private async call(path: string, init: { method?: string; body?: unknown; auth: string; timeoutMs: number }) {
    try {
      const res = await this.f(`${this.base}${path}`, {
        method: init.method ?? "GET",
        headers: { authorization: `Bearer ${init.auth}`, "content-type": "application/json" },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(init.timeoutMs),
      });
      const text = await res.text();
      let json: unknown = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
      return { status: res.status, json };
    } catch (e) {
      return { status: 0, json: { error: e instanceof Error && e.name === "TimeoutError" ? "hub timed out" : "hub unreachable" } };
    }
  }

  async content(kind: ContentKind, input: unknown, idempotencyKey: string): Promise<ContentResult> {
    // Free models + up to two repair rounds can take minutes.
    const r = await this.call("/v1/content/tasks", { method: "POST", body: { kind, input, idempotencyKey }, auth: this.o.apiKey, timeoutMs: 420_000 });
    const j = r.json as { id?: string; status?: string; output?: unknown; model?: string | null; error?: unknown; issues?: string[]; reused?: boolean } | null;
    if ((r.status === 200 || r.status === 201) && j?.status === "succeeded") {
      return { ok: true, output: j.output, model: j.model ?? null, jobId: j.id ?? "", reused: !!j.reused };
    }
    return { ok: false, retryable: retryable(r.status), status: r.status, error: errText(j, r.status) };
  }

  chat(alias: string, system: string, user: string, maxTokens: number): Promise<ChatOutcome> {
    return this.chatMessages(alias, [{ role: "system", content: system }, { role: "user", content: user }], maxTokens, 0);
  }

  async chatMessages(alias: string, messages: ChatMessage[], maxTokens: number, temperature = 0.4): Promise<ChatOutcome> {
    const r = await this.call("/v1/chat/completions", {
      method: "POST", auth: this.o.apiKey, timeoutMs: 180_000,
      body: { model: alias, temperature, max_tokens: maxTokens, response_format: { type: "json_object" }, messages },
    });
    const j = r.json as { choices?: Array<{ message?: { content?: unknown } }>; model?: string } | null;
    const content = j?.choices?.[0]?.message?.content;
    if (r.status === 200 && typeof content === "string") return { ok: true, content, model: j?.model ?? null };
    return { ok: false, retryable: retryable(r.status), status: r.status, error: errText(j, r.status) };
  }

  async aliasUsable(alias: string): Promise<boolean | null> {
    if (!this.o.agentSecret) return null;
    const r = await this.call("/internal/state", { auth: this.o.agentSecret, timeoutMs: 15_000 });
    if (r.status !== 200) return null;
    const s = r.json as { aliases?: Array<{ name: string; chain: string[] }>; targets?: Array<{ id: string; configured: boolean; breaker: { state: string; cooldownUntil: number | null } }> };
    const a = s.aliases?.find((x) => x.name === alias);
    if (!a) return false;
    const now = Date.now();
    return a.chain.some((id) => {
      const t = s.targets?.find((x) => x.id === id);
      return !!t && t.configured && !(t.breaker.state === "open" && (t.breaker.cooldownUntil ?? 0) > now);
    });
  }

  async health(): Promise<boolean> {
    const r = await this.call("/ready", { auth: "", timeoutMs: 10_000 });
    return r.status === 200;
  }
}

function errText(j: unknown, status: number): string {
  const x = j as { error?: unknown; issues?: string[] } | null;
  if (x?.issues?.length) return x.issues.slice(0, 5).join("; ");
  if (typeof x?.error === "string") return x.error;
  const m = (x?.error as { message?: string } | undefined)?.message;
  return (m ?? `HTTP ${status}`).slice(0, 500);
}

/** Pull a JSON object out of a model reply (tolerates fences and <think> blocks). */
export function parseJsonReply(text: string): unknown {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "").trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("no JSON object in reply");
  return JSON.parse(cleaned.slice(s, e + 1));
}
