import path from "node:path";
import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : "";
const supabaseWs = supabase.replace(/^http/, "ws");

/**
 * Static CSP (same header on every response, set at build like NEXT_PUBLIC_*). Nonces would force every page to
 * render per request, which throws away the static/PPR shells the catalog, course and news pages rely on; so
 * script-src keeps 'unsafe-inline' (Next's inline RSC payload, next-themes) and the policy earns its value from
 * the rest: no plugins, no <base> hijack, no framing, forms only to us + Supabase, and connect/frame/script
 * allowlists that limit where injected code could load from or send data to. See docs/architecture/security.md.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://checkout.razorpay.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${supabase} ${supabaseWs} https://*.razorpay.com`.trim(),
  "frame-src https://*.razorpay.com https://www.youtube-nocookie.com",
  "media-src 'self' blob: https:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  `form-action 'self' ${supabase} https://accounts.google.com`.trim(),
  "frame-ancestors 'none'",
  ...(process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://") ? ["upgrade-insecure-requests"] : []),
  "report-uri /api/csp-report",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // Also set by the edge Caddy; harmless twice, and covers hosts without it (Vercel test, bare node server.js).
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // Razorpay's checkout opens a popup for some UPI/netbanking flows: allow popups to keep their opener.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=(), payment=(self \"https://checkout.razorpay.com\" \"https://api.razorpay.com\")" },
];

const nextConfig: NextConfig = {
  // Self-hostable: `node .next/standalone/apps/web/server.js` inside Docker (see apps/web/Dockerfile).
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),
  cacheComponents: true,
  poweredByHeader: false,
  // Inlined at build: the deploy health gate checks /api/health.release to know the new build is the one serving.
  env: { APP_RELEASE: process.env.APP_RELEASE ?? "" },
  // Billing runs in-process on hosts without a billing container (see lib/billing/client.ts): keep its
  // Node-only deps out of the bundle and load them from node_modules at runtime.
  serverExternalPackages: ["@react-pdf/renderer", "pg"],
  partialPrefetching: true,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Private areas never belong in a search index, even if a link leaks.
      {
        source: "/:area(admin|dashboard|billing|checkout|profile|progress|referrals|exams|learn|login|auth)/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
