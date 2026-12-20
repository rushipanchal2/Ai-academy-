"use client";
import { useActionState, useEffect, useMemo, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Input, Label } from "@/components/ui/input";
import { idleState } from "@/lib/action-state";
import { formatINR } from "@/lib/utils";
import { tdsPreview } from "@academy/shared/referrals";
import { requestWithdrawal } from "@/app/referrals/actions";
import type { ReferralDashboard } from "@/lib/referrals/types";

/**
 * Amount in rupees, live TDS preview (same maths as the SQL; the server's number is final). The idempotency key is
 * fixed per form instance, so a double submit or a network retry creates one withdrawal; it rotates after success.
 */
export function WithdrawForm({ d }: { d: ReferralDashboard }) {
  const [state, action] = useActionState(requestWithdrawal, idleState);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState("");
  // eslint-disable-next-line react-hooks/set-state-in-effect -- new key once a request has been accepted
  useEffect(() => { if (state.status === "ok") { setKey(crypto.randomUUID()); setAmount(""); } }, [state]);

  const paise = Math.round(Number(amount.replace(/,/g, "")) * 100);
  const preview = useMemo(
    () => (Number.isFinite(paise) && paise >= d.terms.min_withdrawal_paise ? tdsPreview(paise, d.fy, d.payout.has_pan, d.terms) : null),
    [paise, d],
  );
  const available = d.balance.available_paise;
  const open = d.withdrawals.some((w) => ["requested", "approved", "processing"].includes(w.status));
  const blocked = !d.payout.method ? "Add payout details below first."
    : open ? "A withdrawal is in progress."
    : available < d.terms.min_withdrawal_paise ? `Minimum withdrawal is ${formatINR(d.terms.min_withdrawal_paise)}.`
    : null;

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="idempotencyKey" value={key} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="amount">Amount (₹)</Label>
        <div className="flex gap-2">
          <Input id="amount" name="amount" inputMode="decimal" placeholder={(available / 100).toFixed(0)} value={amount}
            onChange={(e) => setAmount(e.target.value)} disabled={!!blocked} required aria-describedby="withdraw-help" />
          <button type="button" className="shrink-0 text-xs text-primary hover:underline disabled:opacity-50" disabled={!!blocked}
            onClick={() => setAmount((available / 100).toFixed(2))}>Max</button>
        </div>
        <p id="withdraw-help" className="text-xs text-muted-foreground">
          {blocked ?? `Available ${formatINR(available)} · minimum ${formatINR(d.terms.min_withdrawal_paise)}`}
        </p>
      </div>
      {preview && (
        <dl className="grid grid-cols-2 gap-y-1 rounded-md bg-muted/50 p-3 text-sm">
          <dt className="text-muted-foreground">Gross</dt><dd className="text-right tabular-nums">{formatINR(paise)}</dd>
          <dt className="text-muted-foreground">TDS {preview.rateBp ? `(${preview.rateBp / 100}%)` : ""}</dt>
          <dd className="text-right tabular-nums">− {formatINR(preview.tdsPaise)}</dd>
          <dt className="font-medium">You receive</dt><dd className="text-right font-medium tabular-nums">{formatINR(preview.netPaise)}</dd>
        </dl>
      )}
      <SubmitButton disabled={!!blocked} pendingText="Requesting…">Request withdrawal</SubmitButton>
      {state.status === "error" && <p role="alert" className="text-sm text-destructive">{state.fieldErrors?.amount?.[0] ?? state.message}</p>}
      {state.status === "ok" && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
