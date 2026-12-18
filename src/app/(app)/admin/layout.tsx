import { requireRole } from "@/lib/auth/dal";

// Page-level guard. Each admin page/action re-checks too (layouts don't re-run on
// client navigation and don't wrap server actions), and RLS is the final gate.
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireRole(["admin"], "/admin");
  return <div className="flex max-w-6xl flex-col gap-6">{children}</div>;
}
