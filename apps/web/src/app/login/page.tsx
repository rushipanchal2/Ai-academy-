import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@academy/shared/rbac";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  auth: "Sign-in link was invalid or expired. Request a new code.",
  suspended: "Your account is suspended. Contact support.",
};

async function LoginContent({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : undefined);
  const err = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;
  return <LoginForm next={next} error={err} />;
}

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in to AI Academy</CardTitle>
          <CardDescription>Google or a one-time email code. No passwords.</CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<div className="h-56" />}>
            <LoginContent {...props} />
          </Suspense>
        </CardContent>
      </Card>
    </main>
  );
}
