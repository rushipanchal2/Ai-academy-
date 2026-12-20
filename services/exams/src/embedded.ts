import { buildExams } from "./build.js";

/**
 * In-process exams service for hosts without containers (the free Vercel test deploy). No background loop there:
 * web runs one grading pass after each submit (Next `after()`), and staff can trigger more from the admin page.
 * One pooled connection per serverless instance (Supavisor transaction pooler, port 6543).
 */
let instance: ReturnType<typeof buildExams> | undefined;
export function embeddedExams(): { fetch: (req: Request) => Response | Promise<Response> } {
  instance ??= buildExams({ ...process.env, GRADER_INTERVAL_MS: "0", GRADER_BATCH: process.env.GRADER_BATCH ?? "3" }, 1);
  return instance.app;
}
