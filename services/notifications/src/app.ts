import { Hono } from "hono";
import { sendRequest } from "@academy/shared/events";
import { SIGNATURE_HEADER, verifyRequest } from "@academy/shared/service-auth";
import type { OutboxRepo } from "./outbox.js";

export function createApp(deps: { repo: OutboxRepo; hmacSecret: string; ready: () => Promise<boolean> }) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/ready", async (c) => ((await deps.ready()) ? c.json({ ok: true }) : c.json({ ok: false }, 503)));

  /**
   * Internal API (service-to-service only, HMAC-signed). Enqueues; the worker delivers.
   * 202 on first accept, 200 on idempotent replay.
   */
  app.post("/v1/send", async (c) => {
    const raw = await c.req.text();
    if (raw.length > 16_384) return c.json({ error: "payload_too_large" }, 413);
    if (!verifyRequest(deps.hmacSecret, c.req.header(SIGNATURE_HEADER), "POST", "/v1/send", raw)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const parsed = sendRequest.safeParse(json);
    if (!parsed.success) return c.json({ error: "invalid_request", issues: parsed.error.issues.map((i) => i.path.join(".")) }, 422);
    const r = parsed.data;
    const created = await deps.repo.enqueue({
      idempotencyKey: r.idempotencyKey, eventType: "direct.send.v1", channel: r.channel,
      recipient: r.to, template: r.template, payload: r.data,
    });
    return c.json({ accepted: true, duplicate: !created }, created ? 202 : 200);
  });

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    console.error(JSON.stringify({ level: "error", msg: err.message }));
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
