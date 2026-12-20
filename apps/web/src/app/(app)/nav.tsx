"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Award, BarChart3, Bot, BookOpen, ClipboardCheck, Compass, Cpu, Gift, HandCoins, IndianRupee, LayoutDashboard, LibraryBig, Megaphone, Menu, Newspaper, Receipt, ScrollText, ShieldCheck, Trophy, UserRound, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { canAccess } from "@academy/shared/rbac";
import type { AppRole } from "@/lib/database.types";

const SECTIONS = [
  {
    label: "Learn",
    items: [
      { href: "/dashboard", label: "My learning", icon: LayoutDashboard },
      { href: "/courses", label: "Explore courses", icon: Compass },
      { href: "/paths/applied-llm-engineering", label: "Learning path", icon: BookOpen },
      { href: "/progress", label: "Progress & certificates", icon: Award },
      { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
      { href: "/news", label: "AI Shorts", icon: Newspaper },
    ],
  },
  { label: "Account", items: [{ href: "/profile", label: "Profile", icon: UserRound }, { href: "/billing", label: "Billing", icon: Receipt }, { href: "/referrals", label: "Refer & earn", icon: Gift }] },
  {
    label: "Admin",
    items: [
      { href: "/admin", label: "Overview", icon: ShieldCheck, exact: true },
      { href: "/admin/courses", label: "Courses", icon: LibraryBig },
      { href: "/admin/exams", label: "Exams", icon: ClipboardCheck },
      { href: "/admin/certificates", label: "Certificates", icon: Award },
      { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
      { href: "/admin/billing", label: "Billing", icon: IndianRupee },
      { href: "/admin/payouts", label: "Payouts", icon: HandCoins },
      { href: "/admin/referrals", label: "Referrals", icon: Gift },
      { href: "/admin/users", label: "Users & roles", icon: Users },
      { href: "/admin/audit", label: "Audit log", icon: ScrollText },
      { href: "/admin/llm-hub", label: "LLM hub", icon: Cpu },
      { href: "/admin/agents", label: "Agents", icon: Bot },
      { href: "/admin/marketing", label: "Marketing", icon: Megaphone },
    ],
  },
] as const;

export function Nav({ roles }: { roles: AppRole[] }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-5">
      {SECTIONS.map((s) => {
        const items = s.items.filter((i) => canAccess(i.href, roles));
        if (items.length === 0) return null;
        return (
          <div key={s.label} className="flex flex-col gap-0.5">
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">{s.label}</p>
            {items.map(({ href, label, icon: Icon, ...rest }) => {
              const active = "exact" in rest ? pathname === href : pathname === href || pathname.startsWith(href + "/");
              return (
                <Link key={href} href={href} aria-current={active ? "page" : undefined}
                  className={cn("flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                    active && "bg-primary/10 font-medium text-primary hover:bg-primary/15 hover:text-primary")}>
                  <Icon className="size-4" />
                  {label}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

/** Mobile: slide-down sheet, closes on navigation. */
export function MobileNavToggle({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the sheet after client navigation
  useEffect(() => setOpen(false), [pathname]);
  return (
    <>
      <button type="button" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="grid size-9 place-items-center rounded-md hover:bg-accent md:hidden">
        {open ? <X className="size-5" /> : <Menu className="size-5" />}
      </button>
      <div className={cn("fixed inset-x-0 top-14 z-40 max-h-[calc(100vh-3.5rem)] overflow-y-auto border-b border-border bg-background p-4 shadow-xl md:hidden",
        open ? "animate-fade-up" : "hidden")}>
        {children}
      </div>
    </>
  );
}
