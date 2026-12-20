import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { CourseAnalytics } from "@/lib/achievements/types";

export const metadata: Metadata = { title: "Analytics · Admin" };

const n = new Intl.NumberFormat("en-IN");
const pc = (v: number | null) => (v === null ? "–" : `${v}%`);

/** Per-course funnel: enrolled → active → completed → certified, plus exam pass rate. Computed live from the RPC. */
export default async function AdminAnalytics() {
  await requireRole(["admin"], "/admin/analytics");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_course_analytics");
  if (error) throw new Error("Could not load analytics");
  const rows = (data ?? []) as unknown as CourseAnalytics[];
  const total = rows.reduce((a, r) => ({ enrolled: a.enrolled + r.enrolled, completed: a.completed + r.completed, certificates: a.certificates + r.certificates }),
    { enrolled: 0, completed: 0, certificates: 0 });

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Learning analytics</h1>
        <p className="text-sm text-muted-foreground">
          {n.format(total.enrolled)} enrollments · {n.format(total.completed)} completions · {n.format(total.certificates)} certificates.
          Active = studied in the last 7 days. Exam figures use graded, non-preview attempts.
        </p>
      </div>
      <Table>
        <THead>
          <TR>
            <TH>Course</TH><TH className="text-right">Enrolled</TH><TH className="text-right">Active 7d</TH><TH className="text-right">Avg progress</TH>
            <TH className="text-right">Completed</TH><TH className="text-right">Exam attempts</TH><TH className="text-right">Pass rate</TH>
            <TH className="text-right">Avg score</TH><TH className="text-right">Certificates</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.course_id}>
              <TD>
                <Link href={`/courses/${r.slug}`} className="font-medium hover:text-primary">{r.title}</Link>
                {r.status !== "published" && <Badge variant="secondary" className="ml-2">{r.status}</Badge>}
              </TD>
              <TD className="text-right tabular-nums">{n.format(r.enrolled)}</TD>
              <TD className="text-right tabular-nums">{n.format(r.active_7d)}</TD>
              <TD className="text-right tabular-nums">{pc(r.avg_progress_pct)}</TD>
              <TD className="text-right tabular-nums">{n.format(r.completed)}{r.enrolled > 0 && <span className="text-xs text-muted-foreground"> ({Math.round((r.completed * 100) / r.enrolled)}%)</span>}</TD>
              <TD className="text-right tabular-nums">{n.format(r.exam_attempts)}</TD>
              <TD className="text-right tabular-nums">{pc(r.pass_rate_pct)}</TD>
              <TD className="text-right tabular-nums">{pc(r.avg_score_pct)}</TD>
              <TD className="text-right tabular-nums">{n.format(r.certificates)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </>
  );
}
