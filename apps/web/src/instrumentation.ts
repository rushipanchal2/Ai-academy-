import type { Instrumentation } from "next";

/**
 * Server-side error capture for every render, route handler, server action and proxy error (Next calls this for
 * uncaught errors). Strips the query string: it can carry tokens (OTP links, ?next=).
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { captureError } = await import("@/lib/observability/report");
  await captureError(err, {
    source: "server",
    path: request.path.split("?")[0],
    method: request.method,
    routeType: context.routeType,
    routePath: context.routePath,
    extra: { router: context.routerKind, render_source: context.renderSource ?? null },
  });
};
