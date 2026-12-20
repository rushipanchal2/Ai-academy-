"use client";
import { Button } from "@/components/ui/button";
import { useReportError } from "@/components/report-error";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-lg font-semibold">Something went wrong</p>
      <p className="max-w-md text-sm text-muted-foreground">
        The error has been logged{error.digest ? <> (reference <code className="font-mono">{error.digest}</code>)</> : null}. Try again; if it keeps happening, tell us the reference.
      </p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
