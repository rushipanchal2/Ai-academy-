import { Hono } from "hono";
import { SIGNATURE_HEADER, verifyRequest } from "@academy/shared/service-auth";
import type { ExamsRepo } from "./repo.js";
import type { TickResult } from "./worker.js";

export type Deps = {
  repo: ExamsRepo;
  hmacSecret: string;
  aiGrading: boolean;
  runTick: () => Promise<TickResult>;
  ready: () => Promise<boolean>;
};

/** Internal API. Learner/staff traffic never reaches this service: web talks to Postgres RPCs directly. */
export function createApp(d: Deps) {
  const app = new Hono();
  const signed = async (c: { req: { text(): Promise<string>; header(n: string): string | undefined; path: string } }) => {
    const raw = await c.req.text();
    return raw.length <= 4096 && verifyRequest(d.hmacSecret, c.req.header(SIGNATURE_HEADER), "POST", c.req.path, raw);
  };

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/ready", async (c) => ((await d.ready()) ? c.json({ ok: true }) : c.json({ ok: false }, 503)));

  // Web calls this right after a submit so grading starts at once instead of on the next poll.
  app.post("/v1/grading/run", async (c) => {
    if (!(await signed(c))) return c.json({ error: "unauthorized" }, 401);
    return c.json({ aiGrading: d.aiGrading, ...(await d.runTick()) });
  });
  app.post("/v1/grading/status", async (c) => {
    if (!(await signed(c))) return c.json({ error: "unauthorized" }, 401);
    return c.json({ aiGrading: d.aiGrading, ...(await d.repo.depth()) });
  });
  app.onError((err, c) => {
    console.error(JSON.stringify({ level: "error", msg: "unhandled", error: err.message }));
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
