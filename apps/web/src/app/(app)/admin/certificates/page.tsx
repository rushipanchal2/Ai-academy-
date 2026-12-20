import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/utils";
import type { StaffCertificate } from "@/lib/achievements/types";
import { ActionButton } from "@/components/action-form";
import { reissueCertificate } from "@/app/achievements/actions";
import { RevokeForm } from "./revoke-form";

export const metadata: Metadata = { title: "Certificates · Admin" };

export default async function AdminCertificates({ searchParams }: PageProps<"/admin/certificates">) {
  await requireRole(["admin"], "/admin/certificates");
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.slice(0, 100) : "";
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_certificates", { _query: q || null, _limit: 200 });
  if (error) throw new Error("Could not load certificates");
  const rows = (data ?? []) as unknown as StaffCertificate[];

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Certificates</h1>
          <p className="text-sm text-muted-foreground">Issued certificates are immutable. Revoking keeps the record, flips the public page to &quot;revoked&quot; and is audited. Reissue fixes a name: old code revoked, new code issued.</p>
        </div>
        <form className="flex gap-2" action="/admin/certificates">
          <Input name="q" defaultValue={q} placeholder="Code, name, email or course" aria-label="Search certificates" className="w-64" />
          <Button type="submit" variant="outline">Search</Button>
        </form>
      </div>
      <Table>
        <THead>
          <TR><TH>Certificate</TH><TH>Learner</TH><TH>Course</TH><TH>Issued</TH><TH className="text-right">Score</TH><TH /></TR>
        </THead>
        <TBody>
          {rows.length === 0 && <TR><TD colSpan={6} className="py-10 text-center text-sm text-muted-foreground">No certificates{q ? " match" : " yet"}.</TD></TR>}
          {rows.map((c) => (
            <TR key={c.id}>
              <TD>
                <Link href={`/verify/${c.code}`} className="font-mono text-sm hover:text-primary">{c.code}</Link>
                {c.revoked && <Badge variant="destructive" className="ml-2">revoked</Badge>}
                {c.revoked_reason && <p className="text-xs text-muted-foreground">{c.revoked_reason}</p>}
              </TD>
              <TD><p className="font-medium">{c.recipient_name}</p><p className="text-xs text-muted-foreground">{c.email}</p></TD>
              <TD>{c.course_title}</TD>
              <TD className="whitespace-nowrap">{formatDate(c.issued_at)}</TD>
              <TD className="text-right tabular-nums">{c.score_pct === null ? "–" : `${c.score_pct}%`}</TD>
              <TD className="text-right">
                <div className="flex flex-col items-end gap-1">
                  <RevokeForm id={c.id} revoked={c.revoked} />
                  {!c.revoked && (
                    <ActionButton action={reissueCertificate} fields={{ id: c.id }} variant="ghost" size="sm" className="items-end" pendingText="Reissuing…">
                      Reissue with current name
                    </ActionButton>
                  )}
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </>
  );
}
