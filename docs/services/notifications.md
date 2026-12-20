# notifications (`services/notifications`)

Hono HTTP API + outbox worker in one process. Delivers email (Resend; console provider when no key) and WhatsApp
(stub until the Business API is set up).

## API
| Route | Auth | Behaviour |
|---|---|---|
| `GET /health` | none | liveness |
| `GET /ready` | none | `select 1` on the pool |
| `POST /v1/send` | HMAC (`x-academy-signature`) | Zod `sendRequest` → enqueue; 202 new, 200 duplicate, 401, 413 (> 16 KB), 422 |

Templates (`src/templates.ts`): `welcome`, `role_granted`, `purchase_receipt` (queued by `billing.mark_order_paid`),
`exam_result` (queued by `exams.recompute_attempt` when async grading finishes), `certificate_issued`
(`public.certificate_claim`), `generic`. Every template the database enqueues must exist here, or the row goes dead.

## Worker
Claims up to `WORKER_BATCH` (20) rows with `FOR UPDATE SKIP LOCKED`, sends, marks `sent` or reschedules with
exponential backoff + full jitter (cap 1 h) until `MAX_ATTEMPTS` (8) → `failed`. Loops without sleeping while there
is work, otherwise every `WORKER_INTERVAL_MS` (2 s). Graceful shutdown on SIGTERM drains the in-flight batch.

Producers enqueue in their own transaction with `notify.enqueue(...)` (a `SECURITY DEFINER` function), e.g. the
`profiles_enqueue_welcome` trigger. On the Vercel test deploy this service is not running, so rows stay `pending`.

## Config
`PORT` (8081), `DATABASE_URL` (LOGIN user in `notifications_service`), `INTERNAL_HMAC_SECRET`, `RESEND_API_KEY`
(optional), `EMAIL_FROM`, `SITE_URL`, `WORKER_BATCH`, `WORKER_INTERVAL_MS`, `MAX_ATTEMPTS`. Validated by Zod at boot.

## Operating it
- Stuck mail: `select status, count(*) from notify.outbox group by 1;` then look at `last_error` on `failed` rows.
- Re-drive a failed row: `update notify.outbox set status='pending', attempts=0, available_at=now() where id = …;`
  (safe: the provider idempotency key prevents duplicates within Resend's window).
- Free Resend tier is about 100 emails/day; Supabase Auth emails use their own sender until custom SMTP is set.
