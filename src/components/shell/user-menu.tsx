import Link from "next/link";
import { getSession } from "@/lib/auth";
import { signOut } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export async function UserMenu() {
  const session = await getSession();
  if (!session) {
    return <Button asChild size="sm"><Link href="/login">Sign in</Link></Button>;
  }
  const name = session.profile.full_name ?? session.email;
  return (
    <div className="flex items-center gap-3">
      {session.roles.includes("admin") ? (
        <Link href="/admin" className="text-sm font-medium text-muted-foreground hover:text-foreground">Admin</Link>
      ) : null}
      <Link href="/settings/profile" className="flex items-center gap-2 text-sm">
        <span className="flex size-8 items-center justify-center rounded-full bg-secondary text-xs font-semibold uppercase" aria-hidden>
          {name.slice(0, 2)}
        </span>
        <span className="hidden max-w-40 truncate sm:inline">{name}</span>
      </Link>
      <div className="hidden gap-1 md:flex">
        {session.roles.map((r) => (
          <Badge key={r} variant="outline" className="capitalize">{r}</Badge>
        ))}
      </div>
      <form action={signOut}>
        <Button type="submit" size="sm" variant="ghost">Sign out</Button>
      </form>
    </div>
  );
}
