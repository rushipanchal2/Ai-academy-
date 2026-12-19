import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Skeleton } from "@/components/ui/skeleton";
import { CourseCard } from "@/components/lms/course-card";
import { PathCard } from "@/components/lms/path-card";
import { getCatalog } from "@/lib/lms/catalog";

export const metadata: Metadata = { title: "Courses", description: "Applied AI engineering courses and learning paths." };

async function List() {
  await connection();
  const { courses, paths } = await getCatalog();
  return (
    <div className="flex flex-col gap-12">
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold tracking-tight">Learning paths</h2>
        {paths.map((p) => <PathCard key={p.id} path={p} />)}
      </section>
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold tracking-tight">All courses <span className="text-muted-foreground">({courses.length})</span></h2>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {courses.map((c) => <CourseCard key={c.id} course={c} />)}
        </div>
      </section>
    </div>
  );
}

export default function CoursesPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
      <div className="mb-10">
        <h1 className="text-3xl font-semibold tracking-tight">Explore</h1>
        <p className="mt-1 text-muted-foreground">Guided paths and standalone courses for engineers building with LLMs.</p>
      </div>
      <Suspense fallback={<div className="grid gap-6"><Skeleton className="h-64" /><Skeleton className="h-72" /></div>}>
        <List />
      </Suspense>
    </div>
  );
}
