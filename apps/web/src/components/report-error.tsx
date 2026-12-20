"use client";
import { useEffect } from "react";

/** Sends a client-side error to /api/client-errors once. Server errors (with a digest) are already captured. */
export function useReportError(error: Error & { digest?: string }) {
  useEffect(() => {
    if (error.digest) return;
    const payload = JSON.stringify({
      name: error.name, message: String(error.message ?? "").slice(0, 2000), stack: error.stack?.slice(0, 8000),
      path: window.location.pathname,
    });
    try {
      if (!navigator.sendBeacon?.("/api/client-errors", new Blob([payload], { type: "application/json" }))) {
        void fetch("/api/client-errors", { method: "POST", body: payload, headers: { "content-type": "application/json" }, keepalive: true });
      }
    } catch { /* never throw from an error boundary */ }
  }, [error]);
}
