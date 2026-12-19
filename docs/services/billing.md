# billing (`services/billing`)

Hono service that owns Razorpay orders, payments, webhooks, coupons and GST invoices (`billing.*`). Product-level
design, Razorpay setup steps and the test-mode checklist: [billing.md](../billing.md).

## Topologies
| Host | How web reaches billing | Where Razorpay secrets live |
|---|---|---|
| Compose (own servers) | `BILLING_URL=http://billing:8082`, HMAC-signed HTTP | billing container only |
| Vercel test (no containers) | `BILLING_URL` unset → `@academy/billing/embedded` runs the same Hono app in-process | web's env |

Same signed contract either way (`src/lib/billing/client.ts` in web builds a signed `Request` and hands it to
`fetch` or `app.fetch`).

## API
| Route | Auth | Behaviour |
|---|---|---|
| `GET /health`, `GET /ready` | none | liveness / `select 1` |
| `POST /v1/quote` | HMAC | price + GST split + coupon check, no writes |
| `POST /v1/orders` | HMAC | idempotent on `(userId, idempotencyKey)`; our row first, then Razorpay order (`receipt` = our id); 100% coupon fulfils immediately |
| `POST /v1/payments/verify` | HMAC | checkout callback: signature over **stored** order id, then fetch payment, require `captured` + order + amount |
| `POST /v1/orders/list` | HMAC | learner's orders (abandoned checkouts > 1 day hidden) |
| `POST /v1/invoices/pdf` | HMAC | owner or admin; react-pdf from the immutable snapshot |
| `POST /v1/admin/{orders,coupons,coupons/upsert,coupons/active}` | HMAC + DB admin re-check | admin console data and coupon writes |
| `POST /webhooks/razorpay` | Razorpay HMAC over raw body | reached via web `/api/webhooks/razorpay` (raw pass-through); inbox dedupe on `x-razorpay-event-id` |

Errors: `{ error, message }` with 401 (bad HMAC), 403, 404, 409 (already enrolled, free course), 422 (validation,
coupon rejections, payment mismatch). Webhook: 400 bad signature, 200 processed/duplicate/rejected, 500 transient.

## Data and fulfilment
`billing.mark_order_paid(order, payment, seller)` (SECURITY DEFINER) is the only way an order becomes paid: row lock,
payment upsert, coupon redemption, gapless per-FY invoice (`AIA/2627/000001`), `public.grant_purchase_enrollment`,
`notify.enqueue('purchase:<order>', …)`, audit row. Replays return the existing invoice. Tables, RLS and constraints:
[schema reference](../reference/schema.md#schema-billing).

## Config
`PORT` (8082), `APP_ENV`, `BILLING_DATABASE_URL` (LOGIN user in `billing_service`; transaction pooler :6543 when
embedded), `INTERNAL_HMAC_SECRET`, `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET`,
`ALLOW_LIVE_PAYMENTS`, `SELLER_LEGAL_NAME` / `SELLER_STATE_CODE` / `SELLER_ADDRESS` / `SELLER_GSTIN` /
`SELLER_EMAIL`, `INVOICE_PREFIX` (AIA), `SAC_CODE` (999293), `BRAND_NAME`. Zod-validated at boot; live keys need
`APP_ENV=production` + `ALLOW_LIVE_PAYMENTS=true`; production needs `SELLER_GSTIN`.

## Tests
- `tests/billing.test.ts`: GST maths, coupons, signatures, idempotent orders, verify flow, webhook dedupe/rejects, PDF.
- `tests/pg.integration.test.ts` (CI `database` job): concurrent webhook + callback + duplicate on real Postgres →
  one invoice, one enrolment, one email.
- `supabase/tests/40_billing_test.sql`: privileges, constraints, idempotent fulfilment, numbering, FY rollover.

## Operating it
See [runbook: payment taken but no access](../operations/runbook.md#payment-taken-but-no-access).
`select event, result, last_error from billing.webhook_events order by received_at desc limit 20;`
