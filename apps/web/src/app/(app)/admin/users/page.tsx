import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { ROLES, ROLE_LABEL } from "@academy/shared/rbac";
import type { AppRole } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/utils";
import { userSearchSchema } from "@/lib/validation/admin";
import { RoleToggles, SuspendToggle } from "./user-row-actions";

export const metadata: Metadata = { title: "Users & roles" };
const PAGE_SIZE = 25;

/** PostgREST filter strings are a mini-language: strip its metacharacters before interpolating. */
const sanitizeSearch = (q: string) => q.replace(/[^\p{L}\p{N}@._+\- ]/gu, "").slice(0, 120);

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  const me = await requireRole(["admin"], "/admin/users");
  const { q, role, page } = userSearchSchema.parse(await searchParams);
  const supabase = await createClient();

  let query = supabase
    .from("profiles")
    .select(`id, email, full_name, is_suspended, created_at, user_roles${role ? "!inner" : ""}(role)`, { count: "exact" })
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  const term = sanitizeSearch(q);
  if (term) query = query.or(`email.ilike.%${term}%,full_name.ilike.%${term}%`);
  if (role) query = query.eq("user_roles.role", role);

  const { data, count, error } = await query;
  if (error) throw new Error("Failed to load users");
  const rows = (data ?? []) as unknown as Array<{
    id: string; email: string; full_name: string | null; is_suspended: boolean; created_at: string; user_roles: { role: AppRole }[];
  }>;
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const href = (p: number) => `/admin/users?${new URLSearchParams({ ...(q && { q }), ...(role && { role }), page: String(p) })}`;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Users & roles</h1>
        <form className="flex gap-2" role="search">
          <Input name="q" defaultValue={q} placeholder="Search email or name" className="w-64" />
          <NativeSelect name="role" defaultValue={role ?? ""} className="w-36">
            <option value="">All roles</option>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </NativeSelect>
          <Button variant="secondary">Filter</Button>
        </form>
      </div>
      <Table>
        <THead>
          <TR><TH>User</TH><TH>Roles</TH><TH>Joined</TH><TH>Status</TH></TR>
        </THead>
        <TBody>
          {rows.length === 0 && <TR><TD colSpan={4} className="text-center text-muted-foreground">No users match.</TD></TR>}
          {rows.map((u) => (
            <TR key={u.id}>
              <TD>
                <div className="font-medium">{u.full_name ?? "—"}</div>
                <div className="text-xs text-muted-foreground">{u.email}</div>
              </TD>
              <TD>
                {/* With a role filter, the embedded list is filtered too, so refetch-free toggles would be wrong: show read-only. */}
                {role ? <div className="flex gap-1">{u.user_roles.map((r) => <Badge key={r.role}>{ROLE_LABEL[r.role]}</Badge>)}</div>
                  : <RoleToggles userId={u.id} roles={u.user_roles.map((r) => r.role)} isSelf={u.id === me.id} />}
              </TD>
              <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(u.created_at)}</TD>
              <TD>
                <div className="flex items-center gap-2">
                  {u.is_suspended && <Badge variant="destructive">Suspended</Badge>}
                  <SuspendToggle userId={u.id} suspended={u.is_suspended} isSelf={u.id === me.id} />
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{new Intl.NumberFormat("en-IN").format(count ?? 0)} users · page {page} of {pages}</span>
        <div className="flex gap-2">
          {page > 1 && <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={href(page - 1)}>Previous</Link>}
          {page < pages && <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={href(page + 1)}>Next</Link>}
        </div>
      </div>
    </>
  );
}
