"use client";
import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { FieldError, Input, Label, NativeSelect } from "@/components/ui/input";
import { idleState } from "@/lib/action-state";
import { saveCoupon } from "./actions";

export function CouponForm({ courses }: { courses: { id: string; title: string }[] }) {
  const [state, formAction] = useActionState(saveCoupon, idleState);
  const [kind, setKind] = useState<"percent" | "flat">("percent");
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="code">Code</Label>
        <Input id="code" name="code" required placeholder="LAUNCH20" className="uppercase" maxLength={32} aria-invalid={!!fe?.code} />
        <FieldError errors={fe?.code} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="kind">Type</Label>
        <NativeSelect id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as "percent" | "flat")}>
          <option value="percent">Percent off</option>
          <option value="flat">Flat ₹ off</option>
        </NativeSelect>
      </div>
      {kind === "percent" ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="percentOff">Percent off</Label>
          <Input id="percentOff" name="percentOff" type="number" min={1} max={100} placeholder="20" aria-invalid={!!fe?.percentOff} />
          <FieldError errors={fe?.percentOff} />
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="amountOffRupees">Amount off (₹, before GST)</Label>
          <Input id="amountOffRupees" name="amountOffRupees" type="number" min={1} step="0.01" placeholder="1000" aria-invalid={!!fe?.amountOffRupees} />
          <FieldError errors={fe?.amountOffRupees} />
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="courseId">Course</Label>
        <NativeSelect id="courseId" name="courseId" defaultValue="">
          <option value="">Any paid course</option>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="maxRedemptions">Max redemptions</Label>
        <Input id="maxRedemptions" name="maxRedemptions" type="number" min={1} placeholder="Unlimited" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="perUserLimit">Per learner</Label>
        <Input id="perUserLimit" name="perUserLimit" type="number" min={1} max={100} defaultValue={1} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="startsAt">Starts (IST)</Label>
        <Input id="startsAt" name="startsAt" type="datetime-local" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="endsAt">Ends (IST)</Label>
        <Input id="endsAt" name="endsAt" type="datetime-local" aria-invalid={!!fe?.endsAt} />
        <FieldError errors={fe?.endsAt} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
        <Label htmlFor="description">Note (internal)</Label>
        <Input id="description" name="description" maxLength={200} placeholder="Launch week, LinkedIn post" />
      </div>
      <div className="flex items-end gap-3">
        <SubmitButton pendingText="Saving…">Save coupon</SubmitButton>
      </div>
      {state.status !== "idle" && (
        <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "text-sm text-destructive sm:col-span-4" : "text-sm text-success sm:col-span-4"}>
          {state.message}
        </p>
      )}
      <p className="text-xs text-muted-foreground sm:col-span-4">Saving an existing code updates it. Discounts apply before GST; totals under ₹1 are refused (a 100% coupon enrolls without payment).</p>
    </form>
  );
}
