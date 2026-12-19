import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme";
import { buttonVariants } from "@/components/ui/button";
import { getSessionUser } from "@/lib/auth/dal";

async function AuthActions() {
  const user = await getSessionUser();
  if (user) {
    return <Link href="/dashboard" className={buttonVariants({ size: "sm" })}>My learning</Link>;
  }
  return (
    <>
      <Link href="/login" className={buttonVariants({ variant: "ghost", size: "sm" })}>Sign in</Link>
      <Link href="/login" className={buttonVariants({ size: "sm" })}>Start free</Link>
    </>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/75 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-8">
          <Logo />
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground sm:flex">
            <Link href="/courses" className="hover:text-foreground">Courses</Link>
            <Link href="/paths/applied-llm-engineering" className="hover:text-foreground">Learning paths</Link>
          </nav>
        </div>
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          <Suspense fallback={<div className="h-8 w-28" />}>
            <AuthActions />
          </Suspense>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border/60">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <span>© AI Academy · Built in India for working engineers</span>
        <span className="flex gap-4">
          <Link href="/courses" className="hover:text-foreground">Courses</Link>
          <Link href="/login" className="hover:text-foreground">Sign in</Link>
        </span>
      </div>
    </footer>
  );
}
