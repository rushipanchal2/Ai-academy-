import type { Metadata } from "next";
import type { Coupon, OrderSummary } from "@academy/shared/billing";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { BillingError, billing } from "@/lib/billing/client";
import { ORDER_STATUS_LABEL, ORDER_STATUS_VARIANT } from "@/lib/billing/format";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatINR } from "@/lib/utils";
import { setCouponActive } from "./actions";
import { CouponForm } from "./coupon-form";

export const metadata: Metadata = { title: "Billing · Admin" };

type AdminCoupon = Coupon & { description: string | null; redemptions: number };

export default async function AdminBilling() {
  const user = await requireRole(["admin"], "/admin/billing");
  const supabase = await createClient();
  let orders: OrderSummary[] = [];
  let stats = { paid30_paise: 0, paid30_count: 0, pending7_count: 0 };
  let coupons: AdminCoupon[] = [];
  let error: string | null = null;
  const [{ data: courses }] = await Promise.all([
    supabase.from("courses").select("id, title, price_paise").gt("price_paise", 0).order("title"),
    (async () => {
      try {
        [{ orders, stats }, { coupons }] = await Promise.all([
          billing<{ orders: OrderSummary[]; stats: typeof stats }>("/v1/admin/orders", { actorId: user.id }),
          billing<{ coupons: AdminCoupon[] }>("/v1/admin/coupons", { actorId: user.id }),
        ]);
      } catch (err) {
        error = err instanceof BillingError ? err.message : "Billing is unavailable";
      }
    })(),
  ]);
  const courseTitle = new Map((courses ?? []).map((c) => [c.id, c.title]));

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="text-sm text-muted-foreground">Razorpay orders, GST invoices and coupons. Refunds and credit notes are handled in the Razorpay dashboard for now.</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Collected, last 30 days (incl. GST)", formatINR(stats.paid30_paise)],
          ["Paid orders, last 30 days", String(stats.paid30_count)],
          ["Pending checkouts (7 days)", String(stats.pending7_count)],
        ].map(([k, v]) => (
          <Card key={k}><CardHeader><CardDescription>{k}</CardDescription><CardTitle className="text-2xl tabular-nums">{v}</CardTitle></CardHeader></Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle>Coupons</CardTitle><CardDescription>Create or update by code.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-6">
          <CouponForm courses={(courses ?? []).map((c) => ({ id: c.id, title: c.title }))} />
          {coupons.length > 0 && (
            <Table>
              <THead><TR><TH>Code</TH><TH>Discount</TH><TH>Applies to</TH><TH className="text-right">Used</TH><TH>Window (IST)</TH><TH>Status</TH><TH /></TR></THead>
              <TBody>
                {coupons.map((c) => (
                  <TR key={c.id}>
                    <TD className="font-mono text-xs">{c.code}{c.description && <div className="font-sans text-muted-foreground">{c.description}</div>}</TD>
                    <TD>{c.kind === "percent" ? `${c.percent_off}%` : formatINR(c.amount_off_paise ?? 0)}</TD>
                    <TD>{c.course_id ? courseTitle.get(c.course_id) ?? "Unknown course" : "Any course"}</TD>
                    <TD className="text-right tabular-nums">{c.redemptions}{c.max_redemptions ? ` / ${c.max_redemptions}` : ""}</TD>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">
                      {c.starts_at ? formatDateTime(String(c.starts_at)) : "Now"} → {c.ends_at ? formatDateTime(String(c.ends_at)) : "No end"}
                    </TD>
                    <TD><Badge variant={c.active ? "default" : "secondary"}>{c.active ? "Active" : "Off"}</Badge></TD>
                    <TD className="text-right">
                      <ActionButton action={setCouponActive} fields={{ couponId: c.id, active: String(!c.active) }} size="sm" variant="outline">
                        {c.active ? "Disable" : "Enable"}
                      </ActionButton>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Recent orders</CardTitle><CardDescription>Last 200; unpaid checkouts older than 7 days are hidden.</CardDescription></CardHeader>
        <CardContent>
          <Table>
            <THead><TR><TH>Date</TH><TH>Buyer</TH><TH>Course</TH><TH>Status</TH><TH>Method</TH><TH className="text-right">Total</TH><TH>Invoice</TH></TR></THead>
            <TBody>
              {orders.map((o) => (
                <TR key={o.id}>
                  <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(String(o.paid_at ?? o.created_at))}</TD>
                  <TD className="max-w-48 truncate">{o.buyer_email}</TD>
                  <TD>{o.course_title}{o.coupon_code && <span className="ml-1 text-xs text-muted-foreground">({o.coupon_code})</span>}</TD>
                  <TD><Badge variant={ORDER_STATUS_VARIANT[o.status] ?? "outline"}>{ORDER_STATUS_LABEL[o.status] ?? o.status}</Badge></TD>
                  <TD className="uppercase text-muted-foreground">{o.payment_method ?? "-"}</TD>
                  <TD className="text-right tabular-nums">{formatINR(o.total_paise)}</TD>
                  <TD>{o.invoice_id ? <a className="text-primary hover:underline" href={`/api/invoices/${o.invoice_id}`}>{o.invoice_number}</a> : "-"}</TD>
                </TR>
              ))}
              {orders.length === 0 && <TR><TD colSpan={7} className="py-8 text-center text-muted-foreground">No orders yet.</TD></TR>}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
