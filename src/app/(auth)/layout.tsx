import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm space-y-6">
        <Link href="/" className="block text-sm font-semibold tracking-tight text-primary">AI Academy</Link>
        {children}
      </div>
    </main>
  );
}
