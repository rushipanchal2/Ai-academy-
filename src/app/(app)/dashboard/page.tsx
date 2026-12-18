import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import type { AppRole } from "@/lib/database.types";
import { Alert } from "@/components/ui/alert";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata = { title: "Dashboard" };

const ROLE_CARDS: Record<AppRole, { title: string; body: string; href?: string }> = {
  student: { title: "My learning", body: "Enrolled courses and progress land here in phase 2." },
  instructor: { title: "Teaching", body: "Course builder arrives in phase 2." },
  affiliate: { title: "Referrals", body: "Referral codes and commissions arrive in phase 6." },
  admin: { title: "Admin console", body: "Manage users, roles and the audit log.", href: "/admin" },
};

async function DashboardContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [session, params] = await Promise.all([requireUser(), searchParams]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Welcome{session.profile.full_name ? `, ${session.profile.full_name.split(" ")[0]}` : ""}
        </h1>
        <p className="text-sm text-muted-foreground">{session.email}</p>
      </div>
      {params.denied ? <Alert variant="destructive">You don&apos;t have access to that area.</Alert> : null}
      {params.password === "updated" ? <Alert variant="success">Password updated. Other sessions were signed out.</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {session.roles.map((role) => {
          const c = ROLE_CARDS[role];
          const card = (
            <Card className={c.href ? "transition-colors hover:border-primary" : undefined}>
              <CardHeader>
                <CardTitle>{c.title}</CardTitle>
                <CardDescription>{c.body}</CardDescription>
              </CardHeader>
            </Card>
          );
          return c.href ? <Link key={role} href={c.href}>{card}</Link> : <div key={role}>{card}</div>;
        })}
      </div>
    </div>
  );
}

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-muted" />}>
      <DashboardContent searchParams={props.searchParams} />
    </Suspense>
  );
}
