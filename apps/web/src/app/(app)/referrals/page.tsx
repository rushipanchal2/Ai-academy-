import type { Metadata } from "next";
import { Gift, IndianRupee, MousePointerClick, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { CopyField } from "@/components/referrals/copy-field";
import { InlineForm } from "@/components/referrals/inline-form";
import { PayoutForm } from "@/components/referrals/payout-form";
import { WithdrawForm } from "@/components/referrals/withdraw-form";
import { requireUser } from "@/lib/auth/dal";
import { publicEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { formatDate, formatINR } from "@/lib/utils";
import { pctFromBp, WITHDRAWAL_STATUS_VARIANT, type ReferralDashboard } from "@/lib/referrals/types";
import { attributeReferralCode, cancelWithdrawal, setVanityCode } from "@/app/referrals/actions";

export const metadata: Metadata = { title: "Refer & earn" };

function Stat({ icon: Icon, label, value, hint }: { icon: React.ElementType; label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 sm:gap-4 sm:p-4">
      <span className="hidden size-10 shrink-0 place-items-center sm:grid rounded-lg bg-primary/10 text-primary"><Icon className="size-5" /></span>
      <div className="min-w-0">
        <p className="text-xl font-semibold tabular-nums leading-none sm:text-2xl">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{label}{hint ? ` · ${hint}` : ""}</p>
      </div>
    </div>
  );
}

const STATE_LABEL = { pending: "On hold", available: "Available", reversed: "Reversed" } as const;

export default async function ReferralsPage() {
  await requireUser("/referrals");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("referral_dashboard");
  if (error || !data) throw new Error("Could not load referrals");
  const d = data as unknown as ReferralDashboard;
  const link = `${publicEnv.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/r/${d.code}`;
  const nf = new Intl.NumberFormat("en-IN");
  const open = d.withdrawals.some((w) => ["requested", "approved", "processing"].includes(w.status));

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Refer & earn</h1>
          <Badge variant={d.program === "affiliate" ? "default" : "secondary"}>{d.program === "affiliate" ? "Affiliate" : "Referral"}</Badge>
          {d.status === "suspended" && <Badge variant="destructive">Suspended</Badge>}
        </div>
        <p className="text-muted-foreground">
          Earn <span className="font-medium text-foreground">{pctFromBp(d.rate_bp)}</span> of the course price (before GST) when someone you
          invite buys a course within {d.terms.attribution_days} days of joining. Earnings unlock after {d.terms.hold_days} days.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Your link</CardTitle>
          <CardDescription>Share it anywhere. Code <span className="font-mono font-medium text-foreground">{d.code}</span> works too, before their first purchase.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <CopyField value={link} label="referral link" shareText="Learn applied AI engineering with me on AI Academy" />
          {d.can_set_code && (
            <InlineForm action={setVanityCode} submit="Change code" variant="outline">
              <Input name="code" placeholder="YOURNAME20" aria-label="New referral code" maxLength={16} className="h-8 w-44 uppercase" required />
              <span className="text-xs text-muted-foreground">Your old link stops working when you change it.</span>
            </InlineForm>
          )}
        </CardContent>
      </Card>

      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat icon={IndianRupee} label="Available" value={formatINR(d.balance.available_paise)} hint={`${formatINR(d.balance.pending_paise)} on hold`} />
        <Stat icon={Gift} label="Lifetime earned" value={formatINR(d.balance.lifetime_paise)} hint={`${formatINR(d.balance.paid_out_paise)} paid out`} />
        <Stat icon={UserPlus} label="Sign-ups" value={nf.format(d.stats.signups)} hint={`${nf.format(d.stats.customers)} bought`} />
        <Stat icon={MousePointerClick} label="Link clicks" value={nf.format(d.stats.clicks)} hint={`${nf.format(d.stats.clicks_30d)} in 30 days`} />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Withdraw</CardTitle>
            <CardDescription>
              Paid to your UPI ID or bank account after an admin review. TDS applies once your withdrawals this financial year
              pass {formatINR(d.terms.tds_threshold_paise)} ({pctFromBp(d.terms.tds_rate_bp)} with PAN). So far this year:{" "}
              {formatINR(d.fy.gross_paise)} withdrawn, {formatINR(d.fy.tds_paise)} TDS.
            </CardDescription>
          </CardHeader>
          <CardContent><WithdrawForm d={d} /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Payout details</CardTitle>
            <CardDescription>
              {d.payout.method === "upi" && <>Paying to <span className="font-mono">{d.payout.upi_vpa}</span>.</>}
              {d.payout.method === "bank" && <>Paying to {d.payout.bank_account_name}, a/c ••••{d.payout.bank_account_last4} ({d.payout.bank_ifsc}).</>}
              {!d.payout.method && "Where should we send your money?"}
            </CardDescription>
          </CardHeader>
          <CardContent><PayoutForm payout={d.payout} locked={open} /></CardContent>
        </Card>
      </div>

      {(d.referred_by || d.can_enter_code) && (
        <Card>
          <CardHeader>
            <CardTitle>Were you referred?</CardTitle>
            <CardDescription>
              {d.referred_by ? <>You joined through {d.referred_by.name} (code <span className="font-mono">{d.referred_by.code}</span>) on {formatDate(d.referred_by.attributed_at)}.</>
                : "Enter a friend's code before your first purchase so they get credit."}
            </CardDescription>
          </CardHeader>
          {d.can_enter_code && (
            <CardContent>
              <InlineForm action={attributeReferralCode} submit="Apply code">
                <Input name="code" placeholder="FRIEND20" aria-label="Referral code" maxLength={16} className="h-8 w-44 uppercase" required />
              </InlineForm>
            </CardContent>
          )}
        </Card>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Earnings</h2>
        <Table>
          <THead><TR><TH>Date</TH><TH>Course</TH><TH>Buyer</TH><TH className="text-right">Price (ex GST)</TH><TH className="text-right">Rate</TH><TH className="text-right">You earn</TH><TH>Status</TH></TR></THead>
          <TBody>
            {d.commissions.length === 0 && <TR><TD colSpan={7} className="py-10 text-center text-sm text-muted-foreground">No earnings yet. Share your link to get started.</TD></TR>}
            {d.commissions.map((c) => (
              <TR key={c.id}>
                <TD className="whitespace-nowrap">{formatDate(c.created_at)}</TD>
                <TD>{c.course_title}</TD>
                <TD>{c.buyer}</TD>
                <TD className="text-right tabular-nums">{formatINR(c.base_paise)}</TD>
                <TD className="text-right tabular-nums">{pctFromBp(c.rate_bp)}</TD>
                <TD className={`text-right font-medium tabular-nums ${c.state === "reversed" ? "line-through text-muted-foreground" : ""}`}>{formatINR(c.amount_paise)}</TD>
                <TD>
                  <Badge variant={c.state === "available" ? "default" : c.state === "reversed" ? "destructive" : "outline"}>{STATE_LABEL[c.state]}</Badge>
                  {c.state === "pending" && <p className="text-xs text-muted-foreground">from {formatDate(c.available_at)}</p>}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Withdrawals</h2>
        <Table>
          <THead><TR><TH>Requested</TH><TH className="text-right">Amount</TH><TH className="text-right">TDS</TH><TH className="text-right">Net</TH><TH>To</TH><TH>Status</TH><TH /></TR></THead>
          <TBody>
            {d.withdrawals.length === 0 && <TR><TD colSpan={7} className="py-10 text-center text-sm text-muted-foreground">No withdrawals yet.</TD></TR>}
            {d.withdrawals.map((w) => (
              <TR key={w.id}>
                <TD className="whitespace-nowrap">{formatDate(w.requested_at)}</TD>
                <TD className="text-right tabular-nums">{formatINR(w.amount_paise)}</TD>
                <TD className="text-right tabular-nums">{w.tds_paise ? formatINR(w.tds_paise) : "–"}</TD>
                <TD className="text-right font-medium tabular-nums">{formatINR(w.net_paise)}</TD>
                <TD className="font-mono text-xs">{w.destination.upi_vpa ?? `••••${w.destination.bank_account_last4 ?? ""}`}</TD>
                <TD>
                  <Badge variant={WITHDRAWAL_STATUS_VARIANT[w.status]}>{w.status}</Badge>
                  {w.utr && <p className="font-mono text-xs text-muted-foreground">UTR {w.utr}</p>}
                  {w.decision_note && w.status !== "approved" && <p className="text-xs text-muted-foreground">{w.decision_note}</p>}
                </TD>
                <TD className="text-right">
                  {w.status === "requested" && <InlineForm action={cancelWithdrawal} fields={{ id: w.id }} submit="Cancel" variant="ghost" pendingText="Cancelling…" />}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </section>
    </div>
  );
}
