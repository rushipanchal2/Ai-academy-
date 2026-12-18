import { Suspense } from "react";
import { requireRole } from "@/lib/auth";
import { TopBar } from "@/components/shell/top-bar";
import { AdminNav } from "./admin-nav";

// Single choke point for the admin segment. Server actions and RLS re-check
// independently, so a stale client-side layout can't widen access.
async function AdminGate({ children }: { children: React.ReactNode }) {
  await requireRole("admin");
  return <>{children}</>;
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <>
      <TopBar />
      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-8 px-4 py-8 md:grid-cols-[200px_1fr]">
        <aside className="md:sticky md:top-20 md:self-start">
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Admin</p>
          <AdminNav />
        </aside>
        <section className="min-w-0">
          <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
            <AdminGate>{children}</AdminGate>
          </Suspense>
        </section>
      </div>
    </>
  );
}
