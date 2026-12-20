# exams (`services/exams`)

Phase 4 exam engine. Two halves with different trust levels:

| Part | Where | Who calls it |
|---|---|---|
| Exam rules: start, autosave, submit, deadline, auto-scoring, anti-cheat counters, staff overrides | Postgres (`exams.*` + `public.exam_*` / `public.staff_exam_*` SECURITY DEFINER RPCs) | web, with the user's JWT |
| LLM grading of `descriptive` / `code` answers + expiry of overdue attempts | `services/exams` (Hono worker, :8084) | its own poll loop; web nudges it after a submit |

Why the rules live in SQL, not the service: submit, expiry and grading must serialise on one row lock and commit with
the score, the outbox email and the audit row. Doing that in a service would add a network hop and a second place to
get idempotency wrong. The service is a stateless worker that only ever sees anonymous `(question, rubric, answer)`.
Decision record: [ADR 0005](../adr/0005-exam-engine.md).

## Topologies
| Host | Grading trigger | Config on web |
|---|---|---|
| Compose (own servers) | container loop every `GRADER_INTERVAL_MS` + signed `POST /v1/grading/run` from web after a submit | `EXAMS_URL=http://exams:8084` |
| Vercel test (no containers) | `@academy/exams/embedded` runs one pass in Next `after()` after a submit; admins can press **Run grader now** | `EXAMS_DATABASE_URL` (+ `LLM_HUB_URL`, `LLM_HUB_API_KEY`) |
| Neither configured | none; answers stay `queued`, staff grade on `/admin/exams/attempts/[id]` | — |

## Lifecycle
```mermaid
stateDiagram-v2
  [*] --> in_progress: exam_start (idempotent key; resumes the active attempt)
  in_progress --> grading: exam_submit / deadline + 30 s (exam_attempt, expire_overdue)
  grading --> graded: all answers auto / ai / manual
  grading --> needs_review: LLM confidence < 0.6, model flagged, or 5 failed tries
  needs_review --> graded: staff_grade_answer (audited)
  graded --> grading: staff_regrade_attempt
```
Answer `grade_status`: `saved` → `auto` (single/multi/short, scored in SQL at submit) or `queued` → `ai` /
`needs_review` → `manual` (staff, final). Score = sum of points; pass = `score*100 >= pass_pct*max_score`, computed only
when nothing is pending. An email (`exam_result`) goes out when an attempt reaches `graded` *after* a wait.

## Anti-cheat (basic, by design)
| Control | Mechanism |
|---|---|
| Clock | `deadline_at = least(start + duration, closes_at)` on the DB clock; client timer is display only (skew-corrected) |
| Late writes | saves refused after deadline + 30 s; a late submit keeps only what was saved in time |
| Keys | no table grants to clients; RPCs strip `correct_option_ids`, `accepted_answers`, `rubric`, `reference_answer` until the reveal policy allows |
| Ordering | per-attempt question and option shuffle, stored on the attempt (stable across reloads) |
| Attempts | `max_attempts`, one active attempt per (exam, user) (partial unique index + advisory lock) |
| Signals | tab hidden, window blur, fullscreen exit, paste, copy, right-click → `exam_log_event` (capped at 500); attempt `flagged` at `flag_threshold` |

Signals are evidence for a human, never an automatic fail. Not covered: webcam proctoring, lockdown browser, IP
pinning, plagiarism detection; revisit for certification exams in Phase 5.

## LLM grading
- Model aliases: `GRADER_MODEL_TEXT` (`tier-smart`) for descriptive, `GRADER_MODEL_CODE` (`tier-code`) for code; JSON
  mode, temperature 0. Hub key needs only those aliases.
- Prompt fences the answer in `<answer>` tags and neutralises tag-breaking; the system prompt says to give 0 and set
  `needs_review` on injection attempts. Points are clamped in TS *and* SQL.
- Code is read, not executed (no sandbox yet). Rubrics should say what a correct, edge-case-safe answer looks like.
- No identity reaches the hub: `exams.claim_grading()` returns answer + question only.
- Failures back off `30 s · 2^tries` (max 1 h); after `GRADER_MAX_TRIES` (5) the answer goes to staff review.
- Without a hub the loop only expires attempts and burns no tries.

## API (internal)
| Route | Auth | Behaviour |
|---|---|---|
| `GET /health`, `GET /ready` | none | liveness / `select 1` |
| `POST /v1/grading/run` | HMAC | one pass: expire overdue attempts, claim + grade up to `GRADER_BATCH` answers |
| `POST /v1/grading/status` | HMAC | queue depth (`queued`, `leased`, `oldest`) |

## Data
Schema `exams` (role `exams_service`): `exams`, `questions`, `attempts`, `answers`, `proctor_events`. The role has
**no table grants**, only `claim_grading`, `record_grade`, `grading_failed`, `expire_overdue`, `queue_depth`.
Claims use `FOR UPDATE SKIP LOCKED` + a lease, so any number of workers (container loop, web kick, admin button) can
overlap. Lock order everywhere is attempt → answer. Tables and functions: [schema reference](../reference/schema.md#schema-exams).

## Config
`PORT` (8084), `APP_ENV`, `EXAMS_DATABASE_URL` (LOGIN user in `exams_service`; transaction pooler :6543 when
embedded), `INTERNAL_HMAC_SECRET`, `LLM_HUB_URL` + `LLM_HUB_API_KEY` (both or neither), `GRADER_MODEL_TEXT`,
`GRADER_MODEL_CODE`, `GRADER_INTERVAL_MS` (5000; 0 = no loop), `GRADER_BATCH` (4), `GRADER_MAX_TRIES` (5),
`GRADER_TIMEOUT_MS` (120000).

Setup per environment (after the migration ran): `create role exams_app login password '<openssl rand -hex 24>' in role exams_service;`
and mint a hub key: `pnpm --filter @academy/llm-hub keys create exams-grader tier-smart,tier-code`.

## Tests
- `supabase/tests/70_exams_test.sql` (63 assertions): privileges, key secrecy, idempotent start/submit, attempt limits,
  deadline and late flush, auto-scoring, grading queue (lease, backoff, clamp, idempotent record), override + email,
  question lock + duplicate, flags, worker expiry.
- `tests/grader.test.ts`: prompt fencing, verdict parsing/clamping, hub client, worker tick, HMAC, shared contracts.
- `tests/pg.integration.test.ts` (CI `database` job): 5 racing submits finalise once; 3 concurrent graders × 6 attempts
  grade every answer exactly once and send 6 emails.
