"use client";
import { useReportError } from "@/components/report-error";

/** Last-resort boundary (root layout failed): no theme, no app CSS guaranteed, so plain markup. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return (
    <html lang="en-IN">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <main style={{ textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 20 }}>AI Academy is having trouble</h1>
          <p style={{ color: "#666" }}>The error has been logged{error.digest ? ` (reference ${error.digest})` : ""}.</p>
          <button onClick={reset} style={{ padding: "8px 16px", cursor: "pointer" }}>Try again</button>
        </main>
      </body>
    </html>
  );
}
