# ADR 0005: Exam rules in Postgres, LLM grading in a stateless worker
- Status: accepted (Phase 4 PR, 2026-12-19)
- Context: Phase 4 needs timed exams with MCQ and written/code answers, idempotent submissions, basic anti-cheat and
  auto-scoring with free-tier LLMs. One operator, free hosting (Vercel test has no long-running processes), and the
  microservices rule from [ADR 0001](0001-microservices.md).

## Decision
1. `exams` schema owned by `services/exams`, but every learner/staff rule is a SECURITY DEFINER function called with
   the user's JWT. The DB clock is the only clock; submit/expiry/grading serialise on the attempt row lock.
2. `services/exams` is a stateless grader: claims anonymous answers (`SKIP LOCKED` + lease), calls the LLM hub
   (`tier-smart` / `tier-code`, JSON mode, temperature 0), records grades through functions. It can run as a container
   loop or embedded in web (one pass in `after()`).
3. LLM grades below 0.6 confidence, self-flagged by the model, or failing 5 times go to staff review; staff overrides
   are final and audited.
4. Take-home assignments are untimed exams (`duration_minutes = null`), so there is one submission/grading pipeline.
5. Code is graded by reading, not executing.

## Alternatives considered (and why not)
| Option | Why not (now) |
|---|---|
| Rules in the service, DB as storage | second network hop on every autosave; idempotency + timer logic split across two places; no gain while one Postgres serves all |
| Grade synchronously in the submit request | LLM latency (5-60 s) and free-tier 429s would make submit flaky; a failed call would need its own retry anyway |
| pg-boss queue | not on `main` yet; the answers table already is the queue (status + lease + backoff) with less machinery |
| Execute code (Judge0 / Piston) | needs a hardened sandbox host; the Oracle A1 VM is shared with Ollama. Revisit with a dedicated sandbox before code-heavy certification exams |
| Auto-publish every LLM grade | free models misgrade; confidence gate + staff override keeps a human on the edge cases at low cost |
| Separate assignments pipeline (`public.assignments`) | duplicate grading path; existing manual assignments stay as is (no UI yet) |

## Consequences
- + One transactional source of truth; replays and races are cheap and tested on real Postgres.
- + Works on Vercel free tier (embedded) and on our servers (container) with the same code.
- − Grading quality depends on rubric quality and free-model availability; queue can stall when the hub is down
  (answers wait, nothing is lost).
- − Anti-cheat is signal-only; not suitable for high-stakes certification without proctoring (Phase 5 decision).
