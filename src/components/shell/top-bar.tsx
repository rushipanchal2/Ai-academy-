import Link from "next/link";
import { Suspense } from "react";
import { UserMenu } from "./user-menu";

export function TopBar() {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <nav className="flex items-center gap-6 text-sm">
          <Link href="/dashboard" className="font-semibold tracking-tight text-primary">AI Academy</Link>
          <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">Dashboard</Link>
        </nav>
        <Suspense fallback={<div className="h-8 w-40 animate-pulse rounded-md bg-muted" />}>
          <UserMenu />
        </Suspense>
      </div>
    </header>
  );
}
