"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, ScrollText, ShieldCheck, UserRound, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { canAccess } from "@academy/shared/rbac";
import type { AppRole } from "@/lib/database.types";

const ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/profile", label: "Profile", icon: UserRound },
  { href: "/admin", label: "Admin overview", icon: ShieldCheck, exact: true },
  { href: "/admin/users", label: "Users & roles", icon: Users },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
] as const;

export function Nav({ roles }: { roles: AppRole[] }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-1">
      {ITEMS.filter((i) => canAccess(i.href, roles)).map(({ href, label, icon: Icon, ...rest }) => {
        const active = "exact" in rest ? pathname === href : pathname === href || pathname.startsWith(href + "/");
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined}
            className={cn("flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              active && "bg-accent font-medium text-accent-foreground")}>
            <Icon className="size-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
