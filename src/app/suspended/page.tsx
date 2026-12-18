import { signOut } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Account suspended" };

export default function SuspendedPage() {
  return (
    <main className="mx-auto flex max-w-sm flex-1 flex-col justify-center gap-4 px-4 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Account suspended</h1>
      <p className="text-sm text-muted-foreground">Contact support if you think this is a mistake.</p>
      <form action={signOut}><Button variant="outline" type="submit">Sign out</Button></form>
    </main>
  );
}
