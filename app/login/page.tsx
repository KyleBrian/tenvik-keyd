import type { Metadata } from "next";
import Link from "next/link";
import { SignIn } from "@clerk/nextjs";
import { TenvikMark } from "@/components/site";

export const metadata: Metadata = { title: "Sign in — Tenvik", description: "Sign in to the Tenvik operator console." };

export default function LoginPage() {
  const clerkConfigured = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

  return <div className="grid min-h-screen place-items-center bg-bone px-6 py-16"><div className="w-full max-w-md"><Link href="/" className="mb-8 flex items-center gap-2.5"><TenvikMark /><span className="text-[15px] font-semibold text-ink">Tenvik</span></Link><h1 className="display mb-2 text-[32px] text-ink">Operator sign in</h1><p className="mb-8 text-[15px] text-ink-muted">Sign in securely with your Clerk account.</p>{clerkConfigured ? <SignIn routing="path" path="/login" signUpUrl="/sign-up" fallbackRedirectUrl="/dashboard" /> : <p className="rounded-xl border border-coral/30 bg-coral/10 p-4 text-sm text-ink">Clerk is not configured for this deployment.</p>}<p className="mt-8 text-center text-[14px] text-ink-muted"><Link href="/" className="hover:underline">Back to Tenvik</Link></p></div></div>;
}
