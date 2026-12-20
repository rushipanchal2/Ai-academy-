import "server-only";
import { SIGNATURE_HEADER, signRequest } from "@academy/shared/service-auth";

/**
 * Wake the exams grader. Learner/staff traffic goes straight to Postgres RPCs; this only nudges grading so results
 * arrive in seconds instead of on the next poll.
 *  - EXAMS_URL set (compose / own servers): signed POST to the exams container (it also polls on its own).
 *  - EXAMS_URL unset + EXAMS_DATABASE_URL set (free Vercel test): run one grading pass in-process.
 *  - Neither: no-op. Answers stay queued and staff grade them on /admin/exams.
 */
type Fetcher = (req: Request) => Response | Promise<Response>;
let embedded: Fetcher | undefined;

async function transport(): Promise<{ base: string; fetch: Fetcher } | null> {
  const url = process.env.EXAMS_URL;
  if (url) return { base: url.replace(/\/$/, ""), fetch: (r) => fetch(r) };
  if (!process.env.EXAMS_DATABASE_URL) return null;
  if (!embedded) {
    const mod = await import("@academy/exams/embedded");
    const app = mod.embeddedExams();
    embedded = (r) => app.fetch(r);
  }
  return { base: "http://exams.internal", fetch: embedded };
}

export type GradingRun = { aiGrading: boolean; expired: number; claimed: number; graded: number; failed: number };

export async function runGrading(): Promise<GradingRun | null> {
  const secret = process.env.INTERNAL_HMAC_SECRET;
  const t = secret ? await transport() : null;
  if (!t || !secret) return null;
  const path = "/v1/grading/run";
  const res = await t.fetch(new Request(`${t.base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signRequest(secret, "POST", path, "{}") },
    body: "{}",
    signal: AbortSignal.timeout(110_000),
  }));
  if (!res.ok) throw new Error(`exams grader ${res.status}`);
  return (await res.json()) as GradingRun;
}

/** Fire-and-forget variant for `after()`: never throws. */
export async function kickGrading(): Promise<void> {
  try { await runGrading(); } catch (e) { console.warn(JSON.stringify({ level: "warn", msg: "grading kick failed", error: (e as Error).message })); }
}
