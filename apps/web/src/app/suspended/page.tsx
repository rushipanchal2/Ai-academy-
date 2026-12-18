import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function Suspended() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="max-w-md">
        <CardHeader>
          <CardTitle>Account suspended</CardTitle>
          <CardDescription>Your access has been paused by an administrator. Contact support if you think this is a mistake.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action="/auth/signout" method="post"><Button variant="outline">Sign out</Button></form>
        </CardContent>
      </Card>
    </main>
  );
}
