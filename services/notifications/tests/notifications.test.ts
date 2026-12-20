import { describe, expect, it } from "vitest";
import { signRequest } from "@academy/shared/service-auth";
import { createApp } from "../src/app.js";
import { backoffSeconds, processBatch, type OutboxRepo, type OutboxRow } from "../src/outbox.js";
import { PermanentError, render } from "../src/templates.js";

const secret = "k".repeat(48);

function memRepo(rows: OutboxRow[] = []) {
  const keys = new Set<string>();
  const log: string[] = [];
  const repo: OutboxRepo = {
    enqueue: async (r) => (keys.has(r.idempotencyKey) ? false : (keys.add(r.idempotencyKey), true)),
    claim: async () => rows.splice(0),
    markSent: async (id) => void log.push(`sent:${id}`),
    markFailed: async (id, _e, dead) => void log.push(`${dead ? "dead" : "retry"}:${id}`),
  };
  return { repo, log };
}

const post = (app: ReturnType<typeof createApp>, body: unknown, sign = true) => {
  const raw = JSON.stringify(body);
  return app.request("/v1/send", {
    method: "POST",
    body: raw,
    headers: sign ? { "x-academy-signature": signRequest(secret, "POST", "/v1/send", raw) } : {},
  });
};

describe("POST /v1/send", () => {
  const valid = { idempotencyKey: "order-123-email", channel: "email", to: "a@b.in", template: "welcome", data: {} };
  it("rejects unsigned and wrongly signed requests", async () => {
    const app = createApp({ repo: memRepo().repo, hmacSecret: secret, ready: async () => true });
    expect((await post(app, valid, false)).status).toBe(401);
    const res = await app.request("/v1/send", { method: "POST", body: JSON.stringify(valid), headers: { "x-academy-signature": signRequest("z".repeat(48), "POST", "/v1/send", JSON.stringify(valid)) } });
    expect(res.status).toBe(401);
  });
  it("validates body with Zod", async () => {
    const app = createApp({ repo: memRepo().repo, hmacSecret: secret, ready: async () => true });
    expect((await post(app, { ...valid, template: "rm -rf" })).status).toBe(422);
  });
  it("is idempotent", async () => {
    const app = createApp({ repo: memRepo().repo, hmacSecret: secret, ready: async () => true });
    expect((await post(app, valid)).status).toBe(202);
    const again = await post(app, valid);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ accepted: true, duplicate: true });
  });
});

describe("worker", () => {
  const row = (id: number, over: Partial<OutboxRow> = {}): OutboxRow => ({
    id, idempotency_key: `k${id}xxxxxx`, channel: "email", recipient: "a@b.in", template: "welcome", payload: {}, attempts: 1, ...over,
  });
  const ok = { send: async () => ({ id: "p1" }) };
  it("sends, retries transient errors, dead-letters permanent ones and exhausted retries", async () => {
    const { repo, log } = memRepo([row(1), row(2, { template: "nope" }), row(3, { channel: "whatsapp" }), row(4, { channel: "whatsapp", attempts: 8 })]);
    const flaky = { send: async () => { throw new Error("503"); } };
    const r = await processBatch(repo, { email: ok, whatsapp: flaky }, { batch: 10, maxAttempts: 8, siteUrl: "https://x.in" });
    expect(r).toEqual({ sent: 1, failed: 3 });
    expect(log).toEqual(["sent:1", "dead:2", "retry:3", "dead:4"]);
  });
  it("backoff grows and caps", () => {
    expect(backoffSeconds(1, () => 1)).toBe(10);
    expect(backoffSeconds(20, () => 1)).toBe(3600);
  });
  it("escapes HTML in templates", () => {
    expect(render("welcome", { fullName: "<script>x" }, "https://x.in").html).not.toContain("<script>");
    expect(() => render("unknown", {}, "")).toThrow(PermanentError);
  });
  it("renders every template the database enqueues (exam_result, certificate_issued)", () => {
    const exam = render("exam_result", { fullName: "Asha Rao", examTitle: "RAG <b>", examId: "e1", attemptId: "a1", score: 7, maxScore: 10, passed: true }, "https://x.in");
    expect(exam.text).toContain("7/10, you passed");
    expect(exam.html).toContain("https://x.in/exams/e1/attempt/a1");
    expect(exam.html).not.toContain("<b>RAG <b>");
    const cert = render("certificate_issued", { fullName: "Asha", courseTitle: "Intro", code: "AIA-7K2MQ-9XZ4P" }, "https://x.in");
    expect(cert.text).toContain("https://x.in/verify/AIA-7K2MQ-9XZ4P");
  });
  it("renders the Phase 6 referral templates", () => {
    const c = render("referral_commission", { fullName: "Arjun A", amountPaise: 99980, courseTitle: "RAG <i>", availableAt: "2027-01-19T03:00:00Z" }, "https://x.in");
    expect(c.subject).toBe("You earned ₹999.80");
    expect(c.text).toContain("19 Jan 2027");
    expect(c.html).not.toContain("<i>");
    const paid = render("payout_update", { status: "paid", netPaise: 479600, tdsPaise: 40400, utr: "UTR0001234" }, "https://x.in");
    expect(paid.subject).toBe("Payout sent: ₹4,796.00");
    expect(paid.text).toContain("after ₹404.00 TDS");
    expect(paid.text).toContain("UTR0001234");
    const rejected = render("payout_update", { status: "rejected", netPaise: 100, note: "<script>" }, "https://x.in");
    expect(rejected.html).not.toContain("<script>");
    expect(rejected.text).toContain("back in your wallet");
  });
});
