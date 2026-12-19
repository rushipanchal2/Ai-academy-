import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/dal";
import { ROLE_LABEL } from "@academy/shared/rbac";
import { MobileNavToggle, Nav } from "./nav";

function initials(s: string) {
  return s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}

async function UserPanel() {
  const user = await requireUser();
  const name = user.profile.full_name ?? user.email;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 p-3">
      <Link href="/profile" className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-xs font-semibold text-white">
          {initials(name)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
        </span>
      </Link>
      <div className="flex flex-wrap gap-1">
        {user.roles.map((r) => <Badge key={r} variant="secondary">{ROLE_LABEL[r]}</Badge>)}
      </div>
      <form action="/auth/signout" method="post">
        <Button variant="outline" size="sm" className="w-full">Sign out</Button>
      </form>
    </div>
  );
}

async function NavForUser() {
  const user = await requireUser();
  return <Nav roles={user.roles} />;
}

const NavFallback = () => <div className="flex flex-col gap-2"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div>;

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-1 flex-col md:flex-row">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur-md md:hidden">
        <Logo href="/dashboard" />
        <div className="flex items-center gap-1">
          <ThemeToggle />
          {/* usePathname() inside: needs a Suspense boundary on dynamic routes (/checkout/[slug]) under Cache Components */}
          <Suspense fallback={<Skeleton className="size-9" />}>
            <MobileNavToggle>
              <div className="flex flex-col gap-6">
                <Suspense fallback={<NavFallback />}><NavForUser /></Suspense>
                <Suspense fallback={<Skeleton className="h-28" />}><UserPanel /></Suspense>
              </div>
            </MobileNavToggle>
          </Suspense>
        </div>
      </header>

      {/* Desktop sidebar */}
      <aside className="hidden flex-col gap-6 border-r border-border bg-muted/20 p-4 md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0">
        <div className="flex items-center justify-between px-1">
          <Logo href="/dashboard" />
          <ThemeToggle />
        </div>
        <div className="flex-1 overflow-y-auto">
          <Suspense fallback={<NavFallback />}><NavForUser /></Suspense>
        </div>
        <Suspense fallback={<Skeleton className="h-28" />}><UserPanel /></Suspense>
      </aside>

      <main className="min-w-0 flex-1 p-4 sm:p-6 md:p-10">
        <Suspense fallback={<Skeleton className="h-40 w-full max-w-3xl" />}>{children}</Suspense>
      </main>
    </div>
  );
}
