# ADR 0007: Referral money in an append-only Postgres ledger, accrued by a trigger on billing fulfilment

- Status: accepted (Phase 6 PR, 2026-12-20)
- Context: Phase 6 pays real money (commissions, withdrawals, TDS) on top of Phase 3 billing. It must be
  idempotent, auditable, never double-pay, never block a payment, and stay portable (no RazorpayX yet).

## Decision
1. **Schema `referrals`, SQL RPCs, no container** (same pattern as ADR 0005/0006). Nothing here needs secrets or
   outbound calls until payouts are automated.
2. **Accrual = `AFTER UPDATE OF status` trigger on `billing.orders`**, calling `referrals.accrue_for_order` in the same
   transaction, wrapped in a subtransaction that parks errors in `referrals.accrual_failures`. Billing code unchanged.
3. **Append-only ledger** with `unique (kind, ref_id)`; balances computed; `effective_at` implements the hold period.
4. **First-touch, per-user attribution** (not per-order, not last-click), bound at sign-in from a cookie.
5. **TDS at payout** on FY-cumulative gross with catch-up; rates/threshold are settings.
6. **Manual payouts with four eyes**, schema shaped for Razorpay Payouts (reference id, idempotency key, fund account).

## Alternatives considered (and why not)
- *Edit `billing.mark_order_paid` to call referrals*: tighter coupling, and redefining another service's function in
  this migration risks clobbering a later billing change. The trigger is the seam billing already owns (`status`).
- *Outbox event → async accrual*: decoupled, but adds a worker and a window where a paid order has no commission; the
  in-transaction hook is simpler and still failure-isolated.
- *`services/referrals` container*: nothing to run yet; revisit when RazorpayX automation needs secrets and webhooks.
- *Stored balance columns*: faster reads, but drift and lost updates; sums over an indexed ledger are cheap at our size.
- *Last-click attribution*: lets affiliates "steal" users by re-sharing links; first touch is predictable and auditable.
- *TDS at accrual*: matches "credit or payment, whichever is earlier" more literally, but commissions are provisional
  during the hold and may be reversed; deducting at payout avoids TDS on money never paid. Flagged for the CA.

## Consequences
- \+ A payment can never fail because of referrals; replays and races accrue once.
- \+ Every rupee is a ledger row; reversals and payouts are traceable to the order and the admin.
- − A trigger on another schema's table is a hidden coupling: documented in [data model](../architecture/data-model.md)
  and covered by `90_referrals_test.sql`, which pays orders through the real `mark_order_paid`.
- − Refunds don't exist in billing yet; reversals are manual until they do (`referrals.reverse_commission` is the hook).
- Revisit when payouts are automated (new service + payout webhook) or ledger sums pass ~50 ms.
