import type { Metadata } from "next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/dal";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const user = await requireUser("/profile");
  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Your profile</CardTitle>
        <CardDescription>Signed in as {user.email}. Email changes go through Supabase Auth re-verification.</CardDescription>
      </CardHeader>
      <CardContent>
        <ProfileForm profile={user.profile} />
      </CardContent>
    </Card>
  );
}
