import Link from "next/link";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Link problem" };

export default function AuthErrorPage() {
  return (
    <main className="mx-auto flex max-w-sm flex-1 flex-col justify-center gap-4 px-4 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">That link didn&apos;t work</h1>
      <p className="text-sm text-muted-foreground">It may have expired or already been used. Request a new one.</p>
      <div className="flex gap-3">
        <Button asChild><Link href="/login">Sign in</Link></Button>
        <Button asChild variant="outline"><Link href="/forgot-password">Reset password</Link></Button>
      </div>
    </main>
  );
}
