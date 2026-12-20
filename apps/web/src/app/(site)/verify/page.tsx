import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BadgeCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizeCertCode } from "@academy/shared/certificates";

export const metadata: Metadata = { title: "Verify a certificate", description: "Check that an AI Academy certificate is genuine and current." };

async function Lookup({ searchParams }: { searchParams: PageProps<"/verify">["searchParams"] }) {
  const raw = (await searchParams).code;
  const typed = typeof raw === "string" ? raw : "";
  const code = typed ? normalizeCertCode(typed) : null;
  if (code) redirect(`/verify/${code}`);
  return (
    <form action="/verify" method="get" className="flex flex-col gap-2 sm:flex-row">
      <Input name="code" defaultValue={typed} placeholder="AIA-XXXXX-XXXXX" aria-label="Certificate ID" autoComplete="off"
        className="font-mono uppercase" required maxLength={20} />
      <Button type="submit">Verify</Button>
      {typed && !code && <p role="alert" className="text-sm text-destructive sm:hidden">That doesn&apos;t look like a certificate ID.</p>}
    </form>
  );
}

export default function VerifyIndex({ searchParams }: PageProps<"/verify">) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-16 sm:px-6">
      <div className="flex flex-col gap-2">
        <BadgeCheck className="size-8 text-primary" />
        <h1 className="text-3xl font-semibold tracking-tight">Verify a certificate</h1>
        <p className="text-muted-foreground">Enter the ID printed on the certificate, or scan its QR code.</p>
      </div>
      <Suspense><Lookup searchParams={searchParams} /></Suspense>
    </div>
  );
}
