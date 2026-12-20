import { z } from "zod";
import { getSessionUser } from "@/lib/auth/dal";
import { billingRequest } from "@/lib/billing/client";
import { limitRoute } from "@/lib/security/rate-limit";

/** Invoice PDF download. Owner (or admin) only: billing re-checks ownership against the DAL-verified user id. */
export async function GET(request: Request, ctx: RouteContext<"/api/invoices/[id]">) {
  const limited = await limitRoute(request, "api_ip");
  if (limited) return limited;
  const user = await getSessionUser();
  if (!user || user.profile.is_suspended) return Response.json({ error: "unauthorized" }, { status: 401 });
  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success) return Response.json({ error: "not_found" }, { status: 404 });
  const res = await billingRequest("/v1/invoices/pdf", { userId: user.id, invoiceId: id.data });
  if (!res.ok) return Response.json({ error: res.status === 404 ? "not_found" : "unavailable" }, { status: res.status === 404 ? 404 : 502 });
  return new Response(res.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": res.headers.get("content-disposition") ?? "attachment",
      "cache-control": "private, no-store",
    },
  });
}
