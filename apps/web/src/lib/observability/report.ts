import { randomUUID } from "node:crypto";

/**
 * Error tracking without a vendor SDK. Every error is written as one JSON line to stdout (docker json-file logs /
 * Vercel logs). If ERROR_DSN is set, it is also sent to any Sentry-protocol collector (self-hosted GlitchTip or
 * Bugsink, or Sentry itself) with a single envelope POST: no build plugin, no monkey-patching, ~0 KB on the client.
 * Never sends cookies, headers, query strings or request bodies; user ids only (no email).
 */
type Level = "error" | "warn" | "info";

export function logEvent(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ level, msg, time: new Date().toISOString(), service: "web", ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

type Dsn = { url: string; key: string; dsn: string };
let parsedDsn: Dsn | null | undefined;
function dsn(): Dsn | null {
  if (parsedDsn !== undefined) return parsedDsn;
  parsedDsn = null;
  const raw = process.env.ERROR_DSN;
  if (raw) {
    try {
      const u = new URL(raw);
      const projectId = u.pathname.split("/").filter(Boolean).pop();
      if (u.username && projectId && /^\d+$/.test(projectId)) {
        const base = u.pathname.replace(/\/?\d+\/?$/, "");
        parsedDsn = { url: `${u.protocol}//${u.host}${base}/api/${projectId}/envelope/`, key: u.username, dsn: raw };
      }
    } catch { /* invalid DSN: log-only */ }
    if (!parsedDsn) logEvent("warn", "ERROR_DSN is not a valid Sentry DSN; errors are logged only");
  }
  return parsedDsn;
}

export type Frame = { function?: string; filename?: string; lineno?: number; colno?: number; in_app?: boolean };

/** V8 stack -> Sentry frames (oldest first). */
export function parseStack(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(1, 51)) {
    const m = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/);
    if (!m) continue;
    const filename = m[2];
    frames.push({
      function: m[1] ?? "<anonymous>", filename, lineno: Number(m[3]), colno: Number(m[4]),
      in_app: !filename.includes("node_modules") && !filename.startsWith("node:"),
    });
  }
  return frames.reverse();
}

export type ErrorContext = {
  source: "server" | "client";
  path?: string;
  method?: string;
  routeType?: string;
  routePath?: string;
  digest?: string;
  userId?: string;
  extra?: Record<string, string | number | boolean | null>;
};

export function buildEvent(err: { name?: string; message?: string; stack?: string }, ctx: ErrorContext) {
  return {
    event_id: randomUUID().replace(/-/g, ""),
    timestamp: Date.now() / 1000,
    platform: ctx.source === "client" ? "javascript" : "node",
    level: "error",
    logger: `web.${ctx.source}`,
    environment: process.env.APP_ENV ?? process.env.NODE_ENV ?? "development",
    release: process.env.APP_RELEASE || undefined,
    server_name: undefined,
    transaction: ctx.routePath ?? ctx.path,
    tags: {
      source: ctx.source,
      ...(ctx.routeType ? { route_type: ctx.routeType } : {}),
      ...(ctx.method ? { method: ctx.method } : {}),
      ...(ctx.digest ? { digest: ctx.digest } : {}),
    },
    user: ctx.userId ? { id: ctx.userId } : undefined,
    request: ctx.path ? { url: ctx.path, method: ctx.method } : undefined,
    extra: ctx.extra,
    exception: {
      values: [{
        type: err.name || "Error",
        value: (err.message ?? "").slice(0, 2000),
        stacktrace: { frames: parseStack(err.stack) },
      }],
    },
  };
}

/** Log + forward. Never throws; forwarding is fire-and-forget with a short timeout. */
export async function captureError(error: unknown, ctx: ErrorContext): Promise<void> {
  const err = error instanceof Error ? error : new Error(typeof error === "string" ? error : JSON.stringify(error));
  const digest = ctx.digest ?? (error as { digest?: string } | null)?.digest;
  logEvent("error", err.message || "error", {
    source: ctx.source, path: ctx.path, route: ctx.routePath, method: ctx.method, digest,
    stack: err.stack?.split("\n").slice(0, 12).join("\n"),
  });
  const d = dsn();
  if (!d) return;
  const event = buildEvent(err, { ...ctx, digest });
  const body = `${JSON.stringify({ event_id: event.event_id, dsn: d.dsn, sent_at: new Date().toISOString() })}\n`
    + `${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}\n`;
  try {
    await fetch(d.url, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${d.key}, sentry_client=academy-web/1.0`,
      },
      body,
      signal: AbortSignal.timeout(2000),
    });
  } catch (e) {
    logEvent("warn", "error forward failed", { err: String(e) });
  }
}
