import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireRole } from "@/lib/auth/dal";
import { ROLES, ROLE_LABEL } from "@academy/shared/rbac";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Admin" };

export default async function AdminOverview() {
  await requireRole(["admin"], "/admin");
  const supabase = await createClient();
  const count = (q: PromiseLike<{ count: number | null }>) => q.then((r) => r.count ?? 0);

  const [total, suspended, ...byRole] = await Promise.all([
    count(supabase.from("profiles").select("id", { count: "exact", head: true })),
    count(supabase.from("profiles").select("id", { count: "exact", head: true }).eq("is_suspended", true)),
    ...ROLES.map((r) => count(supabase.from("user_roles").select("user_id", { count: "exact", head: true }).eq("role", r))),
  ]);

  const tiles = [
    { label: "Total users", value: total, href: "/admin/users" },
    ...ROLES.map((r, i) => ({ label: ROLE_LABEL[r], value: byRole[i], href: `/admin/users?role=${r}` })),
    { label: "Suspended", value: suspended, href: "/admin/users" },
  ];
  const n = new Intl.NumberFormat("en-IN");

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Admin overview</h1>
        <div className="flex gap-2">
          <Link href="/admin/agents" className="rounded-full border border-border px-3 py-1 text-sm hover:bg-accent/40">Agents →</Link>
          <Link href="/admin/llm-hub" className="rounded-full border border-border px-3 py-1 text-sm hover:bg-accent/40">LLM hub →</Link>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href}>
            <Card className="transition-colors hover:bg-accent/40">
              <CardHeader>
                <CardDescription>{t.label}</CardDescription>
                <CardTitle className="text-3xl tabular-nums">{n.format(t.value)}</CardTitle>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
