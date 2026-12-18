import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { APP_ROLES } from "@/lib/database.types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata = { title: "Admin" };

export default async function AdminOverview() {
  await requireRole("admin");
  const supabase = await createClient();

  const counts = await Promise.all([
    supabase.from("profiles").select("id", { count: "exact", head: true }),
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("is_suspended", true),
    ...APP_ROLES.map((r) => supabase.from("user_roles").select("user_id", { count: "exact", head: true }).eq("role", r)),
  ]);
  const [total, suspended, ...byRole] = counts.map((c) => c.count ?? 0);

  const stats = [
    { label: "Users", value: total },
    ...APP_ROLES.map((r, i) => ({ label: `${r[0].toUpperCase()}${r.slice(1)}s`, value: byRole[i] })),
    { label: "Suspended", value: suspended },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardHeader className="pb-2">
              <CardDescription>{s.label}</CardDescription>
            </CardHeader>
            <CardContent>
              <CardTitle className="text-3xl tabular-nums">{s.value.toLocaleString("en-IN")}</CardTitle>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
