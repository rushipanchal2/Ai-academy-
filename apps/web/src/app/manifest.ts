import type { MetadataRoute } from "next";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo/site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_NAME, short_name: SITE_NAME, description: SITE_DESCRIPTION, lang: "en-IN",
    start_url: "/dashboard", display: "standalone", background_color: "#0b0b1a", theme_color: "#6d28d9",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
