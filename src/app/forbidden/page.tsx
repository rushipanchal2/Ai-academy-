import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="font-mono text-sm text-muted-foreground">403</p>
      <h1 className="text-2xl font-semibold">You don&apos;t have access to that page</h1>
      <Link href="/dashboard" className={buttonVariants({ variant: "outline" })}>Back to dashboard</Link>
    </main>
  );
}
