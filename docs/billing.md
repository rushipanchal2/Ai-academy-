# Billing (Phase 3): Razorpay checkout, coupons, GST invoices

## Shape
```
browser ──Razorpay Checkout.js──▶ Razorpay
   │ server actions (DAL auth + Zod)              │ webhook (HMAC over raw body)
   ▼                                               ▼
apps/web (BFF) ── HMAC-signed internal HTTP ──▶ services/billing ── billing.* schema (Postgres)
   /checkout/[slug], /billing, /admin/billing      │  billing.mark_order_paid(): ONE transaction
   /api/webhooks/razorpay (raw pass-through)       │   payment row · order paid · coupon redemption ·
   /api/invoices/[id] (PDF)                        │   invoice no. (gapless per FY) · enrollment ·
                                                   │   receipt email (notify.outbox) · audit_log
```
- **Topologies.** Self-hosted (compose): `BILLING_URL=http://billing:8082`, Razorpay secrets live only in the billing
  container. Free Vercel test deploy: `BILLING_URL` unset, the same Hono app runs in-process inside web
  (`@academy/billing/embedded`), same signed contract, so nothing forks.
- **Money.** Integer paise end to end; list prices are GST-exclusive. Place of supply = buyer GSTIN state, else profile
  state, else seller state (IGST Act s.12(2)(b)). Same state → CGST 9% + SGST 9%; otherwise IGST 18%. Each tax
  component is rounded half-up; DB CHECK constraints enforce `taxable = list − discount` and
  `total = taxable + taxes` and the intra/inter split, so app bugs can't write inconsistent orders.
- **Fulfilment is idempotent and race-free.** Both the checkout callback (fast path) and the webhook (source of truth)
  call `billing.mark_order_paid`, which row-locks the order. The callback never trusts the signature alone: it fetches
  the payment from Razorpay and requires `captured`, same order, same amount. Webhooks are deduped on
  `x-razorpay-event-id` (`billing.webhook_events`), tolerate any event order, never downgrade a captured payment, and
  ack permanent problems (amount mismatch) with 200 + `rejected` so Razorpay doesn't retry for 24h.
- **Coupons.** Percent or flat (pre-GST), optional course, window, global cap and per-learner cap (counted on paid
  redemptions). A 100% coupon enrols without the gateway and issues no invoice. Known gap: two simultaneous
  checkouts can both pass the global cap check (overrun ≤ concurrent buyers); fine for launch codes.
- **Invoices.** `AIA/2627/000001` (≤ 16 chars, GST rule 46), gapless per Indian FY via a row-locked counter, issued in the
  fulfilment transaction, immutable (trigger), seller + buyer snapshotted. PDF is rendered on demand with react-pdf
  from the snapshot (no storage needed). SAC defaults to 999293; confirm with your CA. Credit notes / refunds:
  Razorpay dashboard for now, credit-note module later.

## Rishi: set up Razorpay test mode (≈15 min, no KYC needed for test mode)
1. Sign up at https://dashboard.razorpay.com with the business email; stay in **Test Mode** (toggle top bar).
2. **Account & Settings → API Keys → Generate Test Key.** Copy Key ID (`rzp_test_…`) and Key Secret (shown once).
3. **Account & Settings → Payment capture:** Automatic capture (default). Uncaptured payments are auto-refunded.
4. **Webhooks → Add New Webhook** (Test mode):
   - URL: `https://<your test domain>/api/webhooks/razorpay` (on the free Vercel test: `https://ai-academy-sepia.vercel.app/api/webhooks/razorpay`)
   - Secret: `openssl rand -hex 32` (save it; this is `RAZORPAY_WEBHOOK_SECRET`)
   - Events: `payment.captured`, `payment.failed`, `order.paid`
5. Database login for billing (Supabase SQL editor of the **test** project, after the Deploy workflow has migrated it):
   ```sql
   create role billing_app login password '<openssl rand -hex 24>' in role billing_service;
   ```
6. Put the values in place (never in chat or git):
   - **Vercel** (project → Settings → Environment Variables, Preview + Production of the test project):
     `INTERNAL_HMAC_SECRET` (`openssl rand -hex 32`), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`,
     `BILLING_DATABASE_URL` = `postgresql://billing_app.eavcyvnrwrgkcunjqaxx:<password>@aws-1-eu-west-1.pooler.supabase.com:6543/postgres`
     (transaction pooler, port 6543; copy the host from Supabase → Connect), `SELLER_LEGAL_NAME`, `SELLER_STATE_CODE`,
     `SELLER_ADDRESS`, optional `SELLER_GSTIN`, `APP_ENV=test`. Redeploy.
   - **GitHub environments** (server deploys): fill the new Billing block in `docs/secrets/*.env` and run the
     `gh secret set -f` / `gh variable set -f` commands from [deploy.md](deploy.md).
7. Test cards / UPI (Test mode): https://razorpay.com/docs/payments/payments/test-card-details/ (card
   `4100 2800 0000 1007`, any future expiry, any CVV; UPI `success@razorpay` / `failure@razorpay`).

## Verification checklist (test mode)
- [ ] Course page of a paid course shows **Buy now** → `/checkout/<slug>` with price, GST split and total.
- [ ] Profile state = seller state → CGST + SGST; another state → IGST; GSTIN set → GSTIN's state wins.
- [ ] Coupon: create `LAUNCH20` in **Admin → Billing**, apply at checkout, discount shows before GST; bad/expired codes
      show a friendly error; a 100% coupon enrols without opening Razorpay.
- [ ] Pay with the test card / `success@razorpay`: redirected into the course; **Billing** lists the order as Paid with
      an invoice link; the PDF shows supplier, buyer, place of supply, SAC, tax split and amount in words.
- [ ] Razorpay Dashboard → Webhooks → the event shows **200**. Re-send it: still 200, nothing duplicated
      (`select count(*) from billing.invoices` unchanged).
- [ ] `failure@razorpay`: error shown, order stays Pending, no enrolment.
- [ ] Close the Razorpay modal mid-payment and pay again: same order is reused (one Razorpay order per attempt key).
- [ ] Receipt email row in `notify.outbox` (template `purchase_receipt`).
- [ ] Admin → Billing shows the order, totals for the last 30 days, and coupon usage.

## Before live payments (do not skip)
- **Vercel Hobby forbids commercial use.** Take real money only from your own servers (compose stack) or Vercel Pro.
- Razorpay KYC + website compliance pages (terms, privacy, refund/cancellation, contact, pricing) live on the site.
- GST registration: `SELLER_GSTIN` is required when `APP_ENV=production` (the service refuses to start without it).
- Live keys (`rzp_live_…`) are refused unless `APP_ENV=production` **and** `ALLOW_LIVE_PAYMENTS=true`.
- A separate live-mode webhook with its own secret; production secrets only in the `production` GitHub environment.
