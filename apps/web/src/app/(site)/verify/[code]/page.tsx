import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BadgeCheck, Download, FileJson, Share2, ShieldAlert } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getCertificate } from "@/lib/achievements/certificates";
import { publicEnv } from "@/lib/env";
import { formatDate } from "@/lib/utils";
import { certUrls, linkedInAddUrl } from "@academy/shared/certificates";

const ISSUER = "AI Academy";

export async function generateMetadata({ params }: PageProps<"/verify/[code]">): Promise<Metadata> {
  const c = await getCertificate((await params).code);
  // Verification pages carry a learner's name: reachable by link/QR, never indexed.
  const robots = { index: false, follow: false };
  if (!c) return { title: "Certificate not found", robots };
  return {
    title: `${c.recipient_name} · ${c.course_title}`,
    description: `Certificate ${c.code} issued by ${ISSUER} on ${formatDate(c.issued_at)}.`,
    robots,
  };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="w-40 shrink-0 text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

async function Verification({ params }: { params: PageProps<"/verify/[code]">["params"] }) {
  const c = await getCertificate((await params).code);
  if (!c) notFound();
  const u = certUrls(publicEnv.NEXT_PUBLIC_SITE_URL, c.code);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-12 sm:px-6">
      {c.revoked ? (
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-5">
          <ShieldAlert className="mt-0.5 size-6 shrink-0 text-destructive" />
          <div>
            <p className="font-semibold text-destructive">This certificate has been revoked</p>
            <p className="text-sm text-muted-foreground">Revoked on {formatDate(c.revoked_at!)}. It is no longer a valid credential.</p>
          </div>
        </div>
      ) : (
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5">
          <BadgeCheck className="mt-0.5 size-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <p className="font-semibold text-emerald-700 dark:text-emerald-300">Valid certificate</p>
            <p className="text-sm text-muted-foreground">Issued by {ISSUER} and checked against our records just now.</p>
          </div>
        </div>
      )}

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Certificate of completion</p>
        <h1 className="mt-3 font-serif text-3xl font-semibold italic tracking-tight sm:text-4xl">{c.recipient_name}</h1>
        <p className="mt-2 text-muted-foreground">completed</p>
        <p className="text-xl font-semibold">
          <Link href={`/courses/${c.course_slug}`} className="hover:underline">{c.course_title}</Link>
        </p>
        <dl className="mt-6 flex flex-col gap-3 border-t border-border pt-6">
          <Row label="Certificate ID"><span className="font-mono">{c.code}</span></Row>
          <Row label="Issued">{formatDate(c.issued_at)}</Row>
          <Row label="Course completed">{formatDate(c.completed_at)}</Row>
          {c.score_pct !== null && <Row label="Final score">{c.score_pct}% across {c.exams_passed} exam{c.exams_passed === 1 ? "" : "s"}</Row>}
          {c.course_level && <Row label="Level"><span className="capitalize">{c.course_level}</span></Row>}
          <Row label="Issuer">{ISSUER}</Row>
        </dl>
      </section>

      {!c.revoked && (
        <div className="flex flex-wrap gap-2">
          <a href={u.pdf} className={buttonVariants()} target="_blank" rel="noopener"><Download /> PDF</a>
          <a href={linkedInAddUrl(c, ISSUER, u.verify)} className={buttonVariants({ variant: "outline" })} target="_blank" rel="noopener noreferrer">
            <Share2 /> Add to LinkedIn
          </a>
          <a href={u.credential} className={buttonVariants({ variant: "ghost" })} target="_blank" rel="noopener"><FileJson /> Open Badges 3.0</a>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        The holder&apos;s email is not shown. The Open Badges credential carries it as a salted SHA-256 hash, so an employer
        can confirm a given address without us publishing it. Signed version (VC-JWT):{" "}
        <a href={`${u.credential}?format=jwt`} className="underline">download</a>; issuer key at{" "}
        <a href={u.issuer} className="underline">/api/certificates/issuer</a>.
      </p>
    </div>
  );
}

export default function VerifyPage({ params }: PageProps<"/verify/[code]">) {
  return (
    <Suspense fallback={<div className="mx-auto w-full max-w-3xl px-4 py-12"><Skeleton className="h-80" /></div>}>
      <Verification params={params} />
    </Suspense>
  );
}
