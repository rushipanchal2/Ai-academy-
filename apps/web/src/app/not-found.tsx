import Link from "next/link";
import { Logo } from "@/components/brand";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <Logo />
      <p className="text-6xl font-semibold tracking-tight text-primary">404</p>
      <p className="text-muted-foreground">That page does not exist (or is not published yet).</p>
      <Link href="/courses" className={buttonVariants()}>Browse courses</Link>
    </main>
  );
}
