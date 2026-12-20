import { getSessionUser } from "@/lib/auth/dal";
import { limitRoute } from "@/lib/security/rate-limit";

/** Reference pattern for API routes: auth via DAL, narrow response, no caching. */
export async function GET(request: Request) {
  const limited = await limitRoute(request, "api_ip");
  if (limited) return limited;
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (user.profile.is_suspended) return Response.json({ error: "suspended" }, { status: 403 });
  return Response.json(
    { id: user.id, email: user.email, roles: user.roles, full_name: user.profile.full_name },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
