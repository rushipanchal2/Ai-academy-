import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, ArrowLeft, Lock, ShieldCheck } from "lucide-react";
import { GST_STATE_NAMES, type Quote } from "@academy/shared/billing";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CourseCover } from "@/components/lms/course-cover";
import { requireUser } from "@/lib/auth/dal";
import { BillingError, billing } from "@/lib/billing/client";
import { getCourse } from "@/lib/lms/catalog";
import { getCourseProgress } from "@/lib/lms/learner";
import { CheckoutClient } from "./checkout-client";

export const metadata: Metadata = { title: "Checkout" };

export default async function CheckoutPage({ params }: PageProps<"/checkout/[slug]">) {
  const { slug } = await params;
  const user = await requireUser(`/checkout/${slug}`);
  const course = await getCourse(slug);
  if (!course) notFound();
  if (course.price_paise === 0) redirect(`/courses/${slug}`);
  if ((await getCourseProgress(course.id)).enrollment) redirect(`/learn/${slug}`);

  let quote: Quote | null = null;
  let error: string | null = null;
  try {
    quote = (await billing<{ quote: Quote }>("/v1/quote", { userId: user.id, courseId: course.id })).quote;
  } catch (err) {
    error = err instanceof BillingError ? err.message : "Payments are temporarily unavailable.";
  }
  const p = user.profile;
  const stateName = p.state_code ? GST_STATE_NAMES[p.state_code] : null;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <Link href={`/courses/${slug}`} className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Back to course
      </Link>
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-6">
          <Card className="overflow-hidden">
            <CourseCover accentName={course.accent} title={course.title} className="h-28" />
            <CardHeader>
              <CardTitle className="text-xl">{course.title}</CardTitle>
              <CardDescription>{course.subtitle}</CardDescription>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              Lifetime access to {course.lesson_count} lessons across {course.module_count} modules, quizzes and labs.
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Billing details</CardTitle>
              <CardDescription>Printed on your GST invoice. Edit them in your profile before paying.</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-y-2 text-sm">
                <dt className="text-muted-foreground">Name</dt><dd>{p.full_name || "-"}</dd>
                <dt className="text-muted-foreground">Email</dt><dd className="truncate">{user.email}</dd>
                <dt className="text-muted-foreground">State</dt><dd>{stateName ? `${stateName} (${p.state_code})` : "Not set"}</dd>
                <dt className="text-muted-foreground">GSTIN</dt><dd>{p.gstin ?? "None (personal purchase)"}</dd>
              </dl>
              {!p.state_code && !p.gstin && (
                <p className="mt-4 flex gap-2 rounded-lg bg-warning/10 p-3 text-sm">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                  <span>Add your state in your <Link href="/profile" className="font-medium underline">profile</Link> so the invoice shows the right place of supply. Buying for a business? Add your GSTIN to claim input tax credit.</span>
                </p>
              )}
            </CardContent>
          </Card>
        </div>
        <aside className="flex flex-col gap-4">
          {quote ? (
            <CheckoutClient courseId={course.id} courseSlug={slug} initialQuote={quote} />
          ) : (
            <Card><CardContent className="flex gap-2 p-5 text-sm"><AlertTriangle className="size-4 shrink-0 text-destructive" />{error}</CardContent></Card>
          )}
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0" /> Payments are processed by Razorpay (UPI, cards, netbanking, wallets). We never see your card or UPI PIN.
          </p>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Lock className="size-4 shrink-0" /> Access unlocks the moment your payment is confirmed. A GST invoice is emailed and available under Billing.
          </p>
        </aside>
      </div>
    </div>
  );
}
