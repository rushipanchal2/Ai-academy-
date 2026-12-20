# Data model & RLS

The column-level truth is generated from the migrations: **[Schema reference](../reference/schema.md)**. This page
explains ownership, the conceptual model and the rules every migration follows.

## Ownership: schema per service
| Schema | Owner | DB role (NOLOGIN) | Client access | Status |
|---|---|---|---|---|
| `public` (identity) | Supabase Auth + `web` | n/a (users via `authenticated` / `anon`) | PostgREST under RLS | main |
| `public` (LMS catalog, progress, assignments, live sessions) | `web` for now; moves to `lms.*` when `services/lms` exists | n/a | PostgREST under RLS; writes via RPCs | main |
| `notify` | `services/notifications` | `notifications_service` | none (no policies for users) | main |
| `billing` | `services/billing` | `billing_service` | none; reads through `public.billing_*` definer helpers | main |
| `exams` | `services/exams` | `exams_service` (no table grants; claim/record functions only) | none; learners/staff via `public.exam_*` / `public.staff_exam_*` definer RPCs | main |
| `achievements` | SQL RPCs (rendering/signing in `services/certificates`, which has no DB role) | none | none; `public.certificate_*`, `public.leaderboard`, `public.my_progress`, `public.staff_*` definer RPCs; `certificate_verify` is `anon` | main |
| `referrals` | SQL RPCs + web ([referrals](../services/referrals.md)) | none | none; `public.referral_*` / `public.staff_referral_*` / `public.staff_withdrawal*` definer RPCs; `referral_track_click` is `anon`. Reads `billing.orders` and is fed by an `AFTER` trigger on it ([ADR 0007](../adr/0007-referrals-ledger.md)) | Phase 6 PR |
| `llm_hub` | `services/llm-hub` | `llm_hub_service` | none (keys minted by CLI as owner; provider keys stored as hub-sealed ciphertext) | main |
| `public` (agents: `agent_*`, `news_items`, `content_plans`, `review_items`, `ai_shorts`, `marketing_*`) + `pgboss` | `services/agents` | `agents_service` (insert drafts, never decide) | admins read/configure under RLS; decisions via `review_decide()` / `marketing_mark_posted()`; `ai_shorts` anon read | main |

A LOGIN user per environment is granted the service role out of band
(`create role billing_app login password '…' in role billing_service;`), so passwords never live in migrations.
**No service reads another service's tables**: it calls the owner's API, consumes its events, or uses a narrow
`SECURITY DEFINER` function the owner exports (e.g. `public.grant_purchase_enrollment` for billing → LMS).

## Conceptual model
```mermaid
erDiagram
  AUTH_USER ||--|| PROFILE : "1:1, trigger-created"
  PROFILE ||--o{ USER_ROLE : "student | instructor | admin | affiliate"
  PROFILE ||--o{ AUDIT_LOG : "actor (append-only)"
  LEARNING_PATH }o--o{ COURSE : "learning_path_courses"
  COURSE ||--o{ MODULE : has
  MODULE ||--o{ LESSON : has
  LESSON ||--o| LESSON_CONTENT : "gated body (video, markdown, lab, cards)"
  LESSON ||--o{ QUIZ_QUESTION : "answer key never granted"
  PROFILE ||--o{ ENROLLMENT : ""
  COURSE ||--o{ ENROLLMENT : ""
  ENROLLMENT ||--o{ LESSON_PROGRESS : ""
  PROFILE ||--o{ QUIZ_ATTEMPT : "idempotent per attempt key"
  COURSE ||--o{ ASSIGNMENT : ""
  ASSIGNMENT ||--o{ SUBMISSION : "graded by staff"
  COURSE ||--o{ LIVE_SESSION : "join link only for enrolled"
  ORDER ||--o{ PAYMENT : "billing"
  ORDER ||--o| INVOICE : "gapless per FY, immutable"
  COUPON ||--o{ COUPON_REDEMPTION : ""
  ORDER ||--o| ENROLLMENT : "fulfilment"
  COURSE ||--o{ EXAM : "exams.exams (no cross-schema FK)"
  EXAM ||--o{ EXAM_QUESTION : "keys/rubrics never granted"
  EXAM ||--o{ EXAM_ATTEMPT : "deadline on DB clock, one active per user"
  EXAM_ATTEMPT ||--o{ EXAM_ANSWER : "auto | queued -> ai | needs_review | manual"
  EXAM_ATTEMPT ||--o{ PROCTOR_EVENT : "integrity signals"
  ENROLLMENT ||--o| CERTIFICATE : "achievements.certificates: one per user+course, immutable snapshot, revocable"
  PROFILE ||--o| LEADERBOARD_PREF : "opt-out (RPC write, own-row read)"
  PROFILE ||--o| REFERRAL_ACCOUNT : "code, payout details, PAN (referrals.accounts)"
  REFERRAL_ACCOUNT ||--o{ REFERRAL_CLICK : "/r/<code>"
  REFERRAL_ACCOUNT ||--o{ ATTRIBUTION : "first touch, one per referred user"
  ORDER ||--o| COMMISSION : "trigger on paid; unique(order_id)"
  COMMISSION ||--o{ LEDGER_ENTRY : "commission, reversal"
  REFERRAL_ACCOUNT ||--o{ WITHDRAWAL : "one open at a time; TDS snapshot"
  WITHDRAWAL ||--o{ LEDGER_ENTRY : "debit, release"
```

## RLS patterns in use
| Pattern | Where | How |
|---|---|---|
| Owner-or-privileged read | `profiles`, `user_roles` (admin); `enrollments`, `lesson_progress`, `quiz_attempts` (staff) | `user_id = (select auth.uid()) or (select public.has_role('admin'))` / `(select public.is_staff())` |
| Public catalog | `learning_paths`, `courses`, `course_modules`, `lessons` | `anon, authenticated` read where `status = 'published'`; staff see drafts |
| Gated content | `lesson_content`, `quiz_questions`, `live_sessions.join_url` | `can_access_lesson()`: enrolled ∨ preview lesson ∨ staff; `live_session_links()` for URLs |
| Column grants | `profiles` | `UPDATE` granted on safe columns only (not `email`, `is_suspended`) |
| RPC-only writes | learner state, roles, suspension, quiz grading, reordering | no `INSERT/UPDATE` policy; `SECURITY DEFINER` function re-checks `auth.uid()` / `has_role()` and audits in the same txn |
| Service-only | `notify.outbox`, `billing.*`, `llm_hub.*` | RLS on, no user policies; only the service role has grants |
| Append-only | `audit_log` | no grants for writes + trigger that rejects `UPDATE/DELETE` |
| Immutable snapshot | `achievements.certificates` | no client grants; trigger rejects changes except revocation columns, and all deletes |
| Append-only ledger | `referrals.ledger` | trigger rejects `UPDATE/DELETE`; `unique (kind, ref_id)` makes each money movement idempotent; balances are sums |
| Cross-schema hook | `billing.orders` → `referrals.on_order_paid` | `AFTER` trigger owned by the consumer; subtransaction so its errors never roll back the producer |
| Derived, not stored | XP / leaderboards | `achievements.xp_events()` computes from completions + graded attempts on read |

`has_role()`, `is_staff()`, `can_access_lesson()` are `SECURITY DEFINER`, `stable`, `search_path = ''`, so policies
don't recurse through RLS on `user_roles`. Policies wrap them as `(select fn())` so Postgres evaluates them once per
statement (initPlan) instead of once per row.

## Migration rules (enforced in review and CI)
- **Forward-only, idempotent** (`if not exists`, `create or replace`, `drop policy if exists` before `create policy`).
  CI applies every migration **twice** to vanilla Postgres plus a Supabase stub (`pnpm test:db`).
- **RLS on every table** in the same migration that creates it. `gen-schema.mjs --check` fails CI otherwise.
- **Unique version prefix.** `supabase db push` keys on the version; two files with the same prefix break deploys.
  CI fails on duplicates. Rebase and renumber before merging if another PR took your number.
- **Every `SECURITY DEFINER` function** sets `search_path = ''` (or a fixed path), checks the caller, and revokes
  `execute` from `public`/`anon` unless intended.
- **Money in integer paise**, timestamps `timestamptz`, ids `uuid` (`gen_random_uuid()`), deterministic UUIDs in seeds.
- **Tests:** add assertions to `supabase/tests/NN_*_test.sql` for every new policy or RPC (positive and negative cases).
- Regenerate the reference after any migration change: `pnpm --filter @academy/docs schema`.

## Seeds
- `supabase/seed.sql` (sample path) loads on `supabase start` / `db reset` only (and in Deploy when
  `SEED_SAMPLE_DATA=true`, which the workflow refuses for production).
- `supabase/seeds/*.sql` is **compiled course content** (`content/courses/<slug>/` → `pnpm content:seed`): course,
  modules, lessons, card decks, quizzes, `exams.exams` + `exams.questions` (`exams/<slug>.json`, contract
  `ExamQuestionsSpec` in `@academy/shared/cards`) and launch coupons (`billing.coupons`, insert-if-absent so Admin →
  Billing owns them afterwards). It loads locally like the sample seed and is **published to the deploy environment (whatever `SUPABASE_DB_URL` points at) by every
  Deploy** (step "Publish course content"). Deterministic ids + upserts, so re-runs never touch learner progress,
  attempts or orders; deleting an answered exam question aborts the seed. Content-owned rows are overwritten on the next
  deploy, so edit seeded courses and exams in `content/`, not in Admin (coupons are the exception).
