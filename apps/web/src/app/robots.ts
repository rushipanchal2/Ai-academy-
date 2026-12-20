import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { indexable, siteUrl } from "@/lib/seo/site";

/** Per request: APP_ENV is runtime config (the same image runs on any host), not a build input. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  if (!indexable()) return { rules: [{ userAgent: "*", disallow: "/" }] };
  return {
    rules: [{
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/dashboard", "/billing", "/checkout", "/profile", "/progress", "/referrals", "/exams", "/learn", "/login", "/auth", "/api/", "/r/"],
    }],
    sitemap: siteUrl("/sitemap.xml"),
  };
}
