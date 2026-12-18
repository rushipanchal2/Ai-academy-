import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata = { title: "Audit log" };

const PAGE_SIZE = 50;
const paramsSchema = z.object({ before: z.coerce.number().int().positive().optional().catch(undefined) });

const fmt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

async function AuditTable({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole("admin");
  const { before } = paramsSchema.parse(await searchParams);
  const supabase = await createClient();

  // Keyset pagination on the identity PK: stable under concurrent inserts.
  let query = supabase
    .from("audit_logs")
    .select("id, actor_id, action, entity, entity_id, before, after, created_at")
    .order("id", { ascending: false })
    .limit(PAGE_SIZE);
  if (before) query = query.lt("id", before);
  const { data: rows, error } = await query;
  if (error) throw new Error("Failed to load audit log");

  const userIds = [...new Set((rows ?? []).flatMap((r) => [r.actor_id, r.entity === "profile" || r.entity === "user_role" ? r.entity_id : null]).filter((v): v is string => Boolean(v)))];
  const { data: people } = userIds.length
    ? await supabase.from("profiles").select("id, email").in("id", userIds)
    : { data: [] as { id: string; email: string }[] };
  const emailOf = new Map((people ?? []).map((p) => [p.id, p.email]));

  const last = rows?.at(-1)?.id;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When (IST)</TableHead>
              <TableHead>Actor</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Change</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rows ?? []).map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">{fmt.format(new Date(r.created_at))}</TableCell>
                <TableCell className="text-xs">{r.actor_id ? (emailOf.get(r.actor_id) ?? r.actor_id) : <span className="text-muted-foreground">system</span>}</TableCell>
                <TableCell><Badge variant="outline" className="font-mono">{r.action}</Badge></TableCell>
                <TableCell className="text-xs">{r.entity_id ? (emailOf.get(r.entity_id) ?? r.entity_id) : "—"}</TableCell>
                <TableCell className="max-w-72 truncate font-mono text-xs text-muted-foreground">
                  {r.before ? JSON.stringify(r.before) : ""}{r.before && r.after ? " → " : ""}{r.after ? JSON.stringify(r.after) : ""}
                </TableCell>
              </TableRow>
            ))}
            {rows?.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">No entries.</TableCell></TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      <div className="flex justify-end gap-2">
        {before ? <Button asChild size="sm" variant="outline"><Link href="/admin/audit">Newest</Link></Button> : null}
        {rows && rows.length === PAGE_SIZE && last ? (
          <Button asChild size="sm" variant="outline"><Link href={`/admin/audit?before=${last}`}>Older</Link></Button>
        ) : null}
      </div>
    </div>
  );
}

export default function AuditPage(props: PageProps<"/admin/audit">) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <AuditTable searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
