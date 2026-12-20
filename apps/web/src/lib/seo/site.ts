import { publicEnv } from "@/lib/env";

export const SITE_NAME = "AI Academy";
export const SITE_DESCRIPTION = "Learn applied AI engineering: courses, live classes, exams and verifiable certificates.";
export const siteUrl = (path = "/") => new URL(path, publicEnv.NEXT_PUBLIC_SITE_URL).toString();

/** Only production is indexable; test/preview hosts send noindex + Disallow so they never compete with it. */
export const indexable = () => process.env.APP_ENV === "production";

/** JSON for a <script type="application/ld+json">: escape "<" so content can never close the tag. */
export function jsonLd(data: unknown): { __html: string } {
  return { __html: JSON.stringify(data).replace(/</g, "\\u003c") };
}

export function organizationLd() {
  return { "@type": "Organization", "@id": siteUrl("/#org"), name: SITE_NAME, url: siteUrl("/"), logo: siteUrl("/icon.svg") };
}

type CourseLike = {
  slug: string; title: string; subtitle: string | null; description: string | null; price_paise: number;
  level: string; instructor_name: string | null; tags: string[]; total_minutes: number; published_at: string | null;
};

/** schema.org Course with the fields Google's course rich results require (name, description, provider, offers, instance). */
export function courseLd(c: CourseLike) {
  const url = siteUrl(`/courses/${c.slug}`);
  const hours = Math.max(1, Math.round(c.total_minutes / 60));
  return {
    "@context": "https://schema.org",
    "@type": "Course",
    "@id": url,
    url,
    name: c.title,
    description: (c.description || c.subtitle || c.title).slice(0, 500),
    provider: organizationLd(),
    inLanguage: "en-IN",
    educationalLevel: c.level,
    keywords: c.tags.join(", ") || undefined,
    datePublished: c.published_at ?? undefined,
    isAccessibleForFree: c.price_paise === 0,
    offers: [{
      "@type": "Offer",
      category: c.price_paise === 0 ? "Free" : "Paid",
      price: (c.price_paise / 100).toFixed(2),
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url,
    }],
    hasCourseInstance: [{
      "@type": "CourseInstance",
      courseMode: "Online",
      courseWorkload: `PT${hours}H`,
      ...(c.instructor_name ? { instructor: [{ "@type": "Person", name: c.instructor_name }] } : {}),
    }],
  };
}
