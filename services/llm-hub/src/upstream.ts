import type { Catalog, Target } from "./catalog.js";

/**
 * Upstream protocol adapters. Everything except Anthropic speaks the OpenAI wire format, so it is a passthrough
 * with the model id swapped. Anthropic /v1/messages is translated both ways.
 */

export type ChatMessage = { role: "system" | "user" | "assistant" | "tool" | "developer"; content: unknown; [k: string]: unknown };
export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  max_tokens?: number;
  max_completion_tokens?: number;
  temperature?: number;
  top_p?: number;
  stop?: string | string[];
  response_format?: { type: string; [k: string]: unknown };
  [k: string]: unknown;
};

export type Usage = { prompt_tokens: number; completion_tokens: number };
export type UpstreamResult =
  | { ok: true; status: number; json: Record<string, unknown>; usage: Usage }
  | { ok: true; status: number; stream: ReadableStream<Uint8Array> }
  | { ok: false; status: number; retryAfterSec?: number; error: string };

export type Fetch = typeof fetch;

/** Params we forward to OpenAI-compatible upstreams (others are dropped: PRD drop_params). */
const FORWARD = ["messages", "temperature", "top_p", "max_tokens", "max_completion_tokens", "stop", "response_format",
  "tools", "tool_choice", "seed", "presence_penalty", "frequency_penalty", "n", "user"] as const;

export const parseRetryAfter = (h: string | null): number | undefined => {
  if (!h) return undefined;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, Math.ceil(n));
  const d = Date.parse(h);
  return Number.isNaN(d) ? undefined : Math.max(0, Math.ceil((d - Date.now()) / 1000));
};

async function failure(res: Response): Promise<UpstreamResult> {
  const body = await res.text().catch(() => "");
  return { ok: false, status: res.status, retryAfterSec: parseRetryAfter(res.headers.get("retry-after")), error: body.slice(0, 300) };
}

const usageOf = (u: unknown): Usage => {
  const o = (u ?? {}) as Record<string, number>;
  return { prompt_tokens: Number(o.prompt_tokens ?? o.input_tokens ?? 0) || 0, completion_tokens: Number(o.completion_tokens ?? o.output_tokens ?? 0) || 0 };
};

function headersFor(catalog: Catalog, t: Target): Record<string, string> {
  const p = t.providerRef;
  const key = catalog.apiKey(p);
  const h: Record<string, string> = { "content-type": "application/json", ...(p.headers ?? {}) };
  if (p.kind === "anthropic") {
    if (key) h["x-api-key"] = key;
    h["anthropic-version"] = "2023-06-01";
  } else if (key) {
    h.authorization = `Bearer ${key}`;
  }
  return h;
}

export async function callChat(catalog: Catalog, t: Target, req: ChatRequest, signal: AbortSignal, fetchImpl: Fetch = fetch): Promise<UpstreamResult> {
  if (t.providerRef.kind === "anthropic") return callAnthropic(catalog, t, req, signal, fetchImpl);
  const body: Record<string, unknown> = { model: t.model };
  for (const k of FORWARD) if (req[k] !== undefined) body[k] = req[k];
  if (req.stream) {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }
  const res = await fetchImpl(`${catalog.baseUrl(t.providerRef)}/chat/completions`, {
    method: "POST", headers: headersFor(catalog, t), body: JSON.stringify(body), signal,
  });
  if (!res.ok) return failure(res);
  if (req.stream) {
    if (!res.body) return { ok: false, status: 502, error: "empty stream" };
    return { ok: true, status: res.status, stream: res.body };
  }
  const json = (await res.json()) as Record<string, unknown>;
  const choices = json.choices as unknown[] | undefined;
  if (!Array.isArray(choices) || choices.length === 0) return { ok: false, status: 502, error: "upstream returned no choices" };
  return { ok: true, status: 200, json, usage: usageOf(json.usage) };
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((p) => (typeof p === "object" && p && "text" in p ? String((p as { text: unknown }).text) : "")).join("")
      : "";

async function callAnthropic(catalog: Catalog, t: Target, req: ChatRequest, signal: AbortSignal, fetchImpl: Fetch): Promise<UpstreamResult> {
  const system = req.messages.filter((m) => m.role === "system" || m.role === "developer").map((m) => textOf(m.content));
  if (req.response_format?.type?.startsWith("json")) system.push("Respond with a single valid JSON value and nothing else.");
  const messages = req.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role, content: textOf(m.content) }));
  const body: Record<string, unknown> = {
    model: t.model,
    max_tokens: req.max_completion_tokens ?? req.max_tokens ?? 2048,
    messages,
    ...(system.length ? { system: system.join("\n\n") } : {}),
    ...(req.temperature !== undefined ? { temperature: Math.min(req.temperature, 1) } : {}),
    ...(req.stop ? { stop_sequences: Array.isArray(req.stop) ? req.stop : [req.stop] } : {}),
  };
  const res = await fetchImpl(`${catalog.baseUrl(t.providerRef)}/messages`, {
    method: "POST", headers: headersFor(catalog, t), body: JSON.stringify(body), signal,
  });
  if (!res.ok) return failure(res);
  const a = (await res.json()) as { id?: string; content?: Array<{ type: string; text?: string }>; stop_reason?: string; usage?: unknown };
  const text = (a.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  const usage = usageOf(a.usage);
  const json = {
    id: a.id ?? `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: t.model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: a.stop_reason === "max_tokens" ? "length" : "stop" }],
    usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
  };
  return { ok: true, status: 200, json, usage };
}

export async function callEmbed(catalog: Catalog, t: Target, input: unknown, signal: AbortSignal, fetchImpl: Fetch = fetch): Promise<UpstreamResult> {
  const res = await fetchImpl(`${catalog.baseUrl(t.providerRef)}/embeddings`, {
    method: "POST", headers: headersFor(catalog, t), body: JSON.stringify({ model: t.model, input }), signal,
  });
  if (!res.ok) return failure(res);
  const json = (await res.json()) as Record<string, unknown>;
  return { ok: true, status: 200, json, usage: usageOf(json.usage) };
}
