"use client";
import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { FieldError, Input, Label } from "@/components/ui/input";
import { idleState } from "@/lib/action-state";
import { cn } from "@/lib/utils";
import { setPayoutDetails } from "@/app/referrals/actions";
import type { ReferralDashboard } from "@/lib/referrals/types";

/** UPI or bank account, plus PAN (TDS is 20% without one). Bank numbers are never sent back to the browser. */
export function PayoutForm({ payout, locked }: { payout: ReferralDashboard["payout"]; locked: boolean }) {
  const [state, action] = useActionState(setPayoutDetails, idleState);
  const [method, setMethod] = useState<"upi" | "bank">(payout.method ?? "upi");
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="method" value={method} />
      <div role="radiogroup" aria-label="Payout method" className="inline-flex w-fit rounded-lg border border-border p-0.5">
        {(["upi", "bank"] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
            className={cn("rounded-md px-3 py-1 text-sm", method === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
            {m === "upi" ? "UPI" : "Bank account"}
          </button>
        ))}
      </div>
      {method === "upi" ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="upiVpa">UPI ID</Label>
          <Input id="upiVpa" name="upiVpa" placeholder="name@okaxis" defaultValue={payout.upi_vpa ?? ""} required autoComplete="off" />
          <FieldError errors={fe?.upiVpa} />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bankAccountName">Account holder name</Label>
            <Input id="bankAccountName" name="bankAccountName" defaultValue={payout.bank_account_name ?? ""} required />
            <FieldError errors={fe?.bankAccountName} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bankAccountNumber">Account number</Label>
              <Input id="bankAccountNumber" name="bankAccountNumber" inputMode="numeric" autoComplete="off" required
                placeholder={payout.bank_account_last4 ? `••••${payout.bank_account_last4}` : ""} />
              <FieldError errors={fe?.bankAccountNumber} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bankIfsc">IFSC</Label>
              <Input id="bankIfsc" name="bankIfsc" defaultValue={payout.bank_ifsc ?? ""} required className="uppercase" />
              <FieldError errors={fe?.bankIfsc} />
            </div>
          </div>
        </>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pan">PAN {payout.has_pan && <span className="font-normal text-muted-foreground">(on file: {payout.pan_masked}; leave blank to keep)</span>}</Label>
        <Input id="pan" name="pan" className="uppercase" autoComplete="off" placeholder="ABCDE1234F" />
        <FieldError errors={fe?.pan} />
        <p className="text-xs text-muted-foreground">Without a PAN, income-tax rules require TDS at 20% instead of 2% once you cross the yearly threshold.</p>
      </div>
      <SubmitButton variant="outline" disabled={locked} pendingText="Saving…">Save payout details</SubmitButton>
      {locked && <p className="text-xs text-muted-foreground">Locked while a withdrawal is in progress.</p>}
      {state.status === "error" && !fe && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
      {state.status === "ok" && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
