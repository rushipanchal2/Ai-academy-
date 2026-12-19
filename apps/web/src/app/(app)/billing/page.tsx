import type { Metadata } from "next";
import Link from "next/link";
import { Download, Receipt } from "lucide-react";
import type { OrderSummary } from "@academy/shared/billing";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/dal";
import { BillingError, billing } from "@/lib/billing/client";
import { ORDER_STATUS_LABEL as STATUS_LABEL, ORDER_STATUS_VARIANT as STATUS_VARIANT } from "@/lib/billing/format";
import { formatDateTime, formatINR } from "@/lib/utils";

export const metadata: Metadata = { title: "Billing" };


export default async function BillingPage() {
  const user = await requireUser("/billing");
  let orders: OrderSummary[] = [];
  let error: string | null = null;
  try {
    orders = (await billing<{ orders: OrderSummary[] }>("/v1/orders/list", { userId: user.id })).orders;
  } catch (err) {
    error = err instanceof BillingError ? err.message : "Billing is temporarily unavailable.";
  }
  const visible = orders; // billing hides abandoned checkouts older than a day

  return (
    <Card className="max-w-5xl">
      <CardHeader>
        <CardTitle>Billing</CardTitle>
        <CardDescription>Your purchases and GST invoices. Invoices use the state and GSTIN on your profile at the time of purchase.</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? <p className="text-sm text-destructive">{error}</p> : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground">
            <Receipt className="size-8" />No purchases yet.
            <Link href="/courses" className="font-medium text-primary hover:underline">Explore courses</Link>
          </div>
        ) : (
          <Table>
            <THead><TR><TH>Date</TH><TH>Course</TH><TH>Status</TH><TH className="text-right">Amount</TH><TH>Invoice</TH></TR></THead>
            <TBody>
              {visible.map((o) => (
                <TR key={o.id}>
                  <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(o.paid_at ?? o.created_at)}</TD>
                  <TD>{o.course_title}{o.coupon_code && <span className="ml-2 text-xs text-muted-foreground">({o.coupon_code})</span>}</TD>
                  <TD><Badge variant={STATUS_VARIANT[o.status] ?? "outline"}>{STATUS_LABEL[o.status] ?? o.status}</Badge></TD>
                  <TD className="text-right tabular-nums">{formatINR(o.total_paise)}</TD>
                  <TD>
                    {o.invoice_id ? (
                      <a href={`/api/invoices/${o.invoice_id}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                        <Download className="size-4" />{o.invoice_number}
                      </a>
                    ) : <span className="text-muted-foreground">-</span>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
