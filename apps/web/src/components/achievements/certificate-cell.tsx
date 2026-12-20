import Link from "next/link";
import { Award, Lock } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { claimCertificate } from "@/app/achievements/actions";
import type { CourseProgress } from "@/lib/achievements/types";

/** Certificate state for one course: issued (link), claimable (button), or what is still missing. */
export function CertificateCell({ c }: { c: CourseProgress }) {
  if (c.certificate) {
    return c.certificate.revoked
      ? <Badge variant="destructive">Certificate revoked</Badge>
      : <Link href={`/verify/${c.certificate.code}`} className={buttonVariants({ size: "sm", variant: "outline" })}><Award /> Certificate</Link>;
  }
  if (c.eligible) {
    return <ActionButton action={claimCertificate} fields={{ courseId: c.course_id }} size="sm" pendingText="Issuing…"><Award /> Claim certificate</ActionButton>;
  }
  const lessonsLeft = c.lessons_total - c.lessons_done;
  const examsLeft = c.exams.filter((e) => !e.passed).length;
  const missing = [lessonsLeft > 0 && `${lessonsLeft} lesson${lessonsLeft === 1 ? "" : "s"}`, examsLeft > 0 && `${examsLeft} exam${examsLeft === 1 ? "" : "s"}`]
    .filter(Boolean).join(" and ");
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <Lock className="size-3" /> {missing ? `${missing} to go` : "Not available"}
    </span>
  );
}
