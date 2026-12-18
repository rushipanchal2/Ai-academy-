import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { formatINR } from "@/lib/utils";
import { setCourseStatus } from "@/app/learn/actions";

export const metadata: Metadata = { title: "Courses · Admin" };

export default async function AdminCourses() {
  await requireRole(["admin"], "/admin/courses");
  const supabase = await createClient();
  const [{ data: courses }, { data: stats }, { data: enrollments }] = await Promise.all([
    supabase.from("courses").select("*").order("created_at"),
    supabase.from("course_stats").select("*"),
    supabase.from("enrollments").select("course_id, completed_at"),
  ]);
  const st = new Map((stats ?? []).map((s) => [s.course_id, s]));
  const n = new Intl.NumberFormat("en-IN");

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Courses</h1>
        <p className="text-sm text-muted-foreground">Publishing is audited. A drag-and-drop course builder is the next Phase 2 increment.</p>
      </div>
      <Table>
        <THead>
          <TR><TH>Course</TH><TH>Status</TH><TH className="text-right">Price</TH><TH className="text-right">Lessons</TH><TH className="text-right">Enrolled</TH><TH className="text-right">Completed</TH><TH /></TR>
        </THead>
        <TBody>
          {(courses ?? []).map((c) => {
            const e = (enrollments ?? []).filter((x) => x.course_id === c.id);
            const published = c.status === "published";
            return (
              <TR key={c.id}>
                <TD>
                  <Link href={`/courses/${c.slug}`} className="font-medium hover:text-primary">{c.title}</Link>
                  <p className="text-xs text-muted-foreground">/{c.slug}</p>
                </TD>
                <TD><Badge variant={published ? "default" : "secondary"}>{c.status}</Badge></TD>
                <TD className="text-right tabular-nums">{c.price_paise ? formatINR(c.price_paise) : "Free"}</TD>
                <TD className="text-right tabular-nums">{st.get(c.id)?.lesson_count ?? 0}</TD>
                <TD className="text-right tabular-nums">{n.format(e.length)}</TD>
                <TD className="text-right tabular-nums">{n.format(e.filter((x) => x.completed_at).length)}</TD>
                <TD className="text-right">
                  <ActionButton action={setCourseStatus} fields={{ courseId: c.id, status: published ? "draft" : "published" }}
                    variant={published ? "outline" : "default"} size="sm" className="items-end">
                    {published ? "Unpublish" : "Publish"}
                  </ActionButton>
                </TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </>
  );
}
