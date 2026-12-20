# referrals & payouts (Phase 6, `referrals` schema)

No container. Rules and money live in Postgres (`referrals.*`, SECURITY DEFINER RPCs), UI in `web`. Same pattern as
exams and certificates ([ADR 0005](../adr/0005-exam-engine.md), [ADR 0006](../adr/0006-certificates.md)); the
trade-offs specific to money are in [ADR 0007](../adr/0007-referrals-ledger.md).
Migration: [`20261220000700_phase6_referrals.sql`](../../supabase/migrations/20261220000700_phase6_referrals.sql).

## Programs
| | Referral (any learner) | Affiliate (`affiliate` role) |
|---|---|---|
| Rate (default) | 10% | 20% |
| Code | auto, 8 chars Crockford | auto, or vanity (`referral_set_code`, old links break) |
| Per-account override | `accounts.rate_bp` (admin) | same |

Base = **taxable value** of the order (after coupon, GST-exclusive). `amount = floor(base × rate_bp / 10000)`,
CHECK-enforced. Rates are snapshotted on the commission row; settings changes apply to new accruals only.

## Lifecycle
| Step | Where | Rules |
|---|---|---|
| Click | `GET /r/<CODE>?next=/courses/x` → `referral_track_click` (anon) | dedupe per visitor 30 min on `sha256(ip|ua|day)` (raw IP never stored); sets first-touch cookie `aia_ref` (30 days, httpOnly) |
| Attribute | `bindReferralFromCookie` after OAuth callback / magic link / OTP, immediately if already signed in, or the "Were you referred?" form | `referral_attribute`: one referrer per user forever; refuses self, 2-cycles, inactive codes, users with a paid order. Valid `attribution_days` (90) |
| Accrue | `AFTER INSERT/UPDATE OF status ON billing.orders` → `referrals.accrue_for_order` | only when status becomes `paid` (only `billing.mark_order_paid` does that, after HMAC + captured-amount checks); paid inside the window; referrer active. `unique(order_id)` = idempotent. Runs in a subtransaction: errors go to `referrals.accrual_failures`, the payment still commits |
| Hold | ledger `effective_at = paid_at + hold_days` (30) | pending until then; refunds/fraud reversed before payout net to zero |
| Withdraw | `referral_request_withdrawal(amount, idempotency_key)` | account row lock; ≥ min (₹500); ≤ available; one open request; payout details required and locked while open; TDS computed (below); wallet debited now |
| Decide | `/admin/payouts` → `staff_withdrawal_decide` | admin, **not own** (four eyes); reject needs a reason and re-credits |
| Pay | admin transfers, records UTR → `staff_withdrawal_mark_paid` | idempotent on the same UTR; `mark_failed` re-credits (bounce, wrong VPA) |
| Reverse | `staff_commission_reverse(order, reason)` | idempotent; after payout the balance goes negative (clawback) |

States: `requested → approved → (processing) → paid`, or `requested → rejected | cancelled`, `approved → failed`.
Emails via the outbox: `referral_commission` (to referrer on accrual), `payout_update` (approved, rejected, paid, failed).

## Wallet = ledger
`referrals.ledger` is append-only (trigger) with `unique (kind, ref_id)`; balances are sums, never stored.
`available = Σ effective_at ≤ now`, `pending = Σ effective_at > now`. Kinds: `commission` (+), `commission_reversal`
(−, same `effective_at` as the commission if still held), `withdrawal` (−, at request), `withdrawal_release` (+).
Check: `select kind, sum(amount_paise) from referrals.ledger where user_id = '<id>' group by 1;`

## TDS (Income-tax Act 2025 s.393, ex-194H)
Deducted **at payout** on the FY's cumulative gross (withdrawals not rejected/cancelled/failed) once it exceeds the
threshold, as a catch-up: `tds = round(fy_gross × rate) − tds_already_deducted`, capped so ≥ ₹1 is sent. Rate 2% with
PAN, 20% without (206AA). Threshold ₹20,000/FY. All three are `referrals.settings` columns: **confirm with the CA**
(credit-vs-payment timing, whether learner referral rewards are commission). `/admin/payouts` shows TDS by quarter
of payment for the quarterly return; deposit and Form 16A are manual. GST on affiliate commission (registered
affiliates invoicing us) is not modelled.

## Razorpay Payouts readiness
Payouts are manual today (no RazorpayX account). Each withdrawal already carries what `POST /v1/payouts` needs:
`payout_reference` (`reference_id`, ≤ 40 chars), `payout_idempotency_key` (`X-Payout-Idempotency`), `payout_mode`
(`UPI` / `IMPS`), `payout_purpose` (`payout`), destination snapshot, and `accounts.razorpay_contact_id` /
`razorpay_fund_account_id` columns (cleared when payout details change). Automating it = a worker that moves
`approved → processing` with the API call, plus a payout webhook (HMAC) that sets `paid` / `failed` via the same RPC
logic. Not built.

## Web
| Path | Who | What |
|---|---|---|
| `/r/[code]` | anyone | click + cookie + redirect (`next` via `safeNextPath`) |
| `/referrals` | signed in | link, vanity code (affiliates), stats, balances, withdraw with live TDS preview, payout details (UPI/bank + PAN, masked on read), "Were you referred?", earnings, withdrawals |
| `/admin/payouts` | admin | queue (approve / reject / mark paid with UTR / failed), liability, TDS by quarter, recent commissions + reverse, accrual failures + re-run |
| `/admin/referrals` | admin | program settings, accounts (suspend with reason, rate override) |

Actions: [`src/app/referrals/actions.ts`](../../apps/web/src/app/referrals/actions.ts) (`action()` + Zod from
`src/lib/validation/referrals.ts`; roles checked again in SQL). Contracts: `@academy/shared/referrals`.

## Abuse controls (and gaps)
Self-referral, cycles, existing customers, first touch, suspended referrers earn nothing, hold period, four-eyes
payouts, payout-detail lock, audit on every write. Not covered: multi-account farming (same person, two emails), click
spam on the anon RPC (rate limiting is Phase 7). Watch `signups` vs `customers` per account on `/admin/referrals`.

## Tests
`supabase/tests/90_referrals_test.sql` (privileges, attribution rules, accrual through the real `mark_order_paid`,
replays, failure isolation + re-run, hold, TDS thresholds with/without PAN, four eyes, reversal netting),
`packages/shared/tests/referrals.test.ts` (same TDS numbers), notifications template tests.
