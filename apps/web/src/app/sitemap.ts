import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { getCatalog } from "@/lib/lms/catalog";
import { getShorts } from "@/lib/news";
import { siteUrl } from "@/lib/seo/site";

/** Public, published content only (anon RLS). Reuses the cached catalog/news reads, so it costs no extra queries. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection(); // the build has no database; render on request (data itself comes from the shared cache)
  const [{ paths, courses }, shorts] = await Promise.all([getCatalog(), getShorts(200)]);
  return [
    { url: siteUrl("/"), changeFrequency: "weekly", priority: 1 },
    { url: siteUrl("/courses"), changeFrequency: "weekly", priority: 0.9 },
    { url: siteUrl("/news"), changeFrequency: "daily", priority: 0.6 },
    { url: siteUrl("/verify"), changeFrequency: "yearly", priority: 0.3 },
    ...courses.map((c) => ({
      url: siteUrl(`/courses/${c.slug}`), lastModified: c.updated_at, changeFrequency: "weekly" as const, priority: 0.8,
    })),
    ...paths.map((p) => ({ url: siteUrl(`/paths/${p.slug}`), changeFrequency: "weekly" as const, priority: 0.7 })),
    ...shorts.map((s) => ({ url: siteUrl(`/news/${s.slug}`), lastModified: s.published_at, changeFrequency: "monthly" as const, priority: 0.4 })),
  ];
}
