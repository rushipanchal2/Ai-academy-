import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-6 py-24">
      <p className="text-sm font-medium text-primary">AI Academy</p>
      <h1 className="text-4xl font-semibold tracking-tight">Learn, get assessed, get certified.</h1>
      <p className="max-w-xl text-muted-foreground">
        Structured AI engineering courses with timed assessments and verifiable certificates.
      </p>
      <div className="flex gap-3">
        <Button asChild><Link href="/signup">Create account</Link></Button>
        <Button asChild variant="outline"><Link href="/login">Sign in</Link></Button>
      </div>
    </main>
  );
}
