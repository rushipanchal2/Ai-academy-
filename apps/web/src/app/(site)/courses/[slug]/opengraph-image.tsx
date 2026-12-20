import { getCourse } from "@/lib/lms/catalog";
import { LEVEL_LABEL, formatMinutes } from "@/lib/lms/format";
import { formatINR } from "@/lib/utils";
import { ogCard, OG_SIZE } from "@/lib/seo/og";

export const alt = "AI Academy course";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const course = await getCourse((await params).slug);
  if (!course) return ogCard({ eyebrow: "Course", title: "AI Academy", footer: "Applied AI engineering" });
  const price = course.price_paise === 0 ? "Free" : `${formatINR(course.price_paise)} + GST`;
  return ogCard({
    eyebrow: `${LEVEL_LABEL[course.level]} course`,
    title: course.title,
    footer: `${course.lesson_count} lessons · ${formatMinutes(course.total_minutes)} · ${price}`,
  });
}
