import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { ProfileForm } from "./profile-form";

export const metadata = { title: "Profile" };

async function ProfileContent() {
  const session = await requireUser();
  return <ProfileForm profile={session.profile} />;
}

export default function ProfilePage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
      <Suspense fallback={<div className="h-96 max-w-xl animate-pulse rounded-xl bg-muted" />}>
        <ProfileContent />
      </Suspense>
    </div>
  );
}
