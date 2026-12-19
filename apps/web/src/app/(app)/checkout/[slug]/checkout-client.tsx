"use client";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { useRef, useState, useTransition } from "react";
import { CheckCircle2, Loader2, TicketPercent, X } from "lucide-react";
import type { Quote } from "@academy/shared/billing";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatINR } from "@/lib/utils";
import { confirmPayment, quoteCheckout, startCheckout } from "../actions";

type RzpSuccess = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type RzpFailure = { error: { code: string; description: string; reason?: string; metadata?: { order_id?: string; payment_id?: string } } };
type RzpInstance = { open(): void; on(event: "payment.failed", cb: (r: RzpFailure) => void): void };
declare global {
  interface Window { Razorpay?: new (options: Record<string, unknown>) => RzpInstance }
}

const pct = (bp: number) => `${(bp / 100).toString()}%`;

export function CheckoutClient({ courseId, courseSlug, initialQuote }: { courseId: string; courseSlug: string; initialQuote: Quote }) {
  const router = useRouter();
  const [quote, setQuote] = useState(initialQuote);
  const [code, setCode] = useState("");
  const [couponError, setCouponError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "error" | "info" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [applying, startApply] = useTransition();
  const [sdkReady, setSdkReady] = useState(false);
  // One idempotency key per (page load, coupon): retries of "Pay" reuse the same server order.
  const idemKey = useRef(crypto.randomUUID());

  const applyCoupon = (next: string) =>
    startApply(async () => {
      setCouponError(null);
      const r = await quoteCheckout({ courseId, couponCode: next });
      if (!r.ok) { setCouponError(r.message); return; }
      setQuote(r.data);
      setCode(next);
      idemKey.current = crypto.randomUUID();
    });

  async function confirm(resp: RzpSuccess, orderId: string) {
    setMessage({ kind: "info", text: "Payment received. Confirming with Razorpay…" });
    for (let attempt = 0; attempt < 6; attempt++) {
      const r = await confirmPayment({ orderId, razorpayOrderId: resp.razorpay_order_id, razorpayPaymentId: resp.razorpay_payment_id, razorpaySignature: resp.razorpay_signature });
      if (!r.ok) { setMessage({ kind: "error", text: r.message }); setBusy(false); return; }
      if (r.data.status === "paid") {
        setMessage({ kind: "ok", text: "You're enrolled! Taking you to the course…" });
        router.push(`/learn/${courseSlug}`);
        return;
      }
      if (r.data.status === "failed") { setMessage({ kind: "error", text: "The payment failed. You have not been charged." }); setBusy(false); return; }
      await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
    }
    setMessage({ kind: "info", text: "Your bank is still confirming the payment. Access unlocks automatically once it's captured; you'll get an email." });
    setBusy(false);
  }

  async function pay() {
    setMessage(null);
    setBusy(true);
    const r = await startCheckout({ courseId, couponCode: code || undefined, idempotencyKey: idemKey.current });
    if (!r.ok) { setMessage({ kind: "error", text: r.message }); setBusy(false); return; }
    const order = r.data;
    if (order.free) {
      setMessage({ kind: "ok", text: "Coupon applied in full. You're enrolled!" });
      router.push(`/learn/${courseSlug}`);
      return;
    }
    if (!window.Razorpay) { setMessage({ kind: "error", text: "Couldn't load Razorpay. Check your connection or ad blocker and retry." }); setBusy(false); return; }
    const rzp = new window.Razorpay({
      key: order.keyId,
      order_id: order.razorpayOrderId,
      amount: order.quote.totalPaise,
      currency: "INR",
      name: "AI Academy",
      description: "Course purchase",
      prefill: order.prefill,
      notes: { order_id: order.orderId },
      theme: { color: "#4f46e5" },
      handler: (resp: RzpSuccess) => void confirm(resp, order.orderId),
      modal: { ondismiss: () => setBusy(false), confirm_close: true },
    });
    rzp.on("payment.failed", (f) => setMessage({ kind: "error", text: `${f.error.description} You can try again with another method.` }));
    rzp.open();
  }

  const q = quote;
  return (
    <Card className="lg:sticky lg:top-24">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" onReady={() => setSdkReady(true)} />
      <CardHeader><CardTitle>Order summary</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-y-1.5 text-sm tabular-nums">
          <dt className="text-muted-foreground">Course price</dt><dd className="text-right">{formatINR(q.listPaise)}</dd>
          {q.discountPaise > 0 && (<><dt className="text-success">Coupon {q.couponCode}</dt><dd className="text-right text-success">−{formatINR(q.discountPaise)}</dd></>)}
          <dt className="text-muted-foreground">Taxable value</dt><dd className="text-right">{formatINR(q.taxablePaise)}</dd>
          {q.supplyType === "intra" ? (
            <>
              <dt className="text-muted-foreground">CGST {pct(q.gstRateBp / 2)}</dt><dd className="text-right">{formatINR(q.cgstPaise)}</dd>
              <dt className="text-muted-foreground">SGST {pct(q.gstRateBp / 2)}</dt><dd className="text-right">{formatINR(q.sgstPaise)}</dd>
            </>
          ) : (
            <><dt className="text-muted-foreground">IGST {pct(q.gstRateBp)}</dt><dd className="text-right">{formatINR(q.igstPaise)}</dd></>
          )}
          <dt className="mt-2 border-t border-border pt-2 font-semibold">Total</dt>
          <dd className="mt-2 border-t border-border pt-2 text-right text-lg font-semibold">{formatINR(q.totalPaise)}</dd>
        </dl>

        {q.couponCode ? (
          <div className="flex items-center justify-between rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm">
            <span className="inline-flex items-center gap-2"><TicketPercent className="size-4 text-success" />{q.couponCode} applied</span>
            <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Remove coupon" disabled={busy || applying} onClick={() => applyCoupon("")}>
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <form className="flex flex-col gap-1.5" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get("coupon"); if (typeof v === "string" && v.trim()) applyCoupon(v.trim().toUpperCase()); }}>
            <div className="flex gap-2">
              <Input name="coupon" placeholder="Coupon code" autoComplete="off" className="uppercase" maxLength={32} aria-invalid={!!couponError} disabled={busy} />
              <Button type="submit" variant="outline" disabled={applying || busy}>{applying ? <Loader2 className="animate-spin" /> : "Apply"}</Button>
            </div>
            {couponError && <p role="alert" className="text-sm text-destructive">{couponError}</p>}
          </form>
        )}

        <Button size="lg" className="w-full" onClick={pay} disabled={busy || applying || (q.totalPaise > 0 && !sdkReady)}>
          {busy ? <><Loader2 className="animate-spin" /> Processing…</> : q.totalPaise === 0 ? "Enroll now" : `Pay ${formatINR(q.totalPaise)}`}
        </Button>
        {message && (
          <p role={message.kind === "error" ? "alert" : "status"}
            className={message.kind === "error" ? "text-sm text-destructive" : message.kind === "ok" ? "inline-flex items-center gap-2 text-sm text-success" : "text-sm text-muted-foreground"}>
            {message.kind === "ok" && <CheckCircle2 className="size-4" />}{message.text}
          </p>
        )}
        <p className="text-xs text-muted-foreground">All amounts in INR; the total includes 18% GST. By paying you agree to the terms and refund policy.</p>
      </CardContent>
    </Card>
  );
}
