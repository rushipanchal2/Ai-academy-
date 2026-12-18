import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { APP_ROLES, type AppRole } from "@/lib/database.types";
import { userSearchSchema } from "@/lib/validation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "./action-button";
import { setRole, setSuspended } from "./actions";

export const metadata = { title: "Users & roles" };

const PAGE_SIZE = 25;

// PostgREST `or=` filter syntax treats , ( ) as structure; LIKE treats % _ \ as wildcards.
const escapeSearch = (q: string) => q.replace(/[,()]/g, " ").replace(/[\\%_]/g, (m) => `\\${m}`);

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function UsersTable({ searchParams }: { searchParams: SearchParams }) {
  const [session, raw] = await Promise.all([requireRole("admin"), searchParams]);
  const { q, role, page } = userSearchSchema.parse({
    q: typeof raw.q === "string" ? raw.q : undefined,
    role: typeof raw.role === "string" && raw.role ? raw.role : undefined,
    page: raw.page,
  });

  const supabase = await createClient();
  const from = (page - 1) * PAGE_SIZE;

  let query = supabase
    .from("profiles")
    .select(role ? "id, email, full_name, is_suspended, created_at, user_roles!inner(role)" : "id, email, full_name, is_suspended, created_at", {
      count: "exact",
    })
    .order("created_at", { ascending: false })
    .range(from, from + PAGE_SIZE - 1);

  if (role) query = query.eq("user_roles.role", role);
  if (q) {
    const term = escapeSearch(q);
    query = query.or(`email.ilike.%${term}%,full_name.ilike.%${term}%`);
  }

  const { data, count, error } = await query.overrideTypes<
    { id: string; email: string; full_name: string | null; is_suspended: boolean; created_at: string }[],
    { merge: false }
  >();
  if (error) throw new Error("Failed to load users");

  const ids = (data ?? []).map((u) => u.id);
  const { data: roleRows } = ids.length
    ? await supabase.from("user_roles").select("user_id, role").in("user_id", ids)
    : { data: [] as { user_id: string; role: AppRole }[] };
  const rolesByUser = new Map<string, Set<AppRole>>();
  for (const r of roleRows ?? []) {
    if (!rolesByUser.has(r.user_id)) rolesByUser.set(r.user_id, new Set());
    rolesByUser.get(r.user_id)!.add(r.role);
  }

  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (p: number) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (role) sp.set("role", role);
    sp.set("page", String(p));
    return `/admin/users?${sp}`;
  };

  return (
    <div className="space-y-4">
      <form className="flex flex-wrap gap-2" role="search">
        <Input name="q" defaultValue={q ?? ""} placeholder="Search name or email" className="max-w-xs" aria-label="Search users" />
        <select
          name="role"
          defaultValue={role ?? ""}
          aria-label="Filter by role"
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="">All roles</option>
          {APP_ROLES.map((r) => (
            <option key={r} value={r} className="capitalize">{r}</option>
          ))}
        </select>
        <Button type="submit" variant="secondary">Filter</Button>
      </form>

      <p className="text-sm text-muted-foreground">{total.toLocaleString("en-IN")} users</p>

      <div className="rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Roles</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data ?? []).map((u) => {
              const roles = rolesByUser.get(u.id) ?? new Set<AppRole>();
              const isSelf = u.id === session.userId;
              return (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="font-medium">{u.full_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">{u.email}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1.5">
                      {APP_ROLES.map((r) => {
                        const has = roles.has(r);
                        return (
                          <ActionButton
                            key={r}
                            action={setRole}
                            fields={{ userId: u.id, role: r, grant: String(!has) }}
                            label={r}
                            variant={has ? "default" : "outline"}
                            ariaLabel={`${has ? "Revoke" : "Grant"} ${r} ${has ? "from" : "to"} ${u.email}`}
                            confirm={r === "admin" ? `${has ? "Revoke" : "Grant"} admin for ${u.email}?` : undefined}
                          />
                        );
                      })}
                    </div>
                  </TableCell>
                  <TableCell>
                    {u.is_suspended ? <Badge variant="destructive">Suspended</Badge> : <Badge variant="secondary">Active</Badge>}
                  </TableCell>
                  <TableCell className="text-right">
                    {isSelf ? (
                      <span className="text-xs text-muted-foreground">You</span>
                    ) : (
                      <ActionButton
                        action={setSuspended}
                        fields={{ userId: u.id, suspended: String(!u.is_suspended) }}
                        label={u.is_suspended ? "Unsuspend" : "Suspend"}
                        variant={u.is_suspended ? "outline" : "destructive"}
                        confirm={u.is_suspended ? undefined : `Suspend ${u.email}?`}
                      />
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
            {data?.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="py-10 text-center text-muted-foreground">No users match.</TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">Page {page} of {pages}</span>
        <div className="flex gap-2">
          {page > 1 ? <Button asChild size="sm" variant="outline"><Link href={pageHref(page - 1)}>Previous</Link></Button> : null}
          {page < pages ? <Button asChild size="sm" variant="outline"><Link href={pageHref(page + 1)}>Next</Link></Button> : null}
        </div>
      </div>
    </div>
  );
}

export default function UsersPage(props: PageProps<"/admin/users">) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Users &amp; roles</h1>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <UsersTable searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
