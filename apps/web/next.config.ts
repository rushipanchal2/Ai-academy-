import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-hostable: `node .next/standalone/apps/web/server.js` inside Docker (see apps/web/Dockerfile).
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),
  cacheComponents: true,
  // Billing runs in-process on hosts without a billing container (see lib/billing/client.ts): keep its
  // Node-only deps out of the bundle and load them from node_modules at runtime.
  serverExternalPackages: ["@react-pdf/renderer", "pg"],
  partialPrefetching: true,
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
