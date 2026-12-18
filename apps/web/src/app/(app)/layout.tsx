import Link from "next/link";
import { Suspense } from "react";
import { ThemeToggle } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { requireUser } from "@/lib/auth/dal";
import { ROLE_LABEL } from "@academy/shared/rbac";
import { Nav } from "./nav";

async function SidebarUser() {
  const user = await requireUser();
  return (
    <>
      <div className="flex-1"><Nav roles={user.roles} /></div>
      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <p className="truncate text-sm font-medium">{user.profile.full_name ?? user.email}</p>
        <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        <div className="flex flex-wrap gap-1">
          {user.roles.map((r) => <Badge key={r} variant="secondary">{ROLE_LABEL[r]}</Badge>)}
        </div>
        <form action="/auth/signout" method="post">
          <Button variant="ghost" size="sm" className="w-full justify-start px-0">Sign out</Button>
        </form>
      </div>
    </>
  );
}

const Skeleton = ({ className }: { className: string }) => <div className={`animate-pulse rounded-md bg-muted ${className}`} />;

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-1 flex-col md:flex-row">
      <aside className="flex flex-col gap-6 border-b border-border p-4 md:sticky md:top-0 md:h-screen md:w-64 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between">
          <Link href="/dashboard" className="font-semibold tracking-tight">AI Academy</Link>
          <ThemeToggle />
        </div>
        <Suspense fallback={<div className="flex flex-1 flex-col gap-2"><Skeleton className="h-8" /><Skeleton className="h-8" /></div>}>
          <SidebarUser />
        </Suspense>
      </aside>
      <main className="flex-1 p-6 md:p-10">
        <Suspense fallback={<Skeleton className="h-40 w-full max-w-3xl" />}>{children}</Suspense>
      </main>
    </div>
  );
}
