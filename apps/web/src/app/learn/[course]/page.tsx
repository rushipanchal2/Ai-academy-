import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/dal";
import { getCourse, lessonOrder } from "@/lib/lms/catalog";
import { getCourseProgress } from "@/lib/lms/learner";

/** /learn/<course> => resume: first incomplete lesson after the last one viewed, else the first lesson. */
async function Resume({ params }: { params: PageProps<"/learn/[course]">["params"] }): Promise<React.ReactNode> {
  const { course: slug } = await params;
  await requireUser(`/learn/${slug}`);
  const course = await getCourse(slug);
  if (!course) notFound();
  const order = lessonOrder(course);
  if (order.length === 0) notFound();
  const prog = await getCourseProgress(course.id);
  const done = (id: string) => !!prog.progress.get(id)?.completed_at;
  const lastIdx = Math.max(0, order.findIndex((l) => l.id === prog.lastViewedLessonId));
  const target =
    (prog.lastViewedLessonId && !done(prog.lastViewedLessonId) ? order[lastIdx] : undefined) ??
    order.slice(lastIdx).find((l) => !done(l.id)) ??
    order.find((l) => !done(l.id)) ??
    order[0];
  redirect(`/learn/${slug}/${target.slug}`);
  return null;
}

export default function LearnCourse(props: PageProps<"/learn/[course]">) {
  return <Suspense><Resume params={props.params} /></Suspense>;
}
