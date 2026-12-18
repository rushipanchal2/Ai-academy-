import type { Metadata } from "next";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Dashboard" };

const NEXT_UP: Record<string, { title: string; body: string }> = {
  student: { title: "My learning", body: "Enrolled courses, progress and upcoming live classes land here in Phase 2." },
  instructor: { title: "Teaching", body: "Course builder and submissions queue arrive in Phases 2 and 4." },
  affiliate: { title: "Referrals", body: "Your referral code, conversions and wallet arrive in Phase 6." },
  admin: { title: "Administration", body: "Manage users, roles and review the audit trail from the sidebar." },
};

export default async function Dashboard() {
  const user = await requireUser("/dashboard");
  const name = user.profile.full_name?.split(" ")[0] ?? "there";
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {name}</h1>
        {!user.profile.full_name && <p className="text-sm text-muted-foreground">Complete your profile so certificates carry your name.</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {user.roles.map((r) => (
          <Card key={r}>
            <CardHeader>
              <CardTitle>{NEXT_UP[r].title}</CardTitle>
              <CardDescription>{NEXT_UP[r].body}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </div>
    </div>
  );
}
