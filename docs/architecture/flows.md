# Key flows

Sequence diagrams for the paths that carry security or money. Names match the code so you can grep.

## Sign-in and request authorization
Email OTP (or Google OAuth) through Supabase Auth; every server render, route and action re-derives identity.

```mermaid
sequenceDiagram
  autonumber
  actor U as Browser
  participant P as proxy.ts
  participant W as web (page / action)
  participant D as DAL getSessionUser()
  participant A as Supabase Auth
  participant DB as Postgres (RLS)

  U->>W: POST login (email)
  W->>A: signInWithOtp
  A-->>U: email with 6-digit code + link
  U->>W: verify code (/login) or /auth/confirm?token_hash
  W->>A: verifyOtp → session cookies
  Note over A,DB: first sign-in: trigger handle_new_user → profiles + student role + audit_log + notify.enqueue(welcome)
  U->>P: GET /dashboard (cookies)
  P->>A: refresh session if needed (UX only, no authz)
  P->>W: forward
  W->>D: requireUser() / requireRole()
  D->>A: getClaims() (verifies JWT via JWKS)
  D->>DB: profiles + current_user_roles() as the user
  DB-->>D: rows allowed by RLS
  D-->>W: SessionUser {id, roles from DB, profile}
  W->>DB: queries / RPCs as the user (RLS applies again)
```
Roles are read from the database on every request, not from the JWT, so revocation and suspension take effect
immediately. The optional `custom_access_token_hook` adds an `app_roles` claim for future edge routing only.

## Server action (mutation) pipeline
`action()` in `apps/web/src/lib/action.ts` wraps every mutation:

1. `requireUser` / `requireRole` (DAL) → 2. Zod `safeParse` of the form input → 3. call an RPC or table write as the user
→ 4. Postgres re-checks (RLS policy or `SECURITY DEFINER` function that checks `has_role()`), writes the audit row in
the same transaction → 5. `revalidatePath` / `updateTag` for cached views.

## Transactional outbox (notifications)
```mermaid
sequenceDiagram
  participant P as Producer (trigger, RPC or service)
  participant DB as Postgres
  participant N as notifications worker
  participant R as Resend

  P->>DB: BEGIN, state change, notify.enqueue(key, template, …), COMMIT
  loop every WORKER_INTERVAL_MS (2 s), drains without sleeping
    N->>DB: UPDATE … status='processing' WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED LIMIT n)
    N->>R: send (idempotency key = outbox key)
    alt ok
      N->>DB: status='sent', provider_message_id
    else error
      N->>DB: status='pending', available_at = now() + backoff (exp, full jitter, ≤1 h), 'failed' after MAX_ATTEMPTS
    end
  end
```
Duplicate enqueues are no-ops (unique `idempotency_key`); a crash between send and mark-sent is absorbed by the
provider idempotency key. Multiple worker replicas are safe (`SKIP LOCKED`).

## Internal service call (sync)
`web` → service over the private network, signed with `packages/shared/src/service-auth.ts`:
`x-academy-signature: t=<unix>,v1=hex(HMAC_SHA256(secret, "t.METHOD.path.body"))`, 300 s replay window,
constant-time compare, secret ≥ 32 chars, Zod on both sides, idempotency key in the body. Example: `POST /v1/send`
returns 202 on first accept, 200 on replay, 401 unsigned, 422 invalid.

## Learning: enrol, progress, quiz
```mermaid
sequenceDiagram
  actor L as Learner
  participant W as web
  participant DB as Postgres
  L->>W: Start this path free
  W->>DB: rpc enroll_path_free(path), definer, free courses only
  L->>W: open lesson
  W->>DB: select lesson_content (RLS: can_access_lesson = enrolled ∨ preview ∨ staff)
  W->>DB: rpc record_lesson_view
  L->>W: submit quiz (client attempt key)
  W->>DB: rpc submit_quiz(attempt_key, answers)
  Note over DB: grades server-side (answer keys never granted to clients),<br/>idempotent on attempt key, completes lesson on pass,<br/>recompute_course_completion + audit in the same txn
  DB-->>W: score, explanations
```

## Exam: timed attempt, submit, LLM grading
```mermaid
sequenceDiagram
  actor L as Learner
  participant W as web
  participant DB as Postgres (exams.*)
  participant X as exams worker
  participant H as llm-hub
  L->>W: Start (idempotency key)
  W->>DB: rpc exam_start: enrolled? window? attempts left? advisory lock,<br/>shuffle, deadline = least(now + duration, closes_at)
  loop while the timer runs
    L->>W: answer (debounced autosave), tab/paste signals
    W->>DB: rpc exam_save_answer (refused after deadline + 30 s) / exam_log_event
  end
  L->>W: Submit (or auto at 0; overdue attempts are also closed lazily and by the worker)
  W->>DB: rpc exam_submit: row lock, final flush, auto-score MCQ/short,<br/>queue descriptive/code, recompute; replays return the stored result
  W-->>X: after(): signed POST /v1/grading/run (or embedded pass)
  X->>DB: claim_grading (SKIP LOCKED + lease): question, rubric, answer only
  X->>H: tier-smart / tier-code, JSON mode, T=0
  X->>DB: record_grade (clamped; confidence < 0.6 → needs_review) → recompute → exam_result email via outbox
```
Staff overrides (`staff_grade_answer`) are final and audited. Design: [services/exams](../services/exams.md).

## Certificate: claim, verify, download
```mermaid
sequenceDiagram
  actor L as Learner
  actor V as Verifier (employer)
  participant W as web
  participant DB as Postgres (achievements.*)
  participant C as certificates service
  L->>W: Claim certificate (/progress)
  W->>DB: rpc certificate_claim: existing row? → return it. Eligible (course complete + all published exams passed)?<br/>name set? insert snapshot (on conflict do nothing), audit, certificate_issued email via outbox
  DB-->>W: code AIA-XXXXX-XXXXX (same code on replay / race)
  V->>W: scan QR → /verify/<code>
  W->>DB: rpc certificate_verify (anon): printed fields + status + salted email hash
  V->>W: GET /api/certificates/<code>/pdf or /credential?format=jwt
  W->>DB: certificate_verify (410 if revoked)
  W->>C: HMAC POST /v1/pdf | /v1/credential {snapshot}
  C-->>W: PDF (vector QR) | OpenBadgeCredential signed RS256
```
Design: [services/certificates](../services/certificates.md), [ADR 0006](../adr/0006-certificates.md).

## Payment and fulfilment
```mermaid
sequenceDiagram
  actor B as Buyer
  participant W as web (BFF)
  participant S as billing service
  participant R as Razorpay
  participant DB as Postgres (billing.*)
  B->>W: /checkout/[slug] (DAL + Zod)
  W->>S: signed create-order (price, coupon, place of supply → CGST+SGST or IGST)
  S->>R: create order (paise)
  S->>DB: billing.orders (pending)
  B->>R: Checkout.js (UPI / card / netbanking)
  R-->>B: handler(payment_id, signature)
  B->>W: callback → S verifies signature AND fetches payment (captured, same order, same amount)
  R->>W: webhook (raw body) → S verifies HMAC, dedupes on x-razorpay-event-id
  S->>DB: billing.mark_order_paid(): one txn, row lock → payment, order paid, coupon redemption,<br/>gapless invoice no. per FY, enrollment, receipt in notify.outbox, audit_log
```
Callback and webhook race safely; whichever arrives second is a no-op. Full design: [billing.md](../billing.md).

## Referral: click, attribution, commission, payout
```mermaid
sequenceDiagram
  actor V as Visitor
  actor A as Affiliate
  actor M as Admin
  participant W as web
  participant DB as Postgres (referrals.* + billing.*)
  V->>W: GET /r/ARJUN20?next=/courses/x
  W->>DB: referral_track_click (anon; dedupe on sha256(ip|ua|day))
  W-->>V: 307 + first-touch cookie aia_ref (30 d)
  V->>W: sign in (OAuth / magic link / OTP)
  W->>DB: referral_attribute: once per user; no self, cycles, existing customers
  Note over DB: later: billing.mark_order_paid (HMAC-verified, captured)
  DB->>DB: AFTER trigger on billing.orders → accrue_for_order (same txn, savepoint):<br/>commission (unique order_id) + ledger row effective paid_at + hold, email via outbox
  A->>W: request withdrawal (idempotency key)
  W->>DB: referral_request_withdrawal: account row lock, ≤ available, TDS on FY gross, ledger debit
  M->>W: /admin/payouts approve (not own) → bank/UPI transfer → mark paid with UTR
  W->>DB: staff_withdrawal_decide / mark_paid (audited; reject or fail re-credits)
```
Design: [referrals](../services/referrals.md), [ADR 0007](../adr/0007-referrals-ledger.md).

## Content generation via the LLM hub
Agents worker (`content-factory`) or the `/admin/llm-hub` content runner → `POST /v1/content/tasks` (`card_deck`, `quiz`, `short_card`) with a virtual key → alias
(`tier-content`, …) → candidate providers filtered by privacy class, eval-terms flag, budget, open circuits and quota
headroom → structured output validated against `@academy/shared/cards` → human review gate → seed/import. See
[ADR 0002 on the PR branch](https://github.com/rushipanchal2/ai-academy-/pull/11).

## Agents: draft → review → publish
```mermaid
sequenceDiagram
  participant C as pg-boss cron
  participant A as agents worker
  participant H as llm-hub
  participant DB as Postgres
  actor R as Admin
  C->>A: news-draft / content-factory tick
  A->>DB: claim items (FOR UPDATE SKIP LOCKED), check caps + pause
  A->>H: content task (short_card / card_deck / quiz), then critic on tier-fast
  A->>DB: insert review_items (idempotency_key unique) with checks
  R->>DB: review_decide(id, approve) via /admin/agents
  DB->>DB: lock row → status → agents_publish() → ai_shorts / lesson_content / quiz_questions → audit_log
```
Re-running a tick or re-clicking approve is a no-op (unique idempotency key; decided rows return their status).
