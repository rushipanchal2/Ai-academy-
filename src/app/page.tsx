import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-6">
      <header className="flex h-16 items-center justify-between">
        <span className="font-semibold tracking-tight">AI Academy</span>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Link href="/login" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Sign in
          </Link>
        </div>
      </header>
      <section className="flex flex-1 flex-col justify-center gap-6 py-24">
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Ship production AI, not notebooks.
        </h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          Cohort courses, live classes, graded coding assessments and QR-verifiable certificates, built by practising AI engineers.
        </p>
        <div>
          <Link href="/login" className={buttonVariants({ size: "lg" })}>
            Get started
          </Link>
        </div>
      </section>
    </main>
  );
}
